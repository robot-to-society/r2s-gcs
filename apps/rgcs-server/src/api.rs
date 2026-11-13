//! REST handlers. Every response is `{success, data}` or `{success:false, error}`.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use rgcs_core::{LinkStatus, ServerMessage, SysId, VehicleSummary};
use rgcs_store::audit::AuditInput;
use serde::Serialize;

use crate::app::AppState;
use crate::auth::AuthUser;

#[derive(Serialize)]
pub struct ApiError {
    pub code: &'static str,
    pub message: String,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Envelope<T: Serialize> {
    Ok { success: bool, data: T },
    Err { success: bool, error: ApiError },
}

pub fn ok<T: Serialize>(data: T) -> Response {
    Json(Envelope::Ok { success: true, data }).into_response()
}

pub fn err(status: StatusCode, code: &'static str, message: impl Into<String>) -> Response {
    let body = Envelope::<()>::Err {
        success: false,
        error: ApiError {
            code,
            message: message.into(),
        },
    };
    (status, Json(body)).into_response()
}

#[derive(Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Health {
    pub status: &'static str,
    pub hostname: String,
    pub version: &'static str,
    /// Build id (`<git sha>[-dirty]` from `scripts/build-pi.sh`, `dev` otherwise).
    pub build: &'static str,
    /// True while the seeded admin/admin account works; the login screen shows a badge.
    pub dev_mode: bool,
    /// Listen-only mode: every vehicle write is refused with 403 `monitor_mode`.
    pub monitor_mode: bool,
}

pub async fn health(State(app): State<AppState>) -> Response {
    ok(Health {
        status: "ok",
        hostname: app.hostname.clone(),
        version: env!("CARGO_PKG_VERSION"),
        build: crate::BUILD,
        dev_mode: app.dev_mode(),
        monitor_mode: app.monitor_mode,
    })
}

pub async fn list_vehicles(State(app): State<AppState>, AuthUser(_op): AuthUser) -> Response {
    let list: Vec<VehicleSummary> = app
        .router
        .lock()
        .await
        .states()
        .iter()
        .map(VehicleSummary::from)
        .collect();
    ok(list)
}

pub async fn get_vehicle(
    State(app): State<AppState>,
    AuthUser(_op): AuthUser,
    Path(sysid): Path<SysId>,
) -> Response {
    match app.router.lock().await.state(sysid) {
        Some(v) => ok(v.clone()),
        None => err(
            StatusCode::NOT_FOUND,
            "not_found",
            format!("vehicle {sysid} is not connected"),
        ),
    }
}

/// Drops a lost vehicle from the list (nothing is sent to it, so monitor mode allows it).
/// A connected vehicle is refused: it would reappear at the next frame anyway.
pub async fn forget_vehicle(
    State(app): State<AppState>,
    AuthUser(op): AuthUser,
    Path(sysid): Path<SysId>,
) -> Response {
    let removed = {
        let mut router = app.router.lock().await;
        match router.state(sysid).map(|v| v.link) {
            None => {
                return err(
                    StatusCode::NOT_FOUND,
                    "not_found",
                    format!("vehicle {sysid} is not known"),
                )
            }
            Some(link) if link != LinkStatus::Lost => {
                return err(
                    StatusCode::CONFLICT,
                    "vehicle_connected",
                    format!("vehicle {sysid} is still connected"),
                )
            }
            Some(_) => router.forget(sysid),
        }
    };
    if removed {
        app.link_stats.forget_system(sysid);
        app.forward_stats.forget_system(sysid);
        let _ = app.tx.send(ServerMessage::VehicleLost { sysid });
    }
    let audit = AuditInput {
        operator: &op.username,
        sysid: Some(sysid),
        target: "vehicle",
        command: "vehicle_forget",
        args: None,
        result: "ok",
        reason: None,
    };
    if let Err(e) = app.store.record_audit(audit).await {
        tracing::error!(error = %e, "audit write failed");
    }
    ok(serde_json::json!({ "sysid": sysid }))
}

#[derive(serde::Deserialize)]
pub struct Limit {
    pub limit: Option<u32>,
}

pub async fn audit_history(
    State(app): State<AppState>,
    AuthUser(_op): AuthUser,
    axum::extract::Query(q): axum::extract::Query<Limit>,
) -> Response {
    match app.store.recent_audit(q.limit.unwrap_or(50).min(500)).await {
        Ok(list) => ok(list),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal", e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelopes_have_the_documented_shape() {
        let ok = serde_json::to_string(&Envelope::Ok {
            success: true,
            data: 1,
        })
        .unwrap();
        assert_eq!(ok, r#"{"success":true,"data":1}"#);
        let e = Envelope::<()>::Err {
            success: false,
            error: ApiError {
                code: "not_found",
                message: "x".into(),
            },
        };
        assert_eq!(
            serde_json::to_string(&e).unwrap(),
            r#"{"success":false,"error":{"code":"not_found","message":"x"}}"#
        );
    }
}
