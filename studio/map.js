import {icon,esc} from './shared.js';
import {moduleView,moduleEdges} from './dependencies.js';
import {indexRecords,indexTrials} from './sites.js';

const size=5;
const page=n=>Math.max(0,Math.floor(n/size));
const laneHeight=n=>n*68-12;
const visible=(items,start)=>items.slice(start*size,(start+1)*size);
function laneTitle(label,items,p,slot){
  const pages=Math.ceil(items.length/size);
  const pagination=pages<=1?'<small>'+items.length+'</small>':
    [0,1].map(next=>'<button data-page="'+slot+'" data-move="'+(next?1:-1)+'" aria-label="'+
      label+(next?'下一页':'上一页')+'" '+((next?p===pages-1:p===0)?'disabled':'')+
      '>'+icon(next?'next':'prev',12)+'</button>').join('<small>'+(p+1)+'/'+pages+'</small>');
  return '<div class="gm-heading">'+label+'<span>'+pagination+'</span></div>';
}

function links(from,to,height,status){
  const paths=[[],[],[]];
  const y=(a,i)=>(height-laneHeight(a.length))/2+28+68*i;
  from.forEach((left,i)=>to.forEach((right,j)=>{
    const kind=status(left,right);
    if(!kind)return;
    const a=y(from,i),b=y(to,j);
    paths[kind-1].push('<path class="gm-edge-'+kind+'" d="M0 '+a+' C48 '+a+' 52 '+b+' 100 '+b+'"/>');
  }));
  return '<svg class="gm-links" aria-hidden="true" viewBox="0 0 100 '+height+
    '" preserveAspectRatio="none">'+paths.flat().join('')+'</svg>';
}

function node(attr,symbol,title,detail,state=''){
  return '<button class="gm-node '+state+'" '+attr+' title="'+esc(title)+' · '+esc(detail)+'">'+
    '<i>'+icon(symbol,17)+'</i><span><b>'+esc(title)+'</b><small>'+esc(detail)+'</small></span></button>';
}

