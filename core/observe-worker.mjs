import {posix} from 'node:path';
import {readWorkspace} from './workspace.mjs';
import {buildPages} from './observe-build.mjs';
import {origin,mime,launch,plainPages} from './observe-page.mjs';
import {inspectStorage,refresh,reloadReport} from './observe-reload.mjs';

// Installed before application scripts. Only collect activity inside the
// click window. Never send DOM events, objects, form values or storage data.
function record(){
  const events=[],state=new Map(),before=new Map();
  let active=false;
  const scalar=value=>typeof value==='boolean'||Number.isFinite(value)||
    (typeof value==='string'&&/^[\p{L}\d _-]{0,28}$/u.test(value))?value:null;
  globalThis.__gbEvent=(file,line,kind,label,value)=>{
    if(kind==='hook'||kind==='visible'){
      const v=kind==='visible'?!!value:Array.isArray(value)?scalar(value[0]):null;
      const key=file+':'+line+':'+label;
      if(v!==null&&state.size<200&&!/pass|secret|token|key|email|phone|user|name/i.test(label)){
        state.set(key,v);
        if(active&&before.has(key)&&before.get(key)!==v&&events.length<400)
          events.push({file,line,kind,label,prev:before.get(key),next:v});
      }
    }else if(active&&events.length<400&&['render','call','handler','condition','invoke','state','network-call'].includes(kind)){
      const event={file,line,kind,label};
      if(kind==='condition')event.test=!!value;
      events.push(event);
    }
    return value;
  };
  globalThis.__gbBegin=()=>{
    for(const [key,value] of state)before.set(key,value);
    active=true;
  };
  globalThis.__gbEnd=()=>{active=false;return events};
}

// Read visible output and semantics only. Ignore form values and the marker
// used to disambiguate the original JSX attribute from similar-looking controls.
function snapshot(compare){
  const visible=node=>!!node.getClientRects().length&&getComputedStyle(node).visibility==='visible';
  const tidy=s=>s.replace(/\s+/g,' ').trim().slice(0,100);
  const text=(document.body.innerText||'').split('\n').map(tidy).filter(Boolean).slice(0,350);
  const semantic=[],heads=[];
  for(const n of document.querySelectorAll('h1,h2,h3,[role=heading],[role=alert]')){
    if(visible(n)&&heads.length<20)heads.push(tidy(n.innerText));
  }
  for(const node of document.querySelectorAll('input,textarea,select,[aria-selected],[aria-pressed],[aria-expanded]')){
    if(!visible(node))continue;
    const name=tidy(node.getAttribute('aria-label')||node.innerText||node.placeholder||node.tagName);
    for(const attr of ['aria-selected','aria-pressed','aria-expanded']){
      const labels={'aria-selected':['取消选中','选中'],'aria-pressed':['松开','按下'],'aria-expanded':['折叠','展开']};
      if(node.hasAttribute(attr))semantic.push(labels[attr][Number(node.getAttribute(attr)==='true')]+'「'+name+'」');
    }
    if(node.type==='submit')semantic.push('提交按钮');
    else if(node.type)semantic.push((node.tagName==='SELECT'?'选择框':'输入框')+'「'+(node.labels?.[0]?.innerText.trim()||name).slice(0,65)+'」');
    if(compare&&['radio','checkbox'].includes(node.type))semantic.push(node.checked?'已勾选':'未勾选');
    if(semantic.length>80)break;
  }
  const palette=new Set();
  if(compare){
    const nodes=document.getElementsByTagName('*');
    for(let i=0;i<Math.min(nodes.length,100);i++){
      const node=nodes[i];
      if(!visible(node))continue;
      const style=getComputedStyle(node);
      palette.add(style.color+' / '+style.backgroundColor);
    }
  }
  return {text,heads,semantic,paint:[...palette].sort(),path:location.pathname,stores:[localStorage.length,sessionStorage.length]};
}

