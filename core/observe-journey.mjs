import {randomBytes} from 'node:crypto';
import {readWorkspace} from './workspace.mjs';
import {launch,origin,plainPages} from './observe-page.mjs';
import {buildPages} from './observe-build.mjs';
import {startBackend} from './observe-backend.mjs';
import {connect,publicPath} from './observe-network.mjs';
import {timeline} from './observe-timeline.mjs';

// Keep element references in the page. A rerender may invalidate a choice;
// never fall back to clicking whichever element has taken its old index.
function scan(){
  const nodes=[],actions=[];
  // An open dialog may be a native modal or a form inside a custom,
  // full-screen overlay. Don't offer inaccessible controls behind it.
  let scope=document;
  for(let el=document.elementFromPoint(innerWidth/2,innerHeight/2);el;el=el.parentElement){
    const rect=el.getBoundingClientRect();
    if(el.matches('dialog:modal,[role=dialog][aria-modal=true]')||
       getComputedStyle(el).position==='fixed'&&rect.left<=0&&rect.top<=0&&
       rect.right>=innerWidth&&rect.bottom>=innerHeight&&el.querySelector('form')){
      scope=el;
      break;
    }
  }
  const selector='button,a[href],[role=button],[role=tab],input,textarea,[onclick],[tabindex="0"]';
  for(const el of scope.querySelectorAll(selector)){
    if(!el.getClientRects().length||getComputedStyle(el).visibility!=='visible'||
      el.closest('[inert],[aria-hidden=true]')||el.matches(':disabled,[aria-disabled=true]')||
      (el.tagName==='INPUT'&&/^(hidden|file|image)$/.test(el.type)))continue;
    const input=el.tagName==='TEXTAREA'||el.tagName==='INPUT'&&!/^(checkbox|radio|button|submit|reset)$/.test(el.type);
    const secret=input&&(el.type==='password'||/password|one-time-code|passwd|pwd/i.test([el.autocomplete,el.name,el.id].join(' ')));
    const checkbox=el.type==='checkbox';
    const titledBy=el.getAttribute('aria-labelledby')?.split(/\s+/).map(id=>document.getElementById(id)?.innerText).join(' ').trim();
    const nearby=checkbox&&el.parentElement?.querySelector('h1,h2,h3,h4,h5,h6,[role=heading]')?.innerText;
    const caption=(el.getAttribute('aria-label')||titledBy||el.title||el.innerText||el.labels?.[0]?.innerText||el.placeholder||
      nearby||el.querySelector('img')?.alt||el.name||el.type||'控件').replace(/\s+/g,' ').trim();
    const box=checkbox?caption:undefined;
    const label=(checkbox?(el.checked?'取消勾选 · ':'勾选 · '):'')+caption;
    const index=nodes.length;
    nodes.push(el);
    const track=input&&!secret&&!el.form?.querySelector('input[type=password]')&&
      /^(text|textarea)$/.test(el.type)&&!el.autocomplete;
    actions.push({index,label,input,secret,track,box,checked:checkbox?el.checked:undefined,pressed:el.getAttribute('aria-pressed')});
    if(nodes.length>=150)break;
  }
  // Keep actual option handles, not option values or list indices that
  // could silently refer to a different item after a re-render.
  for(const el of scope.querySelectorAll('select:not([multiple]):enabled')){
    if(!el.getClientRects().length||getComputedStyle(el).visibility!=='visible'||
      el.closest('[inert],[aria-hidden=true],[aria-disabled=true]'))continue;
    const caption=el.getAttribute('aria-label')||el.labels?.[0]?.innerText||el.name||'下拉框';
    const index=nodes.push(el)-1;
    for(const option of el.options){
      if(actions.length>=150)break;
      if(option.matches(':disabled,[hidden]')||option.closest('optgroup[hidden]'))continue;
      const label=caption+' · '+option.label+(option.selected?'（当前）':'');
      actions.push({index,option:nodes.push(option)-1,label});
    }
    if(actions.length>=150)break;
  }
  const form=nodes.find(el=>el.type==='password'&&el.form)?.form;
  let auto;
  if(form){
    const fields=actions.filter(a=>a.input&&nodes[a.index].form===form);
    const passwords=fields.filter(a=>nodes[a.index].type==='password');
    const submit=nodes.findIndex(el=>el.form===form&&el.type==='submit');
    if(submit>=0&&passwords.length===1&&!form.querySelector('[autocomplete=new-password]')){
      const account=fields.find(a=>!a.secret&&/^(text|email|tel)$/.test(nodes[a.index].type));
      if(account)auto={account:account.index,pass:passwords[0].index,submit};
    }else if(submit>=0&&passwords.length===2&&!form.querySelector('[autocomplete=current-password]')){
      const email=fields.find(a=>nodes[a.index].type==='email');
      const names=fields.filter(a=>nodes[a.index].type==='text'&&!a.secret);
      if(email&&names.length<=1&&fields.length===3+names.length){
        auto={register:true,name:names[0]?.index,account:email.index,pass:passwords[0].index,confirm:passwords[1].index,submit};
      }
    }
  }
  return {nodes,actions,auto};
}

