import {createTagInLTracker} from '@pimav/webxr-apriltag';
import {createPerimeterFence} from '../src/perimeter-fence.mjs';

const out=document.getElementById('out');
const libEntry=import.meta.resolve('@pimav/webxr-apriltag');
const rigUrl=new URL('../rigs/ms-qr-main-l.json',libEntry);
const rig=await fetch(rigUrl).then((r)=>{
  if(!r.ok)throw new Error(`rig HTTP ${r.status}`);
  return r.json();
});
const rigIds=rig.tools[0].tags.map((t)=>t.id);
const fence=createPerimeterFence(rig);
const workerUrl=new URL('./detector-worker.js',libEntry);
const worker=new Worker(workerUrl);
const ready=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error('worker timeout')),15000);
  worker.onerror=(event)=>{clearTimeout(timer);reject(new Error(event.message||'worker error'));};
  worker.onmessage=({data})=>{
    if(data.type==='ready'){clearTimeout(timer);resolve(true);}
    else if(data.type==='error'){clearTimeout(timer);reject(new Error(data.message||'worker error'));}
  };
});
worker.terminate();
const names=performance.getEntriesByType('resource').map((e)=>e.name);
const bad=names.filter((name)=>name.includes('Quest3-WebXR-AprilTag'));
const report={
  ok:ready&&rigIds.join(',')==='350,351,352'&&fence&&typeof createTagInLTracker==='function'&&bad.length===0,
  workerReady:ready,
  rigIds,
  rigUrl:rigUrl.href,
  workerUrl:workerUrl.href,
  libEntry,
  bad,
};
out.textContent=JSON.stringify(report);
document.documentElement.dataset.boot=report.ok?'ok':'fail';
