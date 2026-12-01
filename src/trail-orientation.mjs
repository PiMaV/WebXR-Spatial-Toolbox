// Orientation cues for movable-tag trails:
// A red companion rail tracing the AprilTag's red origin corner (-X, -Y) alongside the main trail:
// - Default / near view: fine, translucent red rail that fades in at close range.
// - Side-crossover highlight: wherever the red rail crosses from one side of the travel
//   direction to the other (e.g. left -> right), the transition zone smoothly thickens
//   and stays visible from a distance — zero extra meshes or draw calls.
// - Focused / isolated trail: bold, high-contrast red rail on the active trail; hidden elsewhere.
// Pure functions: no DOM, no three.js.

import {TRAIL_VERTEX_ROLE} from './path-smoother.mjs';

export const TRAIL_ORIENTATION_DEFAULTS = Object.freeze({
  railColorHex: 0xff3b30,
  railThinRadiusM: 0.00045,      // 0.9 mm fine default rail
  railCrossoverRadiusM: 0.00130, // 2.6 mm clear swell across side-crossover zones
  railFocusRadiusM: 0.00110,     // 2.2 mm bold focused/isolated rail
  railSides: 4,
  railNearM: 0.55,               // full default contrast at <= 0.55 m
  railFarM: 1.35,                // faded to 0 at >= 1.35 m (except crossover swells)
  railNormalFade: 0.48,          // crisp, readable red without overpowering the main trail
  railFocusFade: 0.96,
  railOuterFade: 0.34,
  railDimFade: 0.0,
  railOffsetMinM: 0.011,
  railOffsetMaxM: 0.028,
  smoothWindow: 5,
  crossoverHysteresis: 0.25,     // sin(~14.5 deg): must be clearly on left/right to latch
  crossoverMinDirAngleDeg: 25,   // tag origin dir must actually rotate (>= 25 deg) across the crossing
  crossoverCoreHalfM: 0.025,     // +/- 2.5 cm bold core around the exact crossing point
  crossoverPadM: 0.030,          // +/- 3.0 cm smooth cosine ramp outside the core
  crossoverCheckHalfM: 0.08,     // +/- 8.0 cm arc window to verify real tag rotation
  crossoverTangentSpan: 3,       // +/- vertices for stable travel tangent
});

/**
 * Radial distance from the AprilTag center to the red origin dot at corner (-X, -Y),
 * matching `setTagOriginDot` (`h = edgeM * 0.5 * 1.12` along -X and -Y).
 */
export function originRailOffsetM(edgeMm = 20, {
  minM = TRAIL_ORIENTATION_DEFAULTS.railOffsetMinM,
  maxM = TRAIL_ORIENTATION_DEFAULTS.railOffsetMaxM,
} = {}) {
  const e = Number.isFinite(edgeMm) && edgeMm > 0 ? edgeMm : 20;
  const h = (e / 1000) * 0.5 * 1.12;
  const d = h * Math.SQRT2;
  return Math.max(minM, Math.min(maxM, d));
}

/**
 * Extracts unit direction toward the red origin corner (-X - Y) and tag normal (+Z)
 * from a column-major 4x4 rigid pose matrix.
 */
export function originBasisFromMatrix(matrix, outDir, dirOffset = 0, outNormal = null, normalOffset = 0) {
  if (!matrix || matrix.length < 11) {
    outDir[dirOffset] = -Math.SQRT1_2;
    outDir[dirOffset + 1] = -Math.SQRT1_2;
    outDir[dirOffset + 2] = 0;
    if (outNormal) {
      outNormal[normalOffset] = 0;
      outNormal[normalOffset + 1] = 0;
      outNormal[normalOffset + 2] = 1;
    }
    return false;
  }
  const dx = -(matrix[0] + matrix[4]);
  const dy = -(matrix[1] + matrix[5]);
  const dz = -(matrix[2] + matrix[6]);
  const dl = Math.hypot(dx, dy, dz);
  if (dl > 1e-6) {
    const inv = 1 / dl;
    outDir[dirOffset] = dx * inv;
    outDir[dirOffset + 1] = dy * inv;
    outDir[dirOffset + 2] = dz * inv;
  } else {
    outDir[dirOffset] = -Math.SQRT1_2;
    outDir[dirOffset + 1] = -Math.SQRT1_2;
    outDir[dirOffset + 2] = 0;
  }
  if (outNormal) {
    const nx = matrix[8], ny = matrix[9], nz = matrix[10];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-6) {
      const inv = 1 / nl;
      outNormal[normalOffset] = nx * inv;
      outNormal[normalOffset + 1] = ny * inv;
      outNormal[normalOffset + 2] = nz * inv;
    } else {
      outNormal[normalOffset] = 0;
      outNormal[normalOffset + 1] = 0;
      outNormal[normalOffset + 2] = 1;
    }
  }
  return dl > 1e-6;
}

