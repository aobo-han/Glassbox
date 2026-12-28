import {api,esc,toast,modal} from '../shared.js';
import {normalize,trace} from '../pack/schema.js';
import {rawList} from '../pack/index.js';
import {boot} from './runtime.js';
import {driver} from './driver.js';
import {explorer,observedAction} from './explorer.js';

const links=new WeakMap();
function release(id){
  fetch('/api/live/close',{keepalive:true,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})}).catch(()=>{});
}
export async function openLive(slug,signal){
  // Only a rejected launch has no live session and no application requests.
  // A transport failure or a failed business request must never be retried here.
  const open=()=>api('/api/live/open',{slug},signal);
  const {id,app}=await open().catch(async error=>{
    if(signal?.aborted||!/^后端(?:进程退出|服务启动超时)/.test(error.message))throw error;
    document.dispatchEvent(new CustomEvent('glassbox:startup-retry',{detail:{slug,reason:error.message}}));
    toast('后端未就绪，正在重新建立独立会话（仅重试一次）。');
    await new Promise(resolve=>setTimeout(resolve,600));
    signal?.throwIfAborted();
    return open();
  });
  try{
    const {project}=await normalize(app,['react','vue'].includes(slug)?slug:null);
    const probe=await fetch('/studio/pack/probe.js',{signal}).then(r=>r.text());
    signal?.throwIfAborted();
    Object.assign(project,{id:'live-'+slug,live:slug,backend:app.backend,runtime:app.runtime,engine:app.engine,services:app.services,profiles:app.profiles,assessment:app.assessment});
    const portals=[{label:app.primary||app.name,entry:app.entry,...project.app,apiOrigins:app.apiOrigins||[]},...app.portals||[]];
    links.set(project,{id,probe,hint:app.demoHint,portals});
    return project;
  }catch(e){release(id);throw e}
}

