// Derive interventions only from this session's completed application calls.
// The browser can choose a proposed pair, never supply a synthetic API request.
import {signature} from './mesh.mjs';

const ok=r=>r.status>=200&&r.status<300;
const write=r=>['POST','PATCH','PUT'].includes(r.data.method);
const pathOf=r=>r.data.path.split('?')[0];
const privateRoute=r=>/(?:^|\/)(?:auth|login|logout|register|signup|signin|session|oauth|password|tokens?|reset|send|invite|checkout|payment|pay|upload|export|delete|remove)(?:\/|$)/i.test(pathOf(r));
const dbSteps=r=>r.steps.filter(t=>t.place==='数据库'&&t.kind!=='snapshot'&&t.values?.表);
const tables=r=>new Set(dbSteps(r).map(t=>t.values.表));
const writes=r=>[...new Set(dbSteps(r).filter(t=>t.kind==='write').map(t=>t.values.表))];
const unique=s=>[...new Set(s)];
const canon=s=>String(s).toLowerCase().replace(/[^a-z0-9]/g,'');
const uuid=/^(?:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|[\da-f]{24})$/i;
const safeKey=k=>/^[a-z][a-z_]{0,39}$/i.test(k)&&!/pass|token|secret|phone|email|key|account|card|address|cookie|hash|salary|ssn|pin|income|postal|bank|birth/i.test(k);
const counts=/count|average|^avg|total|^size$|^results$|^sum$|^quantity$|^stock$|^remaining$|^capacity$|^balance$|^rating$|^available$|^percent(age)?$|^score$|^amount(Cents|Dollars)?$/i;
const equal=(a,b)=>JSON.stringify(Object.entries(a||{}).sort())===JSON.stringify(Object.entries(b||{}).sort());
const diffKeys=(a,b)=>unique([...Object.keys(a),...Object.keys(b)]).filter(k=>a[k]!==b[k]);

// Only aggregates and collection sizes are retained for analysis. UUIDs stay
// in the private replay journal and are bound by location, never by array order.
export function evidence(body){
  const metrics={},bindings=new Map();
  let subject;
  function visit(x,path,depth){
    if(depth>4||Object.keys(metrics).length>=32)return;
    if(Array.isArray(x)){metrics[path?path+'.length':'列表长度']=x.length;return}
    if(!x||typeof x!=='object')return;
    for(const [k,v] of Object.entries(x).slice(0,48)){
      if(k!=='_id'&&!safeKey(k))continue;
      const name=path?path+'.'+k:k;
      if(/^(?:id|_id)$/i.test(k)&&typeof v==='string'&&uuid.test(v))bindings.set(name,v);
      else if(typeof v==='object'&&v!==null)visit(v,name,depth+1);
      else if(counts.test(k)&&v!=null&&/^-?\d{1,10}(?:\.\d{1,8})?$/.test(String(v)))metrics[name]=Number(v);
    }
  }
  try{
    const obj=JSON.parse(body);
    visit(obj,'',0);
    const actor=obj?.user??obj?.data?.user??obj;
    if(actor&&typeof actor==='object'&&(typeof actor.role==='string'||typeof actor.email==='string')){
      // Compared in the private replay journal only, never sent to the atlas.
      subject=JSON.stringify([actor.role,actor.email,actor.username]);
    }
  }catch{}
  return {metrics,bindings,subject};
}

