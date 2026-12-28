import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startMysql} from '../../core/observe-mysql.mjs';
import {mysqlReadback} from '../../core/observe-mysql-check.mjs';

test('MySQL 独立回读：区分同行更新、回滚和增删，报告不含任何字段值',async t=>{
  const bin=process.env.GLASSBOX_MYSQL_BIN;
  if(!bin)return t.skip('设置 GLASSBOX_MYSQL_BIN 以启用 MySQL 8 测试');
  using dir=mkdtempDisposableSync(join(tmpdir(),'glassbox readback '));
  const old=process.env.GLASSBOX_DATABASE;
  t.after(()=>{if(old)process.env.GLASSBOX_DATABASE=old});
  delete process.env.GLASSBOX_DATABASE;
  const db=await startMysql(dir.path);
  const url=new URL(db.env.DATABASE_URL);
  const exe=join(bin,process.platform==='win32'?'mysql.exe':'mysql');
  function write(input){
    const result=spawnSync(exe,['--no-defaults','--protocol=TCP','--host=127.0.0.1','--port='+url.port,
      '--user='+url.username,'--batch',url.pathname.slice(1)],{input,encoding:'utf8',windowsHide:true,
      env:{...process.env,MYSQL_PWD:url.password,MYSQL_TEST_LOGIN_FILE:join(dir.path,'unused.login')}});
    assert.equal(result.status,0);
  }
  let reader;
  try{
    write("CREATE TABLE notes(id INT, lang VARCHAR(5), note TEXT, PRIMARY KEY(id,lang)) ENGINE=InnoDB;");
    reader=await mysqlReadback(dir.path,db.env);
    async function change(op,sql,expected){
      await reader.before();
      write(sql);
      const sites=await reader.after([{kind:'sql',op,table:'notes',file:'Source.java',line:25}]);
      assert.equal(sites.length,1);
      assert.doesNotMatch(JSON.stringify(sites),/PRIVATE|[a-f0-9]{64}/);
      const [site]=sites;
      assert.equal(site.line,25);
      assert.deepEqual([site.before,site.after,site.added,site.removed,site.updated],expected);
    }
    await change('INSERT',"INSERT INTO notes VALUES(1,'en','PRIVATE'),(1,'zh',NULL);",[0,2,2,0,0]);
    await change('UPDATE',"UPDATE notes SET note='' WHERE lang='zh';",[2,2,0,0,1]);
    await change('UPDATE',"START TRANSACTION; UPDATE notes SET note='PRIVATE'; ROLLBACK;",[2,2,0,0,0]);
    await reader.before();
    assert.deepEqual(await reader.after([{kind:'sql',op:'DELETE',table:'notes;--'}]),[]);
    await change('DELETE',"DELETE FROM notes WHERE lang='en';",[2,1,0,1,0]);
  }finally{
    await reader?.close();
    await db.close();
  }
});
