#!/usr/bin/env node
// Loads a page in headless Chrome and waits until the boot report is in #out.
import {spawn} from 'node:child_process';

const url=process.argv[2];
const port=process.argv[3]||'9223';
if(!url){
  console.error('usage: browser-boot.mjs <url> [debugPort]');
  process.exit(2);
}

const chrome=spawn('google-chrome',[
  '--headless=new',
  '--disable-gpu',
  '--no-sandbox',
  `--remote-debugging-port=${port}`,
  'about:blank',
],{stdio:'ignore'});

function die(message,code=1){
  chrome.kill('SIGKILL');
  console.error(message);
  process.exit(code);
}

async function waitJson(){
  for(let i=0;i<50;i++){
    try{
      const res=await fetch(`http://127.0.0.1:${port}/json/version`);
      if(res.ok)return await res.json();
    }catch{/* chrome still starting */}
    await new Promise(r=>setTimeout(r,100));
  }
  die('Chrome DevTools did not start');
}

const version=await waitJson();
const ws=new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{
  ws.addEventListener('open',resolve);
  ws.addEventListener('error',()=>reject(new Error('devtools socket failed')));
});

let id=0;
const pending=new Map();
ws.addEventListener('message',(event)=>{
  const msg=JSON.parse(event.data);
  if(msg.id&&pending.has(msg.id)){
    const {resolve,reject}=pending.get(msg.id);
    pending.delete(msg.id);
    if(msg.error)reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
});
function send(method,params={}){
  const msgId=++id;
  ws.send(JSON.stringify({id:msgId,method,params}));
  return new Promise((resolve,reject)=>pending.set(msgId,{resolve,reject}));
}

const {targetId}=await send('Target.createTarget',{url:'about:blank'});
const {webSocketDebuggerUrl}=await (await fetch(`http://127.0.0.1:${port}/json`)).json().then(list=>list.find(t=>t.id===targetId));
const page=new WebSocket(webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{
  page.addEventListener('open',resolve);
  page.addEventListener('error',()=>reject(new Error('page socket failed')));
});
let pageId=0;
const pagePending=new Map();
page.addEventListener('message',(event)=>{
  const msg=JSON.parse(event.data);
  if(msg.id&&pagePending.has(msg.id)){
    const {resolve,reject}=pagePending.get(msg.id);
    pagePending.delete(msg.id);
    if(msg.error)reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
});
function pageSend(method,params={}){
  const msgId=++pageId;
  page.send(JSON.stringify({id:msgId,method,params}));
  return new Promise((resolve,reject)=>pagePending.set(msgId,{resolve,reject}));
}
await pageSend('Page.enable');
await pageSend('Runtime.enable');
await pageSend('Page.navigate',{url});

let text='';
const deadline=Date.now()+20000;
while(Date.now()<deadline){
  await new Promise(r=>setTimeout(r,200));
  const result=await pageSend('Runtime.evaluate',{
    expression:process.env.BOOT_EXPR||'document.getElementById("out")?.textContent||""',
    returnByValue:true,
  });
  text=result.result?.value||'';
  if(process.env.BOOT_RAW){
    if(text&&text!=='loading')break;
  }else if(text&&text!=='loading'&&text.startsWith('{'))break;
}
chrome.kill('SIGKILL');
if(process.env.BOOT_RAW){
  console.log(text||'empty');
  process.exit(text?0:1);
}
if(!text.startsWith('{')){
  console.error(text||'empty boot report');
  process.exit(1);
}
console.log(text);
const report=JSON.parse(text);
process.exit(report.ok?0:1);
