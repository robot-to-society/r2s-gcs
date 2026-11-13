//! 運用モード from the app settings (user 2026-11-13): the stored choice wins over config.toml
//! `[monitor] enabled`; saving a different mode restarts the server ([`RESTART_EXIT_CODE`]).

use std::time::Duration;

use axum::http::StatusCode;
use axum::response::Response;
use rgcs_core::operator::{Operator, Role};
use rgcs_store::app_settings::MONITOR_MODE;
use rgcs_store::audit::AuditInput;
use serde::{Deserialize, Serialize};

use crate::api::err;
use crate::app::AppState;
use crate::config::Config;

/// The answer is sent before the restart starts.
const RESTART_DELAY: Duration = Duration::from_millis(500);

/// 運用モード in `GET /api/settings/app`.
#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct ServerModeSettings {
    /// The mode the server runs in now.
    pub monitor_mode: bool,
    /// Normal mode needs a `mavlink_url` in config.toml.
    pub can_normal: bool,
}

impl ServerModeSettings {
    pub fn of(app: &AppState) -> Self {
        Self {
            monitor_mode: app.monitor_mode,
            can_normal: !app.network.mavlink_url.trim().is_empty(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ServerModePut {
    pub monitor_mode: Option<bool>,
}

fn refuse(status: StatusCode, code: &'static str, message: &str) -> Box<Response> {
    Box::new(err(status, code, message))
}

/// Stores and audits a mode change (admin only); `Ok(true)` when the server must restart,
/// `Ok(false)` when `want` is the running mode.
pub async fn put(app: &AppState, op: &Operator, want: bool) -> Result<bool, Box<Response>> {
    if op.role != Role::Admin {
        return Err(refuse(StatusCode::FORBIDDEN, "forbidden", "admin role required"));
    }
    if want == app.monitor_mode {
        return Ok(false);
    }
    if !want && !ServerModeSettings::of(app).can_normal {
        return Err(refuse(
            StatusCode::CONFLICT,
            "no_mavlink_url",
            "normal mode needs mavlink_url in config.toml",
        ));
    }
    if app.missions.any_busy() {
        return Err(refuse(
            StatusCode::CONFLICT,
            "busy",
            "a mission transfer is running",
        ));
    }
    let value = if want { "true" } else { "false" };
    if let Err(e) = app.store.put_app_setting(MONITOR_MODE, value).await {
        return Err(refuse(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            &e.to_string(),
        ));
    }
    let audit = AuditInput {
        operator: &op.username,
        sysid: None,
        target: "settings",
        command: "server_mode_put",
        args: Some(serde_json::json!({ "monitor_mode": want }).to_string()),
        result: "ok",
        reason: None,
    };
    if let Err(e) = app.store.record_audit(audit).await {
        tracing::error!(error = %e, "audit write failed");
    }
    Ok(true)
}

/// Requests the restart after the answer had time to leave.
pub fn restart_soon(app: &AppState) {
    let restart = app.restart.clone();
    tokio::spawn(async move {
        tokio::time::sleep(RESTART_DELAY).await;
        restart.request();
    });
}

/// Exit code of a restart the operator asked for; systemd (`Restart=always`) and `scripts/dev.sh`
/// start the server again.
pub const RESTART_EXIT_CODE: i32 = 75;

/// Asks `main` to shut down gracefully and exit with [`RESTART_EXIT_CODE`].
#[derive(Debug, Clone)]
pub struct RestartSignal {
    tx: std::sync::Arc<tokio::sync::watch::Sender<bool>>,
}

impl Default for RestartSignal {
    fn default() -> Self {
        Self {
            tx: std::sync::Arc::new(tokio::sync::watch::channel(false).0),
        }
    }
}

impl RestartSignal {
    pub fn request(&self) {
        self.tx.send_replace(true);
    }

    pub fn requested(&self) -> bool {
        *self.tx.borrow()
    }

    /// Resolves once a restart was requested (at once if it already was).
    pub async fn wait(&self) {
        let mut rx = self.tx.subscribe();
        let _ = rx.wait_for(|on| *on).await;
    }
}

/// `config` with `[monitor] enabled` replaced by the stored choice (`"true"` / `"false"`);
/// anything else leaves config.toml in charge.
pub fn with_stored_mode(config: Config, stored: Option<&str>) -> Config {
    let enabled = match stored {
        Some("true") => true,
        Some("false") => false,
        _ => return config,
    };
    Config {
        monitor: crate::config::MonitorConfig {
            enabled,
            ..config.monitor.clone()
        },
        ..config
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_requested_restart_wakes_the_waiter_and_is_remembered() {
        let r = RestartSignal::default();
        assert!(!r.requested());
        let waiter = tokio::spawn({
            let r = r.clone();
            async move { r.wait().await }
        });
        r.request();
        tokio::time::timeout(std::time::Duration::from_secs(1), waiter)
            .await
            .unwrap()
            .unwrap();
        assert!(r.requested());
        // a wait that starts after the request returns at once
        tokio::time::timeout(std::time::Duration::from_secs(1), r.wait())
            .await
            .unwrap();
    }

    #[test]
    fn the_stored_choice_wins_over_config_toml() {
        let on = Config::parse("[monitor]\nenabled = true").unwrap();
        let off = Config::parse("").unwrap();
        assert!(!with_stored_mode(on.clone(), Some("false")).monitor.enabled);
        assert!(with_stored_mode(off.clone(), Some("true")).monitor.enabled);
        assert!(with_stored_mode(on.clone(), None).monitor.enabled);
        assert!(!with_stored_mode(off.clone(), Some("garbage")).monitor.enabled);
        // the forward port stays the configured one
        assert_eq!(
            with_stored_mode(off, Some("true")).monitor.forward_listen,
            "0.0.0.0:14552"
        );
    }
}
