import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startMysql} from '../../core/observe-mysql.mjs';

test('MySQL 8：独立测试库可导入 SQL，不可访问系统表，关闭后端口失效',async t=>{
  const bin=process.env.GLASSBOX_MYSQL_BIN;
  if(!bin)return t.skip('设置 GLASSBOX_MYSQL_BIN 以使用本机 MySQL 8');
  using dir=mkdtempDisposableSync(join(tmpdir(),'glassbox mysql '));
  const old=process.env.GLASSBOX_DATABASE;
  t.after(()=>{if(old)process.env.GLASSBOX_DATABASE=old;else delete process.env.GLASSBOX_DATABASE});
  const seed=process.env.GLASSBOX_DATABASE=join(dir.path,'seed.sql');
  writeFileSync(seed,'CREATE TABLE sample(id int); INSERT INTO sample VALUES(42);');
  const db=await startMysql(dir.path);
  const url=new URL(db.env.DATABASE_URL);
  const client=join(bin,process.platform==='win32'?'mysql.exe':'mysql');
  const sql=input=>spawnSync(client,['--no-defaults','--protocol=TCP','--host=127.0.0.1','--port='+url.port,
    '--connect-timeout=2','--user='+url.username,'--batch','--skip-column-names',url.pathname.slice(1)],{
      input,encoding:'utf8',windowsHide:true,env:{...process.env,MYSQL_PWD:url.password,MYSQL_TEST_LOGIN_FILE:join(dir.path,'unused.login')}
    });
  try{
    assert.equal(url.hostname,'127.0.0.1');
    assert.match(url.pathname,/_test$/);
    assert.equal(sql('SELECT id FROM sample;').stdout.trim(),'42');
    assert.notEqual(sql('SELECT count(*) FROM mysql.user;').status,0);
  }finally{await db.close()}
  assert.notEqual(sql('SELECT 1;').status,0);
});