/**
 * Extracts unit direction toward the red origin corner (-X - Y) and tag normal (+Z)
 * from a quaternion [x, y, z, w].
 */
export function originBasisFromQuat(quat, qOffset, outDir, dirOffset = 0, outNormal = null, normalOffset = 0) {
  let x = quat[qOffset], y = quat[qOffset + 1], z = quat[qOffset + 2], w = quat[qOffset + 3];
  const ql = Math.hypot(x, y, z, w);
  if (!(ql > 1e-6)) {
    outDir[dirOffset] = -Math.SQRT1_2;
    outDir[dirOffset + 1] = -Math.SQRT1_2;
    outDir[dirOffset + 2] = 0;
    if (outNormal) {
      outNormal[normalOffset] = 0;
      outNormal[normalOffset + 1] = 0;
      outNormal[normalOffset + 2] = 1;
    }
    return false;
  }
  const invQ = 1 / ql;
  x *= invQ; y *= invQ; z *= invQ; w *= invQ;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;

  const dx = -((1 - (yy + zz)) + (xy - wz));
  const dy = -((xy + wz) + (1 - (xx + zz)));
  const dz = -((xz - wy) + (yz + wx));
  const dl = Math.hypot(dx, dy, dz);
  if (dl > 1e-6) {
    const inv = 1 / dl;
    outDir[dirOffset] = dx * inv;
    outDir[dirOffset + 1] = dy * inv;
    outDir[dirOffset + 2] = dz * inv;
  } else {
    outDir[dirOffset] = -Math.SQRT1_2;
    outDir[dirOffset + 1] = -Math.SQRT1_2;
    outDir[dirOffset + 2] = 0;
  }
  if (outNormal) {
    const nx = xz + wy, ny = yz - wx, nz = 1 - (xx + yy);
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-6) {
      const inv = 1 / nl;
      outNormal[normalOffset] = nx * inv;
      outNormal[normalOffset + 1] = ny * inv;
      outNormal[normalOffset + 2] = nz * inv;
    } else {
      outNormal[normalOffset] = 0;
      outNormal[normalOffset + 1] = 0;
      outNormal[normalOffset + 2] = 1;
    }
  }
  return dl > 1e-6;
}

/**
 * Smooths a flat array of unit 3D direction vectors segment-by-segment.
 * Pins segment endpoints, respects `breakFlags`, and skips averaging across sharp (>= 120 deg) flips.
 */
