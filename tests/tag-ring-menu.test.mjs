import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TAG_RING_MENU_DEFAULTS,
  resolveMenuQuadrantSide,
  computeTagMenuTrigger,
  computeTagTriggerGlow,
  isHandPointingForMenu,
  createTagRingMenuState,
  openTagRingMenu,
  closeTagRingMenu,
  enterTagRingSubmenu,
  stepBackTagRingMenu,
  resolveTagRingLevel,
  buildTagRingItems,
  selectFocusedTag,
  computeTagRingLayout,
  hitTestTagRing,
  stepTagRingDwell,
  shouldHoldTagDuringOcclusion,
} from '../src/tag-ring-menu.mjs';

function flatTagMatrix(tx = 0.2, ty = 0.1, tz = 0) {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    tx, ty, tz, 1,
  ];
}

test('isHandPointingForMenu accepts extended pointing hand and rejects sheet-grasping/pinching hands', () => {
  // Clean extended index finger pointing forward, thumb relaxed away
  const pointing = {
    wrist: [0, 0, 0],
    indexProximal: [0, 0.08, 0],
    indexTip: [0, 0.155, 0],
    thumbTip: [0.055, 0.08, 0],
    middleTip: [0.02, 0.06, -0.02],
  };
  assert.equal(isHandPointingForMenu(pointing), true);

  // Thumb + index pinching a sheet of paper -> suppressed
  const pinchingIndex = {
    ...pointing,
    thumbTip: [0.01, 0.15, 0],
  };
  assert.equal(isHandPointingForMenu(pinchingIndex), false);

  // Thumb + middle pinching a sheet (even when Quest mis-tracks middle as index!) -> suppressed
  const pinchingMiddle = {
    ...pointing,
    thumbTip: [0.025, 0.07, -0.01],
    middleTip: [0.020, 0.06, -0.02],
  };
  assert.equal(isHandPointingForMenu(pinchingMiddle), false);

  // Curled/grasping index finger -> suppressed
  const curled = {
    wrist: [0, 0, 0],
    indexProximal: [0, 0.08, 0],
    indexTip: [0, 0.095, -0.02],
    thumbTip: [0.06, 0.08, 0],
    middleTip: [0.02, 0.07, -0.03],
  };
  assert.equal(isHandPointingForMenu(curled), false);

  // Controller (no joint data) -> allowed
  assert.equal(isHandPointingForMenu(null), true);
});

