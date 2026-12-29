import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {createDaemon} from './daemon.mjs';
import {canonicalRoot,createHubClient,discoverHub} from './hub.mjs';
import {V2Error} from './errors.mjs';

const execFileAsync=promisify(execFile);

const cli=fileURLToPath(new URL('../../cli.mjs',import.meta.url));

test('共享 Hub 发现、定位、跨端焦点同步、编辑器回跳与退出清理',{timeout:20000},async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-hub-'));
  writeFileSync(join(tmp.path,'index.html'),'<button id="save">保存笔记</button>');
  writeFileSync(join(tmp.path,'app.js'),[
    "document.querySelector('#save').addEventListener('click', saveNote);",
    'function saveNote() {',
    "  localStorage.setItem('note', 'hello');",
    '}'
  ].join('\n'));

  const opened=[];
  const daemon=createDaemon(tmp.path,{
    hostSurface:'vscode',
    onOpenEditor:loc=>{opened.push(loc);return true;}
  });
  const origin=await daemon.listen(0,{advertise:true});
  try{
    assert.ok(existsSync(join(tmp.path,'.glassbox','runtime.json')));
    const found=await discoverHub(tmp.path);
    assert.equal(found.origin,origin);
    assert.equal(found.surfaces.vscode,1);

    const client=createHubClient(origin,{clientKind:'canvas'});
    const received=[];
    const focusReady=new Promise(resolve=>{
      const evClient=createHubClient(origin,{
        clientKind:'canvas',
        onEvent:(name,data)=>{
          received.push({name,data});
          if(name==='focus.updated')resolve(data);
        }
      });
      evClient.startEvents();
      setTimeout(()=>evClient.close(),5000).unref();
    });

    const {match}=await client.locate('app.js',3);
    assert.ok(match?.featureId);
    assert.equal(match.location.file,'app.js');

    await client.setFocus({featureId:match.featureId,nodeId:match.nodeId,label:match.featureName,source:'cli'});
    const synced=await focusReady;
    assert.equal(synced.featureId,match.featureId);
    assert.equal(synced.source,'cli');

    const editorRes=await client.openEditor({file:'app.js',line:3,column:2});
    assert.equal(editorRes.handled,true);
    assert.match(editorRes.vscodeUri,/^vscode:\/\/file\//);
    assert.equal(opened.length,1);
    assert.equal(opened[0].file,'app.js');
    assert.equal(opened[0].line,3);

    await assert.rejects(client.openEditor({file:'../escape.js',line:1}),/超出当前工程目录/);

    const {stdout}=await execFileAsync(process.execPath,[cli,'status',tmp.path,'--json'],{
      encoding:'utf8',windowsHide:true,timeout:10000
    });
    const statusJson=JSON.parse(stdout);
    assert.equal(statusJson.running,true);
    assert.equal(statusJson.hub.origin,origin);
    assert.equal(statusJson.hub.focus.featureId,match.featureId);
    assert.ok(statusJson.mcpConfig?.mcpServers?.glassbox);
  }finally{
    await daemon.close();
  }
  assert.equal(existsSync(join(tmp.path,'.glassbox','runtime.json')),false);
  assert.equal(await discoverHub(tmp.path),null);
});

test('MCP 自动复用正在运行的本机 Hub 并实时推送 Agent 焦点',{timeout:25000},async t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-hub-mcp-'));
  writeFileSync(join(tmp.path,'calc.js'),'export function total(a,b){return a+b}');

  const events=[];
  const daemon=createDaemon(tmp.path,{
    hostSurface:'vscode',
    onEvent:(name,data)=>events.push({name,data})
  });
  const origin=await daemon.listen(0,{advertise:true});
  const child=spawn(process.execPath,[cli,'mcp',tmp.path],{windowsHide:true,cwd:tmp.path,signal:t.signal});
  const exit=once(child,'exit');
  const stream=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let id=0;
  const send=msg=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n');
  const read=async()=>JSON.parse((await stream.next()).value);
  async function request(method,params){
    send({id,method,params});
    const reply=await read();
    assert.equal(reply.id,id++);
    assert.ok(!reply.error,JSON.stringify(reply.error));
    return reply.result;
  }
  const call=(tool,args={})=>request('tools/call',{name:'glassbox_'+tool,arguments:args});
  try{
    await request('initialize',{protocolVersion:'2025-06-18',clientInfo:{name:'hub-test',version:'1'},capabilities:{}});
    send({method:'notifications/initialized'});
    const ws=(await call('list_features')).structuredContent;
    const featureId=ws.features[0].id;
    const opened=JSON.parse((await call('open_canvas',{featureId})).content[0].text);
    assert.equal(opened.reusedHub,true);
    assert.equal(new URL(opened.url).origin,origin);
    const focusEvent=events.find(e=>e.name==='focus.updated'&&e.data.source==='mcp'&&e.data.featureId===featureId);
    assert.ok(focusEvent,'Expected MCP open_canvas to push focus.updated to the shared Hub');
    const notesRes=(await call('read_canvas_notes')).structuredContent;
    assert.equal(notesRes.focus?.featureId,featureId);
  }finally{
    child.stdin.end();
    assert.equal((await exit)[0],0);
    await daemon.close();
  }
});

test('glassbox open 后台启动不阻塞终端，支持 --json，glassbox stop 优雅关闭并清理 runtime.json',{timeout:25000},async()=>{
  assert.throws(()=>canonicalRoot('\\\\server\\share\\proj'),err=>err instanceof V2Error&&err.code==='INVALID_ROOT');
  assert.throws(()=>canonicalRoot(join(tmpdir(),'glassbox-nonexistent-'+Date.now())),err=>err instanceof V2Error&&err.code==='INVALID_ROOT');
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-open-stop-'));
  writeFileSync(join(tmp.path,'app.js'),'export function hello(){return 42}');
  try{
    const {stdout:openOut}=await execFileAsync(process.execPath,[cli,'open',tmp.path,'--no-open','--json'],{
      encoding:'utf8',windowsHide:true,timeout:12000
    });
    const openJson=JSON.parse(openOut);
    assert.equal(openJson.ok,true);
    assert.match(openJson.url,/http:\/\/127\.0\.0\.1:\d+\/canvas/);
    const found=await discoverHub(tmp.path);
    assert.ok(found?.origin);
    const {stdout:reuseOut}=await execFileAsync(process.execPath,[cli,'open',tmp.path,'--no-open'],{
      encoding:'utf8',windowsHide:true,timeout:12000
    });
    assert.match(reuseOut,/已复用/);
    const {stdout:stopOut}=await execFileAsync(process.execPath,[cli,'stop',tmp.path,'--json'],{
      encoding:'utf8',windowsHide:true,timeout:12000
    });
    const stopJson=JSON.parse(stopOut);
    assert.equal(stopJson.ok,true);
    assert.equal(stopJson.stopped,true);
    await new Promise(r=>setTimeout(r,200));
    assert.equal(await discoverHub(tmp.path),null);
  }finally{
    await execFileAsync(process.execPath,[cli,'stop',tmp.path],{windowsHide:true,timeout:5000}).catch(()=>{});
  }
});
