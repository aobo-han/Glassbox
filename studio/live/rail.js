import {esc,icon,modal,$} from '../shared.js';
// Only compare complete, visible method/path pairs. The gateway omits query strings.
const route=q=>q.method&&q.path&&q.path.length<120&&!/…|:email/.test(q.path)?q.method+' '+q.path:null;
export function showSharedRequests(el,id,actions,select){
  const current=actions.find(a=>a.id===id);
  if(!current||actions.length<2)return;
  const matches=(a,key)=>a.requests.some(q=>route(q)===key);
  const common=[...new Set(current.requests.map(route))].filter(key=>key&&actions.some(a=>a!==current&&matches(a,key)));
  if(!common.length)return;
  const active=current.requests.find(q=>String(q.seq)===el.dataset.seq);
  const key=active&&common.includes(route(active))?route(active):common[0];
  const link=document.createElement('button');
  link.id='sharedRequests';
  link.textContent='还有 '+(actions.filter(a=>matches(a,key)).length-1)+' 次操作用到 '+key;
  link.onclick=()=>compare(key);
  el.querySelector('.routes span').replaceWith(link);
  function compare(key){
    const related=actions.filter(a=>matches(a,key));
    const others=actions.filter(a=>!matches(a,key));
    const writes=related.filter(a=>a.requests.some(q=>q.db.some(d=>d.kind==='write')));
    const contrast=related.find(a=>a.requests.some(q=>route(q)===key&&q.status>=200&&q.status<300)&&
      a.requests.some(q=>route(q)!==key&&q.status>=400));
    const failed=contrast?.requests.find(q=>route(q)!==key&&q.status>=400);
    const success=contrast?.requests.find(q=>route(q)===key&&q.status>=200&&q.status<300);
    const row=a=>`<section class="requestAction"><h3>${esc(a.label)}${a===current?' · 当前':''}</h3>
      ${a.requests.map(q=>{
        const writes=q.db.filter(d=>d.kind==='write').length;
        const status=typeof q.status==='number'?'HTTP '+q.status:'未收到响应';
        return `<button data-record="${esc(a.id)}" data-index="${q.index}" class="${route(q)===key?'sameRequest':''}">
          <code>#${esc(q.seq)}　${esc(q.method)} ${esc(q.path)}</code>
          <span class="${q.status>=400?'failedRequest':''}">${status} · ${writes?'记录到 '+writes+' 次数据库写入':'未记录到数据库写入'}</span></button>`;
      }).join('')||`<button data-record="${esc(a.id)}" data-index="0">未记录到请求 · 查看页面步骤</button>`}
    </section>`;
    modal('哪些操作用到了同一接口？',`<div class="requestComparison">
      <label>比较接口 <select id="commonRoute">${common.map(k=>`<option ${k===key?'selected':''}>${esc(k)}</option>`).join('')}</select></label>
      <strong>${related.length} 次手动操作都用到了这个接口，其中 ${writes.length} 次操作记录到数据库写入。</strong>
      ${failed?`<div>在「${esc(contrast.label)}」中，这个接口返回了 ${success.status}，但同一次操作的 ${esc(failed.method)} ${esc(failed.path)} 返回了 ${failed.status}。</div>`:''}
      <p>只比对本次打开时记录的方法和路径，不含查询参数。点请求查看步骤，不会重新提交。</p>
      ${related.map(row).join('')}
      ${others.length?`<details><summary>未记录到此接口的操作（${others.length}）</summary>${others.map(row).join('')}</details>`:''}
    </div>`,'wide');
    $('commonRoute').onchange=e=>{compare(e.target.value);$('commonRoute').focus()};
    for(const b of $('content').querySelectorAll('[data-record]'))b.onclick=()=>select(b.dataset.record,+b.dataset.index);
  }
}
const seq=s=>s?.values?.请求序号;
const stage=(s,steps,label,main,hint,color,live)=>`<button class="hop ${color}" ${s&&!live?'data-step="'+steps.indexOf(s)+'"':'disabled'}>
  <small>${label}</small><strong title="${esc(main)}">${esc(main)}</strong><span title="${esc(hint)}">${esc(hint)}</span></button>`;
