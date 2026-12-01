/**
 * Single-focus, mode-aware 3D Fixed-Clock Bouquet Menu ("Blumenstrauß") for AprilTags.
 *
 * Key ergonomics:
 * 1. Approach-to-open (no physical poking of paper tags or banging into the tabletop)
 *    with strict single-tag lock (all neighboring tags stay locked out while open).
 * 2. Fixed spatial anchor ~5.5 cm above the tag + thin leader line to tag center (Muscle Memory).
 * 3. Discrete circular petals at fixed clock positions (9 o'clock = Record, 3 o'clock = Time-Copy,
 *    12 o'clock / diagonals = future tree branches, 6 o'clock = Back on Level 2+) around an
 *    open neutral center (no Close button trap — just pull hand away to close).
 * 4. Slide + 400 ms Auto-Select Dwell Timer (no clicking/tapping required).
 * 5. Holding-hand / pointing-pose filter + sheet-level carrying suppression so a hand holding
 *    a multi-tag sheet never causes false triggers.
 */

import { viewBasisAtPointL } from './tag-callout.mjs';
import { pointInTagFrame } from './tag-tap.mjs';

export const TAG_RING_MENU_DEFAULTS = {
  // Handed quadrant-fan geometry (meters):
  // - Left hand holding / Right hand pointing -> ALL menu buttons live strictly in the Top-Right quadrant (+X, +Y)!
  // - Right hand holding / Left hand pointing -> Automatically mirrored to the Top-Left quadrant (-X, +Y)!
  // Neither the holding hand, nor the pointing hand, nor the AprilTag face is ever occluded.
  downOffsetM: 0.0,
  frontOffsetM: 0.010,     // 1.0 cm toward viewer
  minTableZ: 0.024,        // Clear of physical tabletop (z = 0)
  flatTableMaxZ: 0.032,
  orbitRadiusM: 0.044,     // Quadrant arc radius (4.4 cm -> clean 11 mm gap between 2 buttons & clear of 20 mm tag)
  singleOrbitRadiusM: 0.036, // Closer 3.6 cm when only 1 button is shown (e.g. MEASURE PIN)
  outerRingStepM: 0.030,   // Second concentric arc in the same quadrant if > 3 items
  petalRadiusM: 0.013,     // 2.6 cm diameter discrete circular buttons
  petalHitPadM: 0.004,     // +4 mm forgiving slide-in tolerance
  menuHoverDepthM: 0.065,  // Forgiving ±6.5 cm depth tolerance along the menu normal (Z) while sliding

  // Tight upper-corner trigger cylinder (meters / ms):
  // Placed just OUTSIDE the tag's upper-right corner (or mirrored upper-left when right hand holds),
  // so the user's pointing finger NEVER enters the camera->AprilTag line of sight (zero occlusion!).
  triggerCornerPadM: 0.005,   // 5 mm outside tag edge -> 15 mm from center on a 20 mm tag
  triggerFrontOffsetM: 0.004, // 4 mm toward viewer so the visible dot sits cleanly above the tag face
  triggerRadiusM: 0.013,      // 13 mm radial XY cylinder around the corner dot (50 mm strip tags stay isolated)
  triggerRadiusHysteresisM: 0.003,
  triggerMinDepthM: -0.015,   // Forgiving depth along viewer->tag normal so you never poke physical paper
  triggerMaxDepthM: 0.075,
  triggerGlowRangeM: 0.065,   // 6.5 cm approach glow ramp for visual targeting feedback
  // Legacy Z-axis aliases kept for backwards compatibility
  zAxisRadiusM: 0.013,
  zAxisRadiusHysteresisM: 0.003,
  zAxisMinNM: -0.015,
  zAxisMaxNM: 0.075,
  measureHoverOpenMs: 500, // 500 ms steady index-finger hover in MEASURE mode opens the Bouquet Menu
  reopenClearDistM: 0.095, // Pull away > 9.5 cm after an action before same tag can reopen
  dwellMs: 400,            // 400 ms Auto-Select dwell timer inside a petal
  rearmCooldownMs: 240,    // Brief grace window after opening/navigating before dwell starts

  // Auto-close & occlusion safety
  autoCloseMenuDistM: 0.18, // Close if pointing hand is > 18 cm from menu AND > 14 cm from tag
  autoCloseTagDistM: 0.14,
  occlusionHoldDistM: 0.20,
  occlusionHoldMaxMs: 5000,
  maxTagMoveM: 0.035,

  // Holding-hand / sheet suppression
  sheetCarryRadiusM: 0.26,
  pinchSuppressDistM: 0.032,
  middlePinchSuppressDistM: 0.028,
  minIndexExtendRatio: 1.32,
  minIndexLengthM: 0.045,
};