test('selectFocusedTag targets the visible upper-corner trigger dot outside the AprilTag face (zero occlusion + 50 mm strip isolation)', () => {
  // Viewer looking straight at vertical strip tags along +Y (screenRight=+X, screenUp=+Z, toEye=-Y)
  const viewOpts = {
    viewerPosL: [0.15, -0.35, 0.35],
    viewerRightL: [1, 0, 0],
    viewerUpL: [0, 0, 1],
  };
  // Three 20 mm tags spaced 50 mm apart on a strip (x = 0.10, 0.15, 0.20)
  const candidates = [
    { tagId: 301, isResting: true, edgeMm: 20, matrix: flatTagMatrix(0.10, 0.10, 0.35) },
    { tagId: 302, isResting: true, edgeMm: 20, matrix: flatTagMatrix(0.15, 0.10, 0.35) },
    { tagId: 303, isResting: true, edgeMm: 20, matrix: flatTagMatrix(0.20, 0.10, 0.35) },
  ];

  // Verify upper-right corner trigger sits 15 mm outside tag 302 (+X, +Z) and mirrors to -X for sideSign=-1
  const tr302 = computeTagMenuTrigger({ tagCenterL: [0.15, 0.10, 0.35], edgeMm: 20, ...viewOpts, sideSign: 1 });
  assert.ok(tr302.posL[0] > 0.15 + 0.013 && tr302.posL[2] > 0.35 + 0.013);
  const tl302 = computeTagMenuTrigger({ tagCenterL: [0.15, 0.10, 0.35], edgeMm: 20, ...viewOpts, sideSign: -1 });
  assert.ok(tl302.posL[0] < 0.15 - 0.013 && tl302.posL[2] > 0.35 + 0.013);

  // Fingertip directly over the AprilTag CENTER does NOT trigger (keeps camera->tag line of sight clear!)
  assert.equal(
    selectFocusedTag(candidates, [{ probeId: 'hand:right', kind: 'hand', handedness: 'right', pos: [0.15, 0.06, 0.35], pointingEligible: true }], viewOpts),
    null,
  );

  // Fingertip 40 mm in front of tag 302's upper-right corner trigger -> selects ONLY tag 302
  const probeAt302Corner = [{
    probeId: 'hand:right',
    kind: 'hand',
    handedness: 'right',
    pos: [tr302.posL[0], tr302.posL[1] - 0.04, tr302.posL[2]],
    pointingEligible: true,
  }];
  const focused = selectFocusedTag(candidates, probeAt302Corner, viewOpts);
  assert.ok(focused);
  assert.equal(focused.tagId, 302);
  assert.equal(focused.sideSign, 1);

  // Approach glow ramps smoothly from 0 (far) -> intermediate (~4 cm away) -> 1 (at trigger)
  assert.equal(computeTagTriggerGlow(tr302, [{ probeId: 'hand:right', kind: 'hand', handedness: 'right', pos: [0.35, 0.06, 0.35], pointingEligible: true }]), 0);
  const midGlow = computeTagTriggerGlow(tr302, [{ probeId: 'hand:right', kind: 'hand', handedness: 'right', pos: [tr302.posL[0] + 0.035, tr302.posL[1] - 0.02, tr302.posL[2]], pointingEligible: true }]);
  assert.ok(midGlow > 0.3 && midGlow < 0.8);
  assert.equal(computeTagTriggerGlow(tr302, probeAt302Corner), 1);

  // Too far in front of corner trigger (> 75 mm along toEye) -> null
  assert.equal(
    selectFocusedTag(candidates, [{ probeId: 'hand:right', kind: 'hand', handedness: 'right', pos: [tr302.posL[0], tr302.posL[1] - 0.11, tr302.posL[2]], pointingEligible: true }], viewOpts),
    null,
  );

  // Non-pointing (grasping) hand -> ignored
  assert.equal(
    selectFocusedTag(candidates, [{ probeId: 'hand:left', kind: 'hand', handedness: 'left', pos: [tl302.posL[0], tl302.posL[1] - 0.02, tl302.posL[2]], pointingEligible: false }], viewOpts),
    null,
  );

  // Sheet-level suppressed hand -> ignored for all sibling tags on the held sheet; opposite hand triggers cleanly
  const sheetCandidates = [
    { tagId: 302, isResting: true, edgeMm: 20, matrix: flatTagMatrix(0.15, 0.10, 0.35), suppressedHands: new Set(['left']) },
  ];
  assert.equal(
    selectFocusedTag(sheetCandidates, [{ probeId: 'hand:left', kind: 'hand', handedness: 'left', pos: [tr302.posL[0], tr302.posL[1] - 0.02, tr302.posL[2]], pointingEligible: true }], viewOpts),
    null,
  );
  const opp = selectFocusedTag(sheetCandidates, probeAt302Corner, viewOpts);
  assert.ok(opp);
  assert.equal(opp.tagId, 302);

  // Reopen-locked tag is skipped until hand pulls away
  assert.equal(selectFocusedTag(candidates, probeAt302Corner, { ...viewOpts, reopenLockedTagId: 302 }), null);
});

test('resolveMenuQuadrantSide picks Top-Right (+1) for left-held/right-pointed and mirrors to Top-Left (-1) for right-held/left-pointed', () => {
  assert.equal(resolveMenuQuadrantSide({ carryingHand: 'left', pointerHand: 'right' }), 1);
  assert.equal(resolveMenuQuadrantSide({ carryingHand: 'right', pointerHand: 'left' }), -1);
  assert.equal(resolveMenuQuadrantSide({ carryingHand: 'right', pointerHand: 'right' }), -1);
  assert.equal(resolveMenuQuadrantSide({ carryingHand: null, pointerHand: 'right' }), 1);
  assert.equal(resolveMenuQuadrantSide({ carryingHand: null, pointerHand: 'left' }), -1);
  assert.equal(resolveMenuQuadrantSide({}), 1);
});

