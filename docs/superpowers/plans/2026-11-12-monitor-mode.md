# Monitor mode (Mission Planner forward) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a server-wide monitor mode, switched in `config.toml`. In this mode RGCS listens for Mission Planner's MAVLink forward on UDP and shows the vehicles it hears. It writes nothing to any MAVLink link and refuses every write API with `403 monitor_mode`. Its own automatic actions stay off: guard intervention, auto record and camera control.

**Architecture:**
- **Transport choke point (`rgcs-mavlink`).** A `LinkMode` is passed to `run_link_with`.
  - Every `conn.send` in the crate goes through one private `transmit()`. `transmit()` drops the frame in `Monitor`.
  - In `Monitor` the link also never polls its outgoing queue and never asks for streams.
  - All links share one clock origin, so one SYSID heard on two links goes `lost` correctly.
- **App side.** In monitor mode the server never attaches a working sender to `AppState.outgoing`. It never attaches a working `MavPort`, never runs the command queue, and builds `NoneCamera` for every camera.
  - Even a write path we missed reaches a closed channel, and the transport would drop the frame anyway.
- **API.** One middleware refuses a fixed deny-list of routes with `403 monitor_mode` and audits each refusal.
  - Read-only GETs that today ask the vehicle for parameters answer from the cache instead.
- **UI.** It learns the mode from `Me.monitor_mode` and keeps it in a tiny store (`useMonitorMode()`). The header shows a badge. Every write control is disabled.
  - The batch panel from the fleet-panel plan reads the same hook.

**Tech Stack:** Rust (tokio, axum 0.8, `mavlink` crate, ts-rs, sqlx SQLite); React 19 + TypeScript + vitest.

**Spec:** `docs/superpowers/specs/2026-11-12-mp-monitor-design.md` (binding). Sibling: `docs/superpowers/specs/2026-11-12-fleet-panel-design.md`. Its plan consumes `useMonitorMode()` only; this plan does not touch the batch panel.

## Global Constraints

- Normal mode is the default and behaves exactly as today. Every change is gated on the mode, with one exception: the non-vehicle heartbeat filter (Task 2, ruling R4).
- Monitor mode: "no datagram / byte leaves any MAVLink socket" (forward listener and `mavlink_url` link). There is no GCS heartbeat, no SET_MESSAGE_INTERVAL, no param / mission / fence / rally / log traffic and no commands.
- Refusal: HTTP 403, envelope `{success:false, error:{code:"monitor_mode", message:"監視モードのため操作できません"}}`. Audited as `result = "rejected"`, `reason = "monitor_mode"`.
- UI copy: header 「監視モード」 / "Monitor mode". ja is the key source, en is required (ko / zh fall back to en).
- **Rust:**
  - `export PATH="$HOME/.cargo/bin:$PATH"`, then `cargo test -p <crate>`.
  - `cargo clippy --workspace --all-targets -- -D warnings` and `cargo fmt --all --check` must pass.
  - ts-rs bindings are regenerated with `cargo test -p rgcs-core` / `-p rgcs-server` and committed (`apps/rgcs-server/ui/src/shared/api/generated/`).
- **API:**
  - Envelope `{success, data | error:{code,message}}`.
  - curl needs `-H 'X-Requested-With: rgcs'` plus a login cookie (admin / admin).
- **Config:** new keys are documented in `deploy/config.toml.example` and `docs/spec` (30-architecture, 50-api, 70-safety-auth, 80-network).
- **UI (`apps/rgcs-server/ui`):**
  - Formatting: hand-formatted, single quotes, no semicolons. Never run prettier. Never hand-edit `styles/prototype.css` (new CSS goes in `styles/app.css`).
  - Lucide icons only, via `shared/ui/icons.tsx`. No `window.confirm`. Immutable state.
  - Checks: `npx tsc --noEmit -p tsconfig.app.json`, `npm test -- --run <files>` (`--testTimeout=30000` under load) and `npm run lint`.
- **Code size:** files ≤ 400 lines typical (800 max), functions < 50 lines. Do not grow `guard_hub_tests.rs` (801 lines) or `app.rs` beyond 800.
- **TDD:** watch every test fail first.
- **Ports:** tests bind only ephemeral ports (`127.0.0.1:0`). Never use 5760–5793, 8000, 5173, 14550, 14551 or 37260. Python with `-I`.
- **Commits:** conventional, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit `.claude/`, `auto.crt` or `auto.key`. The user pushes.

## Rulings where the spec is silent

- **R1 Config.** A `[monitor]` table with `enabled = false` and `forward_listen = "0.0.0.0:14552"` (`host:port`, opened as `udpin:`).
  - In monitor mode `mavlink_url = ""` means "no second link". A non-empty `mavlink_url` is opened read-only.
  - In normal mode `[monitor]` is ignored and the forward listener is not opened (no half modes).
- **R2 Where the mode lives.**
  - Server: `AppState.monitor_mode: bool`, set once by `AppState::with_monitor_mode(true)`. Call it last, because it also arms `GuardHub`, `CameraManager` and `LogHub`.
  - UI: `Health.monitor_mode` and `Me.monitor_mode`. Shell feeds `Me` into `setMonitorMode`.
- **R3 Deny-list, not allow-list.** The middleware refuses the routes in `monitor::BLOCKED`. The guarantee does not depend on that list: the transport choke point and the closed app channels hold anyway. Allowed in monitor mode:
  - assignments, saved missions CRUD / validate, logbook / flights, messages ack, plugins / overlays and settings;
  - camera profile PUT (the driver stays `NoneCamera`), ROI targets / control PUT (config only), AI chat, guard / env settings, and video WHEP.
- **R4 Non-vehicle heartbeats.** `is_vehicle_heartbeat` rejects any heartbeat with `autopilot == INVALID`. It also rejects `mavtype` ∈ {GCS, ONBOARD_CONTROLLER, GIMBAL, CAMERA, ADSB}, in both modes. Mission Planner can send `MAV_TYPE_GCS` with `autopilot = GENERIC`, and that has never been a valid vehicle.
- **R5 Read GETs that ask the vehicle.**
  - `GET …/params/pick` and `GET …/fence/params` answer from the cache without waiting. So does `await_fence` (used by `/missions/validate`).
  - `GET …/mission/known` returns `null`, so no mission is drawn from an earlier normal-mode run.
  - `GET …/mission|fence|rally` (vehicle download) and `GET …/logs/fc` are refused (403).
