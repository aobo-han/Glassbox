import {$,icon,esc,api,toast,modal,close} from './shared.js';
import {list,save,remove,measurement,versionInfo,snapshotRuns,archivedRun} from './records.js';
import {inspect,snippet,flow,center} from './visual.js';
import {renderHistory,download,compare} from './history.js';
import {renderLab,checkDecision,sourceTrials} from './lab.js';
import {renderChat,requestContext,investigate} from './investigation.js';
import * as login from './login.js';
import {drawTrace,syncTrace,toggleTrace} from './trace.js';
import {rail,showSharedRequests} from './live/rail.js';
import {renderAtlas} from './live/atlas.js';
import {enablePicker,relatedReads} from './pick.js';
import {enableWatch,showSharedUpdates} from './watch.js';
import {indexRecords,indexTrials} from './sites.js';
const adapters={manyu:async()=>login,game:()=>import('./game/index.js'),journey:()=>import('./importer/index.js'),reading:()=>import('./reading.js'),self:()=>import('./self.js')};
const workspace=new Map();
const drafts=new WeakMap();
const packed=p=>p?.format==='glassbox-project@1';
const local=p=>p?.id.startsWith('local-')||packed(p)&&!p.example;
const confirmAnalysis=p=>local(p)||p.id==='self';
const key=p=>JSON.stringify([p.id,p.version]);
let project,instance,run,focus=0,mode='inspect',view='live',proposal={},runs=[],saved=[],trial=false;
let generation=0,question,playTimer,selectedSite,chosenResult,allowModel=false;
let exploration,opening,archiveId;
const picker=enablePicker(()=>({run,instance,runs,project}),i=>{stop();step(i);revealStep()});
enableWatch(()=>({run,focus,view,mode,reviewing:instance?.reviewing?.()}),async snapshot=>{
  await save(snapshot);
  saved=await list();instance?.refreshUpdates?.();
  if(view==='history')renderPage();
},()=>saved);
function showExploration(state,openMap=false){
  const justFinished=exploration?.phase==='running'&&state.phase==='done';
  exploration=state;
  const errors=state.actions.filter(a=>a.issue?.verified).length;
  const count=state.actions.filter(a=>a.mode!=='page'&&a.mode!=='replica').length;
  $('exploreMode').textContent=state.phase==='running'?'Agent 操作中':'由你操作';
  $('exploreText').textContent=state.phase==='idle'?'开始探索后，Agent 会代填、提交表单，并可能在副本中验证。':
    state.message+' · Agent 操作 '+count+' 次 · '+errors+' 个已验证分支';
  $('toggleExplore').textContent=state.phase==='running'?'暂停':state.phase==='paused'?'继续探索':state.phase==='done'?'查看地图':'开始探索';
  if(openMap&&justFinished&&view==='live'&&state.actions.length)page('atlas');
  else if(view==='atlas')renderPage();
}
$('toggleExplore').onclick=()=>{
  if(exploration.phase==='done')page(view==='atlas'?'live':'atlas');
  else if(exploration.phase==='running')instance.agent.pause();
  else instance.agent.start();
};
const when=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false});
const warn=e=>toast(e.message||String(e));
for(const item of document.querySelectorAll('[data-icon]'))item.innerHTML=icon(item.dataset.icon,item.dataset.size||17);
$('dismiss').onclick=close;
$('modal').onclick=e=>{
  if(e.target!==$('modal'))return;
  const {left,right,top,bottom}=$('modal').getBoundingClientRect();
  if(e.clientX<left||e.clientX>right||e.clientY<top||e.clientY>bottom)close();
};
let available=[];
let installed=[],connecting=false;
const discover=()=>api('/api/live/projects').then(items=>{installed=items}).catch(()=>{});
discover();
function liveButtons(){
  if(!installed.length)return '';
  return '<h3>全栈现场 · 本机临时数据库</h3>'+installed.map(({slug,name,framework,runtime,engine})=>`<button data-live="${esc(slug)}">${icon('database',21)}<span><strong>${esc(name)}</strong><small>${esc(framework)} → ${esc(runtime)} → ${esc(engine)} · 点击启动</small></span>${icon('arrow')}</button>`).join('');
}
async function connect(slug,autoExplore=false){
  if(connecting)return;
  instance?.agent?.pause();
  connecting=true;
  close();
  $('name').textContent='启动全栈项目…';
  const controller=new AbortController(),started=Date.now();
  const item=installed.find(x=>x.slug===slug);
  modal('正在打开全栈项目',`<p>${esc(item?[item.name,item.runtime,item.engine].join(' · '):slug)}</p>
    <p role="status">正在准备临时数据库和后端。其他启动、复验或调查完成后会自动继续，首次构建可能需要几分钟。</p>
    <p><output id="bootTime">已等待 0 秒</output></p><button id="stopBoot">取消启动</button>`);
  const stopBoot=()=>controller.abort();
  const dialog=$('modal');
  $('stopBoot').onclick=()=>{stopBoot();close()};
  dialog.addEventListener('cancel',stopBoot);
  const clock=setInterval(()=>{
    if($('bootTime'))$('bootTime').textContent='已等待 '+Math.floor((Date.now()-started)/1000)+' 秒';
    if(!dialog.open)stopBoot();
  },1000);
  function clearBoot(){
    clearInterval(clock);dialog.removeEventListener('cancel',stopBoot);
    if($('stopBoot')&&dialog.open)close();
  }
  try{
    const {openLive}=await import('./live/index.js');
    const p=await openLive(slug,controller.signal);
    clearBoot();
    workspace.set(key(p),[]);
    history.replaceState(null,'','#live='+encodeURIComponent(slug));
    await mount(p,undefined,autoExplore);
  }catch(e){
    if(!project)await open('manyu');
    clearBoot();
    $('name').textContent=project.name;
    if(!controller.signal.aborted)modal('项目启动失败','<p>'+esc(e.message)+'</p><button id="retryBoot">重新启动</button>');
    if($('retryBoot'))$('retryBoot').onclick=()=>connect(slug);
  }finally{clearBoot();connecting=false}
}
fetch('/api/studio/examples').then(r=>r.json()).then(ids=>{available=ids}).catch(()=>{});
function choose(){
  const examples=[
    ['manyu','browser','漫屿 · 旅行手记','登录与口令核对'],
    ['reading','book','拾页 · 阅读计划','记录进度与本地保存'],
    ['journey','pin','山海足迹','收藏与刷新'],
    ['game','game','跳跃平台','跳跃、落地与计分'],
    ['self','inspect','Glassbox 自身','回放、实验与保存']
  ];
  const samples=[
    ['react','React 购物车','尺码、数量与小计'],
    ['vue','Vuex 聊天','切换会话与未读消息'],
    ['flask','Flaskr 博客','登录与数据库读写']
  ].filter(([id])=>available.includes(id));
  modal('切换项目',`<div class="projects">
    <button data-import class="importProject">${icon('folder',20)}<span>打开本地项目</span>${icon('arrow')}</button>
    <h3>内置作品</h3>
    ${examples.map(([id,i,name,desc])=>`<button data-project="${id}" ${id===project?.id?'aria-current="true"':''}>
      ${icon(i,19)}<span><strong>${name}</strong><small>${desc}</small></span>${id===project?.id?icon('check'):''}</button>`).join('')}
    ${samples.length?'<h3>已采集的项目</h3>':''}
    ${samples.map(([id,name,desc])=>`<button data-sample="${id}">${icon('code',19)}<span><strong>${name}</strong><small>${desc}</small></span></button>`).join('')}
    ${liveButtons()}
  </div>`,'projectMenu');
}
function browse(){
  modal('打开本地项目',`<div class="projects">
    <button id="pick">${icon('folder',22)}<span><strong>选择网页文件夹</strong><small>打开无需构建、可离线运行的 HTML 网页</small></span>${icon('arrow')}</button>
    <button id="pickPack">${icon('file',22)}<span><strong>打开采集包</strong><small>选择已有的 .glassbox.json 文件</small></span>${icon('arrow')}</button>
  </div>
  <p>请只打开可信项目。网页在浏览器副本中运行，向 Codex 发送源码前会请你确认。</p>
  <details><summary>网页文件夹支持哪些内容？</summary>
    <p>支持多个 HTML 入口、CSS、普通脚本和相对路径的 ES 模块。入口和引用文件合计不超过 512 KB。</p>
    <p>可以回看表单、键盘、点击、本地存储、短时异步任务和本地 JSON 读取。副本不能联网，也不能读取原站点的登录状态或存储。主动保存后，记录和源码会留在本机浏览器。</p>
  </details>
  <details><summary>如何打开 React、Vue 或后端项目？</summary>
    <p>用本地工具生成采集包后，选「打开采集包」查看操作、源码与对照。带前端构建的项目可在副本中操作。</p>
    <p>已安装依赖的 Node.js、Spring Boot 或 Flask 项目，可以将可信目录拖到 <strong>Open-Fullstack.cmd</strong>。没有前端时可直接测试 REST 接口。</p>
  </details>
  ${installed.length?'<details><summary>已接入的本机服务（'+installed.length+'）</summary><div class="projects">'+liveButtons()+'</div></details>':''}`,'projectMenu');
  $('pick').onclick=()=>$('dir').click();
  $('pickPack').onclick=()=>$('packInput').click();
}
$('project').onclick=async()=>{await discover();choose()};
$('open').onclick=async()=>{await discover();browse()};
async function importPage(files,entry){
  try{
    const adapter=await adapters.journey();
    const p=await adapter.fromFiles(files,entry);
    close();await mount(p);
    if(saved.some(s=>s.project.id===p.id&&s.project.version!==p.version)){
      page('history');toast('项目版本已变化。请核对历史记录中标记的引用。');
    }
  }catch(e){
    modal('暂时无法打开',`<p>${esc(e.message)}</p><button data-import class="outline">重新选择目录</button>`);
  }
}
$('dir').onchange=async()=>{
  const files=Array.from($('dir').files);
  $('dir').value='';
  const pages=files.map(f=>f.webkitRelativePath?.split('/').slice(1).join('/')||f.name)
    .filter(f=>/^[^/]+\.html?$/i.test(f)).sort((a,b)=>Number(b==='index.html')-Number(a==='index.html'));
  if(pages.length<=1)return importPage(files,pages[0]);
  modal('选择入口网页',`<p>目录中有多个网页。只会读取所选入口和它引用的文件。</p>
    <div class="projects">${pages.map((f,i)=>`<button data-entry="${i}">${icon('browser')}<span>${esc(f)}</span>${icon('arrow')}</button>`).join('')}</div>`);
  $('content').querySelectorAll('[data-entry]').forEach(b=>b.onclick=()=>importPage(files,pages[+b.dataset.entry]));
};
$('help').onclick=()=>modal('从一次操作开始',`<p>点左上角的作品名切换项目，也可以打开自己的网页目录。</p>
  <h3>先操作，再回看</h3><p>漫屿只用演示账号。试一次登录，再切换口令重试。下方的执行路径可以逐步播放，点「比较」查看两次操作最早的差异。回看记录不会重复提交表单，也不会倒退现场。</p>
  <h3>追到数值和源码</h3><p>在「数据流」拖动滑块，查看每步的值和对应语句。「关系图谱」分开显示操作走过的路径与文件引用。引用了文件，不一定执行过里面的代码。</p>
  <h3>让 Agent 继续查</h3><p>追问时，Codex 可以自己找步骤、搜源码、比较同版操作。在「调查过程」里展开依据。证据只覆盖采集到的部分。</p>
  <h3>只改一个条件</h3><p>试试在「拾页」记下 24 页，问“这次没保存，重开还能看到进度吗？”选择实验预测，再运行两份副本。可以让 Codex 根据实测复核。保存后可从探索记录继续查。</p>
  <a href="/index.html" target="_blank" rel="noopener">打开漫屿经典侧栏 ↗</a>`);
