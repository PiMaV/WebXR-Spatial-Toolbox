// Derives the drawn trail and the pickable waypoints from a raw recording.
// Pure functions: no DOM, no three.js. Positions are metres in the L frame, times are milliseconds.

export const SMOOTH_MODES = Object.freeze(['avg', 'euro', 'golay', 'off']);

export const DERIVE_DEFAULTS = Object.freeze({
  spacingM: 0.002,
  pickM: 0.05,
  mode: 'golay',
  window: 5,          // moving average / Savitzky-Golay window (odd)
  minCutoffHz: 8,     // One Euro
  beta: 12,           // One Euro speed coefficient (1/m)
  dCutoffHz: 1,
  gapMs: 550,         // optical absence that can split a segment
  gapDistM: 0.03,
  pickAngleDeg: 28,
  pickAngleDistFactor: 0.375,
  maxVertices: 50000,
  maxDeviationM: 0.008, // a filtered vertex never leaves its measurement by more than this
  fusedBridgeMs: 120,   // predicted/fused points are used only where no optical point is this close
});

/** One Euro filter (Casiez et al. 2012) on a 3-vector; speed is the norm of the filtered derivative. */
export function createOneEuro({minCutoffHz = 1.5, beta = 3, dCutoffHz = 1} = {}) {
  let has = false, tPrev = 0;
  const x = [0, 0, 0], dx = [0, 0, 0];
  const alpha = (cutoff, dt) => {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  };
  function filter(px, py, pz, tSec) {
    const out = [px, py, pz];
    if (!has) {
      has = true; tPrev = tSec;
      x[0] = px; x[1] = py; x[2] = pz; dx[0] = dx[1] = dx[2] = 0;
      return out;
    }
    const dt = tSec - tPrev;
    if (!(dt > 1e-4)) return [x[0], x[1], x[2]];
    tPrev = tSec;
    const ad = alpha(dCutoffHz, dt);
    const raw = [px, py, pz];
    for (let k = 0; k < 3; k++) {
      const d = (raw[k] - x[k]) / dt;
      dx[k] = dx[k] + ad * (d - dx[k]);
    }
    const speed = Math.hypot(dx[0], dx[1], dx[2]);
    const a = alpha(Math.max(1e-3, minCutoffHz + beta * speed), dt);
    for (let k = 0; k < 3; k++) {
      x[k] = x[k] + a * (raw[k] - x[k]);
      out[k] = x[k];
    }
    return out;
  }
  return {filter, reset() { has = false; }};
}

/** Centre weights of the quadratic/cubic Savitzky-Golay smoothing filter (odd window >= 5). */
export function savitzkyGolayWeights(window) {
  const w = Math.max(5, window | 1);
  const m = (w - 1) / 2;
  const denom = (2 * m + 1) * (2 * m - 1) * (2 * m + 3);
  const out = new Float64Array(w);
  for (let i = -m; i <= m; i++) out[i + m] = (3 * (3 * m * m + 3 * m - 1 - 5 * i * i)) / denom;
  return out;
}

const oddAtLeast = (n, min) => {
  const v = Math.max(min, Math.floor(n));
  return v % 2 === 1 ? v : v + 1;
};

/**
 * Smooths positions of one segment (flat xyz array, `n` points). Ends stay untouched.
 * avg/golay are centred (no lag, window shrinks symmetrically at the ends); euro is causal.
 */
export function smoothSegment(pos, tMs, from, to, params, out) {
  const n = to - from;
  const mode = params.mode;
  for (let i = from; i < to; i++) {
    out[i * 3] = pos[i * 3]; out[i * 3 + 1] = pos[i * 3 + 1]; out[i * 3 + 2] = pos[i * 3 + 2];
  }
  if (n < 3 || mode === 'off') return;
  if (mode === 'euro') {
    const f = createOneEuro({minCutoffHz: params.minCutoffHz, beta: params.beta, dCutoffHz: params.dCutoffHz});
    for (let i = from; i < to; i++) {
      const p = f.filter(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], tMs[i] / 1000);
      out[i * 3] = p[0]; out[i * 3 + 1] = p[1]; out[i * 3 + 2] = p[2];
    }
    return;
  }
  const full = mode === 'golay' ? oddAtLeast(params.window, 5) : oddAtLeast(params.window, 1);
  const fullHalf = (full - 1) / 2;
  if (fullHalf < 1) return;
  const sg = mode === 'golay' ? savitzkyGolayWeights(full) : null;
  for (let i = from + 1; i < to - 1; i++) {
    const half = Math.min(fullHalf, i - from, to - 1 - i);
    let sx = 0, sy = 0, sz = 0;
    if (sg && half === fullHalf) {
      for (let k = -half; k <= half; k++) {
        const wgt = sg[k + half], o = (i + k) * 3;
        sx += wgt * pos[o]; sy += wgt * pos[o + 1]; sz += wgt * pos[o + 2];
      }
    } else {
      const cnt = 2 * half + 1;
      for (let k = -half; k <= half; k++) {
        const o = (i + k) * 3;
        sx += pos[o]; sy += pos[o + 1]; sz += pos[o + 2];
      }
      sx /= cnt; sy /= cnt; sz /= cnt;
    }
    out[i * 3] = sx; out[i * 3 + 1] = sy; out[i * 3 + 2] = sz;
  }
}