- **R6 Unauthenticated.** A blocked route without a session gives 401 `unauthorized`, as today. It writes no audit row.
- **R7 Audit row.** Fields:
  - `operator` = the session user, `sysid` = parsed from `/vehicles/{sysid}/…`, `target = "monitor"`;
  - `command` = `"<METHOD> <route template>"` (e.g. `POST /api/vehicles/{sysid}/command`);
  - `result = "rejected"`, `reason = "monitor_mode"`.
- **R8 Guard.** In monitor mode the effective policy is capped at L1 (detect + alert, no countdown). `refusal()` also returns `"monitor_mode"` as a second check. Stored settings are untouched.
- **R9 Cameras.** In monitor mode `CameraManager::build` returns `NoneCamera`, so no MT11 or MAVLink-camera socket is opened. Auto record is not spawned. WebSocket `gimbal_rate` actions are dropped. The RTSP / WHEP video view keeps working.
- **R10 Network view.**
  - The forward link is `links[]` entry id `"mp_forward"`, kind `udpin`, with its own `LinkStats`. In monitor mode it is listed first, so the existing graph (which draws `links[0]`) shows it.
  - `ServerNode.monitor_mode: bool` is added. No other UI change in the network view.
- **R11 Two links, one SYSID.** A shared `Router` gives one slot, and either link's frames update it. There is no "source" field (YAGNI).

## Review Focus

1. **A write path missing from the deny-list** (today a GET such as `params/pick`; tomorrow a new route): no byte may leave and the request must not hang. The Task 5 e2e test hits `params/pick` and `fence/params` and checks each answers in < 1.5 s. Meanwhile both peers stay silent.
2. **Mission Planner's own heartbeat with `autopilot = GENERIC`** must not become vehicle 255. Pinned in Task 2 by `gcs_heartbeat_with_a_generic_autopilot_is_not_a_vehicle`.
3. **Two links with different clock origins** would make a vehicle falsely `lost`, or never `lost`. Pinned in Task 2 by `one_slot_for_a_sysid_heard_on_two_links`, which uses staggered link start times.
4. **Forward port already in use at start:** the server keeps serving, the link retries every 2 s and the network view shows `last_error`. Pinned in Task 3 by `forward_port_in_use_is_reported_and_retried`.
5. **Unauthenticated or stale-UI calls to a blocked route:** 401 without a session (no audit row), 403 `monitor_mode` with one. The UI shows the server's refusal text when a stale tab still has controls on. Pinned in Task 4 by `blocked_route_without_session_is_401_and_not_audited`, and in Task 7 by `errorText maps monitor_mode`.

---

### Task 1: Transport choke point and `LinkMode` in `rgcs-mavlink`

**Files:**
- Create: `crates/rgcs-mavlink/src/mode.rs`
- Modify: `crates/rgcs-mavlink/src/connection.rs` (`LinkState`, `TaskClock`, `run_link`, `receive_loop`, `handle_special`, `request_streams`, `tx_frame`)
- Modify: `crates/rgcs-mavlink/src/lib.rs` (re-exports)
- Test: `crates/rgcs-mavlink/tests/monitor_link.rs` (new)
- Test: unit tests in `crates/rgcs-mavlink/src/mode.rs`

**Interfaces:**
- Produces:
  - `pub enum LinkMode { Normal, Monitor }`: `Debug, Clone, Copy, PartialEq, Eq, Default` (`Normal`), with `pub fn transmits(self) -> bool`.
  - `pub struct LinkOptions { pub mode: LinkMode, pub origin: tokio::time::Instant }`, with `LinkOptions::new(mode, origin)` and `Default` (`Normal`, `Instant::now()`).
  - `pub async fn run_link_with(url: LinkUrl, router: Arc<Mutex<Router>>, ch: LinkChannels, opts: LinkOptions)`. `run_link(url, router, ch)` keeps its signature and calls `run_link_with(…, LinkOptions::default())`.
  - Re-exported from `lib.rs`: `LinkMode`, `LinkOptions`, `run_link_with`.

- [ ] **Step 1: Write the failing tests** in `tests/monitor_link.rs`. Helpers:
  - `tcp_vehicle() -> (LinkUrl, TcpListener)`, a `tcp:127.0.0.1:<ephemeral>` URL;
  - `channels() -> (LinkChannels, mpsc::Receiver<RouterEvent>, mpsc::Sender<Outgoing>)`;
  - `fc_heartbeat()`, `sys_status()`;
  - `feed_tcp(stream, every: 200ms, for: 3s)`, which writes heartbeat + SYS_STATUS as sysid 1 / compid 1.

```rust
#[tokio::test]
async fn monitor_tcp_link_sends_nothing() {
    // run_link_with(url, router, ch, LinkOptions::new(LinkMode::Monitor, Instant::now()))
    // accept; also push an Outgoing{COMMAND_LONG arm} into the outgoing sender before feeding
    // feed 3 s of FC heartbeats while reading the peer half with a 3.5 s timeout:
    assert_eq!(bytes_read, 0, "monitor link wrote {bytes_read} bytes");
    assert!(router.lock().await.state(1).is_some()); // telemetry still routed
    assert!(inspector.rows(now).iter().all(|r| r.dir == InspectorDir::Rx));
}

#[tokio::test]
async fn normal_tcp_link_requests_streams() {
    // same harness, LinkMode::Normal: the peer receives a COMMAND_LONG
    // MAV_CMD_SET_MESSAGE_INTERVAL within 3 s (proves the silence test can see bytes)
    assert!(frames.iter().any(|m| matches!(m, MavMessage::COMMAND_LONG(c) if c.command == MavCmd::MAV_CMD_SET_MESSAGE_INTERVAL)));
}
```

  Unit test in `mode.rs`: `monitor_never_transmits` (`assert!(!LinkMode::Monitor.transmits()); assert!(LinkMode::Normal.transmits()); assert_eq!(LinkMode::default(), LinkMode::Normal)`).

  Source guard in `connection.rs` tests: `only_transmit_touches_the_socket`. It runs `include_str!("connection.rs")` and keeps the non-test part (before `#[cfg(test)]`). The assertion is `assert_eq!(src.matches("conn.send(").count(), 1)`.

