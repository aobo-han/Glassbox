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
const defaultIsRepoCheckout=Boolean(resolveRepoPath('../../plugins/vscode/package.json'));

const envMs=(name,fallback)=>{
  const n=Number(process.env[name]);
  return Number.isFinite(n)&&n>0?Math.floor(n):fallback;
};

function detectEol(raw){
  return raw.includes('\r\n')?'\r\n':'\n';
}

function applyEol(text,eol){
  return eol==='\r\n'?text.replace(/\r?\n/g,'\r\n'):text.replace(/\r\n/g,'\n');
}

function extractMcpRoot(args){
  if(!Array.isArray(args))return null;
  const idx=args.indexOf('mcp');
  if(idx>=0&&typeof args[idx+1]==='string'&&args[idx+1].trim())return args[idx+1];
  return null;
}

function atomicWrite(file,content,{createBackup=true}={}){
  mkdirSync(dirname(file),{recursive:true});
  let backupPath=null;
  let backupCreated=false;
  if(createBackup&&existsSync(file)){
    backupPath=file+'.glassbox.bak';
    if(!existsSync(backupPath)){
      copyFileSync(file,backupPath);
      backupCreated=true;
    }
  }
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(tmp,content,'utf8');
    renameSync(tmp,file);
  }finally{
    try{unlinkSync(tmp)}catch(e){if(e.code!=='ENOENT')throw e}
  }
  return {backupPath,backupCreated};
}

function stripTomlComment(line){
  let quote=null,escape=false;
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(quote==='"'){
      if(escape){escape=false;continue}
      if(ch==='\\'){escape=true;continue}
      if(ch==='"')quote=null;
    }else if(quote==="'"){
      if(ch==="'")quote=null;
    }else{
      if(ch==='"'||ch==="'")quote=ch;
      else if(ch==='#')return line.slice(0,i);
    }
  }
  return line;
}

function bracketDelta(text){
  let quote=null,escape=false,delta=0;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quote==='"'){
      if(escape){escape=false;continue}
      if(ch==='\\'){escape=true;continue}
      if(ch==='"')quote=null;
    }else if(quote==="'"){
      if(ch==="'")quote=null;
    }else{
      if(ch==='"'||ch==="'")quote=ch;
      else if(ch==='[')delta++;
      else if(ch===']')delta--;
    }
  }
  return delta;
}

