import {parse} from '../studio/importer/acorn.js';
import {choices,controls,entries,measures,positionTrial,follow} from '../studio/step-trial.js';
import {loginInfo} from './studio.mjs';
import {simulate} from './isolate.mjs';
import {describeRun} from './sample.mjs';
import {launch,openWorkbench} from './self-browser.mjs';
import {isDeepStrictEqual} from 'node:util';

// Only approved statements or an early return guard in our own sources can
// be gated. In particular a line like stop();step(i);revealStep() is NOT a
// single intervention. Never accept a path or an expression from the client.
export function switchSites(sources){
  const sites=[];
  const order=['call','detail','topic','focus','record','message','reuse'];
  for(const file of ['studio/app.js','studio/login.js','web/page.js']){
    const src=sources[file];
    const ast=parse(src,{ecmaVersion:'latest',sourceType:'module',locations:true});
    function visit(node){
      if(!node?.type)return;
      if(file==='web/page.js'&&node.type==='IfStatement'&&!node.alternate&&
        node.consequent.type==='ReturnStatement'&&!node.consequent.argument&&node.test.operator==='==='&&
        node.test.left.name==='key'&&node.test.right.name==='lastFrame'){
        sites.push({file,line:node.loc.start.line,kind:'reuse',label:'即使画面相同，也不提前返回',
          start:node.start,end:node.end});
      }
      if(node.type==='ExpressionStatement'){
        const e=node.expression,line=e.loc.start.line;
        const add=(kind,label)=>sites.push({kind,label,file,line,start:e.start,end:e.end});
        if(file==='studio/app.js'){
          if(e.type==='CallExpression'&&e.callee.name==='step')add('call','跳过这次切换调用');
          if(e.type==='AssignmentExpression'&&e.operator==='='){
            const target=src.slice(e.left.start,e.left.end);
            if(target==='focus'&&e.right.type==='AssignmentExpression'&&e.right.operator==='='&&
                src.slice(e.right.left.start,e.right.left.end)==='run.focus'&&e.right.right.name==='i'){
              add('focus','不更新工作台位置（focus）');
              add('record','不更新这条操作的位置（run.focus）');
            }
            if(target==="$('inspect').innerHTML")add('detail','跳过详情更新');
            if(target==="$('topic').textContent")add('topic','跳过提问位置更新');
          }
        }else if(e.type==='CallExpression'&&e.callee.property?.name==='postMessage'&&
          e.arguments[0]?.properties?.some(p=>p.key?.name==='type'&&p.value?.value==='review'))
          add('message','拦下发给作品的回看消息');
      }
      for(const value of Object.values(node)){
        if(Array.isArray(value))value.forEach(visit);
        else if(value?.type)visit(value);
      }
    }
    visit(ast);
  }
  return sites.filter(s=>sites.filter(t=>s.file===t.file&&s.line===t.line&&s.kind===t.kind).length===1)
    .sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind));
}

function instrument(sources,{file,kind,start,end}){
  const src=sources[file];
  const original=src.slice(start,end);
  let gate='globalThis.__skipSite()||('+original+')';
  if(kind==='reuse')gate='{if(!parent.__skipSite()){'+original+'}}';
  if(positionTrial(kind)){
    const kept=kind==='focus'?'run.focus=i':'focus=i';
    gate='globalThis.__skipSite()?('+kept+'):('+original+');'+
      'if(globalThis.trialActive)globalThis.positions={desk:focus+1,stored:run.focus+1}';
  }
  return {...sources,[file]:src.slice(0,start)+gate+src.slice(end)};
}

function init(){
  if(parent===window){
    window.__skipSite=()=>{
      if(!window.trialActive)return false;
      window.hitCount++;
      return window.skip;
    };
    return;
  }
  // A marker sent after the click must be handled AFTER previously queued
  // review messages, even when revisit() correctly decides not to redraw.
  let reviews=0;
  addEventListener('message',e=>{
    if(e.source!==parent||e.origin!==location.origin)return;
    if(e.data?.type==='review')reviews++;
    if(e.data==='finish-review')e.ports[0].postMessage(reviews);
  });
}

