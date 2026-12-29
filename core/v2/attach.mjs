import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {V2Error} from './errors.mjs';
import {captureClick} from './attach-observe.mjs';

const offline=()=>new V2Error(409,'NOT_ATTACHED','请先附着到运行中的本机页面。');
const sameOrigin=(url,target)=>URL.canParse(url)&&new URL(url).origin===target.origin;

// Connect to one page, not the whole browser: no auto-attachment to other
// tabs, download overrides, page reload, injected init scripts or Browser.close.
async function existingTab(target,port){
  const host='127.0.0.1:'+port;
  const response=await fetch('http://'+host+'/json/list',{redirect:'error',signal:AbortSignal.timeout(4000)});
  if(!response.ok)throw offline();
  const pages=(await response.json()).filter(p=>p.type==='page'&&sameOrigin(p.url,target));
  const exact=pages.filter(p=>p.url===target.href);
  const matching=exact.length?exact:pages.filter(p=>target.pathname==='/'||new URL(p.url).pathname===target.pathname);
  if(matching.length>1)throw new V2Error(409,'AMBIGUOUS_TAB','多个本机标签页与该地址匹配，请指定页面的完整网址。');
  const [page]=matching;
  if(!page||typeof page.id!=='string'||!/^[\w-]+$/.test(page.id))throw new V2Error(404,'TAB_NOT_FOUND','请在调试浏览器中打开该本机页面，或选择独立标签页。');
  // Never follow an arbitrary websocket address returned by the HTTP port.
  const socket=new WebSocket('ws://'+host+'/devtools/page/'+page.id);
  const cdp=new EventEmitter(),pending=new Map();
  let sequence=0;
  socket.onmessage=({data})=>{
    try{
      const msg=JSON.parse(data);
      if(/^[A-Z]\w+\.\w+$/.test(msg.method))return cdp.emit(msg.method,msg.params);
      const call=pending.get(msg.id);
      if(!call)return;
      clearTimeout(call.timer);
      pending.delete(msg.id);
      msg.error?call.reject(offline()):call.resolve(msg.result);
    }catch{socket.close()}
  };
  socket.onclose=()=>{
    for(const call of pending.values()){clearTimeout(call.timer);call.reject(offline())}
    pending.clear();
    cdp.emit('disconnected');
  };
  cdp.send=(method,params)=>new Promise((resolve,reject)=>{
    if(socket.readyState!==WebSocket.OPEN)return reject(offline());
    const id=++sequence;
    socket.send(JSON.stringify({id,method,params}));
    const timer=setTimeout(()=>{pending.delete(id);reject(offline())},params?.awaitPromise?65000:5000);
    pending.set(id,{resolve,reject,timer});
  });
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{socket.close();reject(offline())},4000);
    socket.onopen=()=>{clearTimeout(timer);resolve()};
    socket.onerror=()=>{clearTimeout(timer);reject(offline())};
  });
  return {cdp,close:()=>socket.close()};
}

async function launchTab(target){
  const {chromium}=await import('playwright-core');
  const options={headless:false,timeout:10000,executablePath:process.env.BROWSER_EXE};
  const browser=await chromium.launch(options).catch(()=>chromium.launch({...options,channel:process.platform==='win32'?'msedge':'chrome'}));
  try{
    const page=await browser.newPage({acceptDownloads:false});
    await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:15000});
    const cdp=await page.context().newCDPSession(page);
    page.once('close',()=>cdp.emit('disconnected'));
    return {cdp,close:()=>browser.close()};
  }catch(error){await browser.close();throw error}
}

export function createAttach({onChange}={}){
  let current,connecting;
  const status=()=>current?{connected:true,targetUrl:current.targetUrl,mode:current.mode}:{connected:false};
  async function disconnect(){
    if(connecting){
      connecting.cancelled=true;
      await connecting.promise;
    }
    const session=current;
    current=undefined;
    if(session){
      session.stop.abort();
      await session.close();
    }
    return status();
  }
  async function connect({targetUrl,mode='launch-tab',cdpPort=9222}={}){
    if(typeof targetUrl!=='string'||!URL.canParse(targetUrl))throw new V2Error(400,'BAD_TARGET','请指定本机页面地址。');
    const target=new URL(targetUrl);
    if(!['http:','https:'].includes(target.protocol)||!['127.0.0.1','localhost','[::1]'].includes(target.hostname)||
      target.username||target.password||!['launch-tab','cdp'].includes(mode)||!Number.isInteger(cdpPort)||cdpPort<1||cdpPort>65535)
      throw new V2Error(400,'BAD_TARGET','仅支持本机 HTTP(S) 页面、cdp 或 launch-tab 模式及有效本机端口。');
    if(current||connecting)throw new V2Error(409,'ALREADY_ATTACHED','请先断开上次附着。');
    connecting=Promise.withResolvers();
    let tab;
    try{
      tab=await (mode==='cdp'?existingTab(target,cdpPort):launchTab(target));
      await tab.cdp.send('Page.enable');
      const {frameTree}=await tab.cdp.send('Page.getFrameTree');
      if(connecting.cancelled)throw new V2Error(409,'CANCELLED','已取消附着。');
      if(!sameOrigin(frameTree.frame.url,target))throw new V2Error(403,'WRONG_ORIGIN','目标页面已跳转到其他来源。');
      const sessionId=randomUUID();
      const session=current={...tab,sessionId,targetUrl:targetUrl.split(/[?#]/)[0],origin:target.origin,
        mode:mode==='cdp'?'cdp':'browser',stop:new AbortController()};
      function lost(){
        if(current!==session)return;
        disconnect().catch(()=>{});
        onChange?.(status());
      }
      tab.cdp.once('disconnected',lost);
      tab.cdp.on('Page.frameNavigated',({frame})=>{if(!frame.parentId&&!sameOrigin(frame.url,target))lost()});
      return {connected:true,sessionId,targetUrl:session.targetUrl};
    }catch(error){
      await tab?.close();
      if(error instanceof V2Error&&error.code!=='NOT_ATTACHED')throw error;
      throw new V2Error(502,'ATTACH_FAILED',mode==='cdp'?'无法连接本机 CDP 调试端口。':'请确认本机服务已启动，并已安装 Chromium、Chrome 或 Edge。');
    }finally{connecting.resolve();connecting=undefined}
  }
  async function capture(state,{signal}={}){
    const session=current;
    if(!session)throw offline();
    if(session.capturing)throw new V2Error(409,'CAPTURE_BUSY','正在等待一次点击。');
    session.capturing=true;
    const timeout=AbortSignal.timeout(60000);
    const stop=AbortSignal.any([session.stop.signal,signal,timeout].filter(Boolean));
    try{
      stop.throwIfAborted();
      const trace=await captureClick(session,state,stop);
      stop.throwIfAborted();
      return trace;
    }catch(error){
      if(timeout.aborted)throw new V2Error(408,'CAPTURE_TIMEOUT','等待点击超时，请重新抓取。');
      if(stop.aborted)throw new V2Error(409,'CANCELLED','已取消抓取。');
      throw new V2Error(409,'CAPTURE_FAILED','页面已切换或当前操作无法观察，请重新抓取。');
    }finally{session.capturing=false}
  }
  return {status,connect,capture,disconnect};
}