function validateTomlSyntax(normalized){
  if(normalized.includes('\0'))return false;
  const lines=normalized.split('\n');
  let multiline=null;
  let depth=0;
  for(const rawLine of lines){
    const line=rawLine;
    if(multiline){
      const idx=line.indexOf(multiline);
      if(idx>=0)multiline=null;
      continue;
    }
    const trimmed=line.trim();
    if(!trimmed||trimmed.startsWith('#'))continue;
    const code=stripTomlComment(line).trim();
    if(!code)continue;
    if(depth===0&&code.startsWith('[')){
      const isArrayTable=code.startsWith('[[');
      if(isArrayTable?!code.endsWith(']]'):!code.endsWith(']'))return false;
      continue;
    }
    if(code.includes('"""')){
      const count=(code.match(/"""/g)||[]).length;
      if(count%2===1)multiline='"""';
      continue;
    }
    if(code.includes("'''")){
      const count=(code.match(/'''/g)||[]).length;
      if(count%2===1)multiline="'''";
      continue;
    }
    // Check unclosed quotes on single-line entries
    let quote=null,escape=false;
    for(let i=0;i<code.length;i++){
      const ch=code[i];
      if(quote==='"'){
        if(escape){escape=false;continue}
        if(ch==='\\'){escape=true;continue}
        if(ch==='"')quote=null;
      }else if(quote==="'"){
        if(ch==="'")quote=null;
      }else if(ch==='"'||ch==="'"){
        quote=ch;
      }
    }
    if(quote)return false;
    depth=Math.max(0,depth+bracketDelta(code));
  }
  return !multiline&&depth===0;
}

function parseTomlStringValue(expr){
  const t=expr.trim();
  if(t.startsWith('"')&&t.endsWith('"')){
    try{return JSON.parse(t)}catch{return null}
  }
  if(t.startsWith("'")&&t.endsWith("'"))return t.slice(1,-1);
  return null;
}

function parseTomlStringArray(expr){
  const t=expr.trim();
  if(!t.startsWith('[')||!t.endsWith(']'))return null;
  try{
    const parsed=JSON.parse(t);
    if(Array.isArray(parsed)&&parsed.every(v=>typeof v==='string'))return parsed;
  }catch{}
  // Fallback for trailing commas or single-quoted TOML string arrays
  const inner=t.slice(1,-1);
  const items=[];
  const re=/"(?:\\.|[^"\\])*"|'(?:[^']*)'/g;
  let m;
  while((m=re.exec(inner))!==null){
    const val=parseTomlStringValue(m[0]);
    if(val===null)return null;
    items.push(val);
  }
  return items;
}

function locateGlassboxTomlSection(lines){
  let depth=0;
  let headerIdx=-1;
  let endIdx=lines.length;
  for(let i=0;i<lines.length;i++){
    const code=stripTomlComment(lines[i]).trim();
    if(depth===0&&code.startsWith('[')){
      if(headerIdx===-1){
        if(/^\[\s*mcp_servers\.glassbox\s*\]$/.test(code)){
          headerIdx=i;
          continue;
        }
      }else{
        endIdx=i;
        break;
      }
    }
    depth=Math.max(0,depth+bracketDelta(code));
  }
  if(headerIdx===-1)return null;

  // Scan key spans inside [mcp_servers.glassbox] without touching comments or unknown keys.
  let cmdSpan=null,argsSpan=null;
  let currentCommand=null,currentArgs=null;
  const otherKeyLines=[];
  for(let i=headerIdx+1;i<endIdx;i++){
    const code=stripTomlComment(lines[i]).trim();
    if(!code)continue;
    const match=code.match(/^([A-Za-z0-9_-]+)\s*=\s*(.*)$/);
    if(!match)continue;
    const key=match[1];
    let expr=match[2];
    let spanEnd=i;
    let d=bracketDelta(expr);
    while(d>0&&spanEnd+1<endIdx){
      spanEnd++;
      const nextCode=stripTomlComment(lines[spanEnd]).trim();
      expr+='\n'+nextCode;
      d+=bracketDelta(nextCode);
    }
    if(key==='command'){
      cmdSpan={start:i,end:spanEnd};
      currentCommand=parseTomlStringValue(expr);
    }else if(key==='args'){
      argsSpan={start:i,end:spanEnd};
      currentArgs=parseTomlStringArray(expr);
    }else{
      otherKeyLines.push(i);
    }
    i=spanEnd;
  }
  return {headerIdx,endIdx,cmdSpan,argsSpan,currentCommand,currentArgs,otherKeyLines};
}

function upsertJsonMcp(file,entry,dryRun){
  let data={};
  let eol='\n';
  if(existsSync(file)){
    const rawText=readFileSync(file,'utf8');
    eol=detectEol(rawText);
    const raw=rawText.trim();
    if(raw){
      try{data=JSON.parse(raw)}
      catch{return {status:'skipped',path:file,reason:'配置文件不是合法 JSON，已跳过以避免损坏'}}
    }
  }
  if(!data||typeof data!=='object'||Array.isArray(data)){
    return {status:'skipped',path:file,reason:'配置文件根节点不是对象，已跳过'};
  }
  const servers=data.mcpServers&&typeof data.mcpServers==='object'&&!Array.isArray(data.mcpServers)
    ?data.mcpServers:{};
  const existing=servers.glassbox;
  const previousRoot=extractMcpRoot(existing?.args);
  const nextRoot=extractMcpRoot(entry.args);
  const switchedRoot=previousRoot&&nextRoot&&previousRoot!==nextRoot?previousRoot:null;
  const unchanged=existing&&existing.command===entry.command&&
    JSON.stringify(existing.args)===JSON.stringify(entry.args);
  if(unchanged)return {status:'unchanged',path:file};
  if(dryRun)return {status:'would-update',path:file,...(switchedRoot?{previousRoot:switchedRoot}:{})};
  data.mcpServers={...servers,glassbox:entry};
  const {backupPath,backupCreated}=atomicWrite(file,applyEol(JSON.stringify(data,null,2)+'\n',eol));
  return {
    status:'updated',
    path:file,
    ...(switchedRoot?{previousRoot:switchedRoot}:{}),
    ...(backupPath?{backupPath,backupCreated}:{})
  };
}

function removeJsonMcp(file,dryRun){
  if(!existsSync(file))return {status:'unchanged',path:file,reason:'配置文件不存在'};
  const rawText=readFileSync(file,'utf8');
  const eol=detectEol(rawText);
  const raw=rawText.trim();
  if(!raw)return {status:'unchanged',path:file,reason:'未包含 Glassbox 配置'};
  let data;
  try{data=JSON.parse(raw)}
  catch{return {status:'skipped',path:file,reason:'配置文件不是合法 JSON，已跳过'}}
  if(!data||typeof data!=='object'||Array.isArray(data)||!data.mcpServers||typeof data.mcpServers!=='object'||!Object.hasOwn(data.mcpServers,'glassbox')){
    return {status:'unchanged',path:file,reason:'未包含 Glassbox 配置'};
  }
  if(dryRun)return {status:'would-remove',path:file};
  const nextServers={...data.mcpServers};
  delete nextServers.glassbox;
  data.mcpServers=nextServers;
  atomicWrite(file,applyEol(JSON.stringify(data,null,2)+'\n',eol),{createBackup:false});
  return {status:'removed',path:file};
}

function tomlSectionLines(entry){
  const args=entry.args.map(a=>JSON.stringify(a)).join(', ');
  return [
    '[mcp_servers.glassbox]',
    'command = '+JSON.stringify(entry.command),
    'args = ['+args+']'
  ];
}

function upsertCodexToml(file,entry,dryRun){
  const existed=existsSync(file);
  const rawText=existed?readFileSync(file,'utf8'):'';
  const eol=existed?detectEol(rawText):'\n';
  const normalized=rawText.replaceAll('\r\n','\n');
  if(existed&&!validateTomlSyntax(normalized)){
    return {status:'skipped',path:file,reason:'配置文件 TOML 语法异常，已跳过以避免损坏'};
  }
  const cmdLine='command = '+JSON.stringify(entry.command);
  const argsLine='args = ['+entry.args.map(a=>JSON.stringify(a)).join(', ')+']';
  const lines=normalized?normalized.split('\n'):[];
  const found=locateGlassboxTomlSection(lines);
  let next;
  let switchedRoot=null;
  if(found){
    const previousRoot=extractMcpRoot(found.currentArgs);
    const nextRoot=extractMcpRoot(entry.args);
    if(previousRoot&&nextRoot&&previousRoot!==nextRoot)switchedRoot=previousRoot;
    const same=found.currentCommand===entry.command&&
      Array.isArray(found.currentArgs)&&
      JSON.stringify(found.currentArgs)===JSON.stringify(entry.args);
    if(same)return {status:'unchanged',path:file};
    // Surgical in-place update: preserve all comments, blank lines, and extra user keys.
    const updated=lines.slice();
    const replacements=[];
    if(found.cmdSpan)replacements.push({...found.cmdSpan,line:cmdLine});
    if(found.argsSpan)replacements.push({...found.argsSpan,line:argsLine});
    replacements.sort((a,b)=>b.start-a.start);
    for(const rep of replacements){
      updated.splice(rep.start,rep.end-rep.start+1,rep.line);
    }
    const insertAt=found.headerIdx+1;
    if(!found.argsSpan)updated.splice(insertAt,0,argsLine);
    if(!found.cmdSpan)updated.splice(insertAt,0,cmdLine);
    next=updated.join('\n');
    if(!next.endsWith('\n'))next+='\n';
  }else{
    const section=tomlSectionLines(entry).join('\n');
    const trimmed=normalized.trimEnd();
    next=(trimmed?(trimmed+'\n\n'):'')+section+'\n';
  }
  if(dryRun)return {status:'would-update',path:file,...(switchedRoot?{previousRoot:switchedRoot}:{})};
  const {backupPath,backupCreated}=atomicWrite(file,applyEol(next,eol));
  return {
    status:'updated',
    path:file,
    ...(switchedRoot?{previousRoot:switchedRoot}:{}),
    ...(backupPath?{backupPath,backupCreated}:{})
  };
}

function removeCodexToml(file,dryRun){
  if(!existsSync(file))return {status:'unchanged',path:file,reason:'配置文件不存在'};
  const rawText=readFileSync(file,'utf8');
  const eol=detectEol(rawText);
  const normalized=rawText.replaceAll('\r\n','\n');
  if(!validateTomlSyntax(normalized)){
    return {status:'skipped',path:file,reason:'配置文件 TOML 语法异常，已跳过'};
  }
  const lines=normalized.split('\n');
  const found=locateGlassboxTomlSection(lines);
  if(!found)return {status:'unchanged',path:file,reason:'未包含 Glassbox 配置'};
  if(dryRun)return {status:'would-remove',path:file};
  const updated=lines.slice();
  const spans=[];
  if(found.cmdSpan)spans.push(found.cmdSpan);
  if(found.argsSpan)spans.push(found.argsSpan);
  if(!found.otherKeyLines.length)spans.push({start:found.headerIdx,end:found.headerIdx});
  spans.sort((a,b)=>b.start-a.start);
  for(const sp of spans){
    updated.splice(sp.start,sp.end-sp.start+1);
  }
  let next=updated.join('\n').replace(/\n{3,}/g,'\n\n').trimEnd();
  if(next)next+='\n';
  atomicWrite(file,applyEol(next,eol),{createBackup:false});
  return {status:'removed',path:file};
}

function detectCodeCli(){
  const bin=process.platform==='win32'?'code.cmd':'code';
  try{
    execFileSync(bin,['--version'],{windowsHide:true,stdio:'ignore',timeout:envMs('GLASSBOX_CODE_TIMEOUT_MS',3000)});
    return bin;
  }catch{return null}
}

export function detectSetupTargets(root,{homeDir=homedir(),cliPath=defaultCliPath,nodeExec=process.execPath,vsixPath=defaultVsixPath,includeProjectMcp=false,isRepoCheckout=defaultIsRepoCheckout}={}){
  const projectRoot=canonicalRoot(root);
  const entry=cliPath
    ?{command:nodeExec,args:[cliPath,'mcp',projectRoot]}
    :{command:'glassbox',args:['mcp',projectRoot]};
  const targets=[];
  const undetected=[];

  const codexDir=join(homeDir,'.codex');
  const codexPath=join(codexDir,'config.toml');
  if(existsSync(codexDir)){
    targets.push({id:'codex',name:'Codex',kind:'toml',path:codexPath,detected:true,scope:'global'});
  }else{
    undetected.push({id:'codex',name:'Codex',kind:'toml',path:codexPath,detected:false,reason:'未检测到 ~/.codex 目录'});
  }

  const claudeConfig=join(homeDir,'.claude.json');
  const claudeDir=join(homeDir,'.claude');
  if(existsSync(claudeConfig)||existsSync(claudeDir)){
    targets.push({id:'claude-code',name:'Claude Code',kind:'json',path:claudeConfig,detected:true,scope:'global'});
  }else{
    undetected.push({id:'claude-code',name:'Claude Code',kind:'json',path:claudeConfig,detected:false,reason:'未检测到 ~/.claude.json 或 ~/.claude 目录'});
  }

  const cursorDir=join(homeDir,'.cursor');
  const cursorPath=join(cursorDir,'mcp.json');
  if(existsSync(cursorDir)){
    targets.push({id:'cursor',name:'Cursor',kind:'json',path:cursorPath,detected:true,scope:'global'});
  }else{
    undetected.push({id:'cursor',name:'Cursor',kind:'json',path:cursorPath,detected:false,reason:'未检测到 ~/.cursor 目录'});
  }

  if(includeProjectMcp||!targets.length){
    targets.push({id:'project-mcp',name:'项目级 .mcp.json',kind:'json',path:join(projectRoot,'.mcp.json'),detected:true,scope:'project'});
  }

  return {
    projectRoot,
    entry,
    targets,
    undetected,
    vsixExists:Boolean(vsixPath&&existsSync(vsixPath)),
    vsixPath:vsixPath||'',
    isRepoCheckout
  };
}

export function runSetup(root,{homeDir=homedir(),cliPath=defaultCliPath,nodeExec=process.execPath,vsixPath=defaultVsixPath,dryRun=false,installVsCode=false,includeProjectMcp=false,isRepoCheckout=defaultIsRepoCheckout}={}){
  const plan=detectSetupTargets(root,{homeDir,cliPath,nodeExec,vsixPath,includeProjectMcp,isRepoCheckout});

  // Install VS Code extension first when requested, so a failed VSIX install
  // doesn't leave global MCP configs half-mutated without warning.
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
        execFileSync(codeBin,['--install-extension',plan.vsixPath,'--force'],{
          windowsHide:true,
          stdio:'pipe',
          timeout:envMs('GLASSBOX_VSIX_TIMEOUT_MS',30000)
        });
        vscodeResult.status='installed';
      }catch(err){
        vscodeResult.status='error';
        vscodeResult.reason=err?.message||String(err);
      }
    }
  }

  const results=[];
  const abortedByVscode=installVsCode&&vscodeResult.status==='error';
  for(const target of plan.targets){
    if(abortedByVscode){
      results.push({
        id:target.id,
        name:target.name,
        path:target.path,
        scope:target.scope,
        status:'skipped',
        reason:'VS Code 扩展安装失败，已中止写入 MCP 配置以避免半完成状态'
      });
      continue;
    }
    const res=target.kind==='toml'
      ?upsertCodexToml(target.path,plan.entry,dryRun)
      :upsertJsonMcp(target.path,plan.entry,dryRun);
    results.push({id:target.id,name:target.name,scope:target.scope,...res});
  }

  return {
    mode:'setup',
    projectRoot:plan.projectRoot,
    dryRun,
    isRepoCheckout:plan.isRepoCheckout,
    entry:plan.entry,
    results,
    undetected:plan.undetected,
    vscode:vscodeResult
  };
}

