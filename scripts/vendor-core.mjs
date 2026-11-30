#!/usr/bin/env node
// Copy the browser runtime of one WebXR-AprilTag commit into ./apriltag.
// Refuses any other commit. Re-running replaces the directory.
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const EXPECTED='2cc273654baa2f2aff0b1ad55c130a2273196da6';
const toolboxRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const coreRoot=path.resolve(toolboxRoot,process.argv[2]||'../WebXR-AprilTag-v2-rc');
const dest=path.join(toolboxRoot,'apriltag');
const paths=[
  'package.json',
  'src',
  'vendor/apriltag',
  'rigs',
  'print',
  'examples/target.html',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
];

function git(args){
  return execFileSync('git',['-C',coreRoot,...args],{encoding:'utf8'}).trim();
}

const head=git(['rev-parse','HEAD']);
if(head!==EXPECTED){
  console.error(`refusing to vendor ${head}; expected ${EXPECTED}`);
  process.exit(1);
}
const dirty=git(['status','--porcelain']);
if(dirty){
  console.error('refusing to vendor a dirty core worktree');
  process.exit(1);
}
const branch=git(['branch','--show-current']);
if(branch!=='release/v2'){
  console.error(`refusing to vendor branch ${branch}; expected release/v2`);
  process.exit(1);
}

fs.rmSync(dest,{recursive:true,force:true});
fs.mkdirSync(dest,{recursive:true});
const archivePath=path.join(toolboxRoot,'.vendor-core.tar');
const archived=spawnSync('git',['-C',coreRoot,'archive','-o',archivePath,EXPECTED,...paths],{stdio:'inherit'});
if(archived.status!==0){
  console.error('git archive failed');
  process.exit(archived.status||1);
}
const extracted=spawnSync('tar',['-x','-C',dest,'-f',archivePath],{stdio:'inherit'});
fs.rmSync(archivePath,{force:true});
if(extracted.status!==0){
  console.error('tar extract failed');
  process.exit(extracted.status||1);
}

const targetPath=path.join(dest,'examples/target.html');
let target=fs.readFileSync(targetPath,'utf8');
const replacements=[
  ["href=\"../index.html\"","href=\"../../index.html\""],
  ["questHref:'./quest.html'","questHref:'../../examples/quest.html'"],
  ["questHref:'./quest.html?rig=tablet'","questHref:'../../examples/quest.html?rig=tablet'"],
];
for(const [from,to] of replacements){
  const count=target.split(from).length-1;
  if(count<1){
    console.error(`target.html is missing ${from}`);
    process.exit(1);
  }
  target=target.replaceAll(from,to);
}
fs.writeFileSync(targetPath,target);

const provenance={
  library:'@pimav/webxr-apriltag',
  commit:EXPECTED,
  branch:'release/v2',
  command:'node scripts/vendor-core.mjs',
  includes:paths,
  sitePatch:'examples/target.html links back to this toolbox, not to a library homepage',
};
fs.writeFileSync(path.join(dest,'PROVENANCE.json'),`${JSON.stringify(provenance,null,2)}\n`);
console.log(`vendored ${EXPECTED} into ${dest}`);
