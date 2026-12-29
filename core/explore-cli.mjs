import {createInterface} from 'node:readline';
import {Writable} from 'node:stream';
import {resolve} from 'node:path';
import {stripVTControlCharacters} from 'node:util';
import {readWorkspace} from './workspace.mjs';
import {createExplorer} from './explorer.mjs';
import {verifyProject,verificationPlan,saveExploration,listExplorations,loadExploration,forgetExploration} from './explore-actions.mjs';
import {flowPlan,createFlow} from './observe-flow.mjs';
import {createHubClient,discoverHub,ensureDetachedHub,openFileInVSCode,openUrlInBrowser} from './v2/hub.mjs';

const pageSize=8;
const at=({file,line})=>file+':'+line;
const first=f=>f.groups[0].items[0];
const label=f=>first(f).kind==='function'?(f.name==='main'?'程序入口 main':'函数 '+f.name):f.name;
const position=({file,line,column})=>file?{file,line,column}:{};
const help=[
  '输入编号打开一项；b 返回上一步，m 回目录，n / p 翻页。',
  '输入 /关键词 搜索功能；直接问「保存在哪里」「谁调用它」「返回值是什么」。',
  '输入 文件:行号 定位，当前文件可用 :行号。用 [ 和 ] 向前、向后读源码。',
  's 查看当前位置的上下游，v 预览验证方式，确认后才运行项目。',
  '选中可观察的按钮后，输入 v 或「观察」自动点击并记录变化。可用 v 加空格写下预测。',
  'x 或「实验」列出当前功能的刷新对照或边界输入建议，x 1 选择第一项。写下预测，再决定是否运行。',
  '输入 f 或「流程」连续操作项目的页面，按编号填表、点击、刷新，输入「结束」查看完整记录。',
  'e 回看已有结果，不重新执行。o 查看其他用例，t 查看本次验证的线程。',
  'w 另存一条记录；l 查看历史，l 关键词 筛选，l @2 看与第 2 条相关的探索。',
  'r 继续最新一条，r 2 打开列表第 2 条。旧版记录不会自动执行，核对后按 v 复验。',
  'd 2 删除列表第 2 条，d 删除最新一条，d all 清空本工程记录；删除前需确认。',
  'g 在无界画布中打开当前焦点（自动复用 VS Code / Agent 共享 Hub）；c 在 VS Code 中打开当前代码行。',
  'u 重新读取改动后的源码，? 查看帮助，q 退出。也可输入对应的中文指令。'
];

// Keep the numbered destinations explicit: a call site and the definition
// it leads to are different locations, including when they share a file.
function destinations(feature){
  const links=[];
  const seen=new Set();
  for(const {name,items} of feature.groups){
    const [site,target]=items;
    if(site.kind==='call'&&target){
      links.push({label:name+' · '+site.file+':'+site.focus+' →',file:target.file,line:target.focus,column:target.column,definition:true});
      continue;
    }
    for(const item of items){
      const {file,focus:line}=item,key=file+':'+line+':'+item.column;
      if(item===first(feature)||seen.has(key))continue;
      seen.add(key);
      links.push({feature,file,line,column:item.column,label:name+' · '+item.label});
    }
  }
  return links;
}

function relations(links){
  const rows=[];
  for(const link of links){
    const {from,to,kind,target}=link;
    rows.push({...link,label:from+' → '+to+' · '+kind});
    if(target&&(target.file!==link.file||target.line!==link.line||target.column!==link.column)){
      rows.push({...target,label:'  ↳ '+to+' 的定义'});
    }
  }
  return rows;
}

