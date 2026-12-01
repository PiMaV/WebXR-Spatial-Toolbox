import test from 'node:test';
import assert from 'node:assert/strict';
import { createRawRecorder, REC_SOURCE } from '../src/path-recorder.mjs';
import {
  TRAIL_ZOOM_DEFAULTS,
  computeMeasureHoverRadii,
  createIdentityZoomTransform,
  createFittedZoomTransform,
  flattenZoomTransformToXY1To1,
  dampZoomTransform,
  computeZoomHandlePositions,
  mapLToZoom,
  mapZoomToL,
  mapPoseLToZoom,
  quatFromAxisAngle,
  solveTwoHandZoomTransform,
  solveOneHandZoomTransform,
  lerpZoomTransform,
  isTransformNearIdentity,
  extractTrailSubsegment,
  resampleZoomWaypoints,
  createMeasurePinchZoomController,
} from '../src/trail-zoom.mjs';

function approx(a, b, tol = 1e-5) {
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
}

function approxVec3(a, b, tol = 1e-5) {
  approx(a[0], b[0], tol);
  approx(a[1], b[1], tol);
  approx(a[2], b[2], tol);
}

test('mapLToZoom and mapZoomToL are exact inverses under arbitrary translation, 3D rotation, and scale', () => {
  const tf = {
    anchorL: [0.12, -0.05, 0.08],
    targetL: [0.35, 0.22, 0.41],
    quat: quatFromAxisAngle([1, 2, -1], 1.15),
    scale: 4.5,
  };
  const p = [0.27, 0.09, -0.03];
  const z = mapLToZoom(tf, p);
  const back = mapZoomToL(tf, z);
  approxVec3(back, p, 1e-6);

  // Uniform scale preserves real distance ratios: |z2 - z1| == scale * |p2 - p1|.
  const p2 = [0.18, -0.11, 0.14];
  const z2 = mapLToZoom(tf, p2);
  const dReal = Math.hypot(p2[0] - p[0], p2[1] - p[1], p2[2] - p[2]);
  const dZoom = Math.hypot(z2[0] - z[0], z2[1] - z[1], z2[2] - z[2]);
  approx(dZoom, dReal * tf.scale, 1e-6);
});

test('mapPoseLToZoom preserves rigid orthonormal tag axes and maps translation accurately', () => {
  const tf = {
    anchorL: [0, 0, 0],
    targetL: [0.1, 0.2, 0.3],
    quat: quatFromAxisAngle([0, 0, 1], Math.PI / 2),
    scale: 3.0,
  };
  const idMat = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0.05, 0, 0, 1,
  ];
  const m = mapPoseLToZoom(tf, idMat);
  // X-axis rotated +90 deg around Z becomes +Y; Y-axis becomes -X; Z stays +Z.
  approxVec3([m[0], m[1], m[2]], [0, 1, 0], 1e-6);
  approxVec3([m[4], m[5], m[6]], [-1, 0, 0], 1e-6);
  approxVec3([m[8], m[9], m[10]], [0, 0, 1], 1e-6);
  // Position (0.05,0,0) rotated +90 deg around Z and scaled 3x -> (0, 0.15, 0) + target (0.1, 0.2, 0.3)
  approxVec3([m[12], m[13], m[14]], [0.1, 0.35, 0.3], 1e-6);
});

test('solveTwoHandZoomTransform scales, translates, swings, and rolls accurately while locking midpoint', () => {
  const startTf = createIdentityZoomTransform([0, 0, 0]);
  const startAL = [-0.05, 0, 0];
  const startBL = [0.05, 0, 0];
  // Pull hands apart 4x, lift +0.30 m in Z, rotate 90 deg around Z (along Y), and roll 90 deg around Y.
  const curAL = [0, -0.20, 0.30];
  const curBL = [0, 0.20, 0.30];
  const tf = solveTwoHandZoomTransform({
    startTf,
    startAL,
    startBL,
    curAL,
    curBL,
    startUpL: [0, 0, 1],
    curUpL: [1, 0, 0],
  });
  approx(tf.scale, 4.0, 1e-5);
  approxVec3(mapLToZoom(tf, startAL), curAL, 1e-5);
  approxVec3(mapLToZoom(tf, startBL), curBL, 1e-5);
  // Original +Z point (0,0,0.02) should have rolled toward +X and scaled 4x -> (0.08, 0, 0.30)
  approxVec3(mapLToZoom(tf, [0, 0, 0.02]), [0.08, 0, 0.30], 1e-5);
});

