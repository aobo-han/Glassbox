import {copyFileSync,existsSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {canonicalRoot} from './hub.mjs';

function resolveRepoPath(rel){
  const url=import.meta?.url;
  if(!url)return null;
  try{
    const candidate=fileURLToPath(new URL(rel,url));
    return existsSync(candidate)?candidate:null;
  }catch{return null}
}

const defaultCliPath=resolveRepoPath('../../cli.mjs');
const defaultVsixPath=resolveRepoPath('../../dist/Glassbox-Code.vsix');

function atomicWrite(file,content){
  mkdirSync(dirname(file),{recursive:true});
  if(existsSync(file)){
    const backup=file+'.glassbox.bak';
    if(!existsSync(backup))copyFileSync(file,backup);
  }
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(tmp,content,'utf8');
    renameSync(tmp,file);
  }finally{
    try{unlinkSync(tmp)}catch(e){if(e.code!=='ENOENT')throw e}
  }
}

function upsertJsonMcp(file,entry,dryRun){
  let data={};
  if(existsSync(file)){
    const raw=readFileSync(file,'utf8').trim();
    if(raw){
      try{data=JSON.parse(raw)}
      catch{return {status:'skipped',reason:'配置文件不是合法 JSON，已跳过以避免损坏'}}
    }
  }
  if(!data||typeof data!=='object'||Array.isArray(data)){
    return {status:'skipped',reason:'配置文件根节点不是对象，已跳过'};
  }
  const servers=data.mcpServers&&typeof data.mcpServers==='object'&&!Array.isArray(data.mcpServers)
    ?data.mcpServers:{};
  const existing=servers.glassbox;
  const unchanged=existing&&existing.command===entry.command&&
    JSON.stringify(existing.args)===JSON.stringify(entry.args);
  if(unchanged)return {status:'unchanged',path:file};
  if(dryRun)return {status:'would-update',path:file};
  data.mcpServers={...servers,glassbox:entry};
  atomicWrite(file,JSON.stringify(data,null,2)+'\n');
  return {status:'updated',path:file};
}

function tomlSection(entry){
  const args=entry.args.map(a=>JSON.stringify(a)).join(', ');
  return [
    '[mcp_servers.glassbox]',
    'command = '+JSON.stringify(entry.command),
    'args = ['+args+']'
  ].join('\n');
}

