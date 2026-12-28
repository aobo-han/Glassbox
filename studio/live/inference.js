// Live planning is independent of project IDs, route names and business categories.
// A rule can be matched before a request, but only measured outcomes get evidence.
const key=s=>String(s??'').toLowerCase().replace(/[^a-z0-9]/g,'');
const ok=q=>q.status>=200&&q.status<300;
const grew=d=>d.kind==='write'&&Number.isFinite(d.before)&&d.after>d.before;
const canCreate=i=>i.form&&!i.auth&&!i.blocked&&(/^(?:add|save|submit|create|new|post|创建|新增|保存|提交|添加)/i.test(i.label)||
  /^(confirm|确认)/i.test(i.label)&&['date','time','select-one'].every(type=>i.fields.some(f=>f.type===type)));
const relevant=(t,s)=>key(s).includes(key(t).replace(/s$/,''));
const same=(d,t)=>key(d.table)===key(t);
function mapFields(item,bindings,tables,transforms){
  const fields=item.fields.map((f,index)=>{
    const tags=f.hints.map(key).filter(Boolean);
    const aliases=new Set(bindings.filter(b=>b.hints.some(h=>tags.includes(key(h)))).map(b=>key(b.field)));
    if(aliases.size===1)tags.push(...aliases);
    const conversions=transforms.filter(t=>tags.includes(key(t.from))&&f.type==='number');
    if(conversions.length===1)tags.push(key(conversions[0].field));
    return {...f,index,tags,conversion:conversions.length===1?conversions[0]:undefined};
  });
  const ranked=tables.map(t=>{
    const score=t.columns.filter(c=>fields.some(f=>f.tags.includes(key(c.name)))).length;
    return {t,score:score+(score&&relevant(t.name,item.label)?1:0)};
  }).sort((a,b)=>b.score-a.score);
  const table=ranked[0]?.score>0&&ranked[0].score!==ranked[1]?.score?ranked[0].t.name:undefined;
  return {fields,table};
}
function makeTest(r,f,fields){
  const base={index:f.index,field:r.field};
  if(r.kind==='ratio'||r.kind==='compare'){
    const pair=fields.find(g=>g.tags.includes(key(r.other))&&g.type==='number');
    if(pair&&f.type==='number'&&pair!==f){
      const up=r.op?.startsWith('>');
      return [{...base,number:up?110:60,pair:pair.index,other:r.other},{...base,number:up?99:101,pair:pair.index,other:r.other}];
    }
  }
  if(r.kind==='range'&&f.type==='number'){
    const sign=r.op.startsWith('>')?1:-1;
    const scale=key(f.conversion?.field)===key(r.field)?f.conversion.scale:1;
    return [{...base,scale,number:(r.value+sign)/scale},{...base,scale,number:(r.value-(r.op.length===2?sign:0))/scale}];
  }
  if(r.kind==='length'&&r.op==='<='&&r.value>0&&r.value<512&&['text','textarea'].includes(f.type)&&!f.maxLength){
    return [{...base},{...base,length:r.value+1}];
  }
  if(r.kind==='required'&&['text','number','date','textarea'].includes(f.type)&&f.required){
    return [{...base},{...base,empty:true}];
  }
  if(r.kind==='range'&&f.ordered&&f.count>1)return [{...base},{...base,last:true,endpoint:true}];
}
const rank={compare:10,ratio:9,range:8,length:6,required:5};
export function inference(index,state,workflow,avoid){
  if(!index)return {next:(_,fallback)=>fallback,observe(){}};
  const {bindings,schema,transforms=[],...report}=structuredClone(index);
  state.reasoning=report;
  report.strategy=workflow?'workflow':'inference';
  const {roles,rules}=report;
  const used=new Set(),visited=new Set(),entered=new Set(),attempted=new Set();
  let role='',entry,pending;
  const active=!workflow&&(schema.length||roles.length);
  function inspect(item){
    const {fields,table}=mapFields(item,bindings,schema,transforms);
    const options=[];
    for(const r of rules){
      if(r.table&&r.table!==table)continue;
      const matches=fields.filter(f=>f.tags.includes(key(r.field)));
      if(matches.length!==1)continue;
      if(r.status==='candidate')r.status='matched';
      const f=matches[0];
      if(r.file&&r.origin==='服务源码'&&table&&!relevant(table,r.file)&&!r.file.toLowerCase().includes('validat'))continue;
      const tests=makeTest(r,f,fields);
      if(!tests||r.status!=='matched')continue;
      const [baseline,probe]=tests;
      options.push({r,table,baseline,probe,score:(probe.endpoint?7:rank[r.kind])+(r.origin==='服务源码'?0.4:0)});
    }
    return options.sort((a,b)=>b.score-a.score)[0];
  }
  function next(scene,fallback){
    if(!active)return fallback;
    const items=scene.items.filter(i=>!i.blocked&&!i.transition&&!avoid.test(i.label));
    const done=i=>visited.has(role+'|'+i.key);
    if(pending){
      const item=items.find(i=>i.key===pending.key);
      if(item&&!item.auth&&pending.tries++<4){
        const {r,probe}=pending;
        return {item,mode:'probe'+pending.samples.length,test:{...probe,probe:true},intent:'核对 '+r.field+' '+r.description};
      }
      const open=items.find(i=>i.key===pending.entry&&i.key!==pending.key);
      if(open&&pending.tries++<4)return {item:open,mode:'ruleReopen',intent:'重新进入表单复验'};
      pending=undefined;
    }
    if(fallback?.retry)return fallback;
    if(scene.demoLogin){
      for(const i of items.filter(i=>!i.form&&!i.nav&&!entered.has(i.key))){
        const match=roles.find(r=>!r.observed&&i.label.toLowerCase().split(/[^a-z_]+/).includes(r.name))||
          roles.find(r=>!r.observed&&key(i.label).endsWith(key(r.name)));
        if(match){entered.add(i.key);return {item:i,mode:'demoRole',demoRole:match.name,intent:'验证页面提供的演示身份 · '+match.name}}
      }
      if(entered.size)return;
    }

    if(fallback&&/register|sign\s*up|注册/i.test(fallback.item.label)&&!state.actions.some(a=>a.requests.some(ok)&&a.mode!=='page'&&a.requests.some(q=>q.method==='POST'&&ok(q))))return fallback;
    for(const item of items.filter(canCreate)){
      if(attempted.has(item.key))continue;
      const selected=inspect(item);
      attempted.add(item.key);
      if(selected)return {item,mode:'baseline',intent:'建立对照 · '+selected.r.field,test:selected.baseline,selected};
      return {item,mode:'normal',intent:'确认表单写入'};
    }
    const row=items.find(i=>i.record&&!done(i));
    if(row)return {item:row,mode:'record',intent:'从新记录寻找关联业务'};
    if(!role&&state.actions.some(a=>a.requests.some(q=>q.db.some(grew)||q.role&&ok(q)))){
      const nav=items.find(i=>i.nav&&!done(i)&&!i.form&&schema.some(t=>relevant(t.name,i.label)));
      if(nav)return {item:nav,mode:'discover',intent:'寻找尚未验证的数据表入口'};
    }
    if(role){
      const nav=items.filter(i=>!i.form&&!done(i)&&!/^log\s*out|sign\s*out|退出/i.test(i.label));
      const create=nav.find(i=>/^(add|new|create)\b/i.test(i.label));
      if(create&&!used.has(create.key))return {item:create,mode:'openForm'};
      const link=nav.filter(i=>i.nav||schema.some(t=>relevant(t.name,i.label))).map(item=>{
        let score=1;
        for(const t of schema.filter(t=>relevant(t.name,item.label))){
          score+=rules.some(r=>r.kind==='ratio'&&t.columns.some(c=>key(c.name)===key(r.field)))?20:3;
          if(t.columns.some(c=>c.references))score+=2;
        }
        return {item,mode:'discover',score};
      }).sort((a,b)=>b.score-a.score)[0];
      if(link)return link;
      const leave=items.find(i=>/^(log\s*out|sign\s*out|退出)/i.test(i.label));
      if(leave&&roles.some(r=>!r.observed))return {item:leave,mode:'switchRole'};
      return;
    }
    return fallback;
  }

  function observe(a,plan,dom){
    const {item,selected}=plan;
    if(!item.key)return;
    visited.add(role+'|'+item.key);
    used.add(item.key);
    if((!item.form||plan.mode==='normal'&&!a.requests.length)&&plan.mode!=='ruleReopen')entry=item.key;
    const login=a.requests.find(q=>ok(q)&&q.role&&q.method==='POST');
    if(login&&(item.auth||plan.demoRole)){
      const r=roles.find(x=>x.name===login.role);
      if(r)Object.assign(r,{observed:true,runId:a.runId});
      else roles.push({name:login.role,origin:'服务响应',observed:true,runId:a.runId});
      if(plan.demoRole)role=login.role;
    }
    if(plan.mode==='switchRole')role='';
    if(!active)return;
    // Repeated reads that recover after a successful write are evidence of a
    // possible prerequisite, never of causality or a confirmed defect.
    for(const read of a.requests.filter(q=>q.method==='GET'&&ok(q))){
      if(rules.some(r=>r.kind==='prerequisite'&&r.field===read.path))continue;
      const write=a.requests.find(q=>q.seq<read.seq&&ok(q)&&q.db.some(d=>d.kind==='write'));
      if(!write)continue;
      const prior=state.actions.filter(b=>b!==a&&b.role===a.role&&b.requests.some(q=>q.method==='GET'&&q.path===read.path&&[400,409,422].includes(q.status)));
      if(new Set(prior.map(b=>b.runId)).size<2)continue;
      const before=prior.at(-1).requests.find(q=>q.method==='GET'&&q.path===read.path);
      if(!write.db.some(d=>d.kind==='write'&&before.db.some(x=>same(x,d.table))&&read.db.some(x=>same(x,d.table))))continue;
      const guard=rules.find(r=>r.kind==='guard'&&r.endpoint===read.path&&r.rejectCode===before.status&&
        write.db.some(d=>d.kind==='write'&&same(d,r.table)));
      const runIds=[...prior.slice(-2).map(b=>b.runId),a.runId];
      if(guard)Object.assign(guard,{status:'observed',runIds,
        detail:'缺值分支声明 HTTP '+guard.rejectCode+'。实际两次读取失败，关联表写入后返回 '+read.status+'；未直接读取字段值。'});
      rules.push({id:'r'+rules.length,kind:'prerequisite',origin:'运行行为',field:read.path,
        description:'可能依赖 '+write.method+' '+write.path,status:'observed',hypothesis:true,
        detail:'同一角色此前多次请求失败，写入关联表后读取成功。仅为时序关联，尚未排除查询参数差异。',
        runIds});
    }
    for(const rule of rules.filter(r=>r.endpoint&&r.allowed?.includes(a.role))){
      const pattern=rule.endpoint.split('/').filter(Boolean);
      const hit=a.requests.find(q=>{
        const parts=q.path.split('/').filter(Boolean);
        return ok(q)&&rule.route.method===q.method&&parts.length===pattern.length&&
          pattern.every((s,i)=>s.startsWith(':')||s===parts[i]);
      });
      if(!hit||(rule.seenRoles||[]).includes(a.role))continue;
      (rule.seenRoles??=[]).push(a.role);
      rule.runIds.push(a.runId);rule.status='observed';
      rule.detail=rule.route.method+' '+rule.endpoint+' · 已成功访问：'+rule.seenRoles.join('、')+'。未验证未授权角色。';
    }
    if(plan.test?.probe&&pending){
      const p=pending,r=p.r;
      const q=a.requests.find(q=>q.method===p.q.method&&q.path===p.q.path);
      const valid=dom?.已设置探测值&&a.role===p.role;
      const native=valid&&dom.目标字段无效&&!a.requests.length;
      const refused=valid&&q?.sent&&[400,409,422].includes(q.status)&&!q.db.some(grew);
      const failed=valid&&q?.sent&&q.status>=500&&q.status<600;
      const inserted=valid&&q?.sent&&ok(q)&&q.db.some(d=>same(d,p.table)&&grew(d));
      const result=native?'页面校验':refused||failed?'HTTP '+q.status:inserted?'写入':'未知';
      r.runIds.push(a.runId);
      p.samples.push({result,seq:q?.seq,echo:q?.echoed,invalid:dom?.目标字段无效,status:q?.status});
      const value=test=>test.empty?'留空':test.length?'长度 '+test.length:
        Number.isFinite(test.number)?String(test.number)+(test.other?' / 100':''):test.endpoint?'末项':'';
      r.detail='正常对照'+(value(p.baseline)?' '+value(p.baseline)+' ':'')+'已写入；'+(value(p.probe)||'测试')+'：'+p.samples.map(s=>s.result).join('、');
      if(p.samples.length<2&&result!=='未知')return;
      const first=p.samples[0];
      if(first.result!==result||result==='未知'||q&&(first.seq===q.seq||first.status!==q.status)){
        r.status='inconclusive';r.detail+='。没有取得两次一致的证据。';
      }else if(failed){
        r.status='observed';
        r.detail+='。同角色、同入口两次触发服务错误，不判定为约束失效。';
        a.issue={title:r.field+' · 边界输入 HTTP '+q.status,type:'server',verified:true,detail:r.detail,controlId:r.runIds[0],repeatId:r.runIds[1]};
      }else if(native||refused){
        r.status='blocked';
        r.detail+=native?'。两次目标控件均无效且未发出请求。':'。未见新增记录，拒绝原因仍需结合响应核对。';
      }else if(p.probe.endpoint){
        r.status='observed';r.detail+='。选择器两端均被接受，未试验控件范围外的值。';
      }else if(r.hypothesis){
        r.status='observed';
        r.detail+='。两次提交 101 / 100，'+(first.echo&&q.echoed?'响应值吻合。':'未确认返回字段。')+'未发现禁止超额的明确声明。';
      }else if(q.echoed&&first.echo&&first.invalid&&dom.目标字段无效&&r.origin==='页面源码'){
        r.status='violation';
        r.detail+='。两次超出页面声明的约束，响应字段一致，独立回读确认行数增加。';
        a.issue={title:r.field+' · '+r.description,type:'scenario',verified:true,detail:r.detail,controlId:r.runIds[0],repeatId:r.runIds[1]};
      }else{
        r.status='inconclusive';r.detail+='。需核实字段转换或规则适用范围。';
      }
      pending=undefined;
      return;
    }
    for(const q of a.requests.filter(ok)){
      for(const d of q.db.filter(grew)){
        for(const r of rules.filter(r=>r.kind==='foreign'&&same(d,r.table)&&!r.runIds.length)){
          const parent=state.actions.find(b=>b!==a&&b.requests.some(x=>ok(x)&&x.db.some(y=>same(y,r.parent)&&grew(y))));
          const relation=d.relationships?.split(',').map(s=>s.split(':')).find(([f,p])=>f===r.field&&p===r.parent);
          if(!relation||Number(relation[3])<=Number(relation[2]))continue;
          r.status='observed';r.runIds=parent?[parent.runId,a.runId]:[a.runId];
          r.detail='独立回读：关联到 '+r.parent+' 的记录数 '+relation[2]+' → '+relation[3]+'，未试验无效外键。';
        }
      }
    }
    if(!selected)return;
    const {r,probe,table}=selected;
    const q=a.requests.find(q=>ok(q)&&q.method==='POST'&&q.db.some(d=>grew(d)&&(!table||same(d,table))));
    if(!q||!dom?.已设置探测值||!q.sent){
      r.status='inconclusive';r.detail='未确认表单提交字段与新增记录，跳过反例。';r.runIds=[a.runId];return;
    }
    r.runIds=[a.runId];
    r.detail='已取得正常写入对照，准备复测。';
    if(probe.scale>1){
      const converted=rules.find(t=>t.kind==='transform'&&t.field===r.field);
      if(converted)Object.assign(converted,{status:'observed',runIds:[a.runId],detail:'正常对照的提交值符合源码换算。'});
    }
    pending={r,q,table:table||q.db.find(grew).table,role:a.role,key:item.key,entry,baseline:selected.baseline,probe,samples:[],tries:0};
  }
  return {next,observe};
}
