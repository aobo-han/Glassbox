import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';

import {tmpdir} from 'node:os';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export const cli=process.env.CODEX_APP_RUNTIME_CLI_PATH|| (process.platform==='win32'?'codex.exe':'codex');
export const reviewModel=Object.freeze({model:'gpt-6-luna',effort:'medium'});
export async function infer(prompt,format,signal){
  const dir=await mkdtemp(join(tmpdir(),'glassbox-observe-')),out=join(dir,'plan.json');
  try{
    const schema=join(dir,'format.json');
    await writeFile(schema,JSON.stringify(format));
    const args=['exec','--model',reviewModel.model,'--effort',reviewModel.effort,'--skip-git-repo-check','--ignore-user-config','--ephemeral','--no-subagents','--no-read-memories','--disable','shell_tool','--disable','unified_exec','--disable','apps','--web-search','disabled','-s','read-only','--color','never','--output-schema',schema,'--output-last-message',out,'-'];
    const env={...process.env};
    for(const key in env)if(/(TOKEN|API_KEY|PASSWORD|SECRET|CODEX_(THREAD_ID|SESSION_ID|APP_TOOLS_PIPE_PATH))/i.test(key))delete env[key];
    await new Promise((ok,fail)=>{
      if(signal.aborted)return fail(Error('已停止'));
      const proc=spawn(cli,args,{cwd:dir,env,windowsHide:true,signal,stdio:['pipe','ignore','pipe']});
      let error='';
      proc.stdin.on('error',()=>{});
      proc.stderr.on('data',c=>{error=(error+c.toString()).slice(-2500)});
      proc.on('error',e=>fail(Error(e.name==='AbortError'?'提问已取消或超时。':'无法启动 Codex，请通过 Start.cmd 启动并检查 Codex 登录。')));
      proc.on('close',code=>{
        if(code===0||existsSync(out))ok();
        else fail(Error(/quota|usage limit/i.test(error)?'Codex 额度暂不可用。':/unauthorized|sign in|login required/i.test(error)?'请先登录 Codex。':'Codex 未能返回实验方案，请检查登录、网络或稍后重试。'));
      });
      proc.stdin.end(prompt);
    });
    return JSON.parse(await readFile(out,'utf8'));
  }finally{await rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{})}
}
