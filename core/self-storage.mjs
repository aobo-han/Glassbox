import {randomUUID} from 'node:crypto';
import {observeSource} from './observe-source.mjs';
import {loginInfo} from './studio.mjs';
import {launch,openWorkbench} from './self-browser.mjs';

// Runs in a fresh page. Only keep positions and pseudonyms, never snapshot
// contents. A request's success is not proof that its transaction committed.
function install({phase,original}){
  const which=id=>id===original?'原记录':'另一条记录';
  const data=window.storageTrace={events:[],rows:null,tracking:false};
  function record(site,kind,title,detail,values){
    data.events.push({file:site.file,line:site.line,kind,title,detail,values,place:'浏览器'});
  }
  window.__glassboxTap=(site,value)=>{
    switch(site.key){
      case 'step:run.focus':
        if(data.tracking&&(phase!==3||data.restoring))record(site,'state',phase===3?'确认恢复位置':'切换查看位置',
          phase===3?'恢复时，刚刚读回的位置成为选中的步骤。':'屏幕上的位置已改变。是否也保留在浏览器里，要看有没有写入记录。',{所在步骤:value+1});
        break;
      case 'storeRun:item':
        record(site,'snapshot','复制当前探索','工作台复制这一刻的记录、源码和查看位置。继续浏览不会改写这份副本。',
          {保存对象:which(value.id),保存步骤:value.focus+1});
        break;
      case ':call.s.put':{
        const key=value.source.keyPath;
        value.transaction.addEventListener('complete',()=>{
          record(site,'write','保存事务已完成','浏览器按记录编号保存。比较两次编号，再看重开后保留了几条。',
            {保存对象:which(value.result),按哪个字段保存:key,存储方式:'IndexedDB'});
        });
        break;
      }
      case ':call.s.getAll':
        value.transaction.addEventListener('complete',()=>{
          data.rows=value.result.map(r=>({id:r.id,step:r.focus+1}));
          if(phase===3&&data.read===undefined){
            data.read=data.rows;
            const originalRow=data.rows.find(r=>r.id===original);
            record(site,'read','关掉页面后重新读取','新页面从浏览器的本地数据库取回探索记录。这里按编号找回原记录，不依赖时间排序。',
              {读到几条:data.rows.length,原记录保存步骤:originalRow?.step??'未找到'});
          }
        });
        break;
      case 'mount:r':
        data.restoring=true;
        record(site,'restore','把记录放回工作台','打开保存项后，工作台取出之前的操作，接下来按保存的查看位置选中步骤。',
          {打开的是:which(value.id),操作中的步骤:value.focus+1});
        break;
    }
    return value;
  };
}

async function openPage(context,sources,project,phase,secondId){
  const original=project.sample.id;
  const sample=phase===2?{...project.sample,id:secondId}:project.sample;
  const page=await openWorkbench(context,sources,{...project,sample},{init:install,arg:{phase,original}});
  await page.waitForFunction(()=>window.storageTrace.rows);
  return page;
}

async function replay(browser,sources,project,change){
  const context=await browser.newContext({serviceWorkers:'block'});
  context.setDefaultTimeout(4500);
  const original=project.sample.id;
  const second=change==='fork'?randomUUID():original;
  const steps=[];
  let last;
  try{
    for(const phase of [1,2]){
      const page=await openPage(context,sources,project,phase,second);
      const initial=await page.evaluate(()=>window.storageTrace.rows);
      if(phase===1?initial.length:initial.length!==1||initial[0].id!==original||initial[0].step!==2)
        throw Error('两次保存之间的记录对不上，无法进行对照。');
      await page.evaluate(()=>{window.storageTrace.tracking=true});
      await page.locator(phase===1?'#path [data-step="1"]':'#path [data-step="5"]').click();
      if(phase===1||change!=='skip'){
        await page.locator('#save').click();
        await page.locator('#toast').filter({hasText:'已保存'}).waitFor();
      }
      if(phase===2)await page.locator('#path [data-step="2"]').click();
      last=Number(await page.locator('#path [aria-pressed=true]').getAttribute('data-step'))+1;
      steps.push(...await page.evaluate(()=>window.storageTrace.events));
      await page.close();
    }
    const page=await openPage(context,sources,project,3,second);
    const rows=await page.evaluate(()=>window.storageTrace.read);
    const row=rows.find(r=>r.id===original);
    if(!row)throw Error('未读回原记录，不能核对恢复位置。');
    // Avoid mistaking the default selection of the sample for a restoration.
    await page.locator('#path [data-step="0"]').click();
    await page.locator('[data-view="history"]').click();
    const index=await page.evaluate(async id=>{
      const {list}=await import('/studio/records.js');
      const saved=await list();
      window.storageTrace.tracking=true;
      return saved.findIndex(s=>s.id===id);
    },original);
    await page.locator('[data-load="'+index+'"]').click();
    await page.locator('#toast').filter({hasText:'已恢复保存'}).waitFor();
    const focus=Number(await page.locator('#path [aria-pressed=true]').getAttribute('data-step'))+1;
    const id=await page.locator('#runs').inputValue();
    steps.push(...await page.evaluate(()=>window.storageTrace.events));
    if(id!==original||row.step!==focus)throw Error('恢复后的步骤与原记录不一致。');
    const writes=steps.filter(s=>s.kind==='write');
    const faithful=last===3&&focus===steps.at(-1)?.values.所在步骤&&writes.length===(change==='skip'?1:2)
      &&(change!=='fork'||rows.some(r=>r.id===second&&r.step===6));
    if(!faithful)throw Error('未确认操作、事务和回读位置，无法解释这次恢复。');
    return {steps,metrics:{'重开后回到第几步':focus,'重开后共有几条记录':rows.length,'关闭前停留的步骤':last},
      faithful,summary:'关闭前停在第 '+last+' 步。重开后读到 '+rows.length+' 条记录，原记录回到第 '+focus+' 步。'};
  }finally{await context.close()}
}

export async function observeStorage(sources,optionId){
  const copy={...sources};
  for(const [file,keys] of [
    ['studio/app.js',['step:run.focus','storeRun:item','mount:r']],
    ['studio/records.js',[':call.s.put',':call.s.getAll']]
  ])copy[file]=observeSource(file,sources[file],new Set(keys));
  const project=loginInfo();
  const browser=await launch();
  const timer=setTimeout(()=>void browser.close().catch(()=>{}),30000);
  try{
    const base=await replay(browser,copy,project);
    const variant=optionId?await replay(browser,copy,project,optionId):null;
    return {base,variant};
  }finally{
    clearTimeout(timer);
    await browser.close();
  }
}
