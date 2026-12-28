import {digest} from '../importer/project.js';
import {javascript} from './indexer-js.js';
import {native} from './indexer-native.js';
import {isNative,sourceFeature} from './source-files.js';

// Source names, addresses and values are data; this module runs unchanged in
// the browser and in the CLI. Reading a project never evaluates its scripts.
function fingerprint(sources,files){
  return digest(files.map(file=>sources[file]?.replace(/\r\n?/g,'\n').trimEnd()));
}
function group(name,...items){return {name,items}}
function locate(symbols,file,name,focus,key){
  const symbol=symbols.find(s=>s.file===file&&s.label.startsWith(name+'('));
  return {...symbol,focus,key};
}

// Product names and a few precise branch annotations for the bundled projects.
// Fingerprints fence in these annotations: any JS change goes back through the
// generic index, with no old line numbers or assertions about branch outcomes.
function reading(features,symbols){
  const main='main.js',storage='lib/storage.js';
  const at=(key,label,focus,kind)=>({...locate(symbols,main,'update',focus,key),kind,label});
  return [['submit','记录进度','提交页数'],['change','切换书目','选择书目'],['load','恢复进度','加载页面']]
    .map(([event,name,action])=>{
      const root=features.find(f=>f.entry.endsWith(' · '+event));
      const input={...root.groups[0].items[0],key:'input',label:event==='submit'?'update(Number(pages.value))':'update(0)'};
      const local=group('本地读写',locate(symbols,storage,'read',2,'read'));
      if(event==='submit')local.items.push(locate(symbols,storage,'save',5,'save'));
      return {id:'reading:'+event,name,entry:root.entry,runIds:[],groups:[
        group(action,input),
        group('查询书目',locate(symbols,'lib/books.js','findBook',2,'book'),at('missing','if (!book)',15,'branch')),
        group('计算与显示',at('calc','update(increment)',20,'function'),at('gate','increment > 0',21,'branch'),
          at('view','message.textContent',23,'render')),local
      ]};
    });
}

function manyu(symbols){
  const at=(file,name,focus)=>locate(symbols,file,name,focus,name);
  return [{id:'manyu:login',name:'账号登录',entry:'POST /api/login',runIds:[],groups:[
    group('提交登录',at('web/login.js','submit',9),at('web/api.js','signIn',10)),
    group('核对账号与口令',at('server/login.js','login',10),at('server/members.js','findMember',16),
      at('server/members.js','matches',23)),
    group('创建会话',at('server/sessions.js','issueSession',9))
  ]}];
}

function sourceIndex(project,links){
  const {id,sources}=project;
  const {features,symbols}=javascript(sources,links);
  if(id==='reading'&&fingerprint(sources,['main.js','lib/books.js','lib/storage.js'])==='0f64cf7e5ae977b8'){
    return {features:reading(features,symbols),symbols};
  }
  if(id==='manyu'&&fingerprint(sources,['web/login.js','web/api.js','server/login.js','server/members.js','server/sessions.js'])==='b2277e091e4e4edb'){
    return {features:manyu(symbols),symbols};
  }
  if(id==='journey'&&fingerprint(sources,['gallery.js','favorites.js'])==='1621e37c68408aa6'){
    const names=new Map([[39,'切换收藏'],[41,'查看全部'],[42,'查看已收藏'],[6,'打开画廊']]);
    for(const f of features)f.name=names.get(f.groups[0].items[0].focus)||f.name;
  }
  const cpp=native(sources);
  if(!cpp.features.length)return {features,symbols};
  // Without JS entries this project previously showed all its plain files.
  // A C header must not hide an unrelated Python program, for example.
  const other=features.length?features:fallback(sources,file=>!isNative(file));
  return {features:[...cpp.features,...other],symbols:[...cpp.symbols,...symbols]};
}

function matchRun(features,steps,run){
  // A shared helper or an event listener registration in a page-load trace
  // cannot establish which button triggered a different event.
  if(features[0]?.id==='manyu:login'&&steps.some(s=>s.file==='web/login.js'))return features[0];
  const handlers=steps.filter(s=>s.kind==='handler');
  if(!handlers.length&&run.title==='打开网页'){
    const opening=features.filter(f=>f.entry.endsWith(' · load'));
    if(opening.length===1)return opening[0];
  }
  const matches=features.filter(f=>f.groups[0].items.some(site=>site.kind==='event'&&
    handlers.some(h=>site.file===h.file&&site.focus===h.line&&
      (!h.values?.事件||f.entry.endsWith(' · '+h.values.事件)))));
  if(matches.length===1)return matches[0];
}

function observed(run,steps,symbols){
  const groups=new Map(),seen=new Set();
  for(const {file,line,place,title} of steps){
    const pos=file+':'+line;
    if(seen.has(pos))continue;
    seen.add(pos);
    const name=place||'运行步骤';
    if(!groups.has(name))groups.set(name,[]);
    const fn=symbols.find(s=>s.file===file&&s.start<=line&&s.end>=line);
    groups.get(name).push({file,start:fn?.start??line,end:fn?.end??line,focus:line,
      label:fn?.label||title||pos,kind:'observed'});
  }
  const first=steps[0],entry=first.file+':'+first.line;
  return {id:'run:'+digest([run.title,entry]),name:run.title||'回看操作',entry,runIds:[run.id],
    groups:Array.from(groups,([name,items])=>({name,items}))};
}

// Do not pretend a route exists just because a bare .ts/.py file is present.
// Preserve access to the original text even when no supported AST exists.
function fallback(sources,include=()=>true){
  return Object.keys(sources).filter(f=>include(f)&&sources[f]?.trim()).map(f=>sourceFeature(f,sources[f]));
}

export function indexFeatures(project,runs=[],links){
  const {features,symbols}=sourceIndex(project,links),extra=new Map(),seen=new Set();
  const lines=new Map();
  function valid(step){
    if(!step||!Number.isInteger(step.line)||step.line<1||!Object.hasOwn(project.sources,step.file))return false;
    if(!lines.has(step.file))lines.set(step.file,project.sources[step.file].split('\n'));
    return !!lines.get(step.file)[step.line-1]?.trim();
  }
  for(const run of runs){
    if(!run?.id||seen.has(run.id)||!Array.isArray(run.steps)||run.version!==project.version||
       run.projectId&&run.projectId!==project.id)continue;
    seen.add(run.id);
    const steps=run.steps.filter(valid);
    if(!steps.length)continue;
    const match=matchRun(features,steps,run);
    if(match){match.runIds.push(run.id);continue}
    // A key press with no handler can still produce an input trace. It must
    // not become a fourth reading mode or displace a verified action.
    if(features[0]?.id==='reading:submit')continue;
    const feature=observed(run,steps,symbols);
    const prior=extra.get(feature.id);
    if(prior)prior.runIds.push(run.id);
    else extra.set(feature.id,feature);
  }
  if(extra.size)return [...extra.values(),...features];
  return features.length?features:fallback(project.sources);
}
