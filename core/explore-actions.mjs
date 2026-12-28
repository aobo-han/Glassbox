import {createHash,randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {readWorkspace} from './workspace.mjs';
import {runWorkspaceTests,isTest} from './workspace-tests.mjs';
import {runNativeTrial} from './native-trial.mjs';
import {observeBrowser} from './observe-browser.mjs';

const plans=new WeakMap();
export function verificationPlan(ex,id,all=false){
  if(!plans.has(ex)){
    const mains=ex.features.filter(f=>f.name==='main'&&f.id.startsWith('native:'));
    const titles=new Map();
    for(const [file,text] of Object.entries(ex.project.sources)){
      const labels=[];
      if(isTest(file,text,labels))titles.set(file,labels);
    }
    plans.set(ex,{mains,tests:titles.size,titles});
  }
  const {mains,tests,titles}=plans.get(ex);
  const feature=id&&ex.features.find(f=>f.id===id);
  if(feature?.action&&(!tests||(!all&&feature.id.startsWith('jsx:')))){
    const {label,entry}=feature.action;
    return {kind:'browser',action:label,description:'从 '+entry+' 启动本地页面。分别在原版和带观察点的副本点击「'+
      label+'」，对照页面变化和执行位置。使用本机浏览器及已安装的构建依赖，阻止页面联网，不调用项目测试。'};
  }
  if(mains.length&&(!tests||feature?.id.startsWith('native:'))){
    const entry=mains.length===1?mains[0]:mains.find(f=>f===feature);
    if(!entry)return {kind:'none',description:'有多个 main，请先打开想验证的入口。'};
    const file=entry.groups[0].items[0].file;
    return {kind:'native',file,description:'在临时副本中用 GCC 编译 '+file+'（单个源文件及头文件），运行两次。比较标准输出、错误输出和退出码；输入通过标准输入传递。'};
  }
  if(tests&&tests<=100){
    const files=!all&&feature?.name.length>=2?[...titles].filter(([,labels])=>
      labels.some(label=>label.includes(feature.name))).map(([file])=>file):[];
    if(files.length&&files.length<tests)return {kind:'node',files,total:tests,
      description:'按用例标题匹配「'+feature.name+'」，用 Node.js 24 运行 '+files.length+' 个文件内的全部测试：'+
        files.slice(0,4).join('、')+(files.length>4?' 等':'')+'。结果只代表这些文件。'};
    return {kind:'node',description:'在当前工程运行全部 '+tests+' 个直接引用 node:test 的测试文件（Node.js 24）。结果针对整个工程，不能证明某个功能被执行。'};
  }
  if(ex.features.some(f=>f.action))return {kind:'none',description:'先从目录选择页面上的按钮，再观察它的实际运行过程。'};
  return {kind:'none',description:tests?'测试文件超过 100 个，请打开子目录。':'当前目录没有找到可观察的页面按钮、C/C++ main 或 node:test 测试。'};
}
function current(root,ex){
  if(readWorkspace(root).version!==ex.project.version)throw Error('源码已变化，请刷新目录后重试。');
}
export async function verifyProject(root,ex,{id,position,inputs,prediction,signal,all=false}){
  const plan=verificationPlan(ex,id,all);
  if(plan.kind==='none')throw Error(plan.description);
  current(root,ex);
  if(plan.kind==='browser'){
    const action=ex.features.find(f=>f.id===id).action;
    const result=await observeBrowser(root,ex.project.version,action,signal);
    current(root,ex);
    if(prediction)result.text='你的预测：'+prediction.slice(0,600)+'\n'+result.text;
    return result;
  }
  if(plan.kind==='native'){
    const result=await runNativeTrial(ex.project,plan.file,inputs,prediction,signal);
    current(root,ex);
    return result;
  }
  const {cases,lanes,duration}=await runWorkspaceTests(root,ex.project.version,signal,plan.files);
  const counts=state=>cases.filter(c=>c.status===state).length;
  const title={pass:'通过',fail:'失败',skip:'跳过'};
  const feature=ex.features.find(f=>f.id===id);
  const items=feature?.groups.flatMap(g=>g.items)||[];
  const hit=s=>items.some(i=>s.file===i.file&&s.line>=i.start&&s.line<=i.end);
  // A matching test title is a lead, not proof the function ran. Only show
  // observations supplied by a passing test and checked against this snapshot.
  const relevant=cases.filter(c=>c.observations?.some(hit)||
    (feature?.name.length>=2&&c.label.includes(feature.name))||
    (c.file===position?.file&&c.line===position.line));
  const pids=new Set(relevant.map(c=>c.pid));
  const failuresFirst=(a,b)=>Number(b.status==='fail')-Number(a.status==='fail');
  const declaration=c=>({file:c.file,line:c.line,label:title[c.status]+' · '+c.label+(c.error?'：'+c.error:'')});
  const rest=cases.filter(c=>!relevant.includes(c)).sort(failuresFirst);
  const facts=relevant.flatMap(c=>c.observations||[]);
  const sites=relevant.sort(failuresFirst).flatMap(c=>[
    ...(c.observations||[]).map(s=>({...s,label:'实测 · '+s.label})),declaration(c)
  ]);
  const others=[];
  for(const c of rest)(!relevant.length||c.status==='fail'?sites:others).push(declaration(c));
  const note=facts.length?'相关用例报告了 '+facts.length+' 条实测记录，逐项对照预测。':
    relevant.length?'找到 '+relevant.length+' 条候选用例，未提供具体行为的实测记录。':
    feature?'未找到与「'+feature.name+'」对应的用例或实测记录，项目通过数不能验证这个预测。':
    '这是整个项目的结果，请对照具体用例核对预测。';
  const threads=lanes.toSorted((a,b)=>Number(pids.has(b.pid))-Number(pids.has(a.pid))).slice(0,100).map(l=>'进程 '+l.pid+' · '+(l.threadId?'Worker '+l.threadId:'主线程')+
    ' · '+l.start+'–'+l.end+' ms · '+(l.site?l.site.file+':'+l.site.line:l.file));
  return {text:(prediction?'你的预测：'+prediction.slice(0,600)+'\n':'')+
    (plan.files?'相关文件实测（'+plan.files.length+'/'+plan.total+'）：':'项目测试实测：')+
    counts('pass')+' 通过，'+counts('fail')+' 失败，'+counts('skip')+' 跳过 · '+duration+' ms。'+
    '\n'+note+(lanes.length>100?'仅列前 100 个线程。':''),sites,others,threads};
}

// A single explicit checkpoint, shared by the two local clients. Never load
// instructions or commands from a project directory.
function store(root){
  const dir=process.env.GLASSBOX_EXPLORATIONS_DIR||join(homedir(),'.glassbox','explorations');
  const path=resolve(root);
  const key=createHash('sha256').update(process.platform==='win32'?path.toLowerCase():path).digest('hex');
  return {dir,file:join(dir,key+'.json')};
}
export function saveExploration(root,ex,{id,question,questionPosition,file:source,line,column,result}){
  current(root,ex);
  if(result?.kind==='flow'){
    // Persist only the display report, never form data or replayable actions.
    const fields=['kind','label','file','line','column','step','method','path','reload','resource',
      'op','table','before','after','added','removed','updated'];
    const location=site=>Object.fromEntries(fields.filter(k=>Object.hasOwn(site,k)).map(k=>[k,site[k]]));
    result={kind:'flow',text:result.text,sites:result.sites.map(location),
      others:(result.others||[]).map(location),threads:[]};
  }
  const {dir,file}=store(root);
  const record={version:ex.project.version,savedAt:new Date().toISOString(),id,question:question?.slice(0,600),questionPosition,file:source,line,column,result};
  mkdirSync(dir,{recursive:true,mode:0o700});
  const tmp=file+'.'+randomUUID();
  try{
    writeFileSync(tmp,JSON.stringify(record),{mode:0o600,flag:'wx'});
    renameSync(tmp,file);
  }finally{rmSync(tmp,{force:true})}
  return record;
}
export function loadExploration(root,ex){
  let data;
  try{data=JSON.parse(readFileSync(store(root).file,'utf8'))}
  catch(e){if(e.code==='ENOENT')return null;throw Error('无法读取上次进度。')}
  if(!data?.version||!data.savedAt)throw Error('保存的进度格式不正确。');
  const stale=data.version!==ex.project.version;
  if(stale)return {stale,savedAt:data.savedAt,question:data.question};
  return {...data,stale};
}
export function forgetExploration(root){rmSync(store(root).file,{force:true})}
