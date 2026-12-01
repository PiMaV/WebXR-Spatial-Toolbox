# Third-Party Notices and Asset Provenance

Project-specific source code (`src/`, `examples/`, `rigs/`, `scripts/`, `tests/`)
and supplied M.E.S.S. print assets (`print/`) are licensed under the
**Apache License, Version 2.0** (see [`LICENSE`](LICENSE)).

Third-party components vendored in this repository remain under their own
respective licenses:

* **`vendor/apriltag/apriltag_wasm.js` and `apriltag_wasm.wasm`**
  ARENA/CONIX standalone AprilTag JavaScript/WASM wrapper — **BSD-3-Clause**.
  License: `vendor/apriltag/LICENSE`
  Upstream: https://github.com/arenaxr/apriltag-js-standalone
  Build provenance and SHA-256 checksums: `vendor/apriltag/README.md`

* **Underlying AprilTag library**
  AprilRobotics / University of Michigan — **BSD-2-Clause**.
  License: `vendor/apriltag/APRILTAG_LICENSE.md`
  Upstream: https://github.com/AprilRobotics/apriltag

* **`vendor/three/three.module.js` and `three.core.js`**
  Three.js `0.187.0` — **MIT License**.
  License: `vendor/three/LICENSE`
  Upstream: https://github.com/mrdoob/three.js
  Used by the browser examples ([`index.html`](index.html), [`examples/minimal.mjs`](examples/minimal.mjs),
  [`examples/testing.mjs`](examples/testing.mjs)) and the offline calibration analyzer
  ([`scripts/analyze-calibration.mjs`](scripts/analyze-calibration.mjs)). The core
  calibration, pose solver, anchor lifecycle, scan policy, and runtime math modules
  ([`src/index.mjs`](src/index.mjs)) have zero Three.js dependencies.

## First-Party Asset Provenance

* **Reference Print Assets (`print/`)**
  Authored by PiMaV / Mattern Engineering & Software Solutions (`mess.engineering`),
  licensed under **Apache-2.0** (see [`print/SOURCE.json`](print/SOURCE.json) for SHA-256
  checksums, M.E.S.S. tag ID conventions, and sheet metadata).
