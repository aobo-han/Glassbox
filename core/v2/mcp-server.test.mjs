import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

test('MCP stdio 从初始化到七个工具调用，画布直达和批注共用同一工程',{timeout:30000},async t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-mcp-'));
  writeFileSync(join(tmp.path,'clock.js'),'export function clock(){return process.env.TZ}');
  writeFileSync(join(tmp.path,'clock.test.mjs'),[
    "import test from 'node:test';",
    "import {clock} from './clock.js';",
    "test('UTC',()=>{if(clock()!=='UTC')throw Error('wrong timezone')})"
  ].join('\n'));
  const cli=fileURLToPath(new URL('../../cli.mjs',import.meta.url));
  const child=spawn(process.execPath,[cli,'mcp'],{windowsHide:true,cwd:tmp.path,signal:t.signal});
  const exit=once(child,'exit');
  const stream=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let stderr='',id=0;
  child.stderr.on('data',s=>{stderr+=s});
  const send=msg=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n');
  const read=async()=>JSON.parse((await stream.next()).value);
  async function request(method,params){
    send({id,method,params});
    const reply=await read();
    assert.equal(reply.id,id++);
    assert.equal(reply.jsonrpc,'2.0');
    assert.ok(!reply.error,JSON.stringify(reply.error));
    return reply.result;
  }
  const call=(tool,args={})=>request('tools/call',{name:'glassbox_'+tool,arguments:args});
  try{
    child.stdin.write('{bad\n');
    assert.equal((await read()).error.code,-32700);
    const init=await request('initialize',{protocolVersion:'2025-06-18',clientInfo:{name:'check',version:'1'},capabilities:{}});
    assert.equal(init.protocolVersion,'2025-06-18');
    assert.ok(init.capabilities.tools);
    send({method:'notifications/initialized'});
    const {tools}=await request('tools/list');
    assert.deepEqual(tools.map(t=>t.name),['list_features','get_feature_graph','diff_impact','plan_experiment',
      'run_experiment','open_canvas','read_canvas_notes'].map(n=>'glassbox_'+n));
    const ws=(await call('list_features')).structuredContent;
    const featureId=ws.features.find(f=>f.entry.file==='clock.js').id;
    const graph=(await call('get_feature_graph',{featureId})).structuredContent;
    assert.equal(graph.version,ws.version);
    assert.deepEqual((await call('diff_impact')).structuredContent.affectedFeatures,[]);
    const options=JSON.parse((await call('plan_experiment',{featureId})).content[0].text);
    const {id:optionId,nodeId}=options.find(o=>o.kind==='node-test');
    const args={featureId,nodeId,optionId,prediction:'change'};
    assert.ok((await call('run_experiment',args)).isError);
    const run=(await call('run_experiment',{...args,confirmed:true})).structuredContent;
    assert.equal(run.tier,'experiment');
    assert.equal(run.verdict,'supported',run.summary);
    assert.equal(run.rows[0].variant,'fail');
    const {url}=JSON.parse((await call('open_canvas',{featureId})).content[0].text);
    const link=new URL(url);
    assert.equal(link.hostname,'127.0.0.1');
    assert.equal(link.pathname,'/canvas');
    assert.equal(link.searchParams.get('feature'),featureId);
    const {origin}=link;
    assert.equal((await fetch(origin+'/api/v2/workspace').then(r=>r.json())).version,ws.version);
    const notes=[{nodeId,text:'始终保留 UTC'}];
    const response=await fetch(origin+'/api/v2/canvas',{method:'PUT',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({notes,pinnedNodeIds:[nodeId]})});
    assert.equal(response.status,200);
    const saved=(await call('read_canvas_notes')).structuredContent;
    assert.deepEqual(saved.notes,notes);
    assert.equal(saved.pinned[0].location.file,'clock.js');
    assert.equal(saved.pinned[0].stale,false);
    writeFileSync(join(tmp.path,'clock.js'),'export function clock(){return "UTC"}');
    const stale=(await call('read_canvas_notes')).structuredContent;
    assert.equal(stale.pinned[0].stale,true);
    assert.equal(stale.pinned[0].location,undefined);
    assert.equal((await call('run_experiment',{...args,confirmed:true})).isError,true);
  }finally{
    child.stdin.end();
    assert.equal((await exit)[0],0,stderr);
  }
});
