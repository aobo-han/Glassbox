import {indexFeatures} from '../studio/features/indexer.js';
import {moduleGraph} from '../studio/features/module-graph.js';
import {isNative} from '../studio/features/source-files.js';
import {lesson} from '../studio/features/lesson.js';
import {bodyInfo} from '../studio/features/indexer-native.js';
import {codeLinks} from './explore-links.mjs';
import {affirmedQuestion,branchAnswer,intentFinder,namedFeatures,reopen,requesting,storing} from './explore-intent.mjs';
import {jsxActions} from '../integrations/jsx-actions.mjs';

const first=f=>f.groups[0].items[0];
const entries=f=>f.groups.flatMap(g=>g.items);
const key=i=>i.file+':'+i.focus+':'+i.label;
const location=(item,label=item.label)=>({file:item.file,line:item.focus,label,column:item.column});
const includes=(value,q)=>value.toLowerCase().includes(q);
const range=(i,file,line)=>i.file===file&&i.start<=line&&line<=i.end;
const brief=(text,n=130)=>text.length>n?text.slice(0,n-1)+'…':text;

// A flow can cross several unrelated features. Consult this run before trying
// to resolve a control name that may occur on several different pages.
function flowAnswer(q,result){
  const kinds=[];
  if(/前端|页面.*发|发.*请求|fetch|xhr/i.test(q))kinds.push('frontend');
  if(/后端|服务端|接口|路由|处理|响应/.test(q))kinds.push('route','backend');
  if(/数据库|哪张表|读写|存储|保存|写入|读取|读回|持久|SQL/i.test(q))kinds.push('sql','readback');
  if(!kinds.length&&/请求/.test(q))kinds.push('frontend','route');
  const refresh=/刷新|重载|还在|仍在|重新打开/.test(q);
  const number=q.match(/第\s*(\d+)\s*步/);
  if(!number&&!refresh&&!kinds.length&&!/这次|实测|实际|运行|执行|经过|步骤|轨迹|流程|变化|触发/.test(q))return;
  const answer=(text,sites=[])=>({kind:'flow',text,sites});
  const matches=s=>!kinds.length||kinds.includes(s.kind);
  const all=[...result.sites,...(result.others||[])];
  const steps=result.text.split(/\n(?=\d+\. )/);
  if(number){
    const step=Number(number[1]),text=steps.find(line=>line.startsWith(step+'. '));
    return text?answer(text,all.filter(s=>s.step===step&&matches(s))):answer('本次观察没有第 '+step+' 步。');
  }
  if(refresh){
    const block=steps.findLast(line=>/^\d+\. 刷新页面 · /.test(line));
    if(!block)return answer('本次还没有刷新页面，不能从已有记录判断刷新后的状态。');
    const step=parseInt(block,10),current=all.filter(s=>s.step===step&&s.reload);
    const reads=current.filter(s=>s.op==='SELECT'&&s.table);
    const changes=all.filter(s=>s.step<step&&s.kind==='readback'&&s.table&&
      (s.added||s.removed||s.updated||s.before!==s.after)&&reads.some(r=>r.table===s.table));
    // A PATCH of an item may be followed by a GET of its collection.
    // Prefer a confirmed resource match to a shared URL or table alone.
    const same=(r,w)=>r.resource&&r.resource===w.resource;
    const items=changes.filter(w=>reads.some(r=>r.table===w.table&&same(r,w)));
    const exact=changes.filter(w=>reads.some(r=>r.table===w.table&&r.path===w.path));
    const writes=(items.length?items:exact.length?exact:changes).sort((a,b)=>b.step-a.step);
    const related=reads.filter(r=>writes.some(w=>r.table===w.table&&
      (items.length?same(r,w):!exact.length||r.path===w.path)));
    const earlier=all.filter(s=>writes.some(w=>s.step===w.step&&s.path===w.path&&s.table===w.table));
    const sites=[...new Set([...related,...writes,...earlier,...current])].filter(matches);
    const text=[block];
    if(!kinds.length||kinds.includes('sql')){
      if(writes.length)text.push('此前同表的独立回读：',...writes.slice(0,4).map(w=>w.label));
      else text.push('没有同时记录到同一张表的写入变化和刷新读取。');
    }
    return answer(text.join('\n'),sites);
  }
  const sites=all.filter(matches);
  if(!kinds.length)return answer(result.text,sites);
  if(!sites.length)return answer('本次未记录到相应的源码位置，不能据此断定没有执行。');
  const requests=new Set(sites.map(s=>'第 '+s.step+' 步 · '+s.method+' '+s.path));
  const rows=[...requests].slice(0,6);
  if(requests.size>rows.length)rows.push('其余 '+(requests.size-rows.length)+' 组请求见下方执行位置。');
  return answer(rows.join('\n'),sites);
}

