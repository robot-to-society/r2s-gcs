# Fleet panel: multi-select and batch commands — design

Status: approved by the user in chat 2026-11-12 (mockup `fleet-panel.html`, "この案でOK、進めて").

## Why

The operator flies several vehicles at once and wants to arm, take off, change mode, land,
pause (hover) or RTL a chosen group in one action instead of vehicle by vehicle.

## What the user decided

- Ctrl+click in the operations vehicle list adds / removes a vehicle from a multi-selection.
  With two or more selected, a panel slides out to the right of the vehicle list.
- The panel offers: arm, disarm, takeoff, pause (hover in the air), land, RTL, and a mode change.
- "Pause" means hold position in the air (hover). It is NOT a motor stop / kill.
- Mixed airframes are allowed: each vehicle gets its own type's equivalent of the action.
- A batch runs on the vehicles that can take it; the others are skipped. The result is shown
  per vehicle. Vehicles with a problem stand out.
- Arm and takeoff ask once, with one confirmation listing every target vehicle (and the skipped
  ones with their reason). Mode change, land, pause and RTL run at once, as for one vehicle today.

## Calls I made in the mockup (shown to the user, accepted with it)

- macOS: ⌘+click works the same as Ctrl+click.
- A plain click returns to single selection (today's behaviour) and closes the panel. Esc or the
  panel's × also clears the multi-selection.
- Pause per airframe: copter BRAKE, plane LOITER, QuadPlane LOITER in fixed-wing flight and
  QLOITER while hovering (vtol_state MC), rover HOLD.
- One takeoff altitude field for all (default 30 m, the single-vehicle default). Each vehicle gets
  its own takeoff: copter / QuadPlane GUIDED + NAV_TAKEOFF, plain plane TAKEOFF mode (TKOFF_ALT,
  the altitude field does not apply and the confirmation says so). Rovers are skipped ("no takeoff").
- The mode list shows only mode names that every selected airframe has (AUTO, GUIDED, LOITER, RTL…).
- A vehicle with a problem gets a red outline in the vehicle list and a reason chip.

## Existing code to build on (recon 2026-11-12)

- Selection: `Shell.tsx` `selected` (single sysid); rows in `features/vehicles/VehicleRow.tsx`
  (click selects, double-click follows). No multi-select exists.
- Fleet commands exist: `features/commands/fleet.ts` (`fleetTargets`, `fleetSkipped`, `runFleet`:
  parallel, per-vehicle confirm token, one refusal never stops the others, `onEach` per result) and
  `FleetConfirm.tsx` (targets + skipped with reasons, per-row sending / ok / fail). The batch panel
  reuses these with the selection as the candidate set instead of "all armed vehicles".
- Commands: `features/commands/catalog.ts` (arm, disarm, takeoff `{alt_rel}`, pause, rtl, land,
  set_mode `{mode}`; REQUIRES_CONFIRM = arm, disarm, mission_start, takeoff; `modesFor(kind)`),
  server `POST /api/vehicles/{sysid}/confirm` + `/command`, results over WS `command_result`.
  Prearm text from STATUSTEXT: `commands/prearm.ts`.
- Server pause today sends LOITER to every plane, which on a hovering QuadPlane means a transition
  to fixed wing. The batch pause needs QLOITER for a hovering QuadPlane; fix it in the server's pause
  mapping (it is wrong for the single-vehicle pause too).
- In-app confirm: `ConfirmDialog.tsx` / `FleetConfirm.tsx` with `useConfirmKeys`. i18n: per-feature
  ja / en dictionaries in `shared/i18n` (ja is the key source); all new copy in both.

## Skip rules (who can take a command)

Decided before sending, shown in the confirmation (arm / takeoff) or in the results (the rest):

- link lost: skip every command.
- arm: skip if already armed. disarm: skip if already disarmed.
- takeoff: skip rover; skip if not armed ("arm first"); skip a plane whose VTOL state is unknown.
- pause, land, RTL, mode change: skip if disarmed (as the existing fleet row does: a BRAKE on the
  pad would then refuse to arm). Land is skipped for rovers.
- A vehicle the FC itself refuses (COMMAND_ACK denied, PreArm failure) is a per-vehicle failure,
  shown with the reason (PreArm text when there is one).

## Results and "problem" vehicles

- The panel's bottom shows the last batch: one row per vehicle, sent / ok / failed (reason) /
  skipped (reason). It stays until the next batch or the panel closes.
- A vehicle "has a problem" (red outline + chip in the list, highlighted in the panel and the
  confirmation) when any of: link lost or delayed, GPS fix below 3D, battery below the existing
  low threshold, a PreArm/Arm STATUSTEXT in the last 30 s, or its last command in this batch failed.
  The `warn` flag on VehicleState is never set by the server today; do not rely on it.
- EKF and failsafe state are not in VehicleState today: out of scope for this change (follow-up).

## Settled after the builder check (my calls)

- Problem vehicles and skipping: for arm and takeoff a vehicle with a problem (see above, except
  "last command failed") is skipped with its reason, as the approved mockup shows ("UAV-02
  対象外:GPS 不良"). For pause, land, RTL and mode change a problem never skips a vehicle: those
  are exactly what an operator sends to a vehicle in trouble. Disarm is never skipped for a problem.
- Hovering QuadPlane, mode change and land: the batch maps LOITER → QLOITER and LAND → QLAND for a
  QuadPlane in VTOL (MC) flight, like pause; RTL is sent as RTL (the FC applies Q_RTL_MODE). The
  confirmation / result row names the mode actually sent ("QLAND に変更").
- VTOL state: the server already reads EXTENDED_SYS_STATE; put `vtol_state` (mc / fw /
  to_fw / to_mc / unknown) on the ts-rs VehicleState so the UI can pick the mapping and show the
  skip before sending. MC or transition-to-MC → Q modes; FW or transition-to-FW → plane modes;
  unknown → skip ("VTOL 状態不明"), as the server's existing `vtol_unknown` refusal does. The
  server applies the same rule for the single-vehicle pause.
- Single-vehicle UI during a multi-selection: the last vehicle Ctrl+clicked is the primary; the
  detail panel, command dock, predicted path and map highlight follow it as today's `selected`
  does. A pinned detail panel stays pinned. The selection becomes a set plus that primary.

- Monitor mode (docs/superpowers/specs/2026-11-12-mp-monitor-design.md): the batch panel's
  buttons are disabled with the reason 「監視モード」; Ctrl+click selection still works.

## Non-goals

- No motor stop / kill / flight termination.
- No change to the existing "All vehicles: pause / RTL" row.
- No multi-select on the map markers, the video grid or the planner.
- Shift range selection.

## Left to the builder

Panel width and animation, chip copy, how the mode selector looks, file layout — following the
existing ops-panel styling and the project rules (Lucide icons only, no window.confirm, immutable
state, files ≤400 lines, TDD).
