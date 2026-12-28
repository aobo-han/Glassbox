import { icons,ico } from './glassbox/icons.js';
import { mount } from './glassbox/panel.js';
import { capture } from './glassbox/capture.js';
import { submit } from './web/login.js';
import * as page from './web/page.js';

const $=id=>document.getElementById(id);
icons(document);
const sources=await fetch('/glassbox/sources').then(r=>r.json());
const panel=mount(sources, page.revisit);
if(location.pathname==='/embedded'&&parent!==window){
  const resume=document.createElement('button');
  resume.id='resumeLive';resume.textContent='回到现场';resume.hidden=true;
  $('paper').append(resume);
  resume.onclick=()=>{page.revisit(null);resume.hidden=true;parent.postMessage({type:'resume'},location.origin)};
  window.addEventListener('message',e=>{
    if(e.source!==parent||e.origin!==location.origin||e.data?.type!=='review')return;
    page.revisit(e.data.snapshot);
    resume.hidden=!e.data.snapshot;
  });
}
let busy=false;
async function run(slow){
  if(busy)return;
  busy=true;
  panel.start();$('content').inert=true;
  const operation=crypto.randomUUID();
  const steps=[],trace=capture(steps,page.snapshot,operation);
  const start=performance.now();
  try{
    await submit($('login'),trace);
    const ms=performance.now()-start;
    // Nothing from the live form or DOM snapshot is uploaded as evidence.
    try{
      const points=steps.filter(s=>s.file.startsWith('web/')).map(({id,time,value})=>({id,time,value}));
      const res=await fetch('/api/record',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,points})});
      if(res.ok)steps[0].runId=(await res.json()).runId;
      else console.warn('这次操作未能完成证据关联。');
    }catch{console.warn('证据服务暂不可用，仍可回看。')}
    panel.finish(steps,ms,slow);
  }catch(e){
    page.showError('连接失败，请确认本地服务正在运行。');
    panel.cancel();console.error(e);
  }finally{
    busy=false;$('content').inert=false;
  }
  if(location.pathname==='/embedded'&&window.parent!==window){
    parent.postMessage({type:'manyu',id:steps[0]?.runId},location.origin);
  }
}
$('login').onsubmit=e=>{e.preventDefault();run(false)};
$('demo').onclick=()=>run(true);
$('wrong').onclick=()=>page.example($('wrong').textContent.startsWith('换'));
$('login').oninput=page.updateExamples;
$('togglePass').onclick=()=>{
  const show=$('passcode').type==='password';
  $('passcode').type=show?'text':'password';
  $('togglePass').setAttribute('aria-label',show?'隐藏口令':'显示口令');
  $('togglePass').innerHTML=ico(show?'hide':'eye',19);
};
$('logout').onclick=async()=>{
  if(busy)return;
  const res=await fetch('/api/logout',{method:'POST'});
  if(res.ok){page.loggedOut();panel.newLogin()}
};
if(location.pathname==='/embedded'&&parent!==window)parent.postMessage({type:'manyu-ready'},location.origin);
