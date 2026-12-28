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
  if(!steps.length){el.innerHTML='<p class="empty">在上方作品中操作一次，查看实际经过的步骤。</p>';return}
  const cols=Math.min(Math.max(2,Math.floor((el.clientWidth-10)/143)),6,steps.length);
  const n=steps.length>cols?Math.ceil(steps.length/Math.ceil(steps.length/cols)):cols;
  el.style.setProperty('--cols',n);
  el.innerHTML=steps.map((s,i)=>{
    const row=Math.floor(i/n),flip=row%2,dir=i===steps.length-1?'':i%n===n-1?'south':flip?'west':'east';
    const {color,place}=point(s);
    return `<button data-step="${i}" class="node ${color} ${dir}" aria-pressed="${focus===i}" style="grid-row:${row+1};grid-column:${flip?n-i%n:i%n+1}" title="${esc(s.title)}">
      <b>${i+1}</b><span>${esc(s.title)}<small>${esc(place)}</small></span></button>`;
  }).join('');
  center(el,el.querySelector('[aria-pressed=true]'));
}
export function center(el,node){
  if(!node)return;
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
    <div class="bar"><span class="kind ${color}">${icon(symbol,15)} ${esc(place)}</span><span class="push"></span><span class="muted">第 ${i+1} / ${run.steps.length} 步</span></div>
    <h1>${esc(s.title)}</h1><p>${esc(s.detail)}</p>
    ${Number.isFinite(s.elapsedMs)?`<small>记录开始后 +${s.elapsedMs} ms ${s.parent&&extras?` · <button class="quiet" data-step="${s.parent-1}">查看关联步骤 ${s.parent}</button>`:''}</small>`:''}
    ${data.length?`<h3>运行数据 <small>已观察</small></h3>
    <dl>${data.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd class="${v===false?'no':v===true?'yes':''}">${esc(show(v))}</dd></div>`).join('')}</dl>`:''}
    <div class="bar heading"><h3>关联源码</h3><div class="push"></div><button data-file="${esc(s.file)}" data-at="${s.line}" class="quiet">完整文件 ${icon('expand',14)}</button></div>
    <div class="codeframe"><div class="codelabel">${icon('file',14)} ${esc(s.file)}<span class="push"></span><span>${s.line?'L'+s.line:''}</span></div>
    <div class="code">${snippet(project,s.file,s.line)}</div></div>
    ${via}
    ${extras?`<div class="bar extras"><button data-map="${esc(s.file)}">${icon('map')} 关联功能</button><button data-go="lab" ${run.options?.length?'':'disabled'}>${icon('flask')} 试着改一处</button></div>`:''}</div>`;
}
