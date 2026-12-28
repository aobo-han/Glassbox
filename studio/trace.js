import {$,esc,show,icon} from './shared.js';
import {center} from './visual.js';

const groups={
  component:['组件','browser'],
  web:['浏览器','browser'],server:['服务器','host'],lookup:['数据库','database'],
  action:['交互','click'],code:['脚本','code'],async:['异步','clock'],store:['存储','database'],screen:['画面','browser'],
  input:['按键','click'],physics:['运动','activity'],judge:['判断','swap'],stat:['状态','save'],draw:['绘制','eye']
};
function lane(s){
  if(s.ordinal){
    if(s.kind==='dom'&&!s.place)return 'screen';
    if(s.kind==='render'&&!s.place)return 'component';
    if(['state','read'].includes(s.kind)&&!s.place)return 'stat';
    if(['condition','result','call','invoke'].includes(s.kind)&&!s.place)return 'code';
  }
  if(s.place)return s.place==='浏览器'?'web':s.place==='服务器'?'server':'lookup';
  if(s.frame){
    if(s.kind==='condition')return 'judge';
    if(s.kind==='input'||s.kind==='draw')return s.kind;
    return /速度|落点|平台|移|起跳/.test(s.title)?'physics':'stat';
  }
  if(['read','write','skip'].includes(s.kind))return 'store';
  if(s.kind==='dom')return 'screen';
  if(/fetch|async|timer|json|response|request|timeout|resume|cancel/i.test(s.kind))return 'async';
  if(['handler','input','submit','key','event','click','change'].includes(s.kind))return 'action';
  return 'code';
}
export function changePair(s){
  const v=s.values||{};
  for(const [a,b] of [['之前','之后'],['写入前','写入后'],['before','after']]){
    if(Object.hasOwn(v,a)&&Object.hasOwn(v,b))return [v[a],v[b]];
  }
  for(const key of Object.keys(v)){
    const after=key.replace(/之前$/,'之后');
    if(key!==after&&Object.hasOwn(v,after)&&v[key]!==v[after])return [key.slice(0,-2)+' '+v[key],v[after]];
  }
}
const short=(v,n=45)=>{const t=show(v);return esc(t.length>n?t.slice(0,n-1)+'…':t)};
export function reading(s){
  const v=s.values||{},pair=changePair(s);
  if(pair)return `<span>${short(pair[0],24)}</span>${icon('arrow',14)}<b>${short(pair[1],24)}</b>`;
  if(v['键名']&&v['读到']!=null)return short(v['键名'])+' · '+short(v['读到']);
  const fields=Object.entries(v).filter(([k])=>!['帧','观测点','字段'].includes(k));
  if(!fields.length)return short(s.detail||s.title,32);
  return fields.slice(-2).map(([k,v])=>`<span>${esc(k)} <b class="${v===false?'no':''}">${short(v,18)}</b></span>`).join(' ');
}
const expanded=new WeakSet();
const priority={dom:14,write:13,request:12,response:11,state:10,form:8,query:8,condition:6,handler:6,call:5,invoke:4,render:3};
export function visibleSteps(run){
  const list=run?.steps||[];
  const indexes=list.map((_,i)=>i);
  if(!list[0]?.ordinal||list.length<=12||expanded.has(run))return indexes;
  const seen=new Set();
  const ranked=list.map((s,i)=>{
    const id=s.file+':'+s.line+':'+s.kind;
    const weight=i===0||i===list.length-1?30:(priority[s.kind]||0)
      +(s.kind==='render'&&s.place?8:0)+(s.kind==='query'&&s.values?.之前!=null?5:0)
      -(seen.has(id)?12:0)-(s.place&&s.kind==='condition'?6:0);
    seen.add(id);return {i,weight};
  });
  return ranked.sort((a,b)=>b.weight-a.weight).slice(0,11).map(r=>r.i).sort((a,b)=>a-b);
}
export function toggleTrace(run){
  if(expanded.has(run))expanded.delete(run);else expanded.add(run);
}
export function drawTrace(run,focus,playing){
  const el=$('trace'),ids=visibleSteps(run);
  if(run?.steps[focus]&&!ids.includes(focus)){ids.push(focus);ids.sort((a,b)=>a-b)}
  const steps=ids.map(i=>run.steps[i]);
  if(!steps?.length){el.innerHTML='<p class="empty">先操作一次作品，再来查看数据流。</p>';return}
  const lanes=[...new Set(steps.map(lane))],cols=lanes.length;
  const stepCol=s=>lanes.indexOf(lane(s)),x=s=>(stepCol(s)+.5)*100/cols;
  const edges=steps.slice(1).map((s,i)=>{
    const start=x(steps[i]),end=x(s);
    return `<path data-edge="${i}" d="M${start},${i+.5} C${start},${i+1} ${end},${i+1} ${end},${i+1.5}"/>`;
  });
  const headers=lanes.map((l,i)=>`<div class="lane tone-${i}">${icon(groups[l][1],16)} ${groups[l][0]}</div>`).join('');
  el.style.setProperty('--tracks',cols);
  const packed=steps[0].ordinal!=null,filtered=ids.length<run.steps.length;
  el.innerHTML=`<div class="trace-top bar"><div><h2>数据流</h2><small>${packed?`按记录顺序展示 ${steps.length} / ${run.total} 个事件`:'按实际记录顺序连接，间距不表示耗时'}</small></div>
      ${packed&&run.steps.length>12?`<button id="filterTrace" class="outline">${filtered?'展开路径':'只看关键'}</button>`:''}
      <div class="push"></div><button id="runTrace" class="outline">${icon('play',13)} 播放</button>
      <button id="traceAsk" class="primary">${icon('spark')} 追问</button></div>
    <div class="trace-body">
      <div class="lanes"><span>执行步骤</span><div class="tracks">${headers}</div><span>观察结果</span></div>
      <div class="sequence">
      <div class="route" aria-hidden="true"><div class="tracks">${lanes.map((_,i)=>`<i class="tone-${i}"></i>`).join('')}</div>
        <svg preserveAspectRatio="none" viewBox="0 0 100 ${steps.length}">${edges.join('')}</svg>
      </div>
      ${steps.map((s,i)=>`<button class="event tone-${stepCol(s)}" data-inspect="${ids[i]}" title="${esc(s.title)}">
        <span class="event-label"><b>${String(ids[i]+1).padStart(2,'0')}</b><span>${esc(s.title)}<small>${s.frame?'第 '+s.frame+' 帧 · ':''}${esc(s.file.split('/').at(-1))}:${s.line}</small></span></span>
        <span class="tracks"><i style="grid-column:${stepCol(s)+1}" title="${groups[lane(s)][0]}">${icon(groups[lane(s)][1],15)}</i></span>
        <span class="readout">${reading(s)}</span></button>`).join('')}
      </div>
    </div>
    <div class="trace-player bar">
      <button class="square" id="tracePrev" aria-label="上一步">${icon('prev')}</button>
      <input id="scrubTrace" aria-label="查看第几步" type="range" min="0" max="${steps.length-1}" value="${focus}">
      <button class="square" id="traceNext" aria-label="下一步">${icon('next')}</button><output id="traceNo"></output>
    </div>`;
  syncTrace(focus,playing);
}
export function syncTrace(focus,playing){
  if(!$('runTrace')||$('trace').hidden)return;
  focus=Array.from($('trace').querySelectorAll('.event')).findIndex(el=>+el.dataset.inspect===focus);
  if(focus<0)return;
  $('trace').querySelectorAll('.event').forEach((el,i)=>el.setAttribute('aria-pressed',i===focus));
  $('trace').querySelectorAll('path[data-edge]').forEach((el,i)=>el.classList.toggle('seen',i<focus));
  $('traceNo').textContent=(focus+1)+' / '+(Number($('scrubTrace').max)+1);
  $('tracePrev').disabled=focus===0;$('traceNext').disabled=focus===Number($('scrubTrace').max);
  $('scrubTrace').value=focus;
  $('runTrace').innerHTML=playing?icon('pause',13)+' 暂停':icon('play',13)+' 播放';
  const current=$('trace').querySelector('.event[aria-pressed=true]');
  const frame=$('trace').querySelector('.trace-body');
  if(!current)return;
  center(frame,current);
  if(current.getBoundingClientRect().top-frame.getBoundingClientRect().top<46)frame.scrollTop-=frame.clientHeight/2;
}
