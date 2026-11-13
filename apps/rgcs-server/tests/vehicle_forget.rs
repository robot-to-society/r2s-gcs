//! Removing a lost vehicle from the list (`DELETE /api/vehicles/{sysid}`): only a lost one,
//! audited, the clients hear `vehicle_lost`, nothing is sent to any vehicle, and it works in
//! monitor mode too (it changes the server's list, not the vehicle).

mod common;

use axum::http::{Method, StatusCode};
use common::*;
use rgcs_core::ServerMessage;

async fn listed(app: &axum::Router, cookie: &str) -> Vec<u64> {
    let (_, body, _) = call(app, req(Method::GET, "/api/vehicles", Some(cookie), None)).await;
    body["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["sysid"].as_u64().unwrap())
        .collect()
}

#[tokio::test]
async fn a_lost_vehicle_is_removed_audited_and_announced() {
    let (app, state) = spawn_app().await;
    seed_vehicle(&state, 1, true, true).await;
    seed_vehicle(&state, 2, false, false).await;
    let cookie = login(&app).await;
    let mut ws = state.tx.subscribe();
    let (status, _, _) = call(&app, req(Method::DELETE, "/api/vehicles/1", Some(&cookie), None)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed(&app, &cookie).await, vec![2]);
    let mut announced = false;
    while let Ok(m) = ws.try_recv() {
        announced |= m == ServerMessage::VehicleLost { sysid: 1 };
    }
    assert!(announced, "clients must hear vehicle_lost");
    let audit = state.store.recent_audit(10).await.unwrap();
    let row = audit
        .iter()
        .find(|a| a.command == "vehicle_forget")
        .expect("audited");
    assert_eq!(
        (row.sysid, row.result.as_str(), row.operator.as_str()),
        (Some(1), "ok", "admin")
    );
}

#[tokio::test]
async fn a_connected_vehicle_is_not_removed() {
    let (app, state) = spawn_app().await;
    seed_vehicle(&state, 1, false, false).await;
    let cookie = login(&app).await;
    let (status, body, _) = call(&app, req(Method::DELETE, "/api/vehicles/1", Some(&cookie), None)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error_code(&body), "vehicle_connected");
    assert_eq!(listed(&app, &cookie).await, vec![1]);
}

#[tokio::test]
async fn an_unknown_vehicle_is_404() {
    let (app, _state) = spawn_app().await;
    let cookie = login(&app).await;
    let (status, body, _) = call(&app, req(Method::DELETE, "/api/vehicles/9", Some(&cookie), None)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error_code(&body), "not_found");
}

#[tokio::test]
async fn monitor_mode_allows_removing_a_lost_vehicle_and_sends_nothing() {
    let (app, state, mut queued, mut outgoing) = spawn_app_monitor().await;
    seed_vehicle(&state, 1, false, true).await;
    let cookie = login(&app).await;
    let (status, _, _) = call(&app, req(Method::DELETE, "/api/vehicles/1", Some(&cookie), None)).await;
    assert_eq!(status, StatusCode::OK);
    assert!(listed(&app, &cookie).await.is_empty());
    assert!(queued.try_recv().is_err());
    assert!(outgoing.try_recv().is_err());
}

#[tokio::test]
async fn removing_a_vehicle_also_drops_it_from_the_link_statistics() {
    use mavlink::dialects::ardupilotmega::{MavMessage, HEARTBEAT_DATA};
    use mavlink::MavHeader;
    let (app, state) = spawn_app().await;
    seed_vehicle(&state, 1, false, true).await;
    let hb = MavMessage::HEARTBEAT(HEARTBEAT_DATA::DEFAULT);
    let header = MavHeader {
        system_id: 1,
        component_id: 1,
        sequence: 0,
    };
    state.link_stats.record(&header, &hb, 0);
    state.forward_stats.record(&header, &hb, 0);
    let cookie = login(&app).await;
    let (status, _, _) = call(&app, req(Method::DELETE, "/api/vehicles/1", Some(&cookie), None)).await;
    assert_eq!(status, StatusCode::OK);
    assert!(state.link_stats.snapshot(0).components.is_empty());
    assert!(state.forward_stats.snapshot(0).components.is_empty());
}
