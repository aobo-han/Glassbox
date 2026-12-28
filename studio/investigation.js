import {$,esc,icon} from './shared.js';
import {decide,evidenceOption} from './records.js';
import {callers} from './sites.js';

const contextTag=(project,id)=>({projectId:project.id,version:project.version,runId:id});
export function requestContext(project,run,focus,question,result,runs){
  const {id,name,version,sources}=project;
  const tags=contextTag(project,run.id);
  const trace=r=>{
    const gesture=id==='self'&&r.projectId===id&&r.version===version&&r.action==='gesture';
    return {id:r.id,title:r.title,projectId:r.projectId,version:r.version,...(gesture?{action:r.action}:{}),
      steps:r.steps.map(step=>{
        const {title,detail,file,line,values,place,kind}=step;
        const via=gesture&&kind==='dom'?callers(project,r,step):[];
        return {title,detail,file,line,values,place,kind,...(via.length?{via}:{})};
      })};
  };
  const related=runs.filter(r=>r!==run&&r.version===version&&r.projectId===id).slice(0,8).map(trace);
  const history=run.chat.slice(-4).map(({question,answer})=>({...tags,question,answer}));
  const selected=result&&evidenceOption(run,result.optionId);
  const when=selected?.when;
  const phase=when==='reopen'?'重开后':when?.startsWith('select')?'重开再选后':'';
  const pair=when==='reopen'?result.reopened:phase?result.followup:null;
  const outcomes=steps=>steps?.flatMap((s,index)=>
    s.place==='数据库'||s.kind==='dom'||s.kind==='response'||phase&&s.kind==='read'||
    when==='storage'&&s.kind==='write'&&s.values.键名===selected.calculation?.key?
      [{index,title:phase?phase+' · '+s.title:s.title,values:s.values,file:s.file,line:s.line}]:[]).slice(-6);
  const active=project.profiles||[];
  const files=Object.entries(sources).filter(([f,src])=>{
    if(active.length&&f.endsWith('.java')){
      const guarded=src.split(/\b(?:class|interface)\s+\w+/)[0].match(/@Profile\s*\(\s*"([\w-]+)"\s*\)/);
      if(guarded&&!active.includes(guarded[1])&&!run.steps.some(s=>s.file===f))return false;
    }
    return /\.(?:[cm]?[jt]sx?|html?|vue|py|sql|java)$/i.test(f)||/(?:^|\/)(?:openapi|swagger)\.ya?ml$/i.test(f);
  });
  const framework=[project.framework,project.runtime,project.engine,active.join(', ')].filter(Boolean).join(' → ');
  // A free integer is not a complete intervention. Only offer it for
  // review when we have the specific value and a completed measurement.
  const candidates=project.offline?
    (selected&&result.label===selected.label&&result.metric===selected.metric&&
      result.verdict!=='证据不足'&&decide(selected,result.expected,result)===result.verdict?[selected]:[]):run.options||[];
  const options=candidates.flatMap(o=>{
    if(o.read==null)return [o];
    if(o.id!==result?.optionId||result.faithful!==true||result.readValue==null)return [];
    return [{...o,label:o.label+' 为 '+result.readValue}];
  });
  const label=result?.readValue!=null?result.label+' 为 '+result.readValue:result?.label;
  return {project:{id,name,version,framework,sources:Object.fromEntries(files)},run:{...trace(run),options},
    focus,question,related,history,previous:history.at(-1)||null,
    result:result?{...tags,label,metric:result.metric,before:result.before,after:result.after,
      faithful:result.faithful,detail:result.detail,rows:result.rows?.filter(r=>!r.storageRead).slice(0,14)
        .map(({name,before,after})=>({name,before,after})),
      recorded:!!(project.offline||result.recorded),verdict:result.verdict,
      baseline:outcomes(phase?pair?.baseline:result.baseline),variant:outcomes(phase?pair?.variant:result.steps)}:null};
}

