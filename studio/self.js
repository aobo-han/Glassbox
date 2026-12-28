import {api,esc,icon,show,toast} from './shared.js';
import {checkedTrial} from './step-trial.js';

export function demo(){
  return api('/api/studio/self');
}

export function mount(container,project,{onRun,showUpdates}){
  const {actions,version}=project;
  const panel=document.createElement('section');
  panel.className='gb-self';
  panel.innerHTML=`<link rel="stylesheet" href="/studio/self.css">
    <h2>想看 Glassbox 怎样工作？</h2>
    <div class="self-actions">${actions.map(a=>`
      <button data-self-action="${esc(a.id)}" class="outline">
        ${icon('play',16)}<span>${esc(a.title)}<small>${esc(a.detail)}</small></span>
      </button>`).join('')}</div>
    <p data-self-notice role="status">${actions.length?'选择一项，运行后可以逐步回看工作台自己的代码。':'当前版本没有可运行的操作。'}</p>
    <p data-self-summary hidden></p>
    <div data-self-updates></div>
    <div data-self-step hidden></div>`;
  container.replaceChildren(panel);
  const buttons=panel.querySelectorAll('[data-self-action]');
  const notice=panel.querySelector('[data-self-notice]');
  const summary=panel.querySelector('[data-self-summary]');
  const updates=panel.querySelector('[data-self-updates]');
  const detail=panel.querySelector('[data-self-step]');
  let current,pending;

  function refreshUpdates(){
    if(current?.action==='gesture')showUpdates(updates,current);
    else updates.replaceChildren();
  }
  function seek(run,i){
    // A delayed response must not take the user away from an older record.
    if(current!==run&&pending?.observing)pending.controller.abort();
    if(current!==run){current=run;refreshUpdates()}
    for(const button of buttons)button.setAttribute('aria-current',String(button.dataset.selfAction===run.action));
    summary.textContent=run.summary;
    summary.hidden=detail.hidden=false;
    notice.textContent='';
    const s=run.steps[i];
    const values=Object.entries(s.values||{});
    detail.innerHTML=`<div class="bar">
      <strong>${i+1} / ${run.steps.length}　${esc(s.title)}</strong>
      ${run.options?.length?`<button class="quiet" data-go="lab">${icon('flask',15)} 试着改一项</button>`:''}
      </div><p>${esc(s.detail)}</p>
      ${values.length?`<dl>${values.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(show(v))}</dd></div>`).join('')}</dl>`:''}`;
  }
  async function request(action,optionId,from){
    if(pending)throw Error('上一次运行还没结束，请稍候。');
    const observing=optionId===undefined,controller=new AbortController();
    pending={observing,controller};
    for(const button of buttons)button.disabled=true;
    notice.classList.remove('no');
    notice.textContent=observing?'正在运行，收集这一次的执行步骤…':'正在核对两次运行的差别…';
    try{
      const result=await api('/api/studio/self/run',{action,version,optionId,from},controller.signal);
      controller.signal.throwIfAborted();
      if(observing&&(result.version!==version||result.action!==action||!result.steps?.length)){
        throw Error('记录与这次操作不匹配，请重新打开「Glassbox 自身」。');
      }
      return result;
    }finally{
      pending=null;
      for(const button of buttons)button.disabled=false;
      notice.textContent='';
    }
  }
  async function observe(action,from){
    if(pending)return;
    try{
      const run=await request(action,undefined,from);
      onRun(run);
      seek(run,run.focus??0);
      if(summary.offsetTop+summary.offsetHeight>container.clientHeight)container.scrollTop=summary.offsetTop;
    }catch(e){
      if(e.name==='AbortError')return;
      notice.classList.add('no');
      notice.textContent=e.message+' 可重新选择操作。';
    }
  }
  for(const button of buttons)button.onclick=()=>observe(button.dataset.selfAction);
  return {
    seek,refreshUpdates,
    reload:()=>current?.action==='gesture'?toast('这是一次真实点击的记录。请用「观察工作台」重新观察。'):
      current?observe(current.action,current.from):buttons[0]?.focus(),
    async experiment(run,id){
      const result=await request(run.action,id,run.from);
      return run.action==='gesture'?checkedTrial(run,result):result;
    },
    destroy:()=>pending?.controller.abort()
  };
}