export function renderMap(props){
  const el=document.getElementById('map');
  const {project,runs,run,focus,file,line,select,source}=props;
  const {operations,files:sites}=indexRecords(project,[...(runs||[]),run]);
  const trials=indexTrials(project,[...(runs||[]),run]);
  // Preserve the operation graph's counts. A file can be known only
  // through a modified branch or through a measured cell.
  function trialPanel(path,at){
    if(!trials.size)return;
    const panel=el.querySelector('.trial-sites');
    const selected=path||trials.keys().next().value;
    const lines=[...(trials.get(selected)||[])].sort(([a],[b])=>a-b);
    panel.innerHTML=`<div class="bar"><h3>实验涉及的行</h3>
      <select aria-label="实验涉及的文件">${lines.length?'':'<option disabled selected>'+esc(selected)+'</option>'}${[...trials.keys()].map(f=>
        `<option ${f===selected?'selected':''}>${esc(f)}</option>`).join('')}</select></div>
      <small>${lines.length?'点行号核对实测。实验不计入上方操作次数。':'这个文件暂无实验记录，可选择其他文件。'}</small>
      <div>${lines.map(([n,group])=>{
        const ops=sites.get(selected)?.lines.get(n)?.ops.size||0;
        return `<button data-trial-site="${n}" aria-pressed="${path===selected&&n===at}">L${n} · ${group.size} 次实验 · ${ops} 次原操作</button>`;
      }).join('')}</div>`;
    panel.querySelector('select').onchange=e=>trialPanel(e.target.value);
    panel.onclick=e=>{
      const site=e.target.closest('[data-trial-site]');
      if(site)source(selected,+site.dataset.trialSite);
    };
  }
  const files=[...sites.values()];
  const edges=moduleEdges(project);
  const switcher=edges.length?'<div class="gm-tabs"><button data-graph="runtime" aria-pressed="true">操作关联</button><button data-graph="modules" aria-pressed="false">模块依赖</button></div>':'';
  el.onclick=e=>{
    const mode=e.target.closest('[data-graph]')?.dataset.graph;
    if(mode==='runtime')renderMap(props);
    if(mode==='modules'){
      el.innerHTML=switcher+'<div class="gm-wrapper" id="modules"></div>';
      for(const b of el.querySelectorAll('[data-graph]'))b.setAttribute('aria-pressed',b.dataset.graph===mode);
      moduleView({...props,sites},el.lastElementChild);
    }
  };
  if(!files.length){
    el.innerHTML=switcher+'<h2>关系图谱</h2><p class="empty">没有可定位的原操作步骤。</p><div class="trial-sites"></div>';
    trialPanel(file,line);
    return;
  }
  const op=operations.find(o=>o.run.id===run?.id);
  const step=run?.steps[focus];
  const requested=sites.get(file);
  const unavailable=file&&!requested?esc(file)+' 未出现在原操作步骤中。下图只连原操作。':'';
  let active=requested||sites.get(step?.file)||files[0];
  const pages=[page(op?.n||0),page(active.n),0];
  let lines,activeLine;
  function choose(f){
    active=f;
    lines=[...active.lines.values()].sort((a,b)=>a.line-b.line);
    activeLine=f===requested&&Number.isInteger(line)&&line>0?line:
      op?.files.get(f.file)?.find(hit=>hit.index===focus)?.line;
    const linked=f.lines.get(activeLine)?.ops;
    pages[1]=page(active.n);
    pages[2]=page(lines.findIndex(l=>l.line===activeLine));
    pages[0]=page(linked&&!linked.has(op)?linked.values().next().value.n:
      (active.ops.includes(op)?op:active.ops[0]).n);
    draw();
  }
  function draw(){
    const {file:path}=active;
    const left=visible(operations,pages[0]),middle=visible(files,pages[1]),right=visible(lines,pages[2]);
    const height=laneHeight(Math.max(3,left.length,middle.length,right.length));
    const compact=laneHeight(Math.max(left.length,middle.length));
    const selected=l=>l.line===activeLine;
    const related=lines.filter(l=>l.ops.size>1);
    const stamp=o=>o===op?'当前操作':o.run.sample?'示例记录':o.run.time?
      new Date(o.run.time).toLocaleTimeString('zh-CN',{hour12:false}):'记录 '+(o.n+1);
    const body=left.map(o=>node('data-op="'+o.n+'"',o.run.sample?'play':'click',
      o.run.title,stamp(o)+' · '+o.files.size+' 个文件',o===op?'gm-current':o.files.has(path)?'gm-near':'')).join('');
    const names=middle.map(f=>node('data-file-index="'+f.n+'" aria-pressed="'+(active===f)+'"',
      'file',f.file.split('/').at(-1),(f.file.includes('/')?f.file.slice(0,f.file.lastIndexOf('/'))+' · ':'')+
      f.ops.length+' 次操作',active===f?'gm-active':op?.files.has(f.file)?'gm-near':'')).join('');
    const points=right.map(row=>{
      const hit=row.hits.find(h=>h.op===op&&h.index===focus)||row.hits.find(h=>h.op===op)||row.hits[0];
      const hasCalls=row.hits.some(h=>h.caller);
      // A single source line may update both the old and new selection. Show
      // all affected steps there instead of jumping to an arbitrary first hit.
      const grouped=hasCalls||row.hits.length>row.ops.size;
      const target=grouped?'data-site="'+row.line+'"':'data-op="'+hit.op.n+'" data-index="'+hit.index+'"';
      const title=grouped?(hasCalls?'调用关联':'同一行')+' · '+row.hits.length+' 个步骤':hit.step.title;
      return node(target,'code',title,
        'L'+row.line+' · '+row.ops.size+' 次操作',selected(row)?'gm-current':'');
    }).join('');
    const branch=links(left,middle,height,(o,f)=>!o.files.has(f.file)?0:
      active===f?o===op?3:2:1);
    const fan=links(middle,right,height,(f,l)=>f!==active?0:selected(l)?3:2);
    const rows=active.ops.map(o=>{
      const writes=[],calls=new Map();
      for(const hit of o.files.get(path)){
        if(hit.caller){
          if(!calls.has(hit.line))calls.set(hit.line,[]);
          calls.get(hit.line).push(hit.index+1);
        }else writes.push(hit);
      }
      const buttons=writes.map(({step:s,index:i,line:l})=>'<button data-op="'+o.n+'" data-index="'+i+
        '" aria-pressed="'+(o===op&&focus===i&&activeLine===l)+'">'+(o.run.action==='gesture'?(i+1)+' · ':'')+
        esc(s.title)+' <code>L'+l+'</code></button>').join('')+
        [...calls].map(([l,steps])=>'<button data-site="'+l+'" aria-pressed="'+(l===activeLine)+
          '">由 <code>L'+l+'</code> 调用 → 第 '+steps.join('、')+' 步</button>').join('');
      return '<div class="gm-row"><span><b>'+esc(o.run.title)+'</b><small>'+stamp(o)+'</small></span>'+
        '<div>'+buttons+'</div></div>';
    }).join('');
    const count=active.ops.length;
    const note=activeLine&&!active.lines.has(activeLine)?'L'+activeLine+' 未出现在原操作的步骤中。':
      count===1?'目前只在这次操作中观察到此文件。':
      related.length?'其中 '+related.length+' 行出现在多次操作中。':'这些操作涉及同一文件，但没有命中同一行。';
    el.innerHTML=switcher+'<div class="gm-wrapper">'+
      '<div class="gm-head"><h2>关系图谱</h2><span>'+operations.length+' 次操作 · '+files.length+' 个文件</span></div>'+
      '<p>'+(unavailable||'连线来自当前版本的实际记录。选择文件，反查哪些操作经过了它。')+'</p>'+
      '<div class="gm-board">'+
      '<div class="gm-grid gm-headings">'+laneTitle('操作记录',operations,pages[0],0)+
        '<span></span>'+laneTitle('关联文件',files,pages[1],1)+'<span></span>'+laneTitle('记录位置',lines,pages[2],2)+'</div>'+
      '<div class="gm-grid gm-graph" style="--gm-height:'+height+'px;--gm-compact:'+compact+'px">'+
        '<div class="gm-col">'+body+'</div>'+branch+'<div class="gm-col">'+names+'</div>'+fan+
        '<div class="gm-col">'+points+'</div></div></div>'+
      '<div class="gm-head gm-focused">'+icon('file',18)+'<h3>'+esc(path)+'</h3>'+
        '<button class="gm-source" data-open>查看源码 '+icon('expand',14)+'</button></div>'+
      '<p aria-live="polite">'+count+' 次操作涉及 '+lines.length+' 行。'+note+'</p>'+
      '<div class="trial-sites"></div><div class="gm-rows">'+rows+'</div></div>';
    trialPanel(path,activeLine);
    el.lastElementChild.onclick=e=>{
      const b=e.target.closest('button');
      if(!b)return;
      const d=b.dataset;
      if(d.page!=null){
        const i=Number(d.page), limit=page([operations,files,lines][i].length-1);
        pages[i]=Math.max(0,Math.min(limit,pages[i]+Number(d.move)));
        if(i===1)choose(files[pages[1]*size]);
        else draw();
      }else if(d.fileIndex!=null)choose(files[d.fileIndex]);
      else if(d.op!=null){
        const target=operations[d.op];
        const i=d.index!=null?Number(d.index):target.files.get(path)?.[0].index??0;
        select(target.run.id,i);
      }else if(d.site!=null)source(path,+d.site);
      else if(d.open!=null)source(path,activeLine||lines[0].line);
    };
  }
  choose(active);
  if(!requested&&trials.has(file))trialPanel(file,line);
}
