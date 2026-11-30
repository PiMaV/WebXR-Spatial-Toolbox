// Metric pose of a tag in the L frame.
// Extracted from examples/quest.mjs (Quest3-WebXR-AprilTag v1.9.0): resolveUnassignedTagPose
// and the scan-gate block inside observeExtraTags. Display prediction, hand-coupling
// rendering, trails, and the forcefield stay in the application.
import {solveSingleTagPose} from './rig.mjs';
import {cvToGL,inverse,product} from './runtime.mjs';
import {
  CARRIED_MOTION_GATE_DEFAULTS,
  createDampedAnchorCorrection,
  evaluateMotionGate,
  resolveCameraInL,
  viewerVelocityAt,
} from './motion-guard.mjs';

export const LIVE_DROPOUT_MS=950;
export const LIVE_DROPOUT_RECORDING_MS=1200;

/** M.E.S.S. generic IDs: hundreds digit selects the size class, x00–x49 have no fixed role. */
export const isGenericTagId=id=>Number.isInteger(id)&&id>=100&&id<500&&(id%100)<50;

/** Head-motion limits used by the Quest scan loop (overrides MOTION_GATE_DEFAULTS). */
export const QUEST_SCAN_STATIC_LIMITS=Object.freeze({
  xrSteadyAngDegPerSec:15,
  xrMaxAngDegPerSec:48,
  xrSteadyLinMPerSec:0.14,
  xrMaxLinMPerSec:0.48,
  opticalSteadyAngDegPerSec:18,
  opticalMaxAngDegPerSec:50,
  opticalSteadyLinMPerSec:0.18,
  opticalMaxLinMPerSec:0.50,
});

/**
 * Acceptance gates for one detection. The numeric expression matches observeExtraTags
 * in the Quest 3 reference application.
 */
export function questScanGateOptions({
  farMode=false,
  steadyBoost=false,
  relaxFocusGates=false,
  generic=false,
  perimeter=false,
  staticConfidence=1,
  carriedConfidence=1,
}={}){
  const staticMaxRms=1.45+0.55*staticConfidence;
  const carriedMaxRms=1.45+0.55*Math.max(staticConfidence,carriedConfidence);
  const perimeterMaxRms=Math.min(2.2,staticMaxRms+0.25);
  if(perimeter){
    return {
      minEdgePx:farMode?8:(steadyBoost?8.5:9),
      minAreaPx:farMode?64:72,
      maxRmsPx:perimeterMaxRms,
      minCosView:0.22,
      maxDepthM:farMode?3.2:(steadyBoost?2.6:2.2),
      scaleRmsFactor:0.08,
    };
  }
  return {
    minEdgePx:farMode?9:(steadyBoost?10:11),
    minAreaPx:farMode?80:(steadyBoost?92:110),
    maxRmsPx:relaxFocusGates?Math.max(carriedMaxRms,2.8):(generic?carriedMaxRms:staticMaxRms),
    minCosView:relaxFocusGates?0.22:0.30,
    maxDepthM:farMode?3.5:(steadyBoost?2.6:1.95),
    scaleRmsFactor:relaxFocusGates?0.11:0.055,
    softFallbackMaxRms:relaxFocusGates?2.4:0.55,
  };
}

export function resolveUnassignedTagPose(raw,K,{minEdgePx=10,minAreaPx=100,maxRmsPx=1.5,minCosView=0,maxDepthM=Infinity,scaleRmsFactor=0,softFallbackMaxRms=0.55}={}){
  const capRms=scaleRmsFactor>0?Math.min(maxRmsPx,Math.max(0.50,minEdgePx*scaleRmsFactor)):maxRmsPx;
  const effMaxRms=raw.softFallback?Math.min(capRms,softFallbackMaxRms):capRms;
  if(raw.pose&&Number.isFinite(raw.rmsPx)&&Number.isFinite(raw.minEdgePx)&&Number.isFinite(raw.edgeMm)){
    const effRmsLimit=scaleRmsFactor>0
      ?Math.min(maxRmsPx,Math.max(0.50,raw.minEdgePx*scaleRmsFactor),raw.softFallback?softFallbackMaxRms:Infinity)
      :effMaxRms;
    const cosView=Number.isFinite(raw.cosView)?raw.cosView:1;
    const depthM=Number.isFinite(raw.depthM)?raw.depthM:(raw.pose.t?.[2]??0);
    if(
      raw.minEdgePx<minEdgePx||
      (Number.isFinite(raw.areaPx)&&raw.areaPx<minAreaPx)||
      raw.rmsPx>effRmsLimit||
      cosView<minCosView||
      depthM>maxDepthM
    ){
      return null;
    }
    return {edgeMm:raw.edgeMm,pose:raw.pose,corners:raw.corners,minEdgePx:raw.minEdgePx,rmsPx:raw.rmsPx,cosView,depthM,softFallback:Boolean(raw.softFallback)};
  }
  if(raw.workerSolved)return null;
  const solved=solveSingleTagPose(raw,K,{minEdgePx,minAreaPx,maxRmsPx,minCosView,maxDepthM});
  if(!solved)return null;
  const solvedRmsLimit=scaleRmsFactor>0
    ?Math.min(maxRmsPx,Math.max(0.50,solved.minEdgePx*scaleRmsFactor),raw.softFallback?softFallbackMaxRms:Infinity)
    :effMaxRms;
  if(solved.rmsPx>solvedRmsLimit)return null;
  return {...solved,softFallback:Boolean(raw.softFallback)};
}