// A date, a time and one or more declared foreign keys define a candidate
// collision, not a uniqueness rule. Repeat only this captured, successful
// local creation and look for two distinct rows carrying the same tuple.
function collision(s,source,table){
  if(source.data.method!=='POST'||source.tables[table]!==source.before[table]+1)return;
  const columns=s.catalog?.find(t=>t.name===table)?.columns;
  if(!columns)return;
  let body;
  try{body=JSON.parse(source.data.body)}catch{return}
  if(!body||typeof body!=='object')return;
  const keys=Object.keys(body);
  const fields=columns.map(col=>({...col,key:keys.find(k=>canon(k)===canon(col.name))})).filter(c=>c.key);
  const date=fields.find(c=>c.type==='date'&&/^\d{4}-\d\d-\d\d$/.test(body[c.key]));
  const time=fields.find(c=>/^time\b/.test(c.type)&&/^\d\d:\d\d(?::\d\d)?$/.test(body[c.key]));
  const refs=fields.filter(c=>c.references&&/^[\w-]{1,48}$/.test(String(body[c.key]??'')));
  const primary=columns.filter(c=>c.primary);
  if(!date||!time||!refs.length||primary.length!==1)return;
  const tuple=[date,time,...refs];
  return {fields:tuple.map(c=>c.name),measure(raw){
    const read=(obj,name)=>Object.entries(obj).find(([k])=>canon(k)===canon(name))?.[1];
    let rows;
    try{const obj=JSON.parse(raw);rows=Array.isArray(obj)?obj:obj?.items??obj?.data}catch{return}
    if(!Array.isArray(rows)||rows.length>1000)return;
    const ids=new Set();
    for(const row of rows){
      if(!row||typeof row!=='object')continue;
      const same=tuple.every(c=>{
        const val=String(read(row,c.name));
        return c===time?val.replace(/^(\d\d:\d\d):00$/,'$1')===String(body[c.key]).replace(/^(\d\d:\d\d):00$/,'$1'):val===String(body[c.key]);
      });
      const id=read(row,primary[0].name);
      if(same&&id!=null)ids.add(String(id));
    }
    return ids.size;
  }};
}

function numericAlternative(journal,source){
  const parse=r=>{try{return JSON.parse(r.data.body)}catch{return null}};
  const a=parse(source);
  if(!a||Array.isArray(a)||typeof a!=='object')return;
  for(const other of journal){
    if(source===other||!ok(other)||other.data.path!==source.data.path||other.data.method!==source.data.method||
      other.data.portal!==source.data.portal||other.data.headers.authorization!==source.data.headers.authorization)continue;
    const b=parse(other);
    if(!b||typeof b!=='object')continue;
    const changed=unique([...Object.keys(a),...Object.keys(b)]).filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k]));
    if(changed.length!==1)continue;
    const [k]=changed;
    if(!safeKey(k)||!/rating|score|percent|rank|quantity|count|duration|weight|level/i.test(k)||/id$|role|permission|admin|access|scope|user|status|login|owner|code/i.test(k))continue;
    const numeric=v=>typeof v==='number'||typeof v==='string'&&/^\d{1,5}(?:\.\d{1,4})?$/.test(v);
    if(![a[k],b[k]].every(v=>numeric(v)&&v>=0&&v<=10000)||Number(a[k])===Number(b[k]))continue;
    if(typeof a[k]!==typeof b[k])continue;
    return {field:k,normal:Number(a[k]),alternate:Number(b[k]),sample:other};
  }
}

