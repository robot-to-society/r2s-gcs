//! Which MAVLink links the server opens, and the channel wiring behind them.
//!
//! Normal mode is the classic single link plus the command queue. Monitor mode (`[monitor]
//! enabled`) opens the Mission Planner forward listener and, optionally, `mavlink_url`, both
//! listen-only: the app gets closed channels and no `MavPort`, so every write path fails fast.

use std::net::{SocketAddr, SocketAddrV4};

use rgcs_mavlink::{
    LinkChannels, LinkMode, LinkOptions, LinkStats, LinkUrl, MavPort, Outgoing, QueuedCommand, RouterEvent,
};
use tokio::sync::{broadcast, mpsc};
use tokio::task::JoinHandle;
use tokio::time::Instant;

use crate::app::AppState;
use crate::config::Config;
use rgcs_mavlink::GuardFrame;

/// Network view id of the Mission Planner forward link.
pub const FORWARD_LINK_ID: &str = "mp_forward";

/// The links to open: `primary` is `mavlink_url`, `forward` the monitor-mode listener.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkPlan {
    pub mode: LinkMode,
    pub primary: Option<LinkUrl>,
    pub forward: Option<LinkUrl>,
}

/// What `start` hands back: the (mode-armed) state, the router events for `pump_events`, the
/// guard telemetry tap and every spawned link task.
pub struct Started {
    pub state: AppState,
    pub events: mpsc::Receiver<RouterEvent>,
    pub guard_tx: broadcast::Sender<GuardFrame>,
    pub tasks: Vec<JoinHandle<()>>,
}

/// Decides the links from `config.toml`. `[monitor]` is ignored unless `enabled` (no half modes).
pub fn plan(c: &Config) -> anyhow::Result<LinkPlan> {
    let primary = parse_primary(&c.mavlink_url)?;
    if !c.monitor.enabled {
        let primary = primary.ok_or_else(|| anyhow::anyhow!("mavlink_url: must not be empty"))?;
        return Ok(LinkPlan {
            mode: LinkMode::Normal,
            primary: Some(primary),
            forward: None,
        });
    }
    Ok(LinkPlan {
        mode: LinkMode::Monitor,
        primary,
        forward: Some(parse_forward(&c.monitor.forward_listen)?),
    })
}

fn parse_primary(url: &str) -> anyhow::Result<Option<LinkUrl>> {
    if url.trim().is_empty() {
        return Ok(None);
    }
    url.parse()
        .map(Some)
        .map_err(|e| anyhow::anyhow!("mavlink_url: {e}"))
}

/// `host:port` (IPv4) → `udpin:host:port`.
fn parse_forward(listen: &str) -> anyhow::Result<LinkUrl> {
    let addr: SocketAddr = listen
        .parse()
        .map_err(|e| anyhow::anyhow!("monitor.forward_listen `{listen}`: {e}"))?;
    let SocketAddr::V4(v4) = addr else {
        anyhow::bail!("monitor.forward_listen `{listen}`: IPv4 only");
    };
    let v4: SocketAddrV4 = v4;
    Ok(LinkUrl::UdpIn {
        host: v4.ip().to_string(),
        port: v4.port(),
    })
}

/// Opens the planned links. Call after every other `AppState::with_*`.
pub fn start(plan: &LinkPlan, state: AppState, queue_rx: mpsc::Receiver<QueuedCommand>) -> Started {
    let (events_tx, events) = mpsc::channel(256);
    let (guard_tx, _) = broadcast::channel(rgcs_mavlink::GUARD_CAPACITY);
    let (acks_tx, _) = broadcast::channel(64);
    let (payload_tx, _) = broadcast::channel(rgcs_mavlink::port::PAYLOAD_CAPACITY);
    let ctx = Ctx {
        events_tx,
        acks_tx,
        payload_tx,
        guard_tx: guard_tx.clone(),
    };
    let (state, tasks) = match plan.mode {
        LinkMode::Normal => start_normal(plan, state, queue_rx, &ctx),
        LinkMode::Monitor => start_monitor(plan, state, queue_rx, &ctx),
    };
    Started {
        state,
        events,
        guard_tx,
        tasks,
    }
}

struct Ctx {
    events_tx: mpsc::Sender<RouterEvent>,
    acks_tx: broadcast::Sender<rgcs_mavlink::Ack>,
    payload_tx: broadcast::Sender<rgcs_mavlink::PayloadFrame>,
    guard_tx: broadcast::Sender<GuardFrame>,
}

