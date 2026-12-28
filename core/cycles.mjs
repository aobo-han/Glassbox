// Learn closed loops from the successful calls captured by this session.
// A client can only select a plan id; no supplied routes, table names or SQL.
import {withReplay,compareRecord,evidence,dbSteps,writes,tables,ok,write,privateRoute,equal,propose} from './causality.mjs';
import {isDeepStrictEqual as same} from 'node:util';

const unique=a=>[...new Set(a)];
const read=q=>q.data.method==='GET'&&ok(q)&&!privateRoute(q)&&!writes(q).length&&equal(q.before,q.tables);
// A read-only view may be public even when mutation requires a signed-in user.
// Preserve the original GET headers, never carry a credential across requests.
const grant=(a,b)=>a.data.portal===b.data.portal&&
  (a.data.headers.authorization===b.data.headers.authorization||read(a)&&!a.data.headers.authorization);
const op=(q,t,operation)=>dbSteps(q).some(d=>d.kind==='write'&&d.values.表===t&&d.values.操作===operation);
const added=(q,t)=>op(q,t,'INSERT')&&q.tables[t]===q.before[t]+1;
const changed=q=>{try{
  const obj=JSON.parse(q.data.body);
  return Object.keys(obj).some(k=>/^(?:\w+_)?(?:status|state|phase)$/i.test(k)&&typeof obj[k]==='string');
}catch{return false}};
const forbid=q=>!['GET','POST','PATCH','PUT'].includes(q.data.method)||
  /\/(?:checkout|payment|pay|send|invite|delete|remove|publish|upload|export|unsubscribe|reset)(?:[/?-]|$)/i.test(q.data.path);
const entry=(q,role,table)=>({seq:q.seq,role,table});
const labels={phase:'跳过中间状态',repeat:'额外提交一次相同的创建请求',prior:'预先写入一笔相同记录'};