test('solveOneHandZoomTransform translates and rotates 6DOF while keeping uniform scale fixed', () => {
  const startTf = {
    anchorL: [0, 0, 0],
    targetL: [0, 0, 0.2],
    quat: [0, 0, 0, 1],
    scale: 3.5,
  };
  const nextTf = solveOneHandZoomTransform({
    startTf,
    startPosL: [0.07, 0, 0.2],
    curPosL: [0.17, 0.10, 0.35],
    startQuatL: [0, 0, 0, 1],
    curQuatL: quatFromAxisAngle([0, 0, 1], Math.PI / 2),
  });
  approx(nextTf.scale, 3.5, 1e-6);
  // The grabbed data point (0.02, 0, 0) must stay glued to curPosL (0.17, 0.10, 0.35).
  approxVec3(mapLToZoom(nextTf, [0.02, 0, 0]), [0.17, 0.10, 0.35], 1e-5);
});

test('lerpZoomTransform and isTransformNearIdentity work cleanly for snap-back and return animation', () => {
  const id = createIdentityZoomTransform([0.1, 0.2, 0.3]);
  const far = {
    anchorL: [0.1, 0.2, 0.3],
    targetL: [0.4, 0.2, 0.6],
    quat: quatFromAxisAngle([0, 1, 0], 1.2),
    scale: 4.0,
  };
  assert.equal(isTransformNearIdentity(far), false);
  assert.equal(isTransformNearIdentity(id), true);
  const mid = lerpZoomTransform(far, id, 0.5);
  approx(mid.scale, 2.5, 1e-6);
  const done = lerpZoomTransform(far, id, 1.0);
  assert.equal(isTransformNearIdentity(done), true);
});

test('extractTrailSubsegment hard-cuts [startIdx..endIdx], collects waypoints and matching RAW PTS', () => {
  const lineCount = 10;
  const linePositions = new Float32Array(lineCount * 3);
  const lineColors = new Float32Array(lineCount * 3);
  const lineSegmentIds = new Uint32Array(lineCount).fill(1);
  const lineSeqs = new Uint32Array(lineCount);
  const lineOutside = new Uint8Array(lineCount);
  const lineBreaks = new Uint8Array(lineCount);
  for (let i = 0; i < lineCount; i++) {
    linePositions[i * 3] = i * 0.01;
    lineColors[i * 3] = 0.2; lineColors[i * 3 + 1] = 0.8; lineColors[i * 3 + 2] = 0.9;
    lineSeqs[i] = i + 1;
  }
  const waypoints = [2, 5, 8].map(idx => ({
    tagId: 301,
    segmentIndex: 1,
    isTrailPoint: true,
    lineSeq: idx + 1,
    atMs: 1000 + idx * 100,
    centerL: [idx * 0.01, 0, 0],
  }));
  const rawRec = {
    length: 4,
    toArrays: () => ({
      length: 4,
      t: new Float64Array([1050, 1250, 1550, 2100]),
      pos: new Float32Array([
        0.005, 0, 0,
        0.025, 0.001, 0,
        0.055, -0.001, 0,
        0.095, 0, 0,
      ]),
    }),
  };
  const entry = {
    tagId: 301, lineCount, linePositions, lineColors, lineSegmentIds, lineSeqs,
    lineOutside, lineBreaks, waypoints, rawRec,
  };
  // Pass reversed order (wpB before wpA) to verify sorting
  const sub = extractTrailSubsegment(entry, waypoints[2], waypoints[0]);
  assert.ok(sub);
  assert.equal(sub.startIdx, 2);
  assert.equal(sub.endIdx, 8);
  assert.equal(sub.count, 7);
  assert.equal(sub.waypoints.length, 3);
  // Raw points at 1250 & 1550 fall inside [1200-45 .. 1800+45]; 1050 and 2100 are outside.
  assert.ok(sub.rawPositions);
  assert.equal(sub.rawPositions.length, 6);
  approx(sub.rawPositions[0], 0.025, 1e-6);
  approx(sub.rawPositions[3], 0.055, 1e-6);
});

