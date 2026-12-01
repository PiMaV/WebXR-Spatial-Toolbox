#!/usr/bin/env node
// Headless Chrome smoke check for Tool 1 + vendored Tool 0 runtime:
// 1) Boots `/?boot` to catch top-level module/export/TDZ load errors in examples/quest.mjs.
// 2) Boots `/examples/boot-check.html` to verify apriltag/ WASM worker init and rig IDs.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const rootDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const MIME={
  '.html':'text/html; charset=utf-8',
  '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8',
  '.wasm':'application/wasm',
  '.svg':'image/svg+xml',
  '.png':'image/png',
  '.jpg':'image/jpeg',
  '.pdf':'application/pdf',
};

function freePort(){
  return new Promise((resolve,reject)=>{
    const s=net.createServer();
    s.unref();
    s.on('error',reject);
    s.listen(0,'127.0.0.1',()=>{const {port}=s.address();s.close(()=>resolve(port));});
  });
}

function startStaticServer(){
  return new Promise((resolve,reject)=>{
    const server=http.createServer((req,res)=>{
      const reqPath=decodeURIComponent((req.url||'/').split('?')[0]);
      const rel=reqPath==='/'?'index.html':reqPath.replace(/^\/+/,'');
      const full=path.resolve(rootDir,rel);
      if(!full.startsWith(rootDir+path.sep)&&full!==rootDir){res.writeHead(403);res.end();return;}
      fs.stat(full,(err,st)=>{
        if(err||!st.isFile()){res.writeHead(404);res.end('Not found');return;}
        const ext=path.extname(full).toLowerCase();
        res.writeHead(200,{'Content-Type':MIME[ext]||'application/octet-stream'});
        fs.createReadStream(full).pipe(res);
      });
    });
    server.on('error',reject);
    server.listen(0,'127.0.0.1',()=>resolve({server,port:server.address().port}));
  });
}

async function waitDevTools(port){
  for(let i=0;i<60;i++){
    try{
      const r=await fetch(`http://127.0.0.1:${port}/json/version`);
      if(r.ok)return await r.json();
    }catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  throw new Error('Chrome DevTools did not start');
}

function connectWs(url,onEvent){
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(url);
    let id=0;
    const pending=new Map();
    ws.addEventListener('message',ev=>{
      const msg=JSON.parse(ev.data);
      if(msg.id&&pending.has(msg.id)){
        const {res,rej}=pending.get(msg.id);
        pending.delete(msg.id);
        if(msg.error)rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      }else if(onEvent){
        onEvent(msg);
      }
    });
    ws.addEventListener('open',()=>{
      const send=(method,params={})=>new Promise((res,rej)=>{
        const msgId=++id;
        pending.set(msgId,{res,rej});
        ws.send(JSON.stringify({id:msgId,method,params}));
      });
      resolve({ws,send});
    });
    ws.addEventListener('error',()=>reject(new Error(`WebSocket failed: ${url}`)));
  });
}

async function runPageCheck(browser,debugPort,url,checkFn,timeoutMs=20000){
  const {targetId}=await browser.send('Target.createTarget',{url:'about:blank'});
  const targets=await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
  const target=targets.find(t=>t.id===targetId);
  const errors=[];
  const page=await connectWs(target.webSocketDebuggerUrl,msg=>{
    if(msg.method==='Runtime.exceptionThrown'){
      const d=msg.params.exceptionDetails;
      errors.push(d.exception?.description||d.text||'Uncaught exception');
    }else if(msg.method==='Runtime.consoleAPICalled'&&msg.params.type==='error'){
      errors.push(msg.params.args.map(a=>a.value??a.description??'').join(' '));
    }
  });
  try{
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Page.navigate',{url});
    const deadline=Date.now()+timeoutMs;
    while(Date.now()<deadline){
      const result=await checkFn(page,errors);
      if(result)return result;
      await new Promise(r=>setTimeout(r,200));
    }
    throw new Error(`Timeout waiting for ${url}${errors.length?`\nErrors:\n- ${errors.join('\n- ')}`:''}`);
  }finally{
    try{page.ws.close();}catch{}
    try{await browser.send('Target.closeTarget',{targetId});}catch{}
  }
}

const {server,port:httpPort}=await startStaticServer();
const debugPort=await freePort();
const chrome=spawn('google-chrome',[
  '--headless=new',
  '--disable-gpu',
  '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  'about:blank',
],{stdio:'ignore'});

let exitCode=0;
try{
  const version=await waitDevTools(debugPort);
  const browser=await connectWs(version.webSocketDebuggerUrl);

  // 1) Check main app module boot (/?boot -> examples/quest.mjs)
  const quest=await runPageCheck(browser,debugPort,`http://127.0.0.1:${httpPort}/?boot`,async(page,errors)=>{
    const ev=await page.send('Runtime.evaluate',{
      expression:`JSON.stringify({loaded:document.documentElement.dataset.questModule||null,status:document.getElementById('status')?.textContent||''})`,
    });
    const state=JSON.parse(ev.result?.value||'{}');
    if(errors.length||/^Failed to load:/i.test(state.status)){
      return {ok:false,state,errors:[...errors,...(/^Failed to load:/i.test(state.status)?[state.status]:[])]};
    }
    if(state.loaded==='loaded')return {ok:true,state,errors:[]};
    return null;
  });
  if(!quest.ok){
    console.error('boot:check  FAIL  /?boot (examples/quest.mjs)');
    for(const e of quest.errors)console.error(`  - ${e}`);
    exitCode=1;
  }else{
    console.log(`boot:check  PASS  /?boot (${quest.state.status})`);
  }

  // 2) Check Tool 0 WASM worker & rig boot (/examples/boot-check.html)
  const core=await runPageCheck(browser,debugPort,`http://127.0.0.1:${httpPort}/examples/boot-check.html`,async(page,errors)=>{
    const ev=await page.send('Runtime.evaluate',{
      expression:`document.getElementById('out')?.textContent||''`,
    });
    const raw=(ev.result?.value||'').trim();
    if(raw.startsWith('{')){
      try{return {report:JSON.parse(raw),errors:[...errors]};}catch{}
    }
    if(errors.length)return {report:{ok:false,raw},errors:[...errors]};
    return null;
  });
  const r=core.report;
  const rigOk=Array.isArray(r.rigIds)&&r.rigIds.join(',')==='350,351,352';
  const badEmpty=!Array.isArray(r.bad)||r.bad.length===0;
  if(!r.ok||!r.workerReady||!rigOk||!badEmpty||core.errors.length){
    console.error('boot:check  FAIL  /examples/boot-check.html');
    console.error(`  report: ${JSON.stringify(r)}`);
    for(const e of core.errors)console.error(`  - ${e}`);
    exitCode=1;
  }else{
    console.log(`boot:check  PASS  /examples/boot-check.html (workerReady=${r.workerReady}, rigIds=[${r.rigIds.join(',')}])`);
  }

  browser.ws.close();
}catch(err){
  console.error(`boot:check  ERROR  ${err.message}`);
  exitCode=1;
}finally{
  chrome.kill('SIGKILL');
  server.close();
}
process.exit(exitCode);