export function cycles(s){
  if(s.worker.profile?.runtime!=='node'||!s.worker.db?.withBlockedWrite||!s.worker.db?.observe)return [];
  const list=s.journal.slice().sort((a,b)=>a.seq-b.seq), journal=[];
  for(const q of list){
    if(q.seq!==journal.length+1||journal.length>=96||forbid(q))break;
    journal.push(q);
  }
  const options=[];

  function offer(kind,source,middle,action,target,table,fault,watch,score,change){
    const operation=kind==='phase'||kind==='repeat'?'UPDATE':'INSERT';
    const conditional=kind==='value';
    const prior=kind==='prior';
    const chain=[entry(source,prior?'预置':'建立',table)];
    if(middle)chain.push(entry(middle,'中间状态',table));
    chain.push(entry(action,prior?'联动写入':conditional?'再次提交':'状态更新',fault),entry(target,'重新查询',[...tables(target)].filter(t=>watch.includes(t)).join(' · ')));
    const reason=(prior?'一次提交依次写入 '+table+' 和 '+fault+'，下游单独查询 '+fault+'。':
      conditional?'同一实体存在两次只改变一个数值的成功提交，详情包含关联汇总。':
      '创建后，原页面对同一记录发起状态更新。')+
      (target.seq<action.seq?' 四组均在执行后复用较早的查询。':'')+
      (conditional?'':' 故障解除后，对命中的失败步骤重试一次。');
    const publicPlan={id:'cycle-'+source.seq+'-'+action.seq+'-'+target.seq+'-'+kind,kind,chain,
      title:prior?table+' → '+fault+'：联动写入是否完整？':conditional?table+'：重复提交对汇总有什么影响？':
        table+'：状态中断后能否恢复？',reason,
      conditionA:conditional?'将 '+change.field+' 从 '+change.normal+' 改成 '+change.alternate:labels[kind],
      conditionB:conditional?'再提交一次相同记录':'中断 '+fault+' 的 '+operation,watch};
    if(kind==='counter'){
      publicPlan.title=table+' → '+fault+'：数量和流水能否同步？';
      publicPlan.reason='同一条记录先后有两次方向相反的数量变化，两次都写入关联流水。中断第二次流水写入，核对数量、关联和重试结果。';
      publicPlan.conditionA='省略第一次数量调整';
      chain[0].role='首次调整';chain[1].role='反向调整';
    }
    const option={kind,source,middle,action,target,table,fault,operation,watch,publicPlan,score,change};
    options.push(option);
    return option;
  }
  for(const [i,source] of journal.entries()){
    if(source.data.method!=='POST'||privateRoute(source)||!ok(source)||source.tokens.size)continue;
    const [table,second]=writes(source);
    if(!table||!added(source,table))continue;
    const linked=s.relations?.filter(f=>f.table===table&&Object.hasOwn(source.tables,f.parent)).map(f=>f.parent)||[];
    const before=[];
    for(const q of journal.slice(0,i).reverse()){
      if(privateRoute(q)||!grant(q,source))break;
      if(read(q))before.push(q);
    }
    const after=[];
    for(const q of journal.slice(i+1)){
      if(privateRoute(q)||!grant(q,source)||q.tokens.size)break;
      if(write(q)&&(!['PUT','PATCH'].includes(q.data.method)||!ok(q)||!changed(q)||!op(q,table,'UPDATE')))break;
      if(!write(q)&&!read(q))break;
      after.push(q);
    }
    const observations=[...after.filter(read),...before];
    if(second&&added(source,second)){
      const target=observations.find(t=>tables(t).has(second)&&!tables(t).has(table)&&Object.keys(t.metrics).length);
      if(target)offer('prior',source,null,source,target,table,second,unique([...writes(source),...linked]).slice(0,6),100);
    }
    const edits=after.filter(write);
    const first=edits[0],last=edits[1]||first;
    if(!last||!linked.length||source.before[table]!==0||
      first.data.path!==last.data.path||first.data.method!==last.data.method)continue;
    const target=observations.find(t=>t.seq>last.seq&&tables(t).has(table))||observations.find(t=>tables(t).has(table));
    if(!target||!Object.keys(target.metrics).length)continue;
    // Only replay a transition on an unambiguous, newly created singleton.
    const kind=first!==last?'phase':'repeat';
    const watch=unique([table,...writes(last),...linked]).slice(0,6);
    offer(kind,source,first===last?null:first,last,target,table,table,watch,kind==='phase'?140:125);
  }
  // Detect a matched pair of opposite mutations against the *same* bounded
  // row counter. The ledger relation and direction come from actual writes.
  for(const [i,source] of journal.entries()){
    if(source.data.method!=='POST'||privateRoute(source)||!ok(source)||source.tokens.size)continue;
    const [parent,ledger]=writes(source);
    if(!ledger||!op(source,parent,'UPDATE')||!added(source,ledger))continue;
    const link=s.relations?.find(f=>f.table===ledger&&f.parent===parent);
    if(!link)continue;
    const measured=Object.keys(source.before).filter(k=>k.startsWith(parent+'[')&&
      Number.isSafeInteger(source.before[k])&&Number.isSafeInteger(source.tables[k])&&source.before[k]!==source.tables[k]);
    if(measured.length!==1)continue;
    const key=measured[0],inc=source.tables[key]-source.before[key];
    const rest=journal.slice(i+1),idx=rest.findIndex(q=>!read(q)),action=rest[idx];
    if(!action||action.data.method!=='POST'||privateRoute(action)||!ok(action)||action.tokens.size||
      !grant(action,source)||!op(action,parent,'UPDATE')||!added(action,ledger)||action.data.path===source.data.path||
      action.before[key]!==source.tables[key]||inc*(action.tables[key]-action.before[key])>=0)continue;
    if(rest.slice(0,idx).some(q=>!grant(q,source)))continue;
    const reads=[];
    for(const q of rest.slice(idx+1)){
      if(!read(q)||!grant(q,source))break;
      reads.push(q);
    }
    const target=reads.find(q=>tables(q).has(ledger)&&'列表长度' in q.metrics);
    if(!target)continue;
    const info=offer('counter',source,null,action,target,parent,ledger,[parent,ledger],180);
    info.key=key;
    info.link=link.field;
    info.field=key.split('.').at(-1);
  }
  // Negative control: an already observed numeric substitution crossed with
  // the number of submissions. Do not invent an out-of-range value.
  for(const p of propose(s)){
    const {source,target,change}=p;
    if(!change||!journal.includes(source)||!journal.includes(target)||!journal.includes(change.sample)||
      !grant(source,target)||source.data.method!=='POST')continue;
    const [table]=writes(source);
    if(!added(source,table))continue;
    const fk=s.relations?.find(f=>f.table===table&&tables(target).has(f.parent));
    if(fk)offer('value',source,null,source,target,table,table,[table,fk.parent],65,change).link=fk.field;
  }
  return options.sort((a,b)=>b.score-a.score||a.source.seq-b.source.seq).slice(0,1);
}

