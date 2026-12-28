import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {on} from 'node:events';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {startMysql} from '../../core/observe-mysql.mjs';

// A small independent Nest service with a fixed-size table, an upsert,
// transaction rollback and an unhandled route. No project-specific selectors.
const app=`
import 'reflect-metadata';
import {NestFactory} from '@nestjs/core';
import {Controller,Module,Get,Put,Req,Res,Injectable} from '@nestjs/common';
import {DataSource} from 'typeorm';

const db=new DataSource({type:'mysql',url:process.env.DATABASE_URL});
async function rows(executor,sql,values=[]){
  return executor.query(sql,values);
}
@Injectable()
class Notes{
  async save(value){
    await db.transaction(async manager=>{
      await rows(manager,
        'UPDATE notes SET note=? WHERE id=1',[value]);
      if(value==='rollback')throw Error('rollback');
    });
  }
}
@Controller('notes')
class Handlers{
  constructor(private readonly notes:Notes){}
  @Put()
  async save(@Req() req,@Res() res){
    await this.notes.save(req.body.value);
    res.cookie('first','one').cookie('second','two').json({ok:true});
  }
  @Get()
  async read(){
    const data=await rows(db,'SELECT id,note FROM notes');
    return {changed:data[0].note!=='empty'};
  }
}
@Module({controllers:[Handlers],providers:[Notes]})
class Root{}
async function start(){
  await db.initialize();
  await db.query('CREATE TABLE notes(id INT PRIMARY KEY,note VARCHAR(40))');
  await db.query("INSERT INTO notes(id,note) VALUES(1,'empty')");
  const app=await NestFactory.create(Root,{logger:false});
  await app.listen(3000);
}
void start();
`;

test('Nest + MySQL：路由和 SQL 实测，UPDATE 表总数相同也能区分更新与回滚',async t=>{
  if(!process.env.GLASSBOX_MYSQL_BIN||!process.env.GLASSBOX_NEST_MODULES)
    return t.skip('设置 GLASSBOX_MYSQL_BIN、GLASSBOX_NEST_MODULES 后运行 Nest 集成');
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox-nest-'));
  const cwd=tmp.path;
  writeFileSync(join(cwd,'server.ts'),app);
  const source=name=>fileURLToPath(new URL('../../core/'+name,import.meta.url));
  const old=process.env.GLASSBOX_DATABASE;
  delete process.env.GLASSBOX_DATABASE;
  const mysql=await startMysql(cwd);
  if(old)process.env.GLASSBOX_DATABASE=old;
  const worker=fork(join(cwd,'server.ts'),[],{cwd,windowsHide:true,
    execArgv:['--enable-source-maps','--no-experimental-strip-types','--require',source('observe-node-hook.cjs'),'--require',source('observe-node-compile.cjs')],
    env:{...process.env,...mysql.env,GLASSBOX_SOURCE_ROOT:cwd,NODE_PATH:process.env.GLASSBOX_NEST_MODULES},
    stdio:['ignore','ignore','inherit','ipc']});
  const replies=on(worker,'message',{signal:AbortSignal.timeout(35000),close:['exit']});
  async function receive(){
    const next=await replies.next();
    if(next.done)throw Error('观察进程已退出');
    return next.value[0];
  }
  let id=0;
  async function send(method,value,path='/notes'){
    const reply=receive();
    worker.send({id:++id,path,method,headers:{'content-type':'application/json'},
      body:value?Buffer.from(JSON.stringify({value})).toString('base64'):''});
    const response=await reply;
    assert.equal(response.id,id);
    assert.ok(!response.error,response.error);
    return response;
  }
  try{
    assert.equal((await receive()).ready,true);
    const initial=await send('GET');
    assert.equal(initial.status,200);
    const rollback=await send('PUT','rollback');
    assert.equal(rollback.status,500);
    const saved=await send('PUT','PRIVATE');
    assert.equal(saved.status,200);
    const get=await send('GET');
    assert.equal(JSON.parse(Buffer.from(get.body,'base64')).changed,true);
    const missing=await send('GET',null,'/unknown');
    assert.ok(!missing.sites.some(s=>s.kind==='route'));
    assert.equal(saved.headers['set-cookie'].split('\n').length,2);
    const mapped=(res,filter,text)=>res.sites.some(s=>filter(s)&&s.file==='server.ts'&&app.split('\n')[s.line-1]?.includes(text));
    assert.ok(mapped(saved,s=>s.kind==='route','async save(@Req()'),JSON.stringify(saved.sites));
    assert.ok(mapped(saved,s=>s.kind==='backend','async save(value)'));
    assert.ok(mapped(saved,s=>s.op==='UPDATE','UPDATE notes SET'));
    assert.ok(mapped(get,s=>s.op==='SELECT','SELECT id,note'));
    assert.ok(saved.sites.some(s=>s.op==='COMMIT'));
    assert.ok(rollback.sites.some(s=>s.op==='ROLLBACK'));
    assert.ok(rollback.sites.some(s=>s.kind==='readback'&&s.updated===0));
    assert.ok(saved.sites.some(s=>s.kind==='readback'&&s.table==='notes'&&s.updated===1&&s.before===1&&s.after===1));
    assert.doesNotMatch(JSON.stringify(saved.sites),/PRIVATE|SET note/);
  }finally{
    worker.kill();
    await mysql.close();
  }
});