export function smoothUnitDirs(rawDirs, outDirs, count, {
  breakFlags = null,
  window = TRAIL_ORIENTATION_DEFAULTS.smoothWindow,
  fromIndex = 0,
} = {}) {
  if (count <= 0) return;
  const start = Math.max(0, Math.min(count - 1, fromIndex | 0));
  const halfMax = Math.max(0, Math.floor((Math.max(1, window | 0) - 1) / 2));

  for (let i = start; i < count; i++) {
    const o = i * 3;
    const rx = rawDirs[o], ry = rawDirs[o + 1], rz = rawDirs[o + 2];
    if (halfMax === 0 || i === 0 || i === count - 1 ||
        (breakFlags && (breakFlags[i] || breakFlags[i + 1]))) {
      outDirs[o] = rx; outDirs[o + 1] = ry; outDirs[o + 2] = rz;
      continue;
    }
    let sx = rx * 2, sy = ry * 2, sz = rz * 2;
    for (let step = 1; step <= halfMax; step++) {
      const a = i - step;
      const b = i + step;
      if (a < 0 || b >= count) break;
      if (breakFlags && (breakFlags[a + 1] || breakFlags[b])) break;
      const ao = a * 3, bo = b * 3;
      const dotA = rx * rawDirs[ao] + ry * rawDirs[ao + 1] + rz * rawDirs[ao + 2];
      const dotB = rx * rawDirs[bo] + ry * rawDirs[bo + 1] + rz * rawDirs[bo + 2];
      if (dotA < -0.5 || dotB < -0.5) break;
      const w = halfMax - step + 1;
      sx += (rawDirs[ao] + rawDirs[bo]) * w;
      sy += (rawDirs[ao + 1] + rawDirs[bo + 1]) * w;
      sz += (rawDirs[ao + 2] + rawDirs[bo + 2]) * w;
    }
    const len = Math.hypot(sx, sy, sz);
    if (len > 1e-6) {
      const inv = 1 / len;
      outDirs[o] = sx * inv;
      outDirs[o + 1] = sy * inv;
      outDirs[o + 2] = sz * inv;
    } else {
      outDirs[o] = rx; outDirs[o + 1] = ry; outDirs[o + 2] = rz;
    }
  }
}

/**
 * Computes companion-rail vertex positions by offsetting each trail vertex along its origin direction.
 */
export function computeOriginRailPositions(linePositions, dirs, count, offsetM, outRailPositions, fromIndex = 0) {
  if (count <= 0) return;
  const start = Math.max(0, Math.min(count - 1, fromIndex | 0));
  for (let i = start; i < count; i++) {
    const o = i * 3;
    outRailPositions[o] = linePositions[o] + dirs[o] * offsetM;
    outRailPositions[o + 1] = linePositions[o + 1] + dirs[o + 1] * offsetM;
    outRailPositions[o + 2] = linePositions[o + 2] + dirs[o + 2] * offsetM;
  }
}

/**
 * Detects zones where the red origin rail crosses from one side of the travel direction
 * to the other (left <-> right relative to the travel tangent & L-frame up +Z, with
 * parallel-transport fallback for near-vertical motion).
 *
 * Writes per-vertex weights in [0, 1] into `outWeights`:
 * - 0 = rail stays on the same side of the path (even if close to the line)
 * - 1 = inside a confirmed side-crossover transition zone (with smooth `padM` ramps)
 *
 * Runs in O(count) with zero heap allocations per call.
 */