function allCandidateTargets(root,homeDir,includeProjectMcp){
  const projectRoot=canonicalRoot(root);
  const list=[
    {id:'codex',name:'Codex',kind:'toml',path:join(homeDir,'.codex','config.toml'),scope:'global'},
    {id:'claude-code',name:'Claude Code',kind:'json',path:join(homeDir,'.claude.json'),scope:'global'},
    {id:'cursor',name:'Cursor',kind:'json',path:join(homeDir,'.cursor','mcp.json'),scope:'global'}
  ];
  const projectMcp=join(projectRoot,'.mcp.json');
  if(includeProjectMcp||existsSync(projectMcp)||existsSync(projectMcp+'.glassbox.bak')){
    list.push({id:'project-mcp',name:'项目级 .mcp.json',kind:'json',path:projectMcp,scope:'project'});
  }
  return {projectRoot,list};
}

export function restoreSetup(root,{homeDir=homedir(),dryRun=false,includeProjectMcp=false}={}){
  const {projectRoot,list}=allCandidateTargets(root,homeDir,includeProjectMcp);
  const results=[];
  for(const target of list){
    const backupPath=target.path+'.glassbox.bak';
    if(existsSync(backupPath)){
      if(dryRun){
        results.push({id:target.id,name:target.name,path:target.path,backupPath,status:'would-restore'});
      }else{
        const content=readFileSync(backupPath,'utf8');
        atomicWrite(target.path,content,{createBackup:false});
        try{unlinkSync(backupPath)}catch(e){if(e.code!=='ENOENT')throw e}
        results.push({id:target.id,name:target.name,path:target.path,backupPath,status:'restored'});
      }
      continue;
    }
    if(existsSync(target.path)){
      const res=target.kind==='toml'
        ?removeCodexToml(target.path,dryRun)
        :removeJsonMcp(target.path,dryRun);
      results.push({id:target.id,name:target.name,...res});
    }
  }
  return {mode:'restore',projectRoot,dryRun,results};
}

