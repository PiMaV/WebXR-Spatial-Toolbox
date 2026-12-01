// Raw optical recording and display averaging for movable-tag paths.
//
// Recording keeps every optical observation (maxHz = 0 means unlimited). The drawn
// trail is a separate, thinned view: one averaged point per `spacingM` of travel.

export const REC_MAX_POINTS = 1_000_000;
export const REC_DISPLAY_SPACING_MM = 2;
export const REC_DISPLAY_WINDOW = 3;
const INITIAL_CAPACITY = 4096;

/** optical = measured tag pose; fused = pose taken from the hand-coupled prediction buffer. */
export const REC_SOURCE = Object.freeze({optical: 0, fused: 1});

/**
 * Append-only ring buffer of raw observations, one per tag.
 * Typed arrays grow by doubling up to `maxPoints`; after that the oldest point is overwritten.
 * Per point: time (8 B) + position (12 B) + quaternion (16 B) + two rates (8 B) + source (1 B).
 */
export function createRawRecorder({maxPoints = REC_MAX_POINTS, maxHz = 0} = {}) {
  const cap = Math.max(1, Math.floor(maxPoints));
  let size = Math.min(INITIAL_CAPACITY, cap);
  let t, pos, quat, detHz, camHz, src, brk;
  let head = 0; // index of the oldest stored point
  let count = 0;
  let dropped = 0;
  let lastT = -Infinity;
  let minIntervalMs = maxHz > 0 && Number.isFinite(maxHz) ? 1000 / maxHz : 0;

  function alloc(n) {
    t = new Float64Array(n);
    pos = new Float32Array(n * 3);
    quat = new Float32Array(n * 4);
    detHz = new Float32Array(n);
    camHz = new Float32Array(n);
    src = new Uint8Array(n);
    brk = new Uint8Array(n);
  }
  alloc(size);

  function grow() {
    const next = Math.min(size * 2, cap);
    const old = {t, pos, quat, detHz, camHz, src, brk};
    alloc(next);
    // Not yet wrapped while growing, so the data starts at 0.
    t.set(old.t); pos.set(old.pos); quat.set(old.quat);
    detHz.set(old.detHz); camHz.set(old.camHz); src.set(old.src); brk.set(old.brk);
    size = next;
  }

  /** @returns {boolean} true when the observation was stored. */
  function push({t: time, pos: p, quat: q, detectHz = NaN, cameraHz = NaN, source = REC_SOURCE.optical}) {
    if (!Number.isFinite(time) || !p || !q) return false;
    if (minIntervalMs > 0 && time - lastT < minIntervalMs) return false;
    lastT = time;
    if (count === size && size < cap) grow();
    let i;
    if (count < size) {
      i = (head + count) % size;
      count++;
    } else {
      i = head;
      head = (head + 1) % size;
      dropped++;
    }
    t[i] = time;
    pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2];
    quat[i * 4] = q[0]; quat[i * 4 + 1] = q[1]; quat[i * 4 + 2] = q[2]; quat[i * 4 + 3] = q[3];
    detHz[i] = detectHz;
    camHz[i] = cameraHz;
    src[i] = source;
    brk[i] = 0;
    return true;
  }

  /** Marks the newest stored point as the start of a new trail segment. */
  function markBreakLast() {
    if (count > 0) brk[(head + count - 1) % size] = 1;
  }

  /** Chronological typed-array copy for trail derivation. */
  function toArrays() {
    const out = {
      count,
      t: new Float64Array(count),
      pos: new Float32Array(count * 3),
      quat: new Float32Array(count * 4),
      source: new Uint8Array(count),
      brk: new Uint8Array(count),
    };
    for (let k = 0; k < count; k++) {
      const i = (head + k) % size;
      out.t[k] = t[i];
      out.pos[k * 3] = pos[i * 3]; out.pos[k * 3 + 1] = pos[i * 3 + 1]; out.pos[k * 3 + 2] = pos[i * 3 + 2];
      out.quat[k * 4] = quat[i * 4]; out.quat[k * 4 + 1] = quat[i * 4 + 1];
      out.quat[k * 4 + 2] = quat[i * 4 + 2]; out.quat[k * 4 + 3] = quat[i * 4 + 3];
      out.source[k] = src[i];
      out.brk[k] = brk[i];
    }
    return out;
  }

  /** Chronological copy as plain arrays (JSON-friendly). */
  function snapshot() {
    const out = {count, dropped, t: [], pos: [], quat: [], detectHz: [], cameraHz: [], source: [], brk: []};
    for (let k = 0; k < count; k++) {
      const i = (head + k) % size;
      out.t.push(t[i]);
      out.pos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      out.quat.push(quat[i * 4], quat[i * 4 + 1], quat[i * 4 + 2], quat[i * 4 + 3]);
      out.detectHz.push(Number.isFinite(detHz[i]) ? detHz[i] : null);
      out.cameraHz.push(Number.isFinite(camHz[i]) ? camHz[i] : null);
      out.source.push(src[i]);
      out.brk.push(brk[i]);
    }
    return out;
  }

  /** Observed rate over the stored span (Hz), or null with fewer than two points. */
  function averageHz() {
    if (count < 2) return null;
    const first = t[head];
    const last = t[(head + count - 1) % size];
    return last > first ? (count - 1) * 1000 / (last - first) : null;
  }

  function clear() {
    head = 0; count = 0; dropped = 0; lastT = -Infinity;
  }

  return {
    push, snapshot, toArrays, markBreakLast, averageHz, clear,
    get length() { return count; },
    get dropped() { return dropped; },
    get capacity() { return cap; },
    setMaxHz(hz) { minIntervalMs = hz > 0 && Number.isFinite(hz) ? 1000 / hz : 0; },
  };
}

/**
 * Display thinning: every raw pose is fed in, one averaged pose is emitted per `spacingM` of travel.
 * The emitted position is the mean of the last `window` fed positions (orientation of the newest pose),
 * so noise is reduced without dropping information from the stream.
 */
export function createDisplayAverager({spacingM = REC_DISPLAY_SPACING_MM / 1000, window = REC_DISPLAY_WINDOW} = {}) {
  spacingM = Number.isFinite(spacingM) && spacingM > 0 ? spacingM : REC_DISPLAY_SPACING_MM / 1000;
  const buf = [];
  let lastEmit = null;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  /** @param {ArrayLike<number>} pose column-major 4x4 (translation at 12..14) */
  function feed(pose) {
    const p = [pose[12], pose[13], pose[14]];
    buf.push(p);
    if (buf.length > window) buf.shift();
    if (lastEmit && dist(p, lastEmit) < spacingM) return null;
    const out = Array.from(pose);
    let sx = 0, sy = 0, sz = 0;
    for (const q of buf) { sx += q[0]; sy += q[1]; sz += q[2]; }
    out[12] = sx / buf.length; out[13] = sy / buf.length; out[14] = sz / buf.length;
    lastEmit = [out[12], out[13], out[14]];
    return out;
  }

  function reset() {
    buf.length = 0;
    lastEmit = null;
  }

  function seed(pose) {
    buf.length = 0;
    buf.push([pose[12], pose[13], pose[14]]);
    lastEmit = [pose[12], pose[13], pose[14]];
  }

  function setWindow(n) {
    if (Number.isFinite(n) && n >= 1) {
      window = Math.floor(n);
      while (buf.length > window) buf.shift();
    }
  }

  function setSpacing(m) {
    if (Number.isFinite(m) && m > 0) spacingM = m;
  }

  return {feed, reset, seed, setSpacing, setWindow, get hasEmitted() { return lastEmit !== null; }};
}
