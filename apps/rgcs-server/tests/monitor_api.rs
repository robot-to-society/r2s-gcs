//! Monitor mode over HTTP: write routes answer 403 `monitor_mode` (audited), reads that would
//! ask the vehicle answer from the cache, the mode is reported, and normal mode is unchanged.

mod common;

use std::time::{Duration, Instant};

use axum::http::{Method, StatusCode};
use common::*;
use rgcs_server::monitor;
use serde_json::{json, Value};

fn concrete(route: &str) -> String {
    format!("/api{}", route.replace("{sysid}", "1"))
}

fn body_for(method: &Method) -> Option<Value> {
    (method != Method::GET).then(|| json!({ "cmd": "arm" }))
}

#[tokio::test]
async fn every_blocked_route_is_403_monitor_mode_and_audited() {
    let (app, state, mut queued, mut outgoing) = spawn_app_monitor().await;
    seed_copter(&state, 1, COPTER_STABILIZE, false, false).await;
    let cookie = login(&app).await;
    for (method, route) in monitor::BLOCKED {
        let path = concrete(route);
        let (status, body, _) = call(&app, req(method.clone(), &path, Some(&cookie), body_for(method))).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {route}");
        assert_eq!(error_code(&body), "monitor_mode", "{method} {route}");
        assert_eq!(body["error"]["message"], "監視モードのため操作できません");
    }
    assert!(queued.try_recv().is_err());
    assert!(outgoing.try_recv().is_err());
    let audit = state.store.recent_audit(500).await.unwrap();
    let rows: Vec<_> = audit
        .iter()
        .filter(|a| a.reason.as_deref() == Some("monitor_mode"))
        .collect();
    assert_eq!(rows.len(), monitor::BLOCKED.len());
    for row in &rows {
        assert_eq!(row.operator, "admin");
        assert_eq!(row.result, "rejected");
        assert_eq!(row.target, "monitor");
        assert_eq!(row.sysid, Some(1));
    }
    // The command carries the full `/api/...` template, not the nested remainder.
    assert!(rows
        .iter()
        .any(|r| r.command == "POST /api/vehicles/{sysid}/command"));
    assert!(rows.iter().all(|r| r.command.contains(" /api/vehicles/{sysid}/")));
}

#[tokio::test]
async fn blocked_route_without_session_is_401_and_not_audited() {
    let (app, state, _q, _o) = spawn_app_monitor().await;
    let (status, body, _) = call(
        &app,
        req(
            Method::POST,
            "/api/vehicles/1/command",
            None,
            Some(json!({ "cmd": "arm" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(error_code(&body), "unauthorized");
    assert!(state.store.recent_audit(50).await.unwrap().is_empty());
}

#[tokio::test]
async fn health_and_me_report_the_mode() {
    for (monitor_on, (app, _s)) in [
        (true, {
            let (a, s, _q, _o) = spawn_app_monitor().await;
            (a, s)
        }),
        (false, spawn_app().await),
    ] {
        let (_, health, _) = call(&app, req(Method::GET, "/api/health", None, None)).await;
        assert_eq!(health["data"]["monitor_mode"], monitor_on);
        let cookie = login(&app).await;
        let (_, me, _) = call(&app, req(Method::GET, "/api/auth/me", Some(&cookie), None)).await;
        assert_eq!(me["data"]["monitor_mode"], monitor_on);
    }
}

#[tokio::test]
async fn read_only_gets_answer_from_the_cache_without_waiting() {
    // A mission known from an earlier normal-mode run, written through the real PUT path.
    let (normal, state, link) = spawn_app_with_link().await;
    seed_copter(&state, 1, COPTER_STABILIZE, false, false).await;
    let normal_cookie = login(&normal).await;
    let stored = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let _fake = fake_vehicle_mission(link, state.missions.clone(), 1, stored, FakeMode::Normal);
    let plan = serde_json::to_value(rgcs_core::demo20()).unwrap();
    let put = req(
        Method::PUT,
        "/api/vehicles/1/mission",
        Some(&normal_cookie),
        Some(plan),
    );
    assert_eq!(call(&normal, put).await.0, StatusCode::OK);
    assert!(state.missions.known(1).is_some());
    // The monitor-mode app gets its own outgoing queue that no fake consumes: any frame
    // sent to the vehicle stays visible in `probe`.
    let (probe_tx, mut probe) = tokio::sync::mpsc::channel(16);
    let state = state.with_outgoing(probe_tx).with_monitor_mode(true);
    let app = rgcs_server::app::build(state, None);
    let cookie = login(&app).await;
    for path in [
        "/api/vehicles/1/params/pick?names=WPNAV_SPEED",
        "/api/vehicles/1/fence/params",
    ] {
        let started = Instant::now();
        let (status, _, _) = call(&app, req(Method::GET, path, Some(&cookie), None)).await;
        assert_eq!(status, StatusCode::OK, "{path}");
        assert!(started.elapsed() < Duration::from_millis(1500), "{path} waited");
    }
    let known = req(Method::GET, "/api/vehicles/1/mission/known", Some(&cookie), None);
    let (status, body, _) = call(&app, known).await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["data"].is_null());
    assert!(probe.try_recv().is_err(), "a frame was sent to the vehicle");
}

#[tokio::test]
async fn normal_mode_is_unchanged() {
    let (app, state, mut queued, _o) = spawn_app_recording().await;
    seed_copter(&state, 1, COPTER_STABILIZE, false, false).await;
    let cookie = login(&app).await;
    let (_, body, _) = call(
        &app,
        req(
            Method::POST,
            "/api/vehicles/1/confirm",
            Some(&cookie),
            Some(json!({ "cmd": "arm" })),
        ),
    )
    .await;
    let token = body["data"]["confirm_token"].as_str().unwrap().to_string();
    let (status, _, _) = call(
        &app,
        req(
            Method::POST,
            "/api/vehicles/1/command",
            Some(&cookie),
            Some(json!({ "cmd": "arm", "confirm_token": token })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let sent = tokio::time::timeout(Duration::from_secs(2), queued.recv()).await;
    assert!(matches!(sent, Ok(Some(_))), "the command reached the queue");
}
