//! Monitor mode wired through `links::start`: nothing leaves any MAVLink socket, write paths
//! fail fast, a busy forward port is reported and retried, and normal mode is unchanged.

mod common;

use std::net::UdpSocket as StdUdp;
use std::time::Duration;

use axum::http::{Method, StatusCode};
use mavlink::dialects::ardupilotmega::{MavAutopilot, MavCmd, MavMessage, MavType, HEARTBEAT_DATA};
use mavlink::{MavHeader, MavlinkReader};
use rgcs_mavlink::{LinkMode, LinkUrl, Outgoing, Router};
use rgcs_server::app::{AppState, BROADCAST_CAPACITY};
use rgcs_server::links::{self, LinkPlan};
use rgcs_server::telemetry::{self, EventSinks};
use rgcs_store::Store;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, UdpSocket};
use tokio::sync::{broadcast, mpsc, Mutex};
use tokio::time::Instant;

async fn app() -> (AppState, mpsc::Receiver<rgcs_mavlink::QueuedCommand>) {
    let store = Store::open_memory().await.unwrap();
    let router = std::sync::Arc::new(Mutex::new(Router::default()));
    let (tx, _) = broadcast::channel(BROADCAST_CAPACITY);
    let (queue_tx, queue_rx) = mpsc::channel(32);
    (AppState::new(router, tx, store, queue_tx, false), queue_rx)
}

fn heartbeat_frame(seq: u8) -> Vec<u8> {
    let msg = MavMessage::HEARTBEAT(HEARTBEAT_DATA {
        mavtype: MavType::MAV_TYPE_QUADROTOR,
        autopilot: MavAutopilot::MAV_AUTOPILOT_ARDUPILOTMEGA,
        ..HEARTBEAT_DATA::DEFAULT
    });
    let header = MavHeader {
        system_id: 1,
        component_id: 1,
        sequence: seq,
    };
    let mut buf = Vec::new();
    mavlink::write_versioned_msg(&mut buf, mavlink::MavlinkVersion::V2, header, &msg).unwrap();
    buf
}