impl Ctx {
    fn channels(
        &self,
        state: &AppState,
        outgoing: mpsc::Receiver<Outgoing>,
        stats: LinkStats,
    ) -> LinkChannels {
        LinkChannels {
            events: self.events_tx.clone(),
            outgoing,
            acks: self.acks_tx.clone(),
            gcs: state.gcs.clone(),
            inspector: state.inspector.clone(),
            payload: self.payload_tx.clone(),
            stats,
            guard: self.guard_tx.clone(),
        }
    }
}

fn start_normal(
    plan: &LinkPlan,
    state: AppState,
    queue_rx: mpsc::Receiver<QueuedCommand>,
    ctx: &Ctx,
) -> (AppState, Vec<JoinHandle<()>>) {
    let (outgoing_tx, outgoing_rx) = mpsc::channel(64);
    // The camera driver rides the FC link.
    let port = MavPort::new(outgoing_tx.clone(), ctx.acks_tx.clone(), ctx.payload_tx.clone());
    let state = state.with_outgoing(outgoing_tx.clone()).with_mav_port(port);
    let mut tasks = Vec::new();
    if let Some(url) = plan.primary.clone() {
        let ch = ctx.channels(&state, outgoing_rx, state.link_stats.clone());
        let opts = LinkOptions::new(LinkMode::Normal, Instant::now());
        tasks.push(tokio::spawn(rgcs_mavlink::run_link_with(
            url,
            state.router.clone(),
            ch,
            opts,
        )));
    }
    tasks.push(tokio::spawn(rgcs_mavlink::run_queue(
        queue_rx,
        outgoing_tx,
        ctx.acks_tx.clone(),
    )));
    (state, tasks)
}

fn start_monitor(
    plan: &LinkPlan,
    state: AppState,
    queue_rx: mpsc::Receiver<QueuedCommand>,
    ctx: &Ctx,
) -> (AppState, Vec<JoinHandle<()>>) {
    // Nothing may ever be queued for a link that never drains: close the queue, keep the
    // closed `outgoing` AppState::new made and no MavPort.
    drop(queue_rx);
    let state = state.with_monitor_mode(true);
    let origin = Instant::now();
    let opts = LinkOptions::new(LinkMode::Monitor, origin);
    let mut tasks = Vec::new();
    let links = [
        (plan.forward.clone(), state.forward_stats.clone()),
        (plan.primary.clone(), state.link_stats.clone()),
    ];
    for (url, stats) in links {
        let Some(url) = url else { continue };
        let (_closed_tx, outgoing) = mpsc::channel(1);
        let ch = ctx.channels(&state, outgoing, stats);
        tasks.push(tokio::spawn(rgcs_mavlink::run_link_with(
            url,
            state.router.clone(),
            ch,
            opts,
        )));
    }
    (state, tasks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;
    use rgcs_mavlink::{LinkMode, LinkUrl};

    fn cfg(toml: &str) -> Config {
        Config::parse(toml).unwrap()
    }

    #[test]
    fn normal_plan_opens_only_mavlink_url() {
        let p = plan(&cfg("")).unwrap();
        assert_eq!(p.mode, LinkMode::Normal);
        assert_eq!(
            p.primary,
            Some(LinkUrl::UdpIn {
                host: "127.0.0.1".into(),
                port: 15555
            })
        );
        assert_eq!(p.forward, None);
        let p = plan(&cfg("[monitor]\nforward_listen = '0.0.0.0:14600'")).unwrap();
        assert_eq!(p.forward, None);
    }

    #[test]
    fn monitor_plan_opens_the_forward_listener_and_the_link() {
        let p = plan(&cfg("[monitor]\nenabled = true")).unwrap();
        assert_eq!(p.mode, LinkMode::Monitor);
        assert!(p.primary.is_some());
        assert_eq!(
            p.forward,
            Some(LinkUrl::UdpIn {
                host: "0.0.0.0".into(),
                port: 14552
            })
        );
    }

    #[test]
    fn monitor_plan_without_mavlink_url() {
        let p = plan(&cfg("mavlink_url = ''\n[monitor]\nenabled = true")).unwrap();
        assert_eq!(p.primary, None);
        assert!(p.forward.is_some());
    }

    #[test]
    fn bad_forward_listen_is_a_start_error() {
        for bad in ["0.0.0.0", "x:0", "[::1]:14552"] {
            let e = plan(&cfg(&format!(
                "[monitor]\nenabled = true\nforward_listen = '{bad}'"
            )))
            .unwrap_err();
            assert!(e.to_string().contains("forward_listen"), "{bad}: {e}");
        }
    }

    #[test]
    fn normal_plan_with_empty_mavlink_url_is_an_error() {
        let e = plan(&cfg("mavlink_url = ''")).unwrap_err();
        assert!(e.to_string().contains("mavlink_url"), "{e}");
    }
}
