//! Monitor mode: a link that only listens. Not one byte may reach the peer, even with a
//! command queued and flight-controller heartbeats arriving; normal mode still asks for streams.

use std::io::Cursor;
use std::sync::Arc;
use std::time::Duration;

use mavlink::dialects::ardupilotmega::{
    MavAutopilot, MavCmd, MavMessage, MavType, COMMAND_LONG_DATA, HEARTBEAT_DATA, SYS_STATUS_DATA,
};
use mavlink::{MavHeader, MavlinkReader};
use rgcs_core::{InspectorDir, LinkStatus};
use rgcs_mavlink::{
    run_link_with, Inspector, LinkChannels, LinkMode, LinkOptions, LinkStats, LinkUrl, Outgoing, Router,
    RouterEvent,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, UdpSocket};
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

/// Real sockets and paused time do not mix while a datagram is in flight: tokio auto-advances
/// the clock whenever the runtime is idle, even if it is only waiting for the socket. So the
/// peers send in real time, we wait out the frames still in flight, and only then freeze the
/// clock. From here on nothing arrives and time moves only when the test sleeps.
async fn settle_then_pause() {
    tokio::time::sleep(Duration::from_millis(300)).await;
    tokio::time::pause();
}

fn free_udp_port() -> u16 {
    let socket = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    socket.local_addr().unwrap().port()
}

fn udp_forward(port: u16) -> LinkUrl {
    format!("udpin:127.0.0.1:{port}").parse().unwrap()
}

fn frame(sysid: u8, compid: u8, seq: u8, msg: &MavMessage) -> Vec<u8> {
    let header = MavHeader {
        system_id: sysid,
        component_id: compid,
        sequence: seq,
    };
    let mut buf = Vec::new();
    mavlink::write_versioned_msg(&mut buf, mavlink::MavlinkVersion::V2, header, msg).unwrap();
    buf
}

fn mp_heartbeat() -> MavMessage {
    MavMessage::HEARTBEAT(HEARTBEAT_DATA {
        mavtype: MavType::MAV_TYPE_GCS,
        autopilot: MavAutopilot::MAV_AUTOPILOT_INVALID,
        ..HEARTBEAT_DATA::DEFAULT
    })
}

async fn mp_socket(port: u16) -> UdpSocket {
    let mp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    mp.connect(("127.0.0.1", port)).await.unwrap();
    mp
}

#[tokio::test]
async fn monitor_forward_listener_sends_nothing() {
    let port = free_udp_port();
    let router = Arc::new(Mutex::new(Router::default()));
    let (ch, _events, out_tx) = channels(Inspector::default());
    out_tx.send(arm()).await.unwrap();
    let opts = LinkOptions::new(LinkMode::Monitor, Instant::now());
    let task = tokio::spawn(run_link_with(udp_forward(port), router.clone(), ch, opts));
    let mp = mp_socket(port).await;
    let reader = tokio::spawn({
        let mp = Arc::new(mp);
        let rx = mp.clone();
        async move {
            let sender = async {
                let end = Instant::now() + Duration::from_secs(3);
                let mut seq = 0u8;
                while Instant::now() < end {
                    for (sys, comp, msg) in [
                        (1, 1, fc_heartbeat()),
                        (1, 1, sys_status()),
                        (255, 190, mp_heartbeat()),
                    ] {
                        let _ = mp.send(&frame(sys, comp, seq, &msg)).await;
                        seq = seq.wrapping_add(1);
                    }
                    tokio::time::sleep(Duration::from_millis(200)).await;
                }
            };
            let mut buf = [0u8; 512];
            let (got, ()) = tokio::join!(
                tokio::time::timeout(Duration::from_millis(3500), rx.recv(&mut buf)),
                sender
            );
            got.is_err()
        }
    });
    assert!(reader.await.unwrap(), "forward listener answered with a datagram");
    assert!(router.lock().await.state(1).is_some());
    assert!(router.lock().await.state(255).is_none());
    task.abort();
}

