# LLM brief

Quest 3 spatial application. One XR session and one render loop. Tracking and L calibration are `@pimav/webxr-apriltag`, loaded by the import map in `examples/quest.html` from `/apriltag/src/index.mjs`. There is no second AprilTag WASM in this folder.

## Do

- Call `createTagInLTracker().measure` for the metric pose. Feed `poseL` into the existing preview, perimeter, and forcefield code.
- Do not own focus ROIs or `buildScanFocusRois`. Call `createScanPolicy`. Pass stage (`calibrating`, `locking`, `scan`, `idle`), fast-scan, and one target per loose tag (`displayPoseL` is the live display pose, not the lock snapshot). The library decides the window, rate, and decimation.
- Keep perimeter geometry in `src/perimeter-fence.mjs` (`orderedVertices`, `snapshot`). Draw the forcefield from that polygon in `examples/quest.mjs`.
- Show calibration phase from `assistant.state()` and call the assistant actions. Do not own the fit.

## Do not

- Copy `src/tag-in-l.mjs`, the detector worker, or `vendor/apriltag`.
- Read or write Quest3-WebXR-AprilTag at runtime. Naming it in the changelog and `docs/acceptance.md` is fine.
- Reset `localStorage` key `webxr-apriltag/v1/` on `https://lab.ole.icu` before a comparison with the reference. The three URL prefixes share that origin. Fresh calibration belongs in a separate browser profile.

## Paths

- Entry: `examples/quest.html`
- Session: `examples/quest.mjs`
- Perimeter geometry: `src/perimeter-fence.mjs`
- Pose contract: `../WebXR-AprilTag/docs/interface.md`
- Controls carried over from the reference: `docs/controls.md`
- Headset checklist: `docs/acceptance.md`

## Run

With the lab server: `npm run serve:lab` (adds `/ref`) or `npm run serve:new` (only `/apriltag` and `/toolbox`).

Quest: `https://lab.ole.icu/toolbox/examples/quest.html`

Tests: `npm test` (needs the sibling WebXR-AprilTag folder).
