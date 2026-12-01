import test from 'node:test';
import assert from 'node:assert/strict';
import {createRawRecorder} from '../src/path-recorder.mjs';
import {deriveTrail, createOneEuro, savitzkyGolayWeights, DERIVE_DEFAULTS} from '../src/path-derive.mjs';

function lcg(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; }; }

function circle({n = 600, hz = 30, r = 0.05, noise = 0, breakAt = -1, seed = 3} = {}) {
  const rec = createRawRecorder();
  const rnd = lcg(seed);
  for (let i = 0; i < n; i++) {
    const a = i * 0.08;
    rec.push({t: i * 1000 / hz, pos: [r * Math.cos(a) + rnd() * noise, r * Math.sin(a) + rnd() * noise, 0], quat: [0, 0, Math.sin(a / 2), Math.cos(a / 2)]});
    if (i === breakAt) rec.markBreakLast();
  }
  return rec.toArrays();
}

test('spacing controls the vertex density', () => {
  const raw = circle();
  const fine = deriveTrail(raw, {mode: 'off', spacingM: 0.005});
  const coarse = deriveTrail(raw, {mode: 'off', spacingM: 0.02});
  assert.ok(fine.count > coarse.count * 2, `${fine.count} vs ${coarse.count}`);
});

test('pick spacing controls the waypoint count', () => {
  const raw = circle();
  const a = deriveTrail(raw, {mode: 'off', pickM: 0.03});
  const b = deriveTrail(raw, {mode: 'off', pickM: 0.12});
  assert.ok(a.waypoints.length > b.waypoints.length);
  assert.equal(a.waypoints[0].segmentStart, true);
});

test('mode off keeps raw positions; smoothing reduces noise', () => {
  const clean = circle({noise: 0});
  const noisy = circle({noise: 0.004});
  const err = (d, ref) => {
    let e = 0;
    for (let v = 0; v < d.count; v++) {
      const i = d.rawIdx[v];
      e += Math.hypot(d.pos[v * 3] - ref.pos[i * 3], d.pos[v * 3 + 1] - ref.pos[i * 3 + 1]);
    }
    return e / d.count;
  };
  const off = deriveTrail(noisy, {mode: 'off', spacingM: 0.002});
  for (let v = 0; v < off.count; v++) {
    const i = off.rawIdx[v];
    assert.ok(Math.abs(off.pos[v * 3] - noisy.pos[i * 3]) < 1e-6);
  }
  const eOff = err(off, clean);
  for (const mode of ['avg', 'golay']) {
    const d = deriveTrail(noisy, {mode, window: 7, spacingM: 0.002});
    assert.ok(err(d, clean) < eOff, mode);
  }
});

test('golay keeps a tight loop better than a wide moving average', () => {
  const raw = circle({r: 0.02, n: 400});
  const radiusErr = d => {
    let e = 0;
    for (let v = 3; v < d.count - 3; v++) e += Math.abs(Math.hypot(d.pos[v * 3], d.pos[v * 3 + 1]) - 0.02);
    return e / (d.count - 6);
  };
  const avg = deriveTrail(raw, {mode: 'avg', window: 9, spacingM: 0.002});
  const sg = deriveTrail(raw, {mode: 'golay', window: 9, spacingM: 0.002});
  assert.ok(radiusErr(sg) < radiusErr(avg));
});

test('explicit break and optical gaps split segments', () => {
  const rec = createRawRecorder();
  for (let i = 0; i < 20; i++) rec.push({t: i * 33, pos: [i * 0.004, 0, 0], quat: [0, 0, 0, 1]});
  for (let i = 0; i < 20; i++) rec.push({t: 5000 + i * 33, pos: [1 + i * 0.004, 0, 0], quat: [0, 0, 0, 1]});
  const d = deriveTrail(rec.toArrays(), {mode: 'off', spacingM: 0.004});
  assert.equal(d.brk.reduce((a, b) => a + b, 0), 1);
  const startWps = d.waypoints.filter(w => w.segmentStart).length;
  assert.equal(startWps, 2);
});

test('fused points mixed out of order are sorted', () => {
  const rec = createRawRecorder();
  rec.push({t: 100, pos: [0.1, 0, 0], quat: [0, 0, 0, 1]});
  rec.push({t: 0, pos: [0, 0, 0], quat: [0, 0, 0, 1], source: 1});
  rec.push({t: 200, pos: [0.2, 0, 0], quat: [0, 0, 0, 1]});
  const d = deriveTrail(rec.toArrays(), {mode: 'off', spacingM: 0.01});
  assert.ok(d.pos[0] < d.pos[3]);
});

