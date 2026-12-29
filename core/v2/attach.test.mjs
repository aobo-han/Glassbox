import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {existsSync,mkdtempDisposableSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {createAttach} from './attach.mjs';
import {createDaemon} from './daemon.mjs';

test('attach rejects nonlocal targets and invalid connection parameters before launching',async()=>{
  const attach=createAttach();
  const local='http://localhost:12345';
  for(const targetUrl of ['https://example.org','file:///x','http://localhost:foo@127.0.0.1','http://localhost.example.com'])
    await assert.rejects(attach.connect({targetUrl}),{code:'BAD_TARGET'});
  await assert.rejects(attach.connect({targetUrl:local,mode:'other'}),{code:'BAD_TARGET'});
  await assert.rejects(attach.connect({targetUrl:local,mode:'cdp',cdpPort:'9222'}),{code:'BAD_TARGET'});
  await assert.rejects(attach.capture({}),{code:'NOT_ATTACHED'});
  assert.deepEqual(await attach.disconnect(),{connected:false});
});

const browserExe=[process.env.BROWSER_EXE,chromium.executablePath(),
  join(process.env['ProgramFiles(x86)']||'','Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/chromium','/usr/bin/google-chrome','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(path=>path&&existsSync(path));

test('HTTP + SSE: CDP maps one trusted click, redacts its request and preserves the user tab',
  {skip:!browserExe&&'Chromium unavailable',timeout:30000},async t=>{
  const html='<button id="save">Save</button><button id="edit">Edit</button><p></p><script src="/bundle.js"></script>';
  const source=[
    'document.querySelector("#save").addEventListener("click", async event=>{',
    '  if(!event.isTrusted)return;',
    '  await fetch("/api/save?secret=private-query",{method:"POST",headers:{"Authorization":"private-header"},body:"private-body"});',
    '  document.querySelector("p").textContent="private-dom";',
    '  localStorage.setItem("name","private-storage");',
    '});',
    'document.querySelector("#edit").addEventListener("click", ()=>{document.title="Edit"});'
  ].join('\n');
  const sourceMap={version:3,sources:['src/action.js'],names:[],sourcesContent:[source],mappings:';AAAA;AACA;AACA;AACA;AACA;AACA;AACA'};
  using project=mkdtempDisposableSync(join(tmpdir(),'gb-attach-'));
  mkdirSync(join(project.path,'src'));
  writeFileSync(join(project.path,'index.html'),html);
  writeFileSync(join(project.path,'src/action.js'),source);
  const app=createServer((req,res)=>{
    if(req.url==='/bundle.js'){
      res.setHeader('content-type','text/javascript');
      res.end('// generated\n'+source+'\n//# sourceMappingURL=bundle.js.map');
    }else if(req.url==='/bundle.js.map')res.end(JSON.stringify(sourceMap));
    else if(req.url==='/')res.end(html);
    else res.end('private-response');
  }).listen(0,'127.0.0.1');
  await once(app,'listening');
  const targetUrl='http://127.0.0.1:'+app.address().port;
  t.after(()=>{app.close();app.closeAllConnections()});
  const reservation=createServer().listen(0,'127.0.0.1');
  await once(reservation,'listening');
  const cdpPort=reservation.address().port;
  await new Promise(resolve=>reservation.close(resolve));
  const browser=await chromium.launch({executablePath:browserExe,headless:true,args:['--remote-debugging-port='+cdpPort]});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(targetUrl);
  const daemon=createDaemon(project.path),origin=await daemon.listen();
  t.after(()=>daemon.close());
  const headers={origin,'content-type':'application/json'};
  const api=async(path,method='GET',data)=>(
    await fetch(origin+'/api/v2/'+path,{method,headers,body:JSON.stringify(data),signal:AbortSignal.timeout(8000)})
  ).json();
  const stream=await fetch(origin+'/api/v2/events',{signal:AbortSignal.timeout(20000)});
  const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='';
  async function event(type){
    while(true){
      while(!buffer.includes('\n\n')){
        const {value,done}=await reader.read();
        assert.equal(done,false);
        buffer+=value;
      }
      const end=buffer.indexOf('\n\n'),frame=buffer.slice(0,end);
      buffer=buffer.slice(end+2);
      if(frame.startsWith('event: '+type+'\n'))return JSON.parse(frame.split('data: ')[1]);
    }
  }
  const connect=()=>api('attach','POST',{targetUrl,mode:'cdp',cdpPort});
  const capture=()=>api('attach/capture','POST');
  const info=await connect();
  assert.equal(info.connected,true);
  assert.equal(typeof info.sessionId,'string');
  assert.deepEqual(await event('attach.changed'),{connected:true,targetUrl});
  const projectInfo=await api('workspace');
  assert.deepEqual(projectInfo.attachStatus,{connected:true,mode:'cdp',targetUrl});
  const trace=capture();
  await delay(350);
  assert.equal((await capture()).error.code,'CAPTURE_BUSY');
  await page.evaluate(()=>document.body.click());
  await page.locator('#save').click();
  const result=await trace;
  assert.deepEqual(await event('trace.captured'),result);
  const {graph}=result;
  const [trigger,handler,network,storage,dom]=graph.nodes;
  const {lanes}=await api('nodes/'+network.id+'/expand?kind=timeline');
  assert.equal(graph.version,projectInfo.version);
  assert.ok(projectInfo.features.some(f=>f.id===graph.featureId));
  assert.ok((await api('workspace')).features.find(f=>f.id===graph.featureId).hasRuntimeEvidence);
  assert.deepEqual(await api('features/'+graph.featureId+'/graph'),graph);
  assert.equal(trigger.kind,'trigger');
  assert.match(trigger.snapshot.dataUrl,/^data:image\/png;base64,iVBOR/);
  assert.ok(trigger.snapshot.highlightBox.w>1&&trigger.snapshot.highlightBox.w<200);
  assert.equal(handler.tier,'observed');
  assert.equal(network.title,'POST /api/save');
  assert.equal(network.subtitle,'响应 200');
  assert.deepEqual(network.location,{file:'src/action.js',line:3,column:0});
  assert.equal(storage.kind,'storage');
  assert.ok(dom.metrics.some(row=>Number(row.value)>0));
  assert.equal(lanes.find(l=>l.kind==='network').spans[0].status,'ok');
  assert.doesNotMatch(JSON.stringify({graph,lanes}),/private-|secret/);
  assert.equal(await page.locator('p').textContent(),'private-dom');
  const cancelled=capture();
  await delay(100);
  await api('attach','DELETE');
  assert.deepEqual(await event('attach.changed'),{connected:false});
  assert.equal((await cancelled).error.code,'CANCELLED');
  assert.equal((await connect()).connected,true);
  const edit=capture();
  await delay(350);
  await page.locator('#edit').click();
  const next=await edit;
  assert.equal(next.graph.nodes.length,3);
  assert.equal(next.graph.nodes[1].tier,'static');
  assert.equal(next.graph.nodes[1].location.line,7);
  assert.notEqual(next.featureId,graph.featureId);
  const stale=capture();
  await delay(350);
  writeFileSync(join(project.path,'src/action.js'),source+'\n// updated');
  await page.locator('#edit').click();
  assert.equal((await stale).error.code,'STALE_TRACE');
  assert.ok((await api('workspace')).features.every(f=>!f.hasRuntimeEvidence));
  await api('attach','DELETE');
  await reader.cancel();
  assert.ok(!page.isClosed());
  assert.equal(await page.evaluate(()=>localStorage.getItem('name')),'private-storage');
});
