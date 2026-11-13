//! Server-side flight tracks (user 2026-11-13): once a second every positioned, connected vehicle
//! is sampled into `track_points` when it moved at least [`MIN_STEP_M`]; old points are pruned
//! after `track_retention_days`. Read-only: nothing is sent to a vehicle (monitor mode records too).

use std::collections::HashMap;
use std::time::Duration;

use rgcs_core::{LinkStatus, SysId, VehicleState};
use rgcs_store::tracks::TrackPoint;
use tokio::task::JoinHandle;

use crate::app::AppState;

/// How often the router is sampled.
pub const SAMPLE_EVERY: Duration = Duration::from_secs(1);
/// How often points past the retention are deleted.
pub const PRUNE_EVERY: Duration = Duration::from_secs(3600);
const DAY_MS: u64 = 86_400_000;

/// A vehicle that moved less than this (3D) since its last recorded point is not recorded again.
pub const MIN_STEP_M: f64 = 2.0;

/// The last recorded fix per vehicle: decides what the next sample adds.
#[derive(Debug, Default)]
pub struct Sampler {
    last: HashMap<SysId, TrackPoint>,
}

impl Sampler {
    /// The points to record from one snapshot of the router at `now` (unix ms).
    pub fn sample(&mut self, states: &[VehicleState], now: u64) -> Vec<TrackPoint> {
        let mut out = Vec::new();
        for v in states.iter().filter(|v| recordable(v)) {
            let p = point_of(v, now);
            let moved = self
                .last
                .get(&v.sysid)
                .is_none_or(|last| metres(last, &p) >= MIN_STEP_M);
            if moved {
                self.last.insert(v.sysid, p);
                out.push(p);
            }
        }
        out
    }
}

fn recordable(v: &VehicleState) -> bool {
    v.link != LinkStatus::Lost && v.gps.fix >= 2 && !(v.lat == 0.0 && v.lon == 0.0)
}

fn point_of(v: &VehicleState, now: u64) -> TrackPoint {
    TrackPoint {
        sysid: v.sysid,
        ts: now,
        lat: v.lat,
        lon: v.lon,
        alt_rel: v.alt_rel,
        alt_msl: v.alt_msl,
        armed: v.armed,
    }
}

/// 3D distance (flat-earth, fine at metre scale).
fn metres(a: &TrackPoint, b: &TrackPoint) -> f64 {
    let dy = (b.lat - a.lat) * 110_540.0;
    let dx = (b.lon - a.lon) * 111_320.0 * a.lat.to_radians().cos();
    let dz = f64::from(b.alt_rel - a.alt_rel);
    (dx * dx + dy * dy + dz * dz).sqrt()
}

/// Samples the router once and stores what moved; returns how many points were stored.
pub async fn record_once(app: &AppState, sampler: &mut Sampler, now: u64) -> usize {
    let states = app.router.lock().await.states();
    let points = sampler.sample(&states, now);
    if points.is_empty() {
        return 0;
    }
    match app.store.record_track_points(&points).await {
        Ok(()) => points.len(),
        Err(e) => {
            tracing::error!(error = %e, "track points not stored");
            0
        }
    }
}

async fn prune(app: &AppState, retention_days: u32, now: u64) {
    if retention_days == 0 {
        return;
    }
    let before = now.saturating_sub(u64::from(retention_days) * DAY_MS);
    if let Err(e) = app.store.prune_track_points(before).await {
        tracing::error!(error = %e, "track points not pruned");
    }
}

/// Records every [`SAMPLE_EVERY`] and prunes at start and every [`PRUNE_EVERY`]
/// (`retention_days` 0 keeps everything).
pub fn spawn(app: AppState, retention_days: u32) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut sampler = Sampler::default();
        let mut tick = tokio::time::interval(SAMPLE_EVERY);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut next_prune = tokio::time::Instant::now();
        loop {
            tick.tick().await;
            let now = crate::app::unix_ms();
            if tokio::time::Instant::now() >= next_prune {
                prune(&app, retention_days, now).await;
                next_prune = tokio::time::Instant::now() + PRUNE_EVERY;
            }
            record_once(&app, &mut sampler, now).await;
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rgcs_core::Gps;

    fn at(sysid: SysId, lat: f64, alt_rel: f32) -> VehicleState {
        VehicleState {
            lat,
            lon: 138.53,
            alt_rel,
            alt_msl: alt_rel + 2.0,
            armed: true,
            gps: Gps {
                fix: 3,
                sats: 12,
                hdop: Some(0.8),
            },
            ..VehicleState::new(sysid, format!("UAV-{sysid:02}"))
        }
    }

    #[test]
    fn the_first_fix_and_each_move_of_two_metres_are_recorded() {
        let mut s = Sampler::default();
        let p = s.sample(&[at(1, 35.0, 50.0)], 1_000);
        assert_eq!(p.len(), 1);
        assert_eq!(
            (p[0].sysid, p[0].ts, p[0].alt_rel, p[0].alt_msl, p[0].armed),
            (1, 1_000, 50.0, 52.0, true)
        );
        // ~1 m north: not recorded; ~3 m north of the last recorded point: recorded
        assert!(s.sample(&[at(1, 35.000009, 50.0)], 2_000).is_empty());
        assert_eq!(s.sample(&[at(1, 35.000027, 50.0)], 3_000).len(), 1);
        // climbing 3 m in place counts as a move
        assert_eq!(s.sample(&[at(1, 35.000027, 53.0)], 4_000).len(), 1);
    }

    #[test]
    fn vehicles_without_a_fix_a_position_or_a_link_are_skipped() {
        let mut s = Sampler::default();
        let no_fix = VehicleState {
            gps: Gps {
                fix: 1,
                sats: 3,
                hdop: None,
            },
            ..at(1, 35.0, 0.0)
        };
        let null_island = VehicleState {
            lat: 0.0,
            lon: 0.0,
            ..at(2, 0.0, 0.0)
        };
        let lost = VehicleState {
            link: LinkStatus::Lost,
            ..at(3, 35.0, 0.0)
        };
        assert!(s.sample(&[no_fix, null_island, lost], 1_000).is_empty());
    }

    #[test]
    fn each_vehicle_keeps_its_own_last_point() {
        let mut s = Sampler::default();
        assert_eq!(s.sample(&[at(1, 35.0, 10.0), at(2, 35.0, 10.0)], 1_000).len(), 2);
        let p = s.sample(&[at(1, 35.0, 10.0), at(2, 35.0001, 10.0)], 2_000);
        assert_eq!(p.iter().map(|p| p.sysid).collect::<Vec<_>>(), vec![2]);
    }
}
