import {$,api,esc,toast,modal,close} from './shared.js';
import {snippet} from './visual.js';
import {beginGesture} from './gesture.js';
import {controls,choices,checkedTrial} from './step-trial.js';
import {renderLab} from './lab.js';
import {measurement} from './records.js';
import {relatedUpdates} from './sites.js';

const views={live:'运行现场',lab:'对照实验',trace:'数据流',history:'探索记录',map:'关系图谱',atlas:'业务地图'};

// Prefer the closest observed caller shared by different regions. Multiple
// writes to one region alone do not establish a link between two regions.
function commonLine(steps){
  const sites=new Map();
  for(const step of steps){
    for(const [depth,{file,line}] of (step.via||[]).entries()){
      const key=file+':'+line;
      if(!sites.has(key))sites.set(key,{file,line,depth,areas:new Set()});
      const site=sites.get(key);
      site.depth=Math.max(site.depth,depth);
      site.areas.add(step.values.区域);
    }
  }
  const match=[...sites.values()].filter(s=>s.areas.size>1)
    .sort((a,b)=>b.areas.size-a.areas.size||a.depth-b.depth)[0];
  if(match)return {file:match.file,line:match.line,areas:[...match.areas]};
}

function entry(button){
  if(button.parentElement?.id==='path')return 'path';
  if(button.id==='prev'||button.id==='next')return button.id;
}
// A lab refresh replaces both buttons. Read the selected state afresh at
// each end of the click, without copying any text, metric or form input.
const predictions={change:'会改变',same:'保持不变'};
function labSelection(button){
  const choices=[...$('lab').querySelectorAll(':scope > .trial > .choices > button[data-predict]')];
  if(button&&(!choices.includes(button)||button.disabled))return;
  if(choices.length!==2||!Object.keys(predictions).every(key=>choices.some(b=>b.dataset.predict===key))||
    choices.some(b=>!['true','false'].includes(b.getAttribute('aria-pressed'))))return;
  const selected=choices.filter(b=>b.getAttribute('aria-pressed')==='true');
  if(selected.length<=1)return selected.length?predictions[selected[0].dataset.predict]:'未选择';
}
// Only describe built-in contexts. Never persist a project name, record
// title, form value or draft from the observed workbench.
function startingAt({run,reviewing,focus}){
  const work=run.projectId==='manyu'?'漫屿'+(run.sample?'示例':'')+
    (typeof reviewing==='boolean'?(reviewing?' · 回看':' · 现场'):''):
    run.projectId==='self'?'Glassbox 自身':'其他作品';
  return {work,step:focus+1};
}
function explain(project,steps,before,after,control,prediction){
  const areas=[...new Set(steps.map(s=>s.values.区域))];
  const changed=[...new Set(steps.filter(s=>s.values.内容变化!==false).map(s=>s.values.区域))];
  const shared=commonLine(steps);
  const moved=before.run&&before.run===after.run&&before.focus!==after.focus;
  const label=controls[control];
  const start=moved?startingAt(before):undefined;
  const title=prediction?'对照实验 · 点选预测「'+prediction.clicked+'」':
    moved?start.work+' · '+(label?label+' · ':'')+'从第 '+start.step+' 步切到第 '+(after.focus+1)+' 步':
    before.view!==after.view?'切换到'+views[after.view]:'点击工作台 · '+areas[0];
  const summary=title+'。'+(moved?'选中的仍是同一条操作记录。':'')+
    (prediction?'点击前：'+prediction.before+'；点击后：'+prediction.after+'。这次观察只看到选择预测，没有核对实验结果。':'')+
    (changed.length?changed.join('、')+'发生了变化。':areas.join('、')+'重新写入了相同的内容。')+
    (steps.truncated?'只列出前 '+steps.length+' 处写入。':'')+
    '这里只记录工作台的同步更新，未跟踪作品内部或异步结果。';
  const canTry=moved&&label&&before.run.sample&&before.run.projectId==='manyu'&&
    before.view==='live'&&before.mode==='inspect'&&typeof before.reviewing==='boolean'&&!steps.truncated;
  const from=canTry?{control,start:before.focus+1,end:after.focus+1,reviewing:before.reviewing}:undefined;
  const options=from?choices(from,project.switchSites||[],steps):[];
  return {id:crypto.randomUUID(),version:project.version,projectId:'self',action:'gesture',
    title,summary,shared,steps,focus:0,start,from,prediction,options,time:Date.now(),chat:[],results:[]};
}