function readState(raw){
  let data;
  try{data=JSON.parse(raw)}catch{return {}}
  const rows=Array.isArray(data)?data:data?.items??data?.data;
  if(!Array.isArray(rows)||rows.length>500)return {};
  const out={};
  for(const row of rows){
    const state=String(row?.status??row?.state??'').toLowerCase();
    if(!/^(pending|accepted|cancelled|canceled|completed|todo|inprogress|done|processing|confirmed|delivered|returned|shipped|approved|rejected)$/.test(state))continue;
    out[state]=(out[state]||0)+1;
  }
  return out;
}
function project(db,table){
  const data={};
  for(const [key,t] of Object.entries(db)){
    data[key+' 行数']=t.rows;
    for(const [k,v] of Object.entries(t.states))data[key+'.'+k]=v;
    for(const [k,v] of Object.entries(t.counters))data[k.startsWith('目标记录')?k:key+'.'+k+' 合计']=v;
  }
  for(const [name,t] of Object.entries(db))for(const [k,v] of Object.entries(t.links))data[name+'.'+k+' 关联']=v;
  return data;
}
function mismatch(plan,observation){
  const {db,visible}=observation, record=db[plan.table];
  if(!Object.keys(visible).length)return false;
  // Scope an exact comparison to a complete view of one known table.
  const states=Object.fromEntries(Object.entries(record.states).filter(([k])=>/^(status|state)=/.test(k)).map(([k,v])=>[k.split('=')[1],v]));
  const count=o=>Object.values(o).reduce((a,b)=>a+b,0);
  return count(states)===record.rows&&count(visible)===record.rows&&!same(states,visible);
}
const step=(q,r,blocked=false)=>({seq:q.seq,status:r?.status??null,blocked});
const diff=(a,b)=>unique([...Object.keys(a),...Object.keys(b)]).filter(k=>a[k]!==b[k]);
const arm=async(ctx,mask)=>withReplay(ctx,async({worker,execute,prior})=>{
  const {plan}=ctx,{source,middle,action,target,table,fault,kind,watch}=plan;
  const a=mask[0]==='1',b=mask[1]==='1',steps=[],issues=[];
  const value=kind==='value',pre=kind==='prior';
  let previous=prior;
  async function send(q,exact=false,replace=false){
    const {result:r,steps:trace}=await execute(q,replace);
    if(!equal(r.before,previous))throw Error('操作之间的数据库观测不连续。');
    previous=r.tables;
    if(exact)compareRecord(q,r,trace,false);
    if(!Number.isInteger(r.status)||r.status<200||r.status>=300&&r.status<400||[401,403,429].includes(r.status))
      throw Error('身份、重定向或限流影响了这组实验。');
    return r;
  }
  async function measure(){
    const r=await send(target);
    if(!ok(r)||!equal(r.before,r.tables))throw Error('下游查询失败或改变了数据。');
    const db=await worker.db.observe(watch);
    if(plan.key)db[table].counters['目标记录 · '+plan.field]=r.tables[plan.key];
    return {db,visible:readState(r.body),query:evidence(r.body).metrics,status:r.status};
  }
  const start=await worker.db.observe(watch);
  if(plan.key)start[table].counters['目标记录 · '+plan.field]=prior[plan.key];
  if(kind==='counter'?!a:!pre||a){
    const r=await send(source,!value||!a,value&&a);
    if(!ok(r)||kind!=='counter'&&r.tables[table]!==r.before[table]+1)throw Error('未成功建立实验前置记录。');
    steps.push(step(source,r));
  }else steps.push(step(source));
  if(middle)steps.push(step(middle,a?null:await send(middle,true)));
  if(kind==='repeat'&&a){
    const r=await send(source);
    if(!ok(r)||r.tables[table]!==r.before[table]+1)throw Error('重复条件没有新增记录。');
    steps[0].extraStatus=r.status;
  }
  const before=await worker.db.observe(watch);
  if(plan.key)before[table].counters['目标记录 · '+plan.field]=previous[plan.key];
  let hit=false,result;
  if(!value&&b){
    const probe=await worker.db.withBlockedWrite(fault,plan.operation,()=>send(action));
    result=probe.value;hit=probe.hit;
  }else if(!value||b)result=await send(action,!a&&!b,value&&a);
  steps.push(step(action,result,hit));
  const observed=await measure();
  steps.push(step(target,observed));
  const {db}=observed;
  if(plan.key&&![start,before,db].every(item=>Number.isSafeInteger(item[table].counters['目标记录 · '+plan.field])))
    throw Error('无法核对目标记录的数值。');
  const changed=diff(project(before,table),project(db,table));
  if(hit&&changed.length)issues.push('写入中断后仍有变化：'+changed.slice(0,4).join('、'));
  if(hit&&ok(result))issues.push('写入已被中断，服务仍返回成功。');
  if(mismatch(plan,observed))issues.push('查询返回的状态分布与数据库不一致。');
  let recovery;
  if(hit&&!ok(result)){
    const retry=await send(action);
    recovery={status:retry.status,observed:await measure()};
    if(mismatch(plan,recovery.observed))issues.push('重试后状态与查询不一致。');
  }
  const metrics=project(db,table);
  for(const [k,v] of Object.entries(observed.query))metrics['回读 · '+k]=v;
  if(recovery){
    metrics['重试 HTTP']=recovery.status;
    for(const [k,v] of Object.entries(project(recovery.observed.db,table)))if(metrics[k]!==v)metrics['重试 · '+k]=v;
  }
  return {mask,steps,metrics,issues,start,before,observed,recovery,
    note:hit?'故障实际命中，原响应 HTTP '+result.status+(recovery?'；解除后重试 HTTP '+recovery.status:''):
      !value&&b?'未到达预定故障点。':'本组未注入故障。'};
});

