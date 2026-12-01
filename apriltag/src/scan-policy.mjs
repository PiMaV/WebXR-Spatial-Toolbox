// Scan policy taken from the Quest reference `examples/quest.mjs`
// (getSettings, buildScanFocusRois, buildScanPriorRois, focusScheduler.reportObservation).
// The library owns the temporal state. The application keeps the XR session and the render loop.
import {createFocusScheduler} from './focus-scheduler.mjs';
import {projectPriorRois} from './detector.mjs';
import {poseAt} from './runtime.mjs';

const WIDE = Object.freeze({
  mode:'wide', rois:undefined, tagIds:[], activeTagIds:[], searchingTagIds:[],
  speedFirst:false, isBackgroundSweep:false, sweepDecimate:2,
});

function wide(skipReason){
  return {...WIDE, skipReason};
}

function posOf(matrix){
  return matrix ? [matrix[12], matrix[13], matrix[14]] : null;
}

/**
 * Stateful focused-tracking policy.
 * `settings` is the next camera frame. `noteObservation` closes the cycle.
 */
export function createScanPolicy(){
  const focusScheduler=createFocusScheduler();
  const tracks=new Map();
  let recentFocusDetectMs=15;
  let scanPulseCounter=0;
  let focusIds=new Set();
  let lastPlan=wide('inactive');

  function reset(){
    focusScheduler.reset();
    tracks.clear();
    recentFocusDetectMs=15;
    scanPulseCounter=0;
    focusIds=new Set();
    lastPlan=wide('inactive');
  }

  function noteMeasurement(tag, nowMs=tag?.measuredAtMs){
    if(!tag || !Number.isInteger(tag.tagId) || !tag.poseL) return;
    const prev=tracks.get(tag.tagId);
    tracks.set(tag.tagId, {
      tagId:tag.tagId,
      poseL:tag.poseL,
      predictedPoseL:tag.predictedPoseL ?? prev?.predictedPoseL ?? null,
      visible:tag.visible !== false,
      moving:tag.moving !== false,
      settling:Boolean(tag.settling),
      locked:Boolean(tag.locked),
      handCoupled:Boolean(tag.handCoupled ?? prev?.handCoupled),
      recording:Boolean(tag.recording ?? prev?.recording),
      nearHand:Boolean(tag.nearHand ?? prev?.nearHand),
      lastOpticalAtMs:Number.isFinite(nowMs) ? nowMs : (prev?.lastOpticalAtMs ?? 0),
      apparentEdgePx:Number.isFinite(tag.apparentEdgePx) ? tag.apparentEdgePx : (prev?.apparentEdgePx ?? 0),
      speedMps:Number.isFinite(tag.speedMps) ? tag.speedMps : (prev?.speedMps ?? 0),
      stillDurationMs:Number.isFinite(tag.stillDurationMs) ? tag.stillDurationMs : 0,
      releaseBoost:Boolean(tag.releaseBoost),
      displayPoseL:tag.displayPoseL ?? tag.poseL,
    });
  }

  function hint(tagId, fields){
    if(!Number.isInteger(tagId) || !fields) return;
    const prev=tracks.get(tagId) || {tagId, visible:false, moving:false, lastOpticalAtMs:0, apparentEdgePx:0, speedMps:0, stillDurationMs:0};
    tracks.set(tagId, {...prev, ...fields, tagId});
  }

  function replaceTargets(targets){
    tracks.clear();
    if(!Array.isArray(targets)) return;
    for(const target of targets){
      if(!target || !Number.isInteger(target.tagId)) continue;
      tracks.set(target.tagId, {
        visible:true,
        moving:false,
        settling:false,
        locked:false,
        handCoupled:false,
        recording:false,
        nearHand:false,
        lastOpticalAtMs:0,
        apparentEdgePx:0,
        speedMps:0,
        stillDurationMs:0,
        releaseBoost:false,
        ...target,
      });
    }
  }

  function hasActive(nowMs){
    for(const entry of tracks.values()){
      const hot=entry.handCoupled || entry.recording || entry.moving;
      const fresh=entry.handCoupled || entry.recording || (nowMs - (entry.lastOpticalAtMs || 0)) <= 2500;
      if(hot && fresh) return true;
    }
    return false;
  }

  function candidates(nowMs){
    const list=[];
    for(const entry of tracks.values()){
      const freshOptical=entry.lastOpticalAtMs > 0 && (nowMs - entry.lastOpticalAtMs) <= 1800;
      if(!entry.visible && !(entry.displayPoseL && freshOptical) && !(entry.poseL && freshOptical)) continue;
      const baseMat=entry.displayPoseL || entry.poseL || entry.predictedPoseL;
      if(!baseMat) continue;
      const predicted=entry.predictedPoseL;
      const pos=predicted ? posOf(predicted) : posOf(baseMat);
      if(!pos) continue;
      const releaseBoost=Boolean(entry.releaseBoost);
      const spd=Math.max(entry.speedMps || 0, releaseBoost ? 0.35 : 0);
      const baseHalfPx=Math.round((entry.apparentEdgePx || 44) * 1.9 + Math.min(115, spd * 130));
      const halfPx=Math.min(220, Math.max(releaseBoost ? 140 : 96, baseHalfPx + (releaseBoost ? 40 : 0)));
      list.push({
        tagId:entry.tagId,
        pos,
        halfPx,
        minDistM:0.10,
        maxDistM:entry.farMode ? 2.50 : 1.85,
        recording:Boolean(entry.recording),
        handCoupled:Boolean(entry.handCoupled),
        moving:Boolean(entry.moving),
        settling:Boolean(entry.settling),
        nearHand:Boolean(entry.nearHand),
        locked:Boolean(entry.locked),
        stillDurationMs:entry.stillDurationMs || 0,
        lastOpticalAtMs:entry.lastOpticalAtMs || 0,
        speedMps:spd,
        apparentEdgePx:entry.apparentEdgePx || 0,
      });
    }
    return list;
  }

  function latestPose(history){
    if(!Array.isArray(history)) return null;
    for(let i=history.length - 1; i >= Math.max(0, history.length - 8); i--){
      const row=history[i];
      if(row && !row.emulatedPosition && row.worldFromAnchor && row.worldFromViewer) return row;
    }
    return null;
  }

  function priorRois({latest, profile, K, farMode, tier, nowMs, headAngDegPerSec, extraPriorPoints}){
    const steadyBoost=tier !== 'fluid' && !hasActive(nowMs);
    const maxPriorDist=farMode ? 3.2 : (steadyBoost ? 2.4 : 1.85);
    const pointsL=[];
    const locked=[];
    for(const entry of tracks.values()){
      if(!entry.visible) continue;
      const mat=entry.displayPoseL || entry.poseL;
      const pos=posOf(mat);
      if(!pos) continue;
      if(entry.handCoupled || entry.recording || !entry.locked){
        pointsL.push({pos, halfPx:68, minDistM:0.12, maxDistM:maxPriorDist});
      }else{
        locked.push({pos, halfPx:52, minDistM:0.40, maxDistM:maxPriorDist});
      }
    }
    if(Array.isArray(extraPriorPoints)){
      for(const point of extraPriorPoints){
        if(point?.pos) pointsL.push(point);
      }
    }
    for(const item of locked) pointsL.push(item);
    let rois=[];
    if(latest && pointsL.length){
      rois=projectPriorRois({
        pointsL,
        worldFromAnchor:latest.worldFromAnchor,
        worldFromViewer:latest.worldFromViewer,
        viewerFromCameraGL:profile.viewerFromCameraGL,
        K,
        width:K.width,
        height:K.height,
        maxRois:4,
      }) || [];
    }
    if((headAngDegPerSec || 0) < 22 && (scanPulseCounter % 4 === 3) && K){
      rois.push([
        Math.max(0, Math.round(K.cx - 220)),
        Math.max(0, Math.round(K.cy - 180)),
        Math.min(K.width, Math.round(K.cx + 220)),
        Math.min(K.height, Math.round(K.cy + 180)),
      ]);
    }
    return rois.length ? rois : undefined;
  }

  function noteObservation({observation, sample, nowMs, headAngDegPerSec=0, scanning=false}={}){
    if(!scanning){
      focusScheduler.reset();
      recentFocusDetectMs=15;
      scanPulseCounter=0;
      if(focusIds.size) focusIds=new Set();
      return focusIds;
    }
    const seenRawIds=new Set((observation?.unassignedDetections || []).map(d => d.id).filter(id => Number.isInteger(id)));
    const sampleFocusTagIds=Array.isArray(sample?.settings?.focusTagIds) ? sample.settings.focusTagIds : [];
    const sampleFocusMode=sample?.settings?.focusMode ?? 'wide';
    const isFocusFrame=(sample?.focusRoiCount ?? 0) > 0;
    const isBackgroundSweep=Boolean(sample?.settings?.focusIsBackgroundSweep);
    const focusHit=Boolean(sample?.focusHit);
    if(isFocusFrame && focusHit && Number.isFinite(sample?.detectMs)){
      recentFocusDetectMs=recentFocusDetectMs * 0.65 + sample.detectMs * 0.35;
    }
    focusScheduler.reportObservation({
      seenIds:seenRawIds,
      focusTagIds:sampleFocusTagIds,
      isFocusFrame,
      isBackgroundSweep,
      focusHit,
      nowMs,
    });
    let next;
    if(sampleFocusMode === 'wide') next=new Set();
    else if(isFocusFrame && focusHit) next=new Set(sampleFocusTagIds.filter(id => seenRawIds.has(id)));
    else if(isBackgroundSweep) next=new Set(sampleFocusTagIds.filter(id => seenRawIds.has(id) || focusIds.has(id)));
    else next=new Set();
    focusIds=next;
    if(!isFocusFrame && headAngDegPerSec < 22) scanPulseCounter++;
    else if(headAngDegPerSec >= 22) scanPulseCounter=0;
    return focusIds;
  }

  function settings({
    stage='scan',
    profile=null,
    rigTagIds=null,
    history=null,
    nowMs=0,
    xrTimeMs=null,
    quality=null,
    fastScan=true,
    recordAll=false,
    captureProfile='balanced',
    headAngDegPerSec=0,
    extraPriorPoints=null,
    cameraModel=null,
  }={}){
    const q=quality || {longRangeActive:false, tier:'fluid', scanDecimate:2, scanMaxHz:12, detectMode:'two-stage'};
    if(stage === 'calibrating'){
      lastPlan=wide('calibrating');
      return {decimate:1, maxHz:8, detectMode:'two-stage', trackRefIds:rigTagIds, solveUnassigned:false, ...decisionFields(lastPlan)};
    }
    if(stage === 'locking'){
      lastPlan=wide('locking');
      return {decimate:1, maxHz:8, detectMode:'two-stage', trackRefIds:null, solveUnassigned:Boolean(profile), ...decisionFields(lastPlan)};
    }
    const fast=stage === 'scan' && fastScan !== false;
    if(!fast){
      focusScheduler.reset();
      scanPulseCounter=0;
      if(focusIds.size) focusIds=new Set();
      lastPlan=wide('fast-off');
      return rates(lastPlan, {fast:false, activeMoving:false, quality:q, profile});
    }
    const K=cameraModel || null;
    const latest=latestPose(history);
    const farMode=Boolean(q.longRangeActive);
    for(const entry of tracks.values()) entry.farMode=farMode;
    let plan;
    if(!profile?.viewerFromCameraGL) plan=wide('inactive');
    else if(!K) plan=wide('no-camera');
    else if(!latest) plan=wide('no-xr-pose');
    else{
      const tRoi=Number.isFinite(xrTimeMs) ? xrTimeMs + (profile.timeOffsetMs ?? -45) : null;
      let interpolated=null;
      if(tRoi != null){
        try{ interpolated=poseAt(history, tRoi); }catch{ interpolated=null; }
      }
      const viewerAtRoi=interpolated || latest.worldFromViewer;
      plan=focusScheduler.plan({
        candidates:candidates(nowMs).map(c => ({...c, maxDistM:farMode ? 2.50 : 1.85})),
        worldFromAnchor:latest.worldFromAnchor,
        worldFromViewer:viewerAtRoi,
        viewerFromCameraGL:profile.viewerFromCameraGL,
        K,
        width:K.width,
        height:K.height,
        nowMs,
        farMode,
        recentDetectMs:recentFocusDetectMs,
        maxForegroundTags:null,
      });
    }
    lastPlan=plan;
    const activeMoving=hasActive(nowMs);
    const focusRois=plan.rois;
    const prior=!focusRois && !plan.isBackgroundSweep && !activeMoving && K && profile?.viewerFromCameraGL
      ? priorRois({latest, profile, K, farMode, tier:q.tier, nowMs, headAngDegPerSec, extraPriorPoints})
      : undefined;
    return rates(plan, {fast:true, activeMoving, quality:q, profile, priorRois:prior, uncapped:captureProfile === 'max'});
  }

  function rates(plan, {fast, activeMoving, quality, profile, priorRois:prior, uncapped=false}){
    const focusRois=plan.rois;
    const decimate=focusRois ? 2 : (plan.isBackgroundSweep ? plan.sweepDecimate : (plan.skipReason === 'crowd-wide' ? 2 : (activeMoving ? 3 : (fast ? quality.scanDecimate : 1))));
    const maxHz=focusRois ? 60 : (plan.isBackgroundSweep ? 60 : (activeMoving ? 30 : (fast ? Math.max(12, quality.scanMaxHz) : 5)));
    const submitHz=uncapped ? 0 : maxHz; // 0 = unlimited submit ceiling (captureProfile 'max')
    const focusMinTagEdgePx=focusRois && Number.isFinite(plan.minTagEdgePx) ? plan.minTagEdgePx : undefined;
    return {
      decimate,
      maxHz:submitHz,
      detectMode:fast ? quality.detectMode : 'full',
      trackRefIds:null,
      solveUnassigned:Boolean(profile),
      priorRois:prior,
      focusRois,
      ...(focusRois ? {focusSpeedFirst:plan.speedFirst, focusFallbackDecimate:3, ...(focusMinTagEdgePx !== undefined ? {focusMinTagEdgePx} : null)} : null),
      ...decisionFields(plan),
    };
  }

  function decisionFields(plan){
    return {
      focusMode:plan.mode,
      focusIsBackgroundSweep:Boolean(plan.isBackgroundSweep),
      focusSearchingTagIds:plan.searchingTagIds || [],
      focusTagIds:plan.tagIds || [],
      focusActiveTagIds:plan.activeTagIds || [],
      focusSkipReason:plan.skipReason ?? null,
      mode:plan.mode,
      skipReason:plan.skipReason ?? null,
      isBackgroundSweep:Boolean(plan.isBackgroundSweep),
      sweepDecimate:plan.sweepDecimate,
    };
  }

  return {reset, noteMeasurement, noteObservation, hint, replaceTargets, hasActive, focusIds:() => new Set(focusIds), decision:() => lastPlan, settings};
}