// Stay in the original workbench. Predictions and results belong only to
// the report until the user saves it, even if the dialog closes mid-trial.
function attachTrial(item){
  const {run,project}=item,root=$('watchTrial');
  item.proposal??={};
  item.paint=()=>{
    if(!root.isConnected)return;
    $('saveGesture').disabled=!!item.pending;
    renderLab(run,item.proposal,!!item.pending,project,root);
    if(item.error){
      const notice=document.createElement('p');
      notice.setAttribute('role','alert');notice.textContent=item.error;
      root.querySelector('.trial').append(notice);
    }
  };
  root.onchange=e=>{
    if(item.pending)return;
    item.proposal={id:e.target.value};item.error=null;item.paint();
    $(e.target.id)?.focus({preventScroll:true});
  };
  root.onclick=async e=>{
    e.stopPropagation();
    const b=e.target.closest('button');
    if(!b||item.pending)return;
    if(b.dataset.predict){
      item.proposal={id:$('watch-option').value,expected:b.dataset.predict};
      item.paint();$('watch-test').focus({preventScroll:true});
      return;
    }
    if(b.id!=='watch-test'||!item.proposal.expected)return;
    const candidate=run.options.find(o=>o.id===item.proposal.id);
    const controller=item.pending=new AbortController(),started=Date.now();
    item.error=null;item.paint();
    try{
      const {version,action,from}=run;
      const result=await api('/api/studio/self/run',{version,action,from,optionId:candidate.id},controller.signal);
      run.results.unshift(measurement(candidate,item.proposal,started,checkedTrial(run,result)));
      item.proposal={id:candidate.id};
    }catch(err){item.error=err.message}
    finally{
      item.pending=null;
      if(!controller.signal.aborted){
        item.paint();
        if(!item.error)$('watch-results')?.querySelector('summary')?.focus();
      }
    }
  };
  item.paint();
}

