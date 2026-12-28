import test from 'node:test';
import assert from 'node:assert/strict';
import {conclude,evidence,propose,experiment} from '../../core/causality.mjs';

const arm=(metrics={},status=200,n=1)=>({metrics,status,rows:{events:n},reads:['events']});
function decide(a,b,plan={}){
  const pair={baseline:a,variant:b};
  return conclude(plan,[pair,structuredClone(pair)]).status;
}
test('Unchanged HTTP alone, inconsistent trials and unrelated errors cannot confirm a prerequisite',()=>{
  assert.equal(decide(arm(),arm()),'inconclusive');
  assert.equal(decide(arm({total:2}),arm({total:2},200,0)),'unchanged');
  assert.equal(decide(arm({total:2}),arm({},404)),'inconclusive');
  assert.equal(decide(arm({total:2}),arm({},400),{expectedRejection:400}),'supported');
  assert.equal(decide(arm(),arm({},400),{expectedRejection:409}),'inconclusive');
  assert.equal(conclude({},[{baseline:arm(),variant:arm({},400)},{baseline:arm(),variant:arm()}]).status,'inconclusive');
});
test('A duplicate requires both distinct downstream records and a second database row',()=>{
  const plan={kind:'collision',sourceTable:'events'};
  const first=arm({同条件独立记录:1});
  const duplicate={...arm({同条件独立记录:2},200,2),repeated:201};
  assert.equal(decide(first,duplicate,plan),'anomaly');
  assert.equal(decide(first,{...duplicate,rows:{events:1}},plan),'inconclusive');
  assert.equal(decide(first,{...duplicate,metrics:{同条件独立记录:1}},plan),'inconclusive');
  assert.equal(decide(first,{...first,repeated:409},plan),'supported');
});
test('Only a captured local pair is eligible and unrelated writes fail closed',async()=>{
  const request=(seq,method,table)=>({
    seq,status:200,data:{method,path:'/local/'+seq,headers:{}},tokens:new Map(),metrics:{total:1},
    steps:[{kind:method==='GET'?'query':'write',place:'数据库',values:{表:table}}],
    before:{rows:0},tables:{rows:method==='GET'?0:1}
  });
  const session={copies:new Set(),worker:{profile:{runtime:'node'}},journal:[request(1,'POST','entries'),request(2,'GET','other')]};
  assert.deepEqual(propose(session),[]);
  await assert.rejects(experiment(session,'1-2-omit',{workerFor(){assert.fail('unapproved pair')}}),/候选/);
  session.journal[1]=request(2,'GET','entries');
  assert.equal(propose(session).length,1);
  session.journal[0].data.path='/api/send';
  assert.deepEqual(propose(session),[]);
});
test('Response measurements never export raw list elements, strings, identity or token fields',()=>{
  const {metrics}=evidence(JSON.stringify({items:[{name:'sample',id:6}],email:'x@y.z',token:'abc',salaryTotal:2000,
    analytics:{average_rating:'3.5',count:12},password:'x'}));
  assert.deepEqual(metrics,{'items.length':1,'analytics.average_rating':3.5,'analytics.count':12});
});