async function openPack({project:p,runs:captured}){
  if(!workspace.has(key(p)))workspace.set(key(p),captured);
  else{
    const present=workspace.get(key(p));
    for(const r of captured)if(!present.some(other=>other.recorded&&other.index===r.index))present.push(r);
  }
  close();await mount(p);
}
$('packInput').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';
  if(!file)return;
  try{
    if(file.size>32*1024*1024)throw Error('采集包上限为 32 MB。');
    const {normalize}=await import('./pack/index.js');
    const data=await normalize(JSON.parse(await file.text()));
    confirmChoice('打开工程采集包',data.project.name+' · '+data.project.framework+'。只打开可信项目。含构建的包可以在隔离框架中运行本地脚本。','打开项目',()=>openPack(data));
  }catch(err){warn(err)}
};
async function mount(p,snapshot,autoExplore=false,initialRun=null){
  const ticket=++generation;
  const module=p.live||p.offline?await import('./live/index.js'):packed(p)?await import('./pack/index.js'):await (adapters[p.id]||adapters.journey)();
  if(ticket!==generation)return;
  instance?.destroy();instance=null;picker.reset();stop();cancel();
  project=p;allowModel=false;selectedSite=null;chosenResult=null;proposal={};trial=false;run=null;
  archiveId=p.offline?snapshot.id:p.live?crypto.randomUUID():null;
  if(!p.offline&&location.hash.startsWith('#saved='))history.replaceState(null,'',location.pathname);
  $('exploring').hidden=!p.live;
  $('atlasNav').hidden=!p.live&&!(p.offline&&snapshot.run.liveSource==='manual');
  $('refresh').hidden=!!p.offline;
  $('atlas').replaceChildren();
  $('toggleExplore').disabled=true;
  showExploration({phase:'idle',actions:[],discovered:[],message:p.offline?'只显示这次保存的手动记录。选择请求可回看当时的步骤和源码。':'记录你在项目里的操作。选择请求可回看对应的步骤和源码。'});
  if(!p.offline&&!workspace.has(key(p)))workspace.set(key(p),[]);
  runs=p.offline?structuredClone(snapshotRuns(snapshot)):workspace.get(key(p));focus=0;
  $('name').textContent=p.name;$('liveName').textContent=p.name;
  $('revision').textContent=(p.offline?'保存版本 ':'版本 ')+p.version.slice(0,8);
  $('project').title=p.name+' · '+$('revision').textContent;
  $('notice').textContent=confirmAnalysis(p)?'首次提问前会请你确认是否发送相关源码':'由 Codex 结合源码和操作记录回答';
  $('question').value='';$('projectArea').replaceChildren();
  page('live');update();
  const hooks={
    savedRuns:p.offline?runs:null,
    showUpdates:(root,record)=>showSharedUpdates(root,p,record,saved,id=>{
      if(run!==record||trial||question)return toast('请先回到这条记录并完成当前的操作。');
      proposal={id};page('lab');$('change').focus();
    }),
    onPickInvalid:message=>{if(ticket===generation)picker.reset(message)},
    onExplore:state=>{if(ticket===generation)showExploration(state,autoExplore)},
    onReset:()=>connect(p.live),
    onProgress:steps=>{
      if(ticket!==generation||view!=='live')return;
      $('path').hidden=true;$('liveRail').hidden=false;
      rail($('liveRail'),steps,steps.length-1,true,p);
    },
    onRun(r){
      if(generation!==ticket||!r?.steps.length)return;
      const existing=r.sample&&runs.find(other=>other.sample);
      if(existing)r=existing;
      else{
        Object.assign(r,{time:Date.now(),projectId:p.id,version:p.version,chat:[],results:[]});
        runs.unshift(r);
        if(runs.length>40){
          const pinned=new Set(exploration?.actions.map(a=>a.runId));
          const index=runs.findLastIndex(r=>!pinned.has(r.id));
          if(index>0)runs.splice(index,1);
        }
      }
      select(r.id,p.id==='game'?(r.sample?0:r.steps.length-1):r.focus??0,false);
    },
    onError:e=>{if(generation===ticket)warn(e)},onResume:stop,
    onReview:active=>{if(generation===ticket)stageLabel(active)},
    onStep:i=>{if(generation===ticket&&run?.steps[i])step(i,false)}
  };
  instance=module.mount($('projectArea'),p,hooks);
  picker.reset();
  await instance.ready;
  if(ticket!==generation)return;
  if(initialRun)hooks.onRun(initialRun);
  if(p.live){
    $('toggleExplore').disabled=false;
    if(autoExplore)instance.agent.start();
  }
  if(p.id==='self'&&!snapshot&&runs.length)select(runs[0].id);
  if(packed(p)&&!p.live&&!snapshot){
    if(runs.length)select(runs[0].id);
    else await instance.reload();
  }
  if(snapshot){
    const r=snapshot.run;
    if(p.offline){
      select(r.id,snapshot.focus,false);
      if(snapshot.mode==='chat'||(!snapshot.mode&&r.chat?.length))setMode('chat');
      if(snapshot.view==='lab'&&r.results.length){
        const index=r.results.findIndex(result=>result.time===snapshot.resultTime);
        openResult(index<0?0:index);
      }else if(snapshot.view==='trace'||snapshot.view==='atlas'&&!$('atlasNav').hidden)page(snapshot.view);
      history.replaceState(null,'','#saved='+encodeURIComponent(snapshot.id));
      toast('已恢复保存的记录。查看证据不会重发请求。');
      return;
    }
    // Bring saved siblings back into the same version's graph without merging across versions.
    for(const other of saved){
      if(runs.length>=39||key(other.project)!==key(p)||runs.some(v=>v.id===other.run.id||v.sample&&other.run.sample))continue;
      runs.push(structuredClone(other.run));
    }
    const old=runs.findIndex(v=>v.id===r.id||v.sample&&r.sample);
    if(old>=0)runs.splice(old,1);
    runs.unshift(structuredClone(r));select(r.id,snapshot.focus);
    if(r.chat?.length)setMode('chat');
    toast('已恢复保存的证据。作品现场单独打开。');
  }
}
async function open(id){
  const intent=opening={generation};
  const m=await adapters[id]();
  if(id==='self'&&!project)$('name').textContent='打开 Glassbox 自身…';
  let p;
  try{p=await m.demo()}
  catch(e){
    if(intent!==opening||intent.generation!==generation)return;
    if(id!=='self')throw e;
    if(!project)$('name').textContent='选择作品';
    modal('未能打开 Glassbox 自身',`<p>${esc(e.message)}</p><button class="primary" data-project="self">重试</button>`);
    return;
  }
  if(intent===opening&&intent.generation===generation)await mount(p);
}
let expandedSteps=false;
function routePanel(){
  const visible=run?.steps.some(s=>s.kind==='request'&&s.place==='浏览器'&&s.values?.请求序号);
  $('switchChain').hidden=!visible;
  $('switchChain').textContent=expandedSteps?'请求链路':'全部步骤';
  $('path').hidden=!!visible&&!expandedSteps;
  $('liveRail').hidden=!$('path').hidden;
  if(!$('liveRail').hidden){
    rail($('liveRail'),run.steps,focus,false,project);
    if((project.live||project.offline)&&run.liveSource==='manual')showSharedRequests($('liveRail'),run.id,instance.manualActions(runs),(id,index)=>{
      if(!runs.some(r=>r.id===id))return toast('这条记录已不在当前现场。');
      if(question||trial)return toast('请先完成当前提问或实验。');
      close();page('live');select(id,index,false);
    });
    for(const b of $('liveRail').querySelectorAll('[data-step]'))b.setAttribute('aria-pressed',+b.dataset.step===focus);
  }
}
$('switchChain').onclick=()=>{expandedSteps=!expandedSteps;routePanel();flow(run,focus)};
$('liveRail').onchange=e=>{if(e.target.id==='routeSelect'){stop();step(+e.target.value);setMode('inspect')}};
function stageLabel(reviewing){
  const replay=reviewing||project.offline||run?.recorded;
  $('stageState').toggleAttribute('data-replay',!!replay);
  $('stageState').textContent=replay?'回放画面':'作品现场';
  $('liveName').textContent=reviewing?'点「回到现场」继续操作':replay?run?.title||project.name:
    project.id==='manyu'&&run?.sample?'点击「登录」试一次':'';
}
function update(){
  routePanel();
  const origin={manual:'手动 · ',agent:'Agent · ',page:'页面 · ',mixed:'请求重叠 · '};
  $('runs').replaceChildren(...runs.map(r=>new Option((r.sample?'示例 · ':r.recorded?'实录 · ':when(r.time)+' · ')+(origin[r.liveSource]||'')+r.title,r.id,false,r===run)));
  if(!run)$('runs').append(new Option('等待一次操作',''));
  stageLabel(instance?.reviewing?.());
  $('compare').disabled=runs.length<2;
  for(const id of ['runs','prev','next','play','question','save','source'])$(id).disabled=!run;
  $('ask').disabled=!run||!!question;
  const total=run?.steps.length||0;
  $('count').textContent=total+' 步'+(run?.total>total?' · 已折叠 '+(run.total-total):'');
  flow(run,focus);step(focus,false);renderChat(run,question);renderPage();
}
function select(id,i,seek=true){
  const selected=runs.find(r=>r.id===id);
  if(!selected)return;
  stop();cancel();chosenResult=null;proposal={};
  if(run!==selected){
    if(run)drafts.set(run,$('question').value);
    $('question').value=drafts.get(selected)||'';
  }
  selectedSite=null;run=selected;focus=i??run.focus??0;expandedSteps=false;
  picker.reset();
  if(!run.steps[focus])focus=0;
  setMode('inspect');update();
  if(packed(project)&&instance)instance.show(run);
  if(seek)instance?.seek?.(run,focus);
}
function setMode(m){
  mode=m;
  document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===mode));
  $('inspect').hidden=m!=='inspect';$('chat').hidden=m!=='chat';
  if(m==='chat')renderChat(run,question);
}
function step(i,seek=true){
  if(!run?.steps[i]){
    $('inspect').innerHTML=inspect(project,null,0);$('topic').textContent='';return;
  }
  focus=run.focus=i;
  routePanel();
  $('prev').disabled=i===0;$('next').disabled=i===run.steps.length-1;
  $('topic').textContent='第 '+(i+1)+' 步 · '+run.steps[i].title;
  $('inspect').innerHTML=inspect(project,run,i);$('inspect').scrollTop=0;
  picker.show(i);
  $('path').querySelectorAll('button').forEach((b,j)=>b.setAttribute('aria-pressed',i===j));
  center($('path'),$('path').querySelector('[aria-pressed=true]'));
  if(seek)instance?.seek?.(run,i);
  if(view==='trace')syncTrace(focus,!!playTimer);
}
function stop(){
  clearTimeout(playTimer);playTimer=null;$('play').innerHTML=icon('play');
  if(view==='trace')syncTrace(focus,false);
  $('play').setAttribute('aria-label','播放步骤');$('play').title='播放步骤';
}
function traceIndex(value){
  return +$('trace').querySelectorAll('.event')[value]?.dataset.inspect;
}
function advance(direction){
  const i=view==='trace'?traceIndex($('scrubTrace').valueAsNumber+direction):focus+direction;
  if(Number.isInteger(i)&&run.steps[i])step(i);
}
function tick(){
  playTimer=setTimeout(()=>{
    if(focus<run.steps.length-1)advance(1);
    if(focus===run.steps.length-1)stop();else tick();
  },Number($('speed').value));
}
$('play').onclick=()=>{
  if(playTimer)return stop();
  if(focus===run.steps.length-1)step(0);
  setMode('inspect');$('play').innerHTML=icon('pause');$('play').setAttribute('aria-label','暂停');$('play').title='暂停';tick();
};
$('prev').onclick=()=>{stop();advance(-1);setMode('inspect')};
$('next').onclick=()=>{stop();advance(1);setMode('inspect')};
$('runs').onchange=e=>select(e.target.value);
$('compare').onclick=()=>compare(runs,run,(id,i)=>{close();page('live');select(id,i)});
$('refresh').onclick=async()=>{
  picker.reset();
  try{await instance?.reload()}catch(e){warn(e)}
};
function zoom(expanded){
  $('stage').classList.toggle('expanded',expanded);
  $('expand').title=expanded?'还原作品':'放大作品';
  $('expand').setAttribute('aria-label',$('expand').title);
  $('expand').setAttribute('aria-pressed',String(expanded));
}
function details(open){
  const button=$('toggleDetails');
  button.setAttribute('aria-expanded',String(open));
  button.title=open?'收起详情':'展开详情和提问';
  button.setAttribute('aria-label',button.title);
}
$('toggleDetails').onclick=()=>details($('toggleDetails').getAttribute('aria-expanded')!=='true');
$('expand').onclick=()=>zoom(!$('stage').classList.contains('expanded'));
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('modal').open&&$('stage').classList.contains('expanded'))zoom(false);
});
new ResizeObserver(()=>center($('path'),$('path').querySelector('[aria-pressed=true]'))).observe($('path'));

