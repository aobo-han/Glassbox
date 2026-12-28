// Deliberately limited to the journal of one local, isolated service graph.
// No route, injection point or operation token is accepted from the client.
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {privateRoute,dbSteps,ok,withReplay} from './causality.mjs';
import {signature} from './mesh.mjs';

const site=(role,s)=>s&&{role,file:s.file,line:s.line};
const at=(s,t)=>!!s&&!!t&&s.file===t.file&&s.line===t.line;
const stepsOf=(q,kind)=>q.steps.filter(t=>t.kind===kind);
const barrier=q=>q.data.method==='DELETE'||/\/(?:checkout|pay|payment|send|export|invite|remove|upload|delete|reset|publish)(?:[/?-]|$)/i.test(q.data.path);
const anySideEffects=q=>dbSteps(q).filter(s=>s.kind==='write');
const added=(q,t)=>q.tables[t]===q.before[t]+1;
const ready=(yes,detail)=>{if(!yes)throw Error(detail)};
const plans={
  race:['并发提交与丢响应重试','同一业务意图在写入服务会合，完成写入后再模拟响应失败并重试。','写入服务按操作标记合并并发和重试，缓存仅在当前服务进程内有效。'],
  event:['消息中断与重投','在订阅服务跳过首次消费，检查真实消息的处理情况。','在临时订阅器重新发布一次原事件，并核对同一消息的消费回执。'],
  atomic:['多表写入与跨服务补偿','阻断第二张表的写入，检查本地和远端残留，再解除故障重试。','本地事务回滚；发现同一资源已声明的反向操作时，用它补偿远端数量。']
};
export function resilience(session){
  const p=session.worker.profile;
  if(p?.runtime!=='mesh'||!p.services.every(x=>x.runtime==='node'))return [];
  const choices=[];
  for(const [i,q] of session.journal.slice().sort((a,b)=>a.seq-b.seq).entries()){
    if(i>=48||q.seq!==i+1||barrier(q))break;
    if(!ok(q)||q.data.method!=='POST'||privateRoute(q)||q.tokens.size||!q.data.body)continue;
    const writes=anySideEffects(q);
    const mutation=writes.find(w=>added(q,w.values.表));
    if(!mutation)continue;
    const service=mutation.values.服务,table=mutation.values.表;
    const parent=stepsOf(q,'route').find(t=>t.values.目标服务===service);
    if(!service||!parent||!table?.startsWith(service+'/'))continue;
    const profile=p.services.find(x=>x.name===service);
    const route=stepsOf(q,'handler').findLast(t=>t.values.服务===service&&q.steps.indexOf(t)<q.steps.indexOf(mutation));
    function add(kind,sites,extra={},weight=1){
      const [title,description,repair]=plans[kind];
      const publicPlan={id:kind+'-'+q.seq,kind,seq:q.seq,title,description,service,table,repair,sites:sites.filter(Boolean)};
      choices.push({source:q,publicPlan,weight,service,table,kind,...extra});
    }
    const pub=stepsOf(q,'publish').find(t=>t.values.服务===service);
    const sub=pub&&stepsOf(q,'consume').find(t=>t.values.消息ID===pub.values.消息ID&&t.values.父跨度===pub.values.跨度);
    if(sub&&pub.values.追踪ID===sub.values.追踪ID)
      add('event',[site('业务写入',mutation),site('事件发布',pub),site('订阅处理',sub)],{subscriber:sub.values.服务,pub,sub},20);
    const secondary=writes.find(w=>w.values.服务===service&&w.values.表!==table&&added(q,w.values.表)&&w.values.操作==='INSERT');
    if(secondary&&['postgresql','mysql'].includes(profile?.engine)&&mutation.values.操作==='INSERT'&&
      !q.steps.some(t=>['BEGIN','START TRANSACTION'].includes(t.values?.操作)))
      add('atomic',[site('远端先行写入',writes.find(w=>w.values.服务!==service&&q.steps.indexOf(w)<q.steps.indexOf(mutation))),
        site('首笔写入',mutation),site('故障写入',secondary)],{secondary:secondary.values.表},19);
    // Identical capabilities use the shortest successful prefix so that
    // prior UI traffic doesn't unnecessarily consume the gateway's window.
    if(profile?.engine==='mongodb'&&writes.length===1&&!choices.some(c=>c.kind==='race'&&c.table===table)&&
      ['save','create','insertOne'].includes(mutation.values.操作)&&signature(q.steps))
      add('race',[site('服务调用',parent),site('请求处理',route),site('写入位置',mutation)],{},
        1+stepsOf(q,'receive').length+Object.keys(q.before).filter(k=>q.before[k]>0).length*0.01);
  }
  const sorted=choices.sort((a,b)=>b.weight-a.weight||a.source.seq-b.source.seq);
  return sorted.filter((c,i)=>sorted.findIndex(other=>other.kind===c.kind)===i).slice(0,2);
}