test('createFittedZoomTransform shrinks a 4 m path into a bird-eye miniature right in front of the hands', () => {
  const sub4m = { anchorL: [2.0, 0, 0], boundsRadiusM: 2.0 };
  const tf = createFittedZoomTransform(sub4m, [0.1, 0.2, 0.4]);
  approx(tf.scale, 0.12, 1e-4);
  approxVec3(tf.targetL, [0.1, 0.2, 0.4], 1e-6);

  // Compact 15 cm subsegment stays 1:1 at its own anchor.
  const subSmall = { anchorL: [0.1, 0, 0], boundsRadiusM: 0.075 };
  const tfSmall = createFittedZoomTransform(subSmall, [0.1, 0.2, 0.4]);
  approx(tfSmall.scale, 1.0, 1e-6);
  approxVec3(tfSmall.targetL, [0.1, 0, 0], 1e-6);
});

test('controller stays completely inert outside zoom mode (zoom starts exclusively via explicit [ZOOM] button)', () => {
  const ctrl = createMeasurePinchZoomController();
  const wpA = { tagId: 301, segmentIndex: 1, isTrailPoint: true, lineSeq: 2, centerL: [0, 0, 0] };
  const wpB = { tagId: 301, segmentIndex: 1, isTrailPoint: true, lineSeq: 80, centerL: [0.3, 0, 0] };

  // Neither 1-hand nor 2-hand pinching outside zoom mode may ever emit zoom-start or pin events.
  for (const nowMs of [100, 300, 600, 1000]) {
    const ev = ctrl.update({
      nowMs, zoomActive: false, currentTransform: null,
      handInputs: {
        left: { eligible: true, pinchDistM: 0.014, pinchPosL: [0, 0, 0], hoveredWp: wpA },
        right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.3, 0, 0], hoveredWp: wpB },
      },
    });
    assert.equal(ev.length, 0);
    assert.equal(ctrl.getState().grabMode, 'none');
    assert.equal(ctrl.getState().leftGripReady, false);
    assert.equal(ctrl.getState().rightGripReady, false);
  }
});

test('controller keeps 1-hand purely for hover/pin in zoom mode (no 1-hand drag) and supports shrinking down to 0.05x', () => {
  const ctrl = createMeasurePinchZoomController();
  const wp = { tagId: 301, segmentIndex: 1, isTrailPoint: true, lineSeq: 5, centerL: [0.03, 0, 0] };
  const tf = { anchorL: [0.03, 0, 0], targetL: [0.03, 0, 0.3], quat: [0, 0, 0, 1], scale: 1.0 };

  // 1-hand pinch + move in zoom mode must NOT emit zoom-update or pin-tap.
  ctrl.update({
    nowMs: 1000, zoomActive: true, currentTransform: tf,
    handInputs: { right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.03, 0, 0.3], hoveredWp: wp, nearZoomSegment: true } },
  });
  const ev = ctrl.update({
    nowMs: 1120, zoomActive: true, currentTransform: tf,
    handInputs: { right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.12, 0.05, 0.35], hoveredWp: wp, nearZoomSegment: true } },
  });
  assert.equal(ev.length, 0);
  assert.equal(ctrl.getState().grabMode, 'none');

  // 2-hand pinch-in shrinks scale cleanly down below 1.0x (bird's-eye view) after re-grab confirm hold.
  ctrl.update({
    nowMs: 1200, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.20, 0, 0.3], nearZoomSegment: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.20, 0, 0.3], nearZoomSegment: true },
    },
  });
  ctrl.update({
    nowMs: 1380, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.20, 0, 0.3], nearZoomSegment: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.20, 0, 0.3], nearZoomSegment: true },
    },
  });
  const shrinkEv = ctrl.update({
    nowMs: 1420, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.04, 0, 0.3], nearZoomSegment: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.04, 0, 0.3], nearZoomSegment: true },
    },
  });
  assert.equal(shrinkEv.length, 1);
  assert.equal(shrinkEv[0].type, 'zoom-update');
  approx(shrinkEv[0].transform.scale, 0.2, 1e-5);
});