fn free_udp_port() -> u16 {
    StdUdp::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

fn udpin(port: u16) -> LinkUrl {
    format!("udpin:127.0.0.1:{port}").parse().unwrap()
}

#[tokio::test]
async fn monitor_server_links_send_nothing() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let primary: LinkUrl = format!("tcp:{}", listener.local_addr().unwrap()).parse().unwrap();
    let fport = free_udp_port();
    let plan = LinkPlan {
        mode: LinkMode::Monitor,
        primary: Some(primary),
        forward: Some(udpin(fport)),
    };
    let (state, queue_rx) = app().await;
    let s = links::start(&plan, state, queue_rx);
    let pump = tokio::spawn(telemetry::pump_events(
        s.events,
        s.state.tx.clone(),
        EventSinks::of(&s.state),
    ));
    let (stream, _) = listener.accept().await.unwrap();
    let (mut rd, mut wr) = stream.into_split();
    let udp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    udp.connect(("127.0.0.1", fport)).await.unwrap();
    let tcp_reader = tokio::spawn(async move {
        let mut total = 0usize;
        let mut buf = [0u8; 512];
        let end = Instant::now() + Duration::from_millis(3500);
        while let Ok(Ok(n)) = tokio::time::timeout_at(end, rd.read(&mut buf)).await {
            if n == 0 {
                break;
            }
            total += n;
        }
        total
    });
    let udp = std::sync::Arc::new(udp);
    let udp_rx = udp.clone();
    let udp_reader = tokio::spawn(async move {
        let mut buf = [0u8; 512];
        tokio::time::timeout(Duration::from_millis(3500), udp_rx.recv(&mut buf))
            .await
            .is_err()
    });
    let end = Instant::now() + Duration::from_secs(3);
    let mut seq = 0u8;
    while Instant::now() < end {
        wr.write_all(&heartbeat_frame(seq)).await.unwrap();
        let _ = udp.send(&heartbeat_frame(seq)).await;
        seq = seq.wrapping_add(1);
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    assert_eq!(tcp_reader.await.unwrap(), 0, "bytes reached the tcp peer");
    assert!(udp_reader.await.unwrap(), "the forward peer got a datagram");
    assert!(s.state.router.lock().await.state(1).is_some());
    assert!(s.state.monitor_mode);
    assert!(s.state.outgoing.is_closed());
    assert!(s.state.queue.is_closed());
    assert!(s.state.spawn_background().is_none());
    pump.abort();
    for t in s.tasks {
        t.abort();
    }
}

#[tokio::test]
async fn monitor_write_paths_fail_fast() {
    let plan = LinkPlan {
        mode: LinkMode::Monitor,
        primary: None,
        forward: Some(udpin(free_udp_port())),
    };
    let (state, queue_rx) = app().await;
    let s = links::start(&plan, state, queue_rx);
    let out = Outgoing {
        message: rgcs_mavlink::encode_param_request_read(1, "FENCE_ENABLE"),
    };
    let sent = tokio::time::timeout(Duration::from_millis(500), async {
        let mut results = Vec::new();
        for _ in 0..200 {
            results.push(s.state.outgoing.send(out.clone()).await.is_err());
        }
        results
    })
    .await
    .expect("send must not block");
    assert!(sent.iter().all(|failed| *failed));
    let (done, _rx) = tokio::sync::oneshot::channel();
    let job = rgcs_mavlink::QueuedCommand {
        sysid: 1,
        kind: rgcs_core::VehicleKind::Copter,
        vtol: false,
        vtol_state: rgcs_core::VtolState::default(),
        mode: "GUIDED".into(),
        cmd: rgcs_core::VehicleCommand::Disarm,
        done,
    };
    let q = tokio::time::timeout(Duration::from_millis(500), s.state.queue.send(job))
        .await
        .expect("queue send must not block");
    assert!(q.is_err());
    for t in s.tasks {
        t.abort();
    }
}

#[tokio::test]
async fn forward_port_in_use_is_reported_and_retried() {
    let holder = StdUdp::bind("127.0.0.1:0").unwrap();
    let port = holder.local_addr().unwrap().port();
    let plan = LinkPlan {
        mode: LinkMode::Monitor,
        primary: None,
        forward: Some(udpin(port)),
    };
    let (state, queue_rx) = app().await;
    let s = links::start(&plan, state, queue_rx);
    let stats = s.state.forward_stats.clone();
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        let snap = stats.snapshot(stats.now_ms());
        if !snap.connected && snap.last_error.as_deref().is_some_and(|e| !e.is_empty()) {
            break;
        }
        assert!(Instant::now() < deadline, "no last_error within 3 s");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    drop(holder);
    let deadline = Instant::now() + Duration::from_secs(5);
    while !stats.snapshot(stats.now_ms()).connected {
        assert!(
            Instant::now() < deadline,
            "never connected after the port was freed"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    for t in s.tasks {
        t.abort();
    }
}

#[tokio::test]
async fn normal_start_keeps_todays_wiring() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let primary: LinkUrl = format!("tcp:{}", listener.local_addr().unwrap()).parse().unwrap();
    let plan = LinkPlan {
        mode: LinkMode::Normal,
        primary: Some(primary),
        forward: None,
    };
    let (state, queue_rx) = app().await;
    let s = links::start(&plan, state, queue_rx);
    let (mut stream, _) = listener.accept().await.unwrap();
    let mut got = Vec::new();
    let mut buf = [0u8; 512];
    // A vehicle that streams nothing is asked for streams after 3 s.
    let end = Instant::now() + Duration::from_millis(4500);
    let mut seq = 0u8;
    while Instant::now() < end {
        stream.write_all(&heartbeat_frame(seq)).await.unwrap();
        seq = seq.wrapping_add(1);
        if let Ok(Ok(n)) = tokio::time::timeout(Duration::from_millis(200), stream.read(&mut buf)).await {
            got.extend_from_slice(&buf[..n]);
        }
    }
    let mut reader = MavlinkReader::new(std::io::Cursor::new(got));
    let mut saw_interval = false;
    while let Ok((_, m)) = reader.read_any_message::<MavMessage>() {
        saw_interval |=
            matches!(m, MavMessage::COMMAND_LONG(c) if c.command == MavCmd::MAV_CMD_SET_MESSAGE_INTERVAL);
    }
    assert!(saw_interval, "no SET_MESSAGE_INTERVAL");
    assert!(!s.state.outgoing.is_closed());
    assert!(!s.state.monitor_mode);
    for t in s.tasks {
        t.abort();
    }
}

/// One authenticated call with a body fit for its route; the status and how long it took.
async fn timed(
    http: &axum::Router,
    cookie: &str,
    method: &Method,
    path: &str,
    body: Option<serde_json::Value>,
) -> (StatusCode, Duration) {
    let start = Instant::now();
    let (status, _, _) = common::call(http, common::req(method.clone(), path, Some(cookie), body)).await;
    (status, start.elapsed())
}

#[tokio::test]
async fn monitor_server_stays_silent_while_apis_are_hammered() {
    use rgcs_server::monitor;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let primary: LinkUrl = format!("tcp:{}", listener.local_addr().unwrap()).parse().unwrap();
    let fport = free_udp_port();
    let plan = LinkPlan {
        mode: LinkMode::Monitor,
        primary: Some(primary),
        forward: Some(udpin(fport)),
    };
    let (state, queue_rx) = app().await;
    let s = links::start(&plan, state, queue_rx);
    let pump = tokio::spawn(telemetry::pump_events(
        s.events,
        s.state.tx.clone(),
        EventSinks::of(&s.state),
    ));
    let http = rgcs_server::app::build(s.state.clone(), None);
    let cookie = common::login(&http).await;
    let (stream, _) = listener.accept().await.unwrap();
    let (mut rd, mut wr) = stream.into_split();
    let udp = std::sync::Arc::new(UdpSocket::bind("127.0.0.1:0").await.unwrap());
    udp.connect(("127.0.0.1", fport)).await.unwrap();
    let tcp_reader = tokio::spawn(async move {
        let mut total = 0usize;
        let mut buf = [0u8; 512];
        let end = Instant::now() + Duration::from_millis(5500);
        while let Ok(Ok(n)) = tokio::time::timeout_at(end, rd.read(&mut buf)).await {
            if n == 0 {
                break;
            }
            total += n;
        }
        total
    });
    let udp_rx = udp.clone();
    let udp_reader = tokio::spawn(async move {
        let mut buf = [0u8; 512];
        tokio::time::timeout(Duration::from_millis(5500), udp_rx.recv(&mut buf))
            .await
            .is_err()
    });
    let feeder_udp = udp.clone();
    let feeder = tokio::spawn(async move {
        let mut seq = 0u8;
        loop {
            let _ = wr.write_all(&heartbeat_frame(seq)).await;
            let _ = feeder_udp.send(&heartbeat_frame(seq)).await;
            seq = seq.wrapping_add(1);
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    });
    let consent = serde_json::json!({ "monitoring": true, "auto_ops": true });
    let guard_put = serde_json::json!({ "enabled": true, "consent": consent, "toilet_bowl": "l3" });
    let mission = serde_json::to_value(rgcs_core::demo20()).unwrap();
    let reads = [
        (Method::GET, "/api/vehicles/1/params/pick", None),
        (Method::GET, "/api/vehicles/1/fence/params", None),
        (Method::POST, "/api/missions/validate?sysid=1", Some(mission)),
        (Method::PUT, "/api/guard/settings", Some(guard_put)),
    ];
    let end = Instant::now() + Duration::from_secs(3);
    let (mut blocked_seen, mut read_seen) = (0usize, 0usize);
    while Instant::now() < end {
        for (method, route) in monitor::BLOCKED {
            let path = format!("/api{}", route.replace("{sysid}", "1"));
            let body = (method != Method::GET).then(|| serde_json::json!({ "cmd": "arm" }));
            let (status, _) = timed(&http, &cookie, method, &path, body).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{method} {route}");
            blocked_seen += 1;
        }
        for (method, path, body) in &reads {
            let (status, took) = timed(&http, &cookie, method, path, body.clone()).await;
            assert!(
                took < Duration::from_millis(1500),
                "{method} {path} took {took:?}"
            );
            assert_ne!(status, StatusCode::FORBIDDEN, "{method} {path}");
            assert!(!status.is_server_error(), "{method} {path}: {status}");
            read_seen += 1;
        }
    }
    assert!(blocked_seen >= monitor::BLOCKED.len() && read_seen >= reads.len());
    feeder.abort();
    assert_eq!(tcp_reader.await.unwrap(), 0, "bytes reached the tcp peer");
    assert!(udp_reader.await.unwrap(), "the forward peer got a datagram");
    assert_eq!(
        s.state.guard.settings().toilet_bowl,
        rgcs_core::GuardLevel::L3,
        "the stored setting is kept"
    );
    pump.abort();
    for t in s.tasks {
        t.abort();
    }
}
