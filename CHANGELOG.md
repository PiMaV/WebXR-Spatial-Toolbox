# Changelog

All notable changes to **WebXR Spatial Toolbox** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.1] - 2026-12-02

### Added

- Click-to-load Quest 3 YouTube demo embed (`youtube-nocookie.com`) on the non-AR desktop/mobile landing view (`body.no-ar`) in `index.html`, plus a compact demo video link in `.angle-note` for Quest 3 browsers.
- Demo video preview and link in `README.md`.

## [0.3.0] - 2026-12-01

### Added

- Raw path recording. While a tag records, every optical observation is stored (`src/path-recorder.mjs`), with no distance gate, fusion or smoothing. Recording always runs at the maximum rate (`maxHz = 0`, unlimited). Ring buffer of 1 000 000 points per tag.
- The drawn trail is an averaged, thinned view of that stream: one point per 2 mm (DEV dock slider `TRAIL MM`), joined by a smoothed tube. DEV dock toggle `RAW PTS` shows the raw measurements as faint dots. Trail length per tag is an Advanced-menu setting (3 000–50 000 vertices, default 25 000; was fixed at 1200). DEV dock slider `PICK PTS` sets the spacing of pickable waypoints (default 50 mm).
- HUD shows measured camera and detection rates (`cam n/det n Hz`) and the raw point count. The diagnostics download includes `rawRecordings` and a `recording` summary.
- `npm run vendor:check` and `vendor:core -- --ref <tag>`.

- Trails and pick points are derived from the raw recording (`src/path-derive.mjs`). DEV-dock sliders re-derive existing trails. Smoothing is selectable: moving average, Savitzky-Golay, One Euro or off.
- The DEV dock is a tree that follows the mode (SCAN: hand tracking; MEASURE: trail, smoothing).
- Spatial subsegment zoom & bird's-eye overview (`0.05×`–`15×`, `src/trail-zoom.mjs`) with explicit `[🔍 ZOOM]` launch from 2 pinned points, visible 3D two-hand grab handles with 4-stage visual/audio feedback, damped 6DOF + forward-tilt manipulation, live mirrored hover/pins with gossamer tethers, full `RAW PTS` carry-along, `[1:1 / Z=10mm]` table drop preserving user orientation, and `[× EXIT]` return animation.
- Handed quadrant-fan bouquet menu (`src/tag-ring-menu.mjs`) triggered outside the tag's upper corner with sibling/carrying-hand suppression, plus companion red origin rail (`src/trail-orientation.mjs`) with post-recording side-crossover highlights.
- Headless smoke verification `npm run boot:check` (`/?boot` module load + `/examples/boot-check.html` WASM worker init) and SHA-256 manifest verification in `npm run vendor:check`.

### Changed

- Vendored `@pimav/webxr-apriltag` 2.0.3: measured camera/submit/detect rates, 30 fps request, `captureProfile: 'max'` (unlimited submit ceiling), updated 1:1 target sheets, and unthrottled multi-tag foreground tracking. The demo uses `'max'` unless the DEV-dock recording rate is above 0.
- Live multi-tag path recording (`Record All` across 7+ simultaneous tags) uses partial `BufferAttribute` `updateRanges`, incremental break-index packing, deferred post-recording crossover evaluation, and 1-tag-per-frame staggered trail re-derivation to sustain 90 Hz WebXR rendering.
- Carried multi-tag sheets couple up to 8 tags per hand, stay tracked continuously across `70–95 °/s` room turns, and hand over seamlessly to optical prediction whenever a carrying hand is occluded behind the sheet.
- "90 FPS" labels now read "90 Hz render". They never described the camera rate.

- The public demo is served at `https://q3.mess.engineering/`. Pages for that host publishes this repository.

## [0.2.0] - 2026-11-30

### Added

- Public demo. The Quest page loads a vendored `@pimav/webxr-apriltag` runtime from commit `2cc273654baa2f2aff0b1ad55c130a2273196da6`, including the detector worker, WASM, rigs, licenses, and 1:1 targets. `node scripts/vendor-core.mjs` rebuilds that snapshot and refuses any other commit.
- `examples/quest.html` resolves the library, targets, and print previews relative to the page, so the same file works under a GitHub Pages project path and later at a site root.

### Changed

- Node tests resolve `@pimav/webxr-apriltag` from `./apriltag` instead of a sibling checkout.

## [0.1.4] - 2026-11-29

### Added

- Bare lab homepage at `/` with three short links: Original, Tag, Toolbox.
- Quest 3 spatial session moved out of Quest3-WebXR-AprilTag v1.9.0 (`11064e1`): calibration HUD, hand interaction, trails, perimeter geometry, and the animated forcefield.
- Tag pose, measurement time, and validity now come from `@pimav/webxr-apriltag`. The render loop does not solve that pose again.

### Fixed

- Scan again uses `createScanPolicy` from `@pimav/webxr-apriltag`. The toolbox does not build its own focus boxes. A focus window that still contains the L no longer hides a loose tag that has left that window: the same detector job searches the rest of the frame.