let browser,server,network,menu,controls,temporary,closing=false;
const record=timeline(),sensitive=new Set(),startup=new AbortController();
const fields=new Map();
function routeName(page){
  const url=new URL(page.url());
  return publicPath(url.pathname)+(url.hash.startsWith('#/')?'#'+publicPath(url.hash.slice(1).split(/[?#]/)[0]):'');
}
function progress(message){
  if(!closing&&process.connected)process.send({progress:message});
}
async function start(init,project){
  const {plan}=init;
  init.progress=progress;
  progress(plan.runtime==='spring'?'正在准备前端和 Spring Boot 副本…':
    plan.runtime==='nest'?'正在构建前端并初始化临时 MySQL…':'正在准备前端与临时 SQLite…');
  const [pages]=await Promise.all([
    plan.bundle?buildPages(process.cwd(),project,plan.entry,undefined,{journey:true}):plainPages(project,plan),
    startBackend(init,project,startup.signal).then(s=>{server=s}),
    launch().then(b=>{browser=b})
  ]);
  if(server.password)sensitive.add(server.password);
  if(server.login)sensitive.add(server.login);
  progress('正在浏览器中打开首页…');
  network=await connect(browser,pages.baseline,project,plan,server);
}

async function step({init,version,action}){
  const project=readWorkspace(process.cwd());
  if(project.version!==version)throw Error('源码已改变，请刷新目录后重新观察。');
  if(init)await start(init,project);
  const {page}=network;
  const choice=init?{label:'打开首页'}:menu.find(a=>a.id===action?.id);
  if(!choice)throw Error('控件已过期。');
  const previous=routeName(page);
  if(choice.track&&menu.filter(a=>a.input&&a.label===choice.label).length===1){
    const key=previous+'\n'+choice.label;
    if(action.value&&action.value.length<=500)fields.set(key,{page:previous,label:choice.label,value:action.value});
    else fields.delete(key);
  }
  const tracked=[...fields.values()].filter(f=>f.page===previous);
  const element=index=>controls.evaluateHandle((state,i)=>state.nodes[i],index);
  const {requests,errors}=await network.run(async()=>{
    const nav={waitUntil:'domcontentloaded',timeout:15000};
    if(init)return page.goto(origin+'/',nav);
    if(choice.id===1)return page.reload(nav);
    if(choice.auto){
      const {register,name,account,pass,confirm,submit}=choice.auto;
      if(register){
        const suffix=randomBytes(6).toString('hex');
        temporary={name:'Observer'+suffix,login:'observer'+suffix+'@example.invalid',password:'Ax9!'+randomBytes(12).toString('hex')};
        for(const secret of Object.values(temporary))sensitive.add(secret);
        if(name!=null)await (await element(name)).fill(temporary.name);
      }
      const credentials=temporary||server;
      await (await element(account)).fill(credentials.login);
      await (await element(pass)).fill(credentials.password);
      if(confirm!=null)await (await element(confirm)).fill(credentials.password);
      return (await element(submit)).click();
    }
    const el=await element(choice.index);
    if(choice.option!=null)return el.selectOption(await element(choice.option));
    if(choice.input){
      if(typeof action.value!=='string')throw Error('请提供字段内容。');
      if(action.value){
        sensitive.add(action.value);
        // Headings and visible labels collapse whitespace from form values.
        const caption=action.value.replace(/\s+/g,' ').trim();
        if(caption)sensitive.add(caption);
      }
      return el.fill(action.value);
    }
    return el.click();
  },tracked);
  await controls?.dispose();
  controls=await page.evaluateHandle(scan);
  const {actions,auto}=await controls.evaluate(({actions,auto})=>({actions,auto}));
  if(choice.box)choice.unique=routeName(page)===previous&&menu.filter(a=>a.box===choice.box).length===1;
  menu=[{label:'刷新页面'}];
  if(auto?.register)menu.push({label:'注册临时账户',auto});
  else if(auto&&(temporary||server.login&&server.password))menu.push({label:'使用临时账户登录',auto});
  menu.push(...actions);
  const values=[...sensitive].sort((a,b)=>b.length-a.length);
  const redact=text=>{
    for(const value of values)text=text.replaceAll(value,'***');
    return text;
  };
  const path=redact(routeName(page));
  const checks=[];
  if(choice.id===1&&routeName(page)===previous)for(const {label,value} of tracked){
    const found=actions.filter(a=>a.track&&a.label===label);
    if(found.length!==1)continue;
    const same=await controls.evaluate(({nodes},{index,value})=>nodes[index].value===value,{index:found[0].index,value});
    checks.push({label,same});
  }
  const result=record(choice,requests,actions,path,errors,checks);
  result.text=redact(result.text);
  for(const key of ['sites','others'])result[key]=result[key].map(s=>({...s,label:redact(s.label),path:redact(s.path)}));
  return {page:path,actions:menu.map((a,i)=>({id:a.id=i+1,label:redact(a.label).slice(0,52),input:a.input,secret:a.secret})),result};
}

async function close(){
  if(closing)return;
  closing=true;
  if(!server)startup.abort();
  await Promise.allSettled([browser?.close(),server?.close()]);
  process.exit(0);
}
process.once('disconnect',close);
process.on('message',async message=>{
  if(message.close)return close();
  let reply;
  try{reply={view:await step(message)}}catch(error){
    // Playwright diagnostics can include form values and page contents.
    reply={error:/^[\u4e00-\u9fff]|^ASGI /.test(error.message)?error.message.slice(0,280):
      '操作失败，请检查前端依赖、页面是否可点击，或重新开始观察。'};
  }
  if(!closing)process.send(reply);
});