/**
 * Determine which upper quadrant the menu fan should open into:
 * +1 = Top-Right (default for right-hand pointing / left-hand holding)
 * -1 = Top-Left  (mirrored for left-hand pointing / right-hand holding)
 */
export function resolveMenuQuadrantSide({ pointerHand = null, carryingHand = null } = {}) {
  if (carryingHand === 'right') return -1;
  if (carryingHand === 'left') return 1;
  if (pointerHand === 'left') return -1;
  return 1;
}

// Fixed clock angles in standard 2D polar coordinates (0 = 3 o'clock / right, π/2 = 12 o'clock / top).
export const CLOCK_ANGLES_RAD = {
  '3': 0,
  '1:30': Math.PI * 0.25,
  '12': Math.PI * 0.5,
  '10:30': Math.PI * 0.75,
  '9': Math.PI,
  '7:30': Math.PI * 1.25,
  '6': Math.PI * 1.5,
  '4:30': Math.PI * 1.75,
};

// Default slot fill order when items don't specify an explicit `clockSlot`.
// Keeps 4:30 (Bottom-Right) permanently free as the right-hand entry corridor!
const DEFAULT_CLOCK_ORDER = ['7:30', '1:30', '12', '3', '9', '10:30'];

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Determine whether a hand probe is in a genuine pointing pose (eligible to open/operate tag menus)
 * vs. grasping/holding a physical sheet or object.
 * Controllers or probes without joint data default to eligible (true).
 */
export function isHandPointingForMenu(joints, {
  pinchSuppressDistM = TAG_RING_MENU_DEFAULTS.pinchSuppressDistM,
  middlePinchSuppressDistM = TAG_RING_MENU_DEFAULTS.middlePinchSuppressDistM,
  minIndexExtendRatio = TAG_RING_MENU_DEFAULTS.minIndexExtendRatio,
  minIndexLengthM = TAG_RING_MENU_DEFAULTS.minIndexLengthM,
} = {}) {
  if (!joints) return true;
  const { wrist, indexProximal, indexTip, thumbTip, middleTip } = joints;

  // 1. Pinching/grasping a sheet between thumb & index or thumb & middle -> holding hand, not pointing.
  if (thumbTip && indexTip && dist3(thumbTip, indexTip) < pinchSuppressDistM) {
    return false;
  }
  if (thumbTip && middleTip && dist3(thumbTip, middleTip) < middlePinchSuppressDistM) {
    return false;
  }

  // 2. Index finger must be reasonably extended away from wrist/knuckle (rejects curled/grasping fingers).
  if (wrist && indexProximal && indexTip) {
    const wristToKnuckle = dist3(wrist, indexProximal);
    const wristToTip = dist3(wrist, indexTip);
    const fingerLen = dist3(indexProximal, indexTip);
    if (fingerLen < minIndexLengthM) return false;
    if (wristToKnuckle > 0.02 && wristToTip < wristToKnuckle * minIndexExtendRatio) {
      return false;
    }
  }

  return true;
}

/**
 * Create mutable state for the single active Tag Bouquet Menu controller.
 */
export function createTagRingMenuState() {
  return {
    open: false,
    tagId: null,
    mode: 'scan',
    sideSign: 1, // +1 = Top-Right, -1 = Top-Left
    path: [],
    anchorPosL: null,
    openedAtMs: 0,
    lastNavAtMs: 0,
    hoveredTagId: null,
    // Dwell auto-select tracking inside the open menu
    hoveredSlotKey: null,
    dwellSinceMs: null,
    dwellProgress: 0,
    // Prevent immediate reopen on the same tag right after an action fires
    reopenLockedTagId: null,
  };
}

/**
 * Open the bouquet menu on a specific tag at Level 1.
 */
