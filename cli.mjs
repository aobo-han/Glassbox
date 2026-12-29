#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {decide} from './studio/records.js';
import {show} from './studio/shared.js';
import {align} from './studio/alignment.js';
import {findSource} from './core/source-map.mjs';

const command=import.meta.url.includes('/node_modules/')?'glassbox':'node cli.mjs';
const usage=[
  '在工程目录打开终端，输入 '+command+' 即可连续阅读。输入编号看源码，直接输入问题，b 返回。',
  command+' explore [目录]                      进入连续探索，默认当前目录',
  command+' daemon [目录]                       启动本机 V2 画布服务，默认当前目录',
  command+' mcp [目录]                          启动 V2 MCP 标准输入输出服务',
  command+' features .                          查看当前工程的功能目录',
  command+' features [路径] [功能名或 ID]       指定功能看源码；省略路径则展示内置示例「拾页」',
  command+' explain [路径] [函数名、ID 或 文件:行号]  从 C/C++ 入口或指定位置开始讲解',
  command+' explain src/main.cpp:42             查看这一行所在的函数',
  command+' self                                列出可运行的 Glassbox 自查动作',
  command+' self <动作> [--try <条件> --predict same|change]',
  command+' self find <关键词>                  在 Glassbox 源码中查找',
  'same 表示预测不变，change 表示预测改变。非交互命令加 --json 可取得结构化结果。'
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
    json:{type:'boolean'},help:{type:'boolean',short:'h'},try:{type:'string'},predict:{type:'string'}
  }});
  json=!!values.json;
  const flags=tokens.filter(t=>t.kind==='option').map(t=>t.name);
  if(new Set(flags).size!==flags.length)throw Error('同一个参数只能指定一次。');
  const interactive=!args.length&&process.stdin.isTTY&&process.stdout.isTTY;
  if(values.help||(!args.length&&!interactive))return output({usage},[usage]);
  const [scope,action,query]=positionals;
  const optionId=values.try,expected=values.predict;
  const trial=optionId!==undefined||expected!==undefined;
  if(scope==='daemon'||scope==='mcp'){
    if(trial||json||positionals.length>2)throw Error(usage);
    const root=action??process.cwd();
    if(scope==='daemon')return (await import('./core/v2/daemon.mjs')).daemonCommand(root);
    return (await import('./core/v2/mcp-server.mjs')).mcpCommand(root);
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