- [ ] **Step 2: Run and confirm they fail**
  Run: `cargo test -p rgcs-mavlink --test monitor_link` and `cargo test -p rgcs-mavlink mode`
  Expected: compile errors (`LinkMode`, `run_link_with` not found).

- [ ] **Step 3: Implement**
  - `mode.rs` as in Interfaces.
  - `LinkState` gains `mode: LinkMode`. `TaskClock { started: opts.origin }`.
  - New private `async fn transmit(conn: &Conn, link: &mut LinkState, msg: &MavMessage) -> Transmit` (`enum Transmit { Sent, Blocked, Failed }`). It is the only caller of `conn.send`. When `!link.mode.transmits()` it returns `Blocked` before `tx_frame` runs, so the frame is never sequenced and never recorded as Tx, and it logs a `warn!` (no `debug!`, because this means a bug elsewhere).
  - `receive_loop`: the `ch.outgoing.recv()` branch gets the select guard `, if link.mode.transmits()`. A closed or never-read channel is fine in monitor mode.
  - `handle_special`: `request_streams` only when `link.mode.transmits()`. `request_streams` and the outgoing branch both call `transmit`.
  - Keep `connection.rs` ≤ 600 lines: new integration tests go in `tests/`, not in the file.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `cargo test -p rgcs-mavlink`
  Expected: all pass. The existing `link_down_ages` passes unchanged.

- [ ] **Step 5: Commit**
  `git add crates/rgcs-mavlink && git commit -m "feat(mavlink): monitor link mode with a single transmit choke point"`

### Task 2: Forward listener behaviour — non-vehicle heartbeats, lost on silence, shared clock

**Files:**
- Modify: `crates/rgcs-mavlink/src/heartbeat.rs`, `crates/rgcs-mavlink/src/router.rs` (discovery), `crates/rgcs-mavlink/src/connection.rs` (`handle_special` predicate)
- Test: `crates/rgcs-mavlink/tests/monitor_link.rs` (extend), unit tests in `heartbeat.rs`

**Interfaces:**
- Consumes: `run_link_with`, `LinkOptions`, `LinkMode` (Task 1).
- Produces: `pub fn is_vehicle_heartbeat(hb: &HEARTBEAT_DATA) -> bool` in `heartbeat.rs`, plus `pub const NON_VEHICLE_TYPES: [MavType; 5]`. `Router::on_message` creates a slot only when it returns true.

- [ ] **Step 1: Write the failing tests.** UDP helpers:
  - `free_udp_port()` binds `127.0.0.1:0`, reads the port and drops the socket;
  - `udp_forward(port) -> LinkUrl` gives `udpin:127.0.0.1:<port>`;
  - `mp` is a `UdpSocket` bound to `127.0.0.1:0` that plays Mission Planner and `send_to`s frames.

```rust
#[tokio::test]
async fn monitor_forward_listener_sends_nothing() {
    // run_link_with(udp_forward(port), …, Monitor); mp sends FC heartbeat + SYS_STATUS (sysid 1)
    // and MP's own heartbeat (sysid 255, compid 190, MAV_TYPE_GCS, MAV_AUTOPILOT_INVALID) every 200 ms for 3 s
    let got = tokio::time::timeout(Duration::from_millis(3500), mp.recv_from(&mut buf)).await;
    assert!(got.is_err(), "forward listener answered with a datagram");
    assert!(router.lock().await.state(1).is_some());
    assert!(router.lock().await.state(255).is_none());
}

#[tokio::test]
async fn gcs_heartbeat_with_a_generic_autopilot_is_not_a_vehicle() {
    // Router unit-level: HEARTBEAT{mavtype: MAV_TYPE_GCS, autopilot: MAV_AUTOPILOT_GENERIC} from sysid 255
    assert!(router.on_message(&hdr(255, 190), &hb, clock(0)).is_empty());
    assert!(router.state(255).is_none());
}

#[tokio::test]
async fn forwarded_stream_that_stops_goes_lost() {
    // Monitor forward link; mp sends heartbeats until Discovered(1), then stops;
    // tokio::time::pause(); advance 11 s in 1 s steps; expect LinkChanged{sysid:1, to: Delay} then {to: Lost}
    assert_eq!(seen, vec![LinkStatus::Delay, LinkStatus::Lost]);
}

#[tokio::test]
async fn one_slot_for_a_sysid_heard_on_two_links() {
    // origin = Instant::now(); forward link started at once, tcp link started 1.5 s later, both
    // LinkOptions::new(Monitor, origin) on ONE router; sysid 1 heartbeats on both for 2 s,
    // then only on the forward link for 4 s:
    assert_eq!(router.lock().await.states().len(), 1);
    assert_eq!(router.lock().await.state(1).unwrap().link, LinkStatus::Ok);
    // and neither peer received a byte
}
```

  Unit test in `heartbeat.rs`: `non_vehicle_types_are_rejected_whatever_the_autopilot`. It asserts false for each of `NON_VEHICLE_TYPES` with `ARDUPILOTMEGA`, and for `QUADROTOR` + `INVALID`. It asserts true for `QUADROTOR`, `FIXED_WING`, `GROUND_ROVER` and `VTOL_TILTROTOR` + `ARDUPILOTMEGA`.

- [ ] **Step 2: Run and confirm they fail**
  Run: `cargo test -p rgcs-mavlink`
  Expected: `is_vehicle_heartbeat` is missing, and the generic-autopilot GCS heartbeat test fails (a slot is created).

- [ ] **Step 3: Implement**
  - `NON_VEHICLE_TYPES = [MAV_TYPE_GCS, MAV_TYPE_ONBOARD_CONTROLLER, MAV_TYPE_GIMBAL, MAV_TYPE_CAMERA, MAV_TYPE_ADSB]`.
  - `is_vehicle_heartbeat = is_flight_controller(hb.autopilot) && !NON_VEHICLE_TYPES.contains(&hb.mavtype)`.
  - Use it in `Router::on_message` (slot creation) and in `connection::handle_special`.
  - Keep `is_flight_controller` for the existing callers that want only the autopilot test (`link_stats`, if used).
  - `lost` needs no new code. If the shared-origin test fails, the fix is in Task 1's `TaskClock` origin wiring.