function page(next){
  picker.cancel();stop();view=next;
  if($('toggleDetails').getAttribute('aria-expanded')==='false')details(true);
  if(exploration?.phase==='done')$('toggleExplore').textContent=next==='atlas'?'返回现场':'查看地图';
  if($('stage').classList.contains('expanded'))zoom(false);
  document.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-current',b.dataset.view===next?'page':'false'));
  document.querySelectorAll('.page').forEach(p=>p.hidden=p.id!==next);
  $(next).scrollTop=0;renderPage();
  if(next==='live')flow(run,focus);
  if(innerWidth<850)window.scrollTo(0,0);
}
function renderPage(){
  if(view==='atlas'&&instance?.manualActions)renderAtlas($('atlas'),{...exploration,phase:project.offline?'saved':exploration.phase,
    actions:[...instance.manualActions(runs)].reverse().concat(exploration.actions)},(id,i,site)=>{
    const origin=runs.find(r=>r.id===id)?.portal;
    if(project.live&&Number.isInteger(origin))instance.switchPortal(origin).catch(warn);
    instance?.agent?.pause();page('live');select(id,i);setMode('inspect');
    if(site&&project.sources[site.file]?.split('\n')[site.line-1])source(site.file,site.line);
  });
  if(view==='trace')drawTrace(run,focus,!!playTimer);
  if(view==='map'){
    import('./map.js').then(({renderMap})=>{
      if(view==='map')renderMap({project,runs,run,focus,...selectedSite,select,source});
    }).catch(warn);
  }
  if(view==='history')$('history').innerHTML=renderHistory(project,runs,saved);
  if(view==='lab')renderLab(run,proposal,trial,project,$('lab'),result=>relatedReads({run,runs,project},result),instance?.alternatives);
}
function source(file=run?.steps[focus]?.file,line=run?.steps[focus]?.line,anchor){
  if(!Object.hasOwn(project.sources,file))file=Object.keys(project.sources)[0];
  const row=indexRecords(project,runs).files.get(file)?.lines.get(line);
  const trials=Array.from(indexTrials(project,runs).get(file)?.get(line)?.values()||[]);
  const ticket=generation;
  const detail=anchor?.closest?.('#results .result');
  const origin=detail&&run.results[[...detail.parentElement.children].indexOf(detail)];
  const uses=row?[...row.ops].map(op=>{
    const buttons=op.files.get(file).filter(hit=>hit.line===line).map(({step,index,caller})=>{
      const role=caller?'由这里调用':op.run.action==='gesture'?'直接写入':'';
      return `<button data-use="${esc(op.run.id)}" data-position="${index}">${index+1} · ${esc(step.title)}${role?'（'+role+'）':''}</button>`;
    });
    return `<div><b>${esc(op.run.title)}</b> · ${op.run===run?'当前操作':op.run.time?when(op.run.time):'示例记录'}
      <div>${buttons.join(' ')}</div></div>`;
  }).join(''):'原操作的步骤里未记录到这一行。';
  modal('项目源码',`<div class="bar"><select id="files" aria-label="源文件">${Object.keys(project.sources).map(f=>`<option ${f===file?'selected':''}>${esc(f)}</option>`).join('')}</select>
    <button data-map="${esc(file)}" data-site="${esc(line)}">${icon('map')} 反查功能</button></div>
    <div class="code" id="editor">${snippet(project,file,line,true)}</div>
    <div class="uses"><h3>原操作 · ${row?.ops.size||0} 次</h3>${uses}</div>
    ${sourceTrials(trials)}`,'wide');
  for(const button of $('content').querySelectorAll('[data-open-trial],[data-reveal-trial]')){
    const {run:owner,result}=trials[Number(button.dataset.openTrial??button.dataset.revealTrial)];
    const proof=button.dataset.proof||(result===origin?anchor.dataset.proof:null);
    button.onclick=()=>{
      if(ticket!==generation||!runs.includes(owner)||!owner.results.includes(result)){
        close();return toast('这条实验记录已不在当前工作区。');
      }
      if(owner!==run&&question)return toast('请先完成当前追问。');
      close();
      if(owner!==run)select(owner.id,undefined,project.id==='self');
      openResult(owner.results.indexOf(result),{file,line,proof});
    };
  }
  $('files').onchange=e=>source(e.target.value,1);
  $('editor').onclick=e=>{
    const n=e.target.closest('[data-line]')?.dataset.line;
    if(n&&window.getSelection().isCollapsed)source(file,+n);
  };
  center($('editor'),$('editor').querySelector('.target'));
}
$('source').onclick=()=>source();
async function storeRun(){
  const {sample,...p}=project;
  const item=structuredClone({id:run.id,project:p.live?{...p,app:null}:p,run,focus,time:Date.now()});
  if(p.live||p.offline){
    item.project.offline=p.live||p.offline;
    delete item.project.live;
    item.view=view;item.mode=mode;
    if(view==='lab'){
      const index=[...$('results').children].findIndex(el=>el.open);
      item.resultTime=run.results[index]?.time;
    }
    item.run=archivedRun(item.run);
    if(run.liveSource==='manual'){
      item.id=archiveId;
      item.companions=runs.filter(r=>r!==run&&r.liveSource==='manual').map(archivedRun);
    }
  }
  await save(item);saved=await list();renderPage();toast('已保存在本机，可从「探索记录」继续。');
}
function confirmChoice(title,text,label,action){
  modal(title,`<p>${esc(text)}</p><button class="primary" id="confirm">${esc(label)}</button>`);
  $('confirm').onclick=async()=>{close();try{await action()}catch(e){warn(e)}};
}
$('save').onclick=()=>{
  if(project.live||project.offline){
    if(trial||question)return toast('请等本次实验或追问完成后再保存。');
    const owner=run;
    const group=run.liveSource==='manual'?runs.filter(r=>r.liveSource==='manual'):[run];
    const count=group.reduce((n,r)=>n+r.results.length,0);
    const scope=run.liveSource==='manual'?group.length+' 条手动操作':'当前操作';
    const updating=saved.some(s=>s.id===(run.liveSource==='manual'?archiveId:run.id));
    return confirmChoice(updating?'更新这次探索':'保存这次探索',
      '在本机浏览器保存'+scope+'、'+count+' 次实验、已完成的问答和当时的源码。'+
      '重开时回到「'+run.title+'」'+(view==='lab'&&run.results.length?'的实验结果':'第 '+(focus+1)+' 步')+'。不会保存运行中的服务和临时数据库。',updating?'更新保存':'保存这次探索',()=>{
        if(run!==owner)return toast('当前操作已变化，请重新选择后再保存。');
        return storeRun();
      });
  }
  if(local(project))confirmChoice('保存在本机浏览器','将保存这次操作、提问、实验、项目源码及副本中的存储记录。可以在探索记录中删除。','保存这次探索',storeRun);
  else storeRun().catch(warn);
};
async function restore(s){
  const p=s.project;
  if(packed(p))return mount(p,s);
  if(local(p))return mount(p,s);
  const m=await adapters[p.id]();
  const current=await m.demo();
  if(current.version!==p.version)return toast('内置样本已更新，请导出旧记录查阅。');
  await mount(current,s);
}
async function experiment(review=false){
  const candidate=run?.options?.find(o=>o.id===proposal.id)||run?.options?.[0];
  if(project.offline||trial||!candidate||!proposal.expected)return;
  const current=run,{expected,origin,readValue}=proposal,ticket=generation,started=Date.now();
  let measured;
  trial=true;renderPage();
  try{
    const result=await instance.experiment(current,candidate.id,expected,readValue);
    if(ticket!==generation)return;
    measured=measurement(candidate,{expected,origin},started,result);
    current.results.unshift(measured);
    if(current===run){chosenResult=null;proposal={id:candidate.id};renderChat(run,question)}
  }catch(e){if(ticket===generation)warn(e)}
  finally{
    if(ticket===generation){
      trial=false;renderPage();
      if(view==='lab'&&current===run&&current.results.length)$('results').scrollIntoView({block:'start'});
    }
  }
  if(!review||ticket!==generation||current!==run||view!=='lab'||!measured)return;
  if(measured.verdict==='证据不足')return toast('基准或指标无法复核，已停止自动分析。');
  if(question||$('question').value.trim())return toast('已保留当前提问。可稍后从实验结果追问。');
  chosenResult=measured;
  const original=run.chat[origin];
  $('question').value=`请复核${measured.recorded?'采集时已完成的':'刚运行的'}对照。你预测「${candidate.metric}」${expected==='change'?'会改变':'保持不变'}。请引用实验实测结果，说明原判断是否成立、哪些地方需要修正。原问题：${original.question}`.slice(0,500);
  await ask();
}
$('lab').onchange=e=>{
  if(!['option','change'].includes(e.target.id))return;
  const prev=run.options.find(o=>o.id===proposal.id);
  const change=run.options.find(o=>o.id===e.target.value);
  const sameTarget=e.target.id==='change'&&prev?.target!=null?
    run.options.filter(o=>o.condition===(change?.condition||e.target.value)&&o.target===prev.target):[];
  const keep=sameTarget.find(o=>o.metric===prev.metric)||
    sameTarget.find(o=>o.when===prev.when&&o.when!=='storage')||sameTarget[0];
  proposal={id:keep?.id||e.target.value};renderPage();
};
function cancel(abort=true){
  if(abort)question?.abort();
  question=null;$('ask').disabled=!run;$('cancel').hidden=true;
  $('question').readOnly=false;renderChat(run,false);
}
$('cancel').onclick=cancel;
async function ask(autoSeq=null){
  const text=$('question').value.trim();
  if(!run||!text||question)return;
  if(confirmAnalysis(project)&&!allowModel){
    return confirmChoice('允许本次项目使用 Codex 分析？','调查会在本机检索项目内的前后端源码，最多对比 8 条同版操作。问题、选取的源码、记录与近期问答可能发给模型服务。请勿包含私密信息。切换项目后重新确认。','允许并提问',()=>{allowModel=true;return ask(autoSeq)});
  }
  stop();
  const controller=question=Object.assign(new AbortController(),{question:text,investigation:[]}),item=run,at=focus;
  const result=autoSeq?null:chosenResult||run.results[0];
  setMode('chat');$('question').readOnly=true;$('ask').disabled=true;$('cancel').hidden=false;
  try{
    const context=requestContext(project,run,at,text,result,runs);
    if(autoSeq)context.run.options=context.run.options.filter(o=>o.id.startsWith('request-'+autoSeq+'-'));
    const response=await investigate(context,controller.signal,entry=>{
      if(question===controller){controller.investigation.push(entry);renderChat(run,controller)}
    },waiting=>{
      if(question===controller&&controller.waiting!==waiting){controller.waiting=waiting;renderChat(run,controller)}
    });
    if(question!==controller||item!==run)return;
    const refs=[...(response.refs||[]),...(response.investigation||[]).flatMap(t=>t.refs||[])];
    const linked=context.related.filter(other=>refs.some(r=>r.runId===other.id));
    run.chat.push({...response,linked,question:text,focus:at,time:Date.now(),resultTime:result?.time});
    chosenResult=null;$('question').value='';
  }catch(e){if(!controller.signal.aborted)warn(e)}
  finally{if(question===controller)cancel(false)}
  if(autoSeq&&item===run&&!controller.signal.aborted&&project.live){
    const origin=run.chat.length-1,entry=run.chat[origin];
    if(entry?.question===text&&entry.optionId?.startsWith('request-'+autoSeq+'-')&&entry.expected){
      proposal={id:entry.optionId,expected:entry.expected,origin,agent:true};
      page('lab');await experiment(true);
    }
  }
}
$('form').onsubmit=e=>{e.preventDefault();ask()};
$('question').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();ask()}};
function revealStep(){
  setMode('inspect');
  if(innerWidth<=850)document.querySelector(view==='live'?'.flow':'aside').scrollIntoView({block:'start'});
}

