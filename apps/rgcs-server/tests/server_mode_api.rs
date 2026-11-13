//! 運用モード in the app settings: admin only, stored, audited, and a change asks the server to
//! restart; normal mode is refused without a `mavlink_url` (the server could not start).

mod common;

use std::time::Duration;

use axum::http::{Method, StatusCode};
use common::*;
use rgcs_server::app::{self, AppState};
use rgcs_server::network::NetworkConfig;
use rgcs_store::app_settings::MONITOR_MODE;
use serde_json::json;

fn with_url(state: AppState, url: &str) -> (axum::Router, AppState) {
    let state = state.with_network(NetworkConfig {
        mavlink_url: url.into(),
        ..NetworkConfig::default()
    });
    (app::build(state.clone(), None), state)
}

fn put_mode(monitor: bool) -> serde_json::Value {
    json!({ "server": { "monitor_mode": monitor } })
}

async fn restart_requested(state: &AppState) -> bool {
    tokio::time::timeout(Duration::from_secs(2), state.restart.wait())
        .await
        .is_ok()
}

#[tokio::test]
async fn get_reports_the_running_mode_and_whether_normal_mode_can_start() {
    let (_a, s) = spawn_app().await;
    let (app, _state) = with_url(s, "udpin:127.0.0.1:14551");
    let cookie = login(&app).await;
    let (_, body, _) = call(&app, req(Method::GET, "/api/settings/app", Some(&cookie), None)).await;
    assert_eq!(
        body["data"]["server"],
        json!({ "monitor_mode": false, "can_normal": true })
    );
}

#[tokio::test]
async fn switching_to_monitor_stores_audits_and_restarts() {
    let (_a, s) = spawn_app().await;
    let (app, state) = with_url(s, "udpin:127.0.0.1:14551");
    let cookie = login(&app).await;
    let (status, body, _) = call(
        &app,
        req(
            Method::PUT,
            "/api/settings/app",
            Some(&cookie),
            Some(put_mode(true)),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["restarting"], true);
    assert_eq!(
        state.store.app_setting(MONITOR_MODE).await.unwrap().as_deref(),
        Some("true")
    );
    assert!(restart_requested(&state).await);
    let audit = state.store.recent_audit(10).await.unwrap();
    assert!(audit
        .iter()
        .any(|a| a.command == "server_mode_put" && a.operator == "admin"));
}

#[tokio::test]
async fn the_mode_already_running_does_not_restart() {
    let (_a, s) = spawn_app().await;
    let (app, state) = with_url(s, "udpin:127.0.0.1:14551");
    let cookie = login(&app).await;
    let (status, body, _) = call(
        &app,
        req(
            Method::PUT,
            "/api/settings/app",
            Some(&cookie),
            Some(put_mode(false)),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["restarting"], false);
    assert!(!state.restart.requested());
}

#[tokio::test]
async fn normal_mode_without_a_mavlink_url_is_refused() {
    let (_a, s, _q, _o) = spawn_app_monitor().await;
    let (app, state) = with_url(s.with_monitor_mode(true), "");
    let cookie = login(&app).await;
    let (status, body, _) = call(
        &app,
        req(
            Method::PUT,
            "/api/settings/app",
            Some(&cookie),
            Some(put_mode(false)),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error_code(&body), "no_mavlink_url");
    assert!(!state.restart.requested());
    assert_eq!(state.store.app_setting(MONITOR_MODE).await.unwrap(), None);
}

#[tokio::test]
async fn an_operator_cannot_change_the_mode() {
    let (_a, s) = spawn_app().await;
    let (app, state) = with_url(s, "udpin:127.0.0.1:14551");
    state
        .store
        .create_user("op", "operator-pw", rgcs_core::operator::Role::Operator)
        .await
        .unwrap();
    let op = login_as(&app, "op", "operator-pw").await;
    let (status, _, _) = call(
        &app,
        req(Method::PUT, "/api/settings/app", Some(&op), Some(put_mode(true))),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(!state.restart.requested());
}

#[tokio::test]
async fn the_mode_is_changed_alone_so_nothing_is_half_saved() {
    let (_a, s) = spawn_app().await;
    let (app, state) = with_url(s, "udpin:127.0.0.1:14551");
    let cookie = login(&app).await;
    let body = json!({ "server": { "monitor_mode": true }, "map": { "track_minutes": 5000 } });
    let (status, resp, _) = call(
        &app,
        req(Method::PUT, "/api/settings/app", Some(&cookie), Some(body)),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&resp), "server_mode_alone");
    assert_eq!(state.store.app_setting(MONITOR_MODE).await.unwrap(), None);
    assert!(!state.restart.requested());
}

#[tokio::test]
async fn saving_the_running_mode_records_it_without_a_restart() {
    let (_a, s) = spawn_app().await;
    let (app, state) = with_url(s, "udpin:127.0.0.1:14551");
    let cookie = login(&app).await;
    let (status, _, _) = call(
        &app,
        req(
            Method::PUT,
            "/api/settings/app",
            Some(&cookie),
            Some(put_mode(false)),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        state.store.app_setting(MONITOR_MODE).await.unwrap().as_deref(),
        Some("false")
    );
    assert!(!state.restart.requested());
}