// A report belongs to this selection and snapshot. In particular an old
// comparison cannot establish anything about a newly selected control.
const asksRun=q=>/实测|实际|通过几|失败几|跳过几|哪.*失败|预测.*(?:对|支持|冲突)|实验结果|运行结果|执行结果|(?:这次|刚才|本次|上次).{0,6}(?:运行|测试|观察|验证|实验|执行|结果|记录到|点击|输出|请求|经过|对照)/.test(q);
function observedAnswer(q,result){
  if(result.historicalVersion)return;
  const {kind,sites,others=[]}=result;
  if(kind==='browser'){
    if(result.experiment?.kind==='reload'&&(reopen.test(q)||/对照|实验|保留|移除|清除|预测|两组/.test(q))){
      return {text:result.text,sites};
    }
    if(!asksRun(q)&&!/状态|变化|变了|改变|经过|执行|触发|判断|出现|显示|为什么|请求|调用|走了/.test(q))return;
    if(reopen.test(q)&&!result.experiment){
      return {text:'这次只观察了点击，没有实测刷新后的状态。可选择刷新对照实验再核对。',sites:[]};
    }
    if(requesting(q)||/预测|实验结果/.test(q))return {text:result.text,sites};
    const changes=[...sites,...others].filter(e=>['state','hook','visible'].includes(e.kind));
    if(/状态|判断|为什么|显示|出现/.test(q)&&changes.length){
      return {text:'这次点击记录到：'+changes.slice(0,4).map(e=>e.label).join('；')+'。',sites:changes};
    }
    if(/调用|经过|执行|触发|走了/.test(q)&&sites.length){
      return {text:'这次点击后实际记录的位置，按首次出现排列：',sites};
    }
    return {text:result.text,sites};
  }
  if(kind==='node'||kind==='native'||!kind){
    if(!asksRun(q)&&!/输出|退出码|对比|对照|两组|两次|预测|测试|用例|通过|失败|跳过|分支计数|走了|执行了/.test(q))return;
    const failed=/失败/.test(q)?sites.filter(s=>s.label?.startsWith('失败 · ')):[];
    return {text:result.text,sites:failed.length?failed:sites};
  }
}