- [ ] **Step 4: Run tests**
  Run: `cargo test -p rgcs-mavlink`
  Expected: PASS (all old router tests included).

- [ ] **Step 5: Commit**
  `git commit -m "feat(mavlink): GCS and payload heartbeats never become vehicles"`

### Task 3: `[monitor]` config, link plan and server wiring

**Files:**
- Modify: `apps/rgcs-server/src/config.rs` (`MonitorConfig`, field `monitor`, `Default`, parse tests)
- Create: `apps/rgcs-server/src/links.rs` (plan + start; extracted from `main.rs` lines 58–116)
- Modify: `apps/rgcs-server/src/main.rs`, `apps/rgcs-server/src/lib.rs` (`pub mod links;`)
- Modify: `apps/rgcs-server/src/app.rs` (fields `monitor_mode`, `forward_stats`, `with_monitor_mode`, `spawn_background`)
- Modify: `apps/rgcs-server/src/logs.rs` only if `LogHub::with_enabled` does not already exist (it does: `with_log_fetch` uses it)
- Modify: `deploy/config.toml.example` and `docs/spec/30-architecture.md` (config keys, monitor-mode paragraph)
- Test: `apps/rgcs-server/tests/monitor_links.rs` (new), unit tests in `links.rs`

**Interfaces:**
- Consumes: `LinkMode`, `LinkOptions`, `run_link_with` (Task 1).
- Produces:
  - `pub struct MonitorConfig { pub enabled: bool, pub forward_listen: String }` (`serde(default, deny_unknown_fields)`; default `false`, `"0.0.0.0:14552"`).
  - `pub struct LinkPlan { pub mode: LinkMode, pub primary: Option<LinkUrl>, pub forward: Option<LinkUrl> }`.
  - `pub fn plan(c: &Config) -> anyhow::Result<LinkPlan>`.
  - `pub const FORWARD_LINK_ID: &str = "mp_forward"`.
  - `pub struct Started { pub state: AppState, pub events: mpsc::Receiver<RouterEvent>, pub guard_tx: broadcast::Sender<GuardFrame>, pub tasks: Vec<JoinHandle<()>> }`.
  - `pub fn start(plan: &LinkPlan, state: AppState, queue_rx: mpsc::Receiver<QueuedCommand>) -> Started`.
  - On `AppState`: `pub monitor_mode: bool`, `pub forward_stats: rgcs_mavlink::LinkStats`, `pub fn with_monitor_mode(self, on: bool) -> Self` and `pub fn spawn_background(&self) -> Option<JoinHandle<()>>` (`None` in monitor mode).

- [ ] **Step 1: Write the failing tests**
  - Unit tests in `links.rs`:
    - `normal_plan_opens_only_mavlink_url`: default config gives `(Normal, Some(udpin:127.0.0.1:15555), None)`, even with `[monitor] forward_listen` set.
    - `monitor_plan_opens_the_forward_listener_and_the_link`: `[monitor] enabled = true` gives `(Monitor, Some(primary), Some(UdpIn{host:"0.0.0.0", port:14552}))`.
    - `monitor_plan_without_mavlink_url`: `mavlink_url = ""` gives `primary == None`.
    - `bad_forward_listen_is_a_start_error`: `"0.0.0.0"` and `"x:0"` give `Err` mentioning `forward_listen`.
    - `normal_plan_with_empty_mavlink_url_is_an_error`.
  - Config test in `config.rs`: `monitor_table_parses_and_rejects_unknown_keys`.
  - `tests/monitor_links.rs` (in-process, ephemeral ports, `Store::memory` like `tests/common`):

```rust
#[tokio::test]
async fn monitor_server_links_send_nothing() {
    // plan = Monitor, primary tcp:127.0.0.1:<listener>, forward udpin:127.0.0.1:<free>;
    // let s = links::start(&plan, state, queue_rx); spawn telemetry::pump_events(s.events, …, EventSinks::of(&s.state))
    // feed FC heartbeats on both peers for 3 s (Discovered fires the FENCE_PARAMS reads in pump_events)
    assert_eq!(tcp_bytes, 0); assert!(udp_recv_timed_out);
    assert!(s.state.monitor_mode);
    assert!(s.state.outgoing.is_closed());
    assert!(s.state.queue.is_closed());
    assert!(s.state.spawn_background().is_none());
}

#[tokio::test]
async fn forward_port_in_use_is_reported_and_retried() {
    // hold a std UdpSocket on the forward port; start; within 3 s forward_stats snapshot has
    // connected == false and a non-empty last_error; drop the holder; within 5 s connected == true
}

#[tokio::test]
async fn normal_start_keeps_todays_wiring() {
    // plan = Normal with a tcp peer: within 3 s the peer receives SET_MESSAGE_INTERVAL; state.outgoing not closed
}
```

- [ ] **Step 2: Run and confirm they fail**
  Run: `cargo test -p rgcs-server links` and `cargo test -p rgcs-server --test monitor_links`
  Expected: compile errors (`links` module, `MonitorConfig`).

- [ ] **Step 3: Implement**
  - `plan()`: in monitor mode, parse `forward_listen` as `SocketAddr` (IPv4 only, since `LinkUrl` host rules reject `:`) into `LinkUrl::UdpIn`.
  - `start()`, normal mode: build exactly what `main.rs` builds today (`MavPort`, `with_outgoing`, `with_mav_port`, `run_queue`, one `run_link_with(primary, …, Normal)`).
  - `start()`, monitor mode:
    - `state.with_monitor_mode(true)`, drop `queue_rx`, no `MavPort`, no `with_outgoing`;
    - one `origin = Instant::now()`;
    - spawn the forward link (stats `state.forward_stats`, its own fresh outgoing channel whose sender is dropped) and the primary if any (stats `state.link_stats`), both `LinkMode::Monitor`.
  - `with_monitor_mode(true)`: sets the flag and `logs = logs.with_enabled(false)`. Tasks 5 and 6 extend it (guard, cameras). Doc comment: "call after every other `with_*`".
  - `main.rs`:
    - replace the inline channel / link / queue block with `links::plan(&config)?` and `links::start(…)`;
    - subscribe `guard.spawn` / `env.spawn` to `started.guard_tx`;
    - pass `started.events` to `pump_events`;
    - log `monitor_mode` in the "starting rgcs-server" line.
  - Docs:
    - `deploy/config.toml.example` gets a commented `[monitor]` block after the top-level keys. It says 14552 is Mission Planner's forward target, and that `mavlink_url = ""` means "forward only".
    - `30-architecture.md` gets a short "監視モード" paragraph: what is opened, what never is.