// Compare the two matched pairs, not B vs a global baseline: A can itself
// change the number or states of the rows present at the failure point.
export function judge(plan,rounds){
  const unknown=detail=>({status:'inconclusive',detail});
  if(rounds.length!==2||!same(rounds[0],rounds[1]))return unknown('两轮状态或响应不同，不能归因。');
  const {kind,table,fault}=plan,{arms}=rounds[0];
  const [normal,altered,broken,both]=arms;
  if(arms.length!==4||arms.some((x,i)=>x.mask!==['00','10','01','11'][i]||!same(x.start,normal.start)))
    return unknown('四组前序状态不一致。');
  const at=x=>x.steps.at(-2);
  const value=kind==='value';
  if(!value&&same(normal.before,altered.before))return unknown('改变 A 后，未测得不同的前置状态。');
  for(const [control,test] of [[normal,broken],[altered,both]]){
    if(!same(control.before,test.before))return unknown('相同前置条件下，执行前的状态不一致。');
    if(value){
      if(!ok(at(test))||test.observed.db[table].rows!==control.observed.db[table].rows+1)
        return unknown('重复提交未形成可比样本。');
      const count=x=>x.observed.db[table].links[plan.link];
      if(count(test)!==count(control)+1)return unknown('缺少能对应到父记录的新增关联。');
      continue;
    }
    if(!ok(at(control))||!at(test).blocked)return unknown('前置条件未成立，或未到达要中断的写入。');
    if(same(control.before[fault],control.observed.db[fault]))return unknown('正常写入未产生可度量的状态变化。');
    if(kind==='counter'&&control.observed.db[fault].links[plan.link]!==control.before[fault].links[plan.link]+1)
      return unknown('正常组未形成可核对的关联流水。');
    if(!ok(at(test))&&!test.recovery)return unknown('未取得故障解除后的重试证据。');
    if(!same(test.before,test.observed.db)&&!test.issues.length)test.issues.push('中断后存在未回退的关联变化。');
    if(test.recovery&&(!ok(test.recovery)||!same(test.recovery.observed,control.observed))){
      const t=test.recovery.observed.db[table],n=control.observed.db[table];
      test.issues.push(t.rows>n.rows?'重试后 '+table+' 比同条件正常组多 '+(t.rows-n.rows)+' 行。':'重试后未恢复到同条件正常组的观测结果。');
    }
  }
  const interaction=interactionOf(plan,arms);
  const failure=arms.some(x=>x.issues.length);
  const detail=failure?'两轮均复现差异。故障由实验在临时库触发，需结合业务约定判断是否允许部分成功。':
    value?'两轮均核对了回读值、记录增量和关联数。':'两轮中断后观测值均保持原状；解除故障并重试，与相同前置条件的正常组一致。';
  for(const [i,x] of arms.entries())rounds[1].arms[i].issues=[...x.issues];
  return {status:failure?'anomaly':'consistent',detail,interaction};
}
function interactionOf(plan,arms){
  const [n,a,b,ab]=arms, {table,fault,kind}=plan;
  if(b.recovery&&ab.recovery&&ok(b.recovery)!==ok(ab.recovery))
    return '条件 A 改变了故障后的恢复结果：仅改变 B 时重试返回 '+b.recovery.status+'，同时改变 A 和 B 时返回 '+ab.recovery.status+'。';
  const focus=kind==='value'?Object.keys(n.observed.query).find(k=>a.observed.query[k]!==n.observed.query[k]):undefined;
  if(focus){
    const values=arms.map(x=>x.observed.query[focus]);
    if(values.every(Number.isFinite))return '改变 A 对 '+focus+' 的影响：提交一次 '+(values[1]-values[0])+'，提交两次 '+(values[3]-values[2])+'。';
  }
  const diffs=arms.map(x=>project(x.observed.db,table));
  const variables=unique(diffs.flatMap(Object.keys)).filter(k=>k.startsWith(fault+'.')||k===fault+' 行数');
  const changes=variables.map(k=>{
    const [x,y,z,w]=diffs.map(d=>d[k]??0);
    return {k,normal:z-x,altered:w-y};
  });
  const d=changes.find(c=>c.normal!==c.altered)||changes.find(c=>c.normal||c.altered);
  if(!d)return '在共同指标中未观察到组合引起的额外变化。';
  const signed=v=>v>0?'+'+v:String(v);
  return d.k+'：B 的影响在原条件下为 '+signed(d.normal)+'，改变 A 后为 '+signed(d.altered)+'。'+
    (d.normal!==d.altered?'两个前置条件存在交互。':'这项指标未观察到额外交互。');
}