// Only associate literal text with a recognized console output expression.
// Comments, dead #if 0 blocks and strings elsewhere in the body don't count.
function visibleText(f,rows){
  const def=first(f),marks=bodyInfo(def)?.marks;
  if(!marks)return [];
  const labels=[];
  for(const site of marks){
    if(site.kind!=='output')continue;
    const source=rows(def.file)[site.focus-1].slice(site.column);
    const text=source.match(/^(?:cout\s*<<|(?:printf|puts)\s*\()\s*(?:u8)?"((?:\\.|[^"\\]){1,180})"/u)?.[1];
    if(!text)continue;
    const title=text.replace(/\\[nrt]|%[-+ #0.\d]*[hlLz]*[a-zA-Z%]/g,' ').trim();
    if(/[\p{Letter}]/u.test(title))labels.push({...site,file:def.file,title:brief(title,72)});
    if(labels.length===12)break;
  }
  return labels;
}

// Index controls without loading any code from the chosen project. Keep the
// nearest HTML entry, so a monorepo can contain multiple independent sites.
export function localFeatures(project,calls){
  const {sources}=project;
  const entries=Object.keys(sources).filter(file=>/(^|\/)index\.html$/i.test(file)).sort((a,b)=>b.length-a.length);
  const list=[...jsxActions(sources),...indexFeatures(project,[],calls)];
  for(const f of list){
    const start=first(f);
    if(!f.action&&!(f.id.startsWith('js:')&&f.category==='action'&&f.entry.endsWith(' · click')))continue;
    const entry=entries.find(file=>start.file.startsWith(file.slice(0,-10)));
    if(!entry){delete f.action;continue}
    f.action={file:start.file,line:start.focus,label:f.name,...f.action,entry};
  }
  return list;
}

// One immutable snapshot per open project. A relationship is always backed by
// a source position, never inferred from the order of two groups in the UI.
export function createExplorer(project){
  const {sources}=project;
  const calls=[];
  const features=localFeatures(project,calls);
  const js=codeLinks(calls);
  const byId=new Map(features.map(f=>[f.id,f]));
  const lines=new Map(),references=new Map();
  const rows=file=>{
    if(!Object.hasOwn(sources,file))throw Error('该文件不在当前工程。');
    if(!lines.has(file))lines.set(file,sources[file].split('\n'));
    return lines.get(file);
  };
  for(const f of features){
    const output=visibleText(f,rows);
    if(output.length){
      f.outputs=output;
      f.display='「'+brief(output[0].title,32)+'」 · '+f.name;
    }
    for(const group of f.groups.slice(1)){
      for(const item of group.items){
        if(['branch','input','output','call'].includes(item.kind))continue;
        const k=key(item);
        if(!references.has(k))references.set(k,[]);
        references.get(k).push({f,site:group.items[0].kind==='call'?group.items[0]:first(f)});
      }
    }
  }

  function at(file,line,column){
    if(Number.isInteger(column)){
      const item=features.find(f=>{
        const def=first(f),span=bodyInfo(def);
        return span&&range(def,file,line)&&(line!==def.start||column>=span.from)&&(line!==def.end||column<span.to);
      });
      if(item)return item;
    }
    return features.find(f=>range(first(f),file,line))||
      features.find(f=>entries(f).some(i=>range(i,file,line)));
  }
  function search(value){
    const q=value.trim().toLowerCase();
    if(!q)return features;
    const exact=[],named=[],related=[];
    for(const f of features){
      if(f.name.toLowerCase()===q||f.id===q)exact.push(f);
      else if(includes(f.name+' '+f.entry,q)||f.outputs?.some(o=>includes(o.title,q)))named.push(f);
      else if(f.groups.some(g=>includes(g.name,q)||g.items.some(i=>includes(i.label+' '+i.file,q))))related.push(f);
    }
    return [...exact,...named,...related];
  }
  function source(file,line,radius=4){
    const code=rows(file);
    if(!Number.isInteger(line)||line<1||line>code.length)throw Error('行号超出源码范围。');
    const start=Math.max(0,line-radius-1);
    return code.slice(start,line+radius).map((s,i)=>{
      const n=start+i+1;
      return (n===line?'› ':'  ')+String(n).padStart(4)+' │ '+brief(s,220);
    }).join('\n');
  }
  function shared(f){
    const origin=first(f);
    const other=new Map();
    const candidates=isNative(origin.file)?[origin]:entries(f).slice(1).sort((a,b)=>
      Number(b.kind==='storage')-Number(a.kind==='storage')||
      (references.get(key(a))?.length||0)-(references.get(key(b))?.length||0));
    for(const i of candidates){
      for(const {f:owner,site} of references.get(key(i))||[]){
        if(owner!==f&&!other.has(owner.id))other.set(owner.id,{owner,site,via:i});
      }
    }
    return [...other.values()];
  }

  let graph;
  function structure(id,loc){
    const f=byId.get(id),edges=[];
    if(f&&!isNative(first(f).file)){
      const links=js.relations(f,loc);
      if(links.length)return links;
    }
    const add=(from,to,item,kind)=>edges.push({from,to,file:item.file,line:item.focus,column:item.column,kind});
    if(!f){
      graph??=moduleGraph(sources);
      for(const node of graph.nodes){
        for(const [to,links] of node.outgoing){
          const site=links[0];
          add(node.name,to,{file:site.from,focus:site.line},'模块引用 · '+links.length+' 处');
        }
        if(!node.outgoing.size&&!node.incoming.size){
          for(const site of node.inside)add(site.from,site.to,{file:site.from,focus:site.line},site.kind);
        }
      }
    }
    for(const entry of f?[f]:features){
      const cpp=isNative(first(entry).file);
      for(const g of entry.groups.slice(1)){
        if(g.items[0].kind==='call'){
          add(entry.name,g.items[1].label,g.items[0],'候选调用');
        }else if(f&&!cpp){
          for(const i of g.items)add(f.name,i.label,i,g.name);
        }
      }
    }
    if(f)for(const {owner,site,via} of shared(f)){
      add(owner.name,via.label,site,isNative(via.file)?'候选调用':'也关联此处');
    }
    return edges;
  }

  let intents;
  const intent=()=>intents??=intentFinder(features,calls,rows,js);
  function answer(question,id,loc,result){
    const q=affirmedQuestion(question.trim().slice(0,600));
    if(result?.kind==='flow'&&!result.historicalVersion){
      const observed=flowAnswer(q,result);
      if(observed)return observed;
    }
    const feature=byId.get(id);
    const term=q.replace(/^(?:请问|帮我|查找|搜索|看看|请|我想知道|能否|想问|找一下|关于|\s)+/,'')
      .replace(/(?:这个功能|这段代码|功能)?(?:在(?:哪[里儿]?|什么地方)|怎么(?:工作|实现|运行)的?|是怎么实现的|的实现|有什么用|是什么|为什么|的代码|在哪个文件中)[呢吗啊？?。!！]*$/,'')
      .replace(/[「」“”"'`？?。！!]/g,'').trim();
    const reopening=reopen.test(q);
    const named=namedFeatures(features,q,term);
    if(named.length>1)return {text:named.every(f=>f.name===named[0].name)?
      '有多个同名入口，请选择具体位置。':'问题涉及多个入口，请选择具体位置。',
      sites:named.slice(0,10).map(f=>({...location(first(f),f.name),featureId:f.id}))};
    let explicit=named[0];
    const candidates=!explicit&&!feature&&term.length>=2?search(term):[];
    // Keep the selected feature for a follow-up, but allow a clear new topic
    // to start a fresh search without carrying over the old evidence.
    if(!explicit&&!candidates.length&&!/架构|结构图|模块关系/.test(q)){
      const suggested=intent().suggest(q,feature);
      if(suggested?.featureId&&asksRun(q))explicit=byId.get(suggested.featureId);
      else if(suggested&&(!feature||suggested.featureId!==feature.id||
        (!loc?.file&&!result&&reopening)))return suggested;
    }
    const selected=explicit||feature||(candidates.length===1?candidates[0]:undefined);
    if(selected!==feature)loc=undefined;
    const res=(text,sites=[])=>({text,featureId:selected?.id,sites:sites.slice(0,10).map(s=>selected?{...s,featureId:selected.id}:s)});
    if(result&&selected===feature){
      const observed=observedAnswer(q,result);
      if(observed)return {...res(observed.text,observed.sites),kind:'observation'};
    }
    if(asksRun(q)&&(!result||result.historicalVersion||selected!==feature)){
      return res('没有这个入口的同版实测记录，不能确认实际结果。可先查看验证计划。',
        selected?[location(first(selected),'源码入口 · '+selected.name)]:[]);
    }
    if(/架构|结构图|模块关系/.test(q)){
      const edges=structure(selected?.id,loc);
      return res(edges.length?'源码中的关系（不代表运行顺序）：':'未识别到可定位的模块引用或直接调用。',
        edges.map(({file,line,from,to,kind})=>({file,line,label:from+' → '+to+' · '+kind})));
    }
    if(!selected){
      if(candidates.length)return res('找到 '+candidates.length+' 个相关入口，先核对这些位置：',
        candidates.slice(0,10).map(f=>({...location(first(f),f.name),featureId:f.id})));
      // A help message or test fixture may contain the question verbatim.
      // Prefer evidence from indexed entry points over a plain text hit.
      const sites=[];
      if(term.length>=2){
        for(const [file,text] of Object.entries(sources)){
          if(!includes(text,term.toLowerCase()))continue;
          const line=rows(file).findIndex(s=>includes(s,term.toLowerCase()))+1;
          if(line)sites.push({file,line,label:brief(rows(file)[line-1].trim(),96)});
          if(sites.length>=8)break;
        }
      }
      if(sites.length)return res('这些源码中出现了关键词，尚不能确定它们都参与了同一个功能。',sites);
      return res('还没有定位到具体位置。请补充操作前后看见的文字，或描述重新打开时发生了什么。');
    }
    const f=selected,root=first(f),items=entries(f);
    const output=term&&f.outputs?.find(o=>includes(o.title,term.toLowerCase()));
    if(output)return res('这段文字出现在 '+f.name+' 的输出语句中。核对输出值的来源及相关调用：',
      [location(output,output.title),...f.groups.filter(g=>g.items[0].kind==='call').map(g=>location(g.items[1]))]);
    if(/谁.*(?:用|调|共享)|共用|共享|影响|调用者|哪里.*调/.test(q)){
      const focused=loc?.file===root.file&&loc.line===root.focus&&root.kind==='event'?null:js.callers(f,loc);
      if(focused)return res(focused.text,focused.sites);
      const links=shared(f);
      const effects=links.filter(({via})=>via.kind==='storage'||via.kind==='request');
      const text=effects.length?'优先列出共用存储或请求代码的入口；不代表读写同一份数据或实际执行。':
        links.length?'按源码索引，以下入口也可能用到相关代码；不代表每次都执行。':'暂未找到其他入口的明确引用，无法据此断定没有影响。';
      return res(text,(effects.length?effects:links).map(({owner,site,via})=>location(site,owner.name+' → '+via.label)));
    }
    if(root.kind==='function'&&isNative(root.file)){
      const index={features:features.filter(g=>g.id.startsWith('native:'))};
      const data=lesson(sources,root.file,root.focus,null,'explain',index,root.column);
      const filter=/判断|条件|分支|边界/.test(q)?/条件|循环/:/返回|退出/.test(q)?/返回|结束/:/调用/.test(q)?/调用/:null;
      const steps=data.steps.filter(s=>!filter||filter.test(s.label));
      const head=filter?(steps.length?'相关源码（静态推断）：':'当前范围没有识别出对应语句，请核对函数原文。'):data.outline;
      return res(f.name+' · '+head,steps.length?steps.map(s=>({file:s.file,line:s.line,label:s.example||s.detail})): [location(root)]);
    }
    const decision=branchAnswer(f,q);
    if(decision)return res(decision.text,decision.sites);
    const focus=requesting(q)?/接口|请求/:storing(q)?/本地读写|存储/:null;
    if(focus?.test('本地读写')){
      const evidence=intent().storage(f,q);
      if(evidence)return res(evidence.text,evidence.sites);
    }else if(focus){
      const evidence=intent().request(f);
      if(evidence)return res(evidence.text,evidence.sites);
    }
    const route=!focus&&js.route(f);
    if(route.length){
      const chain=[root.label,...route.map(c=>c.to.label)].join(' → ');
      return res(f.name+' · 源码中的一条候选路径：'+chain+'。分支和回调是否执行需要运行核对。',
        [location(root,'操作入口 · '+f.name),...route.flatMap(({from,to,at})=>[
          location(at,from.label+' → '+to.label),location(to,'定义 · '+to.label)
        ])]);
    }
    const groups=f.groups.filter(g=>!focus||focus.test(g.name));
    if(!groups.length)return res('没有识别到直接关联的实现，先核对入口。',[location(root,f.name)]);
    const sites=groups.map(g=>location(g.items[0],g.name+' · '+g.items[0].label));
    for(const group of groups)for(const i of group.items.slice(1))sites.push(location(i));
    const files=new Set(items.map(i=>i.file));
    return res(f.entry==='仅源码'?'暂未识别功能入口，可从文件原文开始。':
      f.name+' · 关联 '+files.size+' 个文件，涉及'+groups.map(g=>g.name).join('、')+'。这是源码关联，实际经过哪些步骤需要运行核对。',sites);
  }
  const path=f=>js.route(f).map(({to})=>location(to));
  const storageWrites=id=>js.storageWrites(byId.get(id));
  return {project,features,at,search,source,structure,answer,path,storageWrites};
}