// A matching GET can be observed before the mutation. Reissue it at the
// checkpoint in BOTH copies, even when the UI does not refresh its view.
export function propose(s){
  // Automatic replay is limited to workers with isolated outbound sockets.
  const profile=s.worker.profile;
  if(profile?.runtime!=='node'&&!(profile?.runtime==='mesh'&&profile.services.every(p=>p.runtime==='node')))return [];
  const journal=s.journal.slice().sort((a,b)=>a.seq-b.seq);
  if(journal[0]?.seq!==1)return [];
  const candidates=[];
  for(const [i,source] of journal.entries()){
    if(source.seq!==i+1||i>=64)break;
    if(source.data.method==='DELETE'||/\/(?:send|invite|checkout|payment|pay|upload|export|delete|remove|reset|unsubscribe|publish)(?:[/?-]|$)/i.test(source.data.path))break;
    if(!write(source)||!ok(source)||privateRoute(source)||source.tokens.size)continue;
    const outputs=writes(source);
    if(!outputs.length)continue;
    const replacement=numericAlternative(journal,source);
    const previous=journal.slice(0,i).findLastIndex(q=>privateRoute(q)&&q.data.method!=='GET');
    const prefix=journal.slice(previous+1,i);
    const following=[];
    for(const r of journal.slice(i+1)){
      if(r.data.method!=='GET'){
        // Probe only an actual child submission from a previously empty
        // parent table, with no other mutation or principal change in between.
        if(source.data.method==='POST'&&outputs.length===1&&source.before[outputs[0]]===0&&
          source.tables[outputs[0]]===1&&r.data.method==='POST'&&ok(r)&&!privateRoute(r)&&!r.tokens.size&&
          source.data.portal===r.data.portal&&equal(source.tables,r.before)){
          const rel=s.relations?.find(g=>g.parent===outputs[0]&&writes(r).includes(g.table)&&
            r.tables[g.table]===r.before[g.table]+1&&r.steps.some(step=>step.kind==='snapshot'&&step.values.表===g.table&&
              step.values.外键关联?.split(',').includes([g.field,g.parent,0,1].join(':'))));
          if(rel)candidates.push({source,target:r,child:rel.table,score:130,family:rel.table+':parent',publicPlan:{
            id:source.seq+'-'+r.seq+'-parent',sourceSeq:source.seq,targetSeq:r.seq,sourceTable:rel.parent,targetTable:rel.table,
            hypothesis:'创建 '+rel.table+' 是否依赖先建立 '+rel.parent+'？',kind:'parent',variant:'omit',
            reason:rel.table+'.'+rel.field+' 引用 '+rel.parent+'，首次实际写入的关联数从 0 增至 1。',
            intervention:'在创建父记录前分叉；仅改变是否创建父记录，再提交同一条子记录。',reads:[...tables(r)],writes:outputs}});
        }
        break;
      }
      following.push(r);
    }
    const seen=new Set();
    for(const target of [...following,...prefix.slice().reverse()]){
      if(target.data.method!=='GET'||target.data.portal!==source.data.portal||privateRoute(target)||
        writes(target).length||!equal(target.before,target.tables)||seen.has(target.data.path))continue;
      const read=tables(target);
      const overlap=outputs.filter(t=>read.has(t));
      if(!overlap.length)continue;
      seen.add(target.data.path);
      const was=prefix.findLast(q=>q.data.method==='GET'&&q.data.path===target.data.path);
      const recovery=ok(target)&&was&&[400,409,422].includes(was.status);
      const guard=s.guards?.find(g=>g.endpoint===pathOf(target)&&overlap.includes(g.table));
      const fk=s.relations?.find(g=>overlap.includes(g.table)&&read.has(g.parent));
      const side=outputs.length>1&&!read.has(outputs[0]);
      const joined=read.size>1;
      const after=target.seq>source.seq;
      const sourceTable=outputs[0];
      const distinct=pathOf(source).replace(/\/$/,'')!==pathOf(target).replace(/\/$/,'');
      const aggregate=Object.keys(target.metrics).some(k=>!k.endsWith('.length')&&k!=='列表长度');
      const slot=after&&read.has(sourceTable)?collision(s,source,sourceTable):undefined;
      if(!slot&&!recovery&&!guard&&!fk&&!side&&!joined&&!(distinct&&aggregate))continue;
      if(!ok(target)&&!guard)continue;
      const score=guard?100:recovery?90:side?80:fk?75:joined?64:50;
      const tag=guard?'guard':side?'effect':fk?'relation':recovery?'recovery':'derived';
      const basis=guard?'源码在 '+guard.file+':'+guard.line+' 判断 '+guard.table+'.'+guard.field+' 是否缺失。':
        side?'同一请求写入 '+outputs.join('、')+'；下游单独读取 '+overlap.join('、')+'。':
        fk?fk.table+'.'+fk.field+' 引用 '+fk.parent+'，读取涉及关联表。':
        recovery?'同一路径此前返回 '+was.status+'，写入后恢复。':'写入与后续查询共享 '+overlap.join('、')+'。';
      if(slot)candidates.push({source,target,slot,score:120,family:sourceTable+':repeat',publicPlan:{
        id:source.seq+'-'+target.seq+'-repeat',sourceSeq:source.seq,targetSeq:target.seq,sourceTable,
        hypothesis:'同一关联对象和时段能否重复登记？',reason:'表结构与提交内容共同指向 '+slot.fields.join('、')+'。唯一性是待验证假设。',
        kind:'collision',variant:'repeat',reads:[...read],writes:outputs,intervention:'同一临时身份、同一内容，比较只提交一次与连续提交两次。'}});
      for(const change of [null,...(replacement&&aggregate&&distinct?[replacement]:[])]){
        const variant=change?'value':'omit';
        const hypothesis=change?'改变 '+change.field+' 会影响下游汇总吗？':
          guard?'缺少 '+guard.field+' 时，下游读取会被拒绝吗？':
          side?'写入 '+sourceTable+' 是否会改变 '+overlap[0]+' 列表？':
          '省略 '+sourceTable+' 的写入会改变关联查询结果吗？';
        const publicPlan={id:[source.seq,target.seq,variant].join('-'),sourceSeq:source.seq,targetSeq:target.seq,sourceTable,
          hypothesis,reason:basis,kind:tag,variant,reads:[...read],writes:outputs,
          intervention:change?'仅替换已实际提交的 '+change.field+'：'+change.normal+' → '+change.alternate:'仅省略第 '+source.seq+' 次请求；保留下游读取',
          ...(change?{sampleSeq:change.sample.seq}:{}),...(guard?{expectedRejection:guard.rejectCode}:{})};
        candidates.push({source,target,change,publicPlan,score:score+(after?3:0)+(aggregate?2:0)+(change?4:0),family:sourceTable+':'+variant});
      }
    }
  }
  const selected=[];
  for(const c of candidates.sort((a,b)=>b.score-a.score||a.source.seq-b.source.seq)){
    if(selected.some(p=>p.family===c.family))continue;
    selected.push(c);
    if(selected.length===2)break;
  }
  return selected;
}

