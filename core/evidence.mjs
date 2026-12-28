import {randomUUID,createHash} from 'node:crypto';

export const category = Object.freeze({
  observed:'已观察', source:'源码分析', inferred:'模型推断', experiment:'实验验证', unknown:'尚未确认'
});
export function revision(files) {
  const canonical=Object.entries(files).sort(([a],[b])=>a.localeCompare(b));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0,16);
}

// Each record is self-describing; order is causal sequence, not wall clock order.
export function record({project,version,operationId=randomUUID(),action,origin='original',unit='ms',
  runId=randomUUID(),parentRun=null,points,sources,coverage={}}){
  if(!project||!version||!action||!['original','baseline','variant','supplement'].includes(origin))throw Error('记录缺少版本、行为或来源');
  const meta={project,version,operationId,runId,parentRun,action,origin,unit};
  const events=points.map((p,i)=>{
    if(!Number.isFinite(p.time)||!Number.isInteger(p.line)||p.line<1||!p.kind||!p.file)throw Error('记录缺少执行位置');
    const line=sources?.[p.file]?.[p.line-1];
    if(sources&&!line?.trim())throw Error('记录未绑定到可核对的源码');
    const seq=i+1;
    return {...meta,seq,id:runId+':'+seq,kind:p.kind,step:p.step||null,time:p.time,
      file:p.file,line:p.line,component:p.component||'runtime',
      source:p.source||'instrument',category:origin==='original'?category.observed:category.experiment,
      value:structuredClone(p.value??{})};
  });
  return {...meta,coverage,events};
}

export function count(events,file,line){
  const rows=events.filter(e=>e.file===file&&e.line===line);
  const writes=rows.filter(e=>e.kind==='write');
  return {reaches:rows.filter(e=>e.kind==='reach').length,
    passed:rows.filter(e=>e.kind==='condition'&&e.value.result===true).length,
    writes:writes.length,frames:rows[0]?.unit==='frame'?new Set(writes.map(e=>e.time)).size:null,
    changes:rows.filter(e=>e.kind==='change').length};
}

// A difference in an unrelated field or in the picture alone is not evidence.
export function judge({metric,expected,original,baseline,variant,changed=true,faithful=true,claim='change'}){
  const uncertain=reason=>({verdict:'证据不足',reason});
  if(!changed)return uncertain('只有一个条件，无法构成对照。');
  if(!metric||[expected,original,baseline,variant].some(v=>v==null))return uncertain('缺少要核对的实测指标。');
  if(!faithful||baseline!==original)return uncertain('基准副本未复现原记录，不能据此解释原操作。');
  if(claim==='change'&&baseline===expected)return uncertain('预测未区分基准与实验条件。');
  if(claim==='stable'&&baseline!==expected)return uncertain('不变预测与原始值不一致。');
  if(variant!==expected)return {verdict:'冲突',reason:'实测与预先写下的预测相反，应修正这个假设。'};
  return {verdict:'支持',reason:claim==='stable'?'选定量在此对照中保持不变，不能推断其他条件也不变。':'这组对照的选定指标符合预测。它不能证明这是唯一原因。'};
}
