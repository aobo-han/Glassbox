import {$,icon,esc,show} from './shared.js';
const inks=['teal','violet','amber'];
const attribute={浏览器:'browser',服务器:'host',数据库:'database'};
export function point(s){
  const place=s.place||(s.frame?'第 '+s.frame+' 帧':s.file?.split('/').at(-1)||'网页');
  let color=s.place==='服务器'?1:s.place==='数据库'?2:s.kind==='condition'?1:s.kind==='write'?2:0;
  const symbol=attribute[place]||({write:'save',condition:'swap',input:'click'}[s.kind]||'code');
  return {place,color:inks[color],symbol}
}
export function flow(run,focus){
  const el=$('path');
  const steps=run?.steps||[];
  if(!steps.length){el.innerHTML='<p class="empty">操作一次作品，就能在这里逐步回看。</p>';return}
  el.innerHTML=steps.map((s,i)=>{
    const label=esc(s.title),place=esc(point(s).place);
    return `<button data-step="${i}" class="node" aria-pressed="${focus===i}" title="${label}" aria-label="第 ${i+1} 步，${label}，${place}">
      <b>${i+1}</b><span>${label}</span></button>`;
  }).join('');
  center(el,el.querySelector('[aria-pressed=true]'));
}
export function center(el,node){
  if(!node)return;
  if(el.id==='path'){
    const x=node.getBoundingClientRect().left-el.getBoundingClientRect().left;
    if(x<0||x+node.offsetWidth>el.clientWidth)el.scrollLeft+=x+(node.offsetWidth-el.clientWidth)/2;
    return;
  }
  const y=node.getBoundingClientRect().top-el.getBoundingClientRect().top;
  if(y<0||y+node.offsetHeight>el.clientHeight)el.scrollTop+=y-el.clientHeight/2+node.offsetHeight/2;
}
function highlight(line){
  if(line.length>2600)return esc(line.slice(0,2600))+'…';
  const regex=/(\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:new|const|if|else|let|var|return|async|await|function|export|import|from|true|false|null|class)\b|\b\d+(?:\.\d+)?\b|[$\w]+(?=\s*\())/g;
  return line.split(regex).map((s,i)=>{
    if(i%2===0)return esc(s);
    const cls=s.startsWith('//')?'comment':/^['"]/.test(s)?'str':/^(new|const|if|else|let|var|return|async|await|function|export|import|from|class)$/.test(s)?'key':/^(true|false|null|\d)/.test(s)?'num':'func';
    return '<em class="'+cls+'">'+esc(s)+'</em>';
  }).join('');
}
export function snippet(project,file,line,full=false){
  if(!Object.hasOwn(project.sources,file))return '<p class="empty">本次操作未定位到源码。</p>';
  const lines=project.sources[file].split(/\r?\n/),lo=full?0:Math.max(0,line-4),hi=full?lines.length:Math.min(lines.length,line+3);
  return lines.slice(lo,hi).map((s,i)=>`<div class="line${i+lo+1===line?' target':''}" data-line="${i+lo+1}"><span>${i+lo+1}</span><code>${highlight(s)}</code></div>`).join('');
}
export function inspect(project,run,i,extras=true){
  const s=run?.steps[i];
  if(!s)return '<p class="empty">操作作品后，这里会显示步骤、数据和对应源码。</p>';
  const {symbol,place,color}=point(s);
  const data=Object.entries(s.values||{});
  const via=extras&&run.action==='gesture'&&run.projectId==='self'&&s.via?.length?
    '<h3>哪些代码调到了这里？</h3>'+s.via.map(v=>{
      const shared=v.file===run.shared?.file&&v.line===run.shared.line;
      return '<button class="quiet" data-file="'+esc(v.file)+'" data-at="'+esc(v.line)+'">'+
        (shared?'多处更新都经过这里 · ':'')+esc(v.file+':'+v.line)+'</button>';
    }).join(''):'';
  return `<div class="section">
    <div class="stepSummary">
      <div class="bar"><span class="kind ${color}">${icon(symbol,15)} ${esc(place)}</span><span class="push"></span><span class="muted">${run.recorded?'实录 · ':''}第 ${i+1} / ${run.steps.length} 步</span></div>
      ${run.sample?'<div class="sampleLabel">示例回放：'+esc(run.title)+'</div>':''}
      <h1>${esc(s.title)}</h1><p>${esc(s.detail)}</p>
    </div>
    ${Number.isFinite(s.elapsedMs)?`<small>记录开始后 +${s.elapsedMs} ms ${s.parent&&extras?` · <button class="quiet" data-step="${s.parent-1}">查看关联步骤 ${s.parent}</button>`:''}</small>`:''}
    ${data.length?`<h3>运行数据</h3>
    <dl>${data.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd class="${v===false?'no':v===true?'yes':''}">${esc(show(v))}</dd></div>`).join('')}</dl>`:''}
    <div class="bar heading"><h3>关联源码</h3><div class="push"></div><button data-file="${esc(s.file)}" data-at="${s.line}" class="quiet">查看文件 ${icon('expand',14)}</button></div>
    <div class="codeframe"><div class="codelabel">${icon('file',14)} ${esc(s.file)}<span class="push"></span><span>${s.line?'L'+s.line:''}</span></div>
    <div class="code">${snippet(project,s.file,s.line)}</div></div>
    ${via}
    ${extras?`<div class="bar extras"><button data-map="${esc(s.file)}">${icon('map')} 关联功能</button><button data-go="lab" ${run.options?.length?'':'disabled'}>${icon('flask')} 试着改一处</button></div>`:''}</div>`;
}