export function uninstallSetup(root,{homeDir=homedir(),dryRun=false,includeProjectMcp=false}={}){
  const {projectRoot,list}=allCandidateTargets(root,homeDir,includeProjectMcp);
  const results=[];
  for(const target of list){
    if(!existsSync(target.path))continue;
    const res=target.kind==='toml'
      ?removeCodexToml(target.path,dryRun)
      :removeJsonMcp(target.path,dryRun);
    const backupPath=target.path+'.glassbox.bak';
    results.push({
      id:target.id,
      name:target.name,
      ...res,
      ...(existsSync(backupPath)?{backupPath}:{})
    });
  }
  return {mode:'uninstall',projectRoot,dryRun,results};
}

export function formatSetupReport(report){
  const icon={
    updated:'✓',
    unchanged:'✓',
    'would-update':'•',
    restored:'✓',
    'would-restore':'•',
    removed:'✓',
    'would-remove':'•',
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
    restored:'已从 .glassbox.bak 恢复原配置',
    'would-restore':'将从 .glassbox.bak 恢复原配置（dry-run）',
    removed:'已移除 Glassbox MCP 条目',
    'would-remove':'将移除 Glassbox MCP 条目（dry-run）',
    skipped:'已跳过'
  };
  const titleMap={
    setup:'Glassbox Setup · 工程目录：',
    restore:'Glassbox Setup Restore · 工程目录：',
    uninstall:'Glassbox Setup Uninstall · 工程目录：'
  };
  const lines=[
    (titleMap[report.mode]||titleMap.setup)+report.projectRoot,
    ''
  ];
  if(!report.results.length){
    lines.push('  - 未找到可处理的配置文件。');
  }
  for(const r of report.results){
    const label=report.mode!=='setup'&&r.status==='unchanged'?'无需变更':(text[r.status]||r.status);
    lines.push(`  ${icon[r.status]||'•'} ${r.name}：${label}${r.reason?'（'+r.reason+'）':''}`);
    lines.push(`    ${r.path}`);
    if(r.previousRoot){
      lines.push(`    注意：全局配置原先指向 ${r.previousRoot}，${report.dryRun?'将':'已'}切换为当前工程（多项目隔离请加 --project 写入项目级 .mcp.json）。`);
    }
    if(r.backupPath&&report.mode==='setup'){
      lines.push(`    原配置备份：${r.backupPath}（可用 --restore 恢复，或 --uninstall 仅移除 Glassbox 条目）`);
    }
  }
  if(report.undetected?.length){
    lines.push('','未检测到以下客户端（已跳过）：');
    for(const u of report.undetected){
      lines.push(`  - ${u.name}：${u.reason}`);
    }
  }
  if(report.vscode?.detected){
    const missingMsg=report.isRepoCheckout
      ?'检测到 VS Code，运行 npm run build:vscode 后可加 --install-vscode 一键安装'
      :'检测到 VS Code，但当前 CLI 包未附带 VSIX；请从 Glassbox 预览包选择 Glassbox-Code.vsix 安装';
    const vsMsg={
      installed:'已安装最新 Glassbox VS Code 扩展',
      'would-install':'将安装 dist/Glassbox-Code.vsix（dry-run）',
      available:'检测到 VS Code 与本地 VSIX，可加 --install-vscode 一键安装扩展',
      'missing-vsix':missingMsg,
      error:'VS Code 扩展安装失败：'+(report.vscode.reason||'')
    }[report.vscode.status];
    lines.push(`  ${icon[report.vscode.status]||'•'} VS Code：${vsMsg}`);
  }
  if(report.mode==='setup'){
    lines.push(
      '',
      report.dryRun
        ?'以上为预览，去掉 --dry-run 执行正式接入。'
        :'全部接入完成后，重新打开或重载对应 AI 客户端即可直接共享当前工程的 Glassbox Hub。如需撤回，运行 setup --uninstall 或 setup --restore。'
    );
  }else{
    lines.push(
      '',
      report.dryRun
        ?'以上为预览，去掉 --dry-run 执行正式操作。'
        :'操作完成，重新打开或重载对应 AI 客户端生效。'
    );
  }
  return lines;
}