- [ ] **Step 4: Run tests**
  Run: `cargo test -p rgcs-server` and `cargo clippy -p rgcs-server --all-targets -- -D warnings`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(server): config.toml monitor mode with a Mission Planner forward listener"`

### Task 4: Refuse every write API in monitor mode; expose the mode

**Files:**
- Create: `apps/rgcs-server/src/monitor.rs` (codes, deny-list, middleware, audit)
- Modify: `apps/rgcs-server/src/app.rs` (layer on the `api` router just before `csrf_guard`, so CSRF still runs first), `lib.rs`
- Modify: `apps/rgcs-server/src/api.rs` (`Health.monitor_mode`), `apps/rgcs-server/src/auth.rs` (`Me.monitor_mode` in `me` and in the login reply)
- Modify: `apps/rgcs-server/src/param_pick.rs`, `geofence_api.rs` (`get_fence_params`), `mission_api.rs` (`await_fence`, `request_missing_fence_params`, `get_known`): cache only / `null` in monitor mode (R5)
- Modify: `apps/rgcs-server/tests/common/mod.rs` (`spawn_app_monitor`)
- Modify: `docs/spec/50-api.md` (error `monitor_mode`, `Health` / `Me` field, the blocked list), `docs/spec/70-safety-auth.md` (monitor mode section)
- Regenerate: `ui/src/shared/api/generated/Health.ts`, `Me.ts`
- Test: `apps/rgcs-server/tests/monitor_api.rs` (new), unit tests in `monitor.rs`

**Interfaces:**
- Consumes: `AppState.monitor_mode`, `with_monitor_mode` (Task 3).
- Produces:
  - `pub const CODE: &str = "monitor_mode"` and `pub const MESSAGE: &str = "監視モードのため操作できません"`.
  - `pub const BLOCKED: &[(Method, &str)]`, with route templates without the `/api` prefix.
  - `pub fn blocked(method: &Method, route: &str) -> bool`. It accepts the route with or without a leading `/api`.
  - `pub fn refused() -> Response`.
  - `pub async fn guard(State(app): State<AppState>, req: Request, next: Next) -> Response`.
  - `pub fn sysid_of(path: &str) -> Option<SysId>`.
  - `Health { …, monitor_mode: bool }` and `Me { …, monitor_mode: bool }` (ts-rs).
  - Test helper `spawn_app_monitor() -> (AxumRouter, AppState, UnboundedReceiver<VehicleCommand>, mpsc::Receiver<Outgoing>)`.
- `BLOCKED`, all under `/vehicles/{sysid}`:

  | Method | Routes |
  |---|---|
  | POST | `/confirm`, `/command`, `/guided`, `/mission/upload` |
  | GET, PUT | `/mission`, `/fence`, `/rally` |
  | PUT | `/params` |
  | POST | `/params/refresh` |
  | POST | `/calibration`, `/calibration/next`, `/calibration/cancel`, `/calibration/finish` |
  | POST | `/motor-test` |
  | GET | `/logs/fc` |
  | POST | `/logs/fetch` |
  | POST | `/camera/command`, `/roi/start`, `/roi/stop` |

- [ ] **Step 1: Write the failing tests**
  - Unit tests in `monitor.rs`:
    - `blocked_matches_with_and_without_api_prefix`;
    - `reads_and_local_writes_are_not_blocked` (`GET /vehicles/{sysid}/params`, `PUT /assignments/{sysid}`, `POST /vehicles/{sysid}/messages/{id}/ack` and `PUT /vehicles/{sysid}/camera/profile` are false);
    - `sysid_of_parses_vehicle_routes` (`"/api/vehicles/7/command"` gives `Some(7)`, `"/api/missions/3"` gives `None`).
  - `tests/monitor_api.rs`:

```rust
#[tokio::test]
async fn every_blocked_route_is_403_monitor_mode_and_audited() {
    // spawn_app_monitor + seed_copter(1, …, armed=false, lost=false) + login
    for (method, route) in monitor::BLOCKED { /* concrete path with sysid 1, minimal valid JSON body */
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {route}");
        assert_eq!(error_code(&body), "monitor_mode");
        assert_eq!(body["error"]["message"], "監視モードのため操作できません");
    }
    assert!(queued.try_recv().is_err()); assert!(outgoing.try_recv().is_err());
    let audit = state.store.recent_audit(500).await.unwrap();
    assert_eq!(audit.iter().filter(|a| a.reason.as_deref() == Some("monitor_mode")).count(), monitor::BLOCKED.len());
    // each row: operator "admin", result "rejected", target "monitor", sysid Some(1)
}

#[tokio::test]
async fn blocked_route_without_session_is_401_and_not_audited() { /* POST …/command, no cookie → 401, audit empty */ }

#[tokio::test]
async fn health_and_me_report_the_mode() { /* monitor app: data.monitor_mode == true for /api/health and /api/auth/me; spawn_app(): false */ }

#[tokio::test]
async fn read_only_gets_answer_from_the_cache_without_waiting() {
    // params/pick?names=WPNAV_SPEED (not cached) and fence/params: 200 within 1.5 s, outgoing empty
    // mission/known: 200 with data == null even after state.missions recorded a known mission
}

#[tokio::test]
async fn normal_mode_is_unchanged() { /* spawn_app: POST …/command {cmd:"arm", confirm_token} still queues (same as command_flow) */ }
```

- [ ] **Step 2: Run and confirm they fail**
  Run: `cargo test -p rgcs-server --test monitor_api` and `cargo test -p rgcs-server monitor`
  Expected: compile errors, then 200 / 202 where 403 is expected.

