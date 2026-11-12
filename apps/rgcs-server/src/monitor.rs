//! Monitor mode (listen-only): the deny-list of write APIs and the middleware that refuses
//! them with 403 `monitor_mode`, auditing each refusal. The guarantee that nothing reaches a
//! vehicle does not rest on this list (the transport choke point and the closed channels hold
//! anyway); the list gives the operator a clear answer instead of a timeout.

use axum::extract::{FromRequestParts, MatchedPath, Request, State};
use axum::http::{Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use rgcs_core::SysId;
use rgcs_store::audit::AuditInput;

use crate::api::err;
use crate::app::AppState;
use crate::auth::AuthUser;

pub const CODE: &str = "monitor_mode";
pub const MESSAGE: &str = "監視モードのため操作できません";

/// Routes refused in monitor mode; templates without the `/api` prefix.
pub const BLOCKED: &[(Method, &str)] = &[
    (Method::POST, "/vehicles/{sysid}/confirm"),
    (Method::POST, "/vehicles/{sysid}/command"),
    (Method::POST, "/vehicles/{sysid}/guided"),
    (Method::POST, "/vehicles/{sysid}/mission/upload"),
    (Method::GET, "/vehicles/{sysid}/mission"),
    (Method::PUT, "/vehicles/{sysid}/mission"),
    (Method::GET, "/vehicles/{sysid}/fence"),
    (Method::PUT, "/vehicles/{sysid}/fence"),
    (Method::GET, "/vehicles/{sysid}/rally"),
    (Method::PUT, "/vehicles/{sysid}/rally"),
    (Method::PUT, "/vehicles/{sysid}/params"),
    (Method::POST, "/vehicles/{sysid}/params/refresh"),
    (Method::POST, "/vehicles/{sysid}/calibration"),
    (Method::POST, "/vehicles/{sysid}/calibration/next"),
    (Method::POST, "/vehicles/{sysid}/calibration/cancel"),
    (Method::POST, "/vehicles/{sysid}/calibration/finish"),
    (Method::POST, "/vehicles/{sysid}/motor-test"),
    (Method::GET, "/vehicles/{sysid}/logs/fc"),
    (Method::POST, "/vehicles/{sysid}/logs/fetch"),
    (Method::POST, "/vehicles/{sysid}/camera/command"),
    (Method::POST, "/vehicles/{sysid}/roi/start"),
    (Method::POST, "/vehicles/{sysid}/roi/stop"),
];

/// True when `method route` is on the deny-list; `route` may carry the `/api` prefix.
pub fn blocked(method: &Method, route: &str) -> bool {
    let route = route.strip_prefix("/api").unwrap_or(route);
    BLOCKED.iter().any(|(m, r)| m == method && *r == route)
}

pub fn refused() -> Response {
    err(StatusCode::FORBIDDEN, CODE, MESSAGE)
}

/// The `{sysid}` of a `/vehicles/{sysid}/…` path, concrete or templated (`None` for a template).
pub fn sysid_of(path: &str) -> Option<SysId> {
    let path = path.strip_prefix("/api").unwrap_or(path);
    let mut parts = path.strip_prefix("/vehicles/")?.split('/');
    parts.next()?.parse().ok()
}

/// Concrete sysid from the URI path, the template from `MatchedPath` (falls back to the URI).
fn route_of(req: &Request) -> String {
    req.extensions()
        .get::<MatchedPath>()
        .map_or_else(|| req.uri().path(), MatchedPath::as_str)
        .to_owned()
}

pub async fn guard(State(app): State<AppState>, req: Request, next: Next) -> Response {
    if !app.monitor_mode {
        return next.run(req).await;
    }
    let route = route_of(&req);
    if !blocked(req.method(), &route) {
        return next.run(req).await;
    }
    let sysid = sysid_of(req.uri().path());
    let method = req.method().clone();
    let (mut parts, _body) = req.into_parts();
    let user = match AuthUser::from_request_parts(&mut parts, &app).await {
        Ok(AuthUser(op)) => op,
        Err(r) => return r,
    };
    let command = format!("{method} {route}");
    let entry = AuditInput {
        operator: &user.username,
        sysid,
        target: "monitor",
        command: &command,
        args: None,
        result: "rejected",
        reason: Some(CODE.to_owned()),
    };
    if let Err(e) = app.store.record_audit(entry).await {
        tracing::warn!("monitor-mode audit write failed: {e}");
    }
    refused().into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocked_matches_with_and_without_api_prefix() {
        assert!(blocked(&Method::POST, "/vehicles/{sysid}/command"));
        assert!(blocked(&Method::POST, "/api/vehicles/{sysid}/command"));
        assert!(blocked(&Method::GET, "/api/vehicles/{sysid}/mission"));
        assert!(!blocked(&Method::DELETE, "/api/vehicles/{sysid}/mission"));
    }

    #[test]
    fn reads_and_local_writes_are_not_blocked() {
        assert!(!blocked(&Method::GET, "/vehicles/{sysid}/params"));
        assert!(!blocked(&Method::PUT, "/assignments/{sysid}"));
        assert!(!blocked(&Method::POST, "/vehicles/{sysid}/messages/{id}/ack"));
        assert!(!blocked(&Method::PUT, "/vehicles/{sysid}/camera/profile"));
    }

    #[test]
    fn sysid_of_parses_vehicle_routes() {
        assert_eq!(sysid_of("/api/vehicles/7/command"), Some(7));
        assert_eq!(sysid_of("/api/missions/3"), None);
        assert_eq!(sysid_of("/api/vehicles/{sysid}/command"), None);
    }
}
