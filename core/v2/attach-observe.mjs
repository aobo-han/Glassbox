import {setTimeout as delay} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {publicPath} from '../observe-network.mjs';
import {sourceLocator} from './attach-source.mjs';

// This runs in a CDP isolated world. No application globals, handler wrappers,
// network interception or writes to the user's DOM/storage.
function arm(){
  let resolve,target,cutoff;
  const next=new Promise(done=>{resolve=done});
  const counts={childList:0,attributes:0,characterData:0};
  const observer=new MutationObserver(records=>{
    for(const {type} of records)counts[type]++;
  });
  function finish(){
    removeEventListener('click',click,true);
    observer.disconnect();
    cutoff??=Date.now();
    resolve(null);
    return {counts,cutoff};
  }
  function click(event){
    if(!event.isTrusted||!(event.target instanceof Element))return;
    if(target)return finish();
    const time=Date.now();
    target=event.target.closest('button,a,[role="button"],input,select,textarea')||event.target;
    const sensitive=target.isContentEditable||target.matches('textarea,select,input:not([type="button"],[type="submit"])')||
      !!target.querySelector('input,textarea,select,[contenteditable]');
    const label=sensitive?'':(target.getAttribute('aria-label')||target.innerText||'').trim().replace(/\s+/g,' ').slice(0,120);
    const {x,y,width,height}=target.getBoundingClientRect();
    const x0=Math.max(0,Math.floor(x),event.clientX-200),x1=Math.min(innerWidth,Math.ceil(x+width),x0+400);
    const y0=Math.max(0,Math.floor(y),event.clientY-100),y1=Math.min(innerHeight,Math.ceil(y+height),y0+200);
    const box={x:x0+scrollX,y:y0+scrollY,width:x1-x0,height:y1-y0,scale:1};
    observer.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
    resolve({time,label,box:!sensitive&&box.width>0&&box.height>0?box:undefined});
  }
  addEventListener('click',click,{capture:true,passive:true});
  globalThis.observation={next,finish,get target(){return target}};
}

async function screenshot(cdp,box){
  if(!box)return;
  const {data}=await cdp.send('Page.captureScreenshot',{format:'png',clip:box});
  const w=box.width,h=box.height;
  return {dataUrl:'data:image/png;base64,'+data,highlightBox:{x:0,y:0,w,h},viewport:{w,h}};
}

async function listener(cdp,contextId,locator){
  const {result}=await cdp.send('Runtime.evaluate',{expression:'observation.target',contextId});
  const {node}=await cdp.send('DOM.describeNode',{objectId:result.objectId});
  const {object}=await cdp.send('DOM.resolveNode',{backendNodeId:node.backendNodeId});
  try{
    const {listeners}=await cdp.send('DOMDebugger.getEventListeners',{objectId:object.objectId,depth:1});
    return await locator.first(listeners.filter(l=>l.type==='click'));
  }finally{
    await Promise.all([object,result].map(({objectId})=>cdp.send('Runtime.releaseObject',{objectId})));
  }
}

function requestLabel({method,url}){
  // Discard the origin, query, headers, payloads, opaque IDs and token paths.
  const path=publicPath(new URL(url).pathname).split('/').map((part,i,parts)=>
    /\d|secret|token|password|session|reset|auth|key/i.test(parts[i-1])||/\d/.test(part)&&!/^v\d$/.test(part)?'…':part
  ).join('/').slice(0,100);
  return (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method)?method:'HTTP')+' '+path;
}