// Stream only tool activity and checked evidence. A partial response never becomes an answer.
export async function investigate(input,signal,progress,waiting){
  const response=await fetch('/api/studio/inquire',{method:'POST',signal,
    headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify(input)});
  if(!response.ok)throw Error((await response.json()).error||'暂时无法调查。');
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending='';
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      const lines=(pending+value).split('\n');
      pending=lines.pop();
      for(const line of lines){
        if(!line)continue;
        const {type,data}=JSON.parse(line);
        if(type==='waiting'||type==='start')waiting?.(type==='waiting');
        if(type==='progress')progress(data);
        if(type==='result')return data;
        if(type==='error')throw Error(data);
      }
    }
    throw Error('调查连接中断，尚未取得完整答复。');
  }finally{await reader.cancel().catch(()=>{})}
}
function citation(r,key,run,inline=false){
  const n=Number.isInteger(r.index)?'第 '+(r.index+1)+' 步':'';
  const place=r.type==='源码分析'?r.file+':'+r.line:r.type==='实验验证'?'查看对照':
    (r.runId&&r.runId!==run.id?(r.runTitle||'关联操作')+' / ':'')+n;
  return `<button type="button" class="${inline?'cite-chip':'ref'}" data-ref="${key}"><small>${esc(r.type)} · ${esc(place)}</small>${inline?'':esc(r.text)}</button>`;
}
function trail(entry,i,run,active){
  if(active&&entry.waiting)return '<p role="status">正在等待其他项目启动、复验或调查完成。轮到后会自动开始，可随时停止。</p>';
  const items=entry.investigation||[];
  if(!items.length&&!active)return '';
  return `<details class="investigation" ${active?'open':''}><summary>${active?'正在调查':'调查过程'} · ${items.length} 项${entry.modelCalls?' / '+entry.modelCalls+' 轮分析':''}${entry.reviewModel?.model==='gpt-6-luna'?' · Luna / 中等':''}</summary>
    <ol>${items.map((item,j)=>`<li class="${item.status==='ok'?'':'uncertain'}">
      <strong>${esc(item.title)}</strong>${item.arg?'<small>'+esc(item.arg)+'</small>':''}<small>${esc(item.detail)}</small>
      ${!active?(item.refs||[]).slice(0,6).map((r,k)=>citation(r,i+':'+k+':'+j,run,true)).join(''):''}
      </li>`).join('')}${active?'<li role="status" class="working">正在核对证据…</li>':''}</ol></details>`;
}
function prediction(entry,i,run){
  const option=evidenceOption(run,entry.optionId);
  if(!option)return '';
  const index=run.results.findIndex(r=>r.origin===i&&r.optionId===entry.optionId);
  const result=run.results[index];
  // A user can invert a suggestion before the trial. Judge the original
  // prediction separately, and link only trials started from that suggestion.
  const verdict=result&&decide(option,entry.expected,result);
  return `<div class="next-experiment"><small>${result?'模型预测 · '+verdict:'待验证 · 只改变一个条件'}</small>
    <strong>${esc(option.label)}</strong><p>预计${esc(option.metric)}${entry.expected==='change'?'会改变':'不变'}。</p>
    ${result?`<p>${verdict==='证据不足'?'缺少可复核的结果。':`实测：${esc(result.before)} → ${esc(result.after)}。${result.expected!==entry.expected?'运行前已调整预测。':''}`}</p>
      <button class="outline" data-resultindex="${index}">${icon('flask')} 查看实测</button>`:
      `<button class="outline" data-proposal="${i}">${icon('flask')} 查看实验预测</button>`}</div>`;
}
export function renderChat(run,pending){
  const chat=$('chat');
  const prev=run?.chat||[];
  chat.innerHTML=prev.map((entry,i)=>{
    return `<article>
    <div class="question">${esc(entry.question)}</div>
    ${trail(entry,i,run,false)}
    <b>${icon('spark',16)} ${esc(entry.type)}</b>
    <p>${esc(entry.answer)}</p>
    ${(entry.refs||[]).map((r,k)=>citation(r,i+':'+k,run)).join('')}
    ${prediction(entry,i,run)}</article>`
  }).join('')+(pending?`<div class="question">${esc(pending.question)}</div>${trail(pending,-1,run,true)}`:'')||
    (run?`<div class="ask-start"><h2>可以这样问</h2>
    <button data-hint="0">这一步改变了什么？${icon('arrow',16)}</button>
    <button data-hint="1">哪段代码决定了结果？${icon('arrow',16)}</button>
    <button data-hint="2">怎样只改一项来验证？${icon('arrow',16)}</button></div>`:
    '<p class="empty">先操作一次作品，再选择要问的步骤。</p>');
  if(pending)chat.scrollTop=chat.scrollHeight;
  else{
    chat.scrollTop=0;
    const latest=chat.lastElementChild;
    chat.scrollTop=latest.getBoundingClientRect().top-chat.getBoundingClientRect().top-20;
  }
}