test('resampleZoomWaypoints adds finer points on zoom-in, coarsens on shrink, and excludes cut boundary endpoints', () => {
  // Build a 1.0 m straight trail with 201 vertices (5 mm spacing).
  const count = 201;
  const linePositions = new Float32Array(count * 3);
  const lineColors = new Float32Array(count * 3);
  const lineSegmentIds = new Uint32Array(count).fill(1);
  const lineSeqs = new Uint32Array(count);
  const lineSpeeds = new Float32Array(count).fill(0.25);
  const lineOutside = new Uint8Array(count);
  const lineBreaks = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    linePositions[i * 3] = i * 0.005;
    lineSeqs[i] = i + 1;
  }
  const wpStart = { tagId: 301, segmentIndex: 1, isTrailPoint: true, lineSeq: 1, atMs: 1000, centerL: [0, 0, 0], edgeMm: 20 };
  const wpMid = { tagId: 301, segmentIndex: 1, isTrailPoint: true, lineSeq: 101, atMs: 2000, centerL: [0.5, 0, 0], edgeMm: 20 };
  const wpEnd = { tagId: 301, segmentIndex: 1, isTrailPoint: true, lineSeq: 201, atMs: 3000, centerL: [1.0, 0, 0], edgeMm: 20 };
  const entry = {
    tagId: 301, edgeMm: 20, firstAtMs: 1000,
    lineCount: count, linePositions, lineColors, lineSegmentIds, lineSeqs, lineSpeeds, lineOutside, lineBreaks,
    waypoints: [wpStart, wpMid, wpEnd],
  };
  const sub = extractTrailSubsegment(entry, wpStart, wpEnd);
  assert.ok(sub);

  const at1x = resampleZoomWaypoints(sub, 1.0, { pinnedWps: [wpStart, wpMid, wpEnd] });
  const at5x = resampleZoomWaypoints(sub, 5.0, { pinnedWps: [wpStart, wpMid, wpEnd] });
  const at02x = resampleZoomWaypoints(sub, 0.2, { pinnedWps: [wpStart, wpMid, wpEnd] });

  // Zooming in yields denser interior waypoints; shrinking yields fewer, coarser waypoints.
  assert.ok(at5x.length > at1x.length, `expected 5x (${at5x.length}) > 1x (${at1x.length})`);
  assert.ok(at1x.length > at02x.length, `expected 1x (${at1x.length}) > 0.2x (${at02x.length})`);
  // Cut boundary endpoints (lineSeq 1 and 201) are never included for re-pinning, while interior pinned wpMid is preserved.
  for (const list of [at1x, at5x, at02x]) {
    assert.ok(!list.some(w => w.lineSeq === 1 || w.lineSeq === 201), 'boundary endpoints must be excluded');
    assert.ok(list.includes(wpMid), 'interior pinned waypoint must be preserved');
  }
});

test('in zoom mode, both hands must freshly pinch the visible handles (rejecting resting closed hands, short spans, and drift)', () => {
  const ctrl = createMeasurePinchZoomController();
  const tf = createIdentityZoomTransform([0, 0, 0]);

  // 1. Hand 1 freshly pinches handle A; Hand 2 is already closed in empty space -> must NOT grab even after moving onto handle B.
  ctrl.update({
    nowMs: 1000, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.15, 0, 0], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.016, pinchPosL: [0.55, -0.2, 0], nearHandle: false },
    },
  });
  assert.equal(ctrl.getState().leftGripReady, true);
  assert.equal(ctrl.getState().rightGripReady, false);

  ctrl.update({
    nowMs: 1200, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.15, 0, 0], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.016, pinchPosL: [0.15, 0, 0], nearHandle: true },
    },
  });
  const evStale = ctrl.update({
    nowMs: 1500, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.15, 0, 0], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.016, pinchPosL: [0.15, 0, 0], nearHandle: true },
    },
  });
  assert.equal(evStale.length, 0);
  assert.equal(ctrl.getState().grabMode, 'none');

  // 2. User opens right hand and freshly pinches handle B -> confirms after regrabConfirmMs (140 ms).
  ctrl.update({
    nowMs: 1550, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.15, 0, 0], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.06, pinchPosL: [0.15, 0, 0], nearHandle: true },
    },
  });
  ctrl.update({
    nowMs: 1600, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.15, 0, 0], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.15, 0, 0], nearHandle: true },
    },
  });
  assert.equal(ctrl.getState().twoHandConfirming, true);
  ctrl.update({
    nowMs: 1760, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.15, 0, 0], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.15, 0, 0], nearHandle: true },
    },
  });
  assert.equal(ctrl.getState().grabMode, 'two-hand');

  // 3. Releasing clearly (> 6.5 cm) emits zoom-grab-end with nearIdentity: false (no accidental auto-exit).
  const relEv = ctrl.update({
    nowMs: 1800, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.070, pinchPosL: [-0.15, 0, 0], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.15, 0, 0], nearHandle: true },
    },
  });
  assert.equal(relEv.length, 1);
  assert.equal(relEv[0].type, 'zoom-grab-end');
  assert.equal(relEv[0].nearIdentity, false);
});

