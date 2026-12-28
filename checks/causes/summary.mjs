// Sample-specific expectations are assertions on exported evidence only.
// Neither the explorer nor the server loads this file.
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const dir=new URL('../../reports/',import.meta.url);
const previous=JSON.parse(await readFile(new URL('rules-summary.json',dir),'utf8'));
const upstream=[
  {slug:'causal-med-hospital',repo:'https://github.com/sneha738/Hospital-System',revision:'1fabf14f8935d53a245b888d5ec96196113e6555',fixture:'checks/causes/seed.sql'},
  {slug:'causal-task-mgmt',repo:'https://github.com/minhhung3112/Task-Management-System',revision:'13d982422b0734360c9b77fee9d5bab6398154f6'},
  ...previous.projects.map(({slug,repo,revision})=>({slug,repo,revision}))
];
const total={interactions:0,requests:0,experiments:0,rounds:0,supported:0,unchanged:0,anomaly:0,inconclusive:0};
const projects=[];
for(const project of upstream){
  const {slug}=project;
  const file='causes-'+slug+'.json';
  const data=JSON.parse(await readFile(new URL(file,dir),'utf8'));
  assert(data.passed&&data.strategy==='inference'&&data.evidenceLinks===2,slug);
  for(const e of data.experiments){
    assert.equal(e.rounds.length,2);
    assert.deepEqual(e.rounds[0],e.rounds[1]);
    total.rounds+=2;
    total.experiments++;
    total[e.status]++;
  }
  const get=(kind,variant)=>data.experiments.find(e=>e.kind===kind&&e.variant===variant);
  function effect(e,key){
    assert(e,slug+': missing intervention');
    const found=e.effects.find(f=>f.metric===key);
    assert(found,slug+': missing effect '+key);
    return [found.baseline,found.variant];
  }

  if(slug==='causal-med-hospital'){
    const duplicate=get('collision','repeat');
    assert.equal(duplicate.status,'anomaly');
    assert.deepEqual(effect(duplicate,'同条件独立记录'),[1,2]);
    for(const {baseline:a,variant:b} of duplicate.rounds){
      assert.equal(b.repeated,201);
      assert.equal(b.rows.appointments,a.rows.appointments+1);
      assert.equal(a.status,200);assert.equal(b.status,200);
    }
    assert.deepEqual(effect(data.experiments.find(e=>e.variant==='omit'),'列表长度'),[1,0]);
  }else if(slug==='causal-task-mgmt'){
    const parent=get('parent','omit');
    assert.deepEqual(effect(parent,'HTTP'),[201,403]);
    assert.deepEqual(effect(parent,'子表新增行'),[1,0]);
    assert.deepEqual(effect(get('relation','omit'),'列表长度'),[1,0]);
  }else if(slug==='rule-budget'){
    assert.deepEqual(effect(get('guard','omit'),'HTTP'),[200,400]);
  }else if(slug==='rule-smartedu'){
    for(const table of ['marks','attendance']){
      const e=data.experiments.find(e=>e.sourceTable===table&&e.kind==='effect');
      assert(e&&e.target.endsWith('/notifications'));
      const [before,after]=effect(e,'列表长度');
      assert.equal(before-after,1);
    }
  }else if(slug==='rule-dining'){
    assert.deepEqual(effect(get('relation','value'),'data.restaurants.average_rating'),[1,5]);
    assert.deepEqual(effect(get('relation','omit'),'data.reviews.length'),[1,0]);
  }
  total.interactions+=data.interactions;total.requests+=data.requests;
  projects.push({...project,file,interactions:data.interactions,requests:data.requests,
    findings:data.experiments.map(({source,target,status,intervention,effects})=>({source,target,status,intervention,effects}))});
}
await writeFile(new URL('causes-summary.json',dir),JSON.stringify({total,projects},null,2)+'\n');
console.log(total);