export async function runCycle(session,id,helpers){
  if(session.copies.size)throw Error('其他实验正在进行。');
  const plan=cycles(session).find(p=>p.publicPlan.id===id);
  if(!plan)throw Error('实验已过期。');
  const prefix=session.journal.filter(q=>q.seq<plan.source.seq).sort((a,b)=>a.seq-b.seq);
  const deadline=Date.now()+145000;
  const ctx={session,plan,prefix,...helpers,valid:()=>helpers.valid()&&Date.now()<deadline};
  const rounds=[];
  try{
    const masks=['00','10','01','11'];
    for(const order of [masks,[...masks].reverse()]){
      const arms=[];
      for(let i=0;i<4;i+=2){
        if(!ctx.valid())throw Error('组合实验已暂停或达到时限。');
        const results=await Promise.allSettled(order.slice(i,i+2).map(mask=>arm(ctx,mask)));
        for(const result of results){
          if(result.status==='rejected')throw result.reason;
          arms.push(result.value);
        }
      }
      rounds.push({arms:masks.map(mask=>arms.find(a=>a.mask===mask))});
    }
    return {rounds,...judge(plan,rounds)};
  }catch(e){
    return {rounds,status:'inconclusive',detail:/^[一-龥]/.test(e.message)?e.message:'副本未完成，无法核对数据库状态。'};
  }
}
