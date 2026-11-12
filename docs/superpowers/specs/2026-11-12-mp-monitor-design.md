# Monitor mode (Mission Planner forward) — design

Status: approved by the user in chat 2026-11-12 ("この内容でOK、進めて"; then "監視モードでは
コマンドを送らないように専用のモードにして"; "サーバー全体でconfig.tomlで切り替えでOK").

## Why

In the field a pilot flies with Mission Planner. RGCS, on the same network, shows those vehicles
on its operations screen so others can watch. In this use RGCS must never act on a vehicle.

## What the user decided

- Mission Planner flies; RGCS monitors. RGCS is on the same network (field LAN / Wi-Fi) as the
  Mission Planner PC; no internet path.
- Monitoring is a dedicated, server-wide mode switched in config.toml (takes effect on restart).
  In monitor mode RGCS sends no commands.

## Monitor mode (server-wide)

- Config: a monitor mode switch in config.toml plus the UDP port the server listens on for
  Mission Planner's MAVLink forward (example 14552). Key names are the builder's call; document
  them in `deploy/config.toml.example` and `docs/spec`. Normal mode is the default and behaves
  exactly as today.
- In monitor mode the server writes NOTHING to any MAVLink link, whatever the source (the
  forward listener and any `mavlink_url` link): no GCS heartbeat, no SET_MESSAGE_INTERVAL /
  stream requests, no parameter / mission / fence / rally / log downloads, no commands.
  Telemetry rates are whatever Mission Planner requested from the vehicle.
- Every write API is refused: commands (arm, modes, takeoff, RTL, land, pause, guided…), mission /
  fence / rally writes, parameter writes and refreshes, calibration, motor test, log fetch,
  camera and gimbal control, ROI. HTTP 403, error code `monitor_mode`
  ("監視モードのため操作できません"), audited like other refused calls.
- Server-side automatic actions are off: the AI guard still detects and alerts but never
  intervenes; camera auto-record on arm is off; any other path that writes to a vehicle or camera
  is off. (The MT11 / MAVLink camera control channels are not opened for writing.)
- UI: the header shows 「監視モード」 / "Monitor mode" permanently; every control that would write
  is disabled (command dock, emergency row, commands sheet, fleet row, batch panel, planner
  write / read-from-vehicle, maintenance writes, camera controls). Read-only views stay.
- Read-only features keep working: vehicle list, map, detail panel telemetry, messages
  (STATUSTEXT), flight records and the logbook from arm / disarm seen in telemetry, exports,
  AI chat reading state, the plan board (assigning is allowed; writing is refused).

## Vehicles in monitor mode

- Vehicles arriving on the forward listener (and on `mavlink_url` if one is configured) appear in
  the vehicle list and on the map like any other: position, altitude, speed, mode, battery,
  attitude, GPS, messages.
- Mission Planner's own heartbeat (MAV_TYPE_GCS, typically sysid 255) and other non-vehicle
  components never become a vehicle.
- No mission is downloaded, so the operations map shows no mission and no predicted path for them.
- A forwarded stream that stops makes the vehicle go "lost" like a direct one.
- Same SYSID from two sources: one vehicle slot; telemetry from either source updates it. (Nothing
  is ever sent, so there is no "who is in control" question.)

## Must hold

- In monitor mode no datagram / byte leaves any MAVLink socket (tests prove it for the forward
  listener and for a `mavlink_url` link).
- No API path can command a vehicle in monitor mode, whatever the UI shows.
- Switching back to normal mode (config + restart) restores today's behaviour unchanged.

## Non-goals

- Controlling vehicles through Mission Planner; two-way forwarding.
- Switching modes at runtime or from the UI.
- Internet / NAT traversal, authentication of the forwarded stream (same LAN, trusted).
- Per-vehicle monitor flags (the mode is server-wide).

## Left to the builder

Config key names, where the mode lives in the server state, badge look, network-view presentation
of the forward listener — following the existing patterns (rgcs-mavlink connection + router, ts-rs
bindings, ja / en i18n, TDD, files ≤400 lines).
