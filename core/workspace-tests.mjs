import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {accessSync,constants,mkdtempSync,rmSync,readFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,isAbsolute,join} from 'node:path';
import {parse} from '../studio/importer/acorn.js';
import {readWorkspace} from './workspace.mjs';

const reporter=new URL('./workspace-reporter.mjs',import.meta.url).href;
const epoch=()=>performance.timeOrigin+performance.now();
const ms=value=>Math.round(value*100)/100;
const environment=/^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG|TZ)$/i;
const changed='源码版本不一致，请重新导入同一个本机目录。';
let running=false,latest;

// Never run package scripts, shell strings, browser-supplied paths or test
// names. Restrict discovery to actual top-level Node test imports.
export function isTest(file,source,titles){
  if(!/\.test\.[cm]?js$/i.test(file)||/[?*\[\]{}]/.test(file)||
    /(^|\/)(?:__fixtures__|fixtures?|examples?|samples?|node_modules)\//i.test(file))return false;
  try{
    const {body}=parse(source,{sourceType:file.endsWith('.cjs')?'script':'module',ecmaVersion:'latest'});
    const found=body.some(stmt=>{
      if(stmt.type==='ImportDeclaration')return stmt.source.value==='node:test';
      return stmt.declarations?.some(({init})=>init?.type==='CallExpression'&&
        init.callee.name==='require'&&init.arguments[0]?.value==='node:test');
    });
    if(found&&titles)for(const {expression} of body){
      if(expression?.type!=='CallExpression'||!['test','it','describe'].includes(expression.callee.name))continue;
      const name=expression.arguments[0]?.value;
      if(typeof name==='string')titles.push(name);
    }
    return found;
  }catch{return false}
}

function inspect(root,version){
  if(!root||!isAbsolute(root))return {matched:false,reason:'请在启动服务时用 GLASSBOX_FEATURE_ROOT 绑定可信的本机目录。'};
  const project=readWorkspace(root);
  if(project.version!==version)return {matched:false,reason:changed};
  const files=Object.keys(project.sources).filter(file=>isTest(file,project.sources[file])).sort();
  const reason=!files.length?'没有找到直接引用 node:test 的 *.test.js、*.test.mjs 或 *.test.cjs。':
    files.length>100?'测试文件超过 100 份，请改用更小的目录。':'';
  return {matched:true,version,files,reason,project};
}

// On timeout stop only the test process we own, including any subprocesses
// (for example a temporary SQL engine). Closing the UI isn't a timeout:
// leave normal test teardown in control when the user leaves the page.
export function terminate(child){
  if(!child.pid||child.exitCode!==null||child.signalCode!==null)return;
  if(process.platform!=='win32'){
    try{process.kill(-child.pid,'SIGKILL')}catch{child.kill('SIGKILL')}
    return;
  }
  const kill=spawn(join(process.env.SystemRoot,'System32','taskkill.exe'),
    ['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
  kill.on('error',()=>child.kill());
  kill.on('exit',code=>{if(code)child.kill()});
}

// Electron's execPath is the editor. Resolve a real Node from absolute PATH
// entries before changing cwd; Windows must not pick a local node.exe there.
export function nodeExecutable(){
  if(!process.versions.electron&&/(?:^|[\\/])node(?:\.exe)?$/i.test(process.execPath))return process.execPath;
  const path=Object.entries(process.env).find(([k])=>k.toLowerCase()==='path')?.[1]||'';
  for(const item of path.split(delimiter)){
    const dir=item.replace(/^"|"$/g,'');
    if(!isAbsolute(dir))continue;
    const file=join(dir,process.platform==='win32'?'node.exe':'node');
    try{
      if(!statSync(file).isFile())continue;
      accessSync(file,constants.X_OK);
      return file;
    }catch{ /* Try the next PATH entry. */ }
  }
  throw Error('未找到 Node.js，请安装 Node.js 24 并重启编辑器。');
}

async function execute(node,root,file,signal){
  const dir=mkdtempSync(join(tmpdir(),'glassbox-run-'));
  try{return await runFile(node,root,file,signal,join(dir,'result.json'))}
  finally{rmSync(dir,{force:true,recursive:true,maxRetries:3})}
}

async function runFile(node,root,file,signal,output){
  // One child per file keeps modules and global state isolated. The reporter
  // runs in that process, so its Worker events are from the tested program.
  const child=spawn(node,['--test','--test-isolation=none','--test-timeout=90000',
    '--test-reporter='+reporter,'--test-reporter-destination='+output,'./'+file],{
    cwd:root,windowsHide:true,stdio:'ignore',detached:process.platform!=='win32',
    env:Object.fromEntries(Object.entries(process.env).filter(([key])=>environment.test(key)))
  });
  const abort=()=>terminate(child);
  signal.addEventListener('abort',abort,{once:true});
  let code;
  try{[code]=await once(child,'close')}
  catch{throw Error('无法启动 Node 测试进程：'+file)}
  finally{signal.removeEventListener('abort',abort)}
  signal.throwIfAborted();
  const size=statSync(output,{throwIfNoEntry:false})?.size;
  if(!size)throw Error('进程未生成测试结果（退出码 '+code+'）：'+file);
  if(size>2*1024*1024)throw Error('单份测试报告超过 2 MB。');
  let report;
  try{report=JSON.parse(readFileSync(output,'utf8'))}
  catch{throw Error('测试进程返回的报告损坏：'+file)}
  if(report.truncated||report.count!==report.cases.length)throw Error('测试报告不完整：'+file);
  if(code!==0&&!report.cases.some(row=>row.status==='fail')){
    report.cases.push({file,line:1,label:file,status:'fail',ok:false,duration:0,error:'测试进程异常结束'});
  }
  return {...report,file,pid:child.pid};
}

export async function runWorkspaceTests(root,version,signal,selected){
  const {project,files:discovered,reason}=inspect(root,version);
  if(reason)throw Error(reason);
  // Only narrow the local discovery set. The HTTP endpoint always runs it all.
  const files=selected?discovered.filter(file=>selected.includes(file)):discovered;
  if(selected&&(!files.length||files.length!==selected.length))throw Error('测试范围已变化，请刷新后重试。');
  const end=AbortSignal.timeout(120000);
  const stop=signal?AbortSignal.any([signal,end]):end;
  const start=epoch(),cases=[],lanes=[],lines=new Map(),node=nodeExecutable();
  function sourceLine(site){
    if(!site||typeof site.file!=='string'||!Object.hasOwn(project.sources,site.file)||
      !Number.isSafeInteger(site.line)||site.line<1)return false;
    if(!lines.has(site.file))lines.set(site.file,project.sources[site.file].split('\n'));
    return !!lines.get(site.file)[site.line-1]?.trim();
  }
  let index=0,error;
  async function next(){
    while(index<files.length&&!error){
      stop.throwIfAborted();
      try{
        const {file,pid,started,ended,workers,cases:rows}=await execute(node,root,files[index++],stop);
        const relative=time=>ms(Math.max(0,time-start));
        lanes.push({file,pid,threadId:0,start:relative(started),end:relative(ended)});
        for(const {threadId,start:begin,end:finish,site} of workers){
          if(!Number.isInteger(threadId)||threadId<=0||!Number.isFinite(finish))continue;
          const lane={file,pid,threadId,start:relative(begin),end:relative(finish)};
          if(sourceLine(site))lane.site=site;
          lanes.push(lane);
        }
        for(const row of rows){
          const {observations,...entry}=row;
          if(!sourceLine(row)){entry.file=file;entry.line=1}
          else if(row.status==='pass'&&row.ok&&Array.isArray(observations)){
            const valid=observations.filter(sourceLine);
            if(valid.length)entry.observations=valid;
          }
          cases.push({...entry,duration:ms(row.duration),pid});
        }
        if(cases.length>2000||lanes.length>1000)throw Error('测试数据超出本地显示上限，请选择较小的目录。');
      }catch(e){error=e}
    }
  }
  await Promise.all(Array.from({length:Math.min(3,files.length)},next));
  if(end.aborted)throw Error('测试超过两分钟，已停止。');
  stop.throwIfAborted();
  if(error)throw error;
  if(!cases.length)throw Error('没有执行任何测试用例。');
  if(readWorkspace(root).version!==version)throw Error('测试期间源码发生变化，请重新导入。');
  lanes.sort((a,b)=>a.start-b.start);
  cases.sort((a,b)=>a.file.localeCompare(b.file)||a.line-b.line);
  return {matched:true,version,files,cases,lanes,duration:ms(epoch()-start)};
}

export async function workspaceTests(req,res,send){
  let raw='',input;
  req.setEncoding('utf8');
  for await(const chunk of req){
    raw+=chunk;
    if(raw.length>256)return send(413,{error:'测试请求过长。'});
  }
  try{input=JSON.parse(raw)}catch{}
  if(!['inspect','run'].includes(input?.action)||Object.keys(input).length!==2||
    typeof input.version!=='string'||!/^[0-9a-f]{16}$/.test(input.version))
    return send(400,{error:'请提供操作和源码版本。'});
  const root=process.env.GLASSBOX_FEATURE_ROOT;
  if(input.action==='inspect'){
    const {project,...meta}=inspect(root,input.version);
    if(meta.matched&&latest?.version===input.version)meta.latest=latest;
    return send(200,meta);
  }
  if(running)return send(429,{error:'正在执行本机项目测试，请稍候。'});
  if(res.destroyed)return;
  running=true;
  try{
    const result=await runWorkspaceTests(root,input.version);
    latest={...result,finished:new Date().toISOString()};
    if(!res.destroyed)return send(200,latest);
  }catch(e){
    if(!res.destroyed)return send(409,{error:/^[一-鿿]/.test(e.message)?e.message.slice(0,180):'本地测试失败，未取得完整结果。'});
  }finally{running=false}
}