export function openTagRingMenu(state, { tagId, mode = 'scan', sideSign = 1, anchorPosL, nowMs = 0 }) {
  state.open = true;
  state.tagId = tagId;
  state.mode = mode;
  state.sideSign = sideSign < 0 ? -1 : 1;
  state.path = [];
  state.anchorPosL = anchorPosL ? anchorPosL.slice() : null;
  state.openedAtMs = nowMs;
  state.lastNavAtMs = nowMs;
  state.hoveredTagId = tagId;
  state.hoveredSlotKey = null;
  state.dwellSinceMs = null;
  state.dwellProgress = 0;
}

/**
 * Close the bouquet menu cleanly.
 */
export function closeTagRingMenu(state, { lockReopenTagId = null } = {}) {
  state.open = false;
  state.tagId = null;
  state.path = [];
  state.anchorPosL = null;
  state.hoveredSlotKey = null;
  state.dwellSinceMs = null;
  state.dwellProgress = 0;
  if (lockReopenTagId != null) {
    state.reopenLockedTagId = lockReopenTagId;
  }
}

/**
 * Descend in-place into a submenu branch by item ID.
 */
export function enterTagRingSubmenu(state, branchId, nowMs = 0) {
  if (!state.open || !branchId) return;
  state.path = [...state.path, branchId];
  state.lastNavAtMs = nowMs;
  state.hoveredSlotKey = null;
  state.dwellSinceMs = null;
  state.dwellProgress = 0;
}

/**
 * Navigate one level up in-place (or close if already at root).
 */
export function stepBackTagRingMenu(state, nowMs = 0) {
  if (!state.open) return false;
  if (state.path.length === 0) {
    closeTagRingMenu(state);
    return false;
  }
  state.path = state.path.slice(0, -1);
  state.lastNavAtMs = nowMs;
  state.hoveredSlotKey = null;
  state.dwellSinceMs = null;
  state.dwellProgress = 0;
  return true;
}

/**
 * Resolve the currently active level of a hierarchical menu tree given `path`.
 */
export function resolveTagRingLevel(rootItems, path = []) {
  let items = Array.isArray(rootItems) ? rootItems : [];
  let title = '';
  const validPath = [];
  for (const id of path) {
    const branch = items.find((it) => it && it.id === id && Array.isArray(it.children) && it.children.length > 0);
    if (!branch) break;
    validPath.push(branch.id);
    title = branch.label || branch.id;
    items = branch.children;
  }
  return {
    items,
    depth: validPath.length,
    title,
    validPath,
  };
}

/**
 * Build the mode-aware Level-1 menu tree for a generic AprilTag or MEASURE waypoint with right-handed Muscle-Memory slots:
 * - SCAN mode: 7:30 (Bottom-Left) = Record / Stop, 1:30 (Top-Right) = Time-Copy, 4:30 (Bottom-Right) stays free for right hand entry!
 * - MEASURE mode: 1:30 (Top-Right) = Pin / Unpin, plus any registered future MEASURE options
 */
export function buildTagRingItems({
  mode = 'scan',
  recording = false,
  recordAllActive = false,
  isPinned = false,
  extraItems = null,
} = {}) {
  const items = [];
  if (mode === 'scan') {
    if (!recordAllActive) {
      items.push({
        id: 'record',
        label: recording ? 'STOP REC' : 'RECORD',
        icon: recording ? 'stop' : 'record',
        accent: '#ef4444',
        active: Boolean(recording),
        clockSlot: '7:30',
      });
    }
    if (!recording) {
      items.push({
        id: 'timecopy',
        label: 'TIME-COPY',
        icon: 'pin',
        accent: '#22d3ee',
        active: false,
        clockSlot: '1:30',
      });
    }
  } else if (mode === 'measure') {
    items.push({
      id: 'pin',
      label: isPinned ? 'UNPIN' : 'PIN',
      icon: 'pin',
      accent: isPinned ? '#ef4444' : '#e879f9',
      active: Boolean(isPinned),
      clockSlot: '1:30',
    });
  }
  if (Array.isArray(extraItems) && extraItems.length > 0) {
    for (const item of extraItems) {
      if (item && item.id) items.push(item);
    }
  }
  return items;
}

/**
 * Compute the 3D position and viewer-aligned basis of a tag's upper-corner menu trigger dot.
 * Sits cleanly OUTSIDE the tag's upper-right corner (sideSign = +1) or mirrored upper-left corner
 * (sideSign = -1) so the user's pointing finger never enters the camera->AprilTag line of sight.
 */
