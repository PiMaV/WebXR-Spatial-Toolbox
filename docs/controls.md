# Controls & Interaction (`examples/quest.html`)

**Hand tracking first. Controllers optional.**

All primary workflows in [`examples/quest.html`](../examples/quest.html) work directly with bare Meta Quest 3 hand tracking; Touch controllers remain supported as an optional alternative.

---

## Startup & Pre-AR Flow

1. **Confirm L-angle:** First-time visitors confirm they have a flat 1:1 L-angle target ready (see [Markers & 1:1 Setup](./markers.md)). A4 (`350–352`) and Tablet (`370–372`) targets are detected automatically.
2. **Enter AR:** Tap **Enter AR →** in Meta Quest Browser (`immersive-ar`). Non-AR browsers stay on a static info screen without loading the WASM detector.
3. **Calibrate or Verify:** Sweep your head around the world-anchored **3D Spatial Halo** floating over the stationary L-angle until all 8 arcs turn green to calibrate camera intrinsics, hand-eye offset, and capture delay once, or sweep left/right to verify your cached `localStorage` profile.
4. **Lock Native `XRAnchor`:** Hold the 3-tag L-angle steady for 5 frames to create the native `XRAnchor` at physical `(0, 0, 0)`. Optional debug HUD panels start `OFF` (`HUD ON/OFF` in the Wrist Menu or Controller `A` / `X`).

---

## `SCAN` Mode (Camera ON · Red Left / Sky-Blue–Red Right Hand Tint)

Used for discovering markers, tracking generic tagged objects, recording 3D motion paths, and placing Time-Copies.

- **M.E.S.S. ID Convention (`tag36h11`):** The hundreds digit selects the size class and tag edge. `x00–x49` are generic (no assigned role, e.g. `200–249` at 12 mm, `300–349` at 20 mm); `x50–x99` are dedicated (fixed purpose with a geometry profile, e.g. `350–359`, `370–372`). See [Markers & ID Convention](./markers.md).
- **Generic Tags (`x00–x49`, e.g. 20 mm `300–349`):**
  - Auto-lock and follow live while optically fresh (`~0.95 s` idle / `~1.2 s` recording dropout window, with no mid-air "last seen" ghosts after removal).
  - **Default Smooth Motion Wake (Non-Recording):** Whenever a generic tag moves in default `SCAN` mode, it renders a tapered `~1.6 s` smoothed wake (`2.6 mm` head, `0.74` max opacity via `createMotionWakeBuffer` + per-vertex `aFade` `createPathTubeMesh`, respecting `Unique Tag Color` / `Turbo Speed`) that visually calms micro-jitter and fades completely to `0` draw calls at rest.
  - **Multi-tag rigid ruler 90 Hz hand coupling:** Supports gripping two rigidly mounted tags simultaneously under rotation up to `~0.42 m` lever arm, snapping smoothly back to the optical pose on timeout or drift.
  - **Proximity-prioritized multi-tag Focus-ROI tracking:** Runs up to `28 Hz` on up to 3 active/sibling targets (keeping nearby tags within `45 cm` even during active recording) via a two-stage ROI pipeline (`decimate = 2` search on large boxes → tight `decimate = 1` corner refinement, plus `decimate = 1.5` motion-blur retry), instant partial-miss recovery sweeps, live 90 Hz hand-centered ROIs, and damped 6DOF optical lead prediction inside thicker shimmering frames.