- [ ] **Step 3: Implement**
  - `guard`:
    - if `!app.monitor_mode`, pass through;
    - read `MatchedPath` (axum 0.8 sets it before route-level layers; if it is missing, fall back to `req.uri().path()`);
    - if `blocked`: resolve `AuthUser::from_request_parts` (401 on failure, as today), write the R7 audit row through `store.record_audit` (log the error, never fail the refusal), then return `refused()`.
  - Handlers check `app.monitor_mode` for the R5 cache-only paths.
  - `Me` / `Health` read `app.monitor_mode`.
  - Regenerate bindings: `cargo test -p rgcs-server` (ts-rs export) and commit the two generated files.
  - `50-api.md`: add the `monitor_mode` error row, the blocked list, and the new `Health` / `Me` field. `70-safety-auth.md`: a section listing what monitor mode refuses and turns off.

- [ ] **Step 4: Run tests**
  Run: `cargo test -p rgcs-server`
  Expected: PASS, and the generated `Health.ts` / `Me.ts` contain `monitor_mode: boolean`.

- [ ] **Step 5: Commit**
  `git commit -m "feat(server): refuse write APIs with 403 monitor_mode and report the mode"`

### Task 5: Server-side automatic actions off (guard, cameras, auto record, gimbal WS) + end-to-end silence

**Files:**
- Modify: `apps/rgcs-server/src/guard_settings.rs` (`policy_for`), `guard_hub.rs` (`HubState.monitor`, `set_monitor_mode`, `apply_settings`, `refusal`)
- Modify: `apps/rgcs-server/src/cameras.rs` (`monitor: Arc<AtomicBool>`, `set_monitor_mode`, `build`)
- Modify: `apps/rgcs-server/src/ws.rs` (`perform` drops `Forward` / `Zero` in monitor mode)
- Modify: `apps/rgcs-server/src/app.rs` (`with_monitor_mode` also calls `guard.set_monitor_mode(true)` and `cameras.set_monitor_mode(true)`)
- Test: unit tests in `guard_settings.rs`, `guard_hub.rs`, `cameras.rs`, `ws.rs`. Extend `apps/rgcs-server/tests/monitor_links.rs` with the API-hammer test.

**Interfaces:**
- Consumes: `with_monitor_mode` (Task 3), `monitor::BLOCKED` (Task 4), `links::start` (Task 3).
- Produces:
  - `pub fn policy_for(s: &GuardSettings, monitor: bool) -> Policy` (`policy(s)` stays and equals `policy_for(s, false)`).
  - `GuardHub::set_monitor_mode(&self, on: bool)`, which re-applies the current settings.
  - `CameraManager::set_monitor_mode(&self, on: bool)`.

- [ ] **Step 1: Write the failing tests**
  - `guard_settings.rs`, `monitor_caps_the_policy_at_alerts`: enabled + consent monitoring + auto_ops + `toilet_bowl = L3` gives `policy_for(&s, true).effective_level() == Level::L1` and `policy_for(&s, false)… == Level::L3`.
  - `guard_hub.rs`, `refusal_says_monitor_mode`: build a `HubState` with `monitor = true` and a vehicle in `Phase::Executing`; `refusal(...) == Some("monitor_mode".into())`.
  - `cameras.rs`, `monitor_builds_no_camera_driver`: an MT11 profile with `CameraFactory::Sim(sim.addr)`, `set_monitor_mode(true)`, then `ensure(1)` gives `caps()` equal to `NoneCamera`'s. The sim saw no connection within 1 s (use `SimServer`'s `received` channel: `try_recv().is_err()`).
  - `ws.rs`, `gimbal_rate_is_dropped_in_monitor_mode`: in the existing ws test rig, a monitor app gets `handle_client` with `gimbal_rate {yaw: 50}`; `cameras.send` is never reached (the fake camera records nothing).
  - `tests/monitor_links.rs`, `monitor_server_stays_silent_while_apis_are_hammered`. It uses the Task 3 harness and runs the full app (`app::build(started.state)`) plus `pump_events`:
    - log in;
    - for 3 s, loop over every `monitor::BLOCKED` route, plus `GET params/pick`, `GET fence/params`, `POST /missions/validate?sysid=1` and `PUT /guard/settings` (L3 with consent);
    - feed FC heartbeats on both peers the whole time;
    - assert `tcp_bytes == 0`, the UDP recv timed out, every blocked call got 403, and each read GET answered in < 1.5 s.

- [ ] **Step 2: Run and confirm they fail**
  Run: `cargo test -p rgcs-server guard_settings cameras ws` and `cargo test -p rgcs-server --test monitor_links`

- [ ] **Step 3: Implement**
  - `policy_for` caps `level` at `L1` when `monitor`. `HubState` gets `monitor: bool`. `apply_settings` uses `policy_for(&s, st.monitor)`. `refusal` checks `st.monitor` first.
  - `CameraManager::build` returns `NoneCamera` when the flag is set. This covers both kinds, so `link_zero` and the forwarder see a never-connected driver.
  - `AppState::spawn_background` already returns `None` (Task 3).
  - `ws::perform`: `if app.monitor_mode` skips `Forward` / `Zero` and keeps `Reply`.
  - Guard alerts, the message log and flight drafts keep working: they read the router.

- [ ] **Step 4: Run tests**
  Run: `cargo test -p rgcs-server` and `cargo test -p rgcs-guard`
  Expected: PASS, and all existing guard tests are unchanged.

- [ ] **Step 5: Commit**
  `git commit -m "feat(server): monitor mode turns guard intervention, camera control and auto record off"`

### Task 6: Network view shows the forward link and the mode

**Files:**
- Modify: `crates/rgcs-core/src/network.rs` (`ServerNode.monitor_mode: bool`)
- Modify: `apps/rgcs-server/src/network.rs` (`NetworkConfig.forward_listen: Option<String>`, `monitor_mode: bool`; `NetworkInputs.forward: Option<LinkStatsSnapshot>`; `assemble` / `link_info`; `run_status` reads `state.forward_stats`)
- Modify: `apps/rgcs-server/src/links.rs` / `main.rs` (fill the new `NetworkConfig` fields)
- Modify: `docs/spec/80-network.md` (`links` may hold `mp_forward`, `server.monitor_mode`)
- Modify: `ui/src/features/network/fixture.ts` (the new field, so `tsc` passes)
- Regenerate: `ServerNode.ts`
- Test: unit tests in `apps/rgcs-server/src/network.rs`