const count=(record,kind)=>stepsOf(record,kind).length;
async function race(ctx,repair){
  const {source,service:target,table}=ctx.plan;
  return withReplay(ctx,async({worker,execute,prior})=>{
    const call=(mode,intent)=>execute(source,false,{target,mode,intent,repair});
    const total=async()=> (await worker.call({method:'STATE',path:'/',headers:{},body:null})).tables[table];
    const pair=randomUUID(),pending=await Promise.allSettled([call('race',pair),call('race',pair)]);
    for(const r of pending)if(r.status==='rejected')throw r.reason;
    const twins=pending.map(r=>r.value);
    const overlap=twins.every(r=>count(r,'overlap')===1&&ok(r.result));
    const traceIds=twins.map(r=>stepsOf(r,'overlap')[0]?.values.追踪ID);
    ready(overlap&&traceIds.every(Boolean)&&traceIds[0]!==traceIds[1],'两个独立请求未在目标服务成功会合。');
    const afterRace=await total();
    const key=randomUUID(),lost=await call('ackLoss',key),afterLost=await total();
    ready(count(lost,'ackLoss')===1&&!ok(lost.result)&&afterLost===afterRace+1,'未核实响应失败前已写入一条记录。');
    const retry=await call('retry',key),afterRetry=await total();
    const independent=await call('independent',randomUUID()),end=await total();
    ready(ok(retry.result)&&ok(independent.result)&&end===afterRetry+1,'重试或独立新操作没有完成。');
    const all=[...twins,lost,retry,independent];
    const matches=all.map(e=>anySideEffects(e).filter(w=>w.values.表===table));
    const loc=anySideEffects(ctx.plan.source).find(w=>w.values.表===table);
    ready(matches.flat().every(s=>s.file===loc.file&&s.line===loc.line)&&matches.flat().length===end-prior[table],
      '实际写入位置或操作次数没有对应到独立回读。');
    const reused=all.reduce((n,e)=>n+count(e,'deduplicate'),0);
    ready(reused===(repair?2:0),'未确认使用修复路径。');
    return {race:afterRace-prior[table],retry:afterRetry-afterRace,independent:end-afterRetry,
      overlap,statuses:all.map(r=>r.result.status),reused,
      writes:[...matches.slice(0,2).map(list=>list.length).sort(),...matches.slice(2).map(list=>list.length)],
      rows:[prior[table],afterRace,afterLost,afterRetry,end]};
  });
}

