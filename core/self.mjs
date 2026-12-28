import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {revision} from './evidence.mjs';
import {indexSources} from './source-map.mjs';
import {switchSites,observeSwitch} from './self-switch.mjs';

// Source catalog for the mechanisms below. Never read a client-provided path,
// a live session, a browser profile or a directory of imported projects.
const files=[
  'studio/app.js','studio/lab.js','studio/login.js','studio/records.js','studio/dependencies.js',
  'studio/investigation.js','studio/shared.js','studio/self.js','core/studio.mjs','core/experiments.mjs',
  'studio/index.html','studio/trace.js','studio/visual.js','studio/live/rail.js','studio/live/atlas.js',
  'studio/history.js','studio/alignment.js','studio/pick.js','glassbox/icons.js','core/self-storage.mjs',
  'studio/watch.js','studio/gesture.js','studio/sites.js','studio/map.js','studio/step-trial.js','core/self-switch.mjs',
  'core/self-browser.mjs','index.html','main.js','web/page.js','glassbox/panel.js','glassbox/explore.js',
  'studio/style.css','web/style.css','glassbox/style.css','studio/embed.css','glassbox/mark.svg','web/coast.svg',
  'studio/map.css','studio/insights.css','studio/modules.css','studio/pack/style.css','studio/live/style.css','studio/live/atlas.css',
  'web/login.js','web/api.js','server/login.js','server/members.js','server/sessions.js',
  'core/sample.mjs','core/isolate.mjs','core/worker.mjs','core/evidence.mjs',
  'glassbox/instrument.js','glassbox/capture.js','core/investigation.mjs','core/studio-inquiry.mjs',
  'core/self.mjs','core/self-worker.mjs','core/observe-source.mjs','core/source-map.mjs'
];
const actions=[
  {id:'contrast',title:'一次对照是怎么跑出来的？',
    detail:'用漫屿的历史记录，看 Glassbox 怎样重放原条件，再只改一处。观察能否打开手记。',
    options:[{id:'empty',label:'把副本里的正确口令换成留空',metric:'改动副本能否打开手记'}]},
  {id:'prediction',title:'“支持”和“冲突”是谁判的？',
    detail:'直接查看作出判定的代码。试着只换预测，核对判定和实测值各自怎么变。',
    options:[{id:'reverse',label:'只反转原实验的预测',metric:'原实验的判定'},
      {id:'reverse-result',label:'只反转原实验的预测',metric:'改动副本的实测结果'}]},
  {id:'inquiry',title:'追问时，源码怎样和这次操作对上？',
    detail:'用本地查证工具拆开一次取证。看看“代码里写了”和“这次看到了”有什么区别。不会调用模型。',
    options:[{id:'code-only',label:'只读同一行源码，不调取这一步的实测值',metric:'这行源码关联的实测步骤数'}]},
  {id:'storage',title:'保存后，重开会回到哪一步？',
    detail:'在浏览器副本中保存两次，再切到另一步。关掉页面，看看哪些变化留下了。',
    options:[{id:'skip',label:'第二次只切换步骤，不保存',metric:'重开后回到第几步'},
      {id:'fork',label:'第二次保存使用另一条记录编号',metric:'重开后共有几条记录'}]}
];
function snapshot(){
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');
  const sources=Object.fromEntries(files.map(file=>[file,read(file)]));
  const version=revision({...sources,fixture:read('core/fixtures/login.json')});
  return {sources,version};
}
let cached;
export function selfVersion(){return snapshot().version}
export function selfProject(){
  const {sources,version}=snapshot();
  if(cached?.version!==version){
    const {dependencies}=indexSources(sources);
    cached={id:'self',name:'Glassbox · 探索自身',version,sources,dependencies,actions,switchSites:switchSites(sources)};
  }
  return cached;
}

function observe(action,optionId,source){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./self-worker.mjs',import.meta.url),{
      workerData:{action,optionId,source},env:{},execArgv:[]
    });
    const timer=setTimeout(()=>{
      reject(Error('这次自我探索超时，请稍后重试。'));
      void worker.terminate();
    },20000);
    let result;
    worker.once('message',message=>{result=message});
    worker.once('error',reject);
    worker.once('exit',code=>{
      clearTimeout(timer);
      if(code!==0||!result)reject(Error('未取得完整的运行记录。'));
      else resolve(result);
    });
  });
}

let active=0;
export async function exploreSelf(input){
  const gesture=input?.action==='gesture';
  const action=actions.find(a=>a.id===input?.action);
  const option=action?.options.find(o=>o.id===input?.optionId);
  if(!gesture&&(!action||input.optionId!==undefined&&!option))throw Error('请选择已有的探索或对照条件。');
  if(active>=2)throw Error('已有两次探索在运行，请稍后再试。');
  const {version,sources}=selfProject();
  if(input.version!==version)throw Error('源码版本已变化，请重新打开 Glassbox 自身。');
  active++;
  try{
    if(gesture){
      const result=await observeSwitch(sources,input.from,input.optionId);
      if(snapshot().version!==version)throw Error('运行期间源码发生变化，请重新探索。');
      return result;
    }
    // A deep link names a recorded login and the single intervention. Only the
    // server's own redacted trace can supply the observations for the replay.
    let source,from;
    if(input.from!==undefined){
      const {id,optionId,expected}=input.from||{};
      if(action.id!=='prediction'||typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id)||
        !['same','change'].includes(expected))throw Error('原实验信息不完整。');
      const {loginRun}=await import('./studio.mjs');
      const original=loginRun(id);
      if(!original)throw Error('原操作已过期。请在漫屿重新操作后再拆解。');
      if(!original.options.some(o=>o.id===optionId))throw Error('这条记录没有所选的实验。');
      from={id,optionId,expected};
      source={original,optionId,expected};
    }
    const {base,variant}=action.id==='storage'
      ?await (await import('./self-storage.mjs')).observeStorage(sources,option?.id)
      :await observe(action.id,option?.id,source);
    if(snapshot().version!==version)throw Error('运行期间源码发生变化，请重新探索。');
    for(const trace of [base,variant].filter(Boolean)){
      if(!trace.steps.length||trace.steps.some(s=>!sources[s.file]?.split('\n')[s.line-1]?.trim()))
        throw Error('运行记录和源码位置无法对应，本次不作判断。');
    }
    if(!option)return {id:randomUUID(),version,projectId:'self',action:action.id,from,
      title:from?'复核漫屿 · '+base.metric:action.title,focus:base.focus??0,steps:base.steps,summary:base.summary,replay:base.replay,
      options:action.options.map(o=>({...o,before:base.metrics[o.metric]}))};
    const rows=Object.entries(base.metrics).map(([name,before])=>({name,before,after:variant.metrics[name]}));
    const selected=rows.find(r=>r.name===option.metric);
    return {before:selected.before,after:selected.after,faithful:base.faithful&&variant.faithful,
      rows,baseline:base.steps,steps:variant.steps,
      detail:'原条件：'+base.summary+' 改动后：'+variant.summary};
  }finally{active--}
}
