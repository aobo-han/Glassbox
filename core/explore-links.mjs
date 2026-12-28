// JS relationships come from the workbench's resolved lexical bindings, not
// just matching function names. Do not keep the AST in a live exploration.
const point=(i,label=i.label)=>({file:i.file,line:i.focus,label});
const unique=rows=>[...new Map(rows.map(s=>[s.file+':'+s.line+':'+s.label,s])).values()];
const nodes=f=>f.groups.flatMap(g=>g.items);
const writing=new Set(['put','add','setItem']);
const reading=new Set(['get','getAll','getItem']);
const quoted=s=>s?'「'+s+'」':'（运行时确定）';

export function codeLinks(links){
  const outgoing=new Map(),incoming=new Map(),byFile=new Map();
  function add(map,k,value){
    if(!map.has(k))map.set(k,[]);
    map.get(k).push(value);
  }
  for(const edge of links){
    add(outgoing,edge.from,edge);
    if(edge.to)add(incoming,edge.to,edge);
  }
  for(const symbol of new Set([...outgoing.keys(),...incoming.keys()])){
    add(byFile,symbol.file,symbol);
  }
  function selected(f,loc){
    if(!loc?.file||!loc.line)return;
    const hits=(byFile.get(loc.file)||[]).filter(i=>i.start<=loc.line&&i.end>=loc.line);
    const exact=hits.filter(i=>i.start===loc.line);
    const candidates=exact.length?exact:hits;
    // Prefer a named function over an anonymous nested callback on the same line.
    return candidates.find(i=>nodes(f).includes(i))||candidates.sort((a,b)=>(a.end-a.start)-(b.end-b.start))[0];
  }
  const calls=item=>outgoing.get(item)||[];
  const uses=item=>incoming.get(item)||[];
  // Prefer a short route to the side effect over shared UI utilities. These
  // are static edges, including branches and callbacks, not an execution log.
  function route(f){
    const symbols=new Set(nodes(f)),root=f.groups[0].items[0];
    const queue=[{item:root,path:[]}],seen=new Set([root]);
    let fallback=[];
    for(const {item,path} of queue){
      if(item.kind==='storage'||item.kind==='request'){
        const write=path.some(c=>calls(c.to).some(e=>writing.has(e.method)));
        if(write||item.kind==='request')return path;
        if(!fallback.length)fallback=path;
      }
      for(const edge of calls(item)){
        if(!symbols.has(edge.to)||seen.has(edge.to))continue;
        seen.add(edge.to);
        queue.push({item:edge.to,path:[...path,edge]});
      }
    }
    return fallback;
  }
  function render(edges){
    const shown=new Set();
    return edges.map(({from,at,to,context})=>{
      const edge={from:context||from.label,to:to.label,...point(at),kind:'候选调用'};
      if(!shown.has(to))edge.target=point(to);
      shown.add(to);
      return edge;
    });
  }
  function relations(f,loc){
    const current=selected(f,loc);
    if(current&&current!==f.groups[0].items[0])return render([...uses(current),...calls(current).filter(c=>c.to)]);
    const symbols=new Set(nodes(f));
    const related=[...symbols].flatMap(calls).filter(c=>symbols.has(c.to));
    const order=new Map([...symbols].map((v,i)=>[v,i]));
    const priority=route(f);
    const rest=related.filter(c=>!priority.includes(c)).sort((a,b)=>order.get(a.from)-order.get(b.from));
    return render([...priority,...rest]);
  }
  function callers(f,loc){
    const current=selected(f,loc);
    if(!current)return;
    const sites=unique(uses(current).map(({from,at,context})=>point(at,(context||from.label)+' → '+current.label)));
    return {text:sites.length?'找到 '+sites.length+' 处可能直接调用 '+current.label+' 的位置，点击看调用行。':
      '没有找到直接调用 '+current.label+' 的位置；事件绑定和动态调用可能不在索引里。',sites};
  }

  function storage(f,q){
    const items=new Set(nodes(f)),facts=[],methods=[],reads=[],writes=[];
    const members=[...items].flatMap(calls);
    let writer;
    for(const {receiver,method,at,args,from} of members){
      if(receiver==='indexedDB'&&method==='open'){
        facts.push('浏览器 IndexedDB 数据库'+quoted(args[0]));
        methods.push(point(at,'打开数据库 '+quoted(args[0])));
      }else if(['localStorage','sessionStorage'].includes(receiver)&&['setItem','getItem'].includes(method)){
        const val=receiver+' 的键'+quoted(args[0]);
        facts.push(val);
        if(method==='setItem')writer??=from;
        (method==='setItem'?writes:reads).push(point(at,from.label+' · '+(method==='setItem'?'写入 ':'读取 ')+val));
      }
    }
    if(!facts.length)return;
    const indexed=methods.length>0;
    const tables=new Set();
    if(indexed){
      for(const {at,method,args} of members){
        if(method==='transaction'||method==='objectStore'){
          if(args[0])tables.add(args[0]);
          methods.push(point(at,(method==='transaction'?'开启事务 ':'访问对象仓库 ')+quoted(args[0])));
        }
      }
      // Distinguish a storage wrapper from other functions that merely call
      // put/get. The callback must be passed to a known storage helper.
      const helpers=members.filter(c=>c.receiver==='indexedDB'&&c.method==='open').map(c=>c.from);
      for(const helper of helpers){
        const peers=new Set([helper,...uses(helper).map(c=>c.from)]);
        for(const peer of peers)for(const {method,at} of calls(peer)){
          if(!writing.has(method)&&!reading.has(method))continue;
          const isRead=reading.has(method);
          const target=point(at,peer.label+' · '+(isRead?'读取 ':'写入 ')+at.label);
          if(isRead)reads.push(target);
          else if(items.has(peer))writes.push(target);
        }
      }
    }
    const read=/重开|读回|读取|恢复|打开后|刷新后|加载|取回|再打开/.test(q);
    const label=[...new Set(facts)].join('、')+(tables.size?'，对象仓库'+[...tables].map(quoted).join('、'):'');
    const summary=read?(reads.length?'读回候选：'+reads[0].label+'。':'还未找到明确的读回位置。'):'';
    const origin=writer||nodes(f).find(i=>i.kind==='storage');
    const sites=unique([...(read?reads:origin?[point(origin,origin.label+' · 本地读写')]:[]),...writes,...methods,...reads]);
    return {text:summary+'源码中使用'+label+'。是否提交成功、重开后读到什么，要用运行结果核对。',sites};
  }

  // The experiment planner needs static write sites only, never stored values
  // or a key guessed from a variable, a string in a comment or a sibling action.
  function storageWrites(f){
    if(!f)return [];
    const writes=[];
    for(const item of new Set(nodes(f)))for(const {receiver,method,at,args} of calls(item)){
      if((receiver==='localStorage'||receiver==='sessionStorage')&&method==='setItem'&&typeof args[0]==='string'){
        writes.push({storage:receiver,key:args[0],file:at.file,line:at.focus});
      }
    }
    return writes;
  }
  return {relations,callers,storage,route,storageWrites};
}
