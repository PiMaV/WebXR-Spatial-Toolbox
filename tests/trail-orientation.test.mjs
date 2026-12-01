import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRAIL_ORIENTATION_DEFAULTS,
  originRailOffsetM,
  originBasisFromMatrix,
  originBasisFromQuat,
  smoothUnitDirs,
  computeOriginRailPositions,
  computeSideCrossovers,
  evaluateOriginRailStyle,
} from '../src/trail-orientation.mjs';
import {TRAIL_VERTEX_ROLE} from '../src/path-smoother.mjs';
import {composeRigid} from '../apriltag/src/runtime.mjs';

test('originBasisFromMatrix and originBasisFromQuat agree across arbitrary rotations', () => {
  const angles = [0, Math.PI / 6, Math.PI / 2, Math.PI, -Math.PI * 0.75];
  for (const a of angles) {
    const q = [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
    const m = composeRigid([0.1, 0.2, 0.3], q);
    const dM = new Float32Array(3), nM = new Float32Array(3);
    const dQ = new Float32Array(3), nQ = new Float32Array(3);
    assert.equal(originBasisFromMatrix(m, dM, 0, nM, 0), true);
    assert.equal(originBasisFromQuat(q, 0, dQ, 0, nQ, 0), true);
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(dM[k] - dQ[k]) < 1e-5, `dir mismatch at angle ${a}`);
      assert.ok(Math.abs(nM[k] - nQ[k]) < 1e-5, `normal mismatch at angle ${a}`);
    }
    assert.ok(Math.abs(Math.hypot(dM[0], dM[1], dM[2]) - 1) < 1e-5);
    assert.ok(Math.abs(dM[0] * nM[0] + dM[1] * nM[1] + dM[2] * nM[2]) < 1e-5);
  }
});

test('originRailOffsetM matches setTagOriginDot corner distance and clamps extremes', () => {
  const d20 = originRailOffsetM(20);
  const expected20 = 0.02 * 0.5 * 1.12 * Math.SQRT2;
  assert.ok(Math.abs(d20 - expected20) < 1e-6);
  assert.equal(originRailOffsetM(5), TRAIL_ORIENTATION_DEFAULTS.railOffsetMinM);
  assert.equal(originRailOffsetM(120), TRAIL_ORIENTATION_DEFAULTS.railOffsetMaxM);
});

test('smoothUnitDirs reduces angular jitter while pinning endpoints and respecting breaks', () => {
  const n = 9;
  const raw = new Float32Array(n * 3);
  const out = new Float32Array(n * 3);
  const brk = new Uint8Array(n);
  brk[5] = 1;
  for (let i = 0; i < n; i++) {
    const jitter = (i % 2 === 0 ? 1 : -1) * 0.08;
    const base = i < 5 ? 0 : Math.PI / 2;
    raw[i * 3] = Math.cos(base + jitter);
    raw[i * 3 + 1] = Math.sin(base + jitter);
    raw[i * 3 + 2] = 0;
  }
  smoothUnitDirs(raw, out, n, {breakFlags: brk, window: 5});
  assert.equal(out[0], raw[0]);
  assert.equal(out[4 * 3], raw[4 * 3]);
  assert.equal(out[5 * 3], raw[5 * 3]);
  assert.equal(out[8 * 3], raw[8 * 3]);
  assert.ok(Math.abs(out[2 * 3 + 1]) < Math.abs(raw[2 * 3 + 1]));
  assert.ok(Math.abs(Math.hypot(out[2 * 3], out[2 * 3 + 1], out[2 * 3 + 2]) - 1) < 1e-5);
});

test('computeOriginRailPositions offsets vertices accurately along dir', () => {
  const pos = new Float32Array([1, 2, 3, 4, 5, 6]);
  const dirs = new Float32Array([1, 0, 0, 0, -1, 0]);
  const rail = new Float32Array(6);
  computeOriginRailPositions(pos, dirs, 2, 0.02, rail);
  assert.ok(Math.abs(rail[0] - 1.02) < 1e-6);
  assert.ok(Math.abs(rail[1] - 2.00) < 1e-6);
  assert.ok(Math.abs(rail[4] - 4.98) < 1e-6);
});

test('computeSideCrossovers stays 0 when rail stays on one side (even very close) and marks true left->right crossover zone', () => {
  // Travel along +X -> left is +Y, right is -Y.
  const n = 30;
  const pos = new Float32Array(n * 3);
  const dirs = new Float32Array(n * 3);
  const weights = new Float32Array(n);

  // Case 1: stays on left (+Y), dips very close to +X (y = 0.05) at midpoint, returns to +Y.
  for (let i = 0; i < n; i++) {
    pos[i * 3] = i * 0.01;
    const y = (i >= 10 && i <= 15) ? 0.05 : 0.9;
    const x = Math.sqrt(1 - y * y);
    dirs[i * 3] = x; dirs[i * 3 + 1] = y; dirs[i * 3 + 2] = 0;
  }
  const c1 = computeSideCrossovers(pos, dirs, n, {outWeights: weights});
  assert.equal(c1, 0);
  assert.ok(weights.every(w => w === 0));

  // Case 2: smoothly crosses from left (+Y) to right (-Y) across vertices 12..18.
  for (let i = 0; i < n; i++) {
    const t = Math.max(0, Math.min(1, (i - 12) / 6));
    const ang = (Math.PI / 2) * (1 - 2 * t); // +90 deg -> -90 deg
    dirs[i * 3] = Math.cos(ang);
    dirs[i * 3 + 1] = Math.sin(ang);
    dirs[i * 3 + 2] = 0;
  }
  const c2 = computeSideCrossovers(pos, dirs, n, {outWeights: weights, padM: 0.03});
  assert.equal(c2, 1);
  assert.equal(weights[0], 0);
  assert.equal(weights[n - 1], 0);
  // Crossover core around zero-crossing is at full weight 1, and padding ramps smoothly around it
  assert.equal(weights[16], 1);
  assert.ok(weights[12] > 0 && weights[12] < 1);
  assert.ok(weights[20] > 0 && weights[20] < 1);
});

