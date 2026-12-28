// Upstream-specific expectations live only in this offline acceptance step.
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const dir=new URL('../../reports/',import.meta.url);
const load=async file=>JSON.parse(await readFile(new URL(file,dir),'utf8'));
const earlier=await load('causes-summary.json');
const cases=[
  {slug:'cycle-inventory',repo:'https://github.com/Dhanush0766/inventory',revision:'92ddd6c562f04aa3e1389c993782de2214003980',fixture:'checks/cycles/inventory.mjs'},
  ...earlier.projects.filter(p=>p.slug!=='rule-budget').map(({slug,repo,revision,fixture})=>({slug,repo,revision,fixture}))
];
const total={projects:0,interactions:0,requests:0,chains:0,rounds:0,copies:0,hits:0,retries:0,links:0,consistent:0,anomaly:0};
const projects=[];
for(const project of cases){
  const {slug}=project,file='cycles-'+slug+'.json';
  const {findings,interactions,requests,strategy,links}=await load(file);
  assert.equal(strategy,slug==='cycle-inventory'?'workflow':'inference');
  assert.equal(findings.length,1);
  const [c]=findings;
  assert.equal(c.chain.length,links);
  assert.equal(c.rounds.length,2);
  assert.deepEqual(c.rounds[0],c.rounds[1]);
  const {arms}=c.rounds[0];
  assert.deepEqual(arms.map(a=>a.mask),['00','10','01','11']);
  const [n,a,b,ab]=arms;
  const get=fn=>arms.map(fn);
  const state=(x,t,k)=>x.observed.db[t].states['status='+k]||0;
  const entry=x=>x.steps.at(-2);
  const hits=c.rounds.flatMap(r=>r.arms).filter(x=>entry(x).blocked);
  assert.equal(hits.length,slug==='rule-dining'?0:4);
  for(const x of hits){
    assert.equal(entry(x).status,500);
    assert.equal(x.recovery.observed.status,200);
  }
  assert.equal(c.status,['cycle-inventory','rule-smartedu'].includes(slug)?'anomaly':'consistent');
  if(slug==='cycle-inventory'){
    assert.equal(c.kind,'counter');
    const quantity=x=>x.db.products.counters['目标记录 · quantity'];
    const stock=x=>quantity(x.observed);
    assert.deepEqual(get(stock),[2,0,2,0]);
    assert.deepEqual(get(x=>x.observed.db.inventory_transactions.rows),[2,1,1,0]);
    assert.deepEqual(get(x=>x.observed.query.列表长度),[2,1,1,0]);
    assert.deepEqual([b,ab].map(x=>x.recovery.status),[200,400]);
    assert.deepEqual([b,ab].map(x=>quantity(x.recovery.observed)),[0,0]);
    assert.deepEqual([b,ab].map(x=>x.before.products.counters['目标记录 · quantity']),[4,2]);
  }else if(slug==='rule-smartedu'){
    assert.equal(c.kind,'prior');
    assert.deepEqual(get(x=>x.observed.query.列表长度),[1,2,0,1]);
    for(const [control,failed] of [[n,b],[a,ab]]){
      const db=failed.observed.db;
      assert.equal(db.marks.rows,failed.before.marks.rows+1);
      assert.equal(db.notifications.rows,failed.before.notifications.rows);
      assert.equal(failed.recovery.observed.db.marks.rows,control.observed.db.marks.rows+1);
    }
  }else if(slug==='causal-task-mgmt'){
    assert.equal(c.kind,'phase');
    assert.deepEqual(get(x=>state(x,'tasks','done')),[1,1,0,0]);
    assert.equal(state(b,'tasks','inprogress'),1);
    assert.equal(state(ab,'tasks','todo'),1);
    assert(arms.every(x=>x.observed.db.tasks.links.project_id===1&&x.observed.db.projects.rows===1));
    assert.deepEqual(get(x=>x.observed.visible),[{done:1},{done:1},{inprogress:1},{todo:1}]);
  }else if(slug==='causal-med-hospital'){
    assert.equal(c.kind,'repeat');
    assert.deepEqual(get(x=>state(x,'appointments','pending')),[0,1,1,2]);
    assert.deepEqual(get(x=>state(x,'appointments','cancelled')),[1,1,0,0]);
    for(const x of arms){
      const {links,rows}=x.observed.db.appointments;
      assert.equal(links.patient_id,rows);
      assert.equal(links.doctor_id,rows);
      assert.equal(x.observed.query.列表长度,rows);
    }
  }else if(slug==='rule-dining'){
    assert.equal(c.kind,'value');
    assert.deepEqual(get(x=>x.observed.query['data.restaurants.average_rating']),[1,5,1,5]);
    assert.deepEqual(get(x=>x.observed.query['data.reviews.length']),[1,1,2,2]);
    assert.deepEqual(get(x=>x.observed.db.reviews.links.restaurant_id),[1,1,2,2]);
  }
  if(c.status==='consistent'&&hits.length){
    assert.deepEqual(b.recovery.observed,n.observed);
    assert.deepEqual(ab.recovery.observed,a.observed);
  }
  total.projects++;total.interactions+=interactions;total.requests+=requests;
  total.links+=links;total.chains++;total.rounds+=2;total.copies+=8;
  total.hits+=hits.length;total.retries+=hits.filter(x=>x.recovery).length;total[c.status]++;
  projects.push({...project,file,strategy,interactions,requests,links,chain:c.chain,status:c.status,
    conditions:[c.conditionA,c.conditionB],interaction:c.interaction,
    outcomes:arms.map(({mask,steps,metrics,issues})=>({mask,http:steps.map(q=>q.status),metrics,issues}))});
}
assert.equal(total.projects,5);
await writeFile(new URL('cycles-summary.json',dir),JSON.stringify({total,projects},null,2)+'\n');
console.log(total);