function upsertCodexToml(file,entry,dryRun){
  const section=tomlSection(entry);
  const raw=existsSync(file)?readFileSync(file,'utf8').replaceAll('\r\n','\n'):'';
  const blockRe=/^\[mcp_servers\.glassbox\]\n(?:(?!\[)[^\n]*\n?)*/m;
  let next;
  if(blockRe.test(raw)){
    const current=raw.match(blockRe)[0].trim();
    if(current===section)return {status:'unchanged',path:file};
    next=raw.replace(blockRe,section+'\n');
  }else{
    next=(raw.trimEnd()?(raw.trimEnd()+'\n\n'):'')+section+'\n';
  }
  if(dryRun)return {status:'would-update',path:file};
  atomicWrite(file,next);
  return {status:'updated',path:file};
}

function detectCodeCli(){
  const bin=process.platform==='win32'?'code.cmd':'code';
  try{
    execFileSync(bin,['--version'],{windowsHide:true,stdio:'ignore',timeout:3000});
    return bin;
  }catch{return null}
}

export function detectSetupTargets(root,{homeDir=homedir(),cliPath=defaultCliPath,nodeExec=process.execPath,vsixPath=defaultVsixPath,includeProjectMcp=false}={}){
  const projectRoot=canonicalRoot(root);
  const entry=cliPath
    ?{command:nodeExec,args:[cliPath,'mcp',projectRoot]}
    :{command:'glassbox',args:['mcp',projectRoot]};
  const targets=[];

  const codexDir=join(homeDir,'.codex');
  if(existsSync(codexDir)){
    targets.push({id:'codex',name:'Codex',kind:'toml',path:join(codexDir,'config.toml'),detected:true});
  }
  const claudeConfig=join(homeDir,'.claude.json');
  const claudeDir=join(homeDir,'.claude');
  if(existsSync(claudeConfig)||existsSync(claudeDir)){
    targets.push({id:'claude-code',name:'Claude Code',kind:'json',path:claudeConfig,detected:true});
  }
  const cursorDir=join(homeDir,'.cursor');
  if(existsSync(cursorDir)){
    targets.push({id:'cursor',name:'Cursor',kind:'json',path:join(cursorDir,'mcp.json'),detected:true});
  }
  if(includeProjectMcp||!targets.length){
    targets.push({id:'project-mcp',name:'项目级 .mcp.json',kind:'json',path:join(projectRoot,'.mcp.json'),detected:true});
  }

  return {
    projectRoot,
    entry,
    targets,
    vsixExists:Boolean(vsixPath&&existsSync(vsixPath)),
    vsixPath:vsixPath||''
  };
}

export function runSetup(root,{homeDir=homedir(),cliPath=defaultCliPath,nodeExec=process.execPath,vsixPath=defaultVsixPath,dryRun=false,installVsCode=false,includeProjectMcp=false}={}){
  const plan=detectSetupTargets(root,{homeDir,cliPath,nodeExec,vsixPath,includeProjectMcp});
  const results=[];
  for(const target of plan.targets){
    const res=target.kind==='toml'
      ?upsertCodexToml(target.path,plan.entry,dryRun)
      :upsertJsonMcp(target.path,plan.entry,dryRun);
    results.push({id:target.id,name:target.name,path:target.path,...res});
  }

  let vscodeResult={detected:false,status:'skipped',path:plan.vsixPath};
  const codeBin=detectCodeCli();
  if(codeBin){
    vscodeResult.detected=true;
    if(!plan.vsixExists){
      vscodeResult.status='missing-vsix';
    }else if(!installVsCode){
      vscodeResult.status='available';
    }else if(dryRun){
      vscodeResult.status='would-install';
    }else{
      try{
        execFileSync(codeBin,['--install-extension',plan.vsixPath,'--force'],{windowsHide:true,stdio:'pipe',timeout:30000});
        vscodeResult.status='installed';
      }catch(err){
        vscodeResult.status='error';
        vscodeResult.reason=err?.message||String(err);
      }
    }
  }

  return {
    projectRoot:plan.projectRoot,
    dryRun,
    entry:plan.entry,
    results,
    vscode:vscodeResult
  };
}

export function formatSetupReport(report){
  const icon={
    updated:'✓',
    unchanged:'✓',
    'would-update':'•',
    installed:'✓',
    available:'•',
    skipped:'-',
    'missing-vsix':'-',
    error:'!'
  };
  const text={
    updated:'已写入 MCP 接入',
    unchanged:'已接入（无需修改）',
    'would-update':'将写入 MCP 接入（dry-run）',
    skipped:'已跳过'
  };
  const lines=[
    'Glassbox Setup · 工程目录：'+report.projectRoot,
    ''
  ];
  for(const r of report.results){
    lines.push(`  ${icon[r.status]||'•'} ${r.name}：${text[r.status]||r.status}${r.reason?'（'+r.reason+'）':''}`);
    lines.push(`    ${r.path}`);
  }
  if(report.vscode.detected){
    const vsMsg={
      installed:'已安装最新 Glassbox VS Code 扩展',
      'would-install':'将安装 dist/Glassbox-Code.vsix（dry-run）',
      available:'检测到 VS Code 与本地 VSIX，可加 --install-vscode 一键安装扩展',
      'missing-vsix':'检测到 VS Code，运行 npm run build:vscode 后可一键安装',
      error:'VS Code 扩展安装失败：'+(report.vscode.reason||'')
    }[report.vscode.status];
    lines.push(`  ${icon[report.vscode.status]||'•'} VS Code：${vsMsg}`);
  }
  lines.push(
    '',
    report.dryRun
      ?'以上为预览，去掉 --dry-run 执行正式接入。'
      :'全部接入完成后，重新打开或重载对应 AI 客户端即可直接共享当前工程的 Glassbox Hub。'
  );
  return lines;
}
