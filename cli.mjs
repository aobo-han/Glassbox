#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {decide} from './studio/records.js';
import {show} from './studio/shared.js';
import {align} from './studio/alignment.js';
import {findSource} from './core/source-map.mjs';

const command=import.meta.url.includes('/node_modules/')?'glassbox':'node cli.mjs';
const usage=[
  'Glassbox · 统一本机 Hub（VS Code / 无界画布 / Agent MCP / 终端共享同一工程状态）',
  '',
  '常用入口：',
  '  '+command+' setup [目录]    一键自动探测并接入 Codex / Claude Code / Cursor / VS Code（支持 --project / --dry-run / --uninstall / --restore）',
  '  '+command+' open [目录]     后台启动或复用本机 Hub，立即打开无界画布且不阻塞终端',
  '  '+command+' explore [目录]  终端连续探索（按 g 一键切到画布，按 c 跳到 VS Code）',
  '  '+command+' mcp [目录]      启动 MCP 服务接入 AI Agent（自动复用同一 Hub）',
  '  '+command+' status [目录]   查看本机 Hub 状态、当前焦点与 MCP 配置片段',
  '  '+command+' stop [目录]     优雅关闭当前工程的后台 Hub',
  '',
  '兼容子命令（保留向后兼容）：',
  '  '+command+' daemon [目录] [--no-open]            前台托管本机 Hub 服务',
  '  '+command+' features [路径] [功能名或 ID]        查看功能目录或单功能源码',
  '  '+command+' explain [路径] [函数名或 文件:行号]  C/C++ 静态讲解',
  '  '+command+' self [动作] [--try <条件> --predict same|change]',
  'setup / open / status / stop / features / explain / self 支持 --json 输出结构化结果。'
].join('\n');
const args=process.argv.slice(2);
let json=args.includes('--json');
function output(data,lines){
  console.log(json?JSON.stringify(data):lines.join('\n'));
}
const location=s=>s.file+':'+s.line;
const facts=s=>Object.entries(s.values).map(([k,v])=>k+'：'+show(v)).join('，');
function changes({baseline,steps}){
  const lines=[];
  for(const {tag,i,j} of align(baseline,steps)){
    if(tag==='相同')continue;
    const a=baseline[i],b=steps[j],step=a||b;
    if(!a||!b){
      lines.push((a?'仅原条件':'仅改动后')+' · '+step.title+'  '+location(step));
      const values=facts(step);
      if(values)lines.push('  '+values);
      continue;
    }
    const keys=new Set([...Object.keys(a.values),...Object.keys(b.values)]);
    const changed=[...keys].filter(k=>show(a.values[k])!==show(b.values[k]))
      .map(k=>k+'：'+show(a.values[k])+' → '+show(b.values[k]));
    lines.push(step.title+'  '+location(step),'  '+(changed.join('，')||a.detail+' → '+b.detail));
  }
  return lines.length?lines:['已采集的步骤和数值相同。'];
}