export function computeTagMenuTrigger({
  tagCenterL,
  edgeMm = 20,
  viewerPosL = null,
  viewerRightL = null,
  viewerUpL = null,
  sideSign = 1,
  triggerCornerPadM = TAG_RING_MENU_DEFAULTS.triggerCornerPadM,
  triggerFrontOffsetM = TAG_RING_MENU_DEFAULTS.triggerFrontOffsetM,
  flatTableMaxZ = TAG_RING_MENU_DEFAULTS.flatTableMaxZ,
} = {}) {
  const basis = viewBasisAtPointL(tagCenterL, viewerPosL, viewerRightL, viewerUpL);
  const s = sideSign < 0 ? -1 : 1;
  const halfEdgeM = (Number.isFinite(edgeMm) && edgeMm > 0 ? edgeMm : 20) * 0.0005;
  const cornerOffsetM = halfEdgeM + triggerCornerPadM;

  const posL = [
    tagCenterL[0] + basis.screenRight[0] * (s * cornerOffsetM) + basis.screenUp[0] * cornerOffsetM + basis.toEye[0] * triggerFrontOffsetM,
    tagCenterL[1] + basis.screenRight[1] * (s * cornerOffsetM) + basis.screenUp[1] * cornerOffsetM + basis.toEye[1] * triggerFrontOffsetM,
    tagCenterL[2] + basis.screenRight[2] * (s * cornerOffsetM) + basis.screenUp[2] * cornerOffsetM + basis.toEye[2] * triggerFrontOffsetM,
  ];

  // Keep the visible corner dot slightly above the tabletop when the tag lies flat at z ≈ 0.
  if (Math.abs(tagCenterL[2]) < flatTableMaxZ && posL[2] < tagCenterL[2] + 0.006) {
    posL[2] = tagCenterL[2] + 0.006;
  }

  return {
    posL,
    screenRight: basis.screenRight,
    screenUp: basis.screenUp,
    toEye: basis.toEye,
    sideSign: s,
    cornerOffsetM,
  };
}

/**
 * Compute 0..1 approach glow intensity for a tag's visible upper-corner trigger dot.
 * 0 = calm idle dot, 1 = pointing fingertip is right at/inside the trigger cylinder.
 */
export function computeTagTriggerGlow(trigger, probes, {
  suppressedHands = null,
  carryingHand = null,
  triggerGlowRangeM = TAG_RING_MENU_DEFAULTS.triggerGlowRangeM,
  triggerRadiusM = TAG_RING_MENU_DEFAULTS.triggerRadiusM,
  triggerMinDepthM = TAG_RING_MENU_DEFAULTS.triggerMinDepthM,
  triggerMaxDepthM = TAG_RING_MENU_DEFAULTS.triggerMaxDepthM,
} = {}) {
  if (!trigger || !trigger.posL || !probes || !probes.length) return 0;
  let best = 0;
  const tp = trigger.posL;
  const sr = trigger.screenRight;
  const su = trigger.screenUp;
  const te = trigger.toEye;

  for (const pr of probes) {
    if (!pr || !pr.pos) continue;
    if (pr.pointingEligible === false) continue;
    if (suppressedHands && pr.kind === 'hand' && suppressedHands.has(pr.handedness)) continue;
    if (carryingHand && pr.kind === 'hand' && pr.handedness === carryingHand) continue;

    const rx = pr.pos[0] - tp[0];
    const ry = pr.pos[1] - tp[1];
    const rz = pr.pos[2] - tp[2];
    const dz = rx * te[0] + ry * te[1] + rz * te[2];
    if (dz < triggerMinDepthM - 0.03 || dz > triggerMaxDepthM + 0.04) continue;
    const dx = rx * sr[0] + ry * sr[1] + rz * sr[2];
    const dy = rx * su[0] + ry * su[1] + rz * su[2];
    const radial = Math.hypot(dx, dy);
    if (radial >= triggerGlowRangeM) continue;
    const denom = Math.max(1e-4, triggerGlowRangeM - triggerRadiusM);
    const t = Math.max(0, Math.min(1, (triggerGlowRangeM - radial) / denom));
    if (t > best) best = t;
  }
  return best;
}

