// A read-only view of observed browser actions and their recorded evidence.
const views = new WeakMap();
const phaseNames = {running:'探索中',paused:'已暂停',done:'探索完成',error:'探索出错',idle:'由你操作',saved:'保存的记录'};
const text = value => value == null ? '' : String(value);
function node(tag, cls, content) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (content != null) el.textContent = text(content);
  return el;
}
function button(cls, content, fn) {
  const el = node('button',cls,content);
  el.type='button';
  el.addEventListener('click',fn);
  return el;
}
function append(parent, ...children) { parent.append(...children.filter(Boolean)); return parent; }
function effect(db) {
  const table=text(db.table),service=text(db.service);
  const qualified=service&&table.toLowerCase().includes(service.toLowerCase());
  const parts = [qualified?'':service,table,db.op].filter(Boolean).join(' / ');
  const write=/insert|update|delete|create|save|upsert|remove|replace|write|drop|alter|truncate/i.test(text(db.op));
  const counts = write&&db.before != null && db.after != null ? ' · '+db.before+' → '+db.after : '';
  return (parts || db.engine || '数据库操作')+counts;
}
function tableName(db) {
  const t=text(db.table)||text(db.engine)||'数据库';
  return db.service&&!t.toLowerCase().includes(text(db.service).toLowerCase())?db.service+' / '+t:t;
}
const svgNS='http://www.w3.org/2000/svg';
function svg(tag,attrs={},content) {
  const e=document.createElementNS(svgNS,tag);
  for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));
  if(content!=null)e.textContent=text(content);
  return e;
}
function statusClass(status) {
  return status >= 400 ? 'ba-status-bad' : status >= 200 && status < 400 ? 'ba-status-ok' : 'ba-status-neutral';
}
export function renderAtlas(el, state, select) {
  const ui = el.childElementCount&&views.get(el) || {group:'',query:'',issuesOnly:false,selected:'',facet:null,expanded:new Set(),role:'',goal:'',planOpen:false};
  views.set(el,ui);
  const actions = Array.isArray(state?.actions) ? state.actions : [];
  const groups = [...new Set(actions.map(a=>text(a.group)||'其他业务'))];
  const issues = actions.filter(a=>a.issue);
  const goals = Array.isArray(state?.plan?.goals) ? state.plan.goals : [];
  const roles = Array.isArray(state?.plan?.roles) ? state.plan.roles : [];
  if(ui.role&&!roles.some(r=>r.name===ui.role))ui.role='';
  if(ui.goal&&!goals.some(g=>g.id===ui.goal))ui.goal='';
  const requests = actions.reduce((n,a)=>n+(a.requests?.length||0),0);
  const services = new Set(actions.flatMap(a=>(a.requests||[]).flatMap(r=>r.services||[])));
  if(ui.group&&!groups.includes(ui.group))ui.group='';
  const root=node('section','ba-atlas');
  root.setAttribute('aria-label','业务地图');
  const hero=node('div','ba-hero');
  const intro=node('div','ba-intro');
  append(intro,node('div','ba-eyebrow','LIVE EXPLORER / 业务观测'),
    node('h2','ba-title','业务地图'),
    node('p','ba-subtitle','从页面操作出发，沿真实请求查看服务调用与数据变化。'));
  const phase=node('div','ba-phase ba-phase-'+(Object.hasOwn(phaseNames,state?.phase)?state.phase:'idle'));
  phase.setAttribute('role','status');
  append(phase,node('span','ba-dot'),node('strong','',phaseNames[state?.phase]||phaseNames.idle));
  append(hero,intro,phase);
  const message=node('p','ba-message',state?.message||'地图随探索结果更新。');
  message.setAttribute('aria-live','polite');
  const discovered=Array.isArray(state?.discovered)?state.discovered:[];
  let inventory;
  if(discovered.length){
    inventory=node('details','ba-inventory');
    inventory.append(node('summary','','已发现 '+discovered.length+' 个入口'));
    const entries=node('div','ba-inventory-items');
    for(const entry of discovered)entries.append(node('code','',entry));
    inventory.append(entries);
  }
  const stats=node('div','ba-stats');
  const executed=actions.filter(a=>a.mode!=='page'&&a.mode!=='replica').length;
  for(const [label,value] of [['业务分组',groups.length],['页面操作',executed],['HTTP 请求',requests],['服务',services.size],['异常记录',issues.length]]) {
    const stat=node('div','ba-stat');
    append(stat,node('strong','',value),node('span','',label));stats.append(stat);
  }
  const filters=node('div','ba-filters');
  const search=node('input','ba-search');
  search.type='search';search.placeholder='搜索操作、路径或服务';search.value=ui.query;
  search.setAttribute('aria-label','搜索业务地图');
  const group=node('select','ba-select');
  group.setAttribute('aria-label','业务分组');
  for(const [value,label] of [['','全部业务'],...groups.map(g=>[g,g])]) {
    const o=node('option','',label);o.value=value;group.append(o);
  }
  group.value=ui.group;
  const issueFilter=button('ba-filter-toggle','仅看异常',()=>{
    ui.issuesOnly=!ui.issuesOnly;draw();
  });
  const graph=node('section','ba-graph');
  const facetBar=node('div','ba-facet-bar');
  const map=node('div','ba-map');
  const anomaly=node('section','ba-anomalies');
  const mapHeading=node('div','ba-section-heading');
  append(mapHeading,node('h3','','业务链路'),node('span','ba-caption','选择请求查看对应证据'));
  append(filters,search,group,issueFilter);
  const plan=node('section','ba-plan');
  const resilience=node('section','ba-resilience');
  const cycles=node('section','ba-cycles');
  const experiments=node('section','ba-experiments');
  const rules=node('section','ba-rules');
  append(root,hero,message,inventory,stats,resilience,cycles,experiments,rules,plan,graph,filters,facetBar,mapHeading,map,anomaly);
  function drawResilience() {
    const items=Array.isArray(state?.resilience)?state.resilience:[];
    resilience.hidden=!items.length&&!state.resilienceError;
    if(state.resilienceError)resilience.append(node('p','ba-resilience-detail',state.resilienceError));
    if(!items.length)return;
    const names={running:'验证中',verified:'已验证',inconclusive:'证据不足',unchanged:'未见改善'};
    const heading=node('div','ba-plan-heading');
    append(heading,node('h3','','并发与故障恢复'),node('span','ba-caption',items.length+' 项 · 原版与修复副本'));
    resilience.append(heading);
    const labels={race:'并发同一意图新增',retry:'故障后重试新增',independent:'独立意图新增',
      overlap:'并发重叠',published:'已发布',lost:'首次消费中断',consumed:'已消费',redelivered:'重新投递',completed:'回调完成',
      transaction:'事务结果',remaining:'故障后剩余',retryRows:'重试后记录',reused:'复用已有结果',
      writes:'每次请求的写入数',rows:'表行数变化',linked:'同一消息链',topic:'消息主题',failed:'消费失败',
      failure:'故障时事务',success:'重试时事务',secondary:'关联表',stock:'远端数量：初始 / 故障 / 重试',compensated:'远端补偿次数',restored:'远端数量已恢复'};
    const format=v=>typeof v==='boolean'?(v?'是':'否'):v==null?'—':typeof v==='object'?JSON.stringify(v):text(v);
    function metricsView(metrics,label) {
      const box=node('div','ba-resilience-arm');
      box.append(node('strong','',label));
      if(!metrics){box.append(node('small','','暂无记录'));return box;}
      const values=node('div','ba-resilience-metrics');
      for(const [key,value] of Object.entries(metrics)){
        if(['statuses','changes','compensation'].includes(key))continue;
        if(value===undefined)continue;
        values.append(append(node('div',''),node('span','',labels[key]||key),node('b','',format(value))));
      }
      box.append(values);
      if(Array.isArray(metrics.statuses))box.append(node('p','ba-resilience-statuses','响应：'+metrics.statuses.map(s=>s==null?'无响应':s).join(' → ')));
      return box;
    }
    for(const item of items){
      const card=node('article','ba-resilience-card');
      const title=node('div','ba-resilience-title');
      const status=Object.hasOwn(names,item.status)?item.status:'inconclusive';
      append(title,node('span','ba-resilience-badge ba-resilience-'+status,names[status]),node('strong','',item.title||'韧性验证'));
      card.append(title);
      if(item.service||item.table)card.append(node('p','ba-resilience-meta',item.table||item.service));
      if(item.diagnosis)card.append(append(node('p','ba-resilience-detail'),node('b','','定位依据：'),node('span','',item.diagnosis)));
      if(item.detail)card.append(node('p','ba-resilience-detail',item.detail));
      if(item.repair)card.append(append(node('p','ba-resilience-repair'),node('b','','修复范围：'),node('span','',item.repair)));
      const sites=node('div','ba-resilience-sites');
      for(const site of item.sites||[]){
        const a=actions.find(a=>a.runId===item.runId);
        const r=a?.requests?.find(r=>r.seq===item.seq)||a?.requests?.[0];
        const link=button('ba-resilience-site','',()=>{
          if(a){ui.selected=a.id+':'+(r?.index??'page');draw();}
          select(item.runId,r?.index??0,{role:site.role,file:site.file,line:site.line});
        });
        link.disabled=!item.runId;
        append(link,node('span','',site.role||'源码'),node('code','',site.file+(site.line!=null?':'+site.line:'')));
        sites.append(link);
      }
      if(sites.childElementCount)card.append(sites);
      const rounds=Array.isArray(item.rounds)?item.rounds:[];
      if(rounds.length){
        const details=node('details','ba-resilience-rounds');
        details.append(node('summary','','查看 '+rounds.length+' 轮数据与响应'));
        const key='resilience:'+text(item.id);
        details.open=!!ui.expanded?.has(key);
        details.addEventListener('toggle',()=>{if(details.open)ui.expanded.add(key);else ui.expanded.delete(key);});
        for(const [i,round] of rounds.entries()){
          const row=node('div','ba-resilience-round');
          row.append(node('div','ba-resilience-round-label','第 '+(i+1)+' 轮'));
          const pair=node('div','ba-resilience-pair');
          append(pair,metricsView(round.baseline,'原版'),metricsView(round.patched,'修复副本'));
          row.append(pair);details.append(row);
        }
        card.append(details);
      }
      resilience.append(card);
    }
  }
  drawResilience();
  function drawCycles() {
    const items=Array.isArray(state?.cycles)?state.cycles:[];
    cycles.replaceChildren();cycles.hidden=!items.length&&!state.cycleError;
    if(state.cycleError)cycles.append(node('p','ba-cycle-reason',state.cycleError));
    if(!items.length)return;
    const names={running:'验证中',consistent:'观测一致',anomaly:'潜在不一致',inconclusive:'证据不足'};
    const heading=node('div','ba-plan-heading');
    append(heading,node('h3','','多步因果验证'),node('span','ba-caption',items.length+' 项 · 四组条件对照'));
    cycles.append(heading);
    for(const c of items){
      const card=node('article','ba-cycle');
      const title=node('div','ba-cycle-title');
      append(title,node('span','ba-cycle-status ba-cycle-'+(Object.hasOwn(names,c.status)?c.status:'inconclusive'),names[c.status]||'证据不足'),
        node('strong','',c.title||'多步条件验证'));
      card.append(title);
      if(c.reason)card.append(node('p','ba-cycle-reason',c.reason));
      const chain=node('div','ba-cycle-chain');
      for(const [i,step] of (c.chain||[]).entries()){
        if(i)chain.append(node('span','ba-cycle-arrow','→'));
        const a=actions.find(a=>a.runId===step.runId)||actions.find(a=>a.requests?.some(r=>r.seq===step.seq));
        const r=a?.requests?.find(r=>r.seq===step.seq);
        const link=button('ba-cycle-link','',()=>{if(a&&r)choose(a,r);});
        link.disabled=!a||!r;
        append(link,node('small','',(i+1)+' · '+(step.role||'请求')),node('strong','',step.label||step.table||'请求'));
        if(r)link.append(node('code','',r.method+' '+r.path));
        if(step.table)link.append(node('small','',step.table));
        chain.append(link);
      }
      card.append(chain);
      const legend=node('div','ba-cycle-conditions');
      for(const [label,value] of [['条件 A',c.conditionA],['条件 B',c.conditionB]])
        if(value)legend.append(append(node('div',''),node('b','',label),node('span','',value)));
      card.append(legend);
      const rounds=Array.isArray(c.rounds)?c.rounds:[];
      function armView(arm,all=false){
        const box=node('div','ba-cycle-arm');
        if(!arm){box.append(node('small','','暂无记录'));return box;}
        const mask=text(arm.mask);
        const label={'00':'基准组','10':'仅改变 A','01':'仅改变 B','11':'同时改变 A 和 B'}[mask];
        box.append(node('strong','',label));
        const steps=node('div','ba-cycle-step-status');
        for(const [i,s] of (arm.steps||[]).entries()){
          const label=(i+1)+' · '+(s.blocked?'命中 '+s.status:s.status==null?'已省略':(s.extraStatus?'×2 · ':'')+'HTTP '+s.status);
          const chip=node('span',s.blocked?'ba-cycle-hit':s.status>=400?'ba-cycle-error':'',label);
          chip.title=c.chain?.[i]?.label||'';steps.append(chip);
        }
        box.append(steps);
        const metrics=node('div','ba-cycle-metrics');
        const entries=Object.entries(arm.metrics||{});
        for(const [k,v] of entries.slice(0,all?undefined:6))
          metrics.append(append(node('div',''),node('span','',k),node('b','',v)));
        box.append(metrics);
        if(arm.recovery)box.append(node('p','ba-cycle-retry','解除故障 → 重试 HTTP '+arm.recovery.status));
        for(const issue of arm.issues||[])box.append(node('p','ba-cycle-issue',issue));
        if(all&&arm.note)box.append(node('p','ba-cycle-reason',arm.note));
        return box;
      }
      if(rounds.length){
        const matrix=node('div','ba-cycle-matrix');
        for(const mask of ['00','10','01','11'])matrix.append(armView(rounds[0].arms?.find(a=>a.mask===mask)));
        card.append(node('div','ba-cycle-label','第一轮 · 条件组合'),matrix);
        const details=node('details','ba-cycle-details');
        details.append(node('summary','','查看全部指标与逐轮数据库对照'));
        for(const [i,round] of rounds.entries()){
          details.append(node('div','ba-cycle-label','第 '+(i+1)+' 轮'));
          const grid=node('div','ba-cycle-matrix');
          for(const mask of ['00','10','01','11'])grid.append(armView(round.arms?.find(a=>a.mask===mask),true));
          details.append(grid);
        }
        card.append(details);
      }
      if(c.interaction)card.append(node('p','ba-cycle-effect',c.interaction));
      if(c.detail)card.append(node('p','ba-cycle-reason',c.detail));
      cycles.append(card);
    }
  }
  drawCycles();
  function drawExperiments() {
    const items=Array.isArray(state?.experiments)?state.experiments:[];
    experiments.replaceChildren();experiments.hidden=!items.length&&!state.experimentError;
    if(state.experimentError)experiments.append(node('p','ba-exp-note',state.experimentError));
    if(!items.length)return;
    const names={running:'验证中',supported:'支持假设',unchanged:'未观察到变化',anomaly:'潜在异常',inconclusive:'证据不足'};
    const heading=node('div','ba-plan-heading');
    append(heading,node('h3','','因果实验'),node('span','ba-caption',items.length+' 项 · 条件对照'));
    experiments.append(heading);
    for(const e of items){
      const card=node('article','ba-experiment');
      const title=node('div','ba-exp-title');
      append(title,node('span','ba-exp-status ba-exp-'+(Object.hasOwn(names,e.status)?e.status:'inconclusive'),names[e.status]||'证据不足'),
        node('strong','',e.hypothesis||'条件影响验证'));
      card.append(title);
      const chain=node('div','ba-exp-chain');
      const reused=Number.isFinite(e.sourceSeq)&&Number.isFinite(e.targetSeq)&&e.targetSeq<e.sourceSeq;
      function evidence(label,caption,runId,seq,table){
        const a=(runId!=null?actions.find(a=>a.runId===runId):null)||
          (seq!=null?actions.find(a=>a.requests?.some(r=>r.seq===seq)):null);
        const r=seq!=null?a?.requests?.find(r=>r.seq===seq):null;
        const block=node('div','ba-exp-hop');
        append(block,node('small','',label),node('strong','',caption||table||'请求'));
        if(table&&caption&&table!==caption)block.append(node('small','',table));
        if(a&&(r||runId))block.append(button('ba-cause-link','查看原请求',()=>choose(a,r||a.requests?.[0])));
        return block;
      }
      append(chain,evidence('前置动作',e.sourceLabel,e.sourceRunId,e.sourceSeq,e.sourceTable),node('span','ba-exp-arrow','→'),
        evidence(reused?'复用的早期读取':'下游请求',e.targetLabel,e.targetRunId,e.targetSeq,e.targetTable));
      card.append(chain);
      if(e.intervention)card.append(node('p','ba-exp-intervention','改变条件：'+e.intervention));
      if(e.reason)card.append(node('p','ba-exp-reason',e.reason));
      if(reused)card.append(node('p','ba-exp-note','原页面在写入前发出过这个查询。以下结果来自两组副本在改变条件后重新查询。'));
      const rounds=Array.isArray(e.rounds)?e.rounds:[];
      function describe(v){
        if(!v)return '无记录';
        const focus=Object.entries(v.metrics||{}).filter(([k])=>!e.effects?.length||e.effects.some(f=>f.metric===k));
        return [v.status==null?'':'HTTP '+v.status,...focus.slice(0,3).map(([k,n])=>k+' '+n)].filter(Boolean).join(' · ')||'无记录';
      }
      const comparison=node('div','ba-exp-rounds');
      for(const [i,round] of rounds.entries()){
        const row=node('div','ba-exp-round');
        append(row,node('strong','','第 '+(i+1)+' 轮'),node('span','','正常：'+describe(round.baseline)),
          node('span','','改变条件：'+describe(round.variant)));comparison.append(row);
      }
      if(rounds.length)card.append(comparison);
      const details=node('details','ba-exp-details');
      details.append(node('summary','','查看副本回读与判定依据'));
      for(const [i,{baseline:a,variant:b}] of rounds.entries()){
        const rows=Object.keys(a.rows||{}).filter(t=>Object.hasOwn(b.rows||{},t))
          .map(t=>t+' '+a.rows[t]+' / '+b.rows[t]+' 行').join(' · ');
        const operation=v=>v.performed==null?'省略':'HTTP '+v.performed+(v.repeated?' + '+v.repeated:'');
        details.append(node('p','ba-exp-effect','第 '+(i+1)+' 轮 · 前置请求 '+operation(a)+' / '+operation(b)+(rows?' · '+rows:'')));
      }
      for(const f of e.effects||[])details.append(node('p','ba-exp-effect',f.metric+'：'+text(f.baseline)+' → '+text(f.variant)));
      if(e.detail)card.append(node('p','ba-exp-note',e.detail));
      card.append(details);experiments.append(card);
    }
  }
  drawExperiments();
  function drawRules(){
    const report=state.reasoning;
    rules.hidden=!report?.rules?.length&&!report?.roles?.length;
    if(rules.hidden)return;
    const order=['violation','blocked','observed','inconclusive','matched','candidate'];
    const names={violation:'违反声明',blocked:'已拦截',observed:'已观测',inconclusive:'证据不足',matched:'已匹配',candidate:'待验证'};
    const list=report.rules.slice().sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status)||
      Number(a.kind==='access')-Number(b.kind==='access')||b.runIds.length-a.runIds.length);
    const header=node('div','ba-plan-heading');
    append(header,node('h3','','业务规则与证据'),node('span','ba-caption',
      (report.metadata?report.tables+' 张表':'未获取表结构')+' · '+list.length+' 条推断'+(report.truncated?' · 部分源码未解析':'')));
    const tabs=node('div','ba-rule-tabs');
    const roles=node('div','ba-rule-roles');
    if(report.roles.length)roles.append(node('span','','身份'));
    for(const role of report.roles){
      const b=role.observed?button('ba-rule-login',role.name+' · 已登录',()=>inspect(role.runId)):node('span','',role.name+' · 待验证');
      b.title=role.file?role.file+':'+role.line:role.origin;
      roles.append(b);
    }
    rules.replaceChildren(header,roles,tabs);
    const types=[['','全部'],...order.map(s=>[s,names[s]])];
    for(const [id,label] of types){
      const n=list.filter(r=>!id||r.status===id).length;
      if(!n)continue;
      const tab=button('',label+' '+n,()=>{ui.category=id;ui.moreRules=false;drawRules()});
      tab.setAttribute('aria-pressed',String((ui.category||'')===id));
      tabs.append(tab);
    }
    const visible=list.filter(r=>!ui.category||ui.category===r.status);
    for(const r of visible.slice(0,ui.moreRules?undefined:5)){
      const row=node('article','ba-rule-row');
      const title=node('div','ba-rule-title');
      const status=node('span','ba-rule-tag '+r.status,names[r.status]);
      append(title,status,node('strong','',(r.table?r.table+'.':'')+r.field),node('span','',r.description));
      const body=append(node('div','ba-rule-body'),title);
      if(r.detail)body.append(node('p','',r.detail));
      body.append(node('small','',r.origin+(r.file?' · '+r.file+':'+r.line:'')+(r.callLine?' · 调用行 '+r.callLine:'')));
      const links=node('div','ba-rule-links');
      for(const id of r.runIds){
        const a=actions.find(a=>a.runId===id);
        if(!a)continue;
        const req=a.requests?.find(q=>r.kind==='prerequisite'?q.path===r.field:r.endpoint?
          q.method===r.route.method&&q.path.split('/').filter(Boolean).every((part,n)=>{
            const segment=r.endpoint.split('/').filter(Boolean)[n];
            return segment?.startsWith(':')||part===segment;
          })&&q.path.split('/').filter(Boolean).length===r.endpoint.split('/').filter(Boolean).length:
          q.sent||q.db.some(d=>d.kind==='write'))||a.requests?.[0];
        const b=button('','第 '+(actions.indexOf(a)+1)+' 步'+(req?' · '+(req.status||'无响应'):' · 页面'),()=>choose(a,req));
        b.title=a.role+' · '+a.label+' · '+(a.intent||'');
        links.append(b);
      }
      rules.append(append(row,body,links));
    }
    if(visible.length>5)rules.append(button('ba-rule-all',ui.moreRules?'收起规则':'再看 '+(visible.length-5)+' 条推断',()=>{ui.moreRules=!ui.moreRules;drawRules()}));
  }
  drawRules();

  function resetFilters() {
    ui.group='';ui.query='';ui.issuesOnly=false;ui.facet=null;
    group.value='';search.value='';
  }
  function focusMap() { mapHeading.scrollIntoView({behavior:'smooth',block:'start'}); }
  function filterGoal(g) {
    resetFilters();ui.role='';ui.goal=g.id;draw();focusMap();
  }
  function filterRole(r) {
    const name=ui.role===r.name?'':r.name;
    resetFilters();ui.goal='';ui.role=name;draw();if(name)focusMap();
  }
  function drawPlan() {
    plan.replaceChildren();plan.hidden=!goals.length&&!roles.length;
    if(plan.hidden)return;
    const heading=node('div','ba-plan-heading');
    const completed=goals.filter(g=>g.status==='done').length;
    append(heading,node('h3','','业务规划与角色'),node('span','ba-caption','已完成 '+completed+' / '+goals.length+' 个已识别目标'));
    plan.append(heading);
    const journeys=goals.filter(g=>g.priority==='high'&&g.runIds.length>=3&&g.title.includes('→'))
      .sort((a,b)=>b.runIds.length-a.runIds.length);
    for(const g of journeys.slice(0,2)){
      const strip=node('div','ba-handoff');
      strip.setAttribute('aria-label',g.title);
      for(const id of g.runIds){
        const a=actions.find(x=>x.runId===id);if(!a)continue;
        if(strip.childElementCount)strip.append(node('span','ba-arrow','→'));
        const r=a.requests.find(q=>q.db.some(d=>d.kind==='write'))||a.requests[0];
        const b=button('ba-milestone','',()=>choose(a,r));
        b.title=(a.intent||a.label)+(r?' · '+r.method+' '+r.path:'');
        append(b,node('small','',a.role||'页面'),node('b','',a.label));
        strip.append(b);
      }
      plan.append(node('div','ba-plan-label',g.title),strip);
    }
    const names={done:'已完成',partial:'部分验证',open:'待探索',blocked:'受阻'};
    const roleNames={active:state.phase==='done'?'当前角色':'探索中',visited:'已访问',open:'待访问'};
    function goalRow(g) {
      const row=node('div','ba-goal-row');
      const info=node('div','ba-goal-info');
      const title=node('div','ba-goal-title');
      if(g.priority==='high')title.append(node('span','ba-priority','优先'));
      if(g.carried)title.append(node('span','ba-plan-status','上轮缺口'));
      append(title,node('strong','',g.title),node('span','ba-plan-status ba-plan-'+g.status,names[g.status]||'待探索'));
      info.append(title);
      if(g.reason)info.append(node('p','ba-goal-reason',g.reason));
      if(g.role)info.append(node('small','ba-goal-role','角色：'+g.role));
      row.append(info);
      const ids=Array.isArray(g.runIds)?g.runIds:[];
      const found=ids.filter(id=>actions.some(a=>a.runId===id));
      if(found.length)row.append(button('ba-plan-link','查看证据 · '+found.length,()=>filterGoal(g)));
      return row;
    }
    const priority=goals.filter(g=>g.priority==='high'&&g.status!=='done');
    if(priority.length) {
      const list=node('div','ba-priority-list');
      list.append(node('div','ba-plan-label','优先处理'));
      for(const g of priority)list.append(goalRow(g));
      plan.append(list);
    }
    if(goals.length) {
      const details=node('details','ba-plan-details');details.open=ui.planOpen;
      details.append(node('summary','','完整目标清单 · '+goals.length));
      for(const g of goals)details.append(goalRow(g));
      details.addEventListener('toggle',()=>{ui.planOpen=details.open;});
      plan.append(details);
    }
    if(state?.plan?.next)plan.append(node('p','ba-next',(state.phase==='done'?'本轮：':'下一步：')+state.plan.next));
    const history=state.plan?.history;
    if(history?.rounds>1)plan.append(node('p','ba-caption','同版本第 '+history.rounds+' 轮 · 新验证 '+history.newly+' 项 · 补齐 '+history.resolved+' 项 · 仍待核对 '+history.remaining+' 项'));
    if(roles.length) {
      const section=node('div','ba-roles');
      section.append(node('div','ba-plan-label','角色覆盖'));
      const chips=node('div','ba-role-chips');
      for(const r of roles) {
        const has=actions.some(a=>a.role===r.name);
        const b=button('ba-role-chip ba-role-'+r.status,r.name+' · '+(roleNames[r.status]||'待访问'),()=>filterRole(r));
        b.disabled=!has&&ui.role!==r.name;b.setAttribute('aria-pressed',String(ui.role===r.name));
        if(r.evidence)b.title=r.evidence;
        chips.append(b);
      }
      section.append(chips);plan.append(section);
    }
  }

  function choose(action,request) {
    ui.selected=action.id+':'+(request?.index??'page');
    draw();
    select(action.runId,request?.index??0);
  }
  function inspect(runId) {
    const a=actions.find(a=>a.runId===runId);
    if(Number.isInteger(a?.faultIndex))select(a.runId,a.faultIndex);
    else if(a)choose(a,a.requests?.find(r=>r.status>=400)||a.requests?.[0]);
    else if(runId)select(runId,0);
  }
  function issueDetail(a) {
    const box=node('div','ba-issue-detail');
    const verified=a.issue?.verified;
    append(box,node('div','ba-detail-label','异常对照'),
      node('p','',a.issue?.detail||'暂未提供对照说明。'),
      node('span','ba-verification '+(verified?'ba-verified':''),verified?'已重复验证':'尚未完成重复验证'));
    const comparison=node('div','ba-comparison');
    for(const [label,id] of [['异常操作',a.runId],...(['script','server','dependency'].includes(a.issue.type)?[]:[['基线 / 对照',a.issue?.controlId]]),['重复验证',a.issue?.repeatId]]) {
      const related=actions.find(x=>x.runId===id);
      const item=node('div','ba-compare-item');
      append(item,node('small','',label),node('strong','',related?.label||(id?'已有记录':'暂无记录')));
      const r=related?.requests?.find(r=>r.status>=400)||related?.requests?.[0];
      if(r)item.append(node('code','',r.method+' '+r.path+' · '+(r.status==null?'无响应':r.status)+(r.shape?' · '+r.shape:'')));
      comparison.append(item);
    }
    box.append(comparison);
    const controls=node('div','ba-detail-controls');
    if(a.issue?.controlId)controls.append(button('ba-link','查看基线 / 对照',()=>inspect(a.issue.controlId)));
    if(a.issue?.repeatId)controls.append(button('ba-link','查看重复验证',()=>inspect(a.issue.repeatId)));
    controls.append(button('ba-link','查看异常证据',()=>inspect(a.runId)));
    box.append(controls);return box;
  }
  function requestLane(a,r) {
    const lane=button('ba-lane','',()=>choose(a,r));
    lane.setAttribute('aria-pressed',String(ui.selected===a.id+':'+r.index));
    const head=node('div','ba-lane-head');
    append(head,node('span','ba-method',r.method),node('code','ba-path',r.path),
      node('span','ba-status '+statusClass(r.status),r.status==null?'无响应':'HTTP '+r.status));
    const hops=node('div','ba-hops');
    const labels=[...(r.services||[]).map((s,i)=>r.hops?.[i]?.topic?['订阅',s+' · '+r.hops[i].topic]:['服务',s]),
      ...(r.db||[]).map(d=>['数据',effect(d)]),['响应',r.status==null?'未收到':'HTTP '+r.status]];
    for(const [i,[kind,label]] of labels.entries()) {
      if(i)hops.append(node('span','ba-arrow','→'));
      const hop=node('span','ba-hop '+(kind==='数据'?'ba-db':kind==='响应'?'ba-return':'ba-service'));
      append(hop,node('small','',kind),node('b','',label));hops.append(hop);
    }
    append(lane,head,hops);
    return lane;
  }
  function card(a) {
    const card=node('article','ba-card');
    const top=node('div','ba-card-head');
    const title=button('ba-action-title',a.label||'页面操作',()=>choose(a,a.requests?.[0]));
    title.setAttribute('aria-pressed',String(ui.selected===a.id+':'+(a.requests?.[0]?.index??'page')));
    append(top,title,node('span','ba-page-state',a.pageChanged?'页面已更新':'页面变化未记录'));
    if(a.role)top.append(node('span','ba-page-state','角色：'+a.role));
    if(a.issue)top.append(button('ba-issue-pill',a.issue.verified?(a.issue.type==='script'?'脚本异常已复现':a.issue.type==='server'?'服务异常已复现':a.issue.type==='scenario'?'复合条件已验证':'响应分支已验证'):'异常待验证',()=>{
      if(ui.expanded.has(a.id))ui.expanded.delete(a.id);else ui.expanded.add(a.id);draw();
    }));
    card.append(top);
    if(a.requests?.length)for(const r of a.requests)card.append(requestLane(a,r));
    else card.append(button('ba-local','仅页面交互 · 查看前端证据',()=>choose(a)));
    if(a.issue&&ui.expanded.has(a.id))card.append(issueDetail(a));
    return card;
  }
  function drawGraph() {
    graph.replaceChildren();
    const heading=node('div','ba-graph-heading');
    append(heading,node('h3','','业务关系总览'),node('span','ba-caption','点击节点筛选下方链路'));
    graph.append(heading);
    function level(h,hops){
      let i=0;
      while(h?.parent&&i<3){h=hops.find(t=>t.span===h.parentSpan);i++}
      return 1+i;
    }
    // A service may be called directly and via another service. Use one node
    // per service, with an edge for each observed parent, not each depth.
    const layers=new Map();
    for(const a of actions)for(const r of a.requests){
      for(const h of r.hops||[])layers.set(h.service,Math.max(layers.get(h.service)||1,level(h,r.hops)));
    }
    const depth=Math.max(1,...layers.values());
    const last=depth+1;
    const cols=Array.from({length:last+1},()=>new Map()),edges=new Map();
    function add(col,key){if(!cols[col].has(key))cols[col].set(key,{col,key});return cols[col].get(key);}
    function edge(a,b){if(a&&b){const k=JSON.stringify([a.col,a.key,b.col,b.key]);if(!edges.has(k))edges.set(k,[a,b]);}}
    for(const a of actions){
      const g=add(0,text(a.group)||'其他业务');
      for(const r of a.requests||[]){
        const hops=r.hops||[];
        const serviceNodes=(r.services||[]).map(s=>add(layers.get(s)||1,text(s)));
        for(const [i,s] of serviceNodes.entries()){
          const parent=hops.findIndex(h=>h.span===hops[i]?.parentSpan);
          edge(parent===-1?g:serviceNodes[parent],s);
        }
        for(const d of r.db||[]){
          const db=add(last,tableName(d));
          const owner=serviceNodes.find(s=>s.key===text(d.service));
          edge(owner,db);
        }
      }
    }
    if(!cols[0].size){graph.append(node('p','ba-graph-empty','记录到请求后，这里会显示分组、服务和数据表的连接。'));return;}
    const titles=['业务分组',...Array.from({length:depth},(_,i)=>depth===1?'服务':i===0?'入口服务':'下游 '+i),'表 / 集合'];
    const kinds=['group',...Array(depth).fill('service'),'table'];
    function active(n){return n.col===0?ui.group===n.key:ui.facet?.kind===kinds[n.col]&&ui.facet?.key===n.key;}
    function filter(n){
      if(n.col===0){ui.group=ui.group===n.key?'':n.key;group.value=ui.group;ui.facet=null;}
      else {ui.facet=active(n)?null:{kind:kinds[n.col],key:n.key};ui.group='';group.value='';}
      draw();
    }
    const height=Math.max(100,42+Math.max(...cols.map(c=>c.size))*34);
    const canvas=svg('svg',{viewBox:'0 0 760 '+height,class:'ba-graph-svg',role:'group','aria-label':'业务分组到服务和数据表的关系图'});
    const space=560/last,ws=cols.map((_,i)=>i===last?191:space-27),xs=cols.map((_,i)=>i*space+5);
    for(const [col,entries] of cols.entries()){
      canvas.append(svg('text',{x:xs[col]+3,y:17,class:'ba-svg-heading'},titles[col]));
      const offset=(height-42-entries.size*34)/2;
      [...entries.values()].forEach((n,i)=>{n.x=xs[col];n.y=31+offset+i*34;n.w=ws[col];});
    }
    for(const [a,b] of edges.values()){
      const x1=a.x+a.w,y1=a.y+13,x2=b.x,y2=b.y+13,mid=(x1+x2)/2;
      const track=b.col===last?height-5:26;
      const bend=b.col-a.col>1?' H '+(x1+12)+' V '+track+' H '+(x2-12)+' V '+y2+' H '+x2:
        ' C '+mid+' '+y1+', '+mid+' '+y2+', '+x2+' '+y2;
      canvas.append(svg('path',{d:'M '+x1+' '+y1+bend,
        class:'ba-edge'+(active(a)||active(b)?' ba-edge-active':'')}));
    }
    function shortLabel(s,max){return s.length>max?s.slice(0,max-1)+'…':s;}
    for(const [col,entries] of cols.entries())for(const n of entries.values()){
      const el=svg('g',{class:'ba-svg-node ba-svg-'+kinds[col]+(active(n)?' ba-node-active':''),
        role:'button',tabindex:0,'aria-label':titles[col]+'：'+n.key,'aria-pressed':String(active(n))});
      el.append(svg('title',{},n.key),svg('rect',{x:n.x,y:n.y,width:n.w,height:26,rx:7}),
        svg('text',{x:n.x+8,y:n.y+17},shortLabel(n.key,Math.floor((n.w-12)/7.4))));
      el.addEventListener('click',()=>filter(n));
      el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();filter(n);}});
      canvas.append(el);
    }
    const scroll=node('div','ba-graph-scroll');scroll.append(canvas);graph.append(scroll);
    const mobile=node('div','ba-graph-mobile');
    for(const [col,entries] of cols.entries()){
      const row=node('div','ba-mobile-row');
      row.append(node('strong','',titles[col]));
      for(const n of entries.values()){
        const b=button('ba-node-button',n.key,()=>filter(n));
        b.setAttribute('aria-pressed',String(active(n)));row.append(b);
      }
      mobile.append(row);
    }
    graph.append(mobile);
  }
  function draw() {
    drawPlan();
    issueFilter.setAttribute('aria-pressed',String(ui.issuesOnly));
    drawGraph();
    facetBar.replaceChildren();
    if(ui.facet){
      facetBar.append(node('span','','当前筛选：'+ui.facet.key),
        button('ba-link','清除节点筛选',()=>{ui.facet=null;draw();}));
    }
    const activeGoal=goals.find(g=>g.id===ui.goal);
    if(ui.role||activeGoal)facetBar.append(node('span','',ui.role?'角色：'+ui.role:'目标：'+activeGoal.title),
      button('ba-link','清除规划筛选',()=>{ui.role='';ui.goal='';draw();}));
    const q=ui.query.trim().toLocaleLowerCase();
    const visible=actions.filter(a=>{
      const g=text(a.group)||'其他业务';
      const hay=[g,a.label,a.role,a.intent,a.issue?.title,a.issue?.detail,...(a.requests||[]).flatMap(r=>
        [r.method,r.path,r.status,...(r.services||[]),...(r.db||[]).map(effect)])].join(' ').toLocaleLowerCase();
      const facetOK=!ui.facet||(a.requests||[]).some(r=>ui.facet.kind==='service'
        ?(r.services||[]).includes(ui.facet.key):(r.db||[]).some(d=>tableName(d)===ui.facet.key));
      return (!ui.group||ui.group===g)&&facetOK&&(!ui.role||a.role===ui.role)&&
        (!activeGoal||(activeGoal.runIds||[]).includes(a.runId))&&(!ui.issuesOnly||a.issue)&&(!q||hay.includes(q));
    });
    map.replaceChildren();
    for(const g of groups) {
      const items=visible.filter(a=>(text(a.group)||'其他业务')===g);
      if(!items.length)continue;
      const section=node('section','ba-group');
      const label=node('div','ba-group-heading');
      append(label,node('span','ba-group-mark'),node('h4','',g),node('span','ba-count',items.length+' 项'));
      section.append(label);
      for(const a of items)section.append(card(a));
      map.append(section);
    }
    if(!visible.length)map.append(node('p','ba-empty',actions.length?'没有符合筛选条件的操作。':'回到现场操作一次，就能在这里回看。'));
    anomaly.replaceChildren();
    const h=node('div','ba-section-heading');
    append(h,node('h3','','异常观察'),node('span','ba-caption',issues.length+' 项'));
    anomaly.append(h);
    if(!issues.length)anomaly.append(node('p','ba-empty','暂无异常记录。'));
    for(const a of issues) {
      const entry=node('article','ba-anomaly');
      const head=node('div','ba-card-head');
      append(head,node('strong','',a.issue.title||a.label),
        node('span','ba-page-state',a.group||'其他业务'));
      const toggle=button('ba-link',ui.expanded.has(a.id)?'收起对照':'展开对照',()=>{
        if(ui.expanded.has(a.id))ui.expanded.delete(a.id);else ui.expanded.add(a.id);draw();
      });
      toggle.setAttribute('aria-expanded',String(ui.expanded.has(a.id)));
      head.append(toggle);entry.append(head);
      if(ui.expanded.has(a.id))entry.append(issueDetail(a));
      anomaly.append(entry);
    }
    const errors=actions.flatMap(a=>(a.requests||[]).filter(r=>r.status>=400||r.status==null).map(r=>[a,r]));
    if(errors.length){
      const heading=node('div','ba-section-heading');
      append(heading,node('h3','','失败请求证据'),node('span','ba-caption',errors.length+' 项'));
      anomaly.append(heading);
      for(const [a,r] of errors){
        const b=button('ba-error-link',r.method+' '+r.path+' · '+(r.status??'无响应')+' · 查看证据',()=>choose(a,r));
        anomaly.append(b);
      }
    }
  }
  search.addEventListener('input',()=>{ui.query=search.value;draw();});
  group.addEventListener('change',()=>{ui.group=group.value;ui.facet=null;draw();});
  el.replaceChildren(root);
  draw();
}