function rebind(data,aliases,tokens){
  const out=structuredClone(data);
  for(const k in out.headers){
    const m=out.headers[k].match(/^((?:Bearer|Token|JWT)\s+)?(\S+)$/i);
    if(m&&tokens.has(m[2]))out.headers[k]=(m[1]||'')+tokens.get(m[2]);
  }
  out.path=out.path.replace(/[a-f0-9-]{24,36}/ig,id=>aliases.get(id)||id);
  if(out.body&&aliases.size){
    try{
      let edited=false;
      const value=JSON.parse(out.body,(key,v)=>{
        if(/id$/i.test(key)&&aliases.has(v)){edited=true;return aliases.get(v)}
        return v;
      });
      if(edited)out.body=JSON.stringify(value);
    }catch{/* Non-JSON submissions are replayed byte-for-byte. */}
  }
  return out;
}

function sqlShape(steps){
  return JSON.stringify(dbSteps({steps}).map(t=>[t.kind,t.values.服务,t.values.表,t.values.操作,t.file,t.line]));
}
function compareRecord(original,r,steps,mesh){
  const trace=mesh?signature(original.steps):'single';
  const observed=evidence(r.body);
  const mismatch=!trace||mesh&&signature(steps)!==trace?'服务路径':r.status!==original.status?'HTTP 状态':
    !equal(original.before,r.before)?'请求前数据库状态':!equal(original.tables,r.tables)?'请求后数据库状态':
    sqlShape(original.steps)!==sqlShape(steps)?'数据库调用路径':original.subject!==observed.subject?'返回身份':
    !equal(original.metrics,observed.metrics)?'响应指标':'';
  if(mismatch)throw Error('第 '+original.seq+' 次请求未能复现原始'+mismatch+'。');
}

