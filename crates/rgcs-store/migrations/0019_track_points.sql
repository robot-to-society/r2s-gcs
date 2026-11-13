-- 2026-11-13 (user): flight tracks kept on the server so a reload or another screen shows the
-- same track, and altitudes can be checked afterwards. One row per recorded fix.
CREATE TABLE track_points (
  sysid    INTEGER NOT NULL,
  ts       INTEGER NOT NULL,
  lat      REAL NOT NULL,
  lon      REAL NOT NULL,
  alt_rel  REAL NOT NULL,
  alt_msl  REAL NOT NULL,
  armed    INTEGER NOT NULL
);
CREATE INDEX track_points_sysid_ts ON track_points (sysid, ts);
CREATE INDEX track_points_ts ON track_points (ts);
