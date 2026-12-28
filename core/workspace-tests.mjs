import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempDisposableSync,readFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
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
function isTest(file,source){
  if(!/\.test\.[cm]?js$/i.test(file)||/[?*\[\]{}]/.test(file)||
    /(^|\/)(?:__fixtures__|fixtures?|examples?|samples?|node_modules)\//i.test(file))return false;
  try{
    const {body}=parse(source,{sourceType:file.endsWith('.cjs')?'script':'module',ecmaVersion:'latest'});
    return body.some(stmt=>{
      if(stmt.type==='ImportDeclaration')return stmt.source.value==='node:test';
      return stmt.declarations?.some(({init})=>init?.type==='CallExpression'&&
        init.callee.name==='require'&&init.arguments[0]?.value==='node:test');
    });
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
function terminate(child){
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

async function execute(root,file,signal){
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox-run-'));
  const output=join(tmp.path,'result.json');
  // One child per file keeps modules and global state isolated. The reporter
  // runs in that process, so its Worker events are from the tested program.
  const child=spawn(process.execPath,['--test','--test-isolation=none','--test-timeout=90000',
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

export async function runWorkspaceTests(root,version,signal){
  const {project,files,reason}=inspect(root,version);
  if(reason)throw Error(reason);
  const end=AbortSignal.timeout(120000);
  const stop=signal?AbortSignal.any([signal,end]):end;
  const start=epoch(),cases=[],lanes=[];
  const sourceLine=site=>site&&Object.hasOwn(project.sources,site.file)&&Number.isInteger(site.line)
    &&site.line>0&&!!project.sources[site.file].split('\n')[site.line-1]?.trim();
  let index=0,error;
  async function next(){
    while(index<files.length&&!error){
      stop.throwIfAborted();
      try{
        const {file,pid,started,ended,workers,cases:rows}=await execute(root,files[index++],stop);
        const relative=time=>ms(Math.max(0,time-start));
        lanes.push({file,pid,threadId:0,start:relative(started),end:relative(ended)});
        for(const {threadId,start:begin,end:finish,site} of workers){
          if(!Number.isInteger(threadId)||threadId<=0||!Number.isFinite(finish))continue;
          const lane={file,pid,threadId,start:relative(begin),end:relative(finish)};
          if(sourceLine(site))lane.site=site;
          lanes.push(lane);
        }
        for(const row of rows){
          if(!sourceLine(row)){row.file=file;row.line=1}
          cases.push({...row,duration:ms(row.duration),pid});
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
