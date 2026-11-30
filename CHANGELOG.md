# Changelog

All notable changes to **WebXR Spatial Toolbox** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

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