- **Dedicated IDs without a profile (`x50–x99`, e.g. `250–299`):** Shown as static locked markers scaled by ID class (`requiredTagEdgeMm`) with their ID rendered flat on the tag matrix, plus a one-time warning.
- **Table Perimeter Fence (`353–359`):** Reserved perimeter markers (activated via `TL` `353`, labeled `YL` `358`, `TL` `353`, `XT` `357`, `TR` `354`, `YR` `359`, `BR` `355`, `XB` `356`) build a 20 cm clockwise table fence.
- **Single-Focus Handed Quadrant-Fan Bouquet Menu (Upper-Corner Trigger + Slide Auto-Select):** Every resting tag displays a compact glowing magenta **upper-corner trigger dot** cleanly *outside* its **Top-Right corner** (`+5 mm` beyond the tag edge — automatically mirrored to **Top-Left** when held by the right hand / pointed with the left). Approaching the dot brightens it (`≤ 6.5 cm`), and entering its tight capture column (`≤ 13 mm` radial, `-1.5..+7.5 cm` toward the viewer; holding/grasping hands and sibling tags on a held sheet are automatically suppressed) opens the **3D Quadrant-Fan Bouquet Menu** (`4.4 cm` arc, `3.6 cm` for a single item) with vivid **magenta** radial spokes — keeping the pointing finger completely out of the camera-to-AprilTag line of sight (zero occlusion!). All buttons live strictly in the **Top-Right quadrant (`+X, +Y`)** (or mirrored **Top-Left (`-X, +Y`)**). Touching another tag's corner dot switches immediately (whenever not hovering a button). Discrete circular buttons (`2.6 cm` diameter, `±6.5 cm` Z-depth tolerance) surround an open neutral center (no Close button trap — just pull away to close; Level 2+ submenus include `← Back` in the same quadrant, and >3 items fan onto a second outer arc). Slide into any button for `0.40 s` to auto-select and auto-close:
  - **Record (upper quadrant `72°`, `●` / `■`):** Start or stop individual 3D path recording for that tag. You can also toggle **`[● REC ALL]`** on the 2-row Origin Bar / **Right Frontal Fist Hold (`0.42 s`)** / Left Wrist Middle **`● REC ALL`** to record all moving generic tags seamlessly while resting tags stay in the `Ruhezone` (`0` GPU trail uploads, re-entering rest after `450 ms` of stillness). Trails render as a calm, uniform **`3.0 mm` 3D line** (`1` draw call via `createPathTubeMesh`) with waypoint dots; segments outside an active Table Perimeter Fence render cleanly **dashed**.
  - **Time-Copy (lower-right quadrant `20°`, `Pin`):** Freeze a **Time-Copy** point marker at the tag's live 3D pose (in `MEASURE` mode, a `0.50 s` waypoint hover opens the same quadrant fan with **Pin / Unpin** at `45°`).
- **Mode Switch, DEV Dock, Trail Color & Reset:** On the compact 2-row anchored L-angle dock (top: `[DEV]` on the left of the Origin, `[■ MEASURE / ● SCAN]`, `[● REC ALL]`, `[?]`; bottom: `[◈ FENCE]`, `[TRAIL: ID / SPEED]`, `[↺ CLEAR ALL]`), poke any pill (with anchored **Turbo Color Bar** below in speed mode), or use **Left Fist Hold (`0.42 s`)** (`SCAN ↔ MEASURE`) / **Right Fist Hold (`0.42 s`)** (`REC ALL`) / Controller Grip.

---

## `MEASURE` Mode (Camera OFF · 90 Hz render · Green Left / Sky-Blue–Red Right Hand Tint)

Pure native WebXR anchor tracking — low power and free of optical stutter.

