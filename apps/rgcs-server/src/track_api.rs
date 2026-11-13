//! `GET /api/tracks?since=&until=&sysid=`: recorded tracks per vehicle, oldest first, as compact
//! `[ts, lat, lon, alt_rel, alt_msl, armed]` rows (a day of one vehicle is ~86 k rows).

use std::collections::BTreeMap;

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::Response;
use rgcs_core::SysId;
use serde::Deserialize;

use crate::api::{err, ok};
use crate::app::AppState;
use crate::auth::AuthUser;

#[derive(Deserialize)]
pub struct Window {
    pub since: u64,
    pub until: Option<u64>,
    pub sysid: Option<SysId>,
}

type Row = (u64, f64, f64, f32, f32, u8);

pub async fn list(State(app): State<AppState>, AuthUser(_op): AuthUser, Query(w): Query<Window>) -> Response {
    let until = w.until.unwrap_or(u64::MAX);
    if w.since > until {
        return err(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "since must not be after until",
        );
    }
    let points = match app.store.track_points(w.sysid, w.since, until).await {
        Ok(p) => p,
        Err(e) => return err(StatusCode::INTERNAL_SERVER_ERROR, "internal", e.to_string()),
    };
    let mut out: BTreeMap<SysId, Vec<Row>> = BTreeMap::new();
    for p in points {
        out.entry(p.sysid)
            .or_default()
            .push((p.ts, p.lat, p.lon, p.alt_rel, p.alt_msl, u8::from(p.armed)));
    }
    ok(out)
}
