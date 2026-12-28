import {normalize,trace} from './schema.js';
import {boot} from './runtime.js';
import {icon,esc,modal,show} from '../shared.js';
export {normalize};
let probe;
export async function example(slug){
  const res=await fetch('/api/studio/example/'+slug);
  if(!res.ok)throw Error('未生成项目包。请先在本地构建或打开已有采集包。');
  return normalize(await res.json(),slug);
}

function frame(container,app,tape,receive,clock){
  const el=document.createElement('iframe');
  el.setAttribute('sandbox','allow-scripts');
  el.title='框架交互副本';
  el.referrerPolicy='no-referrer';
  const {port1,port2}=new MessageChannel();
  let closed=false,loaded=false,timer;
  const destroy=()=>{closed=true;clearTimeout(timer);el.remove();port1.close()};
  const ready=new Promise((resolve,reject)=>{
    function fail(m){
      if(closed)return;
      destroy();
      if(loaded)receive(null,m);else reject(Error(m));
    }
    timer=setTimeout(()=>fail('隔离应用载入或重放超时。'),9000+(tape?.length||0)*app.settle);
    port1.onmessage=({data})=>{
      if(closed)return;
      if(data.type==='error')return fail(data.payload);
      if(data.type!=='run')return;
      clearTimeout(timer);
      try{receive?.(data.payload);loaded=true;resolve(data.payload)}
      catch(e){fail(e.message)}
    };
    el.onload=async()=>{
      try{
        probe??=fetch('/studio/pack/probe.js').then(r=>r.text());
        const code=await probe;
        if(!closed)el.contentWindow.postMessage({type:'framework-copy',code:String(boot),
          input:{app,tape,probe:code,clock}},'*',[port2]);
      }catch(e){fail(e.message)}
    };
    el.src='/studio/pack/host.html';
    container.replaceChildren(el);
  });
  return {destroy,ready};
}

export function rawList(run){
  const steps=run.events||run.steps;
  modal('原始记录 · '+steps.length+' 个事件',`<div class="raw-filters">
    <input id="rawNeedle" type="search" placeholder="按文件、函数或数值筛选" aria-label="筛选事件"><output id="rawCount"></output></div>
    <div id="rawRows"></div><button id="moreRows" class="outline">继续显示</button>`,'wide');
  const needle=document.querySelector('#rawNeedle'),rows=document.querySelector('#rawRows'),more=document.querySelector('#moreRows');
  const entries=steps.map((s,i)=>({s,i,v:Object.entries(s.values||{}).map(([k,v])=>k+'：'+show(v)).join(' · ')}));
  let filtered,n;
  function page(){
    rows.insertAdjacentHTML('beforeend',filtered.slice(n,n+80).map(({s,i,v})=>`<button data-file="${esc(s.file)}" data-at="${s.line}">
      <small>${i+1}</small><span>${esc(s.title)} <small>${esc(s.file)}:${s.line}</small></span><span>${esc(v)}</span></button>`).join(''));
    n+=80;more.hidden=n>=filtered.length;
  }
  function filter(){
    const q=needle.value.trim().toLowerCase();
    filtered=entries.filter(({s,v})=>[s.title,s.file,s.line,v].join(' ').toLowerCase().includes(q));
    document.querySelector('#rawCount').textContent=filtered.length+' 条';
    n=0;rows.replaceChildren();page();
  }
  more.onclick=page;needle.oninput=filter;filter();needle.focus();
}
function describe(p){
  modal('项目来源',`<h3>${esc(p.name)}</h3><p>${esc(p.framework)} · ${Object.keys(p.sources).length} 份源文件 · ${p.dependencies.length} 条直接引用</p>
    <p>${esc(p.origin)}<br>${esc(p.revision)}</p>
    <p>采集记录来自指定版本的独立运行。只有标注「交互副本」的页面可直接操作。操作间可能来自不同会话；并排显示不代表先后因果。</p>
    <details><summary>${esc(p.license||'查看许可')}</summary><pre class="license">${esc(p.licenseText||p.origin)}</pre></details>`);
}
function change(a,b){
  let start=0;
  while(start<Math.min(a.length,b.length)&&a[start]===b[start])start++;
  if(start===a.length&&start===b.length)return [a.slice(0,54),b.slice(0,54)];
  const sample=s=>s.slice(Math.max(0,start-9),start+42)||'（空）';
  return [sample(a),sample(b)];
}
function live(raw,p){
  const last=raw.tape.at(-1);
  if(!raw.steps.length)return;
  const events=raw.steps.slice();
  if(last){
    const [before,after]=change(raw.prior,raw.after);
    const {file,line}=events[0];
    events.push({file,line,kind:'dom',title:'页面实测 · '+(before===after?'文字未变':'文字更新'),
      detail:'浏览器独立读取的页面文字，展示首处差异附近的内容。源码指向本次操作记录到的第一处执行位置。'+(raw.cut?'记录超出上限，仅显示部分。':''),
      values:{之前:before,之后:after,操作:last.label,...(raw.notice?{弹框:raw.notice}:{})}});
  }
  const steps=trace(events,p.sources);
  const canReplay=last&&!raw.cut&&!raw.dropped&&raw.tape.length<=16&&last.type!=='input';
  const title=last?({click:'点击',keydown:'按键',input:'输入'}[last.type]+' · '+(last.key||last.label)):'启动交互副本';
  return {id:crypto.randomUUID(),title,steps,events:events.length>steps.length?events:undefined,
    total:events.length,replay:{tape:raw.tape,after:raw.after,rect:raw.rect,clock:raw.clock},notice:raw.notice,
    limitation:raw.dropped?'部分事件超出记录上限。':'',
    options:canReplay?[{id:'omit',label:'省略最后一次操作：'+title,metric:'页面可见文字'}]:[]};
}