test('maxVertices keeps the newest vertices', () => {
  const d = deriveTrail(circle({n: 600}), {mode: 'off', spacingM: 0.001, maxVertices: 100});
  assert.equal(d.count, 100);
  assert.equal(d.brk[0], 0);
});

test('one euro suppresses jitter on a nearly still tag', () => {
  const rnd = lcg(9);
  const rec = createRawRecorder();
  for (let i = 0; i < 300; i++) rec.push({t: i * 33, pos: [rnd() * 0.004, rnd() * 0.004, 0], quat: [0, 0, 0, 1]});
  const raw = rec.toArrays();
  const spread = d => { let m = 0; for (let v = 0; v < d.count; v++) if (d.rawIdx[v] >= 100) m = Math.max(m, Math.hypot(d.pos[v * 3], d.pos[v * 3 + 1])); return m; };
  const off = deriveTrail(raw, {mode: 'off', spacingM: 0.0001});
  const euro = deriveTrail(raw, {mode: 'euro', spacingM: 0.0001, minCutoffHz: 0.5, beta: 0});
  assert.ok(spread(euro) < spread(off) * 0.6);
});

test('one euro: settles on a still target and follows fast motion', () => {
  const f = createOneEuro({minCutoffHz: 1, beta: 5});
  let out;
  for (let i = 0; i < 60; i++) out = f.filter(1, 0, 0, i / 30);
  assert.ok(Math.abs(out[0] - 1) < 1e-3);
  const slow = createOneEuro({minCutoffHz: 1, beta: 0}), fast = createOneEuro({minCutoffHz: 1, beta: 20});
  let a, b;
  for (let i = 0; i < 60; i++) { a = slow.filter(i * 0.03, 0, 0, i / 30); b = fast.filter(i * 0.03, 0, 0, i / 30); }
  assert.ok(Math.abs(b[0] - 59 * 0.03) < Math.abs(a[0] - 59 * 0.03), 'beta reduces lag');
});

test('golay weights sum to one and defaults are sane', () => {
  const w = savitzkyGolayWeights(9);
  assert.ok(Math.abs(w.reduce((x, y) => x + y, 0) - 1) < 1e-9);
  assert.equal(DERIVE_DEFAULTS.mode, 'golay');
  assert.equal(DERIVE_DEFAULTS.window, 5);
  assert.equal(DERIVE_DEFAULTS.minCutoffHz, 8);
  assert.equal(DERIVE_DEFAULTS.beta, 12);
  assert.equal(DERIVE_DEFAULTS.spacingM, 0.002);
});

test('fused points with an optical neighbour are ignored, fused points bridging a gap are kept', () => {
  const rec = createRawRecorder();
  for (let i = 0; i < 10; i++) rec.push({t: i * 33, pos: [i * 0.004, 0, 0], quat: [0, 0, 0, 1]});
  rec.push({t: 150, pos: [0.5, 0.5, 0], quat: [0, 0, 0, 1], source: 1}); // outlier next to optical points
  for (let i = 0; i < 10; i++) rec.push({t: 330 + i * 33, pos: [0.04 + i * 0.004, 0, 0], quat: [0, 0, 0, 1]});
  rec.push({t: 1000, pos: [0.1, 0, 0], quat: [0, 0, 0, 1], source: 1}); // isolated fused point
  const d = deriveTrail(rec.toArrays(), {mode: 'off', spacingM: 0.002});
  let maxY = 0;
  for (let v = 0; v < d.count; v++) maxY = Math.max(maxY, Math.abs(d.pos[v * 3 + 1]));
  assert.equal(maxY, 0);
  assert.ok(d.pos[(d.count - 1) * 3] > 0.09, 'isolated fused point still bridges');
});

test('a filtered vertex stays within maxDeviationM of its measurement', () => {
  const rec = createRawRecorder();
  for (let i = 0; i < 40; i++) rec.push({t: i * 33, pos: [i === 20 ? 0.05 : 0, i * 0.003, 0], quat: [0, 0, 0, 1]});
  const raw = rec.toArrays();
  const d = deriveTrail(raw, {mode: 'golay', window: 9, spacingM: 0.0005, maxDeviationM: 0.008});
  for (let v = 0; v < d.count; v++) {
    const i = d.rawIdx[v];
    const dev = Math.hypot(d.pos[v * 3] - raw.pos[i * 3], d.pos[v * 3 + 1] - raw.pos[i * 3 + 1], d.pos[v * 3 + 2] - raw.pos[i * 3 + 2]);
    assert.ok(dev <= 0.008 + 1e-6);
  }
});