**Interfaces:**
- Consumes: `FORWARD_LINK_ID`, `AppState.forward_stats` (Task 3).
- Produces: `NetworkTopology.links` is `[mp_forward, link0?]` in monitor mode (link0 only when `mavlink_url` is non-empty) and `[link0]` in normal mode. `server.monitor_mode` is added.

- [ ] **Step 1: Write the failing tests**
  - `monitor_topology_lists_the_forward_link_first`: `links[0].id == "mp_forward"`, `kind == MavLinkKind::Udpin`, `url == "udpin:0.0.0.0:14552"`; `links[1].id == "link0"`; `server.monitor_mode`.
  - `monitor_without_mavlink_url_has_one_link`.
  - `normal_topology_is_unchanged`: one `link0`, `monitor_mode == false`.
  - `forward_systems_mark_gcs_as_not_a_vehicle`: forward stats with sysid 255 give `vehicle: false`.
- [ ] **Step 2: Run and confirm they fail.** Run: `cargo test -p rgcs-server network`
- [ ] **Step 3: Implement.**
  - `link_info` takes `(id, url, &LinkStatsSnapshot, &NetworkInputs)`. `systems()` takes the snapshot it describes.
  - The `NetVehicle.link_id` of a vehicle is the first link whose components contain its sysid, and falls back to the first link.
  - Regenerate ts-rs (`cargo test -p rgcs-core`), then update the UI fixture.
- [ ] **Step 4: Run tests.** Run: `cargo test -p rgcs-core -p rgcs-server`, and in `ui/`: `npx tsc --noEmit -p tsconfig.app.json` and `npm test -- --run src/features/network`
- [ ] **Step 5: Commit.** `git commit -m "feat(network): show the Mission Planner forward link and monitor mode"`

### Task 7: UI monitor-mode store, header badge, i18n, refusal text

**Files:**
- Create: `ui/src/shared/api/monitorMode.ts`, `ui/src/shared/api/monitorMode.test.ts`
- Create: `ui/src/shared/i18n/monitor.ts` (merged into `ja` / `en` in `shared/i18n/index.ts`)
- Modify: `ui/src/app/Shell.tsx` (call `setMonitorMode(me.monitor_mode)` in an effect), `ui/src/app/Header.tsx`, `ui/src/app/Header.test.tsx`
- Modify: `ui/src/features/commands/errorText.ts` (+ its test)
- Modify: `ui/src/styles/app.css` (`.monitor-badge`)
- Modify: every test fixture that builds a `Me` (add `monitor_mode: false`; find them with `grep -rln "dev_mode:" src`)

**Interfaces:**
- Consumes: `Me.monitor_mode` (Task 4).
- Produces: `setMonitorMode(on: boolean): void`, `isMonitorMode(): boolean` and `useMonitorMode(): boolean` (`useSyncExternalStore`, the same pattern as `shared/api/settings.ts`). The fleet-panel plan's batch panel imports `useMonitorMode` from `shared/api/monitorMode`.
- i18n keys:

  | Key | ja | en |
  |---|---|---|
  | `monitorMode` | 監視モード | Monitor mode |
  | `monitorModeTitle` | Mission Planner が操縦中です。RGCS は表示だけを行います | Mission Planner is flying. RGCS only watches |
  | `monitorModeHint` | 監視モードのため操作できません | Monitor mode: controls are off |

- [ ] **Step 1: Write the failing tests**
  - `monitorMode.test.ts`: `useMonitorMode re-renders when setMonitorMode changes` and `defaults to false`.
  - `Header.test.tsx`:
    - `shows the monitor badge in monitor mode`: after `setMonitorMode(true)`, `getByTestId('monitor-badge')` has text `監視モード` and title `dict.monitorModeTitle`.
    - `no badge in normal mode`.
  - `errorText` test: `errorText('monitor_mode', 'x', ja) === '監視モードのため操作できません'`.
- [ ] **Step 2: Run and confirm they fail.** Run: `npm test -- --run src/shared/api/monitorMode.test.ts src/app/Header.test.tsx src/features/commands`
- [ ] **Step 3: Implement.**
  - The badge is `<span className="monitor-badge row" data-testid="monitor-badge" title=…><IconEye size={14} />{dict.monitorMode}</span>`, placed after the brand row. It stays visible in every view.
  - Add `monitor_mode: 'monitorModeHint'` to `CODES`.
  - `.monitor-badge` in `styles/app.css` uses the existing warning tokens (amber border + text). Do not edit `prototype.css`.
- [ ] **Step 4: Run tests.** Run: `npx tsc --noEmit -p tsconfig.app.json && npm test -- --run src/shared src/app src/features/commands && npm run lint`
- [ ] **Step 5: Commit.** `git commit -m "feat(ui): monitor mode badge and store"`

### Task 8: Disable the operations write controls

**Files:**
- Modify: `ui/src/features/commands/useCommandRunner.tsx` (`pick` is a no-op returning the refusal feedback when `isMonitorMode()`); `ui/src/features/commands/fleet.ts` (`runFleet` resolves every target as `{ok:false, reason: dict.monitorModeHint}` without calling `deps`)
- Modify: `ui/src/features/commands/CommandsSheet.tsx` (every item disabled, `why` gives `monitorModeHint`)
- Modify: `ui/src/features/detail/EmergencyRow.tsx` (buttons `disabled`)
- Modify: `ui/src/features/vehicles/VehicleList.tsx` (fleet-row buttons `disabled` with the hint as title)
- Modify: `ui/src/features/camera/CameraStrip.tsx`, `ui/src/features/roi/RoiChips.tsx`, `ui/src/app/roiActions.ts`, `ui/src/app/useCameraSettingsFlow.ts` (camera / ROI controls disabled; actions no-op)
- Modify: `ui/src/features/gimbal-joystick/useGimbalJoystick.ts` (sends no `gimbal_rate` in monitor mode)
- Modify: `ui/src/features/flightpath/usePredicted.ts` (passes `null` to `usePathParams` in monitor mode: no predicted path and no `params/pick` calls)
- Test: co-located `*.test.ts(x)` for each file above (extend the existing ones)

