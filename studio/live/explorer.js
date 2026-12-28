// Local, bounded exploratory policy. No project IDs, selectors or API routes.
import {business} from './business.js';
import {coverage} from './coverage.js';
import {inference} from './inference.js';
const register=/sign\s*up|register|create (?:an? )?account|注册/i;
const login=/sign\s*in|log\s*in|登录/i;
const logout=/log\s*out|sign\s*out|退出登录/i;
const creating=/create|new\b|add\b|publish|post |创建|新建|添加|发布/i;
const editing=/edit|update|save|修改|编辑|保存|更新/i;
const avoid=/remove|delete|destroy|purge|clear|verify|forgot|reset|password|pay\b|checkout|buy\b|send|invite|share|oauth|download|upload|import|export|取消订单|删除|清空|支付|发送|授权|重置/i;
const good=q=>q.status>=200&&q.status<300;
const rejected=q=>q.status>=400&&q.status<600;
const same=(a,b)=>a.method===b.method&&a.path===b.path;

function observe(run){
  const requests=[];
  for(const [index,s] of run.steps.entries()){
    if(s.place!=='浏览器'||s.kind!=='request')continue;
    const seq=s.values.请求序号;
    const steps=run.steps.filter(t=>t.values?.请求序号===seq);
    const received=steps.filter(t=>t.kind==='receive'||t.kind==='consume');
    const single=!received.length&&steps.some(t=>t.place==='服务器');
    const services=single?['应用后端']:received.map(t=>t.values.服务);
    const hops=received.map(t=>{
      const v=t.values,parent=received.find(p=>p.values.跨度===v.父跨度);
      return {service:v.服务,parent:parent?.values.服务,span:v.跨度,parentSpan:v.父跨度,
        ...(t.kind==='consume'?{topic:v.主题}: {})};
    });
    const reply=steps.find(t=>t.place==='浏览器'&&t.kind==='response');
    const db=steps.filter(t=>t.place==='数据库'&&t.kind!=='snapshot').map(t=>{
      const v=t.values;
      const read=steps.find(r=>r.kind==='snapshot'&&r.values.表===v.表&&r.values.服务===v.服务);
      return {service:v.服务||(single?'应用后端':undefined),engine:v.引擎,table:v.表||v.集合,op:v.操作,kind:t.kind,
        before:read?.values.之前,after:read?.values.之后,relationships:read?.values.外键关联};
    });
    requests.push({index,seq,method:s.values.方法,path:s.values.路径,status:reply?.values.状态,shape:reply?.values.响应结构,services,hops,db,
      sent:s.values.提交字段吻合,echoed:reply?.values.返回字段吻合,
      role:reply?.values.返回角色,resourceState:reply?.values.业务状态,ref:reply?.values.记录代号,links:reply?.values.关联代号?.split(',')||[],
      traceId:received[0]?.values.追踪ID,returned:steps.filter(t=>t.kind==='response'&&t.values?.目标服务).map(t=>t.values.状态)});
  }
  return requests;
}
function category(item,requests){
  const text=item.label;
  if(register.test(text)||login.test(text)||logout.test(text)||item.auth)return '账号与身份';
  const noun=requests.find(q=>q.method!=='GET')||requests[0];
  const key=noun?.path?.split('/').filter(x=>x&&!/^(api|v\d+|[0-9a-f]{16,}|\d+)$/i.test(x))[0];
  if(key)return key.slice(0,40);
  return item.form?'表单操作':'页面导航';
}
export function observedAction(run,item,mode){
  const requests=observe(run);
  const dom=run.steps.find(s=>s.kind==='dom');
  return {id:run.id,runId:run.id,label:item.label,group:category(item,requests),requests,
    pageChanged:!!dom&&dom.values.之前!==dom.values.之后,mode};
}
function matches(a,b){
  const graph=q=>q.hops.map(h=>[h.service,q.hops.findIndex(p=>p.span===h.parentSpan)]);
  return same(a,b)&&a.status===b.status&&a.shape===b.shape&&JSON.stringify(a.services)===JSON.stringify(b.services)&&
    JSON.stringify(graph(a))===JSON.stringify(graph(b))&&
    JSON.stringify(a.returned)===JSON.stringify(b.returned)&&
    JSON.stringify(a.db.map(x=>[x.service,x.op,x.table]))===JSON.stringify(b.db.map(x=>[x.service,x.op,x.table]));
}
export function explorer({rpc,notify,demo,repeat,causal,switchPortal,portals,sources,personas,version,assessment}){
  const trail=[];
  const state={phase:'idle',message:'等待探索',actions:[],discovered:[]};
  const ledger=coverage(version);
  const planner=business({state,demo,portals,sources,personas,ledger});
  const rules=inference(assessment,state,planner.hasWorkflow,avoid);
  const windows=Object.entries(sources).filter(([f])=>f.startsWith('server/')&&/rate.?limit/i.test(f))
    .map(([,src])=>({size:+src.match(/\brateLimit\s*=\s*(\d+)\s*;/)?.[1],seconds:+src.match(/\bwindowSize\s*=\s*(\d+)\s*;/)?.[1]}))
    .filter(w=>w.size>=5&&w.size<=100&&w.seconds>0&&w.seconds<=90);
  const arrivals=[];
  const seen=new Set(),controls=new Set(),boundaries=new Set();
  let active=false,stopped=false,pending,registered=false,signed=false,duplicate=false,started=0;
  let currentGroup='',lastWrite='';
  function update(message){
    state.message=message;
    notify(structuredClone(state));
  }
  function decide(scene){
    const ranked=[];
    for(const item of scene.items){
      const {label:t,form,auth,nav,key}=item;
      if(avoid.test(t))continue;
      if(!controls.has(t)){controls.add(t);state.discovered.push(t)}
      const signup=register.test(t);
      const signin=login.test(t);
      if(auth&&editing.test(t)&&!signup&&!signin)continue;
      if(item.blocked)continue;
      let score=0,mode='normal';
      const prior=seen.has(key);
      if(signup){
        if(duplicate||(!registered&&prior))continue;
        if(registered)mode='duplicate';
        score=form?110:99;
      }else if(signin||auth){
        if(prior||signed||auth&&!registered&&!demo)continue;
        score=form?98:70;
      }else if(logout.test(t)){
        if(!signed||prior||!registered)continue;
        score=79;
      }else if(form&&creating.test(t)&&item.shortable&&!boundaries.has(key)&&!state.plan.goals.some(g=>g.id==='private')){
        mode='short';score=106;
      }else if(prior)continue;
      else if(form&&editing.test(t)){score=100;mode='edit'}
      else if(form&&creating.test(t))score=102;
      else if(/refresh|reload|刷新/i.test(t))score=lastWrite?93:34;
      else if(/toggle status|切换状态/i.test(t))score=83;
      else if(/edit|编辑/i.test(t))score=nav?42:86;
      else if(/view|detail|查看|详情/i.test(t))score=nav?40:89;
      else if(creating.test(t))score=95;
      else if(/all |list|列表/i.test(t))score=lastWrite?92:61;
      else if(/menu|account|person|菜单|个人/i.test(t))score=78;
      else if(/profile|cart|continue shopping|购物车/i.test(t))score=35;
      else if(/search|filter|搜索|筛选/i.test(t))score=53;
      else if(nav||/overview|dashboard|users|home|profile|catalog|概览|首页/i.test(t))score=44;
      else if(/^(back( to .*)?|arrowback|cancel|close|返回|取消|关闭)$/i.test(t))score=12;
      if(score>0){
        const revisit=state.plan.goals.some(g=>g.carried&&g.status!=='done'&&(
          g.id==='signup'&&signup||g.id==='access'&&signin||
          g.id.startsWith('edit:')&&editing.test(t)||g.id.startsWith('read:')&&/refresh|list|刷新|列表/i.test(t)));
        ranked.push({item,mode,score:score+(revisit?20:0)});
      }
    }
    if(pending){
      const item=scene.items.find(i=>i.key===pending.item.key);
      if(item)return {...pending,item};
      // A validation failure can close a form. Re-enter it via the same
      // visible navigation control once before giving up on that repeat.
      if(pending.entry&&!pending.reopened){
        const open=scene.items.find(i=>i.key===pending.entry);
        pending.reopened=true;
        if(open)return {item:open,mode:'reopen'};
      }
      pending=undefined;
    }
    return ranked.filter(p=>!seen.has(p.mode+':'+p.item.key)).sort((a,b)=>b.score-a.score)[0];
  }
  function record(run,plan){
    const {item,mode,retry}=plan;
    const action=observedAction(run,item,mode);
    const {requests}=action;
    for(const q of requests)arrivals.push(Date.now());
    const dom=run.steps.find(s=>s.kind==='dom');
    state.actions.push(action);
    action.control=item.key;
    planner.observe(action,plan);
    rules.observe(action,plan,dom?.values);
    if(plan.test?.probe)return;
    if(logout.test(item.label)){
      signed=false;
      for(const k of seen)if(/:(?:sign ?in|login|登录):/i.test(k))seen.delete(k);
    }
    const fail=requests.find(rejected);
    const success=requests.find(q=>good(q)&&q.method!=='GET');
    if(success){
      lastWrite=item.key;
      if((registered&&signed&&!duplicate&&!item.auth)||login.test(item.label)){
        for(const k of seen)if(/:(?:person|menu|account|个人|菜单):/i.test(k))seen.delete(k);
      }
      if(register.test(item.label)){registered=true;signed=true}
      if(login.test(item.label))signed=true;
      if(logout.test(item.label))signed=false;
    }
    if(mode==='duplicate'&&item.form&&requests.length)duplicate=true;
    if(mode==='short'&&success)seen.add(item.key);
    if(mode==='reopen')return;
    if(retry){
      const verified=fail&&matches(retry.req,fail)&&fail.seq!==retry.req.seq&&(!fail.traceId||fail.traceId!==retry.req.traceId);
      retry.action.issue.repeatId=run.id;
      retry.action.issue.repeated=!!verified;
      pending=undefined;
    }else if(fail?.method==='GET'&&fail.status>=500){
      const previous=state.actions.find(a=>a!==action&&a.role===action.role&&a.issue?.type==='server'&&
        a.requests.some(q=>q.seq!==fail.seq&&matches(q,fail)&&(!q.traceId||q.traceId!==fail.traceId)));
      if(previous){
        if(!previous.issue.verified)Object.assign(previous.issue,{verified:true,repeatId:run.id,
          detail:fail.method+' '+fail.path+' 在两次独立操作中返回 '+fail.status+'，角色、调用路径和数据库操作匹配。没有成功对照，根因未判定。'});
      }else action.issue={type:'server',title:'服务异常 · HTTP '+fail.status,verified:false,detail:'已保留失败响应。等待同一角色从业务流程重新进入。'};
    }else if(fail){
      action.issue={title:(mode==='short'?'短输入':mode==='duplicate'?'重复注册':'异常响应')+' · HTTP '+fail.status,verified:false,detail:'已记录一次，等待复测与成功对照。'};
      // A failing follow-up GET must not replay a successful mutation.
      if(item.form&&!success&&fail.method!=='GET'&&fail.status!==429&&(!item.auth||mode==='duplicate'))pending={item,mode,retry:{action,req:fail},entry:currentGroup};
      if(mode==='short'&&currentGroup){seen.delete(currentGroup);seen.delete('normal:'+currentGroup)}
    }
    for(const a of state.actions.filter(a=>a.issue?.repeated&&!a.issue.verified)){
      const bad=a.requests.find(rejected);
      const control=state.actions.find(c=>c!==a&&c.requests.some(q=>same(q,bad)&&good(q)));
      const ok=control?.requests.find(q=>same(q,bad)&&good(q));
      a.issue.verified=!!ok;
      a.issue.controlId=control?.runId;
      a.issue.detail=bad.method+' '+bad.path+' 两次均返回 '+bad.status+'，服务路径和数据库操作一致。'+
        (ok?'同一入口正常提交返回 '+ok.status+'。':'未取得正常对照。')+
        (bad.db.some(d=>d.kind==='write')?'已捕获写操作，需结合回读判断。':'未采集到写入。');
    }
  }
  async function verifyFault(action,fault){
    const req=action.requests.at(-1);
    const evidence=req?req.method+' '+req.path+' 返回 HTTP '+req.status+(req.shape?'（'+req.shape+'）':'')+'。':'';
    action.issue={type:'script',title:'页面脚本异常 · '+fault.title,verified:false,detail:evidence+'正在独立会话复测。'};
    update('捕获页面异常，正在全新环境复测…');
    try{
      const run=await repeat(trail,()=>!stopped&&state.phase==='running');
      const requests=observe(run);
      const repeated=run.steps.find(s=>s.kind==='fault'&&s.title===fault.title&&s.file===fault.file&&s.line===fault.line);
      const ok=repeated&&requests.length===action.requests.length&&requests.every((r,i)=>
        matches(r,action.requests[i])&&r.shape===action.requests[i].shape);
      state.actions.push({id:run.id,runId:run.id,group:action.group,label:'独立复测 · '+action.label,
        mode:'replica',requests,pageChanged:false,faultIndex:run.steps.findIndex(s=>s.kind==='fault')});
      Object.assign(action.issue,{verified:!!ok,repeatId:run.id,detail:evidence+(ok?
        '独立副本从首次加载重新操作，同一位置再次出现 '+fault.title+'。':'独立副本未复现相同的请求与脚本异常。')});
    }catch(e){
      action.issue.detail=evidence+(e.stage?'独立副本第 '+e.stage+' 步'+e.message:'独立副本未就绪或已中断')+'，暂不判定。';
    }
  }
  let testing;
  async function investigate(){
    const live=()=>state.phase==='running'&&!stopped;
    const lookup=seq=>state.actions.find(a=>a.requests.some(q=>q.seq===seq));
    testing=new AbortController();
    if(live())try{
      state.resilience??=[];
      for(const candidate of await causal(null,testing.signal,'mesh')){
        if(!live())break;
        const a=lookup(candidate.seq);
        if(!a||state.resilience.some(e=>e.id===candidate.id&&e.rounds?.length===2))continue;
        const item={...candidate,runId:a.runId,rounds:[],status:'running'};
        state.resilience=state.resilience.filter(e=>e.id!==item.id).concat(item);
        update('微服务验证 · '+item.title);
        try{Object.assign(item,await causal(item.id,testing.signal,'mesh'))}
        catch{item.status='inconclusive';item.detail='副本运行中断。'}
        if(live())update('已完成对照 · '+item.title);
      }
    }catch{if(live())state.resilienceError='无法取得微服务候选。'}
    try{
      if(!live())return;
      state.cycles??=[];
      for(const candidate of await causal(null,testing.signal,true)){
        if(!live())break;
        if(state.cycles.some(c=>c.id===candidate.id&&c.rounds?.length===2))continue;
        const chain=candidate.chain.map(h=>{
          const a=lookup(h.seq);
          if(a)return {...h,runId:a.runId,label:h.role==='重新查询'?'核对下游结果':a.label};
        });
        if(chain.some(h=>!h))continue;
        const item={...candidate,chain,status:'running',rounds:[]};
        state.cycles=state.cycles.filter(c=>c.id!==item.id).concat(item);
        update('四组条件对照 · '+candidate.title);
        try{Object.assign(item,await causal(item.id,testing.signal,true))}
        catch{item.status='inconclusive';item.detail=live()?'独立副本未完成。':'组合实验已中断。'}
        if(live())update('已核对多步操作与关联状态');
      }
    }catch{if(live())state.cycleError='无法获取多步实验候选。'}
    try{
      if(!live())return;
      const candidates=await causal(null,testing.signal);
      state.experiments??=[];
      for(const candidate of candidates){
        if(!live())break;
        if(state.experiments.some(e=>e.id===candidate.id&&e.rounds?.length===2))continue;
        const a=lookup(candidate.sourceSeq),b=lookup(candidate.targetSeq);
        if(!a||!b)continue;
        const read=b.requests.find(r=>r.seq===candidate.targetSeq);
        const item={...candidate,status:'running',sourceRunId:a.runId,targetRunId:b.runId,
          sourceLabel:a.label,targetLabel:read.method+' '+read.path,rounds:[],effects:[]};
        state.experiments=state.experiments.filter(e=>e.id!==item.id).concat(item);
        update('隔离对照 · '+candidate.hypothesis);
        try{
          Object.assign(item,await causal(item.id,testing.signal));
        }catch{
          item.status='inconclusive';item.detail=live()?'隔离副本未完成。':'实验中断。';
        }
        if(live())update('已比较 '+state.experiments.length+' 个业务前置条件');
      }
    }catch{if(live())state.experimentError='无法读取本次会话的实验候选。'}
    finally{testing=null}
  }
  async function start(){
    if(stopped||state.phase==='done')return;
    if(active){
      if(state.phase==='paused'){state.phase='running';update('正在继续探索…')}
      return;
    }
    active=true;state.phase='running';started=Date.now();
    try{
      update('正在识别页面入口…');
      while(!stopped&&state.phase==='running'&&state.actions.length<56&&Date.now()-started<210000){
        const delay=Math.max(0,...windows.map(({size,seconds})=>(arrivals.at(-(size-2))||0)+seconds*1000+250-Date.now()));
        if(delay>0){
          update('等待服务限流窗口 · '+Math.ceil(delay/1000)+' 秒');
          await new Promise(ok=>setTimeout(ok,Math.min(1000,delay)));
          continue;
        }
        const snapshot=await rpc('scene');
        if(snapshot.busy){await new Promise(ok=>setTimeout(ok,180));continue}
        if(registered&&snapshot.scene.items.some(i=>login.test(i.label))&&!snapshot.scene.items.some(i=>logout.test(i.label)))signed=false;
        const fallback=decide(snapshot.scene);
        const plan=planner.next(snapshot.scene,rules.next(snapshot.scene,fallback));
        if(!plan||state.phase!=='running'||stopped)break;
        if(plan.switchTo!=null){
          update(plan.intent);
          await switchPortal(plan.switchTo);
          planner.switch(plan.switchTo);
          continue;
        }
        const {item,mode}=plan;
        update((plan.retry?'复测 · ':mode==='short'?'边界输入 · ':mode==='duplicate'?'重复提交 · ':'探索 · ')+item.label);
        const input={key:item.key,mode,test:plan.test,useDemo:plan.useDemo??(demo&&!registered),persona:plan.persona,actor:plan.actor||0,portal:planner.portal};
        const result=await rpc('act',input);
        if(result.busy)continue;
        if(mode!=='short'&&mode!=='reopen')seen.add(item.key);
        if(mode==='short')boundaries.add(item.key);
        seen.add(mode+':'+item.key);
        if(!item.form&&mode!=='reopen')currentGroup=item.key;
        if(!result.clicked&&!result.run.steps.some(s=>s.kind==='request')){pending=undefined;continue}
        record(result.run,plan);
        const action=state.actions.at(-1);
        trail.push({input,requests:action.requests});
        const fault=result.run.steps.find(s=>s.kind==='fault');
        if(fault){
          action.faultIndex=result.run.steps.indexOf(fault);
          if(fault.title==='外部邮件依赖未就绪'){
            action.issue={type:'dependency',title:fault.title,verified:false,detail:'当前环境没有配置外部邮件服务。已保留页面报错，继续核对本地业务写入。'};
          }else{
            await verifyFault(action,fault);
            break;
          }
        }
        update(state.phase==='paused'?'已暂停，可以手动操作':'已观察 '+state.actions.length+' 次交互');
        await new Promise(ok=>setTimeout(ok,130));
      }
      if(causal&&!stopped&&state.phase==='running'&&!state.actions.some(a=>a.issue?.type==='script'))await investigate();
      if(state.phase==='running'&&!stopped){
        state.phase='done';
        const broken=state.actions.some(a=>a.issue?.type==='script');
        planner.finish();
        update(broken?'已记录页面异常，停止继续点击':state.actions.length>=56||Date.now()-started>=210000?'达到本轮探索上限':'当前页面暂无新的可执行操作');
      }
    }catch(e){
      if(!stopped){state.phase='error';update(e.message)}
    }finally{active=false}
  }
  return {start,passive(run){
    if(stopped||!['idle','running'].includes(state.phase)||!run.steps.some(s=>s.kind==='request'))return;
    const label=state.actions.length?'页面自动请求':'首次加载';
    record(run,{item:{label},mode:'page'});
  },pause(){
    if(!stopped&&state.phase==='running'){state.phase='paused';testing?.abort();update('已暂停，当前请求结束后交还操作')}
  },stop(){stopped=true;testing?.abort()}};
}
