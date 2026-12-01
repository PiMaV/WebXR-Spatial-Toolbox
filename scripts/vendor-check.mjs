#!/usr/bin/env node
// Read-only check for vendored Tool 0 (apriltag/):
// 1) Verifies SHA-256 integrity of apriltag/ against PROVENANCE.json (fails with exit 1 on local drift/tampering).
// 2) Warns (exit 0) if ../WebXR-AprilTag has newer runtime commits or uncommitted runtime changes.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const toolboxRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const apriltagDir=path.join(toolboxRoot,'apriltag');
const argv=process.argv.slice(2);
const coreArg=argv.indexOf('--core');
const coreRoot=path.resolve(toolboxRoot,coreArg>=0?argv[coreArg+1]:'../WebXR-AprilTag');
const git=args=>execFileSync('git',['-C',coreRoot,...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
const warn=msg=>console.warn(`vendor:check  ${msg}`);
const fail=msg=>{console.error(`vendor:check  FAIL  ${msg}`);process.exit(1);};

let vendored=null;
try{vendored=JSON.parse(fs.readFileSync(path.join(apriltagDir,'PROVENANCE.json'),'utf8'));}catch{
  fail('apriltag/PROVENANCE.json missing. Run: npm run vendor:core -- --ref <tag>');
}

function collectFileHashes(rootDir){
  const map=new Map();
  const walk=(dir,prefix='')=>{
    for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
      const rel=prefix?`${prefix}/${ent.name}`:ent.name;
      if(rel==='PROVENANCE.json')continue;
      const full=path.join(dir,ent.name);
      if(ent.isDirectory())walk(full,rel);
      else if(ent.isFile()){
        map.set(rel,createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
      }
    }
  };
  walk(rootDir);
  return map;
}

// 1) Offline integrity check against PROVENANCE.json SHA-256 manifest
if(vendored.files&&typeof vendored.files==='object'){
  const actual=collectFileHashes(apriltagDir);
  const expected=Object.entries(vendored.files);
  const missing=[],modified=[],extra=[];
  for(const [rel,hash] of expected){
    if(!actual.has(rel))missing.push(rel);
    else if(actual.get(rel)!==hash)modified.push(rel);
  }
  for(const rel of actual.keys()){
    if(!Object.prototype.hasOwnProperty.call(vendored.files,rel))extra.push(rel);
  }
  if(missing.length||modified.length||extra.length){
    const details=[
      ...modified.map(f=>`  modified: apriltag/${f}`),
      ...missing.map(f=>`  missing:  apriltag/${f}`),
      ...extra.map(f=>`  extra:    apriltag/${f}`),
    ].join('\n');
    fail(`apriltag/ does not match PROVENANCE.json (${vendored.ref||vendored.commit.slice(0,7)}):\n${details}\n  Restore clean runtime: npm run vendor:core`);
  }
}else{
  warn('apriltag/PROVENANCE.json has no SHA-256 manifest (files). Re-run: npm run vendor:core');
}

const fileCount=vendored.files?Object.keys(vendored.files).length:0;
if(!fs.existsSync(coreRoot)){console.log(`vendor:check  apriltag/ integrity OK (${vendored.ref||vendored.commit.slice(0,7)}, ${fileCount} files); Tool 0 checkout not found at ${coreRoot}.`);process.exit(0);}

// 2) Upstream freshness check against ../WebXR-AprilTag (read-only, non-blocking)
try{
  const runtimePaths=Array.isArray(vendored.includes)&&vendored.includes.length
    ?vendored.includes
    :['package.json','src','vendor/apriltag','rigs','print','examples/target.html','LICENSE','THIRD_PARTY_NOTICES.md'];
  const head=git(['rev-parse','HEAD']);
  const dirty=git(['status','--short','--', ...runtimePaths]);
  let tags='';
  try{tags=git(['tag','--sort=-v:refname']).split('\n')[0]||'';}catch{}
  const label=vendored.ref||vendored.commit.slice(0,7);
  let behind=0;
  try{behind=Number(git(['rev-list','--count',`${vendored.commit}..HEAD`,'--', ...runtimePaths]));}catch{warn(`vendored commit ${vendored.commit.slice(0,7)} is not in ${coreRoot}`);}
  if(dirty)warn(`Tool 0 has uncommitted runtime changes (they cannot be vendored):\n${dirty}`);
  if(behind>0)warn(`Tool 0 has ${behind} runtime commit(s) ahead of vendored ${label}.${tags?` Latest tag: ${tags}.`:''} Update: npm run vendor:core -- --ref <tag>`);
  if(!dirty&&behind===0)console.log(`vendor:check  apriltag/ clean & current (${label}, ${vendored.commit.slice(0,7)}, ${fileCount} files SHA-256 OK${head!==vendored.commit?`; Tool 0 HEAD ${head.slice(0,7)} has non-runtime changes only`:''}).`);
}catch(e){warn(`check failed: ${e.message.split('\n')[0]}`);}