async function main(){
  const {values,positionals,tokens}=parseArgs({args,allowPositionals:true,tokens:true,options:{
    json:{type:'boolean'},help:{type:'boolean',short:'h'},try:{type:'string'},predict:{type:'string'},
    'no-open':{type:'boolean'},feature:{type:'string'},'dry-run':{type:'boolean'},
    'install-vscode':{type:'boolean'},project:{type:'boolean'},restore:{type:'boolean'},uninstall:{type:'boolean'}
  }});
  json=!!values.json;
  const flags=tokens.filter(t=>t.kind==='option').map(t=>t.name);
  if(new Set(flags).size!==flags.length)throw Error('同一个参数只能指定一次。');
  const interactive=!args.length&&process.stdin.isTTY&&process.stdout.isTTY;
  if(values.help||(!args.length&&!interactive))return output({usage},[usage]);
  const [scope,action,query]=positionals;
  const optionId=values.try,expected=values.predict;
  const trial=optionId!==undefined||expected!==undefined;
  if(scope==='setup'){
    if(trial||positionals.length>2||(values.restore&&values.uninstall))throw Error(usage);
    const root=action??process.cwd();
    const {runSetup,restoreSetup,uninstallSetup,formatSetupReport}=await import('./core/v2/setup.mjs');
    const report=values.restore
      ?restoreSetup(root,{dryRun:Boolean(values['dry-run']),includeProjectMcp:Boolean(values.project)})
      :values.uninstall
        ?uninstallSetup(root,{dryRun:Boolean(values['dry-run']),includeProjectMcp:Boolean(values.project)})
        :runSetup(root,{
          dryRun:Boolean(values['dry-run']),
          installVsCode:Boolean(values['install-vscode']),
          includeProjectMcp:Boolean(values.project)
        });
    return output(report,formatSetupReport(report));
  }
  if(scope==='open'||scope==='canvas'||scope==='stop'){
    if(trial||positionals.length>2)throw Error(usage);
    const root=action??process.cwd();
    if(scope==='stop')return (await import('./core/v2/daemon.mjs')).stopCommand(root,{json});
    return (await import('./core/v2/daemon.mjs')).openCommand(root,{
      open:!values['no-open'],
      featureId:values.feature||null,
      json
    });
  }
  if(scope==='daemon'||scope==='mcp'){
    if(trial||json||positionals.length>2)throw Error(usage);
    const root=action??process.cwd();
    if(scope==='mcp')return (await import('./core/v2/mcp-server.mjs')).mcpCommand(root);
    return (await import('./core/v2/daemon.mjs')).daemonCommand(root,{
      open:false,
      featureId:values.feature||null
    });
  }
  if(scope==='status'){
    if(trial||positionals.length>2)throw Error(usage);
    const root=action??process.cwd();
    const {canonicalRoot,discoverHub}=await import('./core/v2/hub.mjs');
    const base=canonicalRoot(root);
    const hub=await discoverHub(base);
    const mcpSnippet={mcpServers:{glassbox:{command:'node',args:[new URL('./cli.mjs',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'),'mcp',base]}}};
    const data={root:base,running:Boolean(hub),hub:hub||null,mcpConfig:mcpSnippet};
    const lines=hub
      ?[
        'Glassbox Hub · 运行中（PID '+hub.pid+'）',
        '画布地址：'+hub.origin+'/canvas',
        '已连接端：VS Code '+(hub.surfaces?.vscode||0)+' · 画布 '+(hub.surfaces?.canvas||0)+' · Agent '+(hub.surfaces?.mcp||0)+' · CLI '+(hub.surfaces?.cli||0),
        hub.focus?'当前焦点：'+(hub.focus.label||hub.focus.featureId||hub.focus.location?.file||'无')+'（来自 '+hub.focus.source+'）':'当前焦点：无',
        '',
        'Agent MCP 配置参考：',
        JSON.stringify(mcpSnippet,null,2)
      ]
      :[
        'Glassbox Hub · 当前工程未运行（'+base+'）',
        '运行 '+command+' open 启动共享画布，或在 VS Code 中打开此工程自动托管。',
        '',
        'Agent MCP 配置参考：',
        JSON.stringify(mcpSnippet,null,2)
      ];
    return output(data,lines);
  }
  if(scope==='explore'||interactive){
    if(trial||json||positionals.length>2)throw Error(usage);
    const {exploreCommand}=await import('./core/explore-cli.mjs');
    return exploreCommand(action);
  }
  if(scope==='explain'){
    if(trial||positionals.length>3)throw Error(usage);
    const {explainCommand}=await import('./core/explain-cli.mjs');
    const {data,lines}=explainCommand(action,query);
    return output(data,lines);
  }
  if(scope==='features'){
    if(trial||positionals.length>3)throw Error(usage);
    const {featureCommand}=await import('./core/feature-cli.mjs');
    const {data,lines}=featureCommand(action,query);
    if(action===undefined)lines.unshift('内置示例「拾页」。用 '+command+' features . 看当前工程，或用 '+command+' explore 连续阅读。','');
    return output(data,lines);
  }
  if(scope!=='self'||positionals.length>(action==='find'?3:2))throw Error(usage);
  if(trial&&(!action||action==='find'||!optionId||!['same','change'].includes(expected)))
    throw Error('对照需要同时指定动作、--try <条件> 和 --predict same|change。');

  const {selfProject,exploreSelf}=await import('./core/self.mjs');
  const {name,version,actions,sources}=selfProject();
  if(action===undefined){
    const coverage='只运行下列 Glassbox 自身的功能，记录选定的步骤；未记录不代表未发生。';
    return output({kind:'index',name,version,actions,coverage},[
      name+' · '+version,coverage,'',
      ...actions.flatMap(a=>[a.id+'  '+a.title,'  '+a.detail]),'',usage
    ]);
  }
  if(action==='find'){
    const matches=findSource(sources,query);
    return output({kind:'source',version,query,matches},[
      '源码检索 · '+version+' · 只表示源码中有这段文字，不能证明执行过。',
      ...matches.map(m=>m.file+':'+m.line+'  '+m.text),
      ...(!matches.length?['收录的源码中没有匹配项。']:[])
    ]);
  }
  const selected=actions.find(a=>a.id===action);
  if(!selected)throw Error('未知动作。运行 '+command+' self 查看可选动作。');
  if(action==='storage'&&!process.env.PLAYWRIGHT_MODULE){
    try{import.meta.resolve('playwright-core')}
    catch{
      throw Error('storage 需要 Playwright 和 Chromium。请在 Glassbox 源码仓库根目录依次运行 npm ci、npx playwright-core install chromium、node cli.mjs self storage。也可用 '+command+' self contrast 做无需浏览器的对照。');
    }
  }
  if(trial){
    const option=selected.options.find(o=>o.id===optionId);
    if(!option)throw Error('这个动作没有该条件。可用条件：'+selected.options.map(o=>o.id).join('、'));
    const result=await exploreSelf({action,version,optionId});
    const verdict=decide(option,expected,result);
    const judgment={'支持':'实测符合你的预测','冲突':'实测与你的预测相反','证据不足':'本次无法核对你的预测'};
    return output({...result,kind:'comparison',version,action,option,expected,verdict},[
      selected.title+' · '+version,option.label,
      '你的预测：「'+option.metric+'」'+(expected==='same'?'保持不变':'会改变'),
      '本次对照：'+judgment[verdict]+'（'+verdict+'）','',
      '两次运行的实测值（原条件 → 改动后）',
      ...result.rows.map(r=>'  '+r.name+'：'+show(r.before)+' → '+show(r.after)),
      '',result.detail.replace(' 改动后：','\n改动后：'),'','有差异的步骤',...changes(result)
    ]);
  }
  const run=await exploreSelf({action,version});
  const lines=[run.title+' · '+version,run.summary,''];
  for(const [i,step] of run.steps.entries()){
    lines.push((i+1)+'. '+step.title+'  '+location(step),'   '+step.detail);
    const values=facts(step);
    if(values)lines.push('   '+values);
  }
  if(run.options.length)lines.push('','试一次对照：预测不变用 same，预测改变请换成 change。');
  for(const o of run.options)lines.push(o.label+' · 观察「'+o.metric+'」',
    command+' self '+action+' --try '+o.id+' --predict same');
  output({kind:'trace',...run},lines);
}

try{await main()}
catch(error){
  console.error(json?JSON.stringify({error:error.message}):'Glassbox：'+error.message);
  process.exitCode=1;
}
