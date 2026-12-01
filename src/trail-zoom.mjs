// Spatial Subsegment Zoom (3D Loupe) math, transform mapping, and bimanual pinch/grab state machine
// for MEASURE mode. Keeps all real metric data immutable in L-frame while rendering a cut subsegment
// freely translated, rotated, and uniformly scaled in 3D space.

export const TRAIL_ZOOM_DEFAULTS = Object.freeze({
  minScale: 0.05,
  maxScale: 15.0,
  maxAutoFitSpanM: 0.48,
  minGrabSpanM: 0.060,
  handleGrabRadiusM: 0.072,
  minHandleSeparationM: 0.14,
  dampCutoffHz: 18,
  enableWristRoll: true,
  pinchEnterM: 0.036,
  pinchExitM: 0.056,
  grabDropoutGraceMs: 140,
  pinHoldMs: 320,
  pinHoldMaxMoveM: 0.048,
  hoverLatchMs: 140,
  twoHandConfirmMs: 260,
  regrabConfirmMs: 90,
  twoHandHoldMaxDriftM: 0.045,
  targetDisplayWaypointSpacingM: 0.036,
  maxZoomWaypoints: 120,
  snapBackDistM: 0.048,
  snapBackScaleTol: 0.18,
  snapBackAngleRad: 0.35,
  exitHoldMs: 450,
  exitPokeRadiusM: 0.032,
  returnAnimMs: 260,
});

/**
 * Dynamically scale MEASURE hover enter/exit and menu-keep radii from the active waypoint spacing
 * so adjacent waypoints never overlap (always strictly < 0.5 * pointSpacingM).
 */
export function computeMeasureHoverRadii(pointSpacingM) {
  const spacing = (Number.isFinite(pointSpacingM) && pointSpacingM > 0) ? pointSpacingM : 0.050;
  const enterDistM = Math.min(0.032, Math.max(0.004, spacing * 0.42));
  const exitDistM = Math.min(0.040, Math.max(0.0048, spacing * 0.48));
  return {
    enterDistM,
    exitDistM,
    menuKeepTagDistM: exitDistM,
    menuKeepMenuDistM: 0.085,
    menuActiveZoneDistM: 0.052,
  };
}

