//! Monitor mode: a link that only listens. Not one byte may reach the peer, even with a
//! command queued and flight-controller heartbeats arriving; normal mode still asks for streams.

use std::io::Cursor;
use std::sync::Arc;
use std::time::Duration;

use mavlink::dialects::ardupilotmega::{
    MavAutopilot, MavCmd, MavMessage, MavType, COMMAND_LONG_DATA, HEARTBEAT_DATA, SYS_STATUS_DATA,
};
use mavlink::{MavHeader, MavlinkReader};
use rgcs_core::InspectorDir;
use rgcs_mavlink::{
    run_link_with, Inspector, LinkChannels, LinkMode, LinkOptions, LinkStats, LinkUrl, Outgoing, Router,
    RouterEvent,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{broadcast, mpsc, Mutex};
use tokio::time::Instant;

fn fc_heartbeat() -> MavMessage {
    MavMessage::HEARTBEAT(HEARTBEAT_DATA {
        mavtype: MavType::MAV_TYPE_QUADROTOR,
        autopilot: MavAutopilot::MAV_AUTOPILOT_ARDUPILOTMEGA,
        ..HEARTBEAT_DATA::DEFAULT
    })
}

fn sys_status() -> MavMessage {
    MavMessage::SYS_STATUS(SYS_STATUS_DATA::DEFAULT)
}

async fn tcp_vehicle() -> (LinkUrl, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("tcp:{}", listener.local_addr().unwrap()).parse().unwrap();
    (url, listener)
}

fn channels(inspector: Inspector) -> (LinkChannels, mpsc::Receiver<RouterEvent>, mpsc::Sender<Outgoing>) {
    let (events, events_rx) = mpsc::channel(256);
    let (out_tx, outgoing) = mpsc::channel(8);
    let ch = LinkChannels {
        events,
        outgoing,
        acks: broadcast::channel(8).0,
        gcs: rgcs_core::GcsId::default(),
        inspector,
        payload: broadcast::channel(8).0,
        stats: LinkStats::default(),
        guard: broadcast::channel(rgcs_mavlink::GUARD_CAPACITY).0,
    };
    (ch, events_rx, out_tx)
}

/// Writes heartbeat (+ SYS_STATUS when `telemetry`) as sysid 1 / compid 1 every 200 ms for `total`.
async fn feed_tcp<W: AsyncWriteExt + Unpin>(stream: &mut W, total: Duration, telemetry: bool) {
    let end = Instant::now() + total;
    let mut seq = 0u8;
    while Instant::now() < end {
        let frames = if telemetry {
            vec![fc_heartbeat(), sys_status()]
        } else {
            vec![fc_heartbeat()]
        };
        for msg in frames {
            let header = MavHeader {
                system_id: 1,
                component_id: 1,
                sequence: seq,
            };
            seq = seq.wrapping_add(1);
            let mut buf = Vec::new();
            mavlink::write_versioned_msg(&mut buf, mavlink::MavlinkVersion::V2, header, &msg).unwrap();
            stream.write_all(&buf).await.unwrap();
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

fn arm() -> Outgoing {
    Outgoing {
        message: MavMessage::COMMAND_LONG(COMMAND_LONG_DATA {
            command: MavCmd::MAV_CMD_COMPONENT_ARM_DISARM,
            param1: 1.0,
            target_system: 1,
            target_component: 1,
            ..COMMAND_LONG_DATA::DEFAULT
        }),
    }
}

/// Runs a link in `mode` against a fed peer; returns what the peer received.
/// A vehicle that streams nothing is asked for streams after 3 s, so the normal-mode feed
/// sends heartbeats only and runs past that.
async fn run_against_peer(
    mode: LinkMode,
    feed: Duration,
    telemetry: bool,
) -> (Vec<u8>, Arc<Mutex<Router>>, Inspector) {
    let (url, listener) = tcp_vehicle().await;
    let router = Arc::new(Mutex::new(Router::default()));
    let inspector = Inspector::default();
    let (ch, _events, out_tx) = channels(inspector.clone());
    out_tx.send(arm()).await.unwrap();
    let opts = LinkOptions::new(mode, Instant::now());
    let task = tokio::spawn(run_link_with(url, router.clone(), ch, opts));
    let (stream, _) = listener.accept().await.unwrap();
    let (mut rd, mut wr) = stream.into_split();
    let reader = tokio::spawn(async move {
        let mut got = Vec::new();
        let mut buf = [0u8; 512];
        let end = Instant::now() + feed + Duration::from_millis(500);
        while let Ok(Ok(n)) = tokio::time::timeout_at(end, rd.read(&mut buf)).await {
            if n == 0 {
                break;
            }
            got.extend_from_slice(&buf[..n]);
        }
        got
    });
    feed_tcp(&mut wr, feed, telemetry).await;
    let got = reader.await.unwrap();
    task.abort();
    (got, router, inspector)
}

fn decode(bytes: Vec<u8>) -> Vec<MavMessage> {
    let mut reader = MavlinkReader::new(Cursor::new(bytes));
    let mut out = Vec::new();
    while let Ok((_, m)) = reader.read_any_message::<MavMessage>() {
        out.push(m);
    }
    out
}

#[tokio::test]
async fn monitor_tcp_link_sends_nothing() {
    let (got, router, inspector) =
        run_against_peer(LinkMode::Monitor, Duration::from_millis(4500), false).await;
    assert_eq!(got.len(), 0, "monitor link wrote {} bytes", got.len());
    assert!(router.lock().await.state(1).is_some());
    let rows = inspector.rows(inspector.now_ms());
    assert!(!rows.is_empty());
    assert!(rows.iter().all(|r| r.dir == InspectorDir::Rx));
}

#[tokio::test]
async fn normal_tcp_link_requests_streams() {
    let (got, _router, _inspector) =
        run_against_peer(LinkMode::Normal, Duration::from_millis(4500), false).await;
    let frames = decode(got);
    assert!(frames.iter().any(|m| matches!(
        m,
        MavMessage::COMMAND_LONG(c) if c.command == MavCmd::MAV_CMD_SET_MESSAGE_INTERVAL
    )));
}
