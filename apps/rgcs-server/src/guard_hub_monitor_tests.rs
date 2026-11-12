//! Monitor mode on the guard hub: the policy is capped at alerts and the executor refuses.

use rgcs_core::{GuardConsent, GuardLevel};
use rgcs_guard::Level;
use tokio::sync::broadcast;

use super::*;

fn l3_settings() -> GuardSettings {
    GuardSettings {
        enabled: true,
        consent: GuardConsent {
            monitoring: true,
            auto_ops: true,
            ..GuardConsent::default()
        },
        toilet_bowl: GuardLevel::L3,
        ..GuardSettings::default()
    }
}

#[test]
fn refusal_says_monitor_mode() {
    let mut st = HubState::new(l3_settings());
    st.monitor = true;
    let got = refusal(&st, 1, "a1", "LOITER", None, 0);
    assert_eq!(got, Some("monitor_mode".to_string()));
    st.monitor = false;
    assert_ne!(
        refusal(&st, 1, "a1", "LOITER", None, 0),
        Some("monitor_mode".to_string())
    );
}

#[test]
fn hub_in_monitor_mode_applies_l1_and_keeps_the_stored_settings() {
    let (tx, _rx) = broadcast::channel(16);
    let hub = GuardHub::new(tx);
    hub.apply_settings(l3_settings());
    assert_eq!(hub.lock().policy.effective_level(), Level::L3);
    hub.set_monitor_mode(true);
    assert_eq!(hub.lock().policy.effective_level(), Level::L1);
    assert_eq!(hub.settings().toilet_bowl, GuardLevel::L3);
    hub.apply_settings(l3_settings());
    assert_eq!(hub.lock().policy.effective_level(), Level::L1);
    hub.set_monitor_mode(false);
    assert_eq!(hub.lock().policy.effective_level(), Level::L3);
}