export function computeSideCrossovers(linePositions, dirs, count, {
  breakFlags = null,
  hysteresis = TRAIL_ORIENTATION_DEFAULTS.crossoverHysteresis,
  minDirAngleDeg = TRAIL_ORIENTATION_DEFAULTS.crossoverMinDirAngleDeg,
  coreHalfM = TRAIL_ORIENTATION_DEFAULTS.crossoverCoreHalfM,
  padM = TRAIL_ORIENTATION_DEFAULTS.crossoverPadM,
  checkHalfM = TRAIL_ORIENTATION_DEFAULTS.crossoverCheckHalfM,
  tangentSpan = TRAIL_ORIENTATION_DEFAULTS.crossoverTangentSpan,
  outWeights,
} = {}) {
  if (!outWeights || count <= 0) return 0;
  for (let i = 0; i < count; i++) outWeights[i] = 0;
  if (count < 3) return 0;

  const span = Math.max(1, tangentSpan | 0);
  const hyst = Math.max(0.05, Math.min(0.9, hysteresis));
  const cosMinDir = Math.cos((Math.max(1, minDirAngleDeg) * Math.PI) / 180);
  let crossoverCount = 0;

  let segStart = 0;
  while (segStart < count) {
    let segEnd = segStart + 1;
    while (segEnd < count && !(breakFlags && breakFlags[segEnd])) segEnd++;
    const segLen = segEnd - segStart;

    if (segLen >= 3) {
      let lx = 0, ly = 1, lz = 0;
      let hasLeft = false;
      let committedSign = 0;
      let lastCrossIdx = segStart;
      let prevSide = 0;

      for (let i = segStart; i < segEnd; i++) {
        const a = Math.max(segStart, i - span);
        const b = Math.min(segEnd - 1, i + span);
        const tx = linePositions[b * 3] - linePositions[a * 3];
        const ty = linePositions[b * 3 + 1] - linePositions[a * 3 + 1];
        const tz = linePositions[b * 3 + 2] - linePositions[a * 3 + 2];
        const tl = Math.hypot(tx, ty, tz);
        if (tl > 1e-5) {
          const invT = 1 / tl;
          const ux = tx * invT, uy = ty * invT, uz = tz * invT;
          const horiz = Math.hypot(ux, uy);
          if (horiz > 0.2) {
            const invH = 1 / horiz;
            lx = -uy * invH;
            ly = ux * invH;
            lz = 0;
            hasLeft = true;
          } else if (hasLeft) {
            const proj = lx * ux + ly * uy + lz * uz;
            const px = lx - proj * ux, py = ly - proj * uy, pz = lz - proj * uz;
            const pl = Math.hypot(px, py, pz);
            if (pl > 1e-5) {
              const invP = 1 / pl;
              lx = px * invP; ly = py * invP; lz = pz * invP;
            }
          }
        }
        if (!hasLeft) continue;

        const o = i * 3;
        const side = dirs[o] * lx + dirs[o + 1] * ly + dirs[o + 2] * lz;

        // Track the exact zero-crossing index where `side` passes from committedSign to -committedSign.
        if (committedSign !== 0 && prevSide * committedSign >= 0 && side * committedSign < 0) {
          lastCrossIdx = i;
        }
        prevSide = side;

        if (committedSign === 0) {
          if (side >= hyst) {
            committedSign = 1;
            lastCrossIdx = i;
          } else if (side <= -hyst) {
            committedSign = -1;
            lastCrossIdx = i;
          }
        } else if (side * committedSign >= hyst) {
          lastCrossIdx = i;
        } else if (side * committedSign <= -hyst) {
          const crossIdx = lastCrossIdx;
          // Verify that the AprilTag's own origin direction actually rotated across the crossing
          // (rejects false positives where the path curves while the tag stays world-parallel).
          let winA = crossIdx;
          let arcA = 0;
          for (let k = crossIdx - 1; k >= segStart; k--) {
            const dx = linePositions[(k + 1) * 3] - linePositions[k * 3];
            const dy = linePositions[(k + 1) * 3 + 1] - linePositions[k * 3 + 1];
            const dz = linePositions[(k + 1) * 3 + 2] - linePositions[k * 3 + 2];
            arcA += Math.hypot(dx, dy, dz);
            winA = k;
            if (arcA >= checkHalfM && crossIdx - k >= 4) break;
          }
          let winB = crossIdx;
          let arcB = 0;
          for (let k = crossIdx + 1; k < segEnd; k++) {
            const dx = linePositions[k * 3] - linePositions[(k - 1) * 3];
            const dy = linePositions[k * 3 + 1] - linePositions[(k - 1) * 3 + 1];
            const dz = linePositions[k * 3 + 2] - linePositions[(k - 1) * 3 + 2];
            arcB += Math.hypot(dx, dy, dz);
            winB = k;
            if (arcB >= checkHalfM && k - crossIdx >= 4) break;
          }
          const dirDot =
            dirs[winA * 3] * dirs[winB * 3] +
            dirs[winA * 3 + 1] * dirs[winB * 3 + 1] +
            dirs[winA * 3 + 2] * dirs[winB * 3 + 2];

          if (dirDot <= cosMinDir) {
            // Confirmed real rotation crossover -> mark only the compact zone around crossIdx.
            crossoverCount++;
            outWeights[crossIdx] = 1;
            const totalHalf = coreHalfM + padM;

            let arc = 0;
            for (let k = crossIdx - 1; k >= segStart; k--) {
              const dx = linePositions[(k + 1) * 3] - linePositions[k * 3];
              const dy = linePositions[(k + 1) * 3 + 1] - linePositions[k * 3 + 1];
              const dz = linePositions[(k + 1) * 3 + 2] - linePositions[k * 3 + 2];
              arc += Math.hypot(dx, dy, dz);
              if (arc >= totalHalf) break;
              const w = arc <= coreHalfM
                ? 1
                : 0.5 * (1 + Math.cos((Math.PI * (arc - coreHalfM)) / Math.max(1e-4, padM)));
              if (w > outWeights[k]) outWeights[k] = w;
            }
            arc = 0;
            for (let k = crossIdx + 1; k < segEnd; k++) {
              const dx = linePositions[k * 3] - linePositions[(k - 1) * 3];
              const dy = linePositions[k * 3 + 1] - linePositions[(k - 1) * 3 + 1];
              const dz = linePositions[k * 3 + 2] - linePositions[(k - 1) * 3 + 2];
              arc += Math.hypot(dx, dy, dz);
              if (arc >= totalHalf) break;
              const w = arc <= coreHalfM
                ? 1
                : 0.5 * (1 + Math.cos((Math.PI * (arc - coreHalfM)) / Math.max(1e-4, padM)));
              if (w > outWeights[k]) outWeights[k] = w;
            }
          }

          committedSign = -committedSign;
          lastCrossIdx = i;
        }
      }
    }

    segStart = segEnd;
  }

  return crossoverCount;
}