// Keep the two clicks in view without switching the work being inspected.
// The comparison is derived on demand; neither snapshot embeds the other.
export function showSharedUpdates(root,project,run,saved,prepare){
  root.replaceChildren();
  const pairs=relatedUpdates(project,run,saved);
  if(!pairs.length)return;
  const matches=pairs.filter(p=>p.common.length).length;
  const label=r=>esc(r.title)+' · '+esc(new Date(r.time).toLocaleString('zh-CN',{hour12:false}));
  const location=s=>esc(s.file+':'+s.line);
  const proof=(s,title)=>'<details><summary>'+title+' · '+location(s)+'</summary>'+
    '<div class="codeframe"><div class="code">'+snippet(project,s.file,s.line)+'</div></div></details>';
  const record=(name,hits,depth)=>'<div><b>'+esc(name)+'</b>'+hits.map(({index,step,via})=>
    '<div>'+esc(step.title)+' · 记录第 '+(index+1)+' 项'+
    (via.length?proof(via[depth],depth?'调用路径的分歧处':'从这里调用'):'<small>未记录到调用位置</small>')+'</div>').join('')+'</div>';
  const extra=(name,hits)=>hits.length?'<div>'+name+'：'+hits.map(({step,index})=>
    proof(step,'第 '+(index+1)+' 步 · '+esc(step.title))).join('')+'</div>':'';
  const name=r=>controls[r.from?.control];
  const unchanged=c=>[...c.left,...c.right].every(h=>h.step.values.内容变化===false);
  const first=pairs[0],regions=[...new Set(first.common.filter(c=>!unchanged(c)).map(c=>c.left[0].step.values.区域))];
  const heading=pairs.length===1&&regions.length&&name(run)&&name(first.other)&&name(run)!==name(first.other)?
    '「'+name(first.other)+'」也更新过'+regions.slice(0,2).join('、')+(regions.length>2?'等区域':''):
    matches?'另有 '+matches+' 次操作用过相同的更新代码':'与已保存的操作比较';
  root.innerHTML='<details class="shared-updates"><summary>'+esc(heading)+'</summary>'+
    '<label'+(pairs.length===1?' hidden':'')+'>对照记录<select aria-label="对照记录">'+pairs.map(({other,common},i)=>
      '<option value="'+i+'">'+label(other)+(common.length?'':' · 未见相同更新')+'</option>').join('')+
    '</select></label><div data-pair></div></details>';
  const select=root.querySelector('select'),body=root.querySelector('[data-pair]');
  function draw(){
    const {other,common,hereOnly,thereOnly}=pairs[Number(select.value)];
    const render=({left,right,route})=>{
      const s=left[0].step;
      const depth=route==='different'?left[0].via.findIndex((v,i)=>
        v.file!==right[0].via[i]?.file||v.line!==right[0].via[i]?.line):0;
      const option=run.options?.find(o=>o.file===s.file&&o.line===s.line&&
        ['detail','topic'].includes(o.kind)&&o.route===run.from?.control&&o.key===o.kind);
      const difference=route==='different'?'调用路径不同':route==='same'?'已记录的调用位置相同':
        left.length>1||right.length>1?'有多次更新，逐条查看':'调用记录不全';
      return '<details class="update-site"><summary>'+esc(s.values.区域)+' · 同一行更新，'+difference+'</summary>'+
        '<div class="update-pair">'+record(name(run)||'本次',left,depth)+record(name(other)||'对照',right,depth)+'</div>'+
        proof(s,'两次共用的更新代码')+
        (option?'<button class="outline" data-prepare="'+esc(option.id)+'">试试跳过这处更新</button>':'')+'</details>';
    };
    const same=common.filter(unchanged);
    const rows=common.filter(c=>!unchanged(c)).map(render).join('')+(same.length?
      '<details class="same-writes"><summary>两次都写回了相同内容 · '+same.length+' 处</summary>'+
      same.map(render).join('')+'</details>':'');
    body.innerHTML='<p>本次：'+label(run)+'<br>对照：'+label(other)+'</p>'+
      (rows||'<p>两次观察没有记录到同一行代码更新同一区域的相同属性。</p>')+
      extra('仅本次记录到',hereOnly)+extra('仅对照记录到',thereOnly)+
      '<small>只比对同版工作台的界面写入。未记录到的部分，不能判断是否执行过。</small>';
  }
  select.onchange=draw;
  root.firstElementChild.ontoggle=e=>{
    if(e.target.open&&!body.childElementCount)draw();
  };
  body.onclick=e=>{
    const b=e.target.closest('[data-prepare]');
    if(b){e.stopPropagation();prepare(b.dataset.prepare)}
  };
}