async function verify(root,ex,id,position,read,print,signal,options){
  const {all,expected,choose}=options;
  const plan=verificationPlan(ex,id,all);
  let trial;
  if(choose){
    const items=plan.experiments||[];
    if(!items.length)return print('当前没有可用的对照实验。可另选页面按钮或 C/C++ 函数，按 v 查看常规验证方式。');
    if(!choose[1]){
      print('可选实验 · 输入编号查看运行范围');
      for(const [n,item] of items.entries())print('  '+(n+1)+'. '+item.label+' · '+at(item));
    }
    const n=choose[1]||(await read('实验编号（回车取消）：'))?.trim();
    if(!n)return;
    trial=/^\d+$/.test(n)&&items[Number(n)-1];
    if(!trial)return print('请选择当前列表中的实验编号。');
    print(trial.description);
  }
  const reload=trial?.kind==='reload';
  if(!reload)print(plan.description);
  if(!trial&&plan.files)print('若要检查全部 '+plan.total+' 个测试文件，可回车取消后输入 v all。');
  if(plan.kind==='none')return;
  const inputs=[];
  let prediction;
  if(reload){
    prediction=(await read('两组刷新后会有什么不同？（回车取消）：'))?.trim();
    if(!prediction)return;
  }else if(plan.kind==='browser'){
    prediction=expected||'';
  }else if(plan.kind==='native'){
    print(trial?'回车采用建议，或输入新值替换；/空 表示空输入。':'依次输入两组标准输入。直接回车表示空输入，换行可写成 \\n。');
    for(const side of ['A','B']){
      const suggestion=trial?.inputs[inputs.length];
      const text=await read('输入 '+side+(trial?'（建议 '+suggestion+'）':'')+'：');
      if(text==null)return;
      inputs.push(trial&&text==='/空'?'':(text||suggestion||'').replaceAll('\\n','\n'));
    }
    const choice=await read('预测输出和退出码：1 不变，2 改变（回车取消）：');
    if(['1','不变','same'].includes(choice))prediction='same';
    if(['2','改变','change'].includes(choice))prediction='change';
  }else{
    prediction=(await read('你预测会发生什么？（回车取消）：'))?.trim();
  }
  if(plan.kind!=='browser'&&!prediction)return;
  const confirm=await read('仅在信任此项目时输入「运行」或 run 确认，其他输入取消：');
  if(!['运行','run'].includes(confirm)||signal.aborted)return;
  print(reload?'正在对照两组刷新结果…（Ctrl+C 停止）':
    plan.kind==='browser'?'正在自动点击「'+plan.action+'」并观察运行过程…（Ctrl+C 停止）':'正在验证…');
  return verifyProject(root,ex,{id,position,prediction,inputs,signal,all,experiment:reload?trial.id:undefined});
}

async function followFlow(root,ex,plan,read,print,signal){
  if(!plan)return print('这个工程暂不支持连续观察。按 v 查看可用的验证方式。');
  print(plan.description);
  const confirm=await read('仅在信任此项目时输入「运行」或 run 确认，其他输入取消：');
  if(!['运行','run'].includes(confirm)||signal.aborted)return print('未运行项目。');
  const flow=createFlow(root,ex,print);
  let closing,result,action,search='';
  const close=()=>closing??=Promise.resolve(flow.close());
  signal.addEventListener('abort',close,{once:true});
  try{
    print('正在打开页面…（Ctrl+C 停止）');
    let state=await flow.step();
    while(!signal.aborted){
      const text=state.result?.text,previous=result?.text||'';
      if(text){
        const added=text.startsWith(previous)?text.slice(previous.length).trim():text;
        if(added)print(added);
        result=state.result;
      }
      print('','当前页面 · '+state.page);
      const options=state.actions.filter(a=>a.label.toLowerCase().includes(search));
      for(const {id,label,input} of options)print('  '+id+'. '+(input?'填写 · ':'')+label);
      if(!options.length)print(search?'没有匹配的操作，输入 / 查看全部。':'当前页面没有可用操作。');
      const hint=search?'，/ 显示全部':state.actions.length>8?'，/关键词 筛选':'';
      const choice=(await read('流程 › 输入操作编号'+hint+'，b 或「结束」查看记录：'))?.trim();
      if(choice==null||['b','返回','结束','停止','q','退出','exit'].includes(choice))break;
      if(choice.startsWith('/')){search=choice.slice(1).trim().toLowerCase();continue}
      action=options.find(a=>String(a.id)===choice);
      if(!action){print('请选择当前页面的操作编号。');continue}
      let value;
      if(action.input){
        value=await read(action.secret?'输入密码（不回显，回车取消）：':'输入内容（回车取消）：',action.secret);
        if(value==null)break;
        if(!value)continue;
      }
      print('正在观察…');
      state=await flow.step({id:action.id,value});
      search='';
    }
  }catch(e){
    if(!signal.aborted)print('连续观察中断：'+(action?.secret?'密码输入未完成。':e.message));
  }finally{
    signal.removeEventListener('abort',close);
    await close();
  }
  if(!result)print('没有采集到运行记录。');
  return result;
}