/** Why resolveUnassignedTagPose returned null. Same checks, in the same order. */
export function unassignedRejectReason(raw,K,opts={}){
  const {minEdgePx=10,minAreaPx=100,maxRmsPx=1.5,minCosView=0,maxDepthM=Infinity,scaleRmsFactor=0,softFallbackMaxRms=0.55}=opts;
  const capRms=scaleRmsFactor>0?Math.min(maxRmsPx,Math.max(0.50,minEdgePx*scaleRmsFactor)):maxRmsPx;
  const effMaxRms=raw.softFallback?Math.min(capRms,softFallbackMaxRms):capRms;
  if(raw.pose&&Number.isFinite(raw.rmsPx)&&Number.isFinite(raw.minEdgePx)&&Number.isFinite(raw.edgeMm)){
    const effRmsLimit=scaleRmsFactor>0
      ?Math.min(maxRmsPx,Math.max(0.50,raw.minEdgePx*scaleRmsFactor),raw.softFallback?softFallbackMaxRms:Infinity)
      :effMaxRms;
    const cosView=Number.isFinite(raw.cosView)?raw.cosView:1;
    const depthM=Number.isFinite(raw.depthM)?raw.depthM:(raw.pose.t?.[2]??0);
    if(raw.minEdgePx<minEdgePx)return 'edge';
    if(Number.isFinite(raw.areaPx)&&raw.areaPx<minAreaPx)return 'area';
    if(raw.rmsPx>effRmsLimit)return 'rms';
    if(cosView<minCosView)return 'view';
    if(depthM>maxDepthM)return 'depth';
    return null;
  }
  if(raw.workerSolved)return 'unsolved';
  const solved=solveSingleTagPose(raw,K,{minEdgePx,minAreaPx,maxRmsPx,minCosView,maxDepthM});
  if(!solved)return 'unsolved';
  const solvedRmsLimit=scaleRmsFactor>0
    ?Math.min(maxRmsPx,Math.max(0.50,solved.minEdgePx*scaleRmsFactor),raw.softFallback?softFallbackMaxRms:Infinity)
    :effMaxRms;
  if(solved.rmsPx>solvedRmsLimit)return 'rms';
  return null;
}

function focusIdList(focusTagIds,sample){
  const ids=[];
  const push=id=>{if(Number.isInteger(id)&&!ids.includes(id))ids.push(id);};
  if(Array.isArray(focusTagIds))for(const id of focusTagIds)push(id);
  const extra=sample?.settings?.focusTagIds;
  if(Array.isArray(extra))for(const id of extra)push(id);
  return ids;
}

/**
 * One maintained measurement of tags in L.
 * Same observation, same profile-backed association, same anchor-correction state,
 * and the same track hints produce the same pose, measurement time, and validity.
 */