/**
 * Strict single-focus upper-corner trigger cylinder targeting across all resting tags.
 * Targets the visible dot just outside each tag's upper-right (or mirrored upper-left) corner,
 * keeping the user's pointing finger completely clear of the AprilTag face (zero camera occlusion)
 * while isolating densely spaced tags (e.g. 50 mm strip).
 */
export function selectFocusedTag(candidates, probes, {
  prevHoveredTagId = null,
  reopenLockedTagId = null,
  viewerPosL = null,
  viewerRightL = null,
  viewerUpL = null,
  triggerRadiusM = TAG_RING_MENU_DEFAULTS.triggerRadiusM,
  triggerRadiusHysteresisM = TAG_RING_MENU_DEFAULTS.triggerRadiusHysteresisM,
  triggerMinDepthM = TAG_RING_MENU_DEFAULTS.triggerMinDepthM,
  triggerMaxDepthM = TAG_RING_MENU_DEFAULTS.triggerMaxDepthM,
} = {}) {
  if (!candidates || !candidates.length || !probes || !probes.length) return null;

  let best = null;
  let bestScore = Infinity;

  for (const c of candidates) {
    if (!c || !c.isResting || !c.matrix) continue;
    if (c.tagId === reopenLockedTagId) continue;
    const tagCenterL = [c.matrix[12], c.matrix[13], c.matrix[14]];

    for (const pr of probes) {
      if (!pr || !pr.pos) continue;
      if (pr.pointingEligible === false) continue;
      if (c.suppressedHands && pr.kind === 'hand' && c.suppressedHands.has(pr.handedness)) continue;
      if (c.carryingHand && pr.kind === 'hand' && pr.handedness === c.carryingHand) continue;

      const supCarry = c.carryingHand
        || (c.suppressedHands?.has('right') ? 'right' : (c.suppressedHands?.has('left') ? 'left' : null));
      const sideSign = c.sideSign != null
        ? c.sideSign
        : resolveMenuQuadrantSide({ pointerHand: pr.handedness, carryingHand: supCarry });

      const trigger = c.trigger && c.trigger.sideSign === sideSign
        ? c.trigger
        : computeTagMenuTrigger({
            tagCenterL,
            edgeMm: c.edgeMm,
            viewerPosL,
            viewerRightL,
            viewerUpL,
            sideSign,
          });

      const rx = pr.pos[0] - trigger.posL[0];
      const ry = pr.pos[1] - trigger.posL[1];
      const rz = pr.pos[2] - trigger.posL[2];
      const depth = rx * trigger.toEye[0] + ry * trigger.toEye[1] + rz * trigger.toEye[2];
      if (depth < triggerMinDepthM || depth > triggerMaxDepthM) continue;

      const dx = rx * trigger.screenRight[0] + ry * trigger.screenRight[1] + rz * trigger.screenRight[2];
      const dy = rx * trigger.screenUp[0] + ry * trigger.screenUp[1] + rz * trigger.screenUp[2];
      const radialDist = Math.hypot(dx, dy);
      const maxR = c.tagId === prevHoveredTagId
        ? triggerRadiusM + triggerRadiusHysteresisM
        : triggerRadiusM;
      if (radialDist > maxR) continue;

      // Primary sort by radial distance to the corner trigger dot (small 3 mm hysteresis for current tag).
      const score = radialDist - (c.tagId === prevHoveredTagId ? 0.003 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = {
          tagId: c.tagId,
          probeId: pr.probeId ?? null,
          handedness: pr.handedness ?? null,
          sideSign: trigger.sideSign,
          triggerPosL: trigger.posL,
          radialDist,
          axialN: depth,
          surfaceDist: radialDist,
        };
      }
    }
  }

  return best;
}

/**
 * Compute the 3D handed Quadrant-Fan Bouquet layout:
 * - sideSign = +1 -> ALL buttons strictly in the Top-Right quadrant (+X, +Y)
 * - sideSign = -1 -> ALL buttons mirrored strictly into the Top-Left quadrant (-X, +Y)
 * The tag face and both hands stay completely unobstructed.
 */