async function read(page){
  return page.evaluate(async()=>{
    const frame=document.querySelector('#projectArea iframe');
    const reviews=await new Promise((resolve,reject)=>{
      const {port1,port2}=new MessageChannel();
      const timer=setTimeout(()=>reject(Error('回看页面未回应。')),2000);
      port1.onmessage=e=>{clearTimeout(timer);port1.close();resolve(e.data)};
      frame.contentWindow.postMessage('finish-review',location.origin,[port2]);
    });
    const cover=frame.contentDocument.querySelector('.snapshot');
    const replaced=!!cover&&cover!==window.previousCover;
    window.previousCover=cover;
    const selected=document.querySelectorAll('#path [aria-pressed=true]');
    const detail=document.querySelector('#inspect .muted')?.textContent.match(/第 (\d+) \//);
    const topic=document.querySelector('#topic').textContent.match(/^第 (\d+) 步/);
    if(selected.length!==1||!detail||!topic||!!cover===frame.contentDocument.querySelector('#resumeLive').hidden)
      throw Error('未能读到完整的副本画面。');
    let label=null;
    if(cover){
      const frameLabel=cover.querySelector('form').hidden?cover.querySelector('article h1'):
        cover.querySelector('[role=alert]:not([hidden])')||cover.querySelector('form button[type=submit]');
      if(!cover.inert||!frameLabel?.getClientRects().length)throw Error('未能确认副本的回看文字。');
      label=frameLabel.innerText.trim();
    }
    return {reviews,metrics:{path:Number(selected[0].dataset.step)+1,detail:+detail[1],topic:+topic[1],
      frame:label,replaced}};
  });
}

// Feed a different, locally simulated operation through the real frame →
// workbench hand-off, then select the original record with the real dropdown.
async function returnTo(page,original,other){
  const address=new URL('/api/studio/run/'+other.id,page.url()).href;
  await page.route(address,r=>r.request().method()==='GET'?r.fulfill({json:other}):r.abort(),{times:1});
  await page.frameLocator('#projectArea iframe').locator('body').evaluate((_,id)=>{
    parent.postMessage({type:'manyu',id},location.origin);
  },other.id);
  await page.waitForFunction(id=>document.querySelector('#runs').value===id,other.id);
  await page.locator('#runs').selectOption(original);
  if(await page.locator('#runs').inputValue()!==original)throw Error('未能切回原记录。');
  return (await read(page)).metrics.path;
}

async function replay(browser,sources,project,from,route,skip,kind,other){
  const context=await browser.newContext({serviceWorkers:'block'});
  context.setDefaultTimeout(5000);
  try{
    const page=await openWorkbench(context,sources,project,{init,embedded:true});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e));
    page.on('request',r=>requests.push(r.method()));
    const path=n=>'#path [data-step="'+(n-1)+'"]';
    // A focused step does not imply that its historical scene is showing.
    // The initial selection and "回到现场" both leave a live form in view.
    const alreadySelected=await page.locator(path(from.start)).getAttribute('aria-pressed')==='true';
    if(from.reviewing||!alreadySelected){
      await page.locator(path(from.start)).click();
      if(!from.reviewing)await page.frameLocator('#projectArea iframe').locator('#resumeLive').click();
    }
    const initial=await read(page);
    await page.evaluate(async({skip,files})=>{
      const {beginGesture}=await import('/studio/gesture.js');
      window.hitCount=0;
      window.skip=skip;
      window.addEventListener('click',()=>{
        window.trialActive=true;
        const finish=beginGesture(files,()=>!!window.event);
        window.addEventListener('click',()=>{
          window.writes=finish();
        },{once:true});
      },{capture:true,once:true});
    },{skip,files:Object.fromEntries(Object.entries(sources).filter(([f])=>f.startsWith('studio/')&&f.endsWith('.js')))});
    await page.locator(route==='path'?path(from.end):'#'+route).click();
    const final=await read(page);
    const {hits,steps,positions}=await page.evaluate(()=>{
      window.trialActive=false;
      return {hits:window.hitCount,steps:window.writes,positions:window.positions};
    });
    if(positionTrial(kind)){
      if(!positions||!skip&&(positions.desk!==from.end||positions.stored!==from.end))
        throw Error('未能在副本中核对两处位置。');
      // Do not repeat the intervention. Probe the remaining state using
      // the same unmodified control in both copies, then read the real UI.
      Object.assign(final.metrics,positions);
      if(other){
        if(requests.length)throw Error('切换前发生了意外请求。');
        final.metrics.returned=await returnTo(page,project.sample.id,other);
        if(requests.shift()!=='GET')throw Error('未能核对另一条操作。');
      }else{
        await page.locator('#'+follow(from)).click();
        final.metrics.later=(await read(page)).metrics.path;
      }
    }
    const ready=(m,n)=>m.path===n&&m.detail===n&&m.topic===n;
    const reviews=final.reviews-initial.reviews;
    if(errors.length||requests.length||!steps||!ready(initial.metrics,from.start)||
        (initial.metrics.frame!==null)!==from.reviewing||!skip&&(!ready(final.metrics,from.end)||reviews!==1||!final.metrics.frame))
      throw Error('副本未能重现起点或切换过程，无法判断。');
    if(!from.reviewing)final.metrics.frame=final.metrics.frame!==null;
    return {initial:initial.metrics,metrics:{...final.metrics,reviews},hits,steps};
  }finally{await context.close()}
}