async function exercise(browser,pages,action,traced,target,remove=false){
  const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,
    locale:'zh-CN',viewport:{width:1280,height:820},reducedMotion:'reduce'});
  try{
    const requests=[],errors=[],resources=new Set();
    let clicking=false;
    await context.setOffline(true);
    await context.routeWebSocket('**/*',socket=>socket.close());
    await context.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url());
      const track=['fetch','xhr'].includes(req.resourceType());
      if(clicking&&track&&requests.length<30)requests.push(req.method());
      let path;
      try{path=decodeURIComponent(url.pathname.slice(1))||'index.html'}catch{return route.abort()}
      if(url.origin!==origin||req.method()!=='GET'||!pages.has(path))return route.abort();
      if(target&&!action.tag)resources.add(posix.join(posix.dirname(action.entry),path));
      const type=mime[posix.extname(path).slice(1)]||'application/octet-stream';
      const contentType=/^text\/|javascript|json/.test(type)?type+'; charset=utf-8':type;
      return route.fulfill({body:pages.get(path),contentType});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(4500);
    page.on('pageerror',err=>{if(errors.length<5)errors.push(err.name)});
    page.on('dialog',d=>d.dismiss().catch(()=>{}));
    if(traced)await page.addInitScript(record);
    await page.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:10000});
    const candidates=page.locator(action.tag||'button, a, input[type=button], [role=button], [role=tab], [onclick]');
    const match=()=>candidates.evaluateAll((nodes,label)=>nodes.flatMap((node,index)=>{
      if(!node.getClientRects().length||getComputedStyle(node).visibility==='hidden')return [];
      const name=node.getAttribute('aria-label')||node.innerText||(node.type==='button'&&node.value)||node.title||'';
      return name.replace(/\s+/g,' ').trim()===label?[index]:[];
    }),action.label);
    let found=await match();
    for(let i=0;!found.length&&i<24;i++){
      await page.waitForTimeout(100);
      found=await match();
    }
    if(!found.length)throw Error('首页没有显示「'+action.label+'」。可能需要先导航、登录或加载数据，未执行点击。');
    if(found.length!==1)throw Error('页面有多个同名控件「'+action.label+'」，无法确定目标，未执行点击。');
    const control=candidates.nth(found[0]);
    if(traced&&action.tag){
      const marker=encodeURIComponent(action.file)+':'+action.line+':'+action.column;
      if(await control.getAttribute('data-glassbox-site')!==marker)
        throw Error('当前显示的同名控件与选中源码不是同一处，未能核实调用路径。');
    }

    if(await control.isDisabled())throw Error('「'+action.label+'」当前不可点击，未执行操作。');
    const before=await page.evaluate(snapshot,!!target);
    const initial=target&&await inspectStorage(page,target);
    if(traced)await page.evaluate(()=>globalThis.__gbBegin());
    clicking=true;
    try{await control.click({timeout:2500})}
    catch{throw Error('无法点击「'+action.label+'」，可能被遮挡或已离开页面。')}
    await page.waitForTimeout(500);
    const after=await page.evaluate(snapshot,!!target);
    const events=traced?await page.evaluate(()=>globalThis.__gbEnd?.()||[]):[];
    clicking=false;
    const result={before,after,events,requests,errors:errors.slice()};
    if(target){
      result.initial=initial;
      result.stored=await inspectStorage(page,target);
      try{result.reload=await refresh(page,target,remove,snapshot)}
      catch{ /* Keep the click evidence; no conclusion without a successful reload. */ }
      result.reloadErrors=errors.length-result.errors.length;
      result.resources=[...resources];
    }
    return result;
  }finally{await context.close()}
}

function changes({before,after}){
  const rows=[];
  const diff=(a,b)=>[...new Set(a.filter(x=>!b.includes(x)))].slice(0,5);
  const headingChanged=JSON.stringify(before.heads)!==JSON.stringify(after.heads);
  for(const key of [headingChanged?'heads':'text','semantic']){
    const added=diff(after[key],before[key]),gone=diff(before[key],after[key]);
    if(key==='heads'&&added.length===1&&gone.length===1)rows.push('页面标题：'+gone[0]+' → '+added[0]);
    else{
      if(added.length)rows.push((key==='semantic'?'控件变化：':'页面出现：')+added.join(' · '));
      if(gone.length&&key!=='semantic')rows.push('页面不再显示：'+gone.join(' · '));
    }
  }
  if(before.path!==after.path)rows.push('页面路径变化');
  for(const [i,name] of ['localStorage','sessionStorage'].entries()){
    if(before.stores[i]!==after.stores[i])rows.push(name+' 项数：'+before.stores[i]+' → '+after.stores[i]);
  }
  return rows;
}