test('computeTagRingLayout places ALL buttons strictly in the Top-Right (+X,+Y) quadrant and mirrors cleanly to Top-Left (-X,+Y)', () => {
  // 1. Flat tabletop tag at z = 0: stays clear above tabletop (z >= minTableZ).
  const items2 = buildTagRingItems({ mode: 'scan', recording: false, recordAllActive: false });
  const layoutTR = computeTagRingLayout({
    tagCenterL: [0.2, 0.1, 0.0],
    viewerPosL: [0.2, -0.35, 0.45],
    viewerRightL: [1, 0, 0],
    viewerUpL: [0, 0.7071, 0.7071],
    items: items2,
    depth: 0,
    sideSign: 1,
  });

  assert.ok(layoutTR.ringCenterL[2] >= TAG_RING_MENU_DEFAULTS.minTableZ - 1e-9);
  assert.equal(layoutTR.sideSign, 1);
  assert.equal(layoutTR.petals.length, 2);
  // Both Record (72°) and Time-Copy (20°) sit strictly inside Top-Right (+X, +Y) with clean gap!
  assert.equal(layoutTR.petals[0].quadrantDeg, 72);
  assert.equal(layoutTR.petals[1].quadrantDeg, 20);
  for (const p of layoutTR.petals) {
    assert.ok(p.offset2D[0] > 0 && p.offset2D[1] > 0, `expected Top-Right (+X,+Y), got ${p.offset2D}`);
  }
  const gapM = Math.hypot(
    layoutTR.petals[0].offset2D[0] - layoutTR.petals[1].offset2D[0],
    layoutTR.petals[0].offset2D[1] - layoutTR.petals[1].offset2D[1],
  ) - (layoutTR.petals[0].radiusM + layoutTR.petals[1].radiusM);
  assert.ok(gapM > 0.010, `expected >10 mm clear gap between petals, got ${gapM}`);

  // 2. Mirrored Top-Left (-X, +Y) for right-hand holding / left-hand pointing
  const layoutTL = computeTagRingLayout({
    tagCenterL: [0.2, 0.1, 0.3],
    viewerPosL: [0.2, -0.3, 0.3],
    viewerRightL: [1, 0, 0],
    viewerUpL: [0, 0, 1],
    items: items2,
    depth: 0,
    sideSign: -1,
  });
  assert.equal(layoutTL.sideSign, -1);
  for (const p of layoutTL.petals) {
    assert.ok(p.offset2D[0] < 0 && p.offset2D[1] > 0, `expected Top-Left (-X,+Y), got ${p.offset2D}`);
  }

  // 3. 3 items + overflow 4th item stay strictly in Top-Right (4th fans onto outer concentric arc)
  const items4 = buildTagRingItems({
    mode: 'scan',
    extraItems: [
      { id: 'role', label: 'ROLE', icon: 'more', children: [{ id: 'fog', label: 'FOG', icon: 'fog' }] },
      { id: 'extra', label: 'EXTRA', icon: 'more' },
    ],
  });
  const layout4 = computeTagRingLayout({
    tagCenterL: [0.2, 0.1, 0.3],
    viewerPosL: [0.2, -0.3, 0.3],
    viewerRightL: [1, 0, 0],
    viewerUpL: [0, 0, 1],
    items: items4,
    depth: 0,
    sideSign: 1,
  });
  assert.equal(layout4.petals.length, 4);
  for (const p of layout4.petals) {
    assert.ok(p.offset2D[0] > 0 && p.offset2D[1] > 0);
  }
  const outerDist = Math.hypot(layout4.petals[3].offset2D[0], layout4.petals[3].offset2D[1]);
  assert.ok(Math.abs(outerDist - (TAG_RING_MENU_DEFAULTS.orbitRadiusM + TAG_RING_MENU_DEFAULTS.outerRingStepM)) < 1e-6);

  // 4. MEASURE mode builds single PIN / UNPIN button at 45° in the active quadrant (closer singleOrbitRadiusM)
  const mUnpinned = buildTagRingItems({ mode: 'measure', isPinned: false });
  assert.equal(mUnpinned.length, 1);
  assert.equal(mUnpinned[0].id, 'pin');
  assert.equal(mUnpinned[0].label, 'PIN');
  const layoutM = computeTagRingLayout({
    tagCenterL: [0.2, 0.1, 0.3],
    viewerPosL: [0.2, -0.3, 0.3],
    viewerRightL: [1, 0, 0],
    viewerUpL: [0, 0, 1],
    items: mUnpinned,
    depth: 0,
    sideSign: 1,
  });
  assert.equal(layoutM.petals[0].quadrantDeg, 45);
  assert.ok(layoutM.petals[0].offset2D[0] > 0.020 && layoutM.petals[0].offset2D[1] > 0.020);
  const mPinned = buildTagRingItems({ mode: 'measure', isPinned: true });
  assert.equal(mPinned[0].label, 'UNPIN');
  assert.equal(mPinned[0].active, true);

  // 5. Level 2+ adds a dedicated Back petal inside the same upper quadrant
  const layoutSub = computeTagRingLayout({
    tagCenterL: [0.2, 0.1, 0.3],
    viewerPosL: [0.2, -0.3, 0.3],
    viewerRightL: [1, 0, 0],
    viewerUpL: [0, 0, 1],
    items: [{ id: 'fog', label: 'FOG', icon: 'fog' }],
    depth: 1,
    sideSign: 1,
  });
  const backPetal = layoutSub.petals.find((p) => p.kind === 'back');
  assert.ok(backPetal);
  assert.ok(backPetal.offset2D[0] > 0 && backPetal.offset2D[1] > 0);
});

