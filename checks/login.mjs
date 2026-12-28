import assert from 'node:assert/strict';
import {simulate} from '../core/isolate.mjs';
import {describeRun,measures} from '../core/sample.mjs';
import {prepare,contrast} from '../core/experiments.mjs';
import {traceFact,evidenceGaps} from '../core/agent.mjs';
import {judge} from '../core/evidence.mjs';

// Fixtures are executed by the local test runner only. The agent never reads them.
const sample=async (account,passcode)=>describeRun(await simulate({account,passcode}),{origin:'supplement'});
function inspect(record,n){
 assert.equal(record.events.length,n);
 assert(record.events.every((e,i)=>e.seq===i+1&&e.operationId===record.operationId&&e.category==='实验验证'&&Number.isInteger(e.line)));
 assert.doesNotMatch(JSON.stringify(record),/trial-only|trial-other|sail2026|not-right|manyu_research=/);
}
async function check(original,choice,verdict,lengths){
 const plan=prepare(original,choice);
 assert(plan.refute&&plan.prediction);
 const result=await contrast(original,plan);
 const {before,after,faithful}=result.evidence;
 assert.equal(faithful,true);assert.notEqual(before.runId,after.runId);
 assert.equal(before.parentRun,original.runId);assert.equal(after.operationId,original.operationId);
 inspect(original,lengths[0]);inspect(before,lengths[0]);inspect(after,lengths[1]);
 assert.equal(result.verdict,verdict,result.reason);
 return {预期:{指标:plan.metric,预测:plan.expected,判定:verdict},实测:{基准:measures(before),实验:measures(after),判定:result.verdict,
    基准步数:before.events.length,实验步数:after.events.length}};
}
export const cases=[
 {id:'E3',group:'有效',name:'匹配改为不匹配：账号仍查到，但不再打开手记',run:async()=>{
   const out=await check(await sample('known','matching'),{variable:'passcode',to:'different',metric:'opened',expected:false},'支持',[10,9]);
   assert.equal(out.实测.实验.found,true);assert.equal(out.实测.实验.opened,false);
   assert.equal(out.实测.实验.session,false);
   return out;
 }},
 {id:'E4',group:'有效',name:'空口令补为示例匹配值：从本地拦截到发出请求',run:async()=>{
   const out=await check(await sample('known','empty'),{variable:'passcode',to:'matching',metric:'sent',expected:true},'支持',[3,10]);
   assert.equal(out.实测.基准.sent,false);assert.equal(out.实测.实验.opened,true);return out;
 }},
 {id:'N4',group:'无关或无效果',name:'口令不匹配时只换为未登记账号，不会打开手记',run:async()=>{
   const out=await check(await sample('known','different'),{variable:'account',to:'other',metric:'opened',expected:true},'冲突',[9,9]);
   assert.equal(out.实测.基准.checked,true);assert.equal(out.实测.实验.checked,false);
   assert.equal(out.实测.实验.opened,false);return out;
 }},

 {id:'U2',group:'缺证据或错误前提',name:'只有浏览器请求与成功响应，不得断言数据库写入',run:async()=>{
   const steps=await simulate({account:'known',passcode:'matching'});
   const run=describeRun(steps.filter(s=>['send','receive'].includes(s.id)),{partial:true,origin:'supplement'});
   const gaps=evidenceGaps(run,['server','dbWrite']);
   assert.equal(gaps.length,2);assert.equal(measures(run).ok,true);
   assert.equal(traceFact(run,'lookup').value,null);
   const result=traceFact(run,'dbWrite');
   assert.equal(result.type,'尚未确认');assert.equal(result.value,null);
   const decision=judge({metric:'dbWrite',expected:true,original:result.value,baseline:null,variant:null});
   assert.equal(decision.verdict,'证据不足');
   return {预期:{判定:'证据不足'},实测:{判定:decision.verdict,缺失:gaps}};
 }},
 {id:'U3',group:'缺证据或错误前提',name:'未登记账号：经过条件语句不能断言口令函数被调用',run:async()=>{
   const r=await sample('other','different');
   const v=r.events.find(s=>s.kind==='verify');
   assert.equal(v.value.matchCalls,0);assert.equal(v.value.matched,null);
   assert.equal(measures(r).checked,false);
   const available=traceFact(r,'checked').value;
   const decision=available===null?'证据不足':available?'支持':'冲突';
   assert.equal(decision,'冲突');
   return {预期:{错误前提:'经过核对语句就一定调用了匹配函数',实际调用:0,判定:'冲突'},实测:{核对语句到达:!!v,实际调用:v.value.matchCalls,匹配结果:v.value.matched,判定:decision}};
 }},
 {id:'U4',group:'缺证据或错误前提',name:'基准副本没有复现原操作，即便改动后符合预测也不能给出支持',run:async()=>{
   const a=await sample('known','matching'),b=await sample('known','different'),c=await sample('known','empty');
   const d=judge({metric:'opened',expected:false,original:measures(a).opened,baseline:measures(b).opened,variant:measures(c).opened});
   assert.equal(d.verdict,'证据不足');
   return {预期:{判定:'证据不足'},实测:{原始:true,基准:false,实验:false,判定:d.verdict}};
 }}
];