#[tokio::test]
async fn forwarded_stream_that_stops_goes_lost() {
    let port = free_udp_port();
    let router = Arc::new(Mutex::new(Router::default()));
    let (ch, mut events, _out_tx) = channels(Inspector::default());
    let opts = LinkOptions::new(LinkMode::Monitor, Instant::now());
    let task = tokio::spawn(run_link_with(udp_forward(port), router.clone(), ch, opts));
    let mp = mp_socket(port).await;
    let mut seq = 0u8;
    loop {
        let _ = mp.send(&frame(1, 1, seq, &fc_heartbeat())).await;
        seq = seq.wrapping_add(1);
        tokio::time::sleep(Duration::from_millis(100)).await;
        if router.lock().await.state(1).is_some() {
            break;
        }
    }
    settle_then_pause().await;
    let mut seen = Vec::new();
    for _ in 0..11 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        while let Ok(ev) = events.try_recv() {
            if let RouterEvent::LinkChanged { sysid: 1, to, .. } = ev {
                seen.push(to);
            }
        }
    }
    task.abort();
    assert_eq!(seen, vec![LinkStatus::Delay, LinkStatus::Lost]);
}

/// The forward link feeds sysid 1 for 2 s; a TCP link started 1.5 s later feeds it until t = 4 s
/// and then both go quiet. With one shared origin the vehicle is still `Delay` 9.5 s after the
/// last frame and `Lost` 10.5 s after it; a link with its own (later) origin would skew the
/// stored `last_rx_ms` by the stagger and flip that by 1.5 s.
#[tokio::test]
async fn one_slot_for_a_sysid_heard_on_two_links() {
    let origin = Instant::now();
    let router = Arc::new(Mutex::new(Router::default()));
    let port = free_udp_port();
    let (fwd_ch, _e1, fwd_out) = channels(Inspector::default());
    fwd_out.send(arm()).await.unwrap();
    let fwd_opts = LinkOptions::new(LinkMode::Monitor, origin);
    let fwd = tokio::spawn(run_link_with(udp_forward(port), router.clone(), fwd_ch, fwd_opts));
    let mp = Arc::new(mp_socket(port).await);
    let mp_feed = tokio::spawn({
        let mp = mp.clone();
        async move {
            let mut seq = 0u8;
            for _ in 0..10 {
                let _ = mp.send(&frame(1, 1, seq, &fc_heartbeat())).await;
                seq = seq.wrapping_add(1);
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    });
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let (url, listener) = tcp_vehicle().await;
    let (tcp_ch, _e2, tcp_out) = channels(Inspector::default());
    tcp_out.send(arm()).await.unwrap();
    let tcp_opts = LinkOptions::new(LinkMode::Monitor, origin);
    let tcp = tokio::spawn(run_link_with(url, router.clone(), tcp_ch, tcp_opts));
    let (stream, _) = listener.accept().await.unwrap();
    let (mut rd, mut wr) = stream.into_split();
    let tcp_read = tokio::spawn(async move {
        let mut buf = [0u8; 64];
        tokio::time::timeout(Duration::from_secs(20), rd.read(&mut buf))
            .await
            .is_err()
    });
    feed_tcp(&mut wr, Duration::from_millis(2500), false).await;
    mp_feed.await.unwrap();
    settle_then_pause().await;
    let last_frame = Instant::now();
    {
        let r = router.lock().await;
        assert_eq!(r.states().len(), 1);
        assert_eq!(r.state(1).unwrap().link, LinkStatus::Ok);
    }
    // Both links tick the shared router, so sample every 100 ms: no tick may see Lost early.
    for step in 80..=90 {
        tokio::time::sleep_until(last_frame + Duration::from_millis(step * 100)).await;
        let link = router.lock().await.state(1).unwrap().link;
        assert_ne!(
            link,
            LinkStatus::Lost,
            "lost {} ms after the last frame",
            step * 100
        );
    }
    tokio::time::sleep_until(last_frame + Duration::from_millis(10500)).await;
    assert_eq!(router.lock().await.state(1).unwrap().link, LinkStatus::Lost);
    let mut buf = [0u8; 64];
    let silent = tokio::time::timeout(Duration::from_millis(100), mp.recv(&mut buf)).await;
    assert!(silent.is_err(), "forward peer received a datagram");
    assert!(tcp_read.await.unwrap(), "tcp peer received bytes");
    fwd.abort();
    tcp.abort();
}
