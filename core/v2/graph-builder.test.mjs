import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {appendExploration} from '../explore-history.mjs';
import {createWorkspaceState} from './workspace-state.mjs';
import {createGraphBuilder} from './graph-builder.mjs';

async function fixture(dir){
  writeFileSync(join(dir,'index.html'),'<button id="a">保存</button><button id="b">另存</button>');
  writeFileSync(join(dir,'main.js'),[
    'import {store} from "./storage.js";',
    'function submit(){store();fetch("/profile");draw()}',
    'function draw(){document.body.textContent="ok"}',
    'document.querySelector("#a").addEventListener("click",()=>submit());',
    'document.querySelector("#b").addEventListener("click",()=>submit());',
    'document.querySelector("#other").onclick=()=>localStorage.setItem("profile","other");',
    'app.get("/profile",()=>{});',
    'document.querySelector("#load").onclick=()=>localStorage.getItem("profile");'
  ].join('\n'));
  writeFileSync(join(dir,'storage.js'),'export function store(){\n  localStorage.setItem("profile","ok");\n}');
  return createWorkspaceState(dir).read();
}

test('主干按角色聚合，定位共享调用、路由、同名存储键并只展开相交改动',async()=>{
  using dir=mkdtempDisposableSync(join(tmpdir(),'gb-graph-'));
  const state=await fixture(dir.path);
  const feature=name=>state.snapshot.features.find(f=>f.name===name);
  const a=feature('保存'),b=feature('另存');
  const hunk={start:2,added:['  localStorage.setItem("profile","ok");'],removed:['  return;']};
  state.hunks.set('storage.js',[hunk,{start:6,added:['// unrelated'],removed:[]}]);
  a.diff=b.diff={status:'impacted',changedFiles:['storage.js'],hunkCount:1};
  const option={kind:'storage',id:'trial',label:'移除键',metric:'页面',description:'对照'};
  const options=(id,n)=>n.kind==='storage'?[option]:[];
  const builder=createGraphBuilder(state,{options});
  const graph=builder.graph(a.id);
  assert.deepEqual(graph.nodes.map(n=>n.kind),['trigger','handler','network','storage','state']);
  assert.equal(graph.version,state.snapshot.version);
  assert.equal(graph.featureId,a.id);
  assert.ok(graph.nodes.every(n=>n.tier==='static'&&n.location.line>0));
  const ids=new Set(graph.nodes.map(n=>n.id));
  assert.equal(ids.size,5);
  assert.ok(graph.edges.every(e=>ids.has(e.from)&&ids.has(e.to)&&e.tier==='static'));
  const [,handler,network,storage]=graph.nodes;
  const callers=builder.expand(handler.id,'callers');
  assert.equal(callers.sharedBy[0].featureId,b.id);
  assert.equal(callers.sharedBy[0].callSite.line,5);
  assert.equal(callers.edges[0].from,callers.nodes[0].id);
  assert.equal(callers.edges[0].to,handler.id);
  assert.equal(callers.edges[0].shared,true);
  assert.ok(builder.expand(network.id,'callers').sharedBy.some(s=>s.featureName==='GET /profile'));
  assert.ok(builder.expand(storage.id,'callers').sharedBy.some(s=>s.callSite.line===6));
  assert.ok(builder.expand(storage.id,'callers').sharedBy.some(s=>s.callSite.line===8));
  assert.equal(storage.diffStatus,'modified');
  assert.ok(storage.expandables.includes('source'));
  const source=createGraphBuilder(state).expand(storage.id,'source');
  assert.match(source.fullContext,/localStorage\.setItem/);
  assert.deepEqual(source.diffHunks,[hunk]);
  assert.deepEqual(builder.expand(storage.id,'experiment'),{available:[option]});
  const impact=builder.impact();
  assert.ok(impact.sharedCallSites.some(s=>s.featureId===b.id));
  assert.ok(impact.suggestedExperiments.some(s=>s.id===option.id&&s.nodeId===storage.id&&s.featureId===a.id));
  assert.throws(()=>builder.expand('../secrets','source'),{code:'NODE_NOT_FOUND'});
  assert.throws(()=>builder.expand(storage.id,'execute'),{code:'INVALID_EXPANSION'});
  assert.throws(()=>builder.graph('missing'),{code:'FEATURE_NOT_FOUND'});
});

