import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {rm,writeFile} from 'node:fs/promises';
import {delimiter,isAbsolute,join} from 'node:path';
import {createInterface} from 'node:readline';

const identifier=name=>typeof name==='string'&&/^\w{1,64}$/.test(name);
const quote=name=>'\x60'+name+'\x60';

function mysql(){
  const dirs=process.env.GLASSBOX_MYSQL_BIN?[process.env.GLASSBOX_MYSQL_BIN]:
    (process.env.PATH||'').split(delimiter).map(d=>d.replace(/^"|"$/g,''));
  const name=process.platform==='win32'?'mysql.exe':'mysql';
  const bin=dirs.find(d=>isAbsolute(d)&&existsSync(join(d,name)));
  if(!bin)throw Error('请设置 GLASSBOX_MYSQL_BIN 指向 MySQL 8 的 bin 目录。');
  return join(bin,name);
}

// One persistent client per browser session. A lost connection invalidates a
// consistent snapshot, so do not let the command line client reconnect.
async function client(dir,db,signal){
  signal?.throwIfAborted();
  const {GLASSBOX_MYSQL_PORT:port,GLASSBOX_MYSQL_USER:user,GLASSBOX_MYSQL_PASSWORD:password,
    GLASSBOX_MYSQL_DATABASE:database}=db;
  if(!identifier(user)||!identifier(database)||!/^[0-9a-f]{32}$/.test(password)||!/^\d+$/.test(port))
    throw Error('无效的临时 MySQL 连接。');
  const exe=mysql();
  const config=join(dir,randomUUID()+'.cnf');
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|LANG|TZ)$/i.test(key)));
  env.MYSQL_TEST_LOGIN_FILE=join(dir,'unused.login');
  await writeFile(config,'[client]\npassword='+password+'\n',{mode:0o600,flag:'wx'});
  try{
    const child=spawn(exe,['--defaults-file='+config,'--protocol=TCP','--host=127.0.0.1','--port='+port,
      '--user='+user,'--connect-timeout=3','--local-infile=0','--batch','--unbuffered','--quick',
      '--skip-column-names','--skip-reconnect','--binary-mode','--default-character-set=utf8mb4',database],
      {env,cwd:dir,windowsHide:true,signal,stdio:['pipe','pipe','ignore']});
    let current,ended=false;
    const closed=new Promise(resolve=>child.once('close',()=>{stop();resolve()}));
    function stop(){
      ended=true;
      if(current){
        clearTimeout(current.timer);
        current.reject(Error('MySQL 独立回读失败。'));
        current=null;
      }
      if(!child.killed)child.kill();
    }
    child.on('error',stop);
    child.stdin.on('error',stop);
    createInterface({input:child.stdout,crlfDelay:Infinity}).on('line',line=>{
      if(!current)return;
      if(line===current.marker){
        clearTimeout(current.timer);
        current.resolve(current.rows);
        current=null;
      }else current.rows.push(line);
    });
    function query(sql){
      if(ended||current)throw Error('MySQL 独立回读连接不可用或仍在执行。');
      return new Promise((resolve,reject)=>{
        const marker=randomUUID();
        current={marker,rows:[],resolve,reject,timer:setTimeout(stop,7000)};
        child.stdin.write(sql+";\nSELECT '"+marker+"';\n");
      });
    }
    await query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    return {query,close(){stop();return closed}};
  }finally{await rm(config,{force:true})}
}

// Hash each column independently to disambiguate NULL, empty strings and
// binary separators. No row values or hashes are exposed in the report.
function digest(names){
  const parts=names.map(n=>"COALESCE(SHA2(CAST("+quote(n)+" AS BINARY),256),'N')");
  return "SHA2(CONCAT_WS(':',"+parts.join(',')+"),256)";
}

async function snapshot(query,table){
  const metadata=await query('SELECT c.COLUMN_NAME,c.COLUMN_KEY FROM information_schema.COLUMNS c '+
    'JOIN information_schema.TABLES t USING(TABLE_SCHEMA,TABLE_NAME) '+
    "WHERE c.TABLE_SCHEMA=DATABASE() AND c.TABLE_NAME='"+table+"' AND t.ENGINE='InnoDB' ORDER BY c.ORDINAL_POSITION");
  if(!metadata.length)return;
  const name=quote(table);
  const count=Number((await query('SELECT COUNT(*) FROM '+name))[0]);
  if(!Number.isSafeInteger(count))return;
  const columns=metadata.map(row=>row.split('\t'));
  const names=columns.map(([n])=>n),keys=columns.filter(([,k])=>k==='PRI').map(([n])=>n);
  if(count>2000||!keys.length||!names.every(identifier))return {count};
  const rows=await query('SELECT '+digest(keys)+','+digest(names)+' FROM '+name+' LIMIT 2001');
  if(rows.length!==count||rows.some(row=>!/^([0-9a-f]{64})\t[0-9a-f]{64}$/i.test(row)))return {count};
  const hashes=new Map(rows.map(row=>row.split('\t')));
  return hashes.size===count?{count,hashes}:{count};
}

function compare({file,line,table},prior,next){
  const info={kind:'readback',file,line,table,before:prior.count,after:next.count};
  let label='独立回读 · '+table+'：'+info.before+' → '+info.after+' 行';
  const a=prior.hashes,b=next.hashes;
  if(a&&b){
    info.removed=[...a.keys()].filter(key=>!b.has(key)).length;
    info.added=[...b.keys()].filter(key=>!a.has(key)).length;
    info.updated=[...a.keys()].filter(key=>b.has(key)&&a.get(key)!==b.get(key)).length;
    label+='（新增 '+info.added+'，删除 '+info.removed+'，更新 '+info.updated+'）';
  }
  return {...info,label};
}

export async function mysqlReadback(dir,dbEnv,signal){
  const {query,close}=await client(dir,dbEnv,signal);
  const begin=()=>query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
  return {
    before:begin,
    async after(sites){
      const writes=new Map(),prior=new Map(),results=[];
      for(const site of sites){
        if(site.kind!=='sql'||!identifier(site.table)||!['INSERT','UPDATE','DELETE','REPLACE'].includes(site.op))continue;
        if(writes.has(site.table)||writes.size<12)writes.set(site.table,site);
      }
      try{
        for(const table of writes.keys()){
          const view=await snapshot(query,table);
          if(view)prior.set(table,view);
        }
      }finally{await query('ROLLBACK')}
      if(prior.size){
        await begin();
        try{
          for(const [table,view] of prior){
            const next=await snapshot(query,table);
            if(next)results.push(compare(writes.get(table),view,next));
          }
        }finally{await query('ROLLBACK')}
      }
      return results;
    },
    close
  };
}
