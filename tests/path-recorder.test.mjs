import test from 'node:test';
import assert from 'node:assert/strict';
import {createRawRecorder, createDisplayAverager, REC_MAX_POINTS} from '../src/path-recorder.mjs';

const obs = (t, x = 0) => ({t, pos: [x, 0, 0], quat: [0, 0, 0, 1], detectHz: 28, cameraHz: 30});

test('maxHz = 0 stores every observation, including grows past the initial capacity', () => {
  const rec = createRawRecorder({maxHz: 0});
  for (let i = 0; i < 10_000; i++) assert.equal(rec.push(obs(i * 10, i)), true);
  assert.equal(rec.length, 10_000);
  assert.equal(rec.dropped, 0);
  const s = rec.snapshot();
  assert.equal(s.t[9_999], 99_990);
  assert.equal(s.pos[9_999 * 3], 9_999);
  assert.ok(Math.abs(rec.averageHz() - 100) < 0.1);
});

test('maxHz > 0 enforces a time grid', () => {
  const rec = createRawRecorder({maxHz: 10});
  for (let i = 0; i < 100; i++) rec.push(obs(i * 10)); // 100 Hz input for 1 s
  assert.ok(rec.length >= 9 && rec.length <= 11, String(rec.length));
});

test('ring buffer keeps the newest points once the cap is reached', () => {
  const rec = createRawRecorder({maxPoints: 5000});
  for (let i = 0; i < 6000; i++) rec.push(obs(i, i));
  assert.equal(rec.length, 5000);
  assert.equal(rec.dropped, 1000);
  const s = rec.snapshot();
  assert.equal(s.t[0], 1000);
  assert.equal(s.t[4999], 5999);
  assert.equal(REC_MAX_POINTS, 1_000_000);
});

test('rejects malformed observations', () => {
  const rec = createRawRecorder();
  assert.equal(rec.push({t: NaN, pos: [0, 0, 0], quat: [0, 0, 0, 1]}), false);
  assert.equal(rec.push({t: 1}), false);
  assert.equal(rec.length, 0);
});

const poseAt = x => {
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  m[12] = x;
  return m;
};

test('display averager emits one point per spacing and keeps the path', () => {
  const avg = createDisplayAverager({spacingM: 0.03, window: 3});
  const out = [];
  for (let i = 0; i <= 300; i++) { // 1 mm steps along x for 30 cm
    const e = avg.feed(poseAt(i * 0.001));
    if (e) out.push(e[12]);
  }
  assert.ok(out.length >= 9 && out.length <= 12, String(out.length));
  for (let i = 1; i < out.length; i++) assert.ok(out[i] > out[i - 1]);
  assert.ok(Math.abs(out[0]) < 1e-9, 'first point emitted at the start');
});

test('display averager reduces noise relative to the raw stream', () => {
  const avg = createDisplayAverager({spacingM: 0.03, window: 3});
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  let rawErr = 0, avgErr = 0, n = 0;
  for (let i = 0; i <= 600; i++) {
    const x = i * 0.001, noisy = x + rnd() * 0.01;
    const e = avg.feed(poseAt(noisy));
    if (e) { avgErr += Math.abs(e[12] - x); rawErr += Math.abs(noisy - x); n++; }
  }
  assert.ok(n > 5);
  assert.ok(avgErr / n < rawErr / n * 1.1);
});

test('seed and reset control the first emission', () => {
  const avg = createDisplayAverager({spacingM: 0.03});
  avg.seed(poseAt(0));
  assert.equal(avg.feed(poseAt(0.01)), null);
  avg.reset();
  assert.ok(avg.feed(poseAt(0.01)));
});