export function computeTagRingLayout({
  tagCenterL,
  viewerPosL = null,
  viewerRightL = null,
  viewerUpL = null,
  items = [],
  depth = 0,
  sideSign = 1,
  downOffsetM = TAG_RING_MENU_DEFAULTS.downOffsetM,
  frontOffsetM = TAG_RING_MENU_DEFAULTS.frontOffsetM,
  minTableZ = TAG_RING_MENU_DEFAULTS.minTableZ,
  flatTableMaxZ = TAG_RING_MENU_DEFAULTS.flatTableMaxZ,
  orbitRadiusM = TAG_RING_MENU_DEFAULTS.orbitRadiusM,
  singleOrbitRadiusM = TAG_RING_MENU_DEFAULTS.singleOrbitRadiusM,
  outerRingStepM = TAG_RING_MENU_DEFAULTS.outerRingStepM,
  petalRadiusM = TAG_RING_MENU_DEFAULTS.petalRadiusM,
} = {}) {
  const basis = viewBasisAtPointL(tagCenterL, viewerPosL, viewerRightL, viewerUpL);
  const s = sideSign < 0 ? -1 : 1;

  const ringCenterL = [
    tagCenterL[0] - basis.screenUp[0] * downOffsetM + basis.toEye[0] * frontOffsetM,
    tagCenterL[1] - basis.screenUp[1] * downOffsetM + basis.toEye[1] * frontOffsetM,
    tagCenterL[2] - basis.screenUp[2] * downOffsetM + basis.toEye[2] * frontOffsetM,
  ];

  // Keep bouquet cleanly above the physical tabletop (z = 0) when flat on a table.
  const isNearTable = Math.abs(tagCenterL[2]) < flatTableMaxZ;
  if (isNearTable || ringCenterL[2] < minTableZ) {
    ringCenterL[2] = Math.max(minTableZ, tagCenterL[2] + 0.022);
  }

  // Build full slot list strictly inside the active upper quadrant (+X/+Y for s=+1, -X/+Y for s=-1).
  const entries = items.map((item, index) => ({ key: `item:${index}`, kind: 'item', index, item }));
  if (depth > 0) {
    entries.push({
      key: 'back',
      kind: 'back',
      index: -1,
      item: { id: 'back', label: 'BACK', icon: 'back', accent: '#38bdf8' },
    });
  }

  // Place up to 3 buttons on the primary quadrant arc; overflow buttons fan cleanly onto a second outer arc.
  const primaryCount = Math.min(3, entries.length);
  const primaryAnglesDeg = primaryCount === 1
    ? [45]
    : (primaryCount === 2 ? [72, 20] : [80, 45, 10]);

  const petals = [];
  for (let i = 0; i < entries.length; i++) {
    const ent = entries[i];
    let deg;
    let r;
    if (i < primaryCount) {
      deg = primaryAnglesDeg[i];
      r = entries.length === 1 ? singleOrbitRadiusM : orbitRadiusM;
    } else {
      const overflowCount = entries.length - primaryCount;
      const oi = i - primaryCount;
      const frac = overflowCount === 1 ? 0.5 : oi / (overflowCount - 1);
      deg = 78 - frac * 66;
      r = orbitRadiusM + outerRingStepM;
    }
    const rad = (deg * Math.PI) / 180;
    const ox = s * Math.cos(rad) * r;
    const oy = Math.sin(rad) * r;
    const angle = Math.atan2(oy, ox);
    petals.push({
      key: ent.key,
      kind: ent.kind,
      index: ent.index,
      item: ent.item,
      quadrantDeg: deg,
      angle,
      offset2D: [ox, oy],
      posL: [
        ringCenterL[0] + basis.screenRight[0] * ox + basis.screenUp[0] * oy,
        ringCenterL[1] + basis.screenRight[1] * ox + basis.screenUp[1] * oy,
        ringCenterL[2] + basis.screenRight[2] * ox + basis.screenUp[2] * oy,
      ],
      radiusM: ent.kind === 'back' ? petalRadiusM * 0.92 : petalRadiusM,
    });
  }

  return {
    tagCenterL: tagCenterL.slice(),
    ringCenterL,
    screenRight: basis.screenRight,
    screenUp: basis.screenUp,
    toEye: basis.toEye,
    sideSign: s,
    orbitRadiusM: entries.length === 1 ? singleOrbitRadiusM : orbitRadiusM,
    petalRadiusM,
    petals,
  };
}