export function mount(container,p,{onRun,onError}){
  let current,active,pending,closed=false;
  container.innerHTML=`<div class="pack-area">
    <div class="pack-strip"><button class="pack-info">${icon('book',14)} <span>${esc(p.framework)}</span></button>
    <button class="pack-raw"></button><div class="push"></div>
    ${p.app?'':'<small>本机实录</small>'}<button class="pack-open primary" ${!p.app?'hidden':''}>${icon('play',13)} 进入交互</button></div>
    <div class="pack-picture"></div><div class="pack-active" hidden></div></div>`;
  const $=s=>container.querySelector('.pack-'+s);
  const area=$('active'),picture=$('picture'),raw=$('raw'),open=$('open');
  $('info').onclick=()=>describe(p);
  raw.onclick=()=>current&&rawList(current);
  function select(r){
    current=r;
    if(!r)return;
    raw.innerHTML=icon('activity',14)+' '+r.total+' 个事件';
    raw.title='查看和搜索全部事件';
    const isCopy=!r.recorded&&!!active;
    area.hidden=!isCopy;picture.hidden=isCopy;
    open.hidden=!p.app||isCopy;
    if(!isCopy){
      picture.innerHTML=r.image?`<img alt="${esc(r.title)} · 浏览器采集时画面" src="${r.image}">
        <span>${icon('eye',13)} 采集画面 · 只读</span>`:
        '<p class="empty">这条记录只保留了步骤。可从右上角重新打开交互副本。</p>';
      picture.scrollTop=0;
    }
  }
  async function reload(){
    if(!p.app){select(current);return}
    active?.destroy();
    area.hidden=false;picture.hidden=true;open.hidden=true;
    active=frame(area,p.app,null,(payload,error)=>{
      if(closed)return;
      if(error)return onError(error);
      const r=live(payload,p);
      if(r)onRun(r);
    });
    try{await active.ready}
    catch(e){
      if(!closed){active=null;select(current);onError(e)}
    }
  }
  open.onclick=()=>reload();
  async function replay(tape,rect,clock){
    const bin=document.createElement('div');
    bin.style.cssText='position:fixed;left:-16000px;top:0;visibility:hidden;width:'+rect[0]+'px;height:'+rect[1]+'px';
    bin.className='pack-active';
    document.body.append(bin);
    const copy=pending=frame(bin,p.app,tape,undefined,clock);
    try{return await copy.ready}finally{copy.destroy();bin.remove();pending=null}
  }
  async function experiment(r,id){
    if(r.version!==p.version||r.projectId!==p.id)throw Error('此记录版本与项目不符。');
    if(r.recorded){
      const t=r.trials[r.options.findIndex(o=>o.id===id)];
      if(!t)throw Error('这条记录没有对应的对照。');
      return {...t,detail:'采集时已在独立环境完成对照，本次仅查看结果。'+t.detail};
    }
    const {tape,after,rect,clock}=r.replay;
    const insufficient=detail=>({faithful:false,detail,before:'未知',after:'未知'});
    const base=await replay(tape,rect,clock);
    const replayed=live(base,p);
    if(!replayed||base.cut||base.dropped||base.after!==after||base.tape.length!==tape.length||replayed.total!==r.total||
       base.clock.length!==clock.length||JSON.stringify(replayed.events||replayed.steps)!==JSON.stringify(r.events||r.steps))
      return insufficient('基准副本未复现步骤或页面文字。');
    const variant=await replay(tape.slice(0,-1),rect,clock);
    if(variant.cut||variant.dropped||variant.tape.length!==tape.length-1||
        variant.after!==base.prior)return insufficient('省略操作后的副本与原操作前的页面不同。');
    const [a,b]=change(base.after,variant.after);
    const baseline=replayed.steps,steps=live(variant,p)?.steps||[];
    return {faithful:true,baseline,steps,before:a,after:b,
      detail:'基准复现了记录。两边按顺序复用原操作中 Date.now() 的读数。另一份副本只省略最后一次操作，展示可见文字的首处差异（连续空白已合并）。两侧路径分别是各自最后一个事件组。'};
  }
  return {show:select,experiment,reload,ready:Promise.resolve(),
    destroy(){closed=true;active?.destroy();pending?.destroy()}};
}
