import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {randomBytes} from 'node:crypto';
import {delimiter,dirname,extname,isAbsolute,join} from 'node:path';
import {createReadStream,existsSync} from 'node:fs';
import {mkdir,rm,writeFile} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {setTimeout as wait} from 'node:timers/promises';

const host='127.0.0.1';
const token=()=>randomBytes(16).toString('hex');

function locate(){
  const name=process.platform==='win32'?'mysql.exe':'mysql';
  const server=process.platform==='win32'?'mysqld.exe':'mysqld';
  const bins=process.env.GLASSBOX_MYSQL_BIN?[process.env.GLASSBOX_MYSQL_BIN]:
    (process.env.PATH||'').split(delimiter).map(d=>d.replace(/^"|"$/g,''));
  const bin=bins.find(d=>isAbsolute(d)&&existsSync(join(d,name))&&existsSync(join(d,server)));
  if(!bin)throw Error('请设置 GLASSBOX_MYSQL_BIN 为包含 mysqld 和 mysql 的 MySQL 8 bin 目录。');
  return {mysql:join(bin,name),mysqld:join(bin,server),base:dirname(bin)};
}

async function freePort(){
  const server=createServer();
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,host,resolve));
  const port=String(server.address().port);
  await new Promise(resolve=>server.close(resolve));
  return port;
}

// Only run the selected MySQL installation. Never accept a server URL or
// reuse an ambient account, option file, login path or existing data directory.
export async function startMysql(dir,signal){
  signal?.throwIfAborted();
  const seed=process.env.GLASSBOX_DATABASE;
  if(seed&&extname(seed).toLowerCase()!=='.sql')throw Error('GLASSBOX_DATABASE 需要指向 MySQL 的 .sql 测试数据文件。');
  const {mysql,mysqld,base}=locate();
  const temp=join(dir,'mysql'),data=join(temp,'data'),init=join(temp,'init.sql');
  await mkdir(temp,{mode:0o700});
  const options=['--no-defaults','--basedir='+base,'--datadir='+data,'--skip-log-bin','--innodb-buffer-pool-size=32M'];
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|LANG|TZ)$/i.test(key)));
  env.MYSQL_TEST_LOGIN_FILE=join(temp,'unused.login');
  const active=new Set();
  function run(exe,args,stdio='ignore',timeout){
    signal?.throwIfAborted();
    const child=spawn(exe,args,{cwd:temp,env,windowsHide:true,stdio,timeout});
    active.add(child);
    child.done=new Promise(resolve=>{
      child.on('error',()=>resolve(false));
      child.once('close',code=>{active.delete(child);resolve(code===0)});
    });
    return child;
  }
  const kill=()=>{for(const child of active)child.kill()};
  process.once('exit',kill);
  signal?.addEventListener('abort',kill,{once:true});

  const user='gb'+token().slice(0,12),database=user+'_test';
  const password=token(),admin=token();
  let port,server,closing;
  async function query(root,source){
    const account=root?'root':user,credentials=join(temp,account+'.cnf');
    await writeFile(credentials,'[client]\npassword='+(root?admin:password)+'\n',{mode:0o600});
    try{
      const args=['--defaults-file='+credentials,'--protocol=TCP','--host='+host,'--port='+port,'--user='+account,
        '--connect-timeout=2','--batch','--binary-mode','--local-infile=0','--default-character-set=utf8mb4'];
      if(!root)args.push(database);
      const child=run(mysql,args,['pipe','ignore','ignore'],root?1800:30000);
      try{await pipeline(source,child.stdin)}catch{child.kill();return false}
      return await child.done;
    }finally{await rm(credentials,{force:true})}
  }

  async function stop(){
    try{
      if(server&&active.has(server)&&!signal?.aborted){
        await query(true,['SHUTDOWN;\n']).catch(()=>false);
        await Promise.race([server.done,wait(1100,undefined,{ref:false})]);
      }
    }finally{
      kill();
      await Promise.all([...active].map(c=>c.done));
      process.removeListener('exit',kill);
      signal?.removeEventListener('abort',kill);
    }
  }
  try{
    const check=run(mysqld,['--no-defaults','--version'],['ignore','pipe','ignore'],5000);
    let version='';
    check.stdout.on('data',part=>{version+=part});
    if(!await check.done||!/\bVer 8\./.test(version))throw Error('请使用 MySQL 8 的 mysqld 和 mysql。');
    if(!await run(mysqld,[...options,'--initialize-insecure'],'ignore',60000).done)
      throw Error('MySQL 临时数据目录初始化失败，请检查可用空间与运行库。');

    port=await freePort();
    const account="'"+user+"'@'127.0.0.1'";
    const setup=[
      "ALTER USER 'root'@'localhost' IDENTIFIED BY '"+admin+"';",
      "CREATE DATABASE "+database+" CHARACTER SET utf8mb4;",
      "CREATE USER "+account+" IDENTIFIED BY '"+password+"';",
      "GRANT ALL ON `"+database.replace('_','\\_')+"`.* TO "+account+";"
    ];
    await writeFile(init,setup.join('\n')+'\n',{mode:0o600});
    server=run(mysqld,[...options,...process.platform==='win32'?['--no-monitor']:[],
      '--bind-address='+host,'--port='+port,'--mysqlx=0','--local-infile=0',
      '--secure-file-priv=NULL','--init-file='+init,'--console'],['ignore','ignore','pipe']);
    // Wait for OUR server to bind the requested port before sending anything.
    const ready=new Promise(resolve=>{
      let log='';
      server.stderr.on('data',part=>{
        log=(log+part).slice(-3000);
        if(/ready for connections/i.test(log))resolve(true);
      });
    });
    const started=await Promise.race([ready,server.done.then(()=>false),wait(30000,false,{ref:false})]);
    if(!started)throw Error('MySQL 临时服务未就绪，请检查 MySQL 8 安装。');
    await rm(init,{force:true});
    if(!await query(false,['SELECT 1;\n']))throw Error('MySQL 临时账号无法连接测试库。');
    if(seed&&!await query(false,createReadStream(seed)))throw Error('导入 .sql 失败，请使用仅包含当前测试库的表结构和数据的文件。');
    signal?.throwIfAborted();
    return {
      env:{GLASSBOX_MYSQL_PORT:port,GLASSBOX_MYSQL_USER:user,GLASSBOX_MYSQL_PASSWORD:password,
        GLASSBOX_MYSQL_DATABASE:database,DATABASE_URL:'mysql://'+user+':'+password+'@'+host+':'+port+'/'+database},
      close:()=>closing??=stop()
    };
  }catch(error){
    await stop();
    throw error;
  }
}