function report(project,action,base,trace){
  const same=['before','after','requests','errors','initial','stored'].every(key=>JSON.stringify(base[key])===JSON.stringify(trace[key]));
  const rows=changes(base),sites=[],others=[],seen=new Set();
  const kinds={call:'进入',handler:'处理',render:'渲染',invoke:'调用',condition:'判断',state:'赋值','network-call':'请求',hook:'状态',visible:'显示条件'};
  const lines=new Map();
  const state=[];
  if(same)for(const event of trace.events){
    const {file,line,kind,label}=event;
    if(!Object.hasOwn(project.sources,file)||!Number.isInteger(line)||line<1||
      !Object.hasOwn(kinds,kind)||typeof label!=='string')continue;
    if(!lines.has(file))lines.set(file,project.sources[file].split('\n'));
    if(!lines.get(file)[line-1]?.trim())continue;
    let detail=label.slice(0,70);
    if(kind==='visible')detail+=event.next?'：假 → 真':'：真 → 假';
    if(kind==='hook'){
      // Only print string values already present as literals in the code.
      const show=v=>typeof v==='boolean'||typeof v==='number'?String(v):
        typeof v==='string'&&v.length<30&&["'",'"'].some(q=>project.sources[file].includes(q+v+q))?JSON.stringify(v):'…';
      const a=show(event.prev),b=show(event.next);
      detail+=a===b?' 已变化':'：'+a+' → '+b;
      state.push(detail);
    }
    if(kind==='condition')detail+=' → '+(event.test?'真':'假');
    const key=[file,line,kind,detail].join(':');
    if(seen.has(key))continue;
    seen.add(key);
    if(kind==='handler'||kind==='invoke')detail=detail.replace(/\(.*/,'');
    const secondary=(kind==='handler'&&/\.(?:map|filter|reduce|some|every|find|forEach)$/.test(detail))||
      (sites.length>=5&&(kind==='condition'||kind==='render'||kind==='call'));
    (secondary?others:sites).push({file,line,label:kinds[kind]+' · '+detail,kind});
    if(sites.length+others.length>=80)break;
  }
  const summary=['点击「'+action.label+'」 · '+(same?'两次运行的可见结果一致':'两次运行结果不一致，仅列原版页面变化，不能确认源码路径。'),
    ...new Set(state.slice(0,5)),...rows,
    !rows.length?'点击后 500 毫秒内未看到文字、控件或存储项数变化。':'',
    base.requests.length?'观察到 '+base.requests.length+' 次页面请求尝试（'+base.requests.join('、')+'），未连接外部服务。':'点击后 500 毫秒内未观察到 fetch / XHR 请求。',
    base.errors.length?'页面出现 '+base.errors.length+' 个运行错误，结果可能不完整。':'',
    sites.length?'点击后记录到的源码位置（按首次出现排列）：':'未取得可定位的执行记录。'];
  return {kind:'browser',text:summary.filter(Boolean).join('\n'),sites,threads:[],others};
}

async function run({version,action,reload}){
  const root=process.cwd(),project=readWorkspace(root);
  if(project.version!==version)throw Error('源码已改变，请刷新后重试。');
  const {baseline,observed}=action.tag?await buildPages(root,project,action.entry):plainPages(project,action);
  const browser=await launch();
  try{
    if(reload){
      // Interleave treatments so a time-dependent change is less likely to
      // coincide with an intervention. No page shares storage with another.
      const [base,removed]=await Promise.all([
        exercise(browser,baseline,action,false,reload),exercise(browser,baseline,action,false,reload,true)
      ]);
      const [trace,repeat]=await Promise.all([
        exercise(browser,observed,action,true,reload),exercise(browser,baseline,action,false,reload,true)
      ]);
      const result=report(project,action,base,trace);
      const {experiment,text}=reloadReport(reload,base,trace,removed,repeat);
      // A separate startup script or stylesheet may control the refreshed
      // page even though it is absent from the click handler's call graph.
      experiment.resources=[...new Set([base,trace,removed,repeat].flatMap(r=>r.resources))]
        .filter(file=>Object.hasOwn(project.sources,file)).sort();
      return {...result,experiment,text:text+'\n\n仅点击阶段的证据：\n'+result.text};
    }
    const base=await exercise(browser,baseline,action,false);
    const trace=await exercise(browser,observed,action,true);
    return report(project,action,base,trace);
  }finally{await browser.close()}
}

process.once('message',async message=>{
  let reply;
  try{reply={result:await run(message)}}
  catch(error){reply={error:(error.message||'自动观察失败。').slice(0,450)}}
  process.send(reply,()=>process.exit(0));
});