/**
 * Hit-test eligible pointing probes against discrete circular petals in the Bouquet Menu.
 * The open center and spaces between petals return `null` (neutral free space!).
 */
export function hitTestTagRing(layout, probes, {
  suppressedHands = null,
  carryingHand = null,
  petalHitPadM = TAG_RING_MENU_DEFAULTS.petalHitPadM,
  menuHoverDepthM = TAG_RING_MENU_DEFAULTS.menuHoverDepthM,
} = {}) {
  if (!layout || !layout.petals || !layout.petals.length || !probes || !probes.length) return null;

  const { ringCenterL, screenRight, screenUp, toEye, petals } = layout;
  let best = null;
  let bestScore = Infinity;

  for (const pr of probes) {
    if (!pr || !pr.pos) continue;
    if (pr.pointingEligible === false) continue;
    if (suppressedHands && pr.kind === 'hand' && suppressedHands.has(pr.handedness)) continue;
    if (carryingHand && pr.kind === 'hand' && pr.handedness === carryingHand) continue;

    const d = [
      pr.pos[0] - ringCenterL[0],
      pr.pos[1] - ringCenterL[1],
      pr.pos[2] - ringCenterL[2],
    ];
    const u = dot3(d, screenRight);
    const v = dot3(d, screenUp);
    const n = dot3(d, toEye);
    const absN = Math.abs(n);
    if (absN > menuHoverDepthM) continue;

    for (const p of petals) {
      const dist2D = Math.hypot(u - p.offset2D[0], v - p.offset2D[1]);
      if (dist2D > p.radiusM + petalHitPadM) continue;
      const score = dist2D + absN * 0.35;
      if (score < bestScore) {
        bestScore = score;
        best = {
          key: p.key,
          kind: p.kind,
          index: p.index,
          item: p.item,
          probeId: pr.probeId ?? null,
          dist2D,
          n,
        };
      }
    }
  }

  return best;
}

/**
 * Advance the Auto-Select Dwell Timer for the currently hovered petal.
 * Returns `{ progress: 0..1, triggered: boolean }`.
 */
export function stepTagRingDwell(state, hit, nowMs, {
  dwellMs = TAG_RING_MENU_DEFAULTS.dwellMs,
  rearmCooldownMs = TAG_RING_MENU_DEFAULTS.rearmCooldownMs,
} = {}) {
  if (!state || !state.open || !hit) {
    if (state) {
      state.hoveredSlotKey = null;
      state.dwellSinceMs = null;
      state.dwellProgress = 0;
    }
    return { progress: 0, triggered: false };
  }

  // Brief grace period right after opening or navigating into a submenu.
  if ((nowMs - state.lastNavAtMs) < rearmCooldownMs) {
    state.hoveredSlotKey = hit.key;
    state.dwellSinceMs = null;
    state.dwellProgress = 0;
    return { progress: 0, triggered: false };
  }

  if (state.hoveredSlotKey !== hit.key || state.dwellSinceMs == null) {
    state.hoveredSlotKey = hit.key;
    state.dwellSinceMs = nowMs;
    state.dwellProgress = 0;
    return { progress: 0, triggered: false };
  }

  const progress = Math.min(1, Math.max(0, (nowMs - state.dwellSinceMs) / Math.max(1, dwellMs)));
  state.dwellProgress = progress;
  if (progress >= 1) {
    state.dwellSinceMs = null;
    state.dwellProgress = 0;
    return { progress: 1, triggered: true };
  }
  return { progress, triggered: false };
}

/**
 * Decide whether a resting tag's optical dropout should be temporarily paused
 * because an interacting hand is near or its Bouquet Menu is open.
 */
export function shouldHoldTagDuringOcclusion({
  nowMs,
  lastOpticalAtMs = 0,
  hasHandNear = false,
  ringOpenForTag = false,
  occlusionHoldMaxMs = TAG_RING_MENU_DEFAULTS.occlusionHoldMaxMs,
} = {}) {
  if (!hasHandNear && !ringOpenForTag) return false;
  if (!Number.isFinite(nowMs) || !Number.isFinite(lastOpticalAtMs) || lastOpticalAtMs <= 0) {
    return false;
  }
  return (nowMs - lastOpticalAtMs) < occlusionHoldMaxMs;
}