async function stream(id,request,deliver){
  const res=await fetch('/api/live/request',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id,request})});
  if(!res.ok)throw Error((await res.json()).error||'无法连接后端。');
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='',finished=false;
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    buffer+=value;
    const parts=buffer.split('\n');buffer=parts.pop();
    for(const line of parts){
      const {type,data}=JSON.parse(line);
      if(type==='error')throw Error(data);
      if(type==='response')finished=true;
      deliver(type,data);
    }
  }
  if(!finished)throw Error('后端连接中断。');
}
const manualAction=r=>observedAction(r,{label:'手动 · '+r.title},'manual');
function archive(container,p,runs){
  // Never acquire a session, start a frame or send requests for a saved trace.
  const actions=runs.filter(r=>r.liveSource==='manual').map(manualAction);
  container.innerHTML=`<section class="archive">
    <div class="bar"><strong>已保存 · ${runs.length} 条操作</strong><div class="push"></div>
      <button class="archiveEvents">原始事件</button>
      <button class="outline" data-live="${esc(p.offline)}" title="用新的临时数据库打开项目，由你操作">另开新现场</button></div>
    <p>正在回看保存时的证据。另开现场会使用新的临时数据库。</p>
    ${runs.map((r,i)=>{
      const requests=r.steps.filter(s=>s.kind==='response'&&s.place==='浏览器').map(({values:v})=>
        `<span class="${v.状态>=400||!Number.isInteger(v.状态)?'failedRequest':''}">${esc(v.方法)} ${esc(v.状态)}</span>`).join(' · ');
      return `<div class="record">
        <button data-archive-run="${i}"><strong>${esc(r.title)}</strong>
        <small>${new Date(r.time).toLocaleTimeString('zh-CN',{hour12:false})} · ${requests||r.steps.length+' 步'}${r.chat.length?' · '+r.chat.length+' 次追问':''}</small></button>
        ${r.results.length?`<button class="outline" data-archive-results="${i}">${r.results.length} 次实验</button>`:''}
      </div>`;
    }).join('')}
  </section>`;
  const entries=[...container.querySelectorAll('[data-archive-run]')];
  return {destroy(){},manualActions:()=>actions,show(record){
    container.querySelector('.archiveEvents').onclick=()=>rawList(record);
    const current=entries[runs.indexOf(record)];
    for(const button of entries)button.setAttribute('aria-current',String(button===current));
    if(current&&container.clientHeight)container.scrollTop=Math.max(0,current.offsetTop+current.offsetHeight-container.clientHeight+12);
  }};
}
export function mount(container,p,{onRun,onError,onReset,onProgress,onExplore,savedRuns,replicaMode=false}){
  if(p.offline)return archive(container,p,savedRuns);
  const {id,probe,hint,portals}=links.get(p);
  const seed=crypto.randomUUID().slice(0,7);
  // Opaque per-session aliases let the planner compare records across portals.
  // Never forward arbitrary object fields, tokens, names or email addresses.
  const aliases=new Map();
  function references(body){
    const key=v=>{
      const id=typeof v==='object'&&v?v._id??v.id:v;
      if(typeof id!=='string'||!/^(?:[a-f0-9]{24}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id))return;
      if(!aliases.has(id)&&aliases.size<1200)aliases.set(id,'R'+(aliases.size+1));
      return aliases.get(id);
    };
    try{
      const data=JSON.parse(body),record=data?.data??data;
      const row=record?.order??record?.product??record?.task??record?.note??(key(record)?record:record?.user);
      const ref=key(row);
      if(!ref)return;
      const related=[key(row.userId??row.user),...(Array.isArray(row.items)?row.items.slice(0,5).map(i=>key(i?.productId??i?.product)):[])].filter(Boolean);
      return {记录代号:ref,...(related.length?{关联代号:related.join(',')}:{})};
    }catch{}
  }
  // Only the bundled demo projects publish local, disposable identities.
  const identities=p.example?Object.fromEntries([...(hint||'').matchAll(/(馆员|读者)：([\w.-]+)\s*\/\s*([\w.-]+)/g)]
    .map(([,role,user,password])=>[role,{user,password}])):{};
  const renew=()=>api('/api/live/lease',{id}).catch(()=>{});
  const heartbeat=setInterval(renew,45000);
  renew();
  container.innerHTML=`<div class="connected">
    <div id="liveStrip" data-state="busy"><i></i><button id="liveInfo">${esc(p.runtime)} · ${esc(p.engine)}</button>
      <output>连接中…</output><button id="liveRaw" title="查看原始事件">事件</button>
      <label><input type="checkbox" id="liveConsent">允许下次确认</label>
    </div>
    ${hint?'<'+'div class="demoHint">'+esc(hint)+'</div>':''}
    <iframe id="liveFrame" title="全栈项目交互现场" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer"></iframe>
  </div>`;
  const el=container.querySelector('iframe'),strip=container.querySelector('#liveStrip');
  const output=strip.querySelector('output'),consent=strip.querySelector('input'),raw=strip.querySelector('#liveRaw');
  const frames=new Map();
  let serial=0,waiting,activePortal=0;
  const currentPort=()=>frames.get(activePortal).port;
  const picker=document.createElement('select');
  if(portals.length>1){
    picker.setAttribute('aria-label','前端入口');
    portals.forEach(({label},i)=>picker.add(new Option(label,String(i))));
    strip.insertBefore(picker,output);
    picker.onchange=()=>{agent.pause();switchPortal(+picker.value).catch(onError)};
  }
  async function switchPortal(index){
    if(closed||!portals[index])throw Error('前端入口不可用。');
    if(index===activePortal)return;
    const previous=frames.get(activePortal);
    previous.frame.hidden=true;previous.frame.removeAttribute('id');
    activePortal=index;picker.value=String(index);
    if(!frames.has(index)){
      const frame=el.cloneNode(false);
      frame.removeAttribute('src');
      frame.title=portals[index].label;
      connectFrame(frame,index);
    }
    const target=frames.get(index);
    target.frame.hidden=false;target.frame.id='liveFrame';
    await target.ready;
  }
  function rpc(type,data){
    return new Promise((resolve,reject)=>{
      const key=++serial;
      const timer=setTimeout(()=>{waiting=null;reject(Error('页面长时间没有响应，探索已停止。'))},46000);
      waiting={key,done:result=>{clearTimeout(timer);waiting=null;resolve(result)}};
      currentPort().postMessage({type,key,data});
    });
  }
  let replica;
  async function repeat(trail,valid){
    const copy=await openLive(p.live);
    if(!valid()||copy.version!==p.version){release(links.get(copy).id);throw Error('版本不一致')}
    const host=document.createElement('div');
    const rect=container.getBoundingClientRect();
    // Keep the duplicate viewport in layout: off-screen frames throttle
    // animation frames, so transitioning dialogs can remain hidden forever.
    host.style.cssText='position:fixed;inset:0 auto auto 0;opacity:0.001;pointer-events:none;width:'+(rect.width||930)+'px;height:'+(rect.height||550)+'px';
    host.inert=true;document.body.append(host);
    try{
      replica=mount(host,copy,{onExplore(){},onRun(){},onError(){},onProgress(){},replicaMode:true});
      await replica.ready;
      let run;
      for(const [i,{input,requests}] of trail.entries()){
        if(!valid())throw Error('已取消');
        if(input.portal!=null)await replica.switchPortal(input.portal);
        const fail=reason=>{throw Object.assign(Error(reason),{stage:i+1})};
        let visible=false;
        for(let attempt=0;attempt<12&&valid();attempt++){
          const snapshot=await replica.rpc('scene');
          if(snapshot.scene?.items.some(item=>item.key===input.key)){visible=true;break}
          await new Promise(ok=>setTimeout(ok,160));
        }
        if(!visible)fail('未找到相同的页面控件');
        const result=await replica.rpc('act',input);
        if(!result.clicked)fail('未能提交操作');
        run=result.run;
        const http=run.steps.filter(s=>s.kind==='response'&&s.place==='浏览器');
        if(http.length!==requests.length||requests.some(q=>!http.some(r=>r.values.方法===q.method&&r.values.路径===q.path&&r.values.状态===q.status)))fail('请求或状态不一致');
        await new Promise(ok=>setTimeout(ok,130));
      }
      if(!valid()||!run)throw Error('已取消');
      run.title='独立复测 · '+run.title;
      onRun(run);announce(run);
      return run;
    }finally{replica?.destroy();replica=null;host.remove()}
  }
  const causal=(plan,signal,cycle=false)=>api('/api/live/'+(cycle==='mesh'?(plan?'stress':'resilience'):
    cycle?(plan?'cycle':'cycles'):(plan?'experiment':'causes')),{id,plan},signal);
  const agent=explorer({rpc,repeat,causal,switchPortal,assessment:p.assessment,version:p.version,portals:portals.map(p=>p.label),personas:Object.keys(identities),sources:p.sources,demo:hint?.includes('admin@example.test'),notify:state=>{
    if(closed)return;
    if(state.phase==='paused')currentPort().postMessage({type:'pause'});
    onExplore(state);
    document.dispatchEvent(new CustomEvent('glassbox:explore',{detail:structuredClone(state)}));
  }});
  let closed=false,current,sql=0,count=0,resolve,reject;
  const ready=new Promise((ok,fail)=>{resolve=ok;reject=fail});
  const timer=setTimeout(()=>reject(Error('项目加载超时，请重新打开。')),60000);
  const captured=new Set();
  const manualActions=new WeakMap();
  let progress=[];
  consent.onchange=()=>currentPort().postMessage({type:'consent',data:consent.checked});
  raw.onclick=()=>current&&rawList(current);
  strip.querySelector('#liveInfo').onclick=()=>modal('本次连接',`<h3>${esc(p.name)}</h3>
    <p>${esc(p.framework)} → ${esc(p.runtime)} → ${esc(p.engine)} · ${Object.keys(p.sources).length} 个文件</p>
    <p>在本机临时数据库中运行。刷新会重置数据，离开或空闲 20 分钟后会话结束。项目使用内存存储，原生确认框默认取消。</p>
    <p>${esc(p.origin)}<br>${esc(p.revision)}</p><details><summary>${esc(p.license||'许可')}</summary>
    <pre class="license">${esc(p.licenseText||p.origin)}</pre></details>`);
  function show(r){
    current=r;raw.textContent=r.total+' 事件';
    const replies=r.steps.filter(s=>s.kind==='response'&&s.place==='浏览器');
    output.textContent=replies.length?replies.length+' 次请求 · HTTP '+[...new Set(replies.map(s=>s.values.状态))].join(' / ')+' · '+r.steps.filter(s=>s.place==='数据库'&&s.kind!=='snapshot').length+' 次数据库操作 → 页面':'等待请求 · '+r.title;
    output.title=output.textContent;
  }
  function capture({rows,options,title,manual,command},index){
    const prefix=portals[index].prefix;
    if(prefix)for(const s of rows)if(!s.file.startsWith('server/'))s.file=prefix+s.file;
    const steps=trace(rows,p.sources);
    const liveSource=replicaMode?'replica':manual===null?'mixed':command?'agent':manual?'manual':'page';
    const r={id:crypto.randomUUID(),portal:index,title:manual||title,liveSource,steps,total:rows.length,options,
      focus:Math.max(0,steps.findIndex(s=>s.kind==='request'&&s.place)),events:rows.length>steps.length?rows:undefined};
    if(liveSource==='manual')manualActions.set(r,manualAction(r));
    captured.add(r.id);onRun(r);show(r);
    if(!replicaMode)announce(r);
    return r;
  }
  function announce(r){
    const {sources,entry,name,dependencies,version,id,framework,engine,runtime}=p;
    document.dispatchEvent(new CustomEvent('glassbox:live',{detail:{project:{sources,entry,name,dependencies,version,id,framework,engine,runtime,services:p.services,profiles:p.profiles},run:structuredClone(r)}}));
  }
  function connectFrame(frame,index){
  const {port1:port,port2}=new MessageChannel();
  const portal=portals[index];
  let loaded;
  const frameReady=new Promise(ok=>{loaded=ok});
  frames.set(index,{frame,port,ready:frameReady,loaded});
  port.onmessage=({data:{type,data}})=>{
    if(closed)return;
    if(type==='takeover'){agent.pause();return}
    if(type==='idle'){strip.dataset.state='idle';if(current)show(current);return}
    if(type==='answer'&&data.key===waiting?.key){waiting.done(data);return}
    if(type==='busy'){
      progress=[];strip.dataset.state='busy';sql=count=0;output.textContent='页面交互中…';
    }else if(type==='alert'||type==='fault'){if(!replicaMode)toast(data)}
    else if(type==='reset')consent.checked=false;
    else if(type==='fetch'){
      const {key,request}=data;
      const send=(type,data)=>{if(!closed)port.postMessage({type,key,data})};
      stream(id,index?{...request,portal:index}:request,(type,data)=>{
        if(closed)return;
        if(type==='request')output.textContent='#'+data.seq+' '+data.method+' '+data.path;
        if(type==='step'){
          if(data.place==='数据库'&&data.kind!=='snapshot')sql++;
          output.textContent='后端 '+(++count)+' 步 · '+sql+' 次数据库操作 → '+(data.values?.服务?data.values.服务+' · ':'')+data.title;
        }
        if(type==='response'){
          data.refs=references(data.body);
          output.textContent='HTTP '+data.status+' → 页面更新中';
        }
        if(type==='step')progress.push(data);
        if(type==='request')progress.push({place:'浏览器',kind:'request',title:data.method+' '+data.path,values:{请求序号:data.seq}});
        if(type==='response')progress.push({place:'浏览器',kind:'response',title:'HTTP '+data.status,values:{请求序号:data.seq,状态:data.status}});
        onProgress(progress);
        send(type,data);
      }).catch(e=>{if(!closed){onError(e);send('error')}});
    }else if(type==='run'){
      clearTimeout(timer);
      try{
        const run=capture(data,index);
        if(data.command&&waiting?.key===data.command.key)waiting.done(run.liveSource==='mixed'?{busy:true}:{run,clicked:data.command.clicked});
        else if(run.liveSource==='page')agent.passive(run);
        resolve();loaded();
      }catch(e){onError(e);reject(e);loaded()}
      strip.dataset.state='idle';
    }
  };
  frame.onload=()=>{
    frame.onload=null;
    const {entry,apiOrigins:origins,js,css,html,settle}=portal;
    const first=p.sources[(portal.prefix||'')+entry].split('\n').findIndex(l=>l.trim())+1;
    const code='input=>('+String(boot)+')(input,('+String(driver)+'))';
    frame.contentWindow.postMessage({type:'framework-copy',code,input:{app:{js,css,html,settle},origins,entry,first,probe,seed,identities}},'*',[port2]);
  };
  frame.src='/studio/pack/host.html';
  if(!frame.isConnected)el.parentNode.append(frame);
  }
  connectFrame(el,0);
  function destroy(){
    if(closed)return;
    agent.stop();waiting?.done({busy:true});replica?.destroy();
    closed=true;clearInterval(heartbeat);clearTimeout(timer);resolve();
    for(const {port,frame,loaded} of frames.values()){port.close();loaded();frame.remove()}
    release(id);removeEventListener('pagehide',destroy);
  }
  addEventListener('pagehide',destroy);
  return {ready,destroy,show,agent,rpc,switchPortal,reload:onReset,
    manualActions:runs=>runs.map(r=>manualActions.get(r)).filter(Boolean),
    experiment(r,option){
    if(!captured.has(r.id))throw Error('此操作属于已结束的会话，请在当前窗口重新操作。');
    return api('/api/live/check',{id,option});
  }};
}