function collect(cdp,origin){
  const requests=new Map(),storage=[],subscriptions=[];
  function on(event,fn){cdp.on(event,fn);subscriptions.push([event,fn])}
  on('Network.requestWillBeSent',({requestId,type,request,initiator,timestamp,wallTime})=>{
    if(!['Fetch','XHR'].includes(type)||!/^https?:\/\//.test(request.url))return;
    const frames=[];
    for(let stack=initiator.stack;stack&&frames.length<24;stack=stack.parent)
      for(const {scriptId,lineNumber,columnNumber,url} of stack.callFrames)
        if(url.startsWith(origin+'/'))frames.push({scriptId,lineNumber,columnNumber});
    if(requests.size>=100)requests.delete(requests.keys().next().value);
    requests.set(requestId,{label:requestLabel(request),frames,start:Math.round(wallTime*1000),timestamp});
  });
  on('Network.responseReceived',({requestId,response})=>{
    const req=requests.get(requestId);
    if(req)req.status=response.status;
  });
  for(const event of ['loadingFinished','loadingFailed'])on('Network.'+event,({requestId,timestamp})=>{
    const req=requests.get(requestId);
    if(req){
      req.end=req.start+Math.round((timestamp-req.timestamp)*1000);
      if(event==='loadingFailed')req.status='失败';
    }
  });
  for(const event of ['ItemAdded','ItemUpdated','ItemRemoved','ItemsCleared'])
    on('DOMStorage.domStorage'+event,({storageId})=>{
      if(storageId.securityOrigin===origin&&storage.length<500)storage.push(Date.now());
    });
  return {requests,storage,close:()=>{for(const [event,fn] of subscriptions)cdp.off(event,fn)}};
}

export async function captureClick({origin,cdp},state,signal){
  const locator=sourceLocator(cdp,origin,state.project.sources,signal);
  const recording=collect(cdp,origin);
  let contextId;
  const evaluate=async expression=>{
    const {result}=await cdp.send('Runtime.evaluate',{expression,contextId,returnByValue:true,awaitPromise:true});
    return result.value;
  };
  const stop=()=>evaluate('observation.finish()').catch(()=>null);
  try{
    const {frameTree}=await cdp.send('Page.getFrameTree');
    if(!frameTree.frame.url.startsWith(origin+'/'))throw Error();
    const world=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'Glassbox'});
    contextId=world.executionContextId;
    await Promise.all([cdp.send('Debugger.enable'),cdp.send('Network.enable'),cdp.send('DOMStorage.enable')]);
    await cdp.send('Debugger.setAsyncCallStackDepth',{maxDepth:8});
    signal.throwIfAborted();
    signal.addEventListener('abort',stop,{once:true});
    const click=await evaluate('('+arm.toString()+')(); observation.next');
    if(!click||signal.aborted)throw Error();
    const snapshot=screenshot(cdp,click.box).catch(()=>undefined);
    const registered=listener(cdp,contextId,locator).catch(()=>undefined);
    const sinceClick=()=>[...recording.requests.values()].filter(r=>r.start>=click.time);
    do{
      await delay(100,undefined,{signal});
    }while(Date.now()-click.time<450||Date.now()-click.time<3000&&sinceClick().some(r=>!r.end));
    const {counts,cutoff}=await stop()||{cutoff:Date.now()};
    const requests=sinceClick().filter(r=>r.start<=cutoff);
    const storage=recording.storage.filter(time=>time>=click.time&&time<=cutoff).length;
    for(const req of requests.slice(0,8))req.location=await locator.first(req.frames);
    return buildTrace(state,{click,snapshot:await snapshot,registered:await registered,requests,storage,counts,cutoff});
  }finally{
    signal.removeEventListener('abort',stop);
    recording.close();
    locator.close();
    if(contextId)await evaluate('observation?.finish(); delete globalThis.observation').catch(()=>{});
    await Promise.allSettled(['DOMStorage','Network','Debugger'].map(name=>cdp.send(name+'.disable')));
  }
}

function buildTrace(state,{click,registered,snapshot,requests,storage,counts,cutoff}){
  const traceId=randomUUID(),duration=Math.max(0,cutoff-click.time);
  const first=requests.find(r=>r.location)||requests[0],site=registered||first?.location;
  const named=[...state.features.values()].filter(f=>f.category==='action'&&click.label&&
    (f.action?.label===click.label||f.name===click.label));
  const feature=named.length===1?named[0]:site&&state.explorer.at(site.file,site.line,site.column);
  const featureId=state.ids.get(feature)||'trace:'+traceId;
  const nodes=[],edges=[];
  function add(kind,title,lane,tier,extra={}){
    const id=traceId+':'+kind,from=nodes.at(-1)?.id;
    const expandables=extra.location?['source','callers','timeline']:['timeline'];
    nodes.push({id,kind,title,tier,lane,expandables,...extra});
    if(from)edges.push({id:from+'>'+id,from,to:id,tier:kind==='handler'?tier:'observed',label:kind==='handler'?'入口关联':'同一观察窗口'});
  }
  add('trigger',named.length===1?'点击「'+feature.name+'」':'页面点击',0,'observed',{snapshot,
    tierNote:'真实点击；截图为点击后目标所在区域。'});
  if(first?.location)add('handler','发起请求',1,'observed',{location:first.location,
    subtitle:first.location.file+':'+first.location.line,tierNote:'浏览器记录的请求发起栈；与点击的关联按时间观察。'});
  else if(registered)add('handler','已注册的点击处理',1,'static',{location:registered,
    subtitle:registered.file+':'+registered.line,tierNote:'监听器已注册，未跟踪其具体执行分支。'});
  else add('handler','未定位处理函数',1,'unverified');
  if(first)add('network',first.label,2,'observed',{location:first.location,subtitle:first.status?'响应 '+first.status:'等待响应',
    metrics:[{label:'请求数',value:String(requests.length)}]});
  if(storage)add('storage','浏览器存储变化',3,'observed',{metrics:[{label:'变动',value:String(storage)}]});
  const changes=counts&&counts.childList+counts.attributes+counts.characterData;
  add('state',counts?changes?'页面发生变化':'未观察到 DOM 变化':'页面已切换',3,counts?'observed':'unverified',
    counts?{metrics:[{label:'结构',value:String(counts.childList)},{label:'属性',value:String(counts.attributes)},
      {label:'文本',value:String(counts.characterData)}]}:{});
  const lanes=[{name:'页面',kind:'main',spans:[{id:traceId+':window',label:'点击观察窗口',startMs:0,endMs:duration}]}];
  if(requests.length)lanes.push({name:'浏览器请求',kind:'network',spans:requests.map((r,i)=>({
    id:traceId+':request:'+i,label:r.label,startMs:r.start-click.time,
    endMs:Math.max(r.start-click.time,Math.min(duration,(r.end||cutoff)-click.time)),
    status:!r.end||r.end>cutoff?'wait':r.status==='失败'||r.status>=400?'error':'ok',location:r.location
  }))});
  const summary='点击后 '+duration+' ms 内记录到 '+requests.length+' 次请求'+(counts?'、'+changes+' 处 DOM 变化':'')+'。';
  const graph={featureId,nodes,edges,summary,version:state.project.version};
  return {traceId,featureId,graph,lanes};
}