export function enableWatch(state,save,previous){
  const trigger=$('watchAction');
  let armed,report,loading;
  function reset(){
    report?.pending?.abort();
    loading?.abort();loading=armed=report=null;
    trigger.textContent='观察工作台';
    trigger.setAttribute('aria-pressed','false');
    delete trigger.dataset.ready;
  }
  function review(item){
    const {project,run}=item;
    const common=run.shared;
    const related=common?'<details data-common><summary>一起更新的地方，从这行看起 · '+
      esc(common.file+':'+common.line)+'</summary><p>本次点击中，'+esc(common.areas.join('、'))+
      '的更新都经过这里。</p><div class="codeframe"><div class="code">'+
      snippet(project,common.file,common.line)+'</div></div></details>':'';
    const rows=run.steps.map((s,i)=>
      '<details><summary>'+esc((i+1)+' · '+s.title+'　'+s.file+':'+s.line)+'</summary>'+
      '<div class="codeframe"><div class="code">'+snippet(project,s.file,s.line)+'</div></div></details>').join('');
    modal('刚才这一步，工作台做了什么？',
      '<div id="watchReport"><p>'+esc(run.summary)+'</p>'+
      '<div id="pastUpdates"></div>'+
      (run.options.length?'<details id="trySwitch" '+(run.results.length||item.pending?'open':'')+'><summary>在副本里试：跳过一句，哪里还会变？</summary><div id="watchTrial"></div></details>':'')+
      related+rows+
      '<button class="primary" id="saveGesture">保存到探索记录</button> '+
      '<button id="discardGesture">放弃这次观察</button><p role="status"></p></div>',run.options.length?'wide':'');
    if(run.options.length)attachTrial(item);
    const past=$('pastUpdates');
    showSharedUpdates(past,project,run,previous(),id=>{
      if(item.pending)return toast('请等这次对照结束。');
      item.proposal={id};item.error=null;item.paint();
      $('trySwitch').open=true;
      $('watch-change').focus();
    });
    if(!past.childElementCount)past.innerHTML='<small>保存这次观察，下次就能比较两个操作用了哪些相同的代码。</small>';
    const button=$('saveGesture');
    $('discardGesture').onclick=()=>{close();reset()};
    button.onclick=async()=>{
      button.disabled=true;
      const trial=$('watchTrial');
      if(trial)trial.inert=true;
      try{
        await save({id:run.id,project,run,focus:0,time:Date.now()});
        if(report?.run!==run)return;
        reset();
        if(button.isConnected)close();
        toast('已保存在本机。可从「探索记录」打开这次工作台点击。');
      }catch{
        button.disabled=false;
        if(trial)trial.inert=false;
        button.parentElement.querySelector('[role=status]').textContent='未能保存，请检查本机存储后重试。';
      }
    };
  }
  trigger.onclick=async()=>{
    if(report)return review(report);
    if(armed||loading)return reset();
    const controller=loading=new AbortController();
    trigger.textContent='准备观察…';
    try{
      const project=await api('/api/studio/self',undefined,controller.signal);
      if(loading!==controller)return;
      if(project.version!==document.querySelector('meta[name="glassbox-source"]')?.content)
        throw Error('工作台与源码版本不一致，请刷新后再观察。');
      loading=null;armed=project;
      trigger.textContent='取消观察';
      trigger.setAttribute('aria-pressed','true');
      toast('点一个工作台按钮，例如执行路径里的另一步。Esc 取消。');
    }catch(e){
      if(loading===controller){reset();toast(e.message)}
    }
  };
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&(armed||loading)){reset();toast('已取消观察。')}
  },true);
  window.addEventListener('click',e=>{
    if(!armed||!e.isTrusted)return;
    const button=e.target.closest('button');
    if(!button||button===trigger||button.closest('#projectArea'))return;
    const project=armed,before=state(),control=entry(button);
    const initial=before.view==='lab'&&before.run&&labSelection(button);
    const clicked=initial&&predictions[button.dataset.predict];
    reset();
    let finish;
    try{finish=beginGesture(project.sources,()=>!!window.event)}
    catch{return toast('这个浏览器暂时无法观察工作台。')}
    // Include native target and document handlers, and nested synthetic clicks.
    // Restore even when a handler stops propagation.
    function complete(event){
      if(event&&event!==e)return;
      window.removeEventListener('click',complete);
      clearTimeout(fallback);
      const steps=finish();
      if(!steps.length)return toast('这次没有观察到能定位源码的同步变化。不能据此判断没有执行。');
      const after=state();
      const prediction=clicked&&after.view==='lab'&&before.run===after.run?
        {before:initial,clicked,after:labSelection()??'未能确认'}:undefined;
      report={project,run:explain(project,steps,before,after,control,prediction)};
      trigger.textContent='查看刚才的变化';
      trigger.dataset.ready='true';
    }
    const fallback=setTimeout(complete,0);
    window.addEventListener('click',complete);
  },true);
}
