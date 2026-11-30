# Acceptance

Baseline: Quest3-WebXR-AprilTag v1.9.0 (`11064e1`). The reference tree was not modified.

## Automated

| Check | Result |
|---|---|
| WebXR-AprilTag `npm test` | 91 passed, 0 failed |
| WebXR-Spatial-Toolbox `npm test` | 87 passed, 0 failed |
| Pose replay | Same profile and anchor history. Accepted pose in L matches the reference `resolveUnassignedTagPose` path. A high-RMS sample is `rejected` / `rms` with no pose. The next accepted sample is `reacquired`. |
| Tool 1 alone | Chrome loaded `http://127.0.0.1:8771/examples/boot-check.html` from a server whose root is only WebXR-AprilTag. Worker posted `ready` (WASM initialized). Rig IDs 350, 351, 352. No request URL contained Quest3-WebXR-AprilTag or the toolbox. |
| Tool 2, two folders only | Chrome loaded `http://127.0.0.1:8772/toolbox/examples/boot-check.html`. Server mounts were `/apriltag` and `/toolbox`. `/ref` returned 404. Worker `http://127.0.0.1:8772/apriltag/src/detector-worker.js` posted `ready`. Rig loaded from `/apriltag/rigs/ms-qr-main-l.json`. |
| Toolbox module | `examples/quest.html?boot=1` evaluated `quest.mjs` (`dataset.questModule=loaded`) and requested the library worker. No request URL contained Quest3-WebXR-AprilTag. |

`npm test` does not replace the browser load. The browser load does not replace the headset.

## Standalone site

`examples/quest.html` loads `../apriltag/src/index.mjs`. That runtime is commit `2cc273654baa2f2aff0b1ad55c130a2273196da6`, copied by `node scripts/vendor-core.mjs`.

| Check | Result |
|---|---|
| `npm test` against `file:./apriltag` | 87 passed, 0 failed. Resolved library `2.0.0` / `prepared`. |
| Site root | `http://127.0.0.1:8791/examples/boot-check.html`: worker ready, rigs 350–352, library `http://127.0.0.1:8791/apriltag/src/index.mjs`. `quest.html?boot=1` set `questModule=loaded`. |
| Project subpath | `http://127.0.0.1:8792/WebXR-Spatial-Toolbox/examples/boot-check.html`: same, with `/WebXR-Spatial-Toolbox/apriltag/` in the worker, WASM init, and rig URLs. `quest.html?boot=1` set `questModule=loaded`. |

Public entry: `https://q3.mess.engineering/examples/quest.html`. The headset check uses that URL.

| Check | Result |
|---|---|
| Deployed boot check | `https://pimav.github.io/WebXR-Spatial-Toolbox/examples/boot-check.html` returned `ok`. Worker `…/apriltag/src/detector-worker.js` posted `ready` (WASM initialized). Rig `…/apriltag/rigs/ms-qr-main-l.json`, IDs 350, 351, 352. |
| Deployed module | `examples/quest.html?boot=1` set `questModule=loaded`. |
| Live domain | `https://q3.mess.engineering/` is the Spatial Toolbox homepage. `examples/boot-check.html` returned `ok`. Worker `https://q3.mess.engineering/apriltag/src/detector-worker.js` posted `ready` (WASM initialized). Rig `https://q3.mess.engineering/apriltag/rigs/ms-qr-main-l.json`, IDs 350, 351, 352. |

## Profile

Not run against the Quest. `https://lab.ole.icu` is one origin, so `/ref`, `/apriltag`, and `/toolbox` share `localStorage` key `webxr-apriltag/v1/`.

Before any reset on that origin, open `https://lab.ole.icu/apriltag/examples/profile-export.html` and download the backup. Stored-profile comparison comes first and does not clear storage.

Fresh calibration uses a separate Chrome profile (or another browser profile on the Quest if one is available). Do not recalibrate on `lab.ole.icu` until the reference comparison is done and the backup is restored if a test wrote the shared origin.

## Headset, still open

On `https://lab.ole.icu` with the lab server on port 8765:

1. Session start on the reference, the minimal example, and the toolbox.
2. Stored profile: L lock without a fresh fit.
3. Axes and scale of the L.
4. Still tag while the head moves.
5. Moving tag: same metric pose, measurement time, and validity in Tool 1 and Tool 2.
6. Brief occlusion and reacquire.
7. Hand coupling, trails, perimeter, animated forcefield.
8. Reset and recalibrate only after the profile backup, and not on the shared origin if the reference comparison is still open.

## Start

```fish
cd /home/pm/Cursor/VR_XR/WebXR-Spatial-Toolbox
npm run serve:lab
```

Quest opens https://lab.ole.icu/ and taps Original, Tag, or Toolbox.

Tool 1 alone, without the toolbox or the reference:

```fish
node /home/pm/Cursor/VR_XR/WebXR-AprilTag/scripts/serve.mjs --host 0.0.0.0 --port 8765
```

Stop the lab server first. Only one process can hold port 8765.
