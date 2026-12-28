#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {decide} from './studio/records.js';
import {show} from './studio/shared.js';
import {align} from './studio/alignment.js';
import {findSource} from './core/source-map.mjs';

const usage=[
  'node cli.mjs explain [路径] [函数名、ID 或 相对文件:行号] [--json]  从当前目录的 C/C++ 入口开始讲解',
  'node cli.mjs explain src/main.cpp:42               直接查看这一行所在的函数',
  'node cli.mjs features [路径] [功能名或ID] [--json]  查看功能目录或源码，默认项目为拾页',
  'node cli.mjs self                                  列出可运行的动作',
  'node cli.mjs self <动作>                           追踪一次运行',
  'node cli.mjs self <动作> --try <条件> --predict <预测>',
  'node cli.mjs self find <关键词>                    在源码中查找',
  'same 表示预测不变，change 表示预测改变。加 --json 可取得结构化结果。'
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
  if(values.help||!args.length)return output({usage},[usage]);
  const [scope,action,query]=positionals;
  const optionId=values.try,expected=values.predict;
  const trial=optionId!==undefined||expected!==undefined;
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
  if(!selected)throw Error('未知动作。运行 node cli.mjs self 查看可选动作。');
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
    'node cli.mjs self '+action+' --try '+o.id+' --predict same');
  output({kind:'trace',...run},lines);
}

try{await main()}
catch(error){
  console.error(json?JSON.stringify({error:error.message}):'Glassbox：'+error.message);
  process.exitCode=1;
}