// Shared replay boundary. Each arm owns its worker, token bindings and database.
export {ok,write,privateRoute,dbSteps,tables,writes,compareRecord,equal,numericAlternative};
export async function withReplay(ctx,run){
  const {session:s,plan,prefix,workerFor,sourceStep,responseTokens,valid}=ctx;
  const {source,change}=plan;
  const worker=workerFor(s.slug);
  s.copies.add(worker);
  try{
    const mesh=worker.profile?.runtime==='mesh';
    if(JSON.stringify((await worker.ready).sources)!==s.snapshot)throw Error('项目版本已变化，停止对照。');
    const aliases=new Map(),tokens=new Map();
    // A listening port need not mean an asynchronous migration has finished.
    // Wait for the actual initial observation, without creating any data.
    const start=Date.now();
    while(valid()){
      const state=await worker.call({method:'STATE',path:'/',headers:{},body:null});
      if(equal(state.tables,(prefix[0]||source).before))break;
      if(Date.now()-start>6500)throw Error('初始数据库未能恢复至原会话的观测状态。');
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    async function execute(item,different=false,probe){
      if(!valid())throw Error('实验已取消或达到本轮时限。');
      const steps=[];
      const input=rebind(different?{...item.data,body:change.sample.data.body}:item.data,aliases,tokens);
      const record=t=>{if(steps.length<160)steps.push(sourceStep(t,item.seq))};
      // Only private, server-generated trials may bypass the UI request queue.
      const result=probe?await worker.exchange(input,record,probe):await worker.call(input,record);
      return {result,steps};
    }
    for(const item of prefix){
      const {result,steps}=await execute(item);
      compareRecord(item,result,steps,mesh);
      if(item.tokens.size)for(const [path,value] of responseTokens(result.body)){
        if(item.tokens.has(path))tokens.set(item.tokens.get(path),value);
      }
      if(ok(item)&&write(item)){
        const {bindings}=evidence(result.body);
        for(const [key,value] of item.bindings)if(bindings.has(key))aliases.set(value,bindings.get(key));
      }
    }
    const prior=(await worker.call({method:'STATE',path:'/',headers:{},body:null})).tables;
    if(!equal(prior,source.before))throw Error('改变条件前，两份数据库的观测值不一致。');
    return await run({worker,execute,prior,mesh});
  }finally{
    try{await worker.close()}finally{s.copies.delete(worker)}
  }
}

async function branch(ctx,variant){
  const {plan}=ctx,{source,target,change}=plan;
  return withReplay(ctx,async({execute,prior,mesh})=>{
    let after=prior,performed=null;
    let repeated;
    if(!variant||change||plan.slot){
      const replace=variant&&!!change;
      const {result,steps}=await execute(source,replace);
      if(!replace)compareRecord(source,result,steps,mesh);
      else if(result.status!==source.status||!equal(result.before,prior)||!equal(result.tables,source.tables)||
          sqlShape(steps)!==sqlShape(source.steps))throw Error('单字段替换后未保持同一写入路径和数据库规模。');
      after=result.tables;performed=result.status;
      if(variant&&plan.slot){
        const second=await execute(source);
        if(!equal(second.result.before,after))throw Error('重复前数据库状态已变化。');
        repeated=second.result.status;
        after=second.result.tables;
      }
    }
    const {result,steps}=await execute(target);
    if(!equal(after,result.before))throw Error('下游操作前数据库状态发生漂移。');
    if(!plan.child&&(!equal(result.before,result.tables)||writes({steps}).length))throw Error('目标请求不是稳定的只读观察点。');
    if(!variant&&target.seq>source.seq)compareRecord(target,result,steps,mesh);
    const parentLookup=plan.child&&variant&&result.status===403&&dbSteps({steps}).some(t=>
      t.kind==='query'&&t.values.表===plan.publicPlan.sourceTable&&dbSteps(target).some(b=>b.file===t.file&&b.line===t.line&&b.values.表===t.values.表));
    if([401,403,429].includes(result.status)&&!parentLookup||result.status<200||result.status>=300&&result.status<400)
      throw Error('角色、限流或重定向影响了对照。');
    const {metrics}=evidence(result.body);
    if(plan.child){
      if(![result.before[plan.child],result.tables[plan.child]].every(Number.isFinite))throw Error('缺少子表独立回读。');
      metrics.子表新增行=result.tables[plan.child]-result.before[plan.child];
    }
    if(plan.slot){
      const matching=plan.slot.measure(result.body);
      if(matching==null)throw Error('下游列表无法核对记录身份。');
      metrics.同条件独立记录=matching;
    }
    return {status:result.status,metrics,performed,repeated,reads:[...tables({steps})].sort(),
      rows:Object.fromEntries(writes(source).map(t=>[t,after[t]]).filter(([,v])=>Number.isFinite(v)))};
  });
}

// Classify differences only in the independently reissued downstream read.
// A change in row count at the intervention alone is never sufficient.
export function conclude(plan,rounds){
  const unknown=detail=>({status:'inconclusive',detail,effects:[]});
  if(rounds.length!==2||JSON.stringify(rounds[0])!==JSON.stringify(rounds[1]))
    return unknown('两轮的响应或回读结果不一致，暂不判定。');
  const {baseline:a,variant:b}=rounds[0];
  const effects=[];
  if(a.status!==b.status)effects.push({metric:'HTTP',baseline:a.status,variant:b.status});
  if(!ok(a))return unknown('基准组没有成功读取下游结果。');
  if(plan.kind==='parent'){
    const count=a.metrics.子表新增行,other=b.metrics.子表新增行;
    if(count!==1||a.rows[plan.sourceTable]!==1||b.rows[plan.sourceTable]!==0)return unknown('父子记录基准不稳定。');
    effects.push({metric:'子表新增行',baseline:count,variant:other});
    if(other===0&&[400,403,404,409,422].includes(b.status))
      return {status:'supported',effects,detail:'父记录存在时子表新增一行。仅移除父记录创建步骤后，同一提交被拒绝，子表未增行。'};
    if(other>0||b.status>=500)
      return {status:'anomaly',effects,detail:other>0?'缺少父记录时子表仍有新增，需核对是否转换了关联字段。':'缺少父记录时两轮均出现服务错误。'};
    return unknown('无法从下游响应和子表变化判断依赖。');
  }
  if(plan.kind==='collision'){
    const before=a.metrics.同条件独立记录,after=b.metrics.同条件独立记录,t=plan.sourceTable;
    if(!ok(b)||before!==1||![a.rows[t],b.rows[t]].every(Number.isFinite))return unknown('无法核对完整的初始记录及下游列表。');
    effects.push({metric:'同条件独立记录',baseline:before,variant:after});
    if(b.repeated>=200&&b.repeated<300&&after===2&&b.rows[t]===a.rows[t]+1)
      return {status:'anomaly',effects,detail:'两轮重复提交均新增一行，下游均读到两个不同主键、同一关联对象与时段的记录。存在重复登记风险，是否允许仍取决于业务约定。'};
    if(after===1&&b.rows[t]===a.rows[t]&&[400,409,422].includes(b.repeated))
      return {status:'supported',effects,detail:'重复提交均被拒绝，数据库及目标列表没有增加记录。'};
    return unknown('重试结果不足以判定是否存在重复登记。');
  }
  const shared=Object.keys(a.metrics).filter(k=>Object.hasOwn(b.metrics,k));
  for(const k of shared)if(a.metrics[k]!==b.metrics[k])effects.push({metric:k,baseline:a.metrics[k],variant:b.metrics[k]});
  const missing=diffKeys(a.metrics,b.metrics).some(k=>!shared.includes(k));
  if(!effects.length&&(missing||!shared.length||JSON.stringify(a.reads)!==JSON.stringify(b.reads)))
    return unknown('缺少可比较的共同响应指标，不能仅凭 HTTP 状态判断无影响。');
  if(b.status>=500)return {status:'anomaly',effects,detail:'改变前置条件后，下游两轮均出现服务错误。已复现触发条件，根因未定位。'};
  if(!ok(b)&&!plan.expectedRejection&&plan.kind!=='recovery')return unknown('未预期的下游拒绝响应，需排除其他业务条件。');
  if(plan.expectedRejection&&b.status!==plan.expectedRejection)
    return unknown('结果与源码中的拒绝分支不一致，尚不能排除字段已有默认值或其他校验。');
  if(!effects.length)return {status:'unchanged',effects,detail:'两轮中共同观察的响应指标均未改变。结论仅限本次条件与可见指标。'};
  return {status:'supported',effects,detail:'两轮独立副本结果一致。相同的前序操作和下游读取，仅改变所列前置条件。'};
}

export async function experiment(session,id,helpers){
  if(session.copies.size)throw Error('另一组对照尚未结束。');
  const plan=propose(session).find(p=>p.publicPlan.id===id);
  if(!plan)throw Error('本次操作记录不足或候选已更新。');
  const prefix=session.journal.filter(q=>q.seq<plan.source.seq).sort((a,b)=>a.seq-b.seq);
  const rounds=[],deadline=Date.now()+65000;
  try{
    const ctx={session,plan,prefix,...helpers,valid:()=>helpers.valid()&&Date.now()<deadline};
    for(const flip of [false,true]){
      if(!ctx.valid())throw Error('实验暂停。');
      const outcomes=await Promise.allSettled([branch(ctx,flip),branch(ctx,!flip)]);
      const failed=outcomes.find(o=>o.status==='rejected');
      if(failed)throw failed.reason;
      rounds.push({baseline:outcomes[+flip].value,variant:outcomes[+!flip].value});
    }
    return {rounds,...conclude(plan.publicPlan,rounds)};
  }catch(err){
    return {rounds,status:'inconclusive',effects:[],detail:/^[一-龥]/.test(err.message)?err.message:'独立副本未能复现当前会话。'};
  }
}