- **Fingertip Hover Inspection & Strand Focus:** Hover any locked tag, Time-Copy, or path waypoint with your index fingertip to reveal the full 3D tag square (with a red `LL` origin corner dot showing tag orientation), orientation plane, tangential speed (`mm/s`), and metric coordinates (`X / Y / Z / Floor`). Hovering or pinning on a continuous recorded trail strand automatically highlights that strand and fades unrelated runs and other tag IDs to translucent neutral gray.
- **Two-Stage Calm Hover & Pinch-Free Pinning:** Brushing past waypoints shows only a quiet glowing dot (zero card/rod clutter); pausing steadily for `~500 ms` opens the full detail card (3D tag square, orientation plane, speed, `X / Y / Z / Floor`) with a pokeable **`[● POKE PIN]` / `[× UNPIN]` orb** at its top-right corner (`160 ms` fingertip poke; the card freezes while you reach for the orb). Pinching no longer pins points, eliminating accidental pins completely (controllers still support Trigger to pin). When `1` pin sits on a strand, the active strand stays visibly distinct while hovering a second point previews the span between them; when `2+` pins sit on the same strand, the path span between the pins renders thicker and bolder (`1.64×` radius, full opacity) than the softer colored outer tails of that strand, and the distance badge displays both straight-line (`LINE`) and curved path length (`PATH`) alongside `ΔZ` and `Δt`. On overlapping back-and-forth paths, smart same-pass picking stays on the active pass, the hover card displays `PASS x/y`, and any span crossing a reversal marks `↩ PATH` in amber.
- **Spatial Subsegment Zoom & Bird's-Eye Overview (`0.05×` – `15×`):** Pin any two endpoints on the **same recorded trail strand** (works identically for `10 cm` short spans and `4 m` multi-meter paths), then poke the explicit floating **`[🔍 ZOOM]`** pill (or **`🔍 ZOOM`** in the Bouquet Menu) to lift the subsegment cleanly in front of you — zero accidental pinch triggers outside zoom mode. Matching `RAW PTS` (optical tag-colored + yellow hand-coupled samples) travel directly inside the zoomed subsegment. Two clearly visible **3D Grab Handles** sit at the cut ends (enforced `≥ 14 cm` separation so fingers never collide): freshly pinching **both** handles smoothly translates, rotates, and scales the segment (`0.05×` bird's-eye miniature up to `15×` loupe) with exponential jitter damping while keeping interior waypoints 100% free for calm scrubbing and pinning. Both the live hovered finger position and every pin placed inside zoom are mirrored onto the 1:1 original trail with gossamer tether threads. Two dedicated buttons on the floating scale badge: **`[1:1 / Z=10mm]`** (`0.26 s` hold to scale to `1:1` and drop the segment straight down onto `Z = 10 mm` while preserving your exact X/Y placement and 3D orientation) and **`[× EXIT]`** (`0.45 s` hold to animate cleanly back to the original trail).
- **Gated Wrist Menu** (`90 ms` tap on the inner Wrist-Dot while looking at your palm; palm-gaze auto-open is disabled and wrist menus stay suppressed during 2-hand zoom grabs):
  - `⏻ EXIT` (at the Wrist-Dot position, left) — asks `EXIT DEMO?`, then hold `EXIT NOW` to end the XR session.
  - Index fingers stay free on both hands (Quest OS pinch menus).
  - `● REC ALL` (Left Middle) — switches into `SCAN` and arms Ruhezone-coupled recording for all moving generic tags.
  - `TRAIL: ID / TURBO` (Left Ring) — toggles recorded trails between Unique Tag Color and Google Turbo Speed (`0–600 mm/s`).
  - `↺ CLEAR ALL` (Left Pinky) — clears user-scanned tags, trails, Time-Copies, and pins while preserving the Perimeter Fence.
  - Right hand: `HUD ON/OFF` (Middle), `DEV: ON/OFF` (Ring), `↺ RECALIBRATE` (Pinky). `GLOW` (hand glow) lives in the L Dev dock.
  - Colours: left hand yellow = `SCAN`, green = `MEASURE`; right hand red = `REC ALL`, blue = idle. A pill `FIST · <state>` sits over the knuckles (first third of the palm); closing the fist fills that pill (`→ SCAN`, `→ MEASURE`, `→ REC ALL`) and ends with `✓`. The right wrist menu hides while the right fist is closed.
  - Active modes run a snake around the pill border: `SCAN` (yellow, left fist + origin pill) and `REC ALL` (red, right fist + origin button). Fist pills and origin pills always show the same state
  - Fist hold: left = `SCAN`/`MEASURE` mode, right = `REC ALL`; a labelled badge shows what the fist toggles. Alternatively tap the fist pill with the other hand's index finger (180 ms).
  - `Q: AUTO / FLUID / CRISP` — switches motion-adaptive rendering quality.
  - `RANGE: AUTO 1.5 / EXP 1.0` — `AUTO 1.5` caps at `decimate = 1.5` when steady and locks to `decimate = 2` whenever moving/active; `EXP 1.0` enables idle-only `decimate = 1` above `78 FPS`.
  - `↺ RECALIBRATE` — clears active profile check and enters fresh calibration.