test('active 2-hand grab tilts/rolls smoothly when wrists tilt forward and survives brief 80 ms occlusion dropouts', () => {
  const ctrl = createMeasurePinchZoomController();
  const tf = createIdentityZoomTransform([0, 0, 0]);

  // Engage 2-hand grab on handles with wrists pointing +Z.
  ctrl.update({
    nowMs: 1000, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.15, 0, 0], handUpL: [0, 0, 1], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.15, 0, 0], handUpL: [0, 0, 1], nearHandle: true },
    },
  });
  ctrl.update({
    nowMs: 1160, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.15, 0, 0], handUpL: [0, 0, 1], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.15, 0, 0], handUpL: [0, 0, 1], nearHandle: true },
    },
  });
  assert.equal(ctrl.getState().grabMode, 'two-hand');

  // Brief 80 ms occlusion dropout on left hand while tilting forward must NOT drop the grab.
  ctrl.update({
    nowMs: 1240, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: false, pinchDistM: Infinity, pinchPosL: [-0.15, 0, 0], handUpL: [0, 1, 0], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.15, 0, 0], handUpL: [0, 1, 0], nearHandle: true },
    },
  });
  assert.equal(ctrl.getState().grabMode, 'two-hand');

  // Tracking recovers with both wrists tilted 90 deg forward -> segment rolls cleanly around the 2-hand X axis!
  const tiltEv = ctrl.update({
    nowMs: 1260, zoomActive: true, currentTransform: tf,
    handInputs: {
      left: { eligible: true, pinchDistM: 0.014, pinchPosL: [-0.15, 0, 0], handUpL: [0, 1, 0], nearHandle: true },
      right: { eligible: true, pinchDistM: 0.014, pinchPosL: [0.15, 0, 0], handUpL: [0, 1, 0], nearHandle: true },
    },
  });
  assert.equal(tiltEv.length, 1);
  assert.equal(tiltEv[0].type, 'zoom-update');
  // A +Z point [0, 0, 0.1] must now tilt toward +Y!
  const tiltedPt = mapLToZoom(tiltEv[0].transform, [0, 0, 0.1]);
  approx(tiltedPt[1], 0.1, 1e-4);
  approx(tiltedPt[2], 0, 1e-4);
});

test('extractTrailSubsegment extracts real createRawRecorder() RAW PTS and optical/fused sources via raw.count', () => {
  const rawRec = createRawRecorder({ maxHz: 0, maxPoints: 100 });
  rawRec.push({ t: 1000, pos: [0.00, 0, 0], quat: [0, 0, 0, 1], source: REC_SOURCE.optical });
  rawRec.push({ t: 1050, pos: [0.05, 0, 0], quat: [0, 0, 0, 1], source: REC_SOURCE.fused });
  rawRec.push({ t: 1100, pos: [0.10, 0, 0], quat: [0, 0, 0, 1], source: REC_SOURCE.optical });
  rawRec.push({ t: 1500, pos: [0.50, 0, 0], quat: [0, 0, 0, 1], source: REC_SOURCE.optical }); // outside [1000..1100]

  const wpA = { tagId: 301, segmentIndex: 1, isTrailPoint: true, lineSeq: 1, atMs: 1000, centerL: [0, 0, 0], edgeMm: 20 };
  const wpB = { tagId: 301, segmentIndex: 1, isTrailPoint: true, lineSeq: 3, atMs: 1100, centerL: [0.10, 0, 0], edgeMm: 20 };
  const entry = {
    tagId: 301, edgeMm: 20, firstAtMs: 1000, rawRec,
    lineCount: 3,
    linePositions: new Float32Array([0, 0, 0, 0.05, 0, 0, 0.10, 0, 0]),
    lineColors: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]),
    lineSegmentIds: new Uint32Array([1, 1, 1]),
    lineSeqs: new Uint32Array([1, 2, 3]),
    lineSpeeds: new Float32Array([0.1, 0.1, 0.1]),
    lineOutside: new Uint8Array([0, 0, 0]),
    lineBreaks: new Uint8Array([0, 0, 0]),
    waypoints: [wpA, wpB],
  };

  const sub = extractTrailSubsegment(entry, wpA, wpB);
  assert.ok(sub);
  assert.ok(sub.rawPositions instanceof Float32Array);
  assert.equal(sub.rawPositions.length, 9); // exactly the 3 points inside [1000..1100]
  assert.ok(sub.rawSources instanceof Uint8Array);
  assert.deepEqual([...sub.rawSources], [REC_SOURCE.optical, REC_SOURCE.fused, REC_SOURCE.optical]);
});

