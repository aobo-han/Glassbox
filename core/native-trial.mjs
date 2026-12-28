import {execFile} from 'node:child_process';
import {mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {basename,dirname,join,relative,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {stripVTControlCharacters} from 'node:util';
import {isNative} from '../studio/features/source-files.js';

function run(cmd,args,cwd,input,signal){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(path|pathext|systemroot|windir|comspec|systemdrive|tmp|temp|tmpdir|lang|tz)$/i.test(key)));
  return new Promise((done,reject)=>{
    const child=execFile(cmd,args,{cwd,env:{...env,LC_ALL:'C'},windowsHide:true,timeout:input===undefined?30000:5000,
      signal,encoding:'utf8',maxBuffer:input===undefined?2*1024*1024:65536},(e,out,err)=>{
      if(e&&(e.killed||e.signal||typeof e.code!=='number')){
        const reason=e.code==='ENOENT'?'未找到 '+basename(cmd)+'，请检查本机工具链。':
          e.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'?'输出过长，已停止。':
          signal?.aborted?'已取消运行。':'运行超时或被中断，未取得完整结果。';
        return reject(Error(reason));
      }
      done({code:e?.code??0,out,err});
    });
    child.stdin.on('error',()=>{}); // A program can exit without reading stdin.
    child.stdin.end(input&&!input.endsWith('\n')?input+'\n':input);
  });
}

// gcov reports counters, not a timeline. Attach a counter only when file,
// line and source text all belong to this exact copy.
function counters(output,dir,sources){
  const hits=new Map();
  let file,lines,site;
  for(const row of output.split(/\r?\n/)){
    const head=row.match(/^\s*-:\s*0:Source:(.+)$/);
    if(head){
      file=relative(dir,resolve(dir,head[1])).replaceAll('\\','/');
      lines=Object.hasOwn(sources,file)?sources[file].split('\n'):null;
      site=null;
      continue;
    }
    if(!lines)continue;
    const m=row.match(/^\s*(\d+\*?|#####|=====|-):\s*(\d+):(.*)$/);
    if(m){
      site=null;
      const line=Number(m[2]);
      if(m[1]==='-'||lines[line-1]!==m[3])continue;
      site={file,line,count:parseInt(m[1],10)||0,arms:[]};
      hits.set(file+':'+line,site);
    }else if(site){
      const n=row.match(/^branch\s+\d+\s+(?:taken (\d+)|never executed)/);
      if(n)site.arms.push(Number(n[1]||0));
    }
  }
  return hits;
}

function compare(a,b){
  const different=[],same=[];
  for(const [key,x] of a){
    const y=b.get(key);
    if(!y||!x.count&&!y.count)continue;
    const branch=x.arms.length&&x.arms.length===y.arms.length&&x.arms.join()!==y.arms.join();
    const label='执行次数 '+x.count+' → '+y.count+
      (branch?'，分支计数 ['+x.arms.join(', ')+'] → ['+y.arms.join(', ')+']':'');
    (branch||x.count!==y.count?different:same).push({file:x.file,line:x.line,label});
  }
  const total=different.length+same.length;
  return {sites:[...different,...same].slice(0,24),summary:total?
    'gcov 可核对 '+total+' 行，'+different.length+' 行计数不同。先列差异，最多 24 行；计数不代表先后顺序。':
    '未取得可匹配的行计数，不能判断具体路径。'};
}

export async function runNativeTrial(project,file,inputs,prediction,signal){
  if(!Array.isArray(inputs)||inputs.length!==2||inputs.some(s=>typeof s!=='string'||s.length>2000))
    throw Error('请输入两组标准输入，每组不超过 2,000 字。');
  if(!['same','change'].includes(prediction))throw Error('请先预测输出和退出码是否变化。');
  const dir=mkdtempSync(join(tmpdir(),'glassbox-compare-'));
  try{
    for(const [path,text] of Object.entries(project.sources)){
      if(!isNative(path))continue;
      const dest=join(dir,path);
      mkdirSync(dirname(dest),{recursive:true});
      writeFileSync(dest,text,{flag:'wx'});
    }
    const bin=join(dir,process.platform==='win32'?'trial.exe':'trial');
    const compiler=file.endsWith('.c')?'gcc':'g++';
    const args=['-O0','./'+file,'-o',basename(bin)];
    let build=await run(compiler,['--coverage',...args],dir,undefined,signal);
    if(build.code)build=await run(compiler,args,dir,undefined,signal);
    if(build.code)throw Error('无法独立编译 '+file+'。目前只编译一个入口源文件及其头文件。\n'+stripVTControlCharacters(build.err).slice(0,500));
    const graph=readdirSync(dir).find(s=>s.endsWith('.gcno'));
    async function once(input,tag){
      const cwd=join(dir,'run-'+tag);
      mkdirSync(cwd);
      const res=await run(bin,[],cwd,input,signal);
      res.hits=new Map();
      if(graph){
        try{
          const info=await run('gcov',['-t','-b','-c','./'+graph],dir,undefined,signal);
          if(!info.code)res.hits=counters(info.out,dir,project.sources);
        }catch{signal?.throwIfAborted()}
        rmSync(join(dir,graph.replace(/\.gcno$/,'.gcda')),{force:true});
      }
      return res;
    }
    const a=await once(inputs[0],'A'),b=await once(inputs[1],'B');
    const same=a.code===b.code&&a.out===b.out&&a.err===b.err;
    const {sites,summary}=compare(a.hits,b.hits);
    const show=s=>JSON.stringify(stripVTControlCharacters(s)).slice(0,400);
    const display=(tag,i,r)=>tag+' 输入 '+show(i)+' → 退出码 '+r.code+'，输出 '+show(r.out)+(r.err?'，错误输出 '+show(r.err):'');
    const text=['实测 '+file+' · 预测'+(prediction==='same'?'不变':'改变')+'，输出和退出码'+(same?'相同':'有差异')+
      '（'+(same===(prediction==='same')?'支持':'与预测冲突')+'）',display('A',inputs[0],a),display('B',inputs[1],b),summary].join('\n');
    return {text,sites,threads:[]};
  }finally{rmSync(dir,{recursive:true,force:true,maxRetries:3})}
}
