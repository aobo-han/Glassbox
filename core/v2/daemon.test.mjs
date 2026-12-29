import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDaemon} from './daemon.mjs';

test('Windows 小写盘符启动时可加载画布、脚本和图标',{skip:process.platform!=='win32'},async()=>{
  const url=new URL('./daemon.mjs',import.meta.url);
  url.pathname=url.pathname.replace(/^\/[A-Z]:/,drive=>drive.toLowerCase());
  const daemon=(await import(url.href)).createDaemon(tmpdir());
  const origin=await daemon.listen();
  try{
    for(const [path,type] of [['/canvas','text/html'],['/canvas/app.js','text/javascript'],['/glassbox/mark.svg','image/svg+xml']]){
      const res=await fetch(origin+path);
      assert.equal(res.status,200,path);
      assert.equal(res.headers.get('content-type').split(';')[0],type);
      assert.ok((await res.arrayBuffer()).byteLength);
    }
  }finally{await daemon.close()}
});

test('回环服务：索引、展开、写入、SSE 失效与同源校验',{timeout:15000},async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-api-'));
  const file=join(tmp.path,'demo.js');
  writeFileSync(file,'function submit(){ return 1 }');
  const daemon=createDaemon(tmp.path),origin=await daemon.listen();
  const headers={origin,'content-type':'application/json; charset=utf-8'};
  const api=(path,init)=>fetch(origin+'/api/v2/'+path,init);
  const put={method:'PUT',headers};
  try{
    const res=await api('workspace');
    assert.match(res.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    const {version,features:[entry],attachStatus}=await res.json();
    assert.equal(attachStatus.connected,false);
    assert.equal(entry.entry.file,'demo.js');
    const graph=await (await api('features/'+entry.id+'/graph')).json();
    assert.equal(graph.version,version);
    assert.equal(graph.featureId,entry.id);
    const id=graph.nodes[0].id;
    const src=await (await api('nodes/'+id+'/expand?kind=source')).json();
    assert.match(src.fullContext,/return 1/);
    const error=await api('canvas',{...put,headers:{...headers,origin:'http://example.invalid'},body:'{}'});
    assert.equal(error.status,403);
    assert.equal((await error.json()).error.code,'FORBIDDEN_ORIGIN');
    assert.equal((await api('canvas',{...put,body:'{}invalid'})).status,400);
    assert.equal((await api('canvas',{...put,body:JSON.stringify({nodes:[{id,x:1,y:2}]})})).status,200);
    const events=await api('events',{signal:AbortSignal.timeout(10000)});
    assert.match(events.headers.get('content-type'),/text\/event-stream/);
    const stream=events.body.pipeThrough(new TextDecoderStream());
    writeFileSync(file,'function submit(){ return 2 }');
    let frame='';
    for await(const chunk of stream){
      frame+=chunk;
      if(frame.includes('event: diff.updated')&&frame.endsWith('\n\n'))break;
    }
    const payload=JSON.parse(frame.match(/event: diff.updated\ndata: (.*)\n/)[1]);
    assert.deepEqual(payload.affectedFeatureIds,[]);
    assert.ok(Number.isFinite(payload.timestamp));
    const canvas=await (await api('canvas?id=default')).json();
    assert.deepEqual(canvas.staleNodeIds,[id]);
    for(const confirmed of [undefined,false,'true',1]){
      const denied=await api('experiments/run',{method:'POST',headers,body:JSON.stringify({confirmed})});
      assert.equal(denied.status,403);
      assert.equal((await denied.json()).error.code,'CONFIRMATION_REQUIRED');
    }
    assert.equal((await api('attach',{method:'POST',headers,body:'{"targetUrl":"https://example.org"}'})).status,400);
    assert.equal((await api('attach/capture',{method:'POST',headers})).status,409);
    assert.deepEqual(await (await api('attach',{method:'DELETE',headers})).json(),{connected:false});
  }finally{await daemon.close()}
});
