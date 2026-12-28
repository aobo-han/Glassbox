import {digest} from './project.js';

// A conditional question belongs to one run, one target and a common
// starting state. Never join trials by their displayed values alone.
export function alternatives(run,held){
  const factor=held?.factor;
  if(!factor||!held.faithful||held.verdict==='证据不足')return [];
  const seen=new Set([held.optionId]);
  return run.results.filter(other=>{
    if(seen.has(other.optionId))return false;
    seen.add(other.optionId);
    return other.factor?.group===factor.group&&other.faithful&&other.verdict!=='证据不足'&&
      held.before===other.before&&held.metric===other.metric;
  });
}

export function hold(run,held,test){
  if(!alternatives(run,held).includes(test))throw Error('没有找到同一条件下的两次单项对照。');
  const first=run.options.find(o=>o.id===held.optionId);
  const fixed=held.factor,extra=test.factor;
  const under={fixedId:held.optionId,testId:test.optionId,fixed,extra,
    original:held.before,previous:test.after};
  const condition='under-'+digest(under);
  const id=condition+':now:'+first.target;
  if(!run.options.some(o=>o.id===id))run.options.push({
    id,condition,under,when:'now',target:first.target,metric:first.metric,before:held.after,
    label:(fixed.context?fixed.context+' · ':'')+'保持「'+fixed.name+'」，再试「'+extra.name+'」'
  });
  return id;
}

export function fieldFactor(raw,control,target){
  const event=raw.tape[control.action-1];
  // Replace both inputs at the same handler boundary. Do not simulate
  // two separate edits, which could themselves trigger other handlers.
  if(control.template==null||!event||!['click','submit'].includes(event.type)||
     raw.tape.slice(control.action).some(e=>e.type!=='submit'))return null;
  const {name,id,file,line,next}=control;
  const label=typeof next==='boolean'?(next?'勾选':'取消勾选')+name:next===''?'清空'+name:name+' 改为 '+next;
  const others=raw.controls.filter(c=>c.action===control.action&&c.template!=null&&c.id!==id).map(c=>'field-'+c.id);
  return {group:digest(['field',target,control.action,raw.controls]),name:label+'（控件 '+(id+1)+'）',
    file,line,id,kind:'field',others};
}

export function returnFactor(calc,target){
  const {file,line,column,value,result}=calc.restore;
  return {group:digest(['return',target,calc.pair,calc.readId,calc.readValue]),kind:'return',
    context:calc.context||'读值固定为 '+calc.readValue,name:file+':'+line+':'+column+' 返回 '+result+' → '+value,file,line};
}

export function attachFactor(result,factor,copy){
  if(result.faithful&&factor)result.factor={...factor,proof:stamp(copy)};
  return result;
}

function stamp(copy){
  const steps=copy.steps.map(({elapsedMs,...s})=>s);
  return digest([steps,copy.tape,copy.storage,copy.visible,copy.reading,copy.bounds,copy.controls,copy.restored]);
}

function matchesReturn(copy,change,marker){
  return marker?.ordinal===change.ordinal&&marker.index===change.index&&marker.value===change.value&&
    copy.bounds.length<32;
}

function samePrefix(a,b,n,limit){
  const prefix=copy=>digest([copy.steps.slice(0,n).map(({elapsedMs,...step})=>step),copy.bounds.slice(0,limit)]);
  return prefix(a)===prefix(b);
}

// Revalidate both single trials before measuring the missing corner.
// Only the held and joint copies are used to judge the new prediction.
export async function conditionalResult({candidate,held,alone,base,inputs,options,probe,unknown}){
  const {fixed,extra,testId,original,previous}=candidate.under;
  const test=options.find(o=>o.id===testId);
  const measured=raw=>raw.reading?.text?.replace(/\s+/g,' ').trim();
  const gap=()=>unknown('没有复现原来的两次单项对照，不能比较新的前提。');
  if(!test||test.under||candidate.target!==test.target||fixed.group!==extra.group||
     !alone.faithful||alone.before!==original||alone.after!==candidate.before||
     alone.factor?.group!==fixed.group||alone.factor.proof!==fixed.proof)return gap();
  const math=fixed.kind==='return';
  const change=math?test.calculation?.restore:base.controls[extra.id];
  if(!change)return gap();
  const other=math?returnFactor(test.calculation,test.target):fieldFactor(base,change,test.target);
  if(other?.group!==fixed.group||other.name!==extra.name||
     (math?change.ordinal===inputs.restore.ordinal:change.id===inputs.intervention.id))return gap();
  let solo,joint;
  try{
    solo=await probe(math?{...inputs,restore:change,watchReturn:change.ordinal}:
      {...inputs,intervention:{...change,group:inputs.intervention.group,kind:'field'}});
    if(solo.over||!solo.skipped||stamp(solo)!==extra.proof||measured(solo)!==previous)return gap();
    joint=await probe({...inputs,companion:change});
  }catch(e){return unknown('新的前提下无法复验。'+e.message)}
  if(!joint.skipped||joint.over)return gap();
  if(math){
    if(!matchesReturn(joint,inputs.restore,joint.restored)||!matchesReturn(joint,change,joint.companion)||
       !samePrefix(held,joint,change.index,change.ordinal+1))
      return unknown('两处计算没有在原位置以原先的输入执行，或在第二项替换之前就出现了差异。');
  }else{
    const first=held.steps.findIndex(s=>s.kind==='skip');
    if(joint.companion!==change.id||first<0||joint.steps.findIndex(s=>s.kind==='skip')!==first||
       !samePrefix(held,joint,first,0))
      return unknown('没有在同一次事件处理前认回两个控件并换成指定的值。');
  }
  const before=measured(held),after=measured(joint);
  if(before==null||after==null)return unknown('两项一起改时无法核对所选文字，不能把缺失当成空文字。');
  const rows=[
    {name:'未固定第一项',before:original,after:previous},
    {name:'已固定第一项（本次判定）',before,after}
  ];
  const detail=(math?fixed.context+'。两处都是强制返回，不代表自然执行会走这条路径。':
    '只替换同一次事件处理前的控件值，没有重演用户逐项输入的过程。')+
    '第一行是单独试第二项，第二行固定第一项后再试。判定只用第二行。';
  return {faithful:true,before,after,baseline:held.steps,steps:joint.steps,rows,detail,
    conditions:{fixed,extra,original,previous}};
}
