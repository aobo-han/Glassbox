// A goal is a hypothesis until a live action supplies its evidence. The
// capability index never calls a route; only rendered controls can be chosen.
import {lending} from './loans.js';
const success=q=>q.status>=200&&q.status<300;
const write=q=>success(q)&&q.db.some(d=>d.kind==='write');
const signin=/log\s*in|sign\s*in|登录/i;
const signup=/sign\s*up|register|create account|注册/i;
const logout=/log\s*out|sign\s*out|退出登录/i;
const create=/\b(new|create|add)\b|新建|添加|创建/i;
const review=/^(verify|approve|通过|批准|审核)$/i;
const set=new Set(['page','replica']);
export function business({sources,portals,demo,state,personas,ledger}){
  const ui=Object.entries(sources).filter(([file])=>!file.startsWith('server/')).map(([,code])=>code).join('\n');
  const has=re=>re.test(ui);
  const handoff=demo&&portals.length>1&&has(/assign(?:ed)?\s*to|assigntask|分配给/i)&&has(/verif(?:y|ication)|审批/i);
  const admin=Math.max(0,portals.findIndex(x=>/admin|manager|管理/i.test(x)));
  const member=portals.findIndex((x,i)=>i!==admin&&/user|client|staff|member|employee|用户/i.test(x));
  const crew=member>=0?member:admin===0?1:0;
  const goals=new Map(),attempts=new Map(),known=new Map(),edges=new Map();
  let portal=0,actor=0,role='访客',prev,stalled=false;
  const plan=state.plan={goals:[],roles:[]};
  const actions=()=>state.actions.filter(a=>!set.has(a.mode));
  const ok=(a,re)=>a?.requests.some(q=>success(q)&&(!re||re.test(q.method)));
  const written=a=>a?.requests.some(write);
  const collected=(id)=>goals.get(id)?.status==='done';
  const choose=(item,intent,mode='normal',opts={})=>item?{item,intent,mode,portal,actor,...opts}:undefined;
  const roleInfo=(name,evidence)=>{
    let r=plan.roles.find(x=>x.name===name);
    if(!r){r={name,status:'open'};plan.roles.push(r)}
    if(evidence){
      for(const item of plan.roles)if(item.status==='active')item.status='visited';
      r.status='active';r.evidence=evidence;
      role=name;
    }
  };
  function goal(id,title,priority='high',reason='尚未观察到完整流程'){
    if(!goals.has(id)){
      const carried=ledger.previous.has(id);
      const g={id,title,status:'open',priority:carried?'high':priority,reason,runIds:[],carried};
      goals.set(id,g);plan.goals.push(g);
    }
    return goals.get(id);
  }
  function mark(id,evidence,done,reason){
    const g=goals.get(id);
    if(!g||collected(id))return;
    g.runIds=[...new Set(evidence.filter(Boolean).map(a=>a.runId))];
    g.status=done?'done':g.runIds.length?'partial':'open';
    g.reason=reason;
    const roles=new Set(evidence.map(a=>a?.role).filter(Boolean));
    if(roles.size===1)g.role=[...roles][0];else delete g.role;
  }
  const tagged=t=>actions().filter(a=>a.tag===t);
  const done=t=>tagged(t).find(written);
  const authDone=t=>tagged(t).find(a=>(signup.test(a.label)||signin.test(a.label))&&ok(a,/POST/));
  const active=()=>actions().at(-1);
  const circulation=personas.includes('馆员')&&personas.includes('读者')&&has(/returnBook|return book|归还/i);
  if(circulation)for(const entry of personas)roleInfo(entry);
  if(handoff){
    roleInfo('管理员');roleInfo('普通用户');
    goal('approval','注册 → 等待审核 → 审批生效');
    goal('handoff','分配 → 接收 → 完成 → 复核');
  }
  if(has(/create\s*(product|order)|创建订单/i)&&has(/orderstatus|order status/i)){
    goal('trade','商品与用户 → 下单 → 交付');
    goal('reverse','交付后回退并复验','high','先完成订单，再检查终态约束');
  }
  const sourceNotes=has(/\b(createNote|addNote|create note|新建笔记)\b/i)&&has(signup)&&has(logout);
  if(sourceNotes){
    goal('private','账户 A 写入 → B 隔离 → A 回读');
    roleInfo('普通用户 A');roleInfo('普通用户 B');
  }
  if(has(signin))goal('access','登录并进入业务页面');
  const returned=q=>q.method==='GET'&&success(q)&&q.db.length;
  function refresh(){
    const all=actions(),registered=all.find(a=>signup.test(a.label)&&ok(a,/POST/));
    const entered=all.find(a=>(signin.test(a.label)||a.mode==='demoRole'&&a.requests.some(q=>q.role))&&ok(a,/POST/));
    if(entered)mark('access',[entered],true,'登录成功，已收到服务响应');
    if(registered){
      goal('signup','建立临时账号并验证重复提交','normal');
      const duplicate=all.find(a=>a.mode==='duplicate'&&a.issue?.verified);
      mark('signup',[registered,duplicate],!!duplicate,duplicate?'创建成功；重复提交两次均被拒绝':'已创建，等待重复提交对照');
    }
    const resources=new Map();
    for(const a of all)for(const q of a.requests){
      if(!success(q))continue;
      for(const d of q.db){
        const key=d.table;
        if(!key||!q.path)continue;
        if(!resources.has(key))resources.set(key,{reads:[],writes:[]});
        const slot=resources.get(key);
        if(d.kind==='write')slot.writes.push({a,q,d});
        if(q.method==='GET')slot.reads.push({a,q});
      }
    }
    for(const [key,db] of resources){
      const label=key.split('/').at(-1);
      if(/^(user|account|session)s?$/i.test(label))continue;
      const made=db.writes.find(({d,q})=>q.method==='POST'&&Number(d.after)>Number(d.before));
      if(!made)continue;
      const check=db.reads.find(({q})=>q.seq>made.q.seq);
      goal('read:'+key,label+' · 新增后回读');
      mark('read:'+key,[made.a,check?.a],!!check,check?'表记录增加，后续列表请求已读取同一张表':'记录数已增加，仍需从页面重新读取');
      const changed=db.writes.find(({q})=>q.seq>made.q.seq&&/^(PATCH|PUT)$/.test(q.method));
      if(changed||has(new RegExp('(?:edit|update)\\s*'+label.replace(/[^a-z0-9]/gi,'').replace(/s$/i,''),'i'))){
        const linked=made.q.ref&&made.q.ref===changed?.q.ref;
        goal('edit:'+key,label+' · 新增后更新','normal');
        mark('edit:'+key,[made.a,changed?.a],!!changed,linked?'已比对更新前后的同一记录代号':changed?'同表发生更新，未确认是同一条记录':'已创建，尚缺更新证据');
      }
    }
  }
  const find=(scene,re,form)=>scene.items.find(i=>re.test(i.label)&&!i.blocked&&(form==null||i.form===form));
  function transfer(scene){
    if(!handoff||collected('handoff'))return;
    const auth=authDone('join'),adminIn=actions().find(a=>a.role==='管理员'&&ok(a,/POST/)&&signin.test(a.label));
    const created=actions().find(a=>a.portal===admin&&create.test(a.label)&&written(a)&&a.mode!=='assign');
    const changed=actions().find(a=>a.portal===admin&&a.mode==='edit'&&written(a));
    const approved=done('approve'),given=done('assign'),accepted=authDone('accept'),finished=done('finish'),reviewed=done('review');
    const progress=done('progress');
    const dest=(idx,intent)=>({switchTo:idx,intent});
    const aim=(re,tag,intent,opts={})=>choose(find(scene,re),intent,tag,{tag,...opts});
    const gate=tagged('wait').length||auth?.awaiting;
    if(auth){
      const source=auth.requests.find(q=>q.role==='user')?.ref;
      const cleared=source&&approved?.requests.some(q=>write(q)&&q.ref===source)&&accepted&&!accepted.awaiting&&
        accepted.requests.some(q=>q.role==='user'&&q.ref===source)&&accepted.requests.some(returned);
      mark('approval',[auth,approved,accepted],!!(gate&&approved&&cleared),cleared?'已批准，普通用户重新登录后可见业务列表':approved?'已审批，等待普通用户重新登录':'普通用户等待管理员审批');
    }
    if(given){
      const assignment=given.requests.find(write);
      const owned=accepted?.markers?.[0]&&accepted.requests.some(q=>q.role==='user'&&assignment.links.includes(q.ref));
      const sameTask=finished&&reviewed&&finished.requests.some(q=>write(q)&&reviewed.requests.some(r=>write(r)&&q.path.split('/').some(token=>token.length>=12&&r.path.split('/').includes(token))));
      const complete=owned&&sameTask&&assignment.ref&&[progress,finished,reviewed].every(a=>a?.requests.some(q=>write(q)&&q.ref===assignment.ref))&&
        finished.requests.some(q=>q.resourceState==='completed')&&reviewed.requests.some(returned);
      mark('handoff',[given,accepted,progress,finished,reviewed],!!complete,complete?'接收页出现指定任务，完成与复核命中同一记录，待审列表已刷新':finished?'已提交完成，等待管理员复核':owned?'接收方已看到指定任务，等待完成':'已派发，等待接收方读取');
      if(complete)return {stop:true};
    }
    if(!adminIn){
      if(portal!==admin)return dest(admin,'寻找管理员入口');
      return aim(signin,'admin','进入管理端',{useDemo:true});
    }
    if(!created||(!changed&&find(scene,/^edit$|^(update|save)\b/i)))return;
    if(!auth){
      if(portal!==crew)return dest(crew,'切换至普通用户端，准备接收方');
      return aim(signup,'join','创建独立的普通用户',{useDemo:false});
    }
    if(!approved){
      if(portal!==admin)return dest(admin,'回到管理端，处理待审核用户');
      const verify=scene.items.find(i=>review.test(i.label)&&i.owned);
      return choose(verify,'批准本轮创建的用户','approve',{tag:'approve'})||aim(/^(users|members|user management|用户管理)$/i,'users','进入待审批用户列表');
    }
    if(!given){
      const submit=scene.items.find(i=>i.assignable&&create.test(i.label));
      return choose(submit,'将新记录分配给已审批用户','assign',{tag:'assign'})||aim(/^(add|create|new) .+|新建|添加/i,'compose','打开分配表单');
    }
    if(!accepted){
      if(portal!==crew)return dest(crew,'切换接收方，更新审核状态');
      if(!find(scene,logout)&&goals.get('signup')?.status==='partial'&&!tagged('duplicateCheck').some(a=>a.requests.length)){
        const available=find(scene,signup);
        if(available)return choose(available,'复用本轮账号验证重复注册','duplicate',{tag:'duplicateCheck',useDemo:false});
      }
      return aim(logout,'renew','退出旧的待审核会话')||aim(signin,'accept','重新登录并查收分配记录',{useDemo:false});
    }
    if(!finished){
      const item=scene.items.find(i=>i.transition==='In Progress'&&!i.selected&&i.owned&&!progress)||
        scene.items.find(i=>i.transition==='Completed'&&!i.selected&&i.owned);
      const tag=item?.transition==='Completed'?'finish':'progress';
      return choose(item,'接收方更新任务进度',tag,{tag});
    }
    if(portal!==admin)return dest(admin,'返回管理员端复核');
    return choose(scene.items.find(i=>review.test(i.label)&&i.owned),'复核已完成的分配记录','review',{tag:'review'})||
      aim(/verify .+|approvals?|审核列表/i,'reviewList','定位待复核记录');
  }
  function privacy(scene){
    if(!sourceNotes||collected('private'))return;
    const all=actions(),saved=all.find(a=>a.actor===0&&a.mode==='edit'&&written(a));
    const baseline=saved?.markers?.[0]?saved:all.find(a=>a.actor===0&&signin.test(a.label)&&ok(a,/POST/)&&a.markers?.[0]);
    if(!all.some(a=>a.mode==='duplicate'&&a.issue?.verified))return;
    if(!saved||!baseline)return;
    const b=authDone('second'),bWrite=done('otherWrite'),again=authDone('return');
    const isolated=b&&bWrite&&again&&b.requests.some(returned)&&again.requests.some(returned)&&
      !b.markers[0]&&!bWrite.markers[0]&&bWrite.markers[1]&&again.markers[0]&&!again.markers[1];
    mark('private',[baseline,b,bWrite,again],!!isolated,isolated?'A、B 分别写入标记；B 未见 A，切回 A 后只看到 A 的标记':'正在用第二个独立账号核对数据可见性');
    if(again)return {stop:true};
    if(!b)return choose(find(scene,signup)||find(scene,logout),'注册另一名用户，核对数据隔离','second',{actor:1,tag:'second'});
    if(!bWrite)return choose(find(scene,create,true),'第二个账号写入独立标记','otherWrite',{actor:1,tag:'otherWrite'});
    return choose(find(scene,logout)||find(scene,signin),'切回原账号，检查数据仍然可见','return',{actor:0,tag:'return'});
  }
  function trade(scene){
    if(!goals.has('trade'))return;
    const sequence=['Processing','Shipped','Delivered','Pending','Delivered','Pending'];
    const transitions=tagged('flow').filter(a=>a.requests.some(q=>write(q)&&q.resourceState===a.transition));
    const delivered=transitions[2],back=transitions[3],again=transitions[5];
    const created=actions().filter(a=>a.requests.some(q=>q.method==='POST'&&write(q)&&Number(q.db.find(d=>d.kind==='write')?.after)>0));
    const order=created.find(a=>/order|订单/i.test(a.label));
    if(!order)return;
    const sale=order.requests.find(write);
    const same=sale.ref&&transitions.every(a=>a.requests.find(write)?.ref===sale.ref&&a.requests.find(write)?.path===transitions[0]?.requests.find(write)?.path);
    const linked=created.filter(a=>a!==order&&a.requests.some(q=>write(q)&&sale.links.includes(q.ref)));
    const confirmed=!!(same&&delivered&&new Set(linked.map(a=>a.requests.find(write).ref)).size>=2);
    mark('trade',[...linked,order,...transitions.slice(0,3)],confirmed,confirmed?'订单引用已创建的用户和商品，状态依次到达交付':delivered?'已交付，尚未关联所有前置记录':'订单已写入，等待交付状态确认');
    mark('reverse',transitions.slice(2),!!(same&&again),again?'同一订单两次由已交付回到待处理，服务返回新状态并写库。需核对业务规则。':'核对已交付记录是否仍允许回退');
    if(same&&again){
      back.issue={type:'scenario',verified:true,title:'交付后可回退 · 待核对规则',detail:goals.get('reverse').reason,repeatId:again.runId,controlId:delivered.runId};
      return {stop:true};
    }
    if(again)return {stop:true};
    const step=sequence[transitions.length];
    const choice=scene.items.find(i=>i.transition===step);
    return choose(choice,transitions.length<3?'推进订单至交付':'验证交付后能否回退','flow',{tag:'flow',transition:step})||
      choose(find(scene,/^view order$|^订单详情$/i),'状态变更后重新进入同一订单','revisit',{tag:'orderDetail'});
  }
  function observe(action,choice){
    const {item,tag,intent,actor:n=actor,transition}=choice;
    actor=n;
    Object.assign(action,{tag,portal,actor,transition,persona:choice.persona,intent:intent||action.label});
    const auth=action.requests.find(q=>success(q)&&q.method==='POST'&&(signin.test(item.label)||signup.test(item.label)));
    if(choice.demoRole){
      const liveRole=action.requests.find(q=>success(q)&&q.role)?.role;
      if(liveRole)roleInfo(liveRole,'服务返回角色：'+liveRole);
    }else if(auth){
      const name=auth.role==='admin'||choice.useDemo&&demo?'管理员':sourceNotes?'普通用户 '+(n?'B':'A'):auth.role==='user'?'普通用户':'注册用户';
      roleInfo(choice.persona||name,auth.role?'服务返回角色：'+auth.role:'账号提交成功');
    }else if(!plan.roles.some(r=>r.status==='active'))roleInfo(role,'已观察到页面');
    action.role=role;
    if(logout.test(item.label)&&!action.requests.some(q=>q.status>=400))roleInfo('访客','已离开账号页');
    if(choice.mode!=='page')prev={from:choice.sceneKey,item};
    refresh();
  }
  // Navigation edges are learned by observing the next scene after a click.
  // Re-enter a visited page only if it has an untried high-value control.
  function next(scene,fallback){
    const last=active();
    if(last?.requests.some(q=>q.status===429)){stalled=true;plan.next='遇到服务限流，本轮停止自动提交';return}
    if(last&&prev){
      last.markers=scene.markers;last.awaiting=scene.awaiting;
    }
    const key=portal+'|'+role+'|'+scene.items.map(i=>i.key).sort().join('~');
    if(prev?.from&&prev.from!==key&&prev.item.nav&&!prev.item.form){
      if(!edges.has(prev.from))edges.set(prev.from,new Map());
      edges.get(prev.from).set(prev.item.key,key);
    }
    prev=null;
    known.set(key,scene.items);
    const visited=new Set(actions().map(a=>a.control));
    const important=i=>!i.blocked&&!i.auth&&!i.transition&&/^(?:add |create |edit$|view$|list |refresh$|新建|编辑|查看)/i.test(i.label);
    function route(){
      const open=[[key,null]],seen=new Set([key]);
      for(const [at,first] of open){
        if(first&&known.get(at)?.some(i=>important(i)&&!visited.has(i.key)))return choose(first,'返回仍有未完成业务的页面','revisit');
        for(const [link,to] of edges.get(at)||[]){
          if(seen.has(to))continue;
          const nav=known.get(at)?.find(i=>i.key===link);
          if(nav){open.push([to,first||nav]);seen.add(to)}
        }
      }
    }
    let choice=fallback?.retry?fallback:circulation?lending({scene,actions:actions(),choose,goal,mark,role}):transfer(scene)||privacy(scene)||trade(scene);
    // Before leaving a freshly created resource, address an open update
    // goal if its own edit action is rendered next to the synthetic marker.
    if(!fallback?.retry&&!fallback?.test&&!fallback?.item?.record&&goals.size&&role!=='访客'&&last?.requests.some(q=>write(q)&&q.method==='POST'&&
      q.db.some(d=>goals.get('edit:'+d.table)?.status==='partial'))){
      const local=scene.items.find(i=>i.owned&&/^(edit|编辑)$/i.test(i.label));
      if(local&&!handoff)choice=choose(local,'补齐新建记录的修改验证','inspectEdit',{tag:'inspectEdit',persona:last.persona});
    }
    if(last?.tag==='inspectEdit'){
      const save=scene.items.find(i=>i.form&&/^(update|save|保存|更新)/i.test(i.label));
      if(save)choice=choose(save,'保存修改并检查回读','edit',{tag:'updateCheck',persona:last.persona});
    }
    // Follow the visible lifecycle on our newly created card before moving
    // away. Never change state on a pre-existing or unidentifiable record.
    if(!handoff&&!fallback?.retry&&!fallback?.test){
      const next=scene.items.find(i=>i.workflow&&i.owned&&!i.selected&&!visited.has(i.key));
      if(next)choice=choose(next,'沿当前记录推进到 '+next.transition,'flow',{tag:'phase',transition:next.transition});
    }
    const pending=scene.items.find(i=>i.pendingOwned&&!visited.has(i.key));
    if(pending&&!handoff&&last?.requests.some(q=>q.method==='POST'&&write(q)))
      choice=choose(pending,'核对新建记录取消后的状态','flow',{tag:'phase'});
    const demoEntry=scene.items.find(i=>i.demoForm&&!visited.has(i.key));
    if(demoEntry)choice=choose(demoEntry,'使用原页面展示的演示账号','demoForm');
    // Prefer a visible pair of opposing operations while both entry points
    // are available. A quantity adjustment must use the matching native form.
    const paired=scene.items.filter(i=>!i.form&&!i.nav&&/^(?:stock|check)[ -]?(?:in|out)$|^入库$|^出库$/i.test(i.label));
    if(paired.length===2&&!handoff){
      const reverse=i=>/out$|出库$/i.test(i.label);
      const moves=paired.sort((a,b)=>Number(reverse(a))-Number(reverse(b)));
      const form=scene.items.find(i=>i.form&&!i.auth&&i.fields.some(f=>f.type==='number')&&
        i.fields.some(f=>f.type==='select-one'&&f.count)&&/^(?:add|remove|adjust) stock$|^(?:确认)?[出入]库$/i.test(i.label));
      const move=moves.find(i=>!visited.has(i.key));
      if(form&&last?.tag==='movement')choice=choose(form,'提交数量并核对关联流水','normal',{tag:'movementSave'});
      else if(move&&(!reverse(move)||last?.tag==='movementSave'&&written(last)))
        choice=choose(move,'对照同一对象的正向和反向操作','normal',{tag:'movement'});
    }
    if(choice?.stop)return;
    if(!choice)choice=fallback||route();
    if(!choice)return;
    const fingerprint=[portal,choice.tag||choice.mode,choice.item?.key,choice.switchTo,choice.persona].join('|');
    const used=attempts.get(fingerprint)||0;
    if(used>=(choice.tag==='orderDetail'||choice.tag==='loan-menu'?8:4)){stalled=true;return}
    attempts.set(fingerprint,used+1);
    choice.sceneKey=key;
    plan.next=choice.intent||choice.item.label;
    return choice;
  }
  return {observe,next,hasWorkflow:!!(circulation||handoff||sourceNotes||goals.has('trade')),get portal(){return portal},switch(index){
    portal=index;prev=null;role=actions().findLast(a=>a.portal===portal)?.role||'访客';
  },finish(){
    refresh();
    for(const g of plan.goals)if(g.status==='open'&&stalled){g.status='blocked';g.reason='重复尝试未推进，保留为缺口'}
    const left=plan.goals.filter(g=>g.status!=='done'&&g.priority==='high');
    plan.history=ledger.commit(plan.goals);
    plan.next=left.length?'仍需验证：'+left[0].title:plan.goals.length?'本轮已完成可验证的优先目标':'未识别到可验证的业务目标';
  }};
}
