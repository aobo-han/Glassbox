import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {runSetup} from './setup.mjs';
import {detectLocalDevServers} from './dev-servers.mjs';
import {readWorkspaceCache,writeWorkspaceCache} from './cache.mjs';

test('glassbox setup 安全探测并幂等写入 Codex / Claude Code / Cursor 配置，且保留原配置并生成备份',()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-setup-'));
  const home=join(tmp.path,'home');
  const project=join(tmp.path,'proj');
  mkdirSync(join(home,'.codex'),{recursive:true});
  mkdirSync(join(home,'.cursor'),{recursive:true});
  mkdirSync(project,{recursive:true});
  writeFileSync(join(home,'.codex','config.toml'),'model = "gpt-5"\n\n[features]\nfast = true\n');
  writeFileSync(join(home,'.claude.json'),JSON.stringify({mcpServers:{other:{command:'other',args:[]}}},null,2));
  writeFileSync(join(home,'.cursor','mcp.json'),JSON.stringify({mcpServers:{}},null,2));

  const dry=runSetup(project,{homeDir:home,dryRun:true});
  assert.equal(dry.results.length,3);
  assert.ok(dry.results.every(r=>r.status==='would-update'));
  assert.doesNotMatch(readFileSync(join(home,'.codex','config.toml'),'utf8'),/mcp_servers\.glassbox/);

  const applied=runSetup(project,{homeDir:home,dryRun:false});
  assert.ok(applied.results.every(r=>r.status==='updated'));
  const codexToml=readFileSync(join(home,'.codex','config.toml'),'utf8');
  assert.match(codexToml,/model = "gpt-5"/);
  assert.match(codexToml,/\[mcp_servers\.glassbox\]/);
  assert.ok(existsSync(join(home,'.codex','config.toml.glassbox.bak')));

  const claudeJson=JSON.parse(readFileSync(join(home,'.claude.json'),'utf8'));
  assert.equal(claudeJson.mcpServers.other.command,'other');
  assert.equal(claudeJson.mcpServers.glassbox.args[1],'mcp');

  const second=runSetup(project,{homeDir:home,dryRun:false});
  assert.ok(second.results.every(r=>r.status==='unchanged'));
});

test('工作区本地缓存读写与本机开发服务器自动探测',async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-cache-'));
  assert.equal(readWorkspaceCache(tmp.path),null);
  assert.equal(writeWorkspaceCache(tmp.path,{
    rootName:'demo',
    version:'v-abc',
    branch:'main',
    dirtyFiles:['a.js'],
    features:[{id:'f-1',name:'提交',category:'action',entry:{file:'a.js',line:1},fileCount:1,hasRuntimeEvidence:false}]
  }),true);
  const cached=readWorkspaceCache(tmp.path);
  assert.equal(cached.version,'v-abc');
  assert.equal(cached.features[0].name,'提交');

  const srv=http.createServer((req,res)=>{
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end('<html><head><title>My Local App</title></head><body>/@vite/client</body></html>');
  });
  await new Promise(r=>srv.listen(0,'127.0.0.1',r));
  const port=srv.address().port;
  try{
    const found=await detectLocalDevServers({ports:[port]});
    assert.equal(found.length,1);
    assert.equal(found[0].url,`http://127.0.0.1:${port}`);
    assert.equal(found[0].title,'My Local App');
    assert.equal(found[0].framework,'Vite');
  }finally{
    await new Promise(r=>srv.close(r));
  }
});
