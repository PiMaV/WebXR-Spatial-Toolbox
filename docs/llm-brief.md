# LLM brief

Quest 3 spatial application. One XR session and one render loop. Tracking and L calibration are `@pimav/webxr-apriltag`. The published site vendors that runtime; this repo does not keep a second detector implementation.

## Do

- Call `createTagInLTracker().measure` for the metric pose. Feed `poseL` into the existing preview, perimeter, and forcefield code.
- Do not own focus ROIs or `buildScanFocusRois`. Call `createScanPolicy`. Pass stage (`calibrating`, `locking`, `scan`, `idle`), fast-scan, and one target per loose tag (`displayPoseL` is the live display pose, not the lock snapshot). The library decides the window, rate, and decimation.
- Keep perimeter geometry in `src/perimeter-fence.mjs` (`orderedVertices`, `snapshot`). Draw the forcefield from that polygon in `examples/quest.mjs`.
- Show calibration phase from `assistant.state()` and call the assistant actions. Do not own the fit.
- Keep `examples/quest.html` and `examples/boot-check.html` on relative import-map URLs (`../apriltag/src/index.mjs`). Worker, WASM, and rig URLs follow the library module. The same page is served at the site root `https://q3.mess.engineering/examples/quest.html`.

## Do not

- Edit files under `apriltag/` by hand. Change Tool 0 in `../WebXR-AprilTag`, commit and tag it, then run `npm run vendor:core -- --ref <tag>` (without `--ref` the commit in `apriltag/PROVENANCE.json` is re-vendored). `npm run vendor:check` (also runs before `npm test`) warns when Tool 0 is ahead or has uncommitted changes; it never updates anything.
- Point the import map at `/apriltag/` or any other origin-root path. A GitHub Pages project site is not the host root.
- Point `q3.mess.engineering` at anything other than this Pages site. DNS is already a CNAME to `pimav.github.io`. The `CNAME` file in this repo is what publishes that host.
- Reset `localStorage` key `webxr-apriltag/v1/` on a shared origin before a comparison. Fresh calibration belongs in a separate browser profile.

## Paths

- Public home: `index.html` → `examples/quest.html`
- Session: `examples/quest.mjs`
- Vendored runtime: `apriltag/` (`PROVENANCE.json` records the core commit and `node scripts/vendor-core.mjs`)
- Perimeter geometry: `src/perimeter-fence.mjs`
- Pose contract: `apriltag` sources and `docs/markers.md`
- Headset checklist: `docs/acceptance.md`

## Run

Tests use the vendored runtime (`package.json` dependency `file:./apriltag`):

```
npm test
```

Pages serves this repository root. Local static check, from this directory:

```
python3 -m http.server 8791 --bind 127.0.0.1
node scripts/browser-boot.mjs http://127.0.0.1:8791/examples/boot-check.html
```

`workerReady` in that report means the detector worker finished WASM init. Rig ids must be `350,351,352`.