test('computeSideCrossovers rejects S-curve with world-parallel (non-rotating) tag and keeps long parallel stretches uncolored', () => {
  // 1) S-curve where the path bends from +X/+Y to +X/-Y while the tag stays strictly world-parallel along +X:
  //    `side` changes sign purely due to path curvature, NOT tag rotation -> must produce 0 crossovers.
  const n = 40;
  const pos = new Float32Array(n * 3);
  const dirs = new Float32Array(n * 3);
  const weights = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = i * 0.015;
    const y = Math.sin((i / (n - 1)) * Math.PI) * 0.12; // bends up then down
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = 0;
    dirs[i * 3] = 1; dirs[i * 3 + 1] = 0; dirs[i * 3 + 2] = 0; // constant orientation
  }
  const cCurve = computeSideCrossovers(pos, dirs, n, {outWeights: weights});
  assert.equal(cCurve, 0);
  assert.ok(weights.every(w => w === 0));

  // 2) Long 1.0 m straight path where rail runs close to 0 (+0.10) for 80 cm, then truly rotates across at the end:
  //    only the compact crossing zone near the end may be highlighted — never the 80 cm parallel stretch.
  const m = 100;
  const pos2 = new Float32Array(m * 3);
  const dirs2 = new Float32Array(m * 3);
  const w2 = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    pos2[i * 3] = i * 0.01;
    let ang;
    if (i < 5) ang = 0.6; // clearly left
    else if (i < 85) ang = 0.08; // parallel near-forward for 80 cm
    else ang = -0.8; // real rotation onto right side
    dirs2[i * 3] = Math.cos(ang);
    dirs2[i * 3 + 1] = Math.sin(ang);
    dirs2[i * 3 + 2] = 0;
  }
  const cLong = computeSideCrossovers(pos2, dirs2, m, {outWeights: w2});
  assert.equal(cLong, 1);
  assert.equal(w2[40], 0); // middle of the 80 cm parallel stretch stays strictly uncolored
  assert.equal(w2[85], 1); // exact crossing point is highlighted
});

test('computeSideCrossovers does not trigger false crossover across a segment break', () => {
  const n = 16;
  const pos = new Float32Array(n * 3);
  const dirs = new Float32Array(n * 3);
  const brk = new Uint8Array(n);
  const weights = new Float32Array(n);
  brk[8] = 1;
  for (let i = 0; i < n; i++) {
    pos[i * 3] = i * 0.01;
    // Segment 1: left (+Y). Segment 2 after tracking loss: right (-Y).
    dirs[i * 3] = 0;
    dirs[i * 3 + 1] = i < 8 ? 1 : -1;
    dirs[i * 3 + 2] = 0;
  }
  const c = computeSideCrossovers(pos, dirs, n, {breakFlags: brk, outWeights: weights});
  assert.equal(c, 0);
  assert.ok(weights.every(w => w === 0));
});

test('evaluateOriginRailStyle thickens and brightens crossover zones in idle, and hides unrelated trails in focus', () => {
  const roles = new Uint8Array([
    TRAIL_VERTEX_ROLE.UNRELATED,
    TRAIL_VERTEX_ROLE.PINNED_OUTER,
    TRAIL_VERTEX_ROLE.HOVERED,
    TRAIL_VERTEX_ROLE.PINNED_SPAN,
  ]);
  const cross = new Float32Array([0, 0, 1, 0]);
  const radii = new Float32Array(4);
  const fades = new Float32Array(4);

  const idle = evaluateOriginRailStyle({
    lineCount: 4, lineRoles: roles, crossoverWeights: cross, hasFocus: false, outRadii: radii, outFades: fades,
  });
  assert.equal(idle.hasFocus, false);
  assert.ok(Math.abs(radii[0] - TRAIL_ORIENTATION_DEFAULTS.railThinRadiusM) < 1e-6);
  assert.ok(Math.abs(radii[2] - TRAIL_ORIENTATION_DEFAULTS.railCrossoverRadiusM) < 1e-6);
  assert.ok(Math.abs(fades[0] - TRAIL_ORIENTATION_DEFAULTS.railNormalFade) < 1e-6);
  assert.equal(fades[2], 1.0);

  const focused = evaluateOriginRailStyle({
    lineCount: 4, lineRoles: roles, crossoverWeights: cross, hasFocus: true, outRadii: radii, outFades: fades,
  });
  assert.equal(focused.hasFocus, true);
  assert.equal(focused.hasActiveVertex, true);
  assert.equal(fades[0], 0);
  assert.ok(fades[1] > 0 && fades[1] < TRAIL_ORIENTATION_DEFAULTS.railFocusFade);
  assert.ok(radii[2] > TRAIL_ORIENTATION_DEFAULTS.railFocusRadiusM); // crossover stays subtly extra-bold even in focus
  assert.ok(Math.abs(radii[3] - TRAIL_ORIENTATION_DEFAULTS.railFocusRadiusM) < 1e-6);
});