test('同版历史测试的线程起止可展开；过期记录和其他功能不作为本次证据',async t=>{
  using dir=mkdtempDisposableSync(join(tmpdir(),'gb-history-'));
  const key='GLASSBOX_EXPLORATIONS_DIR',prior=process.env[key];
  process.env[key]=join(dir.path,'.history');
  t.after(()=>{if(prior===undefined)delete process.env[key];else process.env[key]=prior});
  const state=await fixture(dir.path);
  const [a,b]=state.snapshot.features;
  appendExploration(dir.path,state.explorer,{id:state.features.get(a.id).id,
    result:{kind:'node',text:'本机测试',sites:[],threads:[
      '进程 7 · 主线程 · 0.1–32 ms · main.js','进程 7 · Worker 2 · 1–12.4 ms · main.js:2','无时长'
    ]}});
  const builder=createGraphBuilder(state);
  const get=(b,id)=>b.expand(b.graph(id).nodes[0].id,'timeline').lanes;
  const lanes=get(builder,a.id);
  assert.deepEqual(lanes.map(l=>l.kind),['main','worker']);
  assert.equal(lanes[1].spans[0].endMs,12.4);
  assert.equal(lanes[1].spans[0].location.line,2);
  assert.deepEqual(get(builder,b.id),[]);
  writeFileSync(join(dir.path,'unrelated.js'),'const n=1');
  const next=await createWorkspaceState(dir.path).read();
  assert.deepEqual(get(createGraphBuilder(next),a.id),[]);
});

test('未识别入口不推断行为；附着图允许独立操作并限制在当前版本',async()=>{
  using dir=mkdtempDisposableSync(join(tmpdir(),'gb-trace-'));
  writeFileSync(join(dir.path,'demo.py'),'print("hello")');
  const state=await createWorkspaceState(dir.path).read();
  const featureId=state.snapshot.features[0].id;
  const nodes=[{id:'click',kind:'trigger',title:'点击',tier:'observed',expandables:['timeline']}];
  const observation={graph:{version:state.project.version,featureId:'runtime',nodes,edges:[],summary:'实测'},
    lanes:[{name:'UI',kind:'main',spans:[{id:'1',label:'点击',startMs:0,endMs:1}]}]};
  const traces=new Map([['runtime',observation],[featureId,{graph:{...observation.graph,version:'old'}}]]);
  const builder=createGraphBuilder(state,{traces});
  assert.deepEqual(builder.expand('click','timeline'),{lanes:observation.lanes});
  assert.equal(builder.graph('runtime').nodes[0].tier,'observed');
  const graph=builder.graph(featureId);
  assert.equal(graph.nodes.length,3);
  assert.equal(graph.nodes.at(-1).tier,'unverified');
  assert.throws(()=>builder.expand(graph.nodes.at(-1).id,'source'),{code:'SOURCE_NOT_FOUND'});
});

test('JSX 内联事件中的已解析 fetch 调用产生请求节点',async()=>{
  using dir=mkdtempDisposableSync(join(tmpdir(),'gb-jsx-'));
  writeFileSync(join(dir.path,'index.html'),'<script type="module" src="view.jsx"></script>');
  writeFileSync(join(dir.path,'view.jsx'),'function View(){return <button onClick={()=>fetch("/data")}>获取</button>}');
  const state=await createWorkspaceState(dir.path).read();
  const {id}=state.snapshot.features.find(f=>f.name==='获取');
  const graph=createGraphBuilder(state).graph(id);
  assert.equal(graph.nodes.find(n=>n.kind==='network').location.file,'view.jsx');
});
