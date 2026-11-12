//! Link health from the age of the last HEARTBEAT: 3 s → delay, 10 s → lost.

use mavlink::dialects::ardupilotmega::{MavAutopilot, MavType, HEARTBEAT_DATA};
use rgcs_core::LinkStatus;

pub const DELAY_MS: u64 = 3_000;
pub const LOST_MS: u64 = 10_000;

pub fn link_status(age_ms: u64) -> LinkStatus {
    if age_ms >= LOST_MS {
        LinkStatus::Lost
    } else if age_ms >= DELAY_MS {
        LinkStatus::Delay
    } else {
        LinkStatus::Ok
    }
}

/// GCS / companion computers send `MAV_AUTOPILOT_INVALID`; only real flight controllers count.
pub fn is_flight_controller(autopilot: MavAutopilot) -> bool {
    autopilot != MavAutopilot::MAV_AUTOPILOT_INVALID
}

/// Components that heartbeat but are never a vehicle, whatever autopilot they claim
/// (Mission Planner sends `MAV_TYPE_GCS` with a generic autopilot).
pub const NON_VEHICLE_TYPES: [MavType; 5] = [
    MavType::MAV_TYPE_GCS,
    MavType::MAV_TYPE_ONBOARD_CONTROLLER,
    MavType::MAV_TYPE_GIMBAL,
    MavType::MAV_TYPE_CAMERA,
    MavType::MAV_TYPE_ADSB,
];

/// A heartbeat that announces a vehicle: a real autopilot on a vehicle type.
pub fn is_vehicle_heartbeat(hb: &HEARTBEAT_DATA) -> bool {
    is_flight_controller(hb.autopilot) && !NON_VEHICLE_TYPES.contains(&hb.mavtype)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thresholds() {
        assert_eq!(link_status(0), LinkStatus::Ok);
        assert_eq!(link_status(2_999), LinkStatus::Ok);
        assert_eq!(link_status(3_000), LinkStatus::Delay);
        assert_eq!(link_status(9_999), LinkStatus::Delay);
        assert_eq!(link_status(10_000), LinkStatus::Lost);
    }

    #[test]
    fn non_vehicle_types_are_rejected_whatever_the_autopilot() {
        let hb = |mavtype, autopilot| HEARTBEAT_DATA {
            mavtype,
            autopilot,
            ..HEARTBEAT_DATA::DEFAULT
        };
        for t in NON_VEHICLE_TYPES {
            assert!(!is_vehicle_heartbeat(&hb(
                t,
                MavAutopilot::MAV_AUTOPILOT_ARDUPILOTMEGA
            )));
            assert!(!is_vehicle_heartbeat(&hb(t, MavAutopilot::MAV_AUTOPILOT_GENERIC)));
        }
        let invalid = hb(MavType::MAV_TYPE_QUADROTOR, MavAutopilot::MAV_AUTOPILOT_INVALID);
        assert!(!is_vehicle_heartbeat(&invalid));
        for t in [
            MavType::MAV_TYPE_QUADROTOR,
            MavType::MAV_TYPE_FIXED_WING,
            MavType::MAV_TYPE_GROUND_ROVER,
            MavType::MAV_TYPE_VTOL_TILTROTOR,
        ] {
            assert!(is_vehicle_heartbeat(&hb(
                t,
                MavAutopilot::MAV_AUTOPILOT_ARDUPILOTMEGA
            )));
        }
    }

    #[test]
    fn gcs_heartbeats_are_not_vehicles() {
        assert!(is_flight_controller(MavAutopilot::MAV_AUTOPILOT_ARDUPILOTMEGA));
        assert!(!is_flight_controller(MavAutopilot::MAV_AUTOPILOT_INVALID));
    }
}