test('hitTestTagRing keeps center, Bottom-Left & Bottom-Right completely free and resolves Top-Right quadrant petals accurately', () => {
  const items = buildTagRingItems({ mode: 'scan' });
  const layout = computeTagRingLayout({
    tagCenterL: [0.2, 0.1, 0.3],
    viewerPosL: [0.2, -0.3, 0.3],
    viewerRightL: [1, 0, 0],
    viewerUpL: [0, 0, 1],
    items,
    depth: 0,
    sideSign: 1,
  });
  const c = layout.ringCenterL;
  const r = TAG_RING_MENU_DEFAULTS.orbitRadiusM;
  const rad72 = (72 * Math.PI) / 180;
  const rad20 = (20 * Math.PI) / 180;

  // Open center, Bottom-Left (holding hand), and Bottom-Right (approaching hand) all return null!
  assert.equal(
    hitTestTagRing(layout, [{ probeId: 'hand:right', kind: 'hand', handedness: 'right', pos: [c[0], c[1], c[2]], pointingEligible: true }]),
    null,
  );
  assert.equal(
    hitTestTagRing(layout, [{ probeId: 'hand:right', kind: 'hand', handedness: 'right', pos: [c[0] - 0.03, c[1], c[2] - 0.03], pointingEligible: true }]),
    null,
  );
  assert.equal(
    hitTestTagRing(layout, [{ probeId: 'hand:right', kind: 'hand', handedness: 'right', pos: [c[0] + 0.03, c[1], c[2] - 0.03], pointingEligible: true }]),
    null,
  );

  // Slide into Top-Right 72° (Record) — also tolerates ±5.5 cm depth along menu normal
  const recHit = hitTestTagRing(layout, [{
    probeId: 'hand:right',
    kind: 'hand',
    handedness: 'right',
    pos: [c[0] + Math.cos(rad72) * r, c[1] - 0.055, c[2] + Math.sin(rad72) * r],
    pointingEligible: true,
  }]);
  assert.ok(recHit);
  assert.equal(recHit.item.id, 'record');

  // Slide into Top-Right 20° (Time-Copy)
  const pinHit = hitTestTagRing(layout, [{
    probeId: 'hand:right',
    kind: 'hand',
    handedness: 'right',
    pos: [c[0] + Math.cos(rad20) * r, c[1], c[2] + Math.sin(rad20) * r],
    pointingEligible: true,
  }]);
  assert.ok(pinHit);
  assert.equal(pinHit.item.id, 'timecopy');
});

test('stepTagRingDwell enforces grace cooldown, fills smoothly over 400 ms, and cancels when sliding out', () => {
  const state = createTagRingMenuState();
  openTagRingMenu(state, { tagId: 301, mode: 'scan', anchorPosL: [0.2, 0.1, 0], nowMs: 1000 });
  const hit = { key: 'item:0', kind: 'item', index: 0, item: { id: 'record' } };

  // During 240 ms open grace period -> progress stays 0
  assert.deepEqual(stepTagRingDwell(state, hit, 1150), { progress: 0, triggered: false });

  // After grace period -> dwell begins
  assert.deepEqual(stepTagRingDwell(state, hit, 1300), { progress: 0, triggered: false });
  const mid = stepTagRingDwell(state, hit, 1500);
  assert.ok(mid.progress > 0.45 && mid.progress < 0.55);
  assert.equal(mid.triggered, false);

  // Slide out into open center -> immediately cancels
  assert.deepEqual(stepTagRingDwell(state, null, 1550), { progress: 0, triggered: false });

  // Re-enter and dwell full 400 ms -> triggers!
  stepTagRingDwell(state, hit, 1600);
  const done = stepTagRingDwell(state, hit, 2000);
  assert.equal(done.progress, 1);
  assert.equal(done.triggered, true);
});

test('tree navigation and occlusion hold work cleanly', () => {
  const extraTree = [
    {
      id: 'role',
      label: 'ROLE',
      icon: 'more',
      clockSlot: '12',
      children: [{ id: 'fog', label: 'FOG', icon: 'fog' }],
    },
  ];
  const root = buildTagRingItems({ mode: 'scan', extraItems: extraTree });
  const state = createTagRingMenuState();
  openTagRingMenu(state, { tagId: 301, mode: 'scan', anchorPosL: [0.2, 0.1, 0], nowMs: 1000 });
  enterTagRingSubmenu(state, 'role', 1200);
  const lvl = resolveTagRingLevel(root, state.path);
  assert.equal(lvl.depth, 1);
  assert.equal(lvl.items[0].id, 'fog');
  assert.equal(stepBackTagRingMenu(state, 1500), true);
  assert.equal(state.path.length, 0);
  closeTagRingMenu(state, { lockReopenTagId: 301 });
  assert.equal(state.reopenLockedTagId, 301);

  assert.equal(
    shouldHoldTagDuringOcclusion({ nowMs: 3000, lastOpticalAtMs: 1000, hasHandNear: true, ringOpenForTag: false }),
    true,
  );
  assert.equal(
    shouldHoldTagDuringOcclusion({ nowMs: 3000, lastOpticalAtMs: 1000, hasHandNear: false, ringOpenForTag: false }),
    false,
  );
});
