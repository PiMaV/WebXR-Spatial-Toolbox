#!/usr/bin/env node
// Copy the browser runtime of one WebXR-AprilTag commit into ./apriltag.
// Archives the pinned commit independently of the current checkout. Re-running replaces the directory.
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Usage: node scripts/vendor-core.mjs [--ref <tag|commit>] [--core <path>]
// Without --ref the commit already recorded in apriltag/PROVENANCE.json is re-vendored.
// Check for newer Tool 0 states with `npm run vendor:check` (never changes files).
const toolboxRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const argv=process.argv.slice(2);
const opt=name=>{const i=argv.indexOf(name);return i>=0?argv[i+1]:null;};
const coreRoot=path.resolve(toolboxRoot,opt('--core')||'../WebXR-AprilTag');
const refArg=opt('--ref');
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

let ref=refArg;
if(!ref){
  try{ref=JSON.parse(fs.readFileSync(path.join(toolboxRoot,'apriltag/PROVENANCE.json'),'utf8')).commit;}catch{}
}
if(!ref){
  console.error('no --ref given and no apriltag/PROVENANCE.json to reuse');
  process.exit(1);
}
const EXPECTED=git(['rev-parse','--verify',ref+'^{commit}']);
const refName=refArg||null;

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
  ["id=\"questLink\" href=\"https://q3.mess.engineering/\"","id=\"questLink\" href=\"../../index.html\""],
  ["questHref:'https://q3.mess.engineering/'","questHref:'../../index.html'"],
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

function collectFileHashes(rootDir){
  const entries=[];
  const walk=(dir,prefix='')=>{
    for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
      const rel=prefix?`${prefix}/${ent.name}`:ent.name;
      if(rel==='PROVENANCE.json')continue;
      const full=path.join(dir,ent.name);
      if(ent.isDirectory())walk(full,rel);
      else if(ent.isFile()){
        const hash=createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        entries.push([rel,hash]);
      }
    }
  };
  walk(rootDir);
  entries.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  return Object.fromEntries(entries);
}

const provenance={
  library:'@pimav/webxr-apriltag',
  commit:EXPECTED,
  ref:refName,
  command:'node scripts/vendor-core.mjs',
  includes:paths,
  sitePatch:'examples/target.html links back to this toolbox, not to a library homepage',
  files:collectFileHashes(dest),
};
fs.writeFileSync(path.join(dest,'PROVENANCE.json'),`${JSON.stringify(provenance,null,2)}\n`);
console.log(`vendored ${EXPECTED} into ${dest} (${Object.keys(provenance.files).length} files hashed)`);
