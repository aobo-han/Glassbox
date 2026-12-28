import {SourceMap} from 'node:module';
import {posix} from 'node:path';
import {origin,mime} from './observe-page.mjs';

// Correlate by an opaque per-request id, not by arrival order. Strip the id
// before dispatch. Only frames in the project's own sources become evidence.
function capture(){
  Error.stackTraceLimit=30;
  const frames=new Map();
  const key='x-glassbox-frame';
  globalThis.__gbFrames=frames;
  function mark(){
    const id=crypto.randomUUID();
    if(frames.size>=300)frames.delete(frames.keys().next().value);
    frames.set(id,new Error().stack);
    return id;
  }
  const send=globalThis.fetch;
  globalThis.fetch=function(input,init){
    const headers=new Headers(init?.headers??input?.headers);
    headers.set(key,mark());
    return send.call(this,input,{...init,headers});
  };
  const xhr=XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send=function(...args){
    this.setRequestHeader(key,mark());
    return xhr.apply(this,args);
  };
}

function sourceFrames(pages,project,plan){
  const maps=new Map(),dir=posix.dirname(plan.entry);
  for(const [path,contents] of pages){
    if(!path.endsWith('.js.map'))continue;
    const map=JSON.parse(contents.toString());
    // Both single-entry esbuild and Vite emit one level above their chunks.
    map.sources=map.sources.map(name=>posix.join(dir,'out',posix.dirname(path),name));
    maps.set('/'+path.slice(0,-4),new SourceMap(map));
    pages.delete(path);
  }
  return stack=>{
    const sites=[];
    for(const frame of (stack||'').split('\n')){
      const match=frame.trim().match(/^at (?:(.+?) \()?http:\/\/127\.0\.0\.1:\d+([^?: )]*)(?:\?[^: ]*)?:(\d+):(\d+)\)?$/);
      if(!match)continue;
      const [,name,path,row,col]=match,map=maps.get(path);
      const {originalSource:file,originalLine:line}=map?map.findEntry(row-1,col-1):
        {originalSource:posix.join(dir,path==='/'?'index.html':path),originalLine:row-1};
      if(!Object.hasOwn(project.sources,file)||!(line>=0))continue;
      const label=name?.replace(/^async /,'');
      sites.push({file,line:line+1,kind:'frontend',label:label&&/^[\w$. ]+$/.test(label)?label:'页面调用'});
      if(sites.length>=8)break;
    }
    return sites.reverse();
  };
}

// Axios interceptors often defer dispatch through a chain of promises.
// Chromium can supply the original caller across those async boundaries.
async function initiators(context,page){
  const stacks=new Map();
  try{
    const cdp=await context.newCDPSession(page);
    await cdp.send('Debugger.enable');
    await cdp.send('Debugger.setSkipAllPauses',{skip:true});
    await cdp.send('Debugger.setAsyncCallStackDepth',{maxDepth:12});
    await cdp.send('Network.enable');
    cdp.on('Network.requestWillBeSent',({request,initiator})=>{
      const id=request.headers['x-glassbox-frame'];
      if(!id||!initiator.stack)return;
      const frames=[];
      for(let stack=initiator.stack;stack;stack=stack.parent){
        for(const f of stack.callFrames){
          if(!f.url.startsWith(origin+'/'))continue;
          frames.push('at '+(f.functionName||'<anonymous>')+' ('+f.url+':'+(f.lineNumber+1)+':'+(f.columnNumber+1)+')');
        }
      }
      if(stacks.size>=300)stacks.delete(stacks.keys().next().value);
      stacks.set(id,frames.join('\n'));
    });
  }catch{/* A stack captured at fetch/XHR dispatch is still available. */}
  return stacks;
}

// Compare the latest changed resource with a later collection read. Keep the
// real identifier in this session only; expose a local ordinal to the report.
function responses(){
  let last,serial=0;
  return (body,url,method,status)=>{
    const flags={};
    if(body.length>1024*1024||status<200||status>=300)return {flags};
    try{
      let json=JSON.parse(body),resource;
      if(!json||typeof json!=='object')return {flags};
      const path=url.pathname.replace(/\/$/,'');
      if(Array.isArray(json)){
        if(method!=='GET'||!last||path!==last.path||url.origin!==last.origin)return {flags};
        const rows=json.filter(row=>row?.id===last.id);
        if(rows.length!==1)return {flags};
        json=rows[0];
        resource=last.resource;
      }else if(['POST','PATCH','PUT'].includes(method)&&
          (Number.isSafeInteger(json.id)||typeof json.id==='string'&&/^[\w-]{1,80}$/.test(json.id))){
        const segments=path.split('/');
        const i=segments.lastIndexOf(String(json.id));
        const base=i>1?segments.slice(0,i).join('/'):method==='POST'?path:undefined;
        if(base){
          resource=last?.path===base&&last.id===json.id&&last.origin===url.origin?last.resource:++serial;
          last={resource,path:base,id:json.id,origin:url.origin};
        }
      }
      const entries=Object.entries(json);
      for(const [key,value] of entries.slice(0,24)){
        if(typeof value==='boolean'&&/^[a-zA-Z]\w{0,31}$/.test(key)&&!/secret|pass|token|key/i.test(key))flags[key]=value;
        if(/^(state|status)$/i.test(key)&&typeof value==='string'&&
           /^(PENDING|ACTIVE|INACTIVE|OPEN|CLOSED|IN_PROGRESS|DONE|COMPLETED|CANCELLED|CANCELED|ARCHIVED|DRAFT|PUBLISHED|SUCCESS|FAILED)$/i.test(value))flags[key]=value;
      }
      return {flags,resource,stateResponse:entries.length>0&&entries.length===Object.keys(flags).length};
    }catch{return {flags}}
  };
}

