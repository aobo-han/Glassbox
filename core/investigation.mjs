import {category} from './evidence.mjs';
import {callers,compareCallers} from '../studio/sites.js';

const record=x=>x&&typeof x==='object'&&!Array.isArray(x);
const sensitive=/(?:password|passcode|cookie|token|secret|authorization|api.?key|口令|密码|密钥)/i;
export const text=(s,max=180)=>typeof s==='string'?s.trim().slice(0,max)
  .replace(/(?:sail2026|not-right|linxia|manyu_research=[^;\s]+|(?:sk-|github_pat_)[\w-]{12,})/gi,'[隐藏]')
  .replace(/((?:password|passcode|secret|token|api[_-]?key|口令|密码|密钥)["']?\s*[:=]\s*["'])[^"'\n]+/gi,'$1[隐藏]'):'';
function fields(values){
  if(!record(values))return {};
  if(sensitive.test(values.键名||values.key||''))return {'值':'[隐藏]'};
  return Object.fromEntries(Object.entries(values).filter(([k,v])=>
    !(typeof v==='string'&&(sensitive.test(k)||k==='account'))&&
    (v===null||['boolean','number','string'].includes(typeof v))
  ).slice(0,16).map(([k,v])=>[text(k,60),typeof v==='string'?text(v,96):v]));
}
const tools={steps:'调取实测步骤',search:'搜索项目源码',lines:'读取源码行',function:'展开函数',
  compare:'比较同版操作',result:'复核隔离实验',options:'查找可改条件',gap:'核对证据边界'};
export const toolNames=Object.keys(tools);
const brief=s=>({question:text(s.question,500),answer:text(s.answer,500)});
const safeLine=raw=>raw&&raw.length<=360&&text(raw,360)===raw&&
  !/^(?:\/\/|\/\*|\*|<!--)|^[{};\s]+$/.test(raw)&&
  (!(sensitive.test(raw)&&/\b(?:get|set)Item\s*\(/.test(raw))||
    /^(?:local|session)Storage\.setItem\(\s*['"](?:access_?token|token|jwt)['"]\s*,\s*[\w$]+(?:\.[\w$]+)*\s*\);?$/i.test(raw));
const unique=list=>[...new Set(list)];

// A lexical window, not a call-graph inference. Don't truncate a helper at
// the end of its first nested if, or run on into a neighbouring declaration.
function functionWindow(lines,line){
  const first=lines[line-1],indent=first.match(/^\s*/)[0].length;
  if(/}\s*;?\s*$/.test(first)||/=>\s*[^{].*;\s*$/.test(first))return line;
  let end=line;
  const python=/^(?:async\s+)?def\s+/.test(first.trim());
  for(let i=line;i<Math.min(lines.length,line+47);i++){
    const raw=lines[i],s=raw.trim();
    if(!s)continue;
    if(raw.match(/^\s*/)[0].length<=indent){
      if(python)break;
      if(/^}\s*;?\s*$/.test(s))return i+1;
      if(/^(?:export\s+)?(?:async\s+)?function\s+/.test(s))break;
    }
    end=i+1;
  }
  return end;
}

// No path resolution, network or execution. All source lookups are within the
// immutable set of strings supplied for this inquiry, never the host filesystem.
export function investigation(input,onProgress){
  const {project,run,focus,previous,result}=input;
  const question=text(input.question,500);
  if(!record(project?.sources)||!project.id||!project.version||!run?.id||
     !Array.isArray(run.steps)||run.steps.length>1000||!run.steps.length||
     !Number.isInteger(focus)||!run.steps[focus]||!question||input.question.trim().length>500)
    throw Error('请选择一条有效的记录和步骤，输入 1–500 字的问题。');
  const files=Object.entries(project.sources);
  if(files.length>128||files.some(([name,s])=>name.length>512||typeof s!=='string')||
     files.reduce((n,[,s])=>n+s.length,0)>1500000)
    throw Error('项目太大，请只选与记录相关的源文件。');
  const current=x=>record(x)&&(!x.runId||x.runId===run.id)&&
    (!x.version||x.version===project.version)&&(!x.projectId||x.projectId===project.id);
  if(!current(run))return null;
  const validStep=step=>record(step)&&!!text(step.title);
  if(!run.steps.every(validStep))throw Error('步骤缺失，请重新录制。');
  const prior=current(previous)?brief(previous):null;
  const history=Array.isArray(input.history)?input.history.filter(current).slice(-4).map(brief):[];
  const query=(question+' '+(prior?.question||'')).toLowerCase();
  const pairs=Array.from(query.matchAll(/(?=([\u4e00-\u9fff]{2}))/g),m=>m[1]);
  const terms=unique([...(query.match(/[a-z_$][\w$]{1,}/g)||[]),...pairs]).slice(0,80);
  const relevance=s=>terms.reduce((n,t)=>n+Number(s.includes(t)),0);
  const related=new Map();
  const known=new Set([run.id]);
  for(const r of Array.isArray(input.related)?input.related:[]){
    if(!r?.id||known.has(r.id)||r.projectId!==project.id||r.version!==project.version||
       !Array.isArray(r.steps)||!r.steps.length||r.steps.length>1000||!r.steps.every(validStep))continue;
    known.add(r.id);
    related.set('A'+(related.size+1),r);
    if(related.size===8)break;
  }
  const rows=new Map(),functions=[],sources=[];
  for(const [file,body] of files){
    if(!file||text(file,512)!==file)continue;
    const lines=body.split(/\r?\n/);
    rows.set(file,lines);
    const names=[];
    for(let i=0;i<lines.length&&names.length<48;i++){
      const m=lines[i].match(/^\s*(?:export\s+)?(?:default\s+)?(?:(?:async\s+)?(?:function|def)\s+([\w$]+)\s*\(|(?:const|let|var)\s+([\w$]+)(?:\s*:[^=]+)?\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>))/)||
        lines[i].match(/^\s*(?!if\b|for\b|while\b|switch\b|catch\b)(?:async\s+)?([\w$]+)\s*\([^()]*\)\s*\{\s*$/)||
        (file.endsWith('.java')&&lines[i].match(/^\s*(?:public|protected|private)\s+(?:(?:static|final|synchronized)\s+)*[\w.<>, ?\[\]]+\s+([\w$]+)\s*\(/));
      if(!m)continue;
      const name=m[1]||m[2];
      if(name.length>80||text(name)!==name)continue;
      functions.push({name,file,line:i+1});
      names.push(name+':'+(i+1));
    }
    sources.push({file,lines:lines.length,functions:names});
  }
  // Recheck the wire data, including related records. Keep only continuous
  // caller positions from the same source snapshot, never stack text or values.
  const paths=new Map();
  for(const r of [run,...related.values()]){
    if(r.action!=='gesture'||project.id!=='self')continue;
    paths.set(r,r.steps.map(step=>{
      if(step.kind!=='dom'||!rows.has(step.file))return [];
      const via=callers(project,r,step);
      const end=via.findIndex(site=>!rows.has(site.file));
      return end<0?via:via.slice(0,end);
    }));
  }
  const selectedRequest=run.steps[focus].values?.请求序号;
  const ordered=run.steps.map((step,i)=>{
    const label=text(step.title)+' '+text(step.detail)+' '+Object.keys(fields(step.values)).join(' ');
    const rank=i===focus?Infinity:relevance(label.toLowerCase())+
      (selectedRequest&&(step.values?.请求序号===selectedRequest||step.kind==='dom')?18:0)+
      (step.values?.目标服务||step.kind==='receive'?7:step.kind==='dom'||step.place==='数据库'?6:['state','handler','condition','request','response'].includes(step.kind)?2:0)+
      Number(i===0||i===run.steps.length-1)+1/(1+Math.abs(i-focus));
    return {step,i,rank};
  }).sort((a,b)=>b.rank-a.rank);
  const catalog=ordered.slice(0,64).sort((a,b)=>a.i-b.i).map(({step,i})=>({
    id:'E'+(i+1),title:text(step.title,80),file:text(step.file,512),request:step.values?.请求序号,place:step.place,
    line:Number.isInteger(step.line)?step.line:null
  }));
  const candidates=Array.isArray(run.options)?run.options.slice(0,256):[];
  const hiddenKeys=run.steps.map(s=>s.values?.键名||s.values?.key)
    .filter(key=>typeof key==='string'&&sensitive.test(key));
  const allowed=o=>typeof o?.id==='string'&&o.id&&text(o.label)&&text(o.metric)&&
    !hiddenKeys.some(k=>o.label.includes(k)||o.metric.includes(k));
  const selected=current(result)&&candidates.find(o=>allowed(o)&&o.label===result.label&&o.metric===result.metric);
  let measured=null;
  function outcomes(list){
    if(!Array.isArray(list))return [];
    return list.slice(-6).filter(s=>record(s)&&Number.isSafeInteger(s.index)&&s.index>=0&&rows.get(s.file)?.[s.line-1]?.trim())
      .map(s=>({step:s.index+1,title:text(s.title,90),values:fields(s.values)}));
  }
  if(selected&&result.faithful===true&&result.before!=null&&result.after!=null&&
      ['支持','冲突'].includes(result.verdict)&&
      (selected.before==null||String(selected.before)===String(result.before))){
    measured={id:'R',label:text(result.label),metric:text(result.metric),before:text(String(result.before)),
      after:text(String(result.after)),verdict:text(result.verdict),detail:text(result.detail,550),recorded:result.recorded===true,
      baseline:outcomes(result.baseline),variant:outcomes(result.variant),
      rows:(Array.isArray(result.rows)?result.rows:[]).slice(0,14).filter(r=>r?.name&&!sensitive.test(r.name)).map(r=>({
        name:text(r.name,80),before:text(String(r.before),140),after:text(String(r.after),140)
      }))};
  }
  const choices=candidates.flatMap((o,n)=>allowed(o)?
    [{n,label:text(o.label),metric:text(o.metric),before:o.before==null?null:text(String(o.before))}]:[])
    .filter(o=>!measured||o.label!==measured.label||o.metric!==measured.metric)
    .sort((a,b)=>relevance(b.label+' '+b.metric)-relevance(a.label+' '+a.metric)).slice(0,36);
  if(prior&&history.at(-1)?.question===prior.question&&history.at(-1)?.answer===prior.answer)history.pop();
  const common={question,project:text(project.name),framework:text(project.framework),version:text(project.version),action:text(run.title),
    focus:'E'+(focus+1),previous:prior,history};
  const directory={...common,events:catalog,totalSteps:run.steps.length,sources,
    related:[...related].map(([id,r])=>({id,title:text(r.title),steps:r.steps.length,
      routes:r.steps.filter(s=>s.place==='浏览器'&&['request','response'].includes(s.kind)).slice(0,8).map(s=>text(s.title,90)),
      sql:unique(r.steps.filter(s=>s.place==='数据库'&&s.kind!=='snapshot').map(s=>text(s.title+' '+(s.values?.表||''),75))).slice(0,6)})),
    hasResult:!!measured,optionsCount:choices.length};
  const refs=new Map(),sourceIds=new Map(),events=[],code=[],log=[];
  const packet={...common,events,code,options:[],result:null};
  if(paths.size)packet.viaMeaning='工作台写入的 file、line 是直接位置。via 从近到远列出观察到的同步调用位置，最多五层；缺少位置不代表没有调用。callerFor 是 observedSteps 中经过这行调用的步骤，调用行不一定是直接写入行。';
  const tag=(r=run)=>({runId:r.id,runTitle:text(r.title),version:project.version});
  function trace(index,r=run,prefix=''){
    const id=prefix+'E'+(index+1);
    if(refs.has(id))return id;
    if(!Number.isInteger(index)||!r.steps[index]||events.length>=38)return;
    const step=r.steps[index],data=fields(step.values);
    const summary=Object.entries(data).map(([k,v])=>k+'：'+String(v)).join('，');
    const event={id,operation:text(r.title),title:text(step.title,100),detail:text(step.detail,160),values:data};
    const ref={id,...tag(r),type:category.observed,index,text:[event.title,summary].filter(Boolean).join(' · ').slice(0,260)};
    const {file,line}=step;
    if(Number.isInteger(line)&&rows.get(file)?.[line-1]?.trim()){
      Object.assign(event,{file,line}); Object.assign(ref,{file,line});
      const via=paths.get(r)?.[index];
      if(via?.length){
        event.via=ref.via=via;
        ref.text+=' · 调用位置：'+via.map(v=>v.file+':'+v.line).join(' ← ');
      }
      if(step.place==='数据库'&&step.kind!=='snapshot'){
        // The SQL location and preceding handler are independent observations.
        // Don't attribute authentication queries to the final controller.
        const previous=r.steps.slice(0,index).findLast(s=>s.place==='服务器'&&s.values?.路由处理&&
          s.values?.请求序号===step.values?.请求序号&&s.values?.跨度===step.values?.跨度);
        if(previous)event.precedingHandler={name:text(previous.title),file:text(previous.file,512),line:previous.line};
        const stmt=rows.get(file)[line-1].trim();
        if(safeLine(stmt))event.sqlCallSite=stmt;
      }
    }
    events.push(event);refs.set(id,ref);
    return id;
  }
  function source(file,line){
    const raw=rows.get(file)?.[line-1]?.trim();
    if(!safeLine(raw))return;
    const key=file+':'+line;
    if(sourceIds.has(key))return sourceIds.get(key);
    if(code.length>=192)return;
    const direct=run.steps.findIndex(s=>s.file===file&&s.line===line);
    const index=direct>=0?direct:paths.get(run)?.findIndex(via=>via.some(v=>v.file===file&&v.line===line))??-1;
    const item={id:'S'+(code.length+1),file,line,text:raw};
    code.push(item);sourceIds.set(key,item.id);
    refs.set(item.id,{...item,...tag(),type:category.source,index:index<0?focus:index,observed:index>=0,
      ...(index>=0&&direct<0?{caller:true}:{})});
    return item.id;
  }
  const range=(file,line,end)=>Array.from({length:Math.min(48,end-line+1)},(_,j)=>source(file,line+j));
  const api={
    steps(arg){
      const limit=run.steps.some(s=>s.values?.服务)?26:16;
      const chosen=arg==='*'?ordered.slice(0,limit).map(o=>o.i):arg.split(/[,，、\s]+/).flatMap(v=>{
        const m=v.match(/^E?(\d+)(?:-E?(\d+))?$/i);
        return m?Array.from({length:Math.min(16,Number(m[2]||m[1])-Number(m[1])+1)},(_,i)=>Number(m[1])-1+i):[];
      });
      const ids=unique(chosen).slice(0,limit).sort((a,b)=>a-b).map(i=>trace(i));
      return {ids};
    },
    search(arg){
      if(!arg||arg.length>80)return null;
      const ids=[],needle=arg.toLowerCase();
      for(const [file,lines] of rows){
        for(let i=0;i<lines.length;i++){
          if(!lines[i].toLowerCase().includes(needle))continue;
          const id=source(file,i+1); if(id)ids.push(id);
          if(ids.length===10)return {ids};
        }
      }
      return {ids};
    },
    lines(arg){
      const m=arg.match(/^(.+?):L?(\d+)(?:-L?(\d+))?$/i);
      if(!m||!rows.has(m[1])||+m[2]<1)return null;
      const start=+m[2],end=Number(m[3]||m[2]);
      if(!Number.isSafeInteger(start)||start>rows.get(m[1]).length||end<start)return null;
      const ids=range(m[1],start,end);
      const stop=Math.min(rows.get(m[1]).length,start+47,end);
      return {ids,detail:'读取 '+m[1]+' 第 '+start+'–'+stop+' 行。'+(end>stop?'已截断，请按实际末行继续查询。':'')+
        (code.length>=192?'源码预算已用尽，部分行可能缺失。':'')};
    },
    function(arg){
      const name=arg.replace(/\(\)$/,'');
      const matches=functions.filter(f=>[f.name,f.file+':'+f.name,f.name+':'+f.line,f.file+':'+f.name+':'+f.line].includes(name));
      if(!matches.length)return null;
      if(matches.length>1)return {ids:matches.slice(0,8).map(f=>source(f.file,f.line)),
        detail:'同名定义，请用 文件:函数名:行号 再查询：'+matches.slice(0,8).map(f=>f.file+':'+f.name+':'+f.line).join('、')};
      const {file,line}=matches[0],lines=rows.get(file);
      const end=functionWindow(lines,line);
      return {ids:range(file,line,end),detail:file+' · '+name+'() 附近，第 '+line+'–'+end+' 行。'};
    },
    compare(arg){
      const r=related.get(arg);
      if(!r)return null;
      // A related request's controller often contains the other half of a
      // comparison. Keep these lines static; only this run gets observedSteps.
      const handler=r.steps.find(s=>s.values?.路由处理&&rows.has(s.file));
      if(handler?.line)range(handler.file,handler.line,handler.line+22);
      let diff=0;
      const identity=s=>s&&JSON.stringify([s.file,s.line,s.title,fields(s.values)]);
      const a=paths.get(run),b=paths.get(r);
      let reason='';
      while(diff<run.steps.length&&identity(run.steps[diff])===identity(r.steps[diff])){
        const left=a?.[diff]||[],right=b?.[diff]||[];
        const comparison=compareCallers(left,right);
        if(comparison==='different'){
          reason='写入位置和记录值相同，观察到的调用位置不同。';
          break;
        }
        if(comparison==='incomplete'){
          reason='调用位置的记录不齐，不能据此判断调用方式是否不同。';
          break;
        }
        diff++;
      }
      const equal=diff===run.steps.length&&diff===r.steps.length;
      const detail='对比「'+text(r.title)+'」：'+(equal?(a||b?'采集范围内未看到差异，不能推断完整调用路径相同。':'已采集的步骤和值相同。'):
        '第 '+(diff+1)+' 步首次出现差异。'+reason);
      const nearby=item=>{
        const find=f=>item.steps.flatMap((s,i)=>f(s)?[i]:[]);
        return unique([...find(s=>s.place==='浏览器'&&s.kind==='request').slice(0,2),
          ...find(s=>s.kind==='write'||s.kind==='snapshot'&&s.values?.之前!==s.values?.之后).slice(0,3),
          ...find(s=>s.place==='浏览器'&&s.kind==='response').slice(0,2),
          ...find(s=>s.values?.路由处理||s.kind==='query').slice(0,3),
          item.steps.length-1,diff,diff-1,focus,...item.steps.map((_,i)=>i)]).slice(0,11);
      };
      const left=nearby(run),right=nearby(r),ids=[];
      // Interleave sides so even a compact six-link preview shows both records.
      for(let i=0;i<Math.max(left.length,right.length);i++){
        ids.push(trace(left[i]),trace(right[i],r,arg));
      }
      return {ids,detail};
    },
    options(){
      packet.options=choices;
      return {ids:[],detail:choices.length?'找到 '+choices.length+' 个可选对照，尚未运行。':'没有可独立改变的条件。',empty:!choices.length};
    },
    result(){
      if(!measured)return {ids:[],empty:true,detail:'这次操作没有可复核的实验结果。'};
      packet.result=measured;
      refs.set('R',{id:'R',...tag(),index:focus,type:category.experiment,
        text:measured.label+' · '+measured.metric+'：'+measured.before+' → '+measured.after+'（'+measured.verdict+'）'});
      return {ids:['R'],detail:refs.get('R').text};
    },
    gap(arg){
      if(arg==='dbWrite'&&run.steps.some(s=>s.place==='数据库')){
        const ids=run.steps.flatMap((s,i)=>s.place==='数据库'?[trace(i)]:[]);
        return {ids,detail:'仅核对已采集的数据库记录。SQL 执行、事务提交和独立回读是不同证据。'};
      }
      const gaps={
        dbWrite:'没有数据库写入审计。不能从查询、响应或页面状态判定写入次数。',
        external:'未采集外部系统的实际行为。需要相应系统的记录核对。',
        motive:'源码和运行记录无法确认作者的意图，需要作者或设计文档佐证。'
      };
      if(Object.hasOwn(gaps,arg)){
        packet.missing=gaps[arg];
        return {ids:[],detail:packet.missing,empty:true};
      }
      const files=new Set(run.steps.map(s=>s.file));
      for(const via of paths.get(run)||[])for(const site of via)files.add(site.file);
      return {ids:[],empty:false,detail:'此操作仅采集 '+run.steps.length+' 个步骤、'+
        files.size+' 个文件；未记录不代表没有发生。'};
    }
  };
  function append(item){
    log.push(item);
    onProgress?.(structuredClone(item));
  }
  function execute(calls,limit){
    if(!Array.isArray(calls))return;
    for(const call of calls.slice(0,limit)){
      const tool=call?.tool,arg=text(call?.arg,550);
      const valid=typeof tool==='string'&&Object.hasOwn(api,tool);
      const out=valid?api[tool](arg):null;
      const ids=unique((out?.ids||[]).filter(Boolean));
      const status=!out?'rejected':(out.empty??!ids.length)?'empty':'ok';
      const detail=out?.detail||(status==='ok'?'取回 '+ids.length+' 条依据。':status==='empty'?'没有可用记录。':'未提供可用的工具或位置。');
      append({tool:valid?tool:'invalid',arg:valid?arg:'',title:valid?tools[tool]:'无法调用',detail,status,
        ids,refs:ids.slice(0,6).map(id=>refs.get(id))});
    }
    // A static statement is not an execution. Associate only values actually
    // retrieved for this operation, never an event from a comparison record.
    for(const row of code){
      const here=v=>v.file===row.file&&v.line===row.line;
      const hits=events.filter(e=>e.id.startsWith('E')&&(here(e)||e.via?.some(here)));
      row.observedSteps=hits.map(e=>e.id);
      const callersOf=hits.filter(e=>e.via?.some(here)).map(e=>e.id);
      if(callersOf.length)row.callerFor=callersOf;
    }
    packet.calls=log.map(({tool,arg,detail,status})=>({tool,arg,detail,status}));
  }
  return {directory,packet,refs,candidates,execute,log,append};
}