export async function exploreCommand(input='.'){
  if(!input.trim())throw Error('请指定工程目录。');
  const root=resolve(input);
  let ex=createExplorer(readWorkspace(root));
  const terminal=!!(process.stdin.isTTY&&process.stdout.isTTY);
  // Keep one reader for the entire session, including pasted/piped lines.
  // Suppress terminal redraws as well as history while reading a password.
  let hidden=false,plan;
  const output=new Writable({write(chunk,encoding,done){
    if(!hidden)process.stdout.write(chunk);
    done();
  }});
  Object.defineProperty(output,'columns',{get:()=>process.stdout.columns});
  const rl=createInterface({input:process.stdin,output,terminal,crlfDelay:Infinity});
  rl.on('history',history=>{if(hidden)history.shift()});
  const session=new AbortController();
  rl.on('SIGINT',()=>{session.abort();rl.close()});
  const stream=rl[Symbol.asyncIterator]();
  function print(...lines){
    const text=stripVTControlCharacters(lines.join('\n'));
    console.log(text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,''));
  }
  async function read(prompt,secret=false){
    if(secret&&process.stdin.isTTY&&!terminal)throw Error('需要交互式终端才能输入密码。');
    if(terminal){rl.setPrompt(prompt);rl.prompt()}
    else if(prompt!=='› ')print(prompt);
    hidden=secret&&terminal;
    try{return (await stream.next()).value}
    finally{if(hidden){hidden=false;print('')}}
  }

  let view,listed;
  const history=[];
  const summaries=new Map();
  function open(next){
    if(view)history.push(view);
    if(history.length>50)history.shift();
    view={page:0,rows:[],...next};
  }
  function menu(term=''){
    const matches=term?ex.search(term):ex.features;
    open({title:(term?'搜索「'+term+'」':'功能目录')+' · '+matches.length+' 项',
      text:matches.length?'':'没有匹配的功能。试试其他词，或直接提问。',
      rows:matches.map(f=>({feature:f,label:f.display||label(f),file:first(f).file,line:first(f).focus,column:first(f).column}))});
  }
  function records(term=''){
    const all=listExplorations(root,ex);
    const ref=term.match(/^@(\d+)$/);
    if(ref){
      const key=recordKey(ref[1]);
      const entry=all.find(r=>r.key===key);
      if(!entry)throw Error('这条记录已删除。请用 l 刷新列表。');
      listed=all.filter(r=>r===entry||entry.relatedKeys.includes(r.key));
      term='与「'+entry.title+'」关联 · 共用证据文件不代表行为相同';
    }else listed=all.filter(r=>[r.title,r.question,r.status].join(' ').toLowerCase().includes(term.toLowerCase()));
    open({title:'探索记录 · '+listed.length+' 条'+(term?' · '+term:''),records:true,
      text:listed.length?'输入编号继续查看，l @编号 看关联，d 编号 删除一条。打开不会重新运行项目。':
        term?'没有匹配的记录。输入 l 查看全部。':'此工程还没有保存的记录。',
      rows:listed.map(r=>({key:r.key,label:[r.title,r.question,r.status,r.relatedKeys.length?'关联 '+r.relatedKeys.length+' 条':'',
        r.savedAt&&new Date(r.savedAt).toLocaleString()].filter(Boolean).join(' · ')}))});
  }
  function recordKey(n){
    if(!n)return;
    const key=listed?.[Number(n)-1]?.key;
    if(!key)throw Error('请先用 l 查看记录，选择列表中的编号。');
    return key;
  }
  function focus(site,keep=true){
    const {file,line,column}=site;
    // A shared helper may be reachable from dozens of unrelated actions.
    // Only explicit destinations switch away from the chosen action.
    const prior=keep?view?.feature:undefined;
    const selected=site.featureId&&ex.features.find(f=>f.id===site.featureId);
    const feature=selected||site.feature||(!site.definition&&prior)||
      (!keep||!view?.result?ex.at(file,line,column):undefined);
    const inherited=keep&&(prior===feature||(!prior&&!view?.result))?context():{};
    const source=ex.source(file,line);
    if(feature&&!summaries.has(feature)){
      const {text,sites}=ex.answer('这个功能是怎么工作的？',feature.id);
      summaries.set(feature,{text,sites,rows:destinations(feature)});
    }
    const {text,sites,rows=[]}=summaries.get(feature)||{};
    const detail=feature&&first(feature).kind==='function'?
      sites.find(s=>s.file===file&&s.line===line&&s.label!==first(feature).label)?.label:'';
    const samePlace=s=>s.file===file&&s.line===line;
    const verification=inherited.result?.sites.find(s=>samePlace(s)&&s.label===site.label)||
      inherited.result?.sites.find(samePlace)||inherited.result?.others?.find(samePlace);
    const local=feature?.id.startsWith('js:')?relations(ex.structure(feature.id,position(site))):[];
    const heading=verification?'验证位置'+(feature?' · '+label(feature):''):(feature?label(feature):'源码');
    open({title:heading+' · '+at(site),...inherited,feature,file,line,column,
      text:[verification?.label||text,source,detail].filter(Boolean).join('\n'),rows:local.length?local:rows});
  }
  function context(){
    const {feature,question,questionPosition,result,review,recordKey,draft}=view;
    return {feature,...position(view),question,questionPosition,result,review,recordKey,draft};
  }
  function answer(question,questionPosition=position(view)){
    let response=ex.answer(question,view.feature?.id,questionPosition,
      view.draft||view.review||view.result?.historicalVersion?undefined:view.result);
    // A directory question can identify an action before any source line
    // has been opened. Do not choose the first of several possible actions.
    const selected=response.featureId&&ex.features.find(f=>f.id===response.featureId);
    const changed=selected&&selected!==view.feature;
    if(changed&&questionPosition.file){
      questionPosition={};
      response=ex.answer(question,selected.id,questionPosition);
    }
    open({title:(['flow','observation'].includes(response.kind)?'本次实测 · ':'本机源码 · ')+question,
      ...(changed?{feature:selected}:context()),question,questionPosition,draft:false,text:response.text,rows:response.sites});
  }
  function evidence(result){
    const title=result.kind==='flow'?'连续观察记录':result.experiment?.kind==='reload'?'刷新对照记录':
      result.kind==='browser'?'实际运行记录':'运行验证';
    open({title,...context(),result,review:result.historicalVersion?view.review:undefined,text:result.text,rows:result.sites,showingResult:true});
  }
  function resume(key){
    const saved=loadExploration(root,ex,key);
    if(!saved)return print(key?'这条记录已删除，请用 l 刷新列表。':'此工程还没有保存的记录。');
    if(saved.stale){
      const target=ex.features.find(f=>f.id===saved.candidateId);
      if(target)focus({feature:target,file:first(target).file,line:first(target).focus,column:first(target).column},false);
      else menu();
      view.recordKey=saved.key;
      view.question=saved.question;
      view.draft=!!saved.question;
      view.review=['源码版本已变化，不能沿用旧位置。'+saved.status+'。',
        saved.changedFiles.length?'涉及文件：'+saved.changedFiles.slice(0,6).join('、')+(saved.changedFiles.length>6?' 等':''):'',
        saved.previousText?'旧版报告（仅供对照）：\n'+saved.previousText:'',
        saved.kind==='flow'?'按 f 在当前版本重新观察，需确认。':target?'已按名称和文件找到当前候选入口，核对后按 v 复验。':
        '请按当前源码重新查找入口，再按 v 复验。'].filter(Boolean).join('\n');
      return render();
    }
    const target=ex.features.find(f=>f.id===saved.id);
    const review=saved.historical?'源码版本已变化 · 引用文件未变。历史证据仅供参考，可按 '+(saved.kind==='flow'?'f':'v')+' 复验。':undefined;
    if(saved.result?.kind==='flow'){
      menu();
      view.recordKey=saved.key;
      view.review=review;
      view.result=saved.result;
      if(saved.file)focus(position(saved));
    }else if(saved.file)focus({feature:target,...position(saved)},false);
    else if(target)focus({feature:target,file:first(target).file,line:first(target).focus,column:first(target).column},false);
    else menu();
    view.recordKey=saved.key;
    view.review=review;
    view.result=saved.result;
    if(saved.draft){view.question=saved.question;view.draft=true}
    else if(saved.question)answer(saved.question,saved.questionPosition);
    if(saved.result)evidence(saved.result);
    print('已恢复本机记录，未重新运行项目。');
    render();
  }
  function render(){
    const {title,text,rows,page}=view;
    const list=view.threads||rows;
    const start=page*pageSize,pages=Math.ceil(list.length/pageSize);
    print('',title+(pages>1?'  第 '+(page+1)+' / '+pages+' 页':''));
    if(view.review)print(view.review);
    if(view.question&&!/^本(?:机源码|次实测) · /.test(title))print((view.draft?'待查问题：':'问题：')+view.question);
    if(view.feature&&!view.file)print('当前功能：'+label(view.feature));
    if(view.file&&!title.endsWith(at(view)))print('位置：'+(view.feature?label(view.feature)+' · ':'')+at(view));
    if(text)print(text);
    for(const [i,row] of list.slice(start,start+pageSize).entries()){
      print(view.threads?'  '+row:'  '+(start+i+1)+'. '+row.label+(view.records?'':'  '+at(row)));
    }
    if(view.records)return print('编号查看  n/p 翻页  l 查看全部  b 返回  m 目录  ? 帮助  q 退出');
    const check=verificationPlan(ex,view.feature?.id);
    const browser=check.kind==='browser';
    const trial=check.experiments?.[0];
    if(view.showingResult&&view.result?.kind==='flow')print('输入「第 3 步」「前端请求」「后端处理」或「刷新后数据库怎么读写」筛选记录。');
    const keys=[rows.length?'编号查看':'',pages>1?'n/p 翻页':'',history.length?'b 返回':'',
      view.file?'[ ] 读源码':'/ 搜索','s 结构',plan&&!view.feature&&!view.file?'f 连续观察':'',
      view.result&&!view.showingResult?'e 结果':browser?'v 观察实际运行':'v 验证',
      trial?(trial.kind==='reload'?'x 刷新对照':'x 边界实验'):'',
      view.result?.others?.length?(['browser','flow'].includes(view.result.kind)?'o 其他执行位置':'o 其他用例'):'',view.result?.threads?.length?'t 线程':'',
      view.file||view.result||view.question?'w 保存':'r 继续','l 历史','g 画布',view.file?'c VS Code':'','? 帮助','q 退出'];
    print(keys.filter(Boolean).join('  '));
  }
  function start(){
    history.length=0;
    listed=undefined;
    summaries.clear();
    view=undefined;
    plan=flowPlan(root,ex);
    print('Glassbox · '+ex.project.name+'   本机源码快照，修改后按 u 刷新。',
      '可以直接描述现象，例如「为什么重开后进度变了？」。按 g 推到无界画布，按 c 跳到 VS Code。');
    if(ex.features.some(f=>f.action&&verificationPlan(ex,f.id).kind==='browser'))print('用 /按钮文字 搜索，输入编号选中，再按 v 预览自动点击和观察。');
    menu();
    render();
  }

  async function step(line){
    const {feature,question,result,rows,page}=view;
    const id=feature?.id;
    const observe=feature?.action&&verificationPlan(ex,id).kind==='browser'&&line.match(/^(?:v|观察)\s+(.+)$/);
    const choose=line.match(/^(?:x|实验)(?:\s+(\d+))?$/);
    if(!line||['?','h','help','帮助'].includes(line))return print(...help);
    if(['b','返回'].includes(line)){
      if(!history.length)return print('已在目录。');
      const from=view;
      view=history.pop();
      // Keep observations reachable when backing out of a structure or a
      // question. Never attach them to a different action or older result.
      if(result&&!result.historicalVersion&&from.recordKey===view.recordKey&&feature&&view.feature===feature&&
        !view.result&&!view.review)view.result=result;
      if(view.records)listed=view.rows;
    }else if(['m','目录'].includes(line)){
      menu();
    }else if(['n','下一页','p','上一页'].includes(line)){
      const next=page+(['n','下一页'].includes(line)?1:-1);
      if(next<0||next*pageSize>=(view.threads||rows).length)return print('没有更多页了。');
      view.page=next;
    }else if(/^\d+$/.test(line)){
      const site=rows[Number(line)-1];
      if(!site)return print('请选择列表中的编号。');
      if(view.records)return resume(site.key);
      focus(site);
    }else if(line[0]==='/'||line.startsWith('搜索 ')){
      const term=line.replace(/^(?:\/|搜索 )/,'').trim();
      if(!term)return print('在 / 后输入要找的词，例如 /保存。');
      menu(term);
    }else if(/[:：]\d+$/.test(line)){
      const [,path,n]=line.match(/^(.*)[:：](\d+)$/);
      const file=path.replaceAll('\\','/')||view.file;
      if(!file)return print('请指定文件，例如 main.cpp:5。');
      const related=feature?.groups.some(g=>g.items.some(i=>i.file===file&&i.start<=n&&i.end>=n));
      focus({file,line:Number(n)},!path||file===view.file||related);
    }else if(['[',']'].includes(line)){
      if(!view.file)return print('先输入编号打开源码。');
      const count=ex.project.sources[view.file].split('\n').length;
      const target=Math.max(1,Math.min(count,view.line+(line===']'?9:-9)));
      if(target===view.line)return print('已到文件边界。');
      focus({file:view.file,line:target});
    }else if(['s','结构','架构'].includes(line)){
      const links=ex.structure(id,position(view));
      open({title:'源码结构 · '+(feature?label(feature):'整个项目'),...context(),
        text:links.length?'从源码推断的关联，输入编号看依据。':'未找到可定位的关联。',
        rows:relations(links)});
    }else if(['f','流程','连续观察'].includes(line)){
      const observed=await followFlow(root,ex,plan,read,print,session.signal);
      if(!observed)return;
      // A sequence can span unrelated actions. Keep it at project scope.
      if(feature||view.file||view.question||view.result)menu();
      view.result=observed;
      evidence(observed);
    }else if(choose||['v','观察','验证','v all','全部验证'].includes(line)||observe){
      const observed=await verify(root,ex,id,position(view),read,print,session.signal,
        {all:line==='v all'||line==='全部验证',expected:observe?.[1],choose});
      if(!observed)return print('未运行项目。');
      if(!view.review&&!view.showingResult&&!view.threads&&!view.showingOthers)view.result=observed;
      evidence(observed);
    }else if(['e','结果'].includes(line)){
      if(!result)return print('当前没有验证结果。按 v 预览验证。');
      evidence(result);
    }else if(['o','其他用例'].includes(line)){
      if(!result?.others?.length)return print('当前没有其他用例。');
      open({title:['browser','flow'].includes(result.kind)?'其他执行位置':'其他用例 · 不代表当前功能被执行',...context(),rows:result.others,showingOthers:true});
    }else if(['t','线程','threads'].includes(line)){
      if(!result?.threads?.length)return print('当前没有线程记录。按 v 查看可用的验证方式。');
      open({title:'运行线程 · '+result.threads.length+' 条',...context(),threads:result.threads});
    }else if(['w','保存'].includes(line)){
      if(!view.file&&!feature&&!question&&!result)return print('先选一个功能、提问或完成验证。');
      const historical=view.review||result?.historicalVersion;
      if(historical&&!question&&!feature&&!view.file)return print('请先选一个当前功能或提出问题。');
      saveExploration(root,ex,{id,...position(view),question,draft:view.draft,questionPosition:view.questionPosition,result:historical?undefined:result});
      if(historical)return print('已另存当前问题与位置，未复制旧版结果。');
      return print('已保存到本机，新增一条记录。按 r 继续，l 查看历史。');
    }else if(/^(l|历史|记录)(\s|$)/.test(line)){
      records(line.replace(/^\S+\s*/,''));
    }else if(/^(r|继续|恢复)(\s+\d+)?$/.test(line)){
      return resume(recordKey(line.split(/\s+/)[1]));
    }else if(/^(d|删除)(\s+(\d+|all|全部))?$/.test(line)){
      const n=line.split(/\s+/)[1];
      const all=n==='all'||n==='全部';
      const key=all?undefined:recordKey(n);
      const latest=listExplorations(root,ex);
      const selected=key?latest.find(r=>r.key===key):latest[0];
      if(!selected)return print('没有可删除的记录，请用 l 刷新列表。');
      const scope=all?'全部 '+latest.length+' 条':selected.title+' · '+(selected.question||selected.savedAt||'');
      const confirm=await read('输入「删除」或 delete 确认删除「'+scope+'」，其他输入取消：');
      if(!['删除','delete'].includes(confirm))return print('已取消。');
      forgetExploration(root,all?latest.map(r=>r.key):selected.key);
      print(all?'已删除此工程的全部本机记录。':'已删除所选记录。');
      history.length=0;
      view=undefined;
      records();
    }else if(['g','画布','canvas'].includes(line)){
      const site=view.file?{file:view.file,line:view.line||1,column:view.column||0}:
        feature?{file:first(feature).file,line:first(feature).focus||1,column:first(feature).column||0}:null;
      const hubInfo=await ensureDetachedHub(root);
      const client=createHubClient(hubInfo.origin,{clientKind:'cli'});
      let match=null;
      if(site){
        match=(await client.locate(site.file,site.line).catch(()=>({match:null}))).match;
      }
      const focusPayload={
        featureId:match?.featureId||undefined,
        nodeId:match?.nodeId||undefined,
        location:site||undefined,
        label:match?.featureName||(feature?label(feature):site?.file),
        source:'cli'
      };
      const health=await client.health().catch(()=>({surfaces:{}}));
      await client.setFocus(focusPayload).catch(()=>{});
      const url=new URL('/canvas',hubInfo.origin);
      if(match?.featureId)url.searchParams.set('feature',match.featureId);
      if((health.surfaces?.vscode||0)>0){
        return print('已同步焦点到运行中的 VS Code 无界画布 · '+(focusPayload.label||'当前工程'),'独立画布地址：'+url.href);
      }
      const opened=openUrlInBrowser(url.href);
      return print((opened?'已在浏览器打开无界画布':'请打开无界画布')+' · '+url.href);
    }else if(['c','code','vscode'].includes(line)){
      const site=view.file?{file:view.file,line:view.line||1,column:view.column||0}:
        feature?{file:first(feature).file,line:first(feature).focus||1,column:first(feature).column||0}:null;
      if(!site)return print('先输入编号打开一个功能或源码位置，再按 c 跳到 VS Code。');
      const existing=await discoverHub(root);
      if(existing){
        const client=createHubClient(existing.origin,{clientKind:'cli'});
        const res=await client.openEditor(site).catch(()=>null);
        if(res?.handled)return print('已在连接的 VS Code 中打开 '+at(site));
      }
      const res=await openFileInVSCode(root,site.file,site.line,site.column);
      if(res.ok)return print('已在 VS Code 中打开 '+at(site));
      return print('未检测到 code 命令，可在浏览器或终端打开链接：'+(res.uri||at(site)));
    }else if(['u','刷新'].includes(line)){
      ex=createExplorer(readWorkspace(root));
      return start();
    }else{
      answer(line.replace(/^(?:问\s+|\?\s*)/,''));
    }
    render();
  }
  try{
    start();
    for(;;){
      const line=(await read('› '))?.trim();
      if(line==null||['q','退出','exit'].includes(line))return;
      try{await step(line)}
      catch(error){print('Glassbox：'+error.message)}
    }
  }finally{rl.close()}
}