export function publicPath(value){
  return value.split('/').map(part=>/^(?:[\w-]{1,24}|\w{1,20}\.\w{1,6})$/.test(part)||!part?part:'…').join('/');
}

// Check exact JSON string values in memory. Only the matching control's
// label is passed to the report, never the form value or response body.
function matchingFields(data,fields){
  if(!fields.length||!data.length||data.length>1024*1024)return [];
  const matches=new Set();
  try{
    JSON.parse(data,(_key,value)=>{
      if(typeof value==='string')for(const field of fields){
        if(field.value===value)matches.add(field.label);
      }
      return value;
    });
  }catch{return []}
  return [...matches];
}

export async function connect(browser,pages,project,plan,server){
  const locate=sourceFrames(pages,project,plan);
  const responseFlags=responses();
  // A split frontend may have a single absolute development API URL.
  // Treat it as a virtual alias only: no traffic to the real local port.
  const aliases=new Set();
  const prefix=posix.dirname(plan.entry);
  for(const [file,src] of Object.entries(project.sources)){
    if(prefix!=='.'&&!file.startsWith(prefix+'/')||!/[.](?:[cm]?[jt]sx?|vue|html)$/.test(file))continue;
    for(const m of src.matchAll(/\b(?:baseURL|[\w]*API[\w]*|fetch|axios)[^\r\n;]{0,100}?["'`](https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)(?=[/"'`])/gi)){
      if(URL.canParse(m[1]))aliases.add(new URL(m[1]).origin);
    }
  }
  const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,
    locale:'zh-CN',viewport:{width:1280,height:820},reducedMotion:'reduce'});
  await context.setOffline(true);
  await context.routeWebSocket('**/*',socket=>socket.close());
  const page=await context.newPage();
  page.setDefaultTimeout(4000);
  const asyncStacks=await initiators(context,page);
  await page.addInitScript(capture);
  let pending=0,last=0,failure,errors=0,requests=[],fields=[];
  page.on('pageerror',()=>errors++);
  page.on('dialog',d=>d.dismiss().catch(()=>{}));
  async function handle(route){
    const req=route.request(),url=new URL(req.url());
    const local=url.origin===origin;
    if(!local&&(aliases.size!==1||!aliases.has(url.origin)))return route.abort();
    let path;
    try{path=decodeURIComponent(url.pathname.slice(1))||'index.html'}catch{return route.abort()}
    if(local&&req.method()==='GET'&&(pages.has(path)||req.isNavigationRequest())){
      if(!pages.has(path))path='index.html';
      const type=mime[posix.extname(path).slice(1)]||'application/octet-stream';
      return route.fulfill({body:pages.get(path),contentType:type});
    }
    if(!['fetch','xhr'].includes(req.resourceType()))return route.abort();
    const headers=await req.allHeaders();
    if(headers.accept?.includes('text/event-stream'))return route.abort();
    const id=headers['x-glassbox-frame'];
    for(const name of ['x-glassbox-frame','accept-encoding','connection','content-length'])delete headers[name];
    const stack=id&&await req.frame().evaluate(id=>{
      const frames=globalThis.__gbFrames;
      const stack=frames?.get(id);
      frames?.delete(id);
      return stack;
    },id).catch(()=>null);
    const data=req.postDataBuffer()||Buffer.alloc(0);
    if(data.length>4*1024*1024||requests.length>=80)return route.abort();
    // Match the original resource, never the redacted display path.
    const front=locate(asyncStacks.get(id));
    asyncStacks.delete(id);
    const record={method:req.method(),key:url.pathname+url.search,path:publicPath(url.pathname),front:front.length?front:locate(stack),
      auth:headers.authorization?'带 Authorization':headers.cookie?'带 Cookie':'',
      protection:headers['x-csrf-token']||headers['x-xsrf-token']?'带 CSRF 头':'',
      submitted:matchingFields(data,fields),
      body:data.length?(/json/i.test(headers['content-type'])?'JSON 请求体':'带请求体'):''};
    requests.push(record);
    let response;
    try{
      response=await server.send({method:req.method(),path:url.pathname+url.search,headers,body:data.toString('base64')});
    }catch(error){failure=error;return route.abort()}
    const body=Buffer.from(response.body,'base64');
    Object.assign(record,{status:response.status,sites:response.sites,returned:matchingFields(body,fields),
      ...responseFlags(body,url,req.method(),response.status)});
    for(const name of ['content-encoding','content-length','transfer-encoding','connection'])delete response.headers[name];
    return route.fulfill({body,status:response.status,headers:response.headers});
  }
  await context.route('**/*',async route=>{
    pending++;
    try{await handle(route)}catch{errors++;await route.abort().catch(()=>{})}
    finally{pending--;last=Date.now()}
  });
  return {
    page,
    async run(operation,tracked=[]){
      fields=tracked;
      requests=[];errors=0;
      await operation();
      const start=last=Date.now();
      do{
        await page.waitForTimeout(75);
        if(failure)throw failure;
        if(Date.now()-start>32000)throw Error('页面请求未结束，请检查后端响应。');
      }while(pending||Date.now()-last<400);
      return {requests:requests.filter(r=>r.status),errors};
    }
  };
}
