#!/usr/bin/env node
// One static server for the Quest comparison.
//   node scripts/serve-lab.mjs                  mounts /ref /apriltag /toolbox on 0.0.0.0:8765
//   node scripts/serve-lab.mjs --without-ref    mounts only the two new projects
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const toolboxRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const parent=path.resolve(toolboxRoot,'..');
const MIME={
  '.html':'text/html; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8',
  '.js':'text/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8',
  '.wasm':'application/wasm',
  '.pdf':'application/pdf',
  '.css':'text/css; charset=utf-8',
  '.svg':'image/svg+xml',
  '.png':'image/png',
  '.webp':'image/webp',
  '.jpg':'image/jpeg',
  '.ico':'image/x-icon',
};

function mountList(withoutRef){
  const mounts=[
    {prefix:'/apriltag',root:path.join(parent,'WebXR-AprilTag')},
    {prefix:'/toolbox',root:toolboxRoot},
  ];
  if(!withoutRef && fs.existsSync(path.join(parent,'Quest3-WebXR-AprilTag/examples/quest.html')))mounts.unshift({prefix:'/ref',root:path.join(parent,'Quest3-WebXR-AprilTag')});
  return mounts;
}

function readAppVersion(file){
  try{
    const text=fs.readFileSync(file,'utf8');
    const direct=text.match(/APP_VERSION\s*=\s*'([^']+)'/);
    const build=text.match(/APP_BUILD\s*=\s*'([^']+)'/);
    if(direct)return build?`${direct[1]} (${build[1]})`:direct[1];
    const lib=text.match(/LIBRARY_VERSION\s*=\s*'([^']+)'/);
    if(lib&&/APP_VERSION\s*=\s*LIBRARY_VERSION/.test(text))return lib[1];
    return '?';
  }catch{
    return '?';
  }
}

function homeHtml(mounts){
  const versions={
    ref:readAppVersion(path.join(parent,'Quest3-WebXR-AprilTag/src/version.mjs')),
    tag:readAppVersion(path.join(parent,'WebXR-AprilTag/src/version.mjs')),
    toolbox:readAppVersion(path.join(toolboxRoot,'src/version.mjs')),
  };
  const links=[];
  if(mounts.some(m=>m.prefix==='/ref'))links.push(['/ref/examples/quest.html',`Original v${versions.ref}`]);
  links.push(
    ['/apriltag/examples/minimal.html',`Tag v${versions.tag}`],
    ['/toolbox/examples/quest.html',`Toolbox v${versions.toolbox}`],
  );
  const items=links.map(([href,label])=>`<a href="${href}">${label}</a>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lab</title><style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;justify-content:center;gap:8px;padding:28px 32px;background:#05070a}a{display:block;padding:28px 8px;border-bottom:1px solid rgba(255,255,255,.16);color:#f3f7fa;font:600 2.4rem/1 system-ui,sans-serif;text-decoration:none}</style>${items}`;
}

export function createLabHandler(mounts){
  const home=Buffer.from(homeHtml(mounts));
  return (req,res)=>{
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end('Method Not Allowed');return;}
    let pathname='/';
    try{pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch{res.writeHead(400);res.end('Bad Request');return;}
    if(pathname==='/'||pathname==='/index.html'){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Length':home.length,'Cache-Control':'no-store'});
      if(req.method==='HEAD'){res.end();return;}
      res.end(home);
      return;
    }
    const mount=mounts.find(m=>pathname===m.prefix||pathname.startsWith(m.prefix+'/'));
    if(!mount){res.writeHead(404);res.end('Not Found');return;}
    if(pathname===mount.prefix){
      res.writeHead(302,{Location:mount.prefix+'/','Cache-Control':'no-store'});
      res.end();
      return;
    }
    let rel=pathname.slice(mount.prefix.length)||'/';
    if(rel==='/')rel='/index.html';
    const resolved=path.resolve(mount.root,'.'+rel);
    if(resolved!==mount.root&&!resolved.startsWith(mount.root+path.sep)){res.writeHead(403);res.end('Forbidden');return;}
    fs.stat(resolved,(err,stat)=>{
      if(err||!stat.isFile()){res.writeHead(404);res.end('Not Found');return;}
      const ext=path.extname(resolved).toLowerCase();
      res.writeHead(200,{
        'Content-Type':MIME[ext]||'application/octet-stream',
        'Content-Length':stat.size,
        'Cache-Control':'no-store',
      });
      if(req.method==='HEAD'){res.end();return;}
      fs.createReadStream(resolved).pipe(res);
    });
  };
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const withoutRef=process.argv.includes('--without-ref');
  const portIdx=process.argv.indexOf('--port');
  const port=portIdx>=0?Number(process.argv[portIdx+1]):8765;
  const hostIdx=process.argv.indexOf('--host');
  const host=hostIdx>=0?process.argv[hostIdx+1]:'0.0.0.0';
  const mounts=mountList(withoutRef);
  const server=http.createServer(createLabHandler(mounts));
  server.listen(port,host,()=>{
    console.log(`Lab server at http://${host}:${port}/  mounts: ${mounts.map(m=>m.prefix).join(' ')}`);
    console.log('Quest: https://lab.ole.icu/');
  });
}
