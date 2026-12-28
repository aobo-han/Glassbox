import {api} from '../shared.js';
import {createShell,make,btn} from './shell.js';
import {choices,loadExample,readDirectory,readSelection,session,flatten,locate,observed,rowsOf} from './projects.js';
import {tree,breadcrumb,scope,label} from './directory.js';
import {reader,blocks} from './reader.js';
import {architecture,threads} from './diagrams.js';
import {renderArchitecture} from './architecture.js';
import {askScope,scopePayload} from './chat.js';
import {defensePrompt} from './defense.js';
import {workspacePanel,workspaceBar,workspaceEvidence} from './workspace-ui.js';

let active=false;
const cache=new Map();
const key=p=>p.id+':'+p.version;
const known=p=>Object.hasOwn(choices,p.id);
const canTest=s=>s.workspace?.matched&&!s.workspace.reason&&s.workspace.files.length>0;
const canRun=p=>!p.sourceOnly&&p.id!=='pool';
const ownerTitle=(record)=>record.sample?'样本':record.recorded?'录制':record.liveSource==='agent'?'委托':'操作';

export async function showFeatures(host){
 if(active)return;
 active=true;
 const ui=createShell(),{$,reset,dialog}=ui;
 const input=$('question'),practice=$('practice'),preview=$('prompt'),copyState=$('copy-state');
 let s,alive=true,unwatch,busy,serial=0;
 const loaded=new Map([[host.project.id,host.project]]);
 const endpoint='/api/studio/features/workspace';
 const status=api('/api/status').catch(()=>({}));
 status.then(info=>{
   if(info.workspace){
     $('workspace').hidden=false;
     $('workspace').textContent='导入本机工程 · '+info.workspace;
   }
 });
 async function openWorkspace(){
   message('正在读取本机工程…');
   const project=await api(endpoint+'/source',{});
   await activate(project);
 }
 $('workspace').onclick=()=>openWorkspace().catch(warn);
 const actions={directory,edit,inspect,go,source,update};
 function close(){
   if(!alive)return;
   alive=false;active=false;unwatch?.();busy?.abort();
   if(s){s.draft=input.value;s.controller?.abort()}
   practice.close();dialog.close();dialog.remove();
 }


 function showReply(){
   const panel=reset('reply');panel.hidden=!s.history.length&&!busy;
   if(panel.hidden)return;
   if(busy)panel.append(make('div','status','Codex 正在核对所选源码…'));
   for(const entry of [...s.history].reverse()){
     const details=make('details');
     details.open=s.reply===entry;
     details.ontoggle=()=>{if(details.isConnected&&entry===s.history.at(-1))s.reply=details.open?entry:null};
     details.append(make('summary','',entry.scope+' · '+entry.question),make('p','',entry.answer));
     for(const ref of entry.refs){
       btn(details,'link',ref.file+':'+ref.line,()=>{s.reply=null;source(ref.file,ref.line)});
     }
     panel.append(details);
   }
   if(!busy)btn(panel,'link','清空对话',()=>{s.reply=null;s.history=[];showReply()});
 }
 dialog.oncancel=e=>{e.preventDefault();close()};
 dialog.onkeydown=e=>{
   if(e.key!=='Escape'||e.isComposing||practice.open||e.defaultPrevented)return;
   if(!$('rename').hidden){e.preventDefault();cancelRename()}
   else if(!$('actions').hidden){e.preventDefault();toggleAdd(false);$('add').focus()}
 };
 async function live(record,index){
   const p=s.project;
   if(!canRun(p))return close();
   if(!known(p)&&p!==host.project&&!confirm('将在工作台打开「'+p.name+'」并运行其中的本地脚本。只运行你信任的作品。'))return;
   close();await host.workbench(p,record,index);
 }
 function message(text,error=false){
   const el=$('note');el.hidden=!text;el.textContent=text;el.className=error?'warn':'';
 }
 function warn(e){message(e.message||String(e),true)}
 function projectOptions(){
   const entries=new Map(Object.entries(choices));
   for(const [id,p] of loaded)entries.set(id,p.name);
   const select=reset('project');
   for(const [id,name] of entries)select.add(new Option(name,id,false,id===s.project.id));
 }
 async function activate(target,captured=[]){
   const ticket=++serial;
   message('正在读取项目…');
   const p=typeof target==='string'?(loaded.get(target)||await loadExample(host,target)):target;
   if(!alive||ticket!==serial)return;
   const records=[...host.records(p)];
   for(const r of captured)if(!records.some(run=>run.id===r.id))records.push(r);
   const next=session(p,records),prev=cache.get(key(p));
   if(prev){
     Object.assign(next,{draft:prev.draft,history:prev.history,reply:prev.reply,tests:prev.tests,t:prev.t,consent:prev.consent});
     const i=next.features.findIndex(it=>it.id===prev.features[prev.f].id);
     if(i>=0&&next.features.map(it=>it.id).join('|')===prev.features.map(it=>it.id).join('|')){
       next.open=prev.open;next.f=i;next.category=prev.category;
       const [,j,k]=prev.path;
       if(prev.path.length<3||next.features[i].groups[j]?.items[k]){
         next.path=prev.path;
         next.item=next.features[i].groups[j]?.items[k];
       }
     }
   }
   practice.close();
   if(s){s.draft=input.value;s.controller?.abort()}
   busy?.abort();busy=null;
   loaded.set(p.id,p);s=next;cache.delete(key(p));cache.set(key(p),s);
   if(cache.size>8)cache.delete(cache.keys().next().value);
   projectOptions();toggleAdd(false);dialog.scrollTop=0;
   $('filter').value='';
   input.readOnly=false;input.value=s.draft;input.oninput();commit();
   if(s.special&&!s.tests.length)runTests();
   if(p.sourceOnly&&(await status).workspace&&alive&&s===next){
     try{
       const {latest,...meta}=await api(endpoint,{action:'inspect',version:p.version});
       next.workspace=meta;
       if(meta.matched)next.execution=latest;
     }catch(e){next.workspace={reason:e.message}}
     if(alive&&s===next)update();
   }
 }
 async function runWorkspace(){
   const owner=s;
   if(owner.pending||!canTest(owner))return;
   owner.pending=true;owner.testError='';owner.view='tests';
   owner.controller=new AbortController();
   owner.execution=null;commit();dialog.scrollTop=0;
   try{
     const data=await api(endpoint,{action:'run',version:owner.project.version},owner.controller.signal);
     if(data.version!==owner.project.version||!data.cases)throw Error(data.reason||'工程已变化，请重新导入。');
     owner.execution=data;
   }catch(e){owner.testError=e.message}
   finally{
     owner.pending=false;owner.controller=null;
     if(alive&&owner===s)update();
   }
 }
 function selectFeature(f){
   if(s.f===f)return;
   // 导出不含单独搜索的对照组，切换功能时按同一条实测定位。
   if(s.project.id==='pool'){
     const sample=rowsOf(s)[s.t];
     if(sample)s.t=Math.max(0,rowsOf(s,f).indexOf(sample));
   }
   s.f=f;s.traceId=null;
 }
 function directory(path,toggle=false){
   s.view='tree';s.path=path;s.ref=null;s.full=null;
   if(path.length){
     selectFeature(path[0]);const id=path.join('.');
     if(toggle&&s.open.has(id))s.open.delete(id);else s.open.add(id);
   }
   s.item=null;commit();
   if(path.length)$('tree').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
 }
 function edit(i){
   directory([i]);$('rename').hidden=false;
   $('name').value=label(s);$('name').focus();$('name').select();
 }
 function inspect(item,f=s.f,ref=null){
   $('filter').value='';
   const feature=s.features[f];
   const j=feature.groups.findIndex(group=>group.items.includes(item));
   if(j===-1)return message('这个位置已不在当前目录中。',true);
   const k=feature.groups[j].items.indexOf(item);
   selectFeature(f);s.category=feature.category;
   s.path=[f,j,k];s.item=item;s.full=null;s.ref=ref;
   s.open.add(String(f));s.open.add(f+'.'+j);
   s.view='code';commit();dialog.scrollTop=0;
 }
 function source(file,line,exact=false){
   const match=!exact&&locate(s,file,line);
   if(match)return inspect(match.item,match.f,{file,line});
   const code=s.project.sources[file];
   if(typeof code!=='string'||!code.split('\n')[line-1])return message('没有对应的项目源码。',true);
   const item={file,start:Math.max(1,line-8),end:Math.min(code.split('\n').length,line+8),focus:line,label:file+':'+line};
   s.path=[];s.item={...item,detached:true};s.ref={file,line};s.traceId=null;
   s.full=null;s.view='code';commit();dialog.scrollTop=0;
 }
 function go(id,f=s.f){
   if(s.project.id==='pool'){
     if(['search','access'].includes(id))f=0;
     if(['export','work'].includes(id))f=1;
   }
   if(id==='save'&&f!==0)id='gate';
   const item=flatten(s.features[f]).find(it=>it.key===id);
   if(item)inspect(item,f);
 }
 function commit(){
   $('rename').hidden=true;message('');update();
 }
 function rename(e){
   e.preventDefault();const value=$('name').value.trim();if(!value)return;
   if(s.features.some((_,i)=>i!==s.f&&label(s,i)===value))return message('这个功能名已在使用。',true);
   const {id,name}=s.features[s.f];
   if(value===name)s.labels.delete(id);else s.labels.set(id,value);
   commit();
   try{localStorage.setItem(s.storageKey,JSON.stringify([...s.labels]))}catch{message('名称已修改，本机暂时不能保存。')}
 }
 function cancelRename(){
   $('rename').hidden=true;message('');
   $('tree').querySelector('[aria-pressed=true]')?.focus();
 }
 $('rename').onsubmit=rename;$('abort').onclick=cancelRename;
 $('project').onchange=()=>activate($('project').value).catch(e=>{projectOptions();warn(e)});
 function toggleAdd(open){
   $('actions').hidden=!open;$('add').setAttribute('aria-expanded',String(open));
 }
 $('add').onclick=()=>toggleAdd($('actions').hidden);
 for(const which of ['Files','Folder','Pack']){
   const field=$(which.toLowerCase());
   $('choose'+which).onclick=async()=>{
     if(which!=='Folder'||!window.showDirectoryPicker)return field.click();
     try{
       const dir=await window.showDirectoryPicker({mode:'read'});
       message('正在读取 '+dir.name+' 的源码…');
       const {project,runs}=await readDirectory(dir);
       await activate(project,runs);
     }catch(e){if(e.name!=='AbortError')warn(e)}
   };
   field.onchange=async()=>{
     const selected=Array.from(field.files);field.value='';
     if(!selected.length)return;
     try{
       const {project,runs}=await readSelection(selected,which==='Pack');
       await activate(project,runs);
     }catch(e){warn(e)}
   };
 }
 $('back').onclick=close;
 function switchView(view){
   if(view!=='code'&&s.item?.detached){s.item=null;s.ref=null;s.full=null}
   s.view=view;commit();dialog.scrollTop=0;
 }
 $('nav').querySelectorAll('button').forEach(b=>b.onclick=()=>switchView(b.dataset.view));

 async function runTests(){
   const owner=s;
   if(!owner.special||owner.pending)return;
   owner.pending=true;owner.testError='';update();
   try{
     const data=await api('/api/studio/features/test',{project:owner.project.id});
     if(data.version!==owner.project.version)throw Error('源码已变化，请刷新页面再测。');
     owner.tests=data.cases;
     owner.tested=new Date().toLocaleTimeString('zh-CN',{hour12:false});
   }catch(e){owner.tests=[];owner.testError=e.message}
   finally{owner.pending=false;if(alive&&owner===s)update()}
 }
 $('run').onclick=runTests;

 function tests(){
   const rows=rowsOf(s),pool=s.project.id==='pool',cases=reset('cases');
   const level=reset('level');
   level.hidden=!s.special;
   $('results').hidden=!s.special||!['threads','code'].includes(s.view)||(!rows.length&&!s.pending);
   if(canTest(s)){
     level.hidden=false;
     workspaceBar(level,s,runWorkspace,()=>{s.view='tests';commit();dialog.scrollTop=0});
   }
   if(!s.special)return;
   const status=s.pending?(pool?'正在测量线程池等待…':'正在浏览器副本中测试拾页…'):
    s.testError||('本机实测 '+s.tests.filter(x=>x.ok).length+'/'+s.tests.length+' 通过'+(s.tested?' · '+s.tested:''));
   if($('results').hidden){
     level.append(make('span',s.testError?'warn':'status',status));
     if(!s.pending)btn(level,'link','重新运行测试',runTests);
   }else level.hidden=true;
   $('run').disabled=s.pending;
   $('test-title').textContent=pool?'并发实测':'浏览器测试';
   $('summary').textContent=status;
   cases.classList.toggle('pool',pool);
   rows.forEach((r,i)=>{
     const b=btn(cases,r.ok?'':'fail','',()=>{
       s.t=i;s.traceId=null;update();$('cases').children[i]?.focus({preventScroll:true});
     },i===s.t&&!s.traceId);
     b.append(make('span','case-name',r.label));
     b.append(make('span','values',pool?'排队 '+r.queue+' ms\n开始后等待 '+r.inside+' ms':
       (r.before??0)+(r.increment?' + '+r.increment:'')+' → '+r.total+' · 写入 '+r.writes+' 次'));
     b.title=pool?r.order.join(' → '):r.text+' · 读取 '+r.reads+' 次';
   });
 }
 function linkBar(){
   const links=reset('links');
   if(s.path.length){
     const events=observed(s);
     for(const r of events.slice(0,8)){
       const b=btn(links,'link',ownerTitle(r)+' · '+r.title,()=>{
         const site=r.steps.find(st=>st.file===s.item?.file&&st.line===s.item.focus)
           ||r.steps.find(st=>locate(s,st.file,st.line)?.f===s.f);
         if(!s.item)inspect(flatten(s.features[s.f])[0],s.f);
         s.traceId=r.id;
         if(site)source(site.file,site.line);
         s.view='code';update();
       },s.traceId===r.id);
       b.title='回看这次操作，不会重复提交。';
     }
     const active=events.find(r=>r.id===s.traceId);
     if(active&&canRun(s.project))btn(links,'runButton','回到原操作',()=>live(active,Math.max(0,active.steps.findIndex(st=>st.file===s.item?.file&&st.line===(s.ref?.line||s.item?.focus)))));
   }
   if(canRun(s.project)){
     const b=btn(links,'action on','在工作台运行',()=>live());b.id='gr-previous';
   }else if(s.project.sourceOnly&&(!s.workspace?.matched||s.workspace.reason))links.append(make('span','status',s.workspace?.reason||'仅分析源码。启动时绑定本机工程目录，可在这里运行 Node.js 测试。'));
   links.hidden=!links.childElementCount;
 }
 function diagram(){
   const p=s.project.id==='pool',arch=s.view==='arch',panel=reset('diagram');
   if(s.view==='tests'||(s.view==='threads'&&canTest(s))){
     workspacePanel(panel,s,source,runWorkspace);return;
   }
   const head=make('div','strip');
   panel.append(head);
   const annotated=s.special&&(p||s.f<3);
   const title=arch?'架构图':p?'工作线程 · 并发实测':annotated?'异步调用时序':'运行时序';
   head.append(make('strong','',title),make('span','',arch?'源码关联 · 选择节点查看实现':p?'阶段示意，时长取自本次实验':annotated?'依据源码，未采集线程调度':'仅显示已记录的步骤顺序'));
   if(arch){
     if(annotated)unwatch=architecture(panel,s,go);
     else renderArchitecture(panel,s,inspect,source);
   }else if(annotated){
     const sample=rowsOf(s)[s.t];
     if(!p||sample)threads(panel,s,sample,go);
     else panel.append(make('div','padded',s.pending?'等待线程池实测结果…':'未取得线程运行数据。'));
   }else{
     const events=s.path.length?observed(s):s.runs;
     const r=events.find(r=>r.id===s.traceId)||events[0];
     const body=make('div','flow');
     if(!r){
       body.append(make('div','status','没有采集到线程调度。可查看架构图，或在支持的作品里操作后回看执行顺序。'));
       btn(body,'action','查看架构图',()=>{s.view='arch';commit()});
     }else{
       const select=make('select');
       select.setAttribute('aria-label','选择运行记录');
       events.forEach(e=>select.add(new Option(ownerTitle(e)+' · '+e.title,e.id,false,e===r)));
       select.onchange=()=>{s.traceId=select.value;update()};
       body.append(select);
       r.steps.forEach((step,i)=>{
          const cell=make('div','bar');body.append(cell);
          const b=btn(cell,'', (i+1)+' · '+step.title,()=>source(step.file,step.line));
          b.disabled=!Object.hasOwn(s.project.sources,step.file);
          cell.append(make('span','status',step.file+':'+step.line));
       });
     }
     panel.append(body);
   }
 }
 function update(){
   unwatch?.();unwatch=null;
   const code=s.view==='code';
   if(s.t>=rowsOf(s).length&&rowsOf(s).length)s.t=0;
   $('context').textContent='提问范围：'+scope(s);
   input.placeholder=s.item?'这段代码做了什么？':s.path.length?'这一步是怎么做的？':
     s.project.id==='reading'?'例如：进度存在哪？':'问问这个项目…';
   $('nav').querySelectorAll('button').forEach(b=>{
     b.hidden=b.dataset.view==='code'&&!s.item||b.dataset.view==='tests'&&!canTest(s);
     b.setAttribute('aria-pressed',b.dataset.view===s.view);
   });
   $('main').hidden=!code;
   $('tree').hidden=s.view!=='tree';
   $('filterbar').hidden=s.view!=='tree'||s.features.length<=8;
   $('diagram').hidden=code||s.view==='tree';
   breadcrumb(ui,s,actions);tests();linkBar();showReply();
   if(code)unwatch=reader(ui,s,actions);
   else if(s.view==='tree')tree(ui,s,actions);
   else diagram();
 }
 $('filter').oninput=()=>{tree(ui,s,actions);dialog.scrollTop=0};
 function intent(){
   const q=input.value.trim();
   if(!q)return '';
   if(/^(?:请|帮我|把.{0,30}|给我|帮忙|显示|看|绘制|生成|切换|换|转|画|用|查看|改|打开|做|展示|来|切到|\/|将|转换|可以|能否|能不能|能|我想|想|把|做成|转换成|直接|先|麻烦|再|根据).*?(?:线程图|并发图|时序图|架构图|结构图|依赖图|模块图)[吧吗呢？！。！!?]*$/.test(q)||/^(?:线程图|并发图|时序图|架构图|结构图|依赖图|模块图|\/threads?|\/arch)$/.test(q))
     return /线程图|时序图|并发图|\/threads?/.test(q)?'threads':'arch';
   if(/^(?:回到|返回|打开)?(?:功能)?目录$|^\/tree$/.test(q))return 'tree';
   if(/^(?:请|帮我|请帮我)?(?:跑|运行|执行|重跑)(?:一次|一下|全部|所有|项目)?测试[吧。！!]*$|^\/test$/.test(q))return 'test';
   return 'ask';
 }
 input.oninput=()=>{
   const act=intent();$('send').disabled=!busy&&!act;
   $('send').querySelector('span').textContent=busy?'停止':act==='ask'?'问 Codex':act==='test'?'运行':act?'切换':'发送';
   if(s)s.draft=input.value;
 };
 function queryScope({practiceOnly=false}={}){
   const [f,j,k]=s.path;
   const items=s.item?.detached?[s.item]:f===undefined?s.features.flatMap(flatten):j===undefined?flatten(s.features[f]):
     k===undefined?s.features[f].groups[j].items:[s.item,...blocks(s)];
   const request={project:s.project,scope:scope(s),items,question:input.value.trim()};
   // A shared rehearsal contains only the selected blocks. In-app follow-ups
   // can also use the enclosing feature, recent turns and local observations.
   if(practiceOnly){
     if(s.ref&&s.item?.file===s.ref.file&&s.item.start<=s.ref.line&&s.ref.line<=s.item.end){
       request.items=[{...s.item,focus:s.ref.line},...items];
     }
     return request;
   }
   if(k!==undefined)items.push(...flatten(s.features[f]));
   let rows=f===undefined?s.tests:rowsOf(s);
   if(s.view==='code'||s.view==='threads')rows=rows[s.t]?[rows[s.t]]:[];
   const records=f===undefined?s.runs:observed(s);
   const record=records.find(r=>r.id===s.traceId);
   const evidence=JSON.stringify({
     目录:(f===undefined?s.features:[s.features[f]]).slice(0,14).map(feature=>[s.labels.get(feature.id)||feature.name,feature.entry]),
     当前操作:record?{标题:record.title,步骤:record.steps.slice(0,14).map(st=>[st.title,st.file,st.line])}:null,
     测试:s.execution?workspaceEvidence(s):rows
   });
   return {...request,history:s.history,evidence};
 }
 $('defense').onclick=()=>{
   try{
     preview.value=defensePrompt(queryScope({practiceOnly:true}));
     message('');copyState.textContent='';
     practice.showModal();
     preview.scrollTop=0;
   }catch(e){warn(e)}
 };
 $('practice-close').onclick=()=>practice.close();
 practice.onclose=()=>{if(!practice.open)preview.value=''};
 preview.oninput=()=>{copyState.textContent=''};
 $('copy').onclick=async()=>{
   const text=preview.value;
   if(!text.trim()){copyState.textContent='请先填写练习内容。';return}
   try{
     await navigator.clipboard.writeText(text);
     if(practice.open&&preview.value===text)copyState.textContent='已复制，粘贴到助手里开始练习。';
   }catch{
     if(!practice.open||preview.value!==text)return;
     preview.focus();preview.select();
     copyState.textContent='已选中全文，请手动复制。';
   }
 };
 $('chat').onsubmit=async e=>{
   e.preventDefault();if(!s)return;
   if(busy){busy.abort();return}
   const act=intent();if(!act)return;
   if(act==='test'){
     input.value='';input.oninput();
     if(s.special)return runTests();
     if(canTest(s))return runWorkspace();
     return message(s.workspace?.reason||'没有可执行的本机测试，请先绑定带 Node.js 测试的工程目录。',true);
   }
   if(act!=='ask'){
     input.value='';input.oninput();switchView(act);return;
   }
   const owner=s,request=queryScope(),controller=new AbortController();
   try{
     if(!s.consent&&(!known(s.project)||s.project.id==='self')){
       const payload=scopePayload(request);
       const files=[...new Set(payload.snippets.map(snippet=>snippet.file))];
       if(!confirm('发送到本机 Codex？\n'+request.scope+' · '+payload.snippets.length+' 行相关源码，来自 '+files.slice(0,5).join('、')+(files.length>5?' 等':'')+'。\n包括问题、最近对话和相关测试摘要。本次打开此版本后续提问沿用授权。'))return;
       s.consent=true;
     }
     message('');busy=controller;input.readOnly=true;input.oninput();showReply();
     const response=await askScope({...request,signal:controller.signal});
     if(!alive||s!==owner)return;
     const entry={...response,question:request.question,scope:request.scope};
     s.history.push(entry);if(s.history.length>12)s.history.shift();
     s.reply=entry;input.value='';dialog.scrollTop=0;
   }catch(err){if(alive&&owner===s)warn(controller.signal.aborted?Error('提问已停止。'):err)}
   finally{
     if(alive&&owner===s){busy=null;input.readOnly=false;input.oninput();showReply()}
   }
 };
 try{
   await ui.ready;
   const id=Object.hasOwn(choices,host.slug)?host.slug:host.project.id;
   if(host.slug==='workspace'&&(await status).workspace){
     await openWorkspace();
     const view=new URLSearchParams(location.hash.slice(1)).get('view');
     if(['arch','threads','tests'].includes(view)&&!$('nav').querySelector('[data-view="'+view+'"]').hidden){
       s.view=view;update();
     }
   }
   else await activate(id);
   if(!alive)return;
   dialog.showModal();dialog.scrollTop=0;
 }catch(e){close();throw e}
}