export async function observeSwitch(sources,from,optionId){
  const project=loginInfo();
  const {start,end,control}=from||{};
  if(typeof control!=='string'||!Object.hasOwn(controls,control)||typeof from.reviewing!=='boolean'||
      ![start,end].every(n=>Number.isInteger(n)&&n>0&&n<=project.sample.events.length)||
      start===end||control!=='path'&&end-start!==(control==='next'?1:-1)||typeof optionId!=='string')
    throw Error('这次切换缺少可复核的操作。');
  const sites=switchSites(sources);
  const site=sites.find(s=>optionId.startsWith(s.kind+'-'+s.line+'-'));
  if(!site||!choices(from,[site],[site]).some(o=>o.id===optionId))throw Error('请选择可复核的改动和观察项。');
  const copy=instrument(sources,site);
  let other;
  if(positionTrial(site.kind)){
    const run=describeRun(await simulate({account:'known',passcode:'empty'}),{origin:'supplement'});
    other={id:run.runId,version:run.version,events:run.events,options:[]};
  }
  const browser=await launch();
  const timer=setTimeout(()=>void browser.close().catch(()=>{}),30000);
  try{
    const rows=[],routes=entries(from),changes=new Map();
    let option,baseline,selected;
    async function branch(route,skip){
      const run=extra=>replay(browser,copy,project,from,route,skip,site.kind,extra);
      const result=await run();
      if(other){
        // The two follow-ups must not affect each other. Recreate the same
        // first click and reject divergent states before interpreting either.
        const fork=await run(other);
        const {returned,...immediate}=fork.metrics;
        const {later,...reference}=result.metrics;
        if(!isDeepStrictEqual({...result,metrics:reference},{...fork,metrics:immediate}))
          throw Error('两种后续操作的起点不同，不能比较。');
        result.metrics.returned=returned;
      }
      return result;
    }
    for(const route of routes){
      const base=await branch(route,false);
      if(route===control){
        option=choices(from,[site],base.steps).find(o=>o.id===optionId);
        if(!option||base.hits!==1)throw Error('原操作未能唯一命中所选语句。');
        baseline=base.steps;
      }
      const variant=await branch(route,true);
      if(!isDeepStrictEqual(base.initial,variant.initial)||base.hits>1||variant.hits!==base.hits||
          !base.hits&&!isDeepStrictEqual(base,variant))throw Error('起点或改动位置不一致，无法比较。');
      const add=(name,before,after)=>rows.push({name:controls[route]+' · '+name,before,after});
      const differences=[];
      for(const [key,name] of Object.entries(measures(from,site.kind))){
        add(name,base.metrics[key],variant.metrics[key]);
        if(base.metrics[key]!==variant.metrics[key])differences.push(name);
      }
      const effect=!base.hits?'没经过所选语句，核对的结果都相同。':
        !differences.length?'经过了所选语句，跳过后核对的结果都相同。':
        '有变化的观察项：'+differences.join('、')+'。';
      if(!changes.has(effect))changes.set(effect,[]);
      changes.get(effect).push(controls[route]);
      if(!positionTrial(site.kind))add('所选语句',base.hits?'执行':'未经过',variant.hits?'跳过':'未经过');
      if(route===option.route)selected={before:base.metrics[option.key],after:variant.metrics[option.key]};
    }
    return {...selected,rows,baseline,faithful:true,
      effects:[...changes].map(([effect,labels])=>labels.join('、')+'：'+effect),
      detail:positionTrial(site.kind)?'第 '+start+' 步切到第 '+end+' 步时，只在 '+site.file+':'+site.line+
        ' '+site.label+'。位置从第 1 步数。随后恢复正常代码，在各自的副本里分别再'+controls[follow(from)]+
        '，或切换到临时生成的另一条操作再切回来。两次都读取执行路径实际选中的步骤。':
        '两组都从第 '+start+' 步出发，目标是第 '+end+' 步。仅在改动副本跳过 '+site.file+':'+site.line+
        ' 选中的语句。'+(routes.length>1?'另一种按钮也从同一起点独立试了一次。':'')+
        (from.reviewing?'回看文字取错误提示、登录按钮或手记标题。是否换了画面看回看区域是不是原来的页面元素，不看文字是否相同。':
          '起点在现场，只检查是否进入回看，不复制或比较现场表单。')};
  }finally{clearTimeout(timer);await browser.close()}
}
