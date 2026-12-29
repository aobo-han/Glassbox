import {digest} from '../../studio/digest.js';
import {V2Error} from './errors.mjs';
import {overlappingHunks} from './workspace-state.mjs';
import {timelines} from './timeline.mjs';

const first=f=>f.groups[0].items[0];
const items=f=>f.groups.flatMap(g=>g.items);
const brief=s=>s.length>64?s.slice(0,63)+'…':s;
const lanes={trigger:0,handler:1,network:2,storage:3,state:3};
const kinds=['trigger','handler','network','storage','state'];
const edge=(from,to,tier)=>({id:digest([from,to]),from,to,tier});
const matches=(i,p)=>i.file===p.file&&i.focus===p.line&&i.label===p.label;

function location(item){
  const {file,column,label}=item,line=item.line??item.focus;
  const result={file,line};
  if(Number.isInteger(column))result.column=column;
  if(item.end>line)result.endLine=item.end;
  if(label)result.symbol=brief(label);
  return result;
}

// Use the explorer's resolved symbols and literal keys. Same function names
// in two files (or a word in a comment) are not evidence of a shared call.
function reference(item){
  return item.storage?JSON.stringify([item.storage,item.key]):
    JSON.stringify([item.file,item.focus,item.column,item.label]);
}

function role(item){
  if(item.storage)return '同名存储键 · '+item.storage+'「'+brief(item.key)+'」';
  if(item.kind==='event'&&/^(GET|POST|PUT|PATCH|DELETE|接口) \//.test(item.label))return '共用路由 · '+brief(item.label);
  const label={event:'关联入口',storage:'共用存储逻辑',request:'共用请求',render:'共用更新逻辑'};
  return (label[item.kind]||'共用函数')+' · '+brief(item.label);
}

function featureIndex({features,explorer,project}){
  const owners=new Map(),byFeature=new Map(),relations=new Map();
  const readerFiles=new Set(Object.keys(project.sources).filter(file=>project.sources[file].includes('getItem')));
  for(const [id,f] of features){
    const all=items(f);
    const writes=explorer.storageWrites(f.id);
    // The explorer distinguishes direct reads from read-back *suggestions*
    // in a sibling feature. Keep only its explicit, literal read sites.
    const reads=[];
    if(f.id.startsWith('js:')&&all.some(i=>readerFiles.has(i.file))){
      for(const {file,line,label,featureId} of explorer.answer('读取存储',f.id).sites){
        const hit=label?.match(/ · 读取 (localStorage|sessionStorage) 的键「([^」]+)」$/);
        if(hit&&featureId===f.id)reads.push({file,line,storage:hit[1],key:hit[2],read:true});
      }
    }
    const routes=f.groups.filter(g=>g.name==='接口入口').flatMap(g=>g.items);
    const definitions=all.filter(i=>['function','storage','request','render'].includes(i.kind));
    const groups={
      trigger:[first(f)],handler:definitions,
      network:[...routes,...all.filter(i=>i.kind==='request'||i.kind==='invoke'&&/^fetch\s*\(/.test(i.label))],
      storage:[...writes,...reads,...all.filter(i=>i.kind==='storage')],
      state:all.filter(i=>i.kind==='render'||i.kind==='output')
    };
    byFeature.set(id,groups);
    for(const item of new Set(Object.values(groups).flat())){
      const key=reference(item);
      if(!owners.has(key))owners.set(key,new Map());
      owners.get(key).set(id,item);
    }
  }

  function callSite(id,item){
    const f=features.get(id);
    if(item.storage||first(f)===item)return location(item);
    const native=f.groups.find(g=>g.items[0].kind==='call'&&g.items[1]===item);
    if(native)return location(native.items[0]);
    if(item.kind==='event')return request(id)||location(first(f));
    if(!relations.has(id))relations.set(id,explorer.structure(f.id));
    const link=relations.get(id).find(e=>e.target&&matches(item,e.target));
    return location(link||first(f));
  }

  function request(id){
    const f=features.get(id);
    if(!f?.id.startsWith('js:'))return;
    const result=explorer.answer('请求',f.id);
    const site=result.sites.find(s=>s.featureId===f.id&&s.label==='请求候选 · fetch()');
    if(site)return location(site);
  }

  function siteOf(featureId,site){
    return {featureId,featureName:features.get(featureId).name,callSite:callSite(featureId,site),role:role(site)};
  }
  function sharedBy(id,via){
    const result=new Map();
    for(const item of via){
      for(const [other,site] of owners.get(reference(item))||[]){
        if(other===id||result.has(other))continue;
        result.set(other,siteOf(other,site));
      }
    }
    return [...result.values()];
  }
  // One row per owner, not one per pair of callers of a common utility.
  function sharedChanges(changed){
    const sites=[];
    for(const refs of owners.values()){
      if(refs.size<2)continue;
      const via=[...refs.values()].find(changed);
      if(via)for(const [id,item] of refs)sites.push({via:location(via),...siteOf(id,item)});
    }
    return sites;
  }
  return {byFeature,sharedBy,sharedChanges,request,shared:item=>owners.get(reference(item))?.size>1};
}

export function createGraphBuilder(state,{options=()=>[],traces=new Map()}={}){
  const {project,explorer,snapshot,features,hunks,addedFiles}=state;
  const {version,sources}=project;
  const graphs=new Map(),nodes=new Map(),rows=new Map();
  const added=new Set(snapshot.features.filter(f=>f.diff?.status==='added').map(f=>f.id));
  const timeline=timelines(state);
  let index;
  const changes=item=>overlappingHunks(hunks,item);
  const changed=item=>changes(item).length>0;
  const select=group=>group.find(changed)||group[0];
  const traceFor=id=>{
    const trace=traces.get(id);
    return (trace?.graph?.version??trace?.version)===version?trace:undefined;
  };

  function trunk(id,f,groups){
    const root=first(f),path=explorer.path(f);
    const step=groups.handler.find(i=>path[0]&&matches(i,path[0]))||select(groups.handler);
    const action=step||root;
    const list=[];
    function add(kind,title,item,via,note){
      const node={id:id+'~'+kind,kind,title:brief(title),lane:lanes[kind],
        tier:note?'unverified':'static',tierNote:note||'源码关联，实际经过的分支需运行核对。'};
      if(item){
        node.location=location(item);
        node.subtitle=item.file+':'+node.location.line;
      }
      list.push({node,via});
    }
    add('trigger',f.name,root,[root]);
    add('handler',step?.label||'处理逻辑',action,step?[step,...groups.handler.filter(i=>i.kind==='function')]:[root],
      step?undefined:'尚未解析出独立处理函数。');

    const network=select(groups.network);
    if(network)add('network',network.kind==='event'?network.label:
      network.kind==='invoke'?'fetch 请求':'请求 · '+network.label,network,groups.network);
    else{
      // Anonymous inline handlers need not have a named request function.
      const fetch=index.request(id);
      if(fetch)add('network','fetch 请求',fetch,[]);
    }
    const storage=select(groups.storage);
    if(storage)add('storage',storage.storage?(storage.read?'读取 ':'写入 ')+storage.storage+'「'+brief(storage.key)+'」':
      '本地读写 · '+storage.label,storage,groups.storage);
    const output=select(groups.state);
    if(output)add('state',(output.kind==='output'?'输出 · ':'更新页面 · ')+output.label,output,groups.state);
    if(list.length===2)add('state','结果待观察',null,[],'未在源码索引中定位到输出或状态变化。');
    return list;
  }

  function graph(featureId){
    if(graphs.has(featureId))return graphs.get(featureId);
    const f=features.get(featureId),trace=traceFor(featureId),observed=trace?.graph;
    if(!f&&!observed)throw new V2Error(404,'FEATURE_NOT_FOUND','功能不存在，请刷新目录。');
    index??=featureIndex(state);
    const groups=index.byFeature.get(featureId);
    const spans=timeline(f,trace);
    const list=observed?observed.nodes.map(node=>({node:{...node},via:groups?.[node.kind]||[]})):
      trunk(featureId,f,groups);
    for(const {node,via} of list){
      const {location:loc}=node,expandables=[];
      if(loc&&Object.hasOwn(sources,loc.file)){
        expandables.push('source');
        node.diffStatus=addedFiles?.has(loc.file)||node.kind==='trigger'&&added.has(featureId)?'added':changed(loc)?'modified':'unchanged';
        if(node.diffStatus!=='unchanged')expandables.push('diff');
      }
      if(via.some(index.shared))expandables.push('callers');
      if(spans.length)expandables.push('timeline');
      const available=options(featureId,node);
      if(available.length)expandables.push('experiment');
      node.expandables=expandables;
      nodes.set(node.id,{featureId,node,via,spans,available});
    }
    const visible=list.map(row=>row.node);
    // Sibling effects are not a sequence: a fetch followed by a local write
    // in the index doesn't tell us that the request completed first.
    const edges=observed?.edges||visible.slice(1).map((node,i)=>{
      const from=visible[i?1:0];
      const tier=from.tier==='static'&&node.tier==='static'?'static':'unverified';
      return {...edge(from.id,node.id,tier),shared:list[i+1].via.some(index.shared)};
    });
    const effects=visible.slice(2).filter(n=>n.tier==='static').map(n=>n.title);
    const summary=observed?.summary||'「'+f.name+'」'+(effects.length?'关联'+effects.join('、')+'。':'的运行结果待观察。');
    const result={featureId,version,nodes:visible,edges,summary};
    graphs.set(featureId,result);
    return result;
  }

  function findNode(nodeId){
    if(nodes.has(nodeId))return nodes.get(nodeId);
    // A saved canvas or an MCP request can expand a node before fetching
    // its graph in this process. Resolve exclusively against this snapshot.
    for(const [id] of traces){
      if(traceFor(id)?.graph?.nodes.some(n=>n.id===nodeId))graph(id);
    }
    const at=nodeId.lastIndexOf('~'),id=nodeId.slice(0,at);
    if(at>0&&features.has(id)&&kinds.includes(nodeId.slice(at+1)))graph(id);
    if(!nodes.has(nodeId))throw new V2Error(404,'NODE_NOT_FOUND','节点不存在，请刷新功能图。');
    return nodes.get(nodeId);
  }

  function expand(nodeId,kind){
    const {featureId,node,via,spans,available}=findNode(nodeId);
    if(kind==='source'||kind==='diff'){
      const loc=node.location;
      if(!loc||!Object.hasOwn(sources,loc.file))throw new V2Error(404,'SOURCE_NOT_FOUND','尚未定位到当前工程源码。');
      if(!rows.has(loc.file))rows.set(loc.file,sources[loc.file].split('\n'));
      const lines=rows.get(loc.file);
      if(!Number.isInteger(loc.line)||loc.line<1||loc.line>lines.length)
        throw new V2Error(404,'SOURCE_NOT_FOUND','位置不在当前源码中。');
      const fullContext=lines.slice(Math.max(0,loc.line-11),loc.line+10).join('\n');
      return {location:loc,fullContext,diffHunks:changes(loc)};
    }
    if(kind==='callers'){
      const sharedBy=index.sharedBy(featureId,via);
      const branches=sharedBy.map(s=>graph(s.featureId).nodes[0]);
      const edges=branches.map(n=>({...edge(n.id,nodeId,'static'),shared:true}));
      return {sharedBy,nodes:branches,edges};
    }
    if(kind==='timeline')return {lanes:spans};
    if(kind==='experiment')return {available};
    throw new V2Error(400,'INVALID_EXPANSION','未知的节点展开方式。');
  }

  function impact(){
    const affectedFeatures=snapshot.features.filter(f=>f.diff);
    const suggestedExperiments=[];
    for(const {id:featureId} of affectedFeatures){
      const {nodes:visible}=graph(featureId);
      const seen=new Set();
      for(const node of visible){
        for(const option of nodes.get(node.id).available){
          if(seen.has(option.id))continue;
          seen.add(option.id);
          suggestedExperiments.push({...option,featureId,nodeId:node.id});
        }
      }
    }
    const sharedCallSites=index?.sharedChanges(changed)||[];
    return {version,dirtyFiles:snapshot.dirtyFiles,affectedFeatures,sharedCallSites,suggestedExperiments};
  }

  function locate(file,line=1){
    if(typeof file!=='string'||!file.trim())return null;
    const normalized=file.replaceAll('\\','/').replace(/^\.\//,'');
    const targetLine=Number.isFinite(Number(line))&&Number(line)>0?Math.floor(Number(line)):1;
    let bestId=null,bestScore=Infinity;
    const matched=explorer.at(normalized,targetLine);
    if(matched&&state.ids?.has(matched)){
      bestId=state.ids.get(matched);
      bestScore=0;
    }
    if(!bestId){
      for(const [id,f] of features){
        for(const item of items(f)){
          if(item.file!==normalized)continue;
          const start=item.start??item.focus??item.line??1;
          const end=item.end??start;
          const dist=targetLine>=start&&targetLine<=end?0:Math.min(Math.abs(targetLine-start),Math.abs(targetLine-end))+1;
          if(dist<bestScore){
            bestScore=dist;
            bestId=id;
          }
        }
      }
    }
    if(!bestId)return null;
    const g=graph(bestId);
    let bestNode=g.nodes[0],nodeDist=Infinity;
    for(const n of g.nodes){
      if(n.location?.file!==normalized)continue;
      const d=Math.abs((n.location.line||1)-targetLine);
      if(d<nodeDist){
        nodeDist=d;
        bestNode=n;
      }
    }
    return {
      featureId:bestId,
      featureName:features.get(bestId)?.name||bestId,
      nodeId:bestNode?.id,
      location:{file:normalized,line:targetLine}
    };
  }

  return {graph,expand,impact,locate};
}