async function messages(ctx,repair){
  const {source,subscriber:target,table}=ctx.plan;
  return withReplay(ctx,async({execute,prior})=>{
    const rec=await execute(source,false,{target,mode:repair?'redeliver':'dropMessage'});
    ready(ok(rec.result)&&rec.result.tables[table]===prior[table]+1,'消息实验未得到相同的业务写入。');
    const events=rec.steps.filter(s=>s.values?.消息ID);
    const pub=events.find(e=>e.kind==='publish');
    ready(at(pub,ctx.plan.pub)&&pub.values.主题===ctx.plan.pub.values.主题&&
      pub.values.追踪ID===stepsOf(rec,'receive')[0]?.values.追踪ID&&
      events.every(e=>at(e,e===pub?ctx.plan.pub:ctx.plan.sub)&&e.values.主题===pub.values.主题&&
      e.values.消息ID===pub.values.消息ID&&e.values.追踪ID===pub.values.追踪ID&&
      (e===pub||e.values.服务===target&&e.values.父跨度===pub.values.跨度)),'消息与服务请求未能唯一关联。');
    const redelivered=count(rec,'redeliver');
    return {published:count(rec,'publish'),lost:count(rec,'lost')+redelivered,redelivered,
      consumed:count(rec,'consume'),completed:count(rec,'consumed'),failed:count(rec,'messageError'),
      topic:pub.values.主题,linked:true,changes:events.map(e=>({kind:e.kind,file:e.file,line:e.line}))};
  });
}
async function transaction(ctx,repair){
  const {source,service:target,table,secondary}=ctx.plan;
  return withReplay(ctx,async({worker,execute,prior})=>{
    const run=()=>execute(source,false,{target,mode:repair?'transaction':'observe'});
    const {value:attempt,hit}=await worker.db.withBlockedWrite(secondary,'INSERT',run);
    ready(hit&&!ok(attempt.result)&&attempt.result.tables[secondary]===prior[secondary],'未观察到预期的第二笔写入中断。');
    const transactions=q=>q.steps.filter(s=>s.kind==='transaction').map(s=>s.values.操作);
    const failure=transactions(attempt);
    const retry=await run(),success=transactions(retry);
    ready(ok(retry.result)&&retry.result.tables[secondary]===source.tables[secondary],'解除故障后的明细数量与原始记录不一致。');
    const insert=(q,t)=>anySideEffects(q).find(w=>w.values.表===t&&w.values.操作==='INSERT');
    ready(at(insert(attempt,table),insert(source,table))&&[table,secondary].every(t=>at(insert(retry,t),insert(source,t))),
      '故障前或重试时的写入位置不符合原调用。');
    if(repair)ready(failure.includes('ROLLBACK')&&success.includes('COMMIT'),'没有观测到实际事务回滚或重试提交。');
    const counters=Object.keys(prior).filter(k=>!k.startsWith(target+'/')&&k.includes('[')&&
      Number.isFinite(prior[k])&&Number.isFinite(source.tables[k])&&source.tables[k]!==prior[k]);
    const compensation=stepsOf(attempt,'compensate').map(s=>site('反向操作声明',s));
    const remote=anySideEffects(attempt).filter(s=>s.values.服务!==target);
    const restoredAt=remote.findLast(s=>s.values.操作==='UPDATE'&&remote.some(first=>
      first!==s&&first.values.表===s.values.表&&attempt.steps.indexOf(first)<attempt.steps.indexOf(s)));
    if(compensation.length&&counters.length)ready(restoredAt,'没有观察到远端补偿写入。');
    const compensated=compensation.length;
    if(restoredAt&&compensated)compensation.push(site('补偿写入',restoredAt));
    const stock=counters.map(k=>[prior[k],attempt.result.tables[k],retry.result.tables[k]]);
    const restored=counters.every(k=>attempt.result.tables[k]===prior[k]&&retry.result.tables[k]===source.tables[k]);
    return {transaction:failure.at(-1)||'未观察到',remaining:attempt.result.tables[table]-prior[table],
      retryRows:retry.result.tables[table]-prior[table],failure,success,secondary,
      compensation,compensated,stock,restored,
      statuses:[attempt.result.status,retry.result.status]};
  });
}