---

## Re-anchor & Exit

- **Re-anchor:** `1× Trigger` on tracking loss (`lost` / `failed`), or `2× Trigger (≤ 1.5 s)` while `tracking` (controller).
- **Exit AR:** Left Wrist Menu `⏻ EXIT` → confirm, or the Meta system menu (right-hand pinch → Navigator). Controller exit was removed.

## Recording and measurement rate

- **Camera rate.** The Quest camera delivers about 30 frames per second at most. The HUD line `cam n/det n Hz` shows the measured camera rate and the measured detection rate (sliding 2 s window). `90 Hz render` is the render and hand-tracking rate, not the camera rate.
- **Always maximum rate.** The demo records with `maxHz = 0`: no submit ceiling, tracking all active foreground tags in the view cone during `REC`.
- **Raw data.** Every optical observation of a recording tag is stored without gates, fusion or smoothing, plus the pose points taken from the hand-coupled prediction (flagged `source = 1`): up to 1 000 000 points per tag (about 45 MB; 5 min at 30 Hz is under 1 MB). Download them with the diagnostics file (`rawRecordings`).
- **Drawn trail.** The trail and the pickable waypoints are derived from that raw recording: one vertex per `TRAIL MM` (default 2 mm), one pick point per `PICK PTS` (default 50 mm). Changing a DEV-dock slider re-derives all recorded trails about 0.3 s after the last change. Pinned points and time copies stay where they are.
- **Smoothing (`FILTER`).** `GOLAY` (default, window 5) is a Savitzky-Golay filter (quadratic, window ≥ 5 and odd; keeps tight loops better than a moving average). `EURO` is a One Euro filter (defaults `EURO MIN` 8 Hz, `EURO BETA` 12: `EURO MIN` smooths still tags, `EURO BETA` reduces lag at speed). `AVG` is a centred moving average that rounds corners more. While recording, GOLAY and AVG-less modes draw the raw positions; the filtered trail is derived when the recording stops, `OFF` draws the raw positions. The filter acts on the drawing only; raw data and download stay unchanged. One Euro follows speed, not curvature, so tight loops at constant speed are rounded slightly. Use `GOLAY` or `OFF` for exact paths.
- **Raw points.** `RAW PTS` draws the real measurements as small, faint dots in the tag colour; predicted points taken from the hand coupling are yellow. The trail uses predicted points only where no optical point is within 120 ms, and a filtered vertex never moves more than 8 mm away from its measurement. `CLEAR ALL` removes the dots as well.
- **`LINE`** fades the drawn trail lines (0 % hides them) so the raw points underneath can be compared, e.g. optical against hand-predicted (yellow) points.
- **How the settings interact.** The trail is built in three steps: (1) the filter smooths the raw measurements, (2) one vertex is taken per `TRAIL MM` of travel, (3) the vertices are joined by straight tube pieces. `TRAIL MM` is not interpolated: below the distance between two measurements (speed / 30 Hz, e.g. 10 mm at 0.3 m/s) every measurement becomes a vertex and the value has no further effect. Larger values cut corners of tight loops.
- **Trail length** per tag is set in the Advanced menu before entering AR (3 000–50 000 vertices, default 25 000 = 50 m at 2 mm; a change applies to trails started afterwards). When full, the oldest vertices drop off.

## DEV dock

The dock (Developer mode, L-angle anchored — toggle via the `[DEV]` push-button on the left of the Origin dock or Right Wrist `DEV: ON/OFF`) is a tree that follows the current mode. Tap a group header to fold it.

| Mode | Group | Items |
|---|---|---|
| SCAN | HAND TRACKING | `HAND`, `DISP PRED`, `OPT LAG`, `HAND LAG`, `GLOW` |
| MEASURE | TRAIL | `TRAIL MM`, `PICK PTS`, `RAW PTS`, `LINE` |
| MEASURE | SMOOTHING | `FILTER`, `WINDOW`, `EURO MIN`, `EURO BETA` |