test('computeZoomHandlePositions enforces minimum comfortable handle separation and dampZoomTransform smooths smoothly', () => {
  const tf = createIdentityZoomTransform([0, 0, 0]);
  const shortSub = { startPosL: [-0.02, 0, 0], endPosL: [0.02, 0, 0] }; // only 4 cm long
  const { handleAL, handleBL } = computeZoomHandlePositions(tf, shortSub);
  const sep = Math.hypot(handleBL[0] - handleAL[0], handleBL[1] - handleAL[1], handleBL[2] - handleAL[2]);
  approx(sep, TRAIL_ZOOM_DEFAULTS.minHandleSeparationM, 1e-5);

  const target = { anchorL: [0, 0, 0], targetL: [1, 0, 0], quat: [0, 0, 0, 1], scale: 2.0 };
  const damped = dampZoomTransform(tf, target, 1 / 90);
  assert.ok(damped.targetL[0] > 0.2 && damped.targetL[0] < 0.95);
  assert.ok(damped.scale > 1.2 && damped.scale < 1.95);
});

test('computeMeasureHoverRadii keeps enter/exit/menuKeepTag strictly below half the active point spacing', () => {
  for (const spacingM of [0.010, 0.020, 0.036, 0.050, 0.100, 0.150]) {
    const r = computeMeasureHoverRadii(spacingM);
    assert.ok(r.enterDistM < r.exitDistM, `enter < exit for ${spacingM}`);
    assert.ok(r.exitDistM < spacingM * 0.5, `exit (${r.exitDistM}) must be < half spacing (${spacingM * 0.5})`);
    assert.ok(r.menuKeepTagDistM < spacingM * 0.5, `menuKeepTag (${r.menuKeepTagDistM}) must be < half spacing (${spacingM * 0.5})`);
  }
  const def = computeMeasureHoverRadii(0.050);
  approx(def.enterDistM, 0.021, 1e-6);
  approx(def.exitDistM, 0.024, 1e-6);
});

test('flattenZoomTransformToXY1To1 scales to 1:1 and drops straight to Z=10mm while preserving exact user orientation (zero unexpected rotation)', () => {
  const qYaw = quatFromAxisAngle([0, 0, 1], Math.PI / 3);
  const qTilt = quatFromAxisAngle([1, 0, 0], (40 * Math.PI) / 180);
  const q = [
    qYaw[3] * qTilt[0] + qYaw[0] * qTilt[3] + qYaw[1] * qTilt[2] - qYaw[2] * qTilt[1],
    qYaw[3] * qTilt[1] - qYaw[0] * qTilt[2] + qYaw[1] * qTilt[3] + qYaw[2] * qTilt[0],
    qYaw[3] * qTilt[2] + qYaw[0] * qTilt[1] - qYaw[1] * qTilt[0] + qYaw[2] * qTilt[3],
    qYaw[3] * qTilt[3] - qYaw[0] * qTilt[0] - qYaw[1] * qTilt[1] - qYaw[2] * qTilt[2],
  ];
  const anchorL = [0.1, 0.2, 0.05];
  const sub = {
    anchorL,
    positions: new Float32Array([
      0.0, 0.2, 0.05,
      0.1, 0.2, 0.12,
      0.2, 0.2, 0.05,
    ]),
  };
  const tf = { anchorL, targetL: [0.5, -0.3, 0.45], quat: q, scale: 3.5 };
  const dropped = flattenZoomTransformToXY1To1(tf, sub, 0.010);

  approx(dropped.scale, 1.0, 1e-6);
  // Exact X and Y placement preserved.
  approx(dropped.targetL[0], tf.targetL[0], 1e-6);
  approx(dropped.targetL[1], tf.targetL[1], 1e-6);
  // Exact 3D orientation preserved (zero unexpected rotation).
  for (let i = 0; i < 4; i++) approx(dropped.quat[i], tf.quat[i], 1e-6);

  // Lowest vertex rests cleanly at Z = 10 mm (0.010 m), all vertices >= 10 mm, and 1:1 distances are exact.
  let minZ = Infinity;
  for (let i = 0; i < 3; i++) {
    const p = mapLToZoom(dropped, [sub.positions[i * 3], sub.positions[i * 3 + 1], sub.positions[i * 3 + 2]]);
    if (p[2] < minZ) minZ = p[2];
  }
  approx(minZ, 0.010, 1e-6);
});