const loc=s=>s?.file?s.file.split('/').at(-1)+':'+s.line:'';
function meshStages(req,rows,steps,reply,dom,live){
  const cards=[];
  function add(s,label,main,hint,color='violet'){
    cards.push(stage(s,steps,String(cards.length+1).padStart(2,'0')+'　'+esc(label),main,hint,color,live));
  }
  add(req,'浏览器',req.title,loc(req),'teal');
  let last;
  const seen=new Set();
  for(const s of rows){
    const v=s.values;
    if(!v?.服务)continue;
    if(s.kind==='receive'){
      const parent=rows.find(e=>e.values?.下游跨度===v.跨度&&e.kind==='route');
      add(s,parent?parent.values.服务+' →': '服务入口',v.服务,v.方法+' '+v.路径);
    }else if(s.place==='数据库'&&s.kind!=='snapshot'){
      const key=[v.跨度,v.表,v.操作].join('|');
      if(last===key)continue;
      last=key;
      const snap=rows.find(e=>e.kind==='snapshot'&&e.values.表===v.表&&e.values.跨度===v.跨度);
      const table=v.集合||v.表?.split('/').at(-1)||'';
      const count=snap&&s.kind==='write'&&s.file===snap.file&&s.line===snap.line?snap.values.之前+' → '+snap.values.之后:'';
      add(s,v.引擎==='mongodb'?'MongoDB':v.引擎==='postgresql'?'PostgreSQL':'MySQL',
        [v.操作,table].join(' '),v.服务+(count?' · '+count:''),'amber');
      if(snap)seen.add(snap);
    }else if(s.kind==='response'&&v.目标服务){
      add(s,'返回 '+v.服务,'HTTP '+v.状态,v.目标服务,v.状态>=400?'bad':'blue');
    }
  }
  for(const s of seen)if(s.values.之前!==s.values.之后)add(s,'独立回读',
    s.values.之前+' → '+s.values.之后,s.values.表,'amber');
  if(reply||!live)add(reply,'浏览器收到',reply?.title||'未观测',reply?.values?.耗时毫秒!=null?reply.values.耗时毫秒+' ms':loc(reply),reply?.values.状态>=400?'bad':'teal');
  if(dom||!live)add(dom,'页面',dom?.title||'未观测',dom?.values.页面提示||dom?.values.之后||'','teal');
  return cards;
}
export function rail(el,steps,focus,live=false,project){
  const requests=steps.filter(s=>s.kind==='request'&&s.place==='浏览器');
  const selected=seq(steps[focus])||Number(el.dataset.seq);
  const req=requests.find(s=>seq(s)===selected)||requests[0];
  if(!req)return;
  el.dataset.seq=seq(req);
  const rows=steps.filter(s=>seq(s)===seq(req));
  const first=(place,kind)=>rows.find(s=>s.place===place&&s.kind===kind);
  const handler=rows.find(s=>s.values?.路由处理)||first('服务器','handler')||first('服务器','response');
  const sql=rows.filter(s=>s.place==='数据库'&&s.kind!=='snapshot');
  const read=rows.filter(s=>s.kind==='snapshot');
  const change=read.find(s=>s.values.之前!==s.values.之后);
  const db=change||sql[0]||read[0],v=change?.values;
  const reply=first('浏览器','response'),dom=steps.findLast(s=>s.kind==='dom');
  const ops=[...new Set(sql.map(s=>s.values.操作).filter(x=>!['BEGIN','COMMIT'].includes(x)))].join(' · ');
  const loading=live?'等待中':'未观测';
  const calls=rows.filter(s=>s.kind==='receive'&&s.values?.服务);
  const mesh=!!calls.length;
  const trace=calls[0]?.values.追踪ID;
  const summary=mesh?new Set(calls.map(s=>s.values.服务)).size+' 个服务 · '+(trace||'').slice(0,8):requests.length+' 个请求 · 操作结束后统一读取页面';
  el.innerHTML=`<div class="routes"><select aria-label="按请求追踪" id="routeSelect" ${live?'disabled':''}>${requests.map(r=>`<option value="${steps.indexOf(r)}" ${r===req?'selected':''}>#${seq(r)} · ${esc(r.title)}</option>`).join('')}</select>
    <span title="${esc(trace||'')}">${live&&!mesh?'接收事件中':esc(summary)}</span>
    ${project?.offline?'':`<button id="autoReview" ${live?'disabled':''} title="沿请求查证；发现可复验的写入时，自动启动两份临时副本对照">${icon('spark',15)} Agent 追踪与验证</button>`}</div>
    <div class="chain${mesh?' mesh':''}">${(mesh?meshStages(req,rows,steps,reply,dom,live):[
      stage(req,steps,'01　浏览器',req.title,loc(req),'teal',live),
      stage(handler,steps,'02　'+esc(project?.runtime||'后端'),handler?.title||loading,loc(handler),'violet',live),
      stage(db,steps,'03　'+esc(project?.engine||'数据库'),ops||loading,change?v.之前+' → '+v.之后+' · '+v.指标:sql.length?sql.length+' 条语句 · '+read.length+' 项回读':'无 SQL 证据','amber',live),
      stage(reply,steps,'04　响应',reply?.title||loading,reply?.values?.耗时毫秒!=null?reply.values.耗时毫秒+' ms':loc(reply),reply?.values.状态>=400?'bad':'teal',live),
      stage(dom,steps,'05　页面',dom?.title||loading,dom?.values.页面提示||dom?.values.之后||'','teal',live)
    ]).join('<i>'+icon('arrow',15)+'</i>')}</div>`;
}
