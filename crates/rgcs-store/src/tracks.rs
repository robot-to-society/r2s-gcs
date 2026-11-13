//! `track_points` (migration 0019): every vehicle's recorded positions, read back by the map
//! after a reload and kept for `track_retention_days`.

use rgcs_core::SysId;
use sqlx::Row;

use crate::{Result, Store};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TrackPoint {
    pub sysid: SysId,
    pub ts: u64,
    pub lat: f64,
    pub lon: f64,
    pub alt_rel: f32,
    pub alt_msl: f32,
    pub armed: bool,
}

impl Store {
    /// Stores a batch in one transaction.
    pub async fn record_track_points(&self, points: &[TrackPoint]) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        for p in points {
            sqlx::query(
                "INSERT INTO track_points (sysid, ts, lat, lon, alt_rel, alt_msl, armed) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .bind(i64::from(p.sysid))
            .bind(p.ts as i64)
            .bind(p.lat)
            .bind(p.lon)
            .bind(f64::from(p.alt_rel))
            .bind(f64::from(p.alt_msl))
            .bind(i64::from(p.armed))
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Points with `since <= ts < until`, oldest first; every vehicle when `sysid` is `None`.
    pub async fn track_points(
        &self,
        sysid: Option<SysId>,
        since: u64,
        until: u64,
    ) -> Result<Vec<TrackPoint>> {
        let rows = sqlx::query(
            "SELECT sysid, ts, lat, lon, alt_rel, alt_msl, armed FROM track_points \
             WHERE (?1 IS NULL OR sysid = ?1) AND ts >= ?2 AND ts < ?3 ORDER BY sysid, ts",
        )
        .bind(sysid.map(i64::from))
        .bind(since as i64)
        .bind(until.min(i64::MAX as u64) as i64)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(|r| TrackPoint {
                sysid: r.get::<i64, _>("sysid") as SysId,
                ts: r.get::<i64, _>("ts").max(0) as u64,
                lat: r.get("lat"),
                lon: r.get("lon"),
                alt_rel: r.get::<f64, _>("alt_rel") as f32,
                alt_msl: r.get::<f64, _>("alt_msl") as f32,
                armed: r.get::<i64, _>("armed") != 0,
            })
            .collect())
    }

    /// Deletes points older than `before` (unix ms); returns how many went.
    pub async fn prune_track_points(&self, before: u64) -> Result<u64> {
        let res = sqlx::query("DELETE FROM track_points WHERE ts < ?1")
            .bind(before as i64)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pt(sysid: SysId, ts: u64, alt_rel: f32) -> TrackPoint {
        TrackPoint {
            sysid,
            ts,
            lat: 35.0 + ts as f64 * 1e-6,
            lon: 138.5,
            alt_rel,
            alt_msl: alt_rel + 2.0,
            armed: alt_rel > 0.0,
        }
    }

    #[tokio::test]
    async fn points_round_trip_per_vehicle_in_time_order() {
        let s = Store::open_memory().await.unwrap();
        s.record_track_points(&[pt(1, 2_000, 50.0), pt(2, 1_500, 0.0), pt(1, 1_000, 10.0)])
            .await
            .unwrap();
        let one = s.track_points(Some(1), 0, u64::MAX).await.unwrap();
        assert_eq!(one, vec![pt(1, 1_000, 10.0), pt(1, 2_000, 50.0)]);
        assert_eq!(s.track_points(None, 0, u64::MAX).await.unwrap().len(), 3);
        assert_eq!(s.track_points(Some(1), 1_500, 2_000).await.unwrap(), vec![]);
        assert_eq!(
            s.track_points(Some(1), 1_500, 2_001).await.unwrap(),
            vec![pt(1, 2_000, 50.0)]
        );
    }

    #[tokio::test]
    async fn prune_drops_only_older_points() {
        let s = Store::open_memory().await.unwrap();
        s.record_track_points(&[pt(1, 1_000, 1.0), pt(1, 2_000, 2.0), pt(1, 3_000, 3.0)])
            .await
            .unwrap();
        assert_eq!(s.prune_track_points(2_000).await.unwrap(), 1);
        let left: Vec<u64> = s
            .track_points(None, 0, u64::MAX)
            .await
            .unwrap()
            .iter()
            .map(|p| p.ts)
            .collect();
        assert_eq!(left, vec![2_000, 3_000]);
    }
}
