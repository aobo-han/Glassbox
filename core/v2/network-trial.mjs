import {createHash} from 'node:crypto';
import {buildPages} from '../observe-build.mjs';
import {connect} from '../observe-network.mjs';
import {launch,origin,plainPages} from '../observe-page.mjs';

// Only equality of visible states matters. Don't export DOM text, form data,
// request bodies, URLs or fingerprints in the report.
async function visibleState(){
  async function fingerprint(value){
    const bytes=new TextEncoder().encode(JSON.stringify(value));
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join(',');
  }
  const controls=[];
  for(const el of document.querySelectorAll('button,a,input,select,textarea,[role],[aria-expanded],[aria-pressed],[aria-selected]')){
    const style=getComputedStyle(el);
    if(!el.getClientRects().length||style.visibility!=='visible')continue;
    controls.push([el.tagName,el.type,el.disabled,el.checked,el.selectedIndex,style.color,style.backgroundColor,
      ...['role','aria-expanded','aria-pressed','aria-selected','aria-disabled','aria-checked'].map(attr=>el.getAttribute(attr))]);
  }
  return Promise.all([fingerprint(document.body.innerText),fingerprint(controls)]);
}

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const inconclusive=reason=>({different:null,rows:[],summary:'证据不足：'+reason+'。'});
const body=Buffer.from('{}').toString('base64');

async function measure(browser,pages,project,action,status){
  // Reuse the offline observer's request interception, original-page assets,
  // local API aliases and service worker / WebSocket blocks. No live backend.
  let active=false,target,first;
  const api=await connect(browser,new Map(pages),project,action,{
    async send(request){
      let code=200;
      // Concurrent fetches can both reach this await. Claim the first slot
      // synchronously afterwards, and check the browser's request order too.
      const url=first&&new URL(first.url());
      if(active&&url&&request.method===first.method()&&request.path===url.pathname+url.search&&
         await api.page.evaluate(()=>globalThis.__gbTrialClicked)&&!target){
        target=createHash('sha256').update(first.url()).update(JSON.stringify(request)).digest('hex');
        code=status;
      }
      return {status:code,headers:{'content-type':'application/json','access-control-allow-origin':origin},body};
    }
  });
  const {page}=api;
  try{
    const startup=await api.run(()=>page.goto(origin+'/',{waitUntil:'domcontentloaded'}));
    if(startup.errors)return;
    const controls=page.locator(action.tag||'button,a,input[type=button],input[type=submit],[role=button],[role=tab],[onclick]');
    const matches=await controls.evaluateAll((list,label)=>list.flatMap((el,i)=>{
      if(!el.getClientRects().length||getComputedStyle(el).visibility!=='visible')return [];
      const name=el.getAttribute('aria-label')||el.innerText||el.value||el.title||'';
      return name.replace(/\s+/g,' ').trim()===label?[i]:[];
    }),action.label);
    if(matches.length!==1)return;
    const element=await controls.nth(matches[0]).elementHandle();
    if(await element.isDisabled())return;
    await element.evaluate(el=>window.addEventListener('click',e=>{
      if(e.isTrusted&&e.composedPath().includes(el))globalThis.__gbTrialClicked=true;
    },{capture:true,once:true}));
    const before=await page.evaluate(visibleState);
    page.on('request',req=>{
      if(active&&['fetch','xhr'].includes(req.resourceType()))first??=req;
    });
    active=true;
    const result=await api.run(()=>element.click({timeout:2500}));
    active=false;
    if(result.errors||!target||!first||!result.requests.length||
       result.requests.filter(r=>r.status!==200).length!==Number(status!==200)||(await first.response())?.status()!==status||
       await first.headerValue('sec-fetch-mode')==='no-cors')return;
    return {before,target,after:await page.evaluate(visibleState)};
  }finally{await page.context().close()}
}

export async function networkTrial(root,project,action,signal){
  signal?.throwIfAborted();
  const {baseline}=action.tag?await buildPages(root,project,action.entry,signal,{journey:true}):plainPages(project,action);
  // The workspace has already decoded HTML to Unicode. The offline transport
  // uses text/html without a charset; preserve labels on pages without a meta.
  baseline.set('index.html','\uFEFF'+baseline.get('index.html').toString().replace(/^\uFEFF/,''));
  const browser=await launch();
  const close=()=>browser.close().catch(()=>{});
  signal?.addEventListener('abort',close,{once:true});
  try{
    signal?.throwIfAborted();
    const run=code=>measure(browser,baseline,project,action,code);
    const [base,variant]=await Promise.all([run(200),run(422)]);
    if(!base||!variant)return inconclusive('没有唯一可点击的目标、未命中请求或页面出现错误');
    const [repeat,control]=await Promise.all([run(422),run(200)]);
    signal?.throwIfAborted();
    if(!same(base,control)||!same(variant,repeat))return inconclusive('同组的两次运行未能稳定复现');
    if(base.target!==variant.target||!same(base.before,variant.before))
      return inconclusive('两组点击前的页面或首条请求不一致');
    const rows=['页面文字','控件状态'].map((name,i)=>{
      const initial=base.before[i],left=base.after[i],right=variant.after[i];
      const describe=value=>value===initial?'与点击前一致':value===left?'显示 A':'显示 B';
      return {name,baseline:describe(left),variant:describe(right),changed:left!==right};
    });
    const different=rows.some(r=>r.changed);
    return {rows,different,summary:'浏览器首条请求的模拟状态码从 200 改为 422，两组各测两次，'+
      (different?'页面显示有变化。':'未观察到页面显示差异。')};
  }catch{
    signal?.throwIfAborted();
    return inconclusive('离线页面未完成点击或观察');
  }finally{
    signal?.removeEventListener('abort',close);
    await close();
  }
}
