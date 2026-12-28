// Runs only in a separate opaque origin. No persistent browser storage,
// network, real account, or parent document is available to the copy.
export function boot({port,app,probe,tape,clock}){
  document.currentScript.remove();
  let stopped=false,timer,started=false,group=false,prior='',notice='';
  const entries=[];
  // Reuse values actually read by the application, not a replacement clock
  // for timers, performance.now or user actions.
  const realNow=Date.now,reads=[];
  Date.now=()=>{
    const value=clock?.[reads.length]??realNow();
    if(reads.length<4097)reads.push(value);
    return value;
  };
  const post=(type,payload)=>{if(!stopped)port.postMessage({type,payload})};
  function fail(message){post('error',String(message).slice(0,260));stopped=true;clearTimeout(timer)}
  window.addEventListener('error',e=>fail(e.message||'应用无法运行'));
  window.addEventListener('unhandledrejection',e=>fail(e.reason?.message||'异步操作未完成'));
  window.alert=v=>{notice=String(v).slice(0,120)};
  const delay=n=>new Promise(ok=>setTimeout(ok,n));
  const visible=()=>document.body.innerText.replace(/\s+/g,' ').trim().slice(0,22000)+(notice?' · '+notice:'');
  function insert(text){
    const node=document.createElement('script');node.textContent=text;
    document.body.append(node);node.remove();
  }
  const css=document.createElement('style');
  css.textContent=app.css;
  document.head.append(css);
  const path=node=>{
    const chain=[];
    while(node&&node!==document.body){
      if(!node.parentElement)return '';
      chain.unshift(node.localName+':nth-child('+(Array.prototype.indexOf.call(node.parentElement.children,node)+1)+')');
      node=node.parentElement;
    }
    return chain.join(' > ');
  };
  function commit(){
    if(stopped)return;
    group=false;
    const steps=window.__gbTrace.read(),dropped=window.__gbTrace.dropped;
    const after=visible();
    const rect=[innerWidth,innerHeight];
    post('run',{steps,dropped,prior,after,notice,rect,clock:reads,tape:entries.slice(0,48),cut:entries.length>48||after.length>=22000||reads.length>4096});
  }
  function take(e){
    if(stopped||e.target===document.body)return;
    const node=e.target;
    if(node.matches('input[type=password],input[type=file]'))return fail('此工作台不采集密码或上传操作。');
    if(!['Enter','Escape','ArrowDown','ArrowUp',' '].includes(e.key)&&e.type==='keydown')return;
    if(!started)return;
    if(e.type==='input'&&node.matches('input[type=checkbox],input[type=radio]'))return;
    if(e.type==='click'&&node.matches('input[type=checkbox],input[type=radio]')&&group&&
      entries.at(-1)?.type==='click'&&document.querySelector(entries.at(-1).target)?.closest('label')?.control===node)return;
    if(!group){window.__gbTrace.reset();prior=visible();notice='';group=true}
    const target=path(node);
    if(!target)return;
    const label=(node.closest('button,label,[role=button]')?.textContent||node.getAttribute('aria-label')||node.title||node.innerText||node.localName).trim().replace(/\s+/g,' ').slice(0,32);
    const step={type:e.type,target,label,key:e.key,value:e.type==='input'?String(node.value||'').slice(0,512):undefined};
    entries.push(step);
    clearTimeout(timer);if(!tape)timer=setTimeout(commit,app.settle);
  }
  function fire(action){
    const node=document.querySelector(action.target);
    if(!node)throw Error('副本没有找到原操作元素。');
    if(action.type==='click')node.click();
    if(action.type==='keydown')for(const type of ['keydown','keyup'])node.dispatchEvent(new KeyboardEvent(type,{key:action.key,code:action.key,keyCode:action.key==='Enter'?13:0,bubbles:true,cancelable:true}));
    if(action.type==='input'){
      const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value')?.set;
      if(!setter)throw Error('此控件暂不能重放。');
      setter.call(node,action.value);
      node.dispatchEvent(new Event('input',{bubbles:true}));
    }
  }
  async function run(){
    document.body.innerHTML=app.html;
    document.addEventListener('submit',e=>e.preventDefault(),true);
    document.addEventListener('click',e=>{if(e.target.closest('a[href]'))e.preventDefault()},true);
    for(const type of ['input','click','keydown'])document.addEventListener(type,take,true);
    insert(probe);insert(app.js);
    await delay(app.settle);
    if(stopped)return;
    started=true;
    if(tape){
      for(const action of tape){fire(action);await delay(app.settle);group=false}
    }
    commit();
  }
  run().catch(e=>fail(e.message));
}