const EPS = 1e-8;

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale3(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function len3(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function norm3(a) {
  const l = len3(a);
  return l > EPS ? [a[0] / l, a[1] / l, a[2] / l] : null;
}

export function normalizeQuat(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  if (l <= EPS) return [0, 0, 0, 1];
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function conjQuat(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function mulQuat(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function rotateVecByQuat(q, v) {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function quatFromAxisAngle(axis, angleRad) {
  const u = norm3(axis);
  if (!u || Math.abs(angleRad) <= EPS) return [0, 0, 0, 1];
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  return normalizeQuat([u[0] * s, u[1] * s, u[2] * s, Math.cos(half)]);
}

export function quatFromUnitVectors(u, v) {
  const d = Math.max(-1, Math.min(1, dot3(u, v)));
  if (d > 1 - 1e-6) return [0, 0, 0, 1];
  if (d < -1 + 1e-6) {
    // 180-degree rotation around any axis orthogonal to u
    let ortho = cross3([1, 0, 0], u);
    if (len3(ortho) < 1e-4) ortho = cross3([0, 1, 0], u);
    return quatFromAxisAngle(ortho, Math.PI);
  }
  const c = cross3(u, v);
  return normalizeQuat([c[0], c[1], c[2], 1 + d]);
}

export function quatAngleRad(q) {
  const n = normalizeQuat(q);
  const w = Math.min(1, Math.abs(n[3]));
  return 2 * Math.acos(w);
}

export function slerpQuat(a, b, t) {
  const u = Math.max(0, Math.min(1, t));
  let [bx, by, bz, bw] = b;
  let d = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (d < 0) {
    d = -d;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (d > 0.9995) {
    return normalizeQuat([
      a[0] + (bx - a[0]) * u,
      a[1] + (by - a[1]) * u,
      a[2] + (bz - a[2]) * u,
      a[3] + (bw - a[3]) * u,
    ]);
  }
  const theta0 = Math.acos(Math.max(-1, Math.min(1, d)));
  const theta = theta0 * u;
  const sinTheta = Math.sin(theta);
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.cos(theta) - d * sinTheta / sinTheta0;
  const s1 = sinTheta / sinTheta0;
  return normalizeQuat([
    a[0] * s0 + bx * s1,
    a[1] * s0 + by * s1,
    a[2] * s0 + bz * s1,
    a[3] * s0 + bw * s1,
  ]);
}

export function createIdentityZoomTransform(anchorL) {
  const a = [anchorL[0], anchorL[1], anchorL[2]];
  return {
    anchorL: a,
    targetL: [a[0], a[1], a[2]],
    quat: [0, 0, 0, 1],
    scale: 1,
  };
}

/**
 * Create an initial transform for a subsegment.
 * If the segment is larger than maxSpanM (e.g. a 4 m pinned path), automatically scales it
 * down to a comfortable overview size right at targetMidL (bird's-eye miniature view).
 */
export function createFittedZoomTransform(sub, targetMidL = null, opts = {}) {
  const maxSpanM = opts.maxAutoFitSpanM ?? TRAIL_ZOOM_DEFAULTS.maxAutoFitSpanM;
  const minScale = opts.minScale ?? TRAIL_ZOOM_DEFAULTS.minScale;
  const diam = (sub.boundsRadiusM || 0) * 2;
  if (diam > maxSpanM && targetMidL) {
    const s = Math.max(minScale, Math.min(1, maxSpanM / diam));
    return {
      anchorL: sub.anchorL.slice(),
      targetL: [targetMidL[0], targetMidL[1], targetMidL[2]],
      quat: [0, 0, 0, 1],
      scale: s,
    };
  }
  return createIdentityZoomTransform(sub.anchorL);
}

export function cloneZoomTransform(tf) {
  return {
    anchorL: tf.anchorL.slice(),
    targetL: tf.targetL.slice(),
    quat: tf.quat.slice(),
    scale: tf.scale,
  };
}

/**
 * Snap an active zoom transform to true 1:1 scale (scale = 1.0) and drop it straight down onto
 * the table plane (Z = tableClearanceM, default 10 mm) while preserving the exact X/Y placement
 * and the exact 3D orientation (quat) the user set with their hands — ZERO unexpected rotation!
 * When sub.positions is provided, the lowest rotated vertex rests cleanly at Z = tableClearanceM.
 */
export function flattenZoomTransformToXY1To1(tf, sub = null, tableClearanceM = 0.010) {
  const quat = (tf?.quat || [0, 0, 0, 1]).slice();
  const anchorL = tf.anchorL.slice();
  let minRotZ = 0;
  if (sub && sub.positions && sub.positions.length >= 3) {
    minRotZ = Infinity;
    const count = Math.floor(sub.positions.length / 3);
    for (let i = 0; i < count; i++) {
      const rel = [
        sub.positions[i * 3] - anchorL[0],
        sub.positions[i * 3 + 1] - anchorL[1],
        sub.positions[i * 3 + 2] - anchorL[2],
      ];
      const rz = rotateVecByQuat(quat, rel)[2];
      if (rz < minRotZ) minRotZ = rz;
    }
    if (!Number.isFinite(minRotZ)) minRotZ = 0;
  }
  return {
    anchorL,
    targetL: [tf.targetL[0], tf.targetL[1], tableClearanceM - minRotZ],
    quat,
    scale: 1.0,
  };
}

/**
 * Exponentially damp prevTf -> targetTf to remove hand-tracking micro-jitter during 2-hand manipulation.
 */
export function dampZoomTransform(prevTf, targetTf, dtSec, cutoffHz = TRAIL_ZOOM_DEFAULTS.dampCutoffHz) {
  if (!prevTf) return cloneZoomTransform(targetTf);
  const dt = (Number.isFinite(dtSec) && dtSec > 0) ? Math.min(0.1, dtSec) : 1 / 90;
  const alpha = 1 - Math.exp(-2 * Math.PI * Math.max(1, cutoffHz) * dt);
  return {
    anchorL: targetTf.anchorL.slice(),
    targetL: [
      prevTf.targetL[0] + (targetTf.targetL[0] - prevTf.targetL[0]) * alpha,
      prevTf.targetL[1] + (targetTf.targetL[1] - prevTf.targetL[1]) * alpha,
      prevTf.targetL[2] + (targetTf.targetL[2] - prevTf.targetL[2]) * alpha,
    ],
    quat: slerpQuat(prevTf.quat, targetTf.quat, alpha),
    scale: prevTf.scale + (targetTf.scale - prevTf.scale) * alpha,
  };
}

/**
 * Compute the 3D positions of the two visible grab handles at the zoomed cut endpoints.
 * If the displayed chord is shorter than minSeparationM, pushes both handles symmetrically
 * outward along the chord so both hands can always pinch comfortably without colliding.
 */
export function computeZoomHandlePositions(tf, sub, minSeparationM = TRAIL_ZOOM_DEFAULTS.minHandleSeparationM) {
  const zA = mapLToZoom(tf, sub.startPosL);
  const zB = mapLToZoom(tf, sub.endPosL);
  const chord = sub3(zB, zA);
  const d = len3(chord);
  if (d >= minSeparationM) {
    return { handleAL: zA, handleBL: zB, endAL: zA, endBL: zB };
  }
  const mid = scale3(add3(zA, zB), 0.5);
  const dir = d > EPS ? scale3(chord, 1 / d) : [1, 0, 0];
  const half = minSeparationM * 0.5;
  return {
    handleAL: sub3(mid, scale3(dir, half)),
    handleBL: add3(mid, scale3(dir, half)),
    endAL: zA,
    endBL: zB,
  };
}

/**
 * Forward map: real metric L-frame point -> displayed zoomed position in L-frame.
 */
export function mapLToZoom(tf, pL) {
  const rel = [pL[0] - tf.anchorL[0], pL[1] - tf.anchorL[1], pL[2] - tf.anchorL[2]];
  const rot = rotateVecByQuat(tf.quat, rel);
  return [
    tf.targetL[0] + rot[0] * tf.scale,
    tf.targetL[1] + rot[1] * tf.scale,
    tf.targetL[2] + rot[2] * tf.scale,
  ];
}

/**
 * Inverse map: displayed zoomed position in L-frame -> real metric L-frame point.
 */
export function mapZoomToL(tf, pZ) {
  const invS = tf.scale > EPS ? 1 / tf.scale : 1;
  const rel = [
    (pZ[0] - tf.targetL[0]) * invS,
    (pZ[1] - tf.targetL[1]) * invS,
    (pZ[2] - tf.targetL[2]) * invS,
  ];
  const unrot = rotateVecByQuat(conjQuat(tf.quat), rel);
  return [
    tf.anchorL[0] + unrot[0],
    tf.anchorL[1] + unrot[1],
    tf.anchorL[2] + unrot[2],
  ];
}

/**
 * Map a column-major 4x4 rigid tag pose from real L-frame into zoomed display space.
 * Preserves unit basis lengths (no scale distortion on the tag frame itself), rotating
 * orientation by tf.quat and placing translation at mapLToZoom(tf, pos).
 */
export function mapPoseLToZoom(tf, mat4L) {
  const x = rotateVecByQuat(tf.quat, [mat4L[0], mat4L[1], mat4L[2]]);
  const y = rotateVecByQuat(tf.quat, [mat4L[4], mat4L[5], mat4L[6]]);
  const z = rotateVecByQuat(tf.quat, [mat4L[8], mat4L[9], mat4L[10]]);
  const p = mapLToZoom(tf, [mat4L[12], mat4L[13], mat4L[14]]);
  return [
    x[0], x[1], x[2], 0,
    y[0], y[1], y[2], 0,
    z[0], z[1], z[2], 0,
    p[0], p[1], p[2], 1,
  ];
}

/**
 * Compute similarity transform (translation + full 3D rotation + uniform scale)
 * from a 2-hand grab starting at (startTf, startAL, startBL, startUpL) and moving to
 * (curAL, curBL, curUpL).
 */
export function solveTwoHandZoomTransform({
  startTf,
  startAL,
  startBL,
  curAL,
  curBL,
  startUpL = null,
  curUpL = null,
  minScale = TRAIL_ZOOM_DEFAULTS.minScale,
  maxScale = TRAIL_ZOOM_DEFAULTS.maxScale,
}) {
  const startVec = sub3(startBL, startAL);
  const curVec = sub3(curBL, curAL);
  const startDist = len3(startVec);
  const curDist = len3(curVec);
  if (startDist < EPS || curDist < EPS) return cloneZoomTransform(startTf);

  const dirStart = scale3(startVec, 1 / startDist);
  const dirCur = scale3(curVec, 1 / curDist);

  // 1. Minimal swing rotation aligning start line -> current line.
  const qSwing = quatFromUnitVectors(dirStart, dirCur);

  // 2. Optional roll around dirCur using averaged palm/wrist up-vectors.
  let qRoll = [0, 0, 0, 1];
  if (startUpL && curUpL) {
    const startUpRot = rotateVecByQuat(qSwing, startUpL);
    const sProj = sub3(startUpRot, scale3(dirCur, dot3(startUpRot, dirCur)));
    const cProj = sub3(curUpL, scale3(dirCur, dot3(curUpL, dirCur)));
    const sUnit = norm3(sProj);
    const cUnit = norm3(cProj);
    if (sUnit && cUnit) {
      const cosA = Math.max(-1, Math.min(1, dot3(sUnit, cUnit)));
      const sinA = dot3(dirCur, cross3(sUnit, cUnit));
      const rollAngle = Math.atan2(sinA, cosA);
      qRoll = quatFromAxisAngle(dirCur, rollAngle);
    }
  }

  const deltaQ = normalizeQuat(mulQuat(qRoll, qSwing));
  const nextQuat = normalizeQuat(mulQuat(deltaQ, startTf.quat));
  const rawScale = startTf.scale * (curDist / startDist);
  const nextScale = Math.max(minScale, Math.min(maxScale, rawScale));

  // Keep the midpoint of the two grabbed points locked to the midpoint of the two hands.
  const startMid = scale3(add3(startAL, startBL), 0.5);
  const curMid = scale3(add3(curAL, curBL), 0.5);
  const midDataL = mapZoomToL(startTf, startMid);

  const rel = sub3(midDataL, startTf.anchorL);
  const rotRel = rotateVecByQuat(nextQuat, rel);
  const nextTargetL = [
    curMid[0] - rotRel[0] * nextScale,
    curMid[1] - rotRel[1] * nextScale,
    curMid[2] - rotRel[2] * nextScale,
  ];

  return {
    anchorL: startTf.anchorL.slice(),
    targetL: nextTargetL,
    quat: nextQuat,
    scale: nextScale,
  };
}

/**
 * Compute 6DOF rigid move+rotate (preserving uniform scale) from a 1-hand grab.
 */
export function solveOneHandZoomTransform({
  startTf,
  startPosL,
  curPosL,
  startQuatL = null,
  curQuatL = null,
}) {
  let deltaQ = [0, 0, 0, 1];
  if (startQuatL && curQuatL) {
    deltaQ = normalizeQuat(mulQuat(curQuatL, conjQuat(startQuatL)));
  }
  const nextQuat = normalizeQuat(mulQuat(deltaQ, startTf.quat));
  const grabDataL = mapZoomToL(startTf, startPosL);
  const rel = sub3(grabDataL, startTf.anchorL);
  const rotRel = rotateVecByQuat(nextQuat, rel);
  const nextTargetL = [
    curPosL[0] - rotRel[0] * startTf.scale,
    curPosL[1] - rotRel[1] * startTf.scale,
    curPosL[2] - rotRel[2] * startTf.scale,
  ];
  return {
    anchorL: startTf.anchorL.slice(),
    targetL: nextTargetL,
    quat: nextQuat,
    scale: startTf.scale,
  };
}

/**
 * Smoothly interpolate between two zoom transforms (used for return-to-1:1 animation).
 */
export function lerpZoomTransform(a, b, t) {
  const u = Math.max(0, Math.min(1, t));
  return {
    anchorL: a.anchorL.slice(),
    targetL: [
      a.targetL[0] + (b.targetL[0] - a.targetL[0]) * u,
      a.targetL[1] + (b.targetL[1] - a.targetL[1]) * u,
      a.targetL[2] + (b.targetL[2] - a.targetL[2]) * u,
    ],
    quat: slerpQuat(a.quat, b.quat, u),
    scale: a.scale + (b.scale - a.scale) * u,
  };
}

/**
 * True when the user has placed the zoomed segment back close enough to its real 1:1 pose
 * for a gentle optional snap-back.
 */
export function isTransformNearIdentity(tf, opts = {}) {
  const maxDist = opts.snapBackDistM ?? TRAIL_ZOOM_DEFAULTS.snapBackDistM;
  const maxScaleTol = opts.snapBackScaleTol ?? TRAIL_ZOOM_DEFAULTS.snapBackScaleTol;
  const maxAngle = opts.snapBackAngleRad ?? TRAIL_ZOOM_DEFAULTS.snapBackAngleRad;
  if (Math.abs(tf.scale - 1) > maxScaleTol) return false;
  if (dist3(tf.targetL, tf.anchorL) > maxDist) return false;
  if (quatAngleRad(tf.quat) > maxAngle) return false;
  return true;
}

/**
 * Extract a hard-cut subsegment [startIdx .. endIdx] from a recorded trail entry
 * between two waypoints on the same continuous strand (tagId + segmentIndex).
 */
export function extractTrailSubsegment(entry, wpA, wpB) {
  if (!entry || !wpA || !wpB) return null;
  if (!wpA.isTrailPoint || !wpB.isTrailPoint) return null;
  if (wpA.tagId !== wpB.tagId || wpA.segmentIndex !== wpB.segmentIndex) return null;
  const n = entry.lineCount | 0;
  if (n < 2 || !entry.linePositions || !entry.lineSegmentIds || !entry.lineSeqs) return null;

  const targetSeg = wpA.segmentIndex;
  const findIdx = (wp) => {
    const seq = wp.lineSeq;
    if (Number.isFinite(seq)) {
      let bestIdx = -1;
      let bestDiff = Infinity;
      for (let i = 0; i < n; i++) {
        if (entry.lineSegmentIds[i] !== targetSeg) continue;
        const d = Math.abs(entry.lineSeqs[i] - seq);
        if (d < bestDiff) {
          bestDiff = d;
          bestIdx = i;
          if (d === 0) break;
        }
      }
      if (bestIdx >= 0) return bestIdx;
    }
    // Spatial fallback on the same segment
    let bestIdx = -1;
    let bestD2 = Infinity;
    const [wx, wy, wz] = wp.centerL;
    for (let i = 0; i < n; i++) {
      if (entry.lineSegmentIds[i] !== targetSeg) continue;
      const dx = entry.linePositions[i * 3] - wx;
      const dy = entry.linePositions[i * 3 + 1] - wy;
      const dz = entry.linePositions[i * 3 + 2] - wz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  let idxA = findIdx(wpA);
  let idxB = findIdx(wpB);
  if (idxA < 0 || idxB < 0 || idxA === idxB) return null;
  const startIdx = Math.min(idxA, idxB);
  const endIdx = Math.max(idxA, idxB);
  if (endIdx - startIdx < 1) return null;

  const count = endIdx - startIdx + 1;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const outside = new Uint8Array(count);
  const breaks = new Uint8Array(count);
  const seqs = new Uint32Array(count);
  const speeds = new Float32Array(count);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < count; i++) {
    const src = startIdx + i;
    const x = entry.linePositions[src * 3];
    const y = entry.linePositions[src * 3 + 1];
    const z = entry.linePositions[src * 3 + 2];
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    if (entry.lineColors) {
      colors[i * 3] = entry.lineColors[src * 3];
      colors[i * 3 + 1] = entry.lineColors[src * 3 + 1];
      colors[i * 3 + 2] = entry.lineColors[src * 3 + 2];
    }
    if (entry.lineOutside) outside[i] = entry.lineOutside[src];
    if (entry.lineBreaks) breaks[i] = i === 0 ? 0 : entry.lineBreaks[src];
    seqs[i] = entry.lineSeqs[src];
    if (entry.lineSpeeds) speeds[i] = entry.lineSpeeds[src];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const startPosL = [positions[0], positions[1], positions[2]];
  const endPosL = [positions[(count - 1) * 3], positions[(count - 1) * 3 + 1], positions[(count - 1) * 3 + 2]];
  const anchorL = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
  const startSeq = entry.lineSeqs[startIdx];
  const endSeq = entry.lineSeqs[endIdx];
  const minSeq = Math.min(startSeq, endSeq);
  const maxSeq = Math.max(startSeq, endSeq);

  const waypoints = [];
  if (Array.isArray(entry.waypoints)) {
    for (const wp of entry.waypoints) {
      if (!wp || !wp.isTrailPoint || wp.isSegmentStart) continue;
      if (wp.segmentIndex !== targetSeg) continue;
      if (Number.isFinite(wp.lineSeq) && wp.lineSeq >= minSeq && wp.lineSeq <= maxSeq) {
        waypoints.push(wp);
      }
    }
  }
  // Ensure both boundary waypoints are always present.
  if (!waypoints.includes(wpA)) waypoints.push(wpA);
  if (!waypoints.includes(wpB)) waypoints.push(wpB);
  waypoints.sort((a, b) => (a.lineSeq ?? 0) - (b.lineSeq ?? 0));

  const tA = wpA.atMs ?? null;
  const tB = wpB.atMs ?? null;
  const minAtMs = (tA != null && tB != null) ? Math.min(tA, tB) : null;
  const maxAtMs = (tA != null && tB != null) ? Math.max(tA, tB) : null;

  // Extract matching raw optical + hand-coupled samples (RAW PTS) belonging to this exact subsegment time window.
  // NOTE: createRawRecorder().toArrays() returns { count, t, pos, quat, source, brk } (count, NOT length!).
  let rawPositions = null;
  let rawSources = null;
  if (entry.rawRec && entry.rawRec.length > 0) {
    const raw = entry.rawRec.toArrays();
    const rawCount = Number.isFinite(raw.count) ? raw.count : (raw.t?.length ?? 0);
    const padMs = 45;
    const useTime = minAtMs != null && maxAtMs != null;
    const lo = useTime ? (minAtMs - padMs) : -Infinity;
    const hi = useTime ? (maxAtMs + padMs) : Infinity;
    const tmpPos = [];
    const tmpSrc = [];
    for (let i = 0; i < rawCount; i++) {
      const t = raw.t[i];
      if (useTime && (t < lo || t > hi)) continue;
      tmpPos.push(raw.pos[i * 3], raw.pos[i * 3 + 1], raw.pos[i * 3 + 2]);
      tmpSrc.push(raw.source ? raw.source[i] : 0);
    }
    if (tmpPos.length >= 3) {
      rawPositions = new Float32Array(tmpPos);
      rawSources = new Uint8Array(tmpSrc);
    }
  }

  const boundaryA = (wpA.lineSeq ?? 0) <= (wpB.lineSeq ?? 0) ? wpA : wpB;
  const boundaryB = boundaryA === wpA ? wpB : wpA;

  return {
    tagId: entry.tagId,
    edgeMm: entry.edgeMm || wpA.edgeMm || 20,
    firstAtMs: entry.firstAtMs ?? minAtMs ?? 0,
    segmentIndex: targetSeg,
    strandKey: `${entry.tagId}:${targetSeg}`,
    startIdx,
    endIdx,
    minSeq,
    maxSeq,
    count,
    positions,
    colors,
    outside,
    breaks,
    seqs,
    speeds,
    startPosL,
    endPosL,
    anchorL,
    boundsRadiusM: Math.max(0.015, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5),
    waypoints,
    boundaryWpA: boundaryA,
    boundaryWpB: boundaryB,
    rawPositions,
    rawSources,
    minAtMs,
    maxAtMs,
  };
}

/**
 * Dynamically resample interior pickable waypoints along a zoomed subsegment so that:
 * - Magnifying (> 1x) adds finer waypoints down to individual trail vertices (~5 mm)
 * - Compacting (< 1x, e.g. 4 m bird's-eye view) coarsens waypoints so they never crowd
 * - Both hard-cut boundary endpoints are excluded from re-pinning (they stay fixed anchors)
 * - Any already-pinned interior waypoints are always preserved
 */
export function resampleZoomWaypoints(sub, scale, opts = {}) {
  if (!sub || sub.count < 2 || !sub.positions || !sub.seqs) return [];
  const s = Math.max(TRAIL_ZOOM_DEFAULTS.minScale, Number.isFinite(scale) ? scale : 1);
  const targetDisplayM = opts.targetDisplayWaypointSpacingM ?? TRAIL_ZOOM_DEFAULTS.targetDisplayWaypointSpacingM;
  const maxCount = opts.maxZoomWaypoints ?? TRAIL_ZOOM_DEFAULTS.maxZoomWaypoints;
  const pinnedWps = Array.isArray(opts.pinnedWps) ? opts.pinnedWps : [];

  // Compute total real arc length of the subsegment to respect maxCount cleanly.
  const n = sub.count;
  const cumLen = new Float32Array(n);
  let totalLen = 0;
  for (let i = 1; i < n; i++) {
    if (sub.breaks && sub.breaks[i]) {
      cumLen[i] = totalLen;
      continue;
    }
    const dx = sub.positions[i * 3] - sub.positions[(i - 1) * 3];
    const dy = sub.positions[i * 3 + 1] - sub.positions[(i - 1) * 3 + 1];
    const dz = sub.positions[i * 3 + 2] - sub.positions[(i - 1) * 3 + 2];
    totalLen += Math.hypot(dx, dy, dz);
    cumLen[i] = totalLen;
  }
  if (totalLen < 1e-4) return [];

  const desiredRealSpacing = targetDisplayM / s;
  const minSpacingForCap = totalLen / Math.max(2, maxCount);
  const spacingM = Math.max(desiredRealSpacing, minSpacingForCap);
  // Keep a small margin away from both cut boundary endpoints so endpoints are never re-pinned.
  const endMarginM = Math.min(totalLen * 0.22, Math.max(0.004, spacingM * 0.45));

  // Build lookup of original waypoints by lineSeq to reuse existing objects & borrow tag orientation.
  const origWps = Array.isArray(sub.waypoints) ? sub.waypoints : [];
  const findNearestOrigWp = (seq) => {
    let best = null;
    let bestDiff = Infinity;
    for (const w of origWps) {
      if (!w || !Number.isFinite(w.lineSeq)) continue;
      const d = Math.abs(w.lineSeq - seq);
      if (d < bestDiff) {
        bestDiff = d;
        best = w;
      }
    }
    return { wp: best, diff: bestDiff };
  };

  const result = [];
  const usedSeqs = new Set();

  // Always preserve already-pinned interior waypoints (excluding the two cut boundary endpoints).
  for (const pw of pinnedWps) {
    if (!pw || !pw.isTrailPoint || pw.tagId !== sub.tagId || pw.segmentIndex !== sub.segmentIndex) continue;
    if (pw === sub.boundaryWpA || pw === sub.boundaryWpB) continue;
    if (Number.isFinite(pw.lineSeq) && (pw.lineSeq <= sub.minSeq || pw.lineSeq >= sub.maxSeq)) continue;
    result.push(pw);
    if (Number.isFinite(pw.lineSeq)) usedSeqs.add(pw.lineSeq);
  }

  let lastPickedLen = 0;
  const seqSpan = Math.max(1, sub.maxSeq - sub.minSeq);
  const timeSpan = (sub.minAtMs != null && sub.maxAtMs != null) ? (sub.maxAtMs - sub.minAtMs) : null;

  for (let i = 1; i < n - 1; i++) {
    const l = cumLen[i];
    if (l < endMarginM || (totalLen - l) < endMarginM) continue;
    if (lastPickedLen > 0 && (l - lastPickedLen) < spacingM) continue;

    const seq = sub.seqs[i];
    if (usedSeqs.has(seq)) {
      lastPickedLen = l;
      continue;
    }

    const nearest = findNearestOrigWp(seq);
    // Reuse original waypoint directly if it sits right at this vertex (and isn't a boundary).
    if (
      nearest.wp &&
      nearest.diff === 0 &&
      nearest.wp !== sub.boundaryWpA &&
      nearest.wp !== sub.boundaryWpB
    ) {
      result.push(nearest.wp);
      usedSeqs.add(seq);
      lastPickedLen = l;
      continue;
    }

    const cx = sub.positions[i * 3];
    const cy = sub.positions[i * 3 + 1];
    const cz = sub.positions[i * 3 + 2];
    const baseMat = nearest.wp?.matrix ? nearest.wp.matrix.slice() : [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ];
    baseMat[12] = cx;
    baseMat[13] = cy;
    baseMat[14] = cz;
    const nz = Math.max(-1, Math.min(1, baseMat[10]));
    const tiltDeg = Math.acos(Math.abs(nz)) * 180 / Math.PI;
    const frac = (seq - sub.minSeq) / seqSpan;
    const atMs = timeSpan != null ? Math.round(sub.minAtMs + frac * timeSpan) : (nearest.wp?.atMs ?? sub.firstAtMs);
    const speedMps = (sub.speeds && Number.isFinite(sub.speeds[i])) ? sub.speeds[i] : (nearest.wp?.speedMps ?? null);

    result.push({
      tagId: sub.tagId,
      edgeMm: sub.edgeMm,
      index: 1000000 + seq,
      isTimeCopy: false,
      timeCopyIndex: 0,
      isTrailPoint: true,
      isSegmentStart: false,
      isZoomSample: true,
      segmentIndex: sub.segmentIndex,
      lineSeq: seq,
      speedMps,
      matrix: baseMat,
      centerL: [cx, cy, cz],
      xMm: cx * 1000,
      yMm: cy * 1000,
      zMm: cz * 1000,
      tiltDeg,
      atMs,
      elapsedS: Math.max(0, (atMs - sub.firstAtMs) / 1000),
      clock: nearest.wp?.clock || '',
    });
    usedSeqs.add(seq);
    lastPickedLen = l;
  }

  result.sort((a, b) => (a.lineSeq ?? 0) - (b.lineSeq ?? 0));
  return result;
}

/**
 * State machine for bimanual spatial subsegment zoom ONLY (zero 1-hand pinning conflict):
 * - Two-hand pinch on the same trail strand extracts & manipulates the subsegment (6DOF + scale 0.05x..15x)
 * - Supports both direct nearby 2-hand grab and far-apart 2-pin span grab (e.g. 4 m bird's-eye overview)
 * - Single-hand pinches are ignored completely (pinning is handled via the explicit [PIN] poke orb on the hover card)
 */
export function createMeasurePinchZoomController(opts = {}) {
  const cfg = { ...TRAIL_ZOOM_DEFAULTS, ...opts };
  const hands = {
    left: { pinching: false, downAtMs: 0, lastPinchOkMs: -Infinity, startPosL: null, wp: null, nearZoom: false, downOnTarget: false, consumed: false, movedM: 0, lastHoveredWp: null, lastHoveredAtMs: -Infinity },
    right: { pinching: false, downAtMs: 0, lastPinchOkMs: -Infinity, startPosL: null, wp: null, nearZoom: false, downOnTarget: false, consumed: false, movedM: 0, lastHoveredWp: null, lastHoveredAtMs: -Infinity },
  };
  let grabMode = 'none'; // 'none' | 'two-hand'
  let grabSnapshot = null;
  let pendingGrab = null; // { startedAtMs, confirmMs, isStart, startAL, startBL }
  let lastNowMs = 0;

  function resetHand(h, clearHover = false) {
    h.pinching = false;
    h.downAtMs = 0;
    h.lastPinchOkMs = -Infinity;
    h.startPosL = null;
    h.wp = null;
    h.nearZoom = false;
    h.downOnTarget = false;
    h.consumed = false;
    h.movedM = 0;
    if (clearHover) {
      h.lastHoveredWp = null;
      h.lastHoveredAtMs = -Infinity;
    }
  }

  function reset() {
    resetHand(hands.left, true);
    resetHand(hands.right, true);
    grabMode = 'none';
    grabSnapshot = null;
    pendingGrab = null;
  }

  function avgUp(uL, uR) {
    if (uL && uR) return norm3(add3(uL, uR)) || norm3(uL) || norm3(uR);
    return (uL && norm3(uL)) || (uR && norm3(uR)) || null;
  }

  function strandKeyOf(wp) {
    return (wp && wp.isTrailPoint && wp.segmentIndex >= 1) ? `${wp.tagId}:${wp.segmentIndex}` : null;
  }

  /**
   * Advance one frame.
   * pinnedStrandSpan: optional { wpA, wpB, strandKey } when 2+ pins already exist on one trail strand.
   * singleStrandPins: optional Map<strandKey, wp> when 1 pin sits on a strand (enables 1-pin + 2-hand pinch
   *   at the far end of a multi-meter trail to lift [pinnedWp .. pinchedWp] into a fitted bird's-eye view).
   * Returns an array of discrete events:
   * - { type: 'zoom-start', wpA, wpB, fromPinnedSpan, startAL, startBL, startUpL }
   * - { type: 'zoom-update', transform }
   * - { type: 'zoom-grab-end', nearIdentity }
   */
  function update({ nowMs, zoomActive, currentTransform, handInputs }) {
    const events = [];
    lastNowMs = nowMs;

    // Outside zoom mode: pinching is completely inert (zoom starts exclusively via the explicit [🔍 ZOOM] button).
    if (!zoomActive || !currentTransform) {
      if (grabMode !== 'none' || pendingGrab || hands.left.pinching || hands.right.pinching) {
        reset();
      }
      return events;
    }

    for (const side of ['left', 'right']) {
      const inp = handInputs?.[side] || null;
      const h = hands[side];
      const eligible = Boolean(inp && inp.eligible && inp.pinchPosL);
      const thresh = h.pinching ? cfg.pinchExitM : cfg.pinchEnterM;
      const isPinchingNow = eligible && Number.isFinite(inp.pinchDistM) && inp.pinchDistM < thresh;
      const onHandle = Boolean(inp?.nearHandle ?? inp?.nearZoomSegment);

      if (!h.pinching && isPinchingNow) {
        h.pinching = true;
        h.downAtMs = nowMs;
        h.lastPinchOkMs = nowMs;
        h.startPosL = inp.pinchPosL.slice();
        h.nearZoom = onHandle;
        // Require a fresh pinch ON one of the visible 3D grab handles.
        // A resting closed hand approaching a handle stays locked out until opened and freshly pinched.
        h.downOnTarget = onHandle;
        h.consumed = false;
        h.movedM = 0;
      } else if (h.pinching && isPinchingNow) {
        h.lastPinchOkMs = nowMs;
        const d = dist3(inp.pinchPosL, h.startPosL);
        if (d > h.movedM) h.movedM = d;
        // Tiny 80 ms grace only if the user closed right as the fingertip reached the handle.
        if (!h.downOnTarget && (nowMs - h.downAtMs) <= 80 && onHandle) {
          h.nearZoom = true;
          h.downOnTarget = true;
        } else if (h.downOnTarget) {
          h.nearZoom = onHandle;
        }
      } else if (h.pinching && !isPinchingNow) {
        // During an active 2-hand grab, tilting hands forward can briefly occlude thumb/index
        // from Quest cameras for a few frames. Bridge short dropouts (<= 140 ms) unless the user
        // clearly opened their fingers (pinchDistM >= pinchExitM * 1.15).
        const clearlyOpened = eligible && Number.isFinite(inp.pinchDistM) && inp.pinchDistM >= cfg.pinchExitM * 1.15;
        const withinGrace = grabMode === 'two-hand' && !clearlyOpened && (nowMs - h.lastPinchOkMs) <= cfg.grabDropoutGraceMs;
        if (!withinGrace) {
          resetHand(h, false);
        }
      }
    }

    const L = hands.left;
    const R = hands.right;
    const inL = handInputs?.left || null;
    const inR = handInputs?.right || null;
    const bothPinching = L.pinching && R.pinching && Boolean(inL?.pinchPosL) && Boolean(inR?.pinchPosL);

    // --- Strict two-hand grab on the two visible 3D handles ---
    if (bothPinching) {
      if (grabMode !== 'two-hand') {
        const spanM = dist3(inL.pinchPosL, inR.pinchPosL);
        const onHandleL = Boolean(inL?.nearHandle ?? inL?.nearZoomSegment);
        const onHandleR = Boolean(inR?.nearHandle ?? inR?.nearZoomSegment);
        const ready = Boolean(L.downOnTarget && R.downOnTarget && onHandleL && onHandleR && spanM >= cfg.minGrabSpanM);

        if (!ready) {
          pendingGrab = null;
        } else {
          const confirmMs = cfg.regrabConfirmMs;
          if (!pendingGrab) {
            pendingGrab = {
              startedAtMs: nowMs,
              confirmMs,
              isStart: false,
              startAL: inL.pinchPosL.slice(),
              startBL: inR.pinchPosL.slice(),
            };
          } else {
            const driftL = dist3(inL.pinchPosL, pendingGrab.startAL);
            const driftR = dist3(inR.pinchPosL, pendingGrab.startBL);
            if (driftL > cfg.twoHandHoldMaxDriftM || driftR > cfg.twoHandHoldMaxDriftM) {
              pendingGrab.startedAtMs = nowMs;
              pendingGrab.startAL = inL.pinchPosL.slice();
              pendingGrab.startBL = inR.pinchPosL.slice();
            }
          }

          if ((nowMs - pendingGrab.startedAtMs) >= pendingGrab.confirmMs) {
            pendingGrab = null;
            L.consumed = true;
            R.consumed = true;
            grabMode = 'two-hand';
            grabSnapshot = {
              startTf: cloneZoomTransform(currentTransform),
              startAL: inL.pinchPosL.slice(),
              startBL: inR.pinchPosL.slice(),
              startUpL: cfg.enableWristRoll ? avgUp(inL.handUpL, inR.handUpL) : null,
            };
          }
        }
      } else if (grabSnapshot) {
        const nextTf = solveTwoHandZoomTransform({
          startTf: grabSnapshot.startTf,
          startAL: grabSnapshot.startAL,
          startBL: grabSnapshot.startBL,
          curAL: inL.pinchPosL,
          curBL: inR.pinchPosL,
          startUpL: cfg.enableWristRoll ? grabSnapshot.startUpL : null,
          curUpL: cfg.enableWristRoll ? avgUp(inL.handUpL, inR.handUpL) : null,
          minScale: cfg.minScale,
          maxScale: cfg.maxScale,
        });
        events.push({ type: 'zoom-update', transform: nextTf });
      }
      return events;
    }

    pendingGrab = null;

    // If we were in two-hand grab and one or both hands released:
    if (grabMode === 'two-hand') {
      grabMode = 'none';
      grabSnapshot = null;
      if (L.pinching) L.consumed = true;
      if (R.pinching) R.consumed = true;
      // Never auto-exit zoom on release — user exits explicitly via the [× EXIT] button.
      events.push({ type: 'zoom-grab-end', nearIdentity: false });
      return events;
    }

    return events;
  }

  return {
    update,
    reset,
    getState: () => {
      const twoHandConfirming = Boolean(pendingGrab);
      const twoHandConfirmProgress = grabMode === 'two-hand'
        ? 1
        : (pendingGrab
            ? (pendingGrab.confirmMs > 0 ? Math.min(1, Math.max(0, (lastNowMs - pendingGrab.startedAtMs) / pendingGrab.confirmMs)) : 1)
            : 0);
      return {
        grabMode,
        leftPinching: hands.left.pinching,
        rightPinching: hands.right.pinching,
        leftGripReady: hands.left.pinching && Boolean(hands.left.downOnTarget || grabMode === 'two-hand'),
        rightGripReady: hands.right.pinching && Boolean(hands.right.downOnTarget || grabMode === 'two-hand'),
        twoHandConfirming,
        twoHandConfirmProgress,
      };
    },
  };
}
