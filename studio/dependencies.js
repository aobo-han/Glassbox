import {esc,icon} from './shared.js';

// A static edge is always an explicit source reference. Never infer it from ordering.
export function moduleEdges(project){
  const sources=project.sources;
  const edges=project.dependencies?[...project.dependencies]:[];
  if(!edges.length&&project.id==='manyu'){
    for(const [from,text] of Object.entries(sources)){
      text.split('\n').forEach((line,i)=>{
        const spec=line.match(/^import\s+.+?\s+from\s+['"]([.][^'"]+)['"]/);
        if(!spec)return;
        const to=new URL(spec[1],'https://local.invalid/'+from).pathname.slice(1);
        if(Object.hasOwn(sources,to))edges.push({from,to,line:i+1});
      });
    }
  }
  return edges.filter(e=>Object.hasOwn(sources,e.from)&&Object.hasOwn(sources,e.to)&&Number.isInteger(e.line)&&e.line>0);
}
function edgeCurves(n,height,reverse){
  const points=Array.from({length:n},(_,i)=>{
    const y=height/2+(i-(n-1)/2)*65;
    return `<path d="M0 ${reverse?height/2:y} C50 ${reverse?height/2:y} 50 ${reverse?y:height/2} 96 ${reverse?y:height/2}" />`;
  });
  return `<svg preserveAspectRatio="none" viewBox="0 0 100 ${height}" aria-hidden="true">${points.join('')}</svg>`;
}
export function moduleView({project,sites,run,focus,file,select,source},container){
  const files=Object.keys(project.sources),edges=moduleEdges(project);
  const hitCount=key=>sites.get(key)?.ops.length||0;
  const row=(f,active=false)=>`<button class="module-file" data-name="${esc(f)}" aria-pressed="${active}">
    ${icon(f.endsWith('.json')?'database':'file',16)}<span>${esc(f)}<small>${hitCount(f)?hitCount(f)+' 次操作经过':'未记录到操作'}</small></span></button>`;
  const group=files=>`<div class="dep-set">${files.map(f=>row(f)).join('')||'<small>无直接引用</small>'}</div>`;
  const choose=f=>{
    const incoming=edges.filter(e=>e.to===f),outgoing=edges.filter(e=>e.from===f);
    const before=[...new Set(incoming.map(e=>e.from))],after=[...new Set(outgoing.map(e=>e.to))];
    const h=Math.max(2,before.length,after.length)*65;
    const used=sites.get(f)?.ops||[];
    container.innerHTML=`<div class="dep-top"><select id="moduleFile" aria-label="选择文件">${files.map(name=>`<option ${f===name?'selected':''}>${esc(name)}</option>`).join('')}</select>
      <button data-src="${esc(f)}" data-pos="1">${icon('code')} 查看文件</button></div>
      <p>图中是源码声明的直接引用。文件被引用，不代表这次操作执行了其中的代码。</p>
      <div class="dep-graph gm-board">
        <div class="dep-labels"><span>谁引用了它</span><span>选择的文件</span><span>它引用了谁</span></div>
        <div class="dep-tree" style="--height:${h}px">${group(before)}${edgeCurves(before.length,h,false)}${row(f,true)}${edgeCurves(after.length,h,true)}${group(after)}</div>
      </div>
      <h3>引用依据</h3>
      ${incoming.concat(outgoing).map(e=>{
        const text=project.sources[e.from].split('\n')[e.line-1]||'';
        return `<button class="dep-source" data-src="${esc(e.from)}" data-pos="${e.line}"><b>${esc(e.from)} : ${e.line}</b>
        <code>${esc(text.trim().slice(0,120))}</code>${icon('arrow')}</button>`;
      }).join('')||'<p>没有找到与该文件有关的直接引用。</p>'}
      <h3>实际经过 · ${used.length} 次操作</h3>
      <div class="dep-hits">${used.map(op=>{
        const hits=op.files.get(f),hit=hits.find(h=>!h.caller)||hits[0];
        return `<button data-run="${esc(op.run.id)}" data-index="${hit.index}">${esc(op.run.title)}${hit.caller?' · 经由调用':''} ${icon('arrow',14)}</button>`;
      }).join('')||'<p>没有操作记录，暂时不能判断修改它会影响哪些功能。</p>'}</div>`;
    container.querySelector('select').onchange=e=>choose(e.target.value);
  };
  container.onclick=e=>{
    const b=e.target.closest('button');
    if(!b)return;
    const d=b.dataset;
    if(d.name)choose(d.name);
    if(d.src)source(d.src,+d.pos);
    if(d.run)select(d.run,+d.index);
  };
  choose(files.includes(file)?file:run?.steps[focus]?.file||project.entry||files[0]);
}