**Interfaces:**
- Consumes: `useMonitorMode`, `isMonitorMode`, `dict.monitorModeHint` (Task 7).
- Produces: nothing new. Read-only views (list, map, detail telemetry, messages) are untouched.

- [ ] **Step 1: Write the failing tests** (each sets `setMonitorMode(true)` in `beforeEach` and resets it in `afterEach`):
  - `CommandsSheet`: `every command is disabled with the monitor hint`. All `button` elements in the grid are disabled and `getAllByText('監視モードのため操作できません')` is non-empty.
  - `EmergencyRow`: `emergency buttons are disabled in monitor mode`. A click never calls `onCommand`.
  - `VehicleList`: `fleet row buttons are disabled in monitor mode`.
  - `fleet.test.ts`: `runFleet refuses every target in monitor mode` (`deps.send` is never called).
  - `useCommandRunner`: `pick does nothing in monitor mode` (no `apiFetch`).
  - `useGimbalJoystick`: `no gimbal_rate frames in monitor mode`.
  - `usePredicted`: `no params pick in monitor mode` (`fetch` is not called).
  - `CameraStrip` / `RoiChips`: `controls disabled in monitor mode`.
  - Each test also has a normal-mode twin (enabled, calls through) where one does not already exist.
- [ ] **Step 2: Run and confirm they fail.** Run: `npm test -- --run src/features/commands src/features/detail src/features/vehicles src/features/camera src/features/roi src/features/gimbal-joystick src/features/flightpath src/app`
- [ ] **Step 3: Implement.** Read `useMonitorMode()` in components and `isMonitorMode()` in non-React helpers. Disabled controls stay visible, with a `title` of `dict.monitorModeHint`.
- [ ] **Step 4: Run tests.** Run: the Step 2 command, then `npx tsc --noEmit -p tsconfig.app.json && npm run lint`
- [ ] **Step 5: Commit.** `git commit -m "feat(ui): monitor mode disables operation controls"`

### Task 9: Disable planner and maintenance writes; whole-branch verification

**Files:**
- Modify: `ui/src/features/mission/useMissionIo.ts` (write / read-from-vehicle actions no-op), `UploadTargets.tsx`, `MissionWriteSheet.tsx`, `planEditor.ts` (write and "read from vehicle" buttons disabled)
- Modify: `ui/src/features/plans/useBatchWrite.ts`, `batch.ts` (the plan board write is refused; assigning stays enabled)
- Modify: `ui/src/app/Shell.tsx` (`writeSavedMission` is never called in monitor mode)
- Modify: `ui/src/features/params/ParamsTab.tsx` / `ChangeSet.tsx` / `useParams.ts` (write and refresh disabled; the list stays readable)
- Modify: `ui/src/features/calibration/CalibTab.tsx`, `panels.tsx` (start buttons and motor test disabled)
- Modify: `ui/src/features/logbook/LogsPane.tsx` (no `listFcLogs` call, 「機体から取り出す」 hidden behind the monitor hint; stored logs, upload and attach stay)
- Test: co-located tests for each

**Interfaces:**
- Consumes: `useMonitorMode`, `isMonitorMode` (Task 7).

- [ ] **Step 1: Write the failing tests**
  - `useMissionIo`: `write and read-from-vehicle do nothing in monitor mode` (no `uploadMission` / `downloadMission` / `writeFence` / `writeRally` calls).
  - `UploadTargets`: `write buttons disabled in monitor mode`.
  - `useBatchWrite`: `batch write refused in monitor mode`, and `assigning still works` (`putAssignment` is still called).
  - `ParamsTab`: `write and refresh are disabled, values still listed`.
  - `CalibTab`: `calibration and motor test are disabled`.
  - `LogsPane`: `does not list FC logs in monitor mode` (`listFcLogs` is never called; the hint is shown).
- [ ] **Step 2: Run and confirm they fail.** Run: `npm test -- --run src/features/mission src/features/plans src/features/params src/features/calibration src/features/logbook`
- [ ] **Step 3: Implement** with the same pattern as Task 8.
- [ ] **Step 4: Whole-branch verification**
  - Run: `cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace`. Expected: clean, all pass.
  - Run in `ui/`: `npx tsc --noEmit -p tsconfig.app.json && npm test -- --run --testTimeout=30000 && npm run lint`. Expected: clean, all pass (including `no-glyph-icons.test.ts`).
  - Run: `scripts/e2e.sh` (own server on :8010). Expected: pass, with normal mode unchanged.
  - `git status`: the generated ts-rs files are committed; no `.claude/`, `auto.crt` or `auto.key`.
- [ ] **Step 5: Commit.** `git commit -m "feat(ui): monitor mode disables planner and maintenance writes"`

---

## Self-review notes

- **Spec coverage:**

  | Spec item | Task |
  |---|---|
  | Config switch and port | 3 |
  | Nothing written on any link | 1, 2, 3, 5 |
  | Every write API 403 + audit | 4 |
  | Guard / auto record / camera off | 5 |
  | UI badge and disabled controls | 7, 8, 9 |
  | Read-only features kept | 4 (R5), 8 (read views untouched) |
  | GCS heartbeat never a vehicle | 2 |
  | No mission / predicted path | 4 (`known` null, GET mission 403), 8 (`usePredicted`) |
  | Lost on stopped forward | 2 |
  | Same SYSID, two sources | 2 |
  | Tests prove silence for forward and `mavlink_url` | 1, 2, 3, 5 |
  | Normal mode unchanged | 1 (`normal_tcp_link_requests_streams`), 3 (`normal_start_keeps_todays_wiring`), 4 (`normal_mode_is_unchanged`), 9 (e2e) |
  | Docs | 3, 4, 6 |
- **Non-goals respected:** no runtime switch, no per-vehicle flag, no two-way forwarding, no batch panel work.
- **Type names used across tasks:** `LinkMode`, `LinkOptions`, `run_link_with`, `is_vehicle_heartbeat`, `LinkPlan`, `links::start`, `Started`, `FORWARD_LINK_ID`, `AppState::with_monitor_mode`, `forward_stats`, `monitor::{CODE, MESSAGE, BLOCKED, blocked, guard, refused}`, `policy_for`, `set_monitor_mode`, `useMonitorMode` / `isMonitorMode` / `setMonitorMode`.