export function decide(kind,rounds){
  const unknown=detail=>({status:'inconclusive',detail});
  if(rounds.length!==2||!same(rounds[0],rounds[1]))return unknown('两轮观测不同，不能确认修复。');
  const {baseline:a,patched:b}=rounds[0];
  const verified=detail=>({status:'verified',detail});
  if(kind==='race'){
    if([a,b].every(x=>x.overlap&&x.independent===1&&x.statuses.length===5&&x.statuses.every((s,i)=>i===2?s>=400:s>=200&&s<300))&&
        a.race===2&&a.retry===2&&b.race===1&&b.retry===1&&a.reused===0&&b.reused===2&&
        same(a.writes,[1,1,1,1,1])&&same(b.writes,[0,1,1,0,1]))
      return verified('两轮均复现：并发重复送达和响应失败重试各新增两条，修复副本各新增一条；独立新操作仍成功。仅适用于同一操作标记。');
  }else if(kind==='event'){
    if([a,b].every(x=>x.published===1&&x.lost===1&&x.linked&&x.failed===0)&&a.topic&&a.topic===b.topic&&
        a.consumed===0&&a.completed===0&&a.redelivered===0&&b.redelivered===1&&b.consumed===1&&b.completed===1)
      return verified('首次处理被中断后，修复副本重新投递，订阅回调完成一次。未核实外部通知送达。');
  }else if(kind==='atomic'){
    if(a.remaining===1&&a.retryRows===2&&b.remaining===0&&b.retryRows===1&&same(b.failure,['BEGIN','ROLLBACK'])&&same(b.success,['BEGIN','COMMIT'])&&
        a.secondary===b.secondary&&b.restored&&a.stock.length===b.stock.length&&(!a.stock.length||b.compensated&&!a.restored&&a.stock.every(([start,left],i)=>
          Number.isFinite(start)&&Number.isFinite(left)&&start!==left&&b.stock[i][0]===start&&b.stock[i][1]===start&&b.stock[i][2]===left)))
      return verified('第二笔写入中断时，原版首表仍有新增；修复副本回滚，重试后仅保留一条。'+
        (b.compensated?'远端数量经过补偿后恢复到故障前，重试后与正常提交一致。':''));
  }
  return unknown('对照没有满足全部判据，暂不确认修复。');
}

// Identify the first divergence supported by both runs, not an inferred
// location for code which might be missing from the application.
function localize(plan,{baseline:a,patched:b}){
  const {kind,service,table,publicPlan:{sites}}=plan;
  const where=role=>{
    const s=sites.find(s=>s.role===role);
    return s?s.file.split('/').at(-1)+':'+s.line:service;
  };
  if(kind==='race')return where('写入位置')+' 对同一操作执行了两次写入。按操作标记复用结果后，'+table+' 只新增一条。';
  if(kind==='event')return where('事件发布')+' 已发布 '+a.topic+'，中断点在 '+plan.subscriber+' 的 '+where('订阅处理')+
    '。原版在观测窗口内没有后续消费，重投后回调完成 '+b.completed+' 次。';
  return where('故障写入')+' 写入 '+a.secondary+' 失败时，'+where('首笔写入')+' 的新增记录仍在。'+
    (a.stock.length?'远端先行写入 '+where('远端先行写入')+' 也没有撤销；补偿后数量从 '+a.stock[0][1]+' 恢复到 '+b.stock[0][1]+'。':'');
}

export async function runResilience(session,id,helpers){
  if(session.copies.size)throw Error('其他实验正在进行。');
  const plan=resilience(session).find(c=>c.publicPlan.id===id);
  if(!plan)throw Error('实验不在当前会话中。');
  const prefix=session.journal.filter(q=>q.seq<plan.source.seq).sort((a,b)=>a.seq-b.seq);
  const rounds=[],deadline=Date.now()+165000;
  const ctx={session,plan,prefix,...helpers,valid:()=>helpers.valid()&&Date.now()<deadline};
  const run={race,event:messages,atomic:transaction}[plan.kind];
  try{
    for(const inverse of [false,true]){
      ready(ctx.valid(),'实验取消或到达时限。');
      const pair=await Promise.allSettled([run(ctx,inverse),run(ctx,!inverse)]);
      for(const r of pair)if(r.status==='rejected')throw r.reason;
      rounds.push({baseline:pair[+inverse].value,patched:pair[+!inverse].value});
    }
    const comp=rounds[0].patched.compensation||[];
    const verdict=decide(plan.kind,rounds);
    if(verdict.status==='verified')verdict.diagnosis=localize(plan,rounds[0]);
    return {rounds,sites:[...plan.publicPlan.sites,...comp],...verdict};
  }catch(e){
    if(process.env.GLASSBOX_DIAGNOSTICS==='1')
      console.error('Replay failed:',plan.kind,e.name,e.code||e.cause?.code||'',e.stack?.split('\n').find(l=>l.trim().startsWith('at '))?.slice(0,160));
    return {rounds,status:'inconclusive',detail:/^[一-龥]/.test(e.message)?e.message:'独立服务副本未完成。'};
  }
}
