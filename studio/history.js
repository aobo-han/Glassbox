import {icon,esc,modal} from './shared.js';
import {alignment} from './alignment.js';
import {versionInfo,snapshotRuns} from './records.js';
const stamp=t=>t?new Date(t).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'项目实录';
const sizes=r=>r.steps.length+' 步 · '+(r.results||[]).length+' 次实验 · '+(r.chat||[]).length+' 次追问';
function savedSize(s){
  if(!s.project.offline)return sizes(s.run);
  const rows=snapshotRuns(s);
  const total=key=>rows.reduce((n,r)=>n+(r[key]?.length||0),0);
  return rows.length+' 条操作 · '+total('results')+' 次实验 · '+total('chat')+' 次追问 · '+
    (s.view==='lab'&&s.run.results.length?'继续看实验':'回到第 '+(s.focus+1)+' 步');
}
export function renderHistory(project,runs,saved){
  const grouped=project.live||project.offline||saved.some(s=>s.project.offline);
  return `<h1>探索记录</h1>
    <h3>已保存到本机<small>${saved.length} 条</small></h3>
    ${saved.length?'<p>此浏览器保留了当时的源码、步骤、问答和实验。</p>':''}
    ${grouped?'<p>全栈项目的手动操作按每次打开分组保存。回看不会重复提交。</p>':''}
    ${saved.length?saved.map((s,i)=>{
      const status=versionInfo(project,s);
      const version=s.project.offline&&(status==='其他项目'||project.offline)?'保存版本':status;
      return `<div class="record">
      <button data-load="${i}">
        <strong>${esc(s.run.title)} <span>${esc(s.project.name)}</span></strong>
        <small><span>${stamp(s.time)}</span><span>${savedSize(s)}</span></small>
        <span class="version${/变化|复验/.test(version)?' no':''}">${version} · <code>${esc(s.project.version.slice(0,8))}</code></span>
        <span class="open">继续探索${icon('arrow')}</span>
      </button>
      <button class="square" data-export="${i}" title="导出 JSON" aria-label="导出 JSON">${icon('download')}</button>
      <button class="square" data-remove="${i}" title="删除保存" aria-label="删除保存">${icon('trash')}</button></div>`}).join(''):
    '<p class="empty">选中一条操作，点右上角的「保存」，下次就能在这里回看。</p>'}
    <h3>当前项目的操作<small>${runs.length} 条</small></h3>
    ${runs.length?runs.map((r,i)=>`<div class="record">
      <button data-recent="${i}">
        <strong>${esc(r.title)}</strong>
        <small><span>${r.sample?'内置样本':stamp(r.time)}</span><span>${sizes(r)}</span></small>
        <span class="open">查看步骤${icon('arrow')}</span>
      </button></div>`).join(''):'<p class="empty">还没有操作记录。</p>'}`;
}
function compareClicks(run,other){
  if(run.action!=='gesture'||other.action!=='gesture')return '';
  if(run.prediction||other.prediction){
    const a=run.prediction,b=other.prediction;
    const describe=p=>p?'原先'+p.before+'，点「'+p.clicked+'」后显示「'+p.after+'」':'没有记录预测选择';
    const difference=a&&b?(a.before!==b.before?'起点不同。':'')+(a.clicked!==b.clicked?'点选的预测不同。':''):'';
    return '<p>'+difference+'当前：'+esc(describe(a))+'；另一条：'+esc(describe(b))+'。</p>'+
      '<h3>工作台的同步写入</h3><p>下方只比较写入位置、调用路径和记录的属性。“内容变化：是”只说明这里变过，不能说明选项或判定相同。</p>';
  }
  if(!run.start&&!other.start)return '';
  const origin=r=>r.start?r.start.work+' · 第 '+r.start.step+' 步':'未记录';
  return '<p>'+(!run.start||!other.start?'起点记录不全。':origin(run)!==origin(other)?'起点不同。':'')+
    '当前：'+esc(origin(run))+'；另一条：'+esc(origin(other))+'。下方只比较工作台的同步写入，不能据此判断作品画面是否相同。</p>';
}
export function compare(runs,run,select){
  const chosen=runs.filter(r=>r.id!==run.id);
  const render=(i=0)=>{
    const other=chosen[i];
    modal('比较两次操作',`<p>当前：${esc(run.title)} · ${run.steps.length} 步</p>
      <select id="other" aria-label="另一条操作">${chosen.map((r,k)=>`<option value="${k}" ${i===k?'selected':''}>${esc(r.title)} · ${r.sample?'样本':stamp(r.time)}</option>`).join('')}</select>
      ${compareClicks(run,other)}${alignment(run.steps,other.steps,[runs.indexOf(run),runs.indexOf(other)])}`,'wide');
    document.getElementById('other').onchange=e=>render(Number(e.target.value));
    document.querySelectorAll('[data-compare]').forEach(b=>b.onclick=()=>{
      const [k,j]=b.dataset.compare.split(':').map(Number);
      select(runs[k].id,j);
    });
  };
  render();
}
export function download(s){
  const url=URL.createObjectURL(new Blob([JSON.stringify(s,null,2)],{type:'application/json'}));
  const a=document.createElement('a');
  a.href=url;a.download='Glassbox-'+s.time+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