export function createTagInLTracker(){
  const correction=createDampedAnchorCorrection();
  const memory=new Map();

  function measure({
    observation,
    sample,
    assoc,
    history,
    rigKey='a4',
    perimeterLandmarks=[],
    isPerimeterTag=()=>false,
    quality=null,
    focusTagIds=[],
    hasActiveMovableTag=false,
    hintFor=()=>null,
  }={}){
    const atMs=sample?.submittedAtPerformanceMs??null;
    const xrTimeMs=assoc?.targetXrTimeMs??null;
    const allowBridge=rigKey==='a4';
    const camInL=assoc?resolveCameraInL(observation,assoc,{
      allowOpticalBridge:allowBridge,
      perimeterLandmarks:allowBridge?perimeterLandmarks:[],
      anchorCorrection:allowBridge?correction.state().matrix:null,
    }):null;
    if(!camInL){
      return {
        measuredAtMs:atMs,xrTimeMs,cameraInL:null,lFromCamera:null,
        staticGate:null,carriedGate:null,frozenBoth:false,motion:null,focusIds:[],tags:[],
      };
    }
    const velocity=viewerVelocityAt(history,assoc.targetXrTimeMs,sample?.context);
    const staticGate=evaluateMotionGate(velocity,{source:camInL.source},QUEST_SCAN_STATIC_LIMITS);
    if(allowBridge&&!staticGate.frozen&&(camInL.source==='optical-l'||camInL.source==='optical-perimeter')){
      correction.observeOptical({
        lFromCameraXrRaw:product(inverse(assoc.worldFromAnchor),assoc.worldFromCamera),
        lFromCameraOpt:camInL.lFromCamera,
        confidence:staticGate.confidence,
      });
    }
    const carriedGate=evaluateMotionGate(velocity,{source:camInL.source},CARRIED_MOTION_GATE_DEFAULTS);
    const all=observation?.unassignedDetections??[];
    const motion={
      ...staticGate,
      atMs,
      opticalTagCount:camInL.opticalTagCount,
      perimeterTagCount:camInL.perimeterTagCount??0,
      xrDeltaMm:camInL.xrDeltaMm,
      carriedConfidence:carriedGate.confidence,
      carriedFrozen:carriedGate.frozen,
    };
    const counts=new Map();
    for(const d of all)counts.set(d.id,(counts.get(d.id)||0)+1);
    const focusIds=focusIdList(focusTagIds,sample);
    const farMode=Boolean(quality?.longRangeActive);
    const steadyBoost=quality?.tier!=='fluid'&&!hasActiveMovableTag;
    const frozenBoth=Boolean(staticGate.frozen&&carriedGate.frozen);
    const K=observation?.cameraModel??null;
    const tags=[];
    for(const raw of all){
      if(!raw||!Number.isInteger(raw.id))continue;
      const generic=isGenericTagId(raw.id);
      const perimeter=Boolean(isPerimeterTag(raw.id));
      const role=generic?'generic':perimeter?'perimeter':'dedicated';
      const row={
        tagId:raw.id,role,measuredAtMs:atMs,xrTimeMs,poseL:null,valid:false,validity:'rejected',reason:null,
        edgeMm:Number.isFinite(raw.edgeMm)?raw.edgeMm:null,
        rmsPx:Number.isFinite(raw.rmsPx)?raw.rmsPx:null,
        apparentEdgePx:Number.isFinite(raw.minEdgePx)?raw.minEdgePx:null,
        softFallback:Boolean(raw.softFallback),
        corners:raw.corners??null,
      };
      if(counts.get(raw.id)!==1){
        tags.push({...row,reason:'duplicate'});
        continue;
      }
      if(!K){
        tags.push({...row,reason:'no-camera-model'});
        continue;
      }
      if(frozenBoth||(!generic&&staticGate.frozen)){
        tags.push({...row,validity:'withheld',reason:'motion-frozen'});
        continue;
      }
      const hint=hintFor(raw.id)||null;
      const relax=Boolean(generic&&hint&&(hint.handCoupled||hint.recording||hint.lockState==='moving'))||(generic&&focusIds.includes(raw.id));
      const gateOpts=questScanGateOptions({
        farMode,steadyBoost,relaxFocusGates:relax,generic,perimeter,
        staticConfidence:staticGate.confidence,carriedConfidence:carriedGate.confidence,
      });
      const solved=resolveUnassignedTagPose(raw,K,gateOpts);
      if(!solved){
        const prev=memory.get(raw.id);
        memory.set(raw.id,{lastAcceptedAtMs:prev?.lastAcceptedAtMs??0,lost:true});
        tags.push({...row,reason:unassignedRejectReason(raw,K,gateOpts)||'rejected'});
        continue;
      }
      const poseL=product(camInL.lFromCamera,cvToGL(solved.pose));
      const dropout=hint?.recording?LIVE_DROPOUT_RECORDING_MS:LIVE_DROPOUT_MS;
      const prev=memory.get(raw.id);
      const gap=prev&&prev.lastAcceptedAtMs>0?atMs-prev.lastAcceptedAtMs:Infinity;
      const reacquired=Boolean(prev&&(prev.lost||gap>dropout));
      memory.set(raw.id,{lastAcceptedAtMs:atMs,lost:false});
      tags.push({
        ...row,
        valid:true,
        validity:reacquired?'reacquired':'accepted',
        reason:null,
        poseL,
        edgeMm:solved.edgeMm,
        rmsPx:solved.rmsPx,
        apparentEdgePx:solved.minEdgePx,
        softFallback:Boolean(solved.softFallback),
        corners:solved.corners??raw.corners??null,
      });
    }
    return {
      measuredAtMs:atMs,xrTimeMs,cameraInL:camInL,lFromCamera:camInL.lFromCamera,
      staticGate,carriedGate,frozenBoth,motion,focusIds,tags,
    };
  }

  function reset(){
    correction.reset();
    memory.clear();
  }

  return {measure,step:dtSec=>correction.step(dtSec),reset,correctionState:()=>correction.state()};
}