async function dispatch(b){
  const d=b.dataset;
  if(d.checkDecision!=null&&view==='lab')return checkDecision(run,+d.checkDecision,(owner,result)=>{
    close();
    if(owner!==run)return toast('操作已切换，请回到原记录查看。');
    openResult(owner.results.indexOf(result));
  });
  if(d.explainVerdict!==undefined&&project.id==='manyu'){
    const current=run,result=current.results[+d.explainVerdict];
    if(!result||b.disabled||trial||question)return;
    b.disabled=true;b.textContent='正在副本中复核…';
    try{
      const p=await api('/api/studio/self');
      const from={id:current.id,optionId:result.optionId,expected:result.expected};
      const trace=await api('/api/studio/self/run',{action:'prediction',version:p.version,from});
      if(current!==run||view!=='lab')return;
      if(!trace.replay||['before','after','verdict','faithful'].some(k=>trace.replay[k]!==result[k]))
        throw Error('本次复核与原实验不一致，已保留原结果。');
      await mount(p,null,false,trace);
      if(project!==p)return;
      history.replaceState(null,'','#self');
    }finally{
      if(b.isConnected){b.disabled=false;b.textContent='Glassbox 怎样得出这个判定？'}
    }
    return;
  }
  if(b.id==='autoReview'){
    if(question||trial||$('question').value.trim())return toast('请先完成当前的提问或对照。');
    const n=Number($('liveRail').dataset.seq);
    const start=run.steps.findIndex(s=>s.kind==='request'&&s.place&&s.values.请求序号===n);
    if(start<0)return;
    stop();step(start);
    const backend=project.services?'网关和各服务的父子调用、逐跳返回状态、数据库操作':'后端处理、SQL';
    $('question').value='追踪第 '+n+' 号请求 '+run.steps[start].title+'。沿请求序号核对前端调用、'+backend+'、独立回读、响应与页面实测，区分同次操作中的其他请求。若能隔离验证，选择一项关联指标并预测省略请求后的变化。';
    return ask(n);
  }
  if(d.inspect){stop();step(+d.inspect);setMode('inspect')}
  if(b.id==='filterTrace'){stop();toggleTrace(run);renderPage()}
  if(b.id==='runTrace'){$('play').click();syncTrace(focus,!!playTimer)}
  if(b.id==='tracePrev')$('prev').click();
  if(b.id==='traceNext')$('next').click();
  if(b.id==='traceAsk'){setMode('chat');$('question').focus()}
  if(d.view){selectedSite=null;page(d.view)}
  if(d.hint){
    const input=$('question'),suggestion=b.textContent.trim();
    if(!input.value.trim())input.value=suggestion;
    else if(!input.value.includes(suggestion)&&input.value.length+suggestion.length+1<=input.maxLength)
      input.value+='\n'+suggestion;
    input.focus();
  }
  if(d.testText!=null){
    proposal={id:instance.aim(run,+d.testText)};
    page('lab');$('change').focus();
  }
  if(d.tryAlone!=null&&view==='lab'&&!trial){
    proposal={id:d.tryAlone};
    renderPage();$('change').focus();
  }
  if((d.restoreCalc!=null||d.withCondition!=null)&&view==='lab'&&!trial){
    const [index,n]=(d.restoreCalc??d.withCondition).split(':').map(Number);
    const result=run.results[index];
    proposal={id:d.withCondition!=null?instance.hold(run,result,run.results[n]):
      instance.restoreCalculation(run,result,result?.rows?.[n])};
    renderPage();
    $('change').focus();
    $('lab').querySelector('.trial').scrollIntoView({block:'nearest'});
  }
  if(d.tryOther!=null&&view==='lab'&&!trial){
    const result=run.results.find(r=>r.time===Number(d.fromResult));
    const link=result&&relatedReads({run,runs,project},result).find(row=>row.item.id===d.tryOther);
    if(!link)return toast('这条记录已不在当前工作区。');
    if(question)return toast('请先完成当前追问。');
    const {item,at,reading}=link;
    instance.aim(item,at);
    const next=item.options.find(o=>o.target===at&&o.condition==='read-'+reading.id);
    if(!next)return toast('无法核对另一条记录的读取位置。');
    const previous=run.title;
    select(item.id,at,false);
    proposal={id:next.id,readValue:result.readValue,previous};
    page('lab');$('readValue').focus();
  }
  if(d.mode){
    setMode(d.mode);
    if(d.mode==='chat'&&innerWidth>850)$('question').focus();
  }
  if(d.go)page(d.go);
  if(d.archiveRun!=null&&project.offline)select(runs[+d.archiveRun].id,undefined,false);
  if(d.archiveResults!=null&&project.offline){
    select(runs[+d.archiveResults].id,undefined,false);
    openResult(0);
  }
  if(d.live)return connect(d.live);
  if(d.project){
    close();await open(d.project);
    if(project?.id===d.project)history.replaceState(null,'',d.project==='self'?'#self':location.pathname);
  }
  if(d.sample){
    const module=await import('./pack/index.js');
    await openPack(await module.example(d.sample));
    history.replaceState(null,'','#example='+d.sample);
  }
  if('import' in d)browse();
  if(d.step){stop();step(+d.step);revealStep()}
  if(d.file)source(d.file,+d.at,b);
  if(d.map){close();selectedSite={file:d.map,line:+d.site};page('map')}
  if(d.use){
    const owner=runs.find(r=>r.id===d.use),index=Number(d.position);
    close();
    if(!owner?.steps[index])return toast('这条操作记录已不在当前工作区。');
    page('live');select(owner.id,index);
  }
  if(d.predict){proposal={id:$('option').value,expected:d.predict,origin:proposal.origin,readValue:proposal.readValue,previous:proposal.previous};renderPage()}
  if(b.id==='test'||b.id==='testReview')await experiment(b.id==='testReview');
  if(d.replay){page('live');await instance.compare(run,run.results[+d.replay].optionId)}
  if(d.askresult){
    chosenResult=run.results[+d.askresult];setMode('chat');
    $('question').value='怎样解释这次对照中“'+chosenResult.metric+'”的结果？';
    $('question').focus();
  }
  if(d.proposal){
    const q=run.chat[+d.proposal];
    proposal={id:q.optionId,expected:q.expected,origin:+d.proposal,agent:true};page('lab');
  }
  if(d.resultindex)openResult(+d.resultindex);
  if(d.ref){
    const [i,k,j]=d.ref.split(':').map(Number),entry=run.chat[i],r=j==null?entry.refs[k]:entry.investigation[j].refs[k];
    if(r.version&&r.version!==project.version)return toast('该引用来自其他版本。');
    if(r.type==='源码分析')return source(r.file,r.line);
    if(r.runId&&r.runId!==run.id){
      const other=runs.find(x=>x.id===r.runId)||entry.linked?.find(x=>x.id===r.runId);
      if(!other?.steps[r.index]||other.projectId!==project.id||other.version!==project.version)return toast('这条关联记录已失效。');
      return modal('关联操作 · '+other.title,inspect(project,other,r.index,false)+
        (runs.includes(other)?`<button data-use="${esc(other.id)}" data-position="${r.index}">转到这次操作</button>`:''));
    }
    if(r.type==='实验验证'){
      openResult(run.results.findIndex(v=>v.time===entry.resultTime));
    }else{
      step(r.index);
      page('live');revealStep();
    }
  }
  if(d.recent){select(runs[+d.recent].id);page('live')}
  if(d.load){
    const s=saved[+d.load];
    if(s.project.offline)await restore(s);
    else if(local(s.project))confirmChoice('打开保存的副本',versionInfo(project,s)+'。将运行保存时的网页源码并恢复当时的证据，当前目录文件不会被改写。','打开保存版本',()=>restore(s));
    else await restore(s);
  }
  if(d.export)download(saved[+d.export]);
  if(d.remove){
    const s=saved[+d.remove];
    const deletingArchive=project.offline&&archiveId===s.id;
    const scope=s.project.offline?'这组 '+snapshotRuns(s).length+' 条操作及其问答和实验':'保存副本';
    confirmChoice('删除本机保存','删除「'+s.run.title+'」的'+scope+'？'+(deletingArchive?'将关闭这组记录。':'当前工作区不受影响。'),'删除保存',async()=>{
      await remove(s.id);saved=await list();
      if(project.offline&&archiveId===s.id){
        await open('manyu');page('history');
      }else{instance?.refreshUpdates?.();renderPage()}
    });
  }
}
function revealTrialSite(target,{file,line,proof}){
  const matches=[...target.querySelectorAll('[data-file]')].filter(b=>b.dataset.file===file&&+b.dataset.at===line);
  const exact=proof&&[...target.querySelectorAll('[data-proof]')].find(b=>b.dataset.proof===proof);
  const node=exact||matches[0]||target.querySelector('summary');
  for(const hit of exact||!matches.length?[node]:matches)hit.classList.add('trial-origin');
  for(let el=node.parentElement;el&&el!==target;el=el.parentElement){
    if(el.tagName==='DETAILS')el.open=true;
    if(el.classList.contains('alignment')&&node.closest('.same')){
      const filter=el.querySelector('input[type=checkbox]');
      if(filter)filter.checked=false;
    }
  }
  node.focus({preventScroll:true});
  node.scrollIntoView({block:'nearest'});
}
function openResult(index,site){
  if(!run.results[index])return toast('这项实验已不可用。');
  page('lab');
  const target=$('results').children[index];
  for(const result of $('results').children)result.open=result===target;
  target.scrollIntoView({block:'start'});
  if(site)revealTrialSite(target,site);
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(b&&!b.disabled)dispatch(b).catch(warn);
});
const loadedSaves=list().then(r=>{saved=r;renderPage()}).catch(()=>toast('本机存储暂不可用，仍可在当前页面探索。'));
$('trace').oninput=e=>{
  if(e.target.id!=='scrubTrace')return;
  const next=traceIndex(e.target.valueAsNumber);
  stop();step(next);setMode('inspect');
};
async function launch(){
  const hash=location.hash,params=new URLSearchParams(hash.slice(1));
  if(params.has('features')){
    const slug=params.get('features')||'reading';
    if(!project)await open(Object.hasOwn(adapters,slug)?slug:'reading');
    if(location.hash===hash)await openFeatures(slug);
    return;
  }
  if(params.has('saved')){
    await loadedSaves;
    if(location.hash!==hash)return;
    const snapshot=saved.find(s=>s.id===params.get('saved')&&s.project.offline);
    if(snapshot)return restore(snapshot);
    await open('manyu');page('history');toast('本机没有这条保存记录。');return;
  }
  if(params.has('self'))return open('self');
  if(params.get('live'))return connect(params.get('live'),params.get('explore')==='1'&&!params.has('manual'));
  const slug=params.get('example');
  if(['react','vue','flask'].includes(slug)){
    try{
      const module=await import('./pack/index.js');
      await openPack(await module.example(slug));
      const next=params.get('view');
      if(['trace','lab','map'].includes(next))page(next);
      return;
    }catch(e){warn(e)}
  }
  await open('manyu');
}
async function openFeatures(slug){
  if(!project)return;
  stop();picker.cancel();instance?.agent?.pause();
  const {showFeatures}=await import('./features/explorer.js');
  await showFeatures({
    project,slug,
    records:p=>p===project?runs:workspace.get(key(p))||[],
    async load(id){return id===project.id?project:(await adapters[id]()).demo()},
    async workbench(p,record,index){
      if(p!==project)await mount(p);
      if(record&&runs.includes(record)){page('live');select(record.id,index,false);setMode('inspect')}
      if(location.hash.startsWith('#features='))history.replaceState(null,'',location.pathname);
    }
  });
}
$('features').onclick=()=>openFeatures().catch(warn);
window.addEventListener('hashchange',()=>launch().catch(warn));
launch().catch(warn);