/**
 * Evaluates per-vertex radius and fade for the red origin companion rail based on
 * the trail's measure/focus roles and side-crossover weights.
 *
 * Fade encoding for the near-rail shader:
 * - `0.0 .. 1.0`: regular distance-faded rail alpha.
 * - `> 1.0` (`1.0 + w`): crossover highlight; shader blends out the distance fade
 *   so crossover swells remain clearly readable from across the room with zero extra draw calls.
 */
export function evaluateOriginRailStyle({
  lineCount,
  lineRoles,
  crossoverWeights = null,
  hasFocus,
  thinRadiusM = TRAIL_ORIENTATION_DEFAULTS.railThinRadiusM,
  crossoverRadiusM = TRAIL_ORIENTATION_DEFAULTS.railCrossoverRadiusM,
  focusRadiusM = TRAIL_ORIENTATION_DEFAULTS.railFocusRadiusM,
  normalFade = TRAIL_ORIENTATION_DEFAULTS.railNormalFade,
  focusFade = TRAIL_ORIENTATION_DEFAULTS.railFocusFade,
  outerFade = TRAIL_ORIENTATION_DEFAULTS.railOuterFade,
  dimFade = TRAIL_ORIENTATION_DEFAULTS.railDimFade,
  outRadii,
  outFades,
}) {
  let hasActiveVertex = false;
  if (!hasFocus) {
    for (let i = 0; i < lineCount; i++) {
      const w = crossoverWeights ? crossoverWeights[i] : 0;
      outRadii[i] = thinRadiusM + (crossoverRadiusM - thinRadiusM) * w;
      outFades[i] = normalFade + (1.0 - normalFade) * w;
    }
    return {hasFocus: false, hasActiveVertex: false};
  }
  for (let i = 0; i < lineCount; i++) {
    const role = lineRoles ? lineRoles[i] : TRAIL_VERTEX_ROLE.NORMAL;
    const w = crossoverWeights ? crossoverWeights[i] : 0;
    if (
      role === TRAIL_VERTEX_ROLE.HOVERED ||
      role === TRAIL_VERTEX_ROLE.PINNED_SINGLE ||
      role === TRAIL_VERTEX_ROLE.PINNED_PREVIEW ||
      role === TRAIL_VERTEX_ROLE.PINNED_SPAN
    ) {
      outRadii[i] = focusRadiusM + (crossoverRadiusM - focusRadiusM) * Math.max(0, w) * 0.8 + w * 0.00035;
      outFades[i] = focusFade;
      hasActiveVertex = true;
    } else if (role === TRAIL_VERTEX_ROLE.PINNED_OUTER) {
      outRadii[i] = thinRadiusM * 1.15 + (crossoverRadiusM - thinRadiusM) * w * 0.5;
      outFades[i] = outerFade;
    } else {
      outRadii[i] = thinRadiusM;
      outFades[i] = dimFade;
    }
  }
  return {hasFocus: true, hasActiveVertex};
}