function quatAngleDeg(q, a, b) {
  const d = Math.abs(q[a * 4] * q[b * 4] + q[a * 4 + 1] * q[b * 4 + 1] + q[a * 4 + 2] * q[b * 4 + 2] + q[a * 4 + 3] * q[b * 4 + 3]);
  return 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI;
}

/**
 * @param {{count:number,t:Float64Array,pos:Float32Array,quat:Float32Array,brk:Uint8Array}} raw
 * @returns {{count:number,pos:Float32Array,speed:Float32Array,brk:Uint8Array,rawIdx:Uint32Array,t:Float64Array,
 *            waypoints:Array<{vertex:number,rawIdx:number,segmentStart:boolean}>}}
 */
export function deriveTrail(raw, options = {}) {
  const P = {...DERIVE_DEFAULTS, ...options};
  let n = raw.count;
  const empty = {count: 0, pos: new Float32Array(0), speed: new Float32Array(0), brk: new Uint8Array(0), rawIdx: new Uint32Array(0), t: new Float64Array(0), waypoints: []};
  if (!n) return empty;

  // Chronological order (fused points can arrive slightly out of order).
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  let sorted = true;
  for (let i = 1; i < n; i++) if (raw.t[i] < raw.t[i - 1]) { sorted = false; break; }
  if (!sorted) order.sort((a, b) => raw.t[a] - raw.t[b] || a - b);
  // Drop predicted/fused points that have an optical neighbour, so the trail follows the measurements.
  const srcOf = i => (raw.source ? raw.source[i] : 0);
  const keepIdx = [];
  {
    const nextOpt = new Float64Array(n);
    let nextT = Infinity;
    for (let k = n - 1; k >= 0; k--) {
      if (srcOf(order[k]) === 0) nextT = raw.t[order[k]];
      nextOpt[k] = nextT;
    }
    let prevT = -Infinity;
    for (let k = 0; k < n; k++) {
      const i = order[k];
      if (srcOf(i) === 0) { prevT = raw.t[i]; keepIdx.push(k); continue; }
      const t = raw.t[i];
      if (t - prevT > P.fusedBridgeMs && nextOpt[k] - t > P.fusedBridgeMs) keepIdx.push(k);
    }
  }
  const m = keepIdx.length;
  if (!m) return empty;
  const T = new Float64Array(m), X = new Float64Array(m * 3), Q = new Float32Array(m * 4), B = new Uint8Array(m);
  const order2 = new Uint32Array(m);
  {
    let carry = 0, kk = 0;
    for (let k = 0; k < n; k++) {
      const i = order[k];
      if (kk < m && keepIdx[kk] === k) {
        T[kk] = raw.t[i];
        X[kk * 3] = raw.pos[i * 3]; X[kk * 3 + 1] = raw.pos[i * 3 + 1]; X[kk * 3 + 2] = raw.pos[i * 3 + 2];
        for (let c = 0; c < 4; c++) Q[kk * 4 + c] = raw.quat[i * 4 + c];
        B[kk] = (raw.brk[i] || carry) ? 1 : 0;
        carry = 0;
        order2[kk] = i;
        kk++;
      } else if (raw.brk[i]) carry = 1;
    }
  }
  n = m;
  order.set(order2.subarray(0, m));

  // Segments: explicit break flag, or optical absence combined with a real shift.
  const segStarts = [0];
  for (let i = 1; i < n; i++) {
    const dist = Math.hypot(X[i * 3] - X[(i - 1) * 3], X[i * 3 + 1] - X[(i - 1) * 3 + 1], X[i * 3 + 2] - X[(i - 1) * 3 + 2]);
    if (B[i] && dist >= P.gapDistM) segStarts.push(i);
    else if (T[i] - T[i - 1] >= P.gapMs && dist >= P.gapDistM) segStarts.push(i);
  }
  segStarts.push(n);

  const S = new Float64Array(n * 3);
  for (let s = 0; s + 1 < segStarts.length; s++) smoothSegment(X, T, segStarts[s], segStarts[s + 1], P, S);
  if (P.mode !== 'off' && P.maxDeviationM > 0) {
    for (let i = 0; i < n; i++) {
      const dx = S[i * 3] - X[i * 3], dy = S[i * 3 + 1] - X[i * 3 + 1], dz = S[i * 3 + 2] - X[i * 3 + 2];
      const dev = Math.hypot(dx, dy, dz);
      if (dev > P.maxDeviationM) {
        const k = P.maxDeviationM / dev;
        S[i * 3] = X[i * 3] + dx * k; S[i * 3 + 1] = X[i * 3 + 1] + dy * k; S[i * 3 + 2] = X[i * 3 + 2] + dz * k;
      }
    }
  }

  const vPos = [], vSpeed = [], vBrk = [], vRaw = [], vT = [];
  const waypoints = [];
  for (let s = 0; s + 1 < segStarts.length; s++) {
    const a = segStarts[s], b = segStarts[s + 1];
    let speed = 0, lastV = -1, lastWpV = -1, lastWpRaw = a, wpArc = 0;
    const push = (i, isBreak) => {
      vPos.push(S[i * 3], S[i * 3 + 1], S[i * 3 + 2]);
      vSpeed.push(isBreak ? 0 : speed);
      vBrk.push(isBreak ? 1 : 0);
      vRaw.push(i);
      vT.push(T[i]);
      return vPos.length / 3 - 1;
    };
    const pushWaypoint = (v, i, start) => {
      waypoints.push({vertex: v, rawIdx: i, segmentStart: start});
      lastWpV = v; lastWpRaw = i; wpArc = 0;
    };
    lastV = push(a, s > 0);
    pushWaypoint(lastV, a, true);
    let lastAccepted = a;
    for (let i = a + 1; i < b; i++) {
      const dt = (T[i] - T[i - 1]) / 1000;
      const step = Math.hypot(S[i * 3] - S[(i - 1) * 3], S[i * 3 + 1] - S[(i - 1) * 3 + 1], S[i * 3 + 2] - S[(i - 1) * 3 + 2]);
      if (dt >= 0.008) {
        const raw = Math.min(2.5, step / dt);
        speed = speed > 0 ? speed * 0.38 + raw * 0.62 : raw;
      }
      lastAccepted = i;
      const dv = Math.hypot(S[i * 3] - vPos[lastV * 3], S[i * 3 + 1] - vPos[lastV * 3 + 1], S[i * 3 + 2] - vPos[lastV * 3 + 2]);
      if (dv < P.spacingM) continue;
      wpArc += dv;
      lastV = push(i, false);
      const ang = quatAngleDeg(Q, lastWpRaw, i);
      if (wpArc >= P.pickM || (wpArc >= P.pickM * P.pickAngleDistFactor && ang >= P.pickAngleDeg)) {
        pushWaypoint(lastV, i, false);
      }
    }
    // Close the segment on its last measurement.
    if (lastAccepted > a && vRaw[vRaw.length - 1] !== lastAccepted) {
      const dv = Math.hypot(S[lastAccepted * 3] - vPos[lastV * 3], S[lastAccepted * 3 + 1] - vPos[lastV * 3 + 1], S[lastAccepted * 3 + 2] - vPos[lastV * 3 + 2]);
      if (dv > P.spacingM * 0.25) lastV = push(lastAccepted, false);
    }
  }

  let count = vPos.length / 3;
  let drop = 0;
  if (count > P.maxVertices) drop = count - P.maxVertices;
  const outCount = count - drop;
  const res = {
    count: outCount,
    pos: Float32Array.from(vPos.slice(drop * 3)),
    speed: Float32Array.from(vSpeed.slice(drop)),
    brk: Uint8Array.from(vBrk.slice(drop)),
    rawIdx: Uint32Array.from(vRaw.slice(drop).map(i => order[i])),
    t: Float64Array.from(vT.slice(drop)),
    waypoints: waypoints.filter(w => w.vertex >= drop).map(w => ({vertex: w.vertex - drop, rawIdx: order[w.rawIdx], segmentStart: w.segmentStart})),
  };
  if (res.count > 0) res.brk[0] = 0;
  return res;
}
