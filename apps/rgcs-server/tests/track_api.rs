//! Server-side tracks: the recorder stores connected, positioned vehicles; `GET /api/tracks`
//! returns them per vehicle as `[ts, lat, lon, alt_rel, alt_msl, armed]` rows, oldest first.

mod common;

use axum::http::{Method, StatusCode};
use common::*;
use rgcs_server::track_record::{record_once, Sampler};
use rgcs_store::tracks::TrackPoint;

fn pt(sysid: u8, ts: u64, alt_rel: f32) -> TrackPoint {
    TrackPoint {
        sysid,
        ts,
        lat: 35.0,
        lon: 138.5,
        alt_rel,
        alt_msl: alt_rel + 2.0,
        armed: true,
    }
}

#[tokio::test]
async fn the_recorder_stores_a_connected_positioned_vehicle() {
    let (_app, state) = spawn_app().await;
    seed_vehicle(&state, 1, true, false).await;
    seed_position(&state, 1, 35.0152357, 138.5295886, 3).await;
    seed_vehicle(&state, 2, false, false).await; // no position: not recorded
    let mut sampler = Sampler::default();
    assert_eq!(record_once(&state, &mut sampler, 5_000).await, 1);
    assert_eq!(
        record_once(&state, &mut sampler, 6_000).await,
        0,
        "no move, no new point"
    );
    let stored = state.store.track_points(None, 0, u64::MAX).await.unwrap();
    assert_eq!(stored.len(), 1);
    assert_eq!((stored[0].sysid, stored[0].ts, stored[0].armed), (1, 5_000, true));
    assert!((stored[0].lat - 35.0152357).abs() < 1e-6);
}

#[tokio::test]
async fn tracks_come_back_per_vehicle_within_the_window() {
    let (app, state) = spawn_app().await;
    state
        .store
        .record_track_points(&[
            pt(1, 1_000, 10.0),
            pt(1, 2_000, 50.0),
            pt(2, 1_500, 5.0),
            pt(1, 9_000, 0.0),
        ])
        .await
        .unwrap();
    let cookie = login(&app).await;
    let (status, body, _) = call(
        &app,
        req(
            Method::GET,
            "/api/tracks?since=1000&until=5000",
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body["data"]["1"],
        serde_json::json!([
            [1000, 35.0, 138.5, 10.0, 12.0, 1],
            [2000, 35.0, 138.5, 50.0, 52.0, 1]
        ])
    );
    assert_eq!(body["data"]["2"].as_array().unwrap().len(), 1);
    let (_, one, _) = call(
        &app,
        req(
            Method::GET,
            "/api/tracks?since=0&until=86400000&sysid=2",
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert!(one["data"].get("1").is_none());
    assert_eq!(one["data"]["2"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn a_reversed_window_is_400_and_a_missing_session_401() {
    let (app, _state) = spawn_app().await;
    let (status, _, _) = call(&app, req(Method::GET, "/api/tracks?since=0", None, None)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let cookie = login(&app).await;
    let (status, body, _) = call(
        &app,
        req(
            Method::GET,
            "/api/tracks?since=5000&until=1000",
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&body), "bad_request");
}

#[tokio::test]
async fn one_request_spans_at_most_a_day() {
    let (app, _state) = spawn_app().await;
    let cookie = login(&app).await;
    let day = 86_400_000u64;
    let (status, _, _) = call(
        &app,
        req(
            Method::GET,
            &format!("/api/tracks?since=0&until={day}"),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, body, _) = call(
        &app,
        req(
            Method::GET,
            &format!("/api/tracks?since=0&until={}", day + 1),
            Some(&cookie),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code(&body), "window_too_long");
    // no `until` means now: a since far in the past is too long
    let (status, _, _) = call(&app, req(Method::GET, "/api/tracks?since=0", Some(&cookie), None)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}
