---
name: tool0-sync-and-boot
description: >-
  Use this skill when checking for new WebXR-AprilTag (Tool 0) releases,
  updating the vendored apriltag/ runtime in WebXR-Spatial-Toolbox (Tool 1),
  or diagnosing module-load / dependency errors in examples/quest.mjs.
---

# Tool 0 Sync & Boot Verification

## 1. Check Status (Read-Only)
1. Run `npm run vendor:check` (ignores docs/paper-only WIPs in `../WebXR-AprilTag`).
2. Inspect the runtime diff between `apriltag/PROVENANCE.json` (`commit`) and the target tag in `../WebXR-AprilTag`:
   - `git -C ../WebXR-AprilTag log --oneline <vendored>..<tag>`
   - `git -C ../WebXR-AprilTag diff --stat <vendored>..<tag> -- package.json src vendor/apriltag rigs print examples/target.html`
3. Summarize runtime changes, API/type changes, and whether Tool 1 call sites need updates.

## 2. User Approval Gate
Do **not** modify `apriltag/` or Tool 1 files until the user explicitly approves the target tag and any optional Tool 1 changes.

## 3. Apply & Verify
1. Vendor the approved tag:
   `npm run vendor:core -- --ref <tag>`
2. Apply any approved Tool 1 adaptations.
3. Run full verification:
   - `npm test`
   - `npm run boot:check` (verifies both `/?boot` module loading and `examples/boot-check.html` WASM worker init).
4. Report exact test and boot-check results; do not commit or push unless asked.
