import pg from 'pg';
import mysql from 'mysql2/promise';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import {sqlSchema} from './metadata.mjs';
import {observe, withBlockedWrite} from './probes.mjs';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../.workbench/engines/', import.meta.url));
const pgBin = fileURLToPath(new URL('./node_modules/@embedded-postgres/windows-x64/native/bin/', import.meta.url));
const mysqlBase = path.join(root, 'temp/mysqlmsn/binaries/8.4.6/mysql');
const engines = new Map();
const children = new Set();
const exitCleanups = new Set();
process.once('exit',()=>{
  for(const child of children) try{child.kill();}catch{}
  for(const fn of exitCleanups) try{fn();}catch{}
});
const token = () => randomBytes(12).toString('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function spawnWait(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, opts);
    p.once('error', reject);
    p.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(Error(`${path.basename(cmd)} exited with ${code ?? signal}`));
    });
  });
}
async function freePort() {
  const s = createServer();
  await new Promise((r,j) => s.once('error',j).listen(0,'127.0.0.1',r));
  const port = s.address().port;
  await new Promise(r => s.close(r));
  return port;
}
function connect(engine, opts) {
  if (engine === 'mysql') return mysql.createConnection({...opts, multipleStatements:true});
  const c = new pg.Client(opts);
  return c.connect().then(() => c);
}
async function query(c, engine, sql, params = []) {
  const r = await c.query(sql, params);
  return engine === 'mysql' ? r[0] : r.rows;
}
const ident = (e, s) => e === 'mysql' ? '`' + s.replaceAll('`','``') + '`' : '"' + s.replaceAll('"','""') + '"';
async function start(engine) {
  if (process.platform !== 'win32') throw Error('Portable SQL runtime currently requires Windows x64');
  const dir = path.join(root, 'runs', engine + '-' + token());
  await fs.mkdir(dir, {recursive:true});
  const data = path.join(dir,'data'), password = token(), port = await freePort();
  const user = engine === 'mysql' ? 'root' : 'gb_admin';
  let child, pgStarted = false, pgCleanup = null;
  try {
    if (engine === 'postgresql') {
      const pw = path.join(dir,'pw');
      const pgLog = path.join(dir,'postgres.log');
      await fs.writeFile(pw,password+'\n');
      try {
        await exec(path.join(pgBin,'initdb.exe'), ['-D',data,'-U',user,'--auth=scram-sha-256','--pwfile',pw,'-E','UTF8','--no-locale'], {windowsHide:true});
      } finally { await fs.rm(pw,{force:true}); }
      // Use pg_ctl.exe on Windows so elevated accounts (e.g. GitHub Actions runneradmin)
      // drop Administrator privileges via CreateRestrictedProcess before launching postgres.exe.
      try {
        await spawnWait(path.join(pgBin,'pg_ctl.exe'), [
          'start','-D',data,'-l',pgLog,'-o',`-h 127.0.0.1 -p ${port}`,'-w','-t','30'
        ], {windowsHide:true,stdio:'ignore'});
        pgStarted = true;
      } catch (startErr) {
        const logTail = await fs.readFile(pgLog,'utf8').then(t=>t.trim().slice(-600)).catch(()=>'');
        throw Error('SQL engine failed to start: ' + startErr.message + (logTail ? '\n' + logTail : ''));
      }
      const pidText = await fs.readFile(path.join(data,'postmaster.pid'),'utf8').catch(()=>'');
      const pgPid = Number.parseInt(pidText.split(/\r?\n/)[0] || '', 10);
      if (Number.isInteger(pgPid) && pgPid > 0) {
        pgCleanup = () => { try { process.kill(pgPid); } catch {} };
        exitCleanups.add(pgCleanup);
      }
    } else {
      const exe = path.join(mysqlBase,'bin/mysqld.exe');
      await fs.access(exe).catch(() => {throw Error('Run integrations/sql/install.ps1 to download MySQL first');});
      await exec(exe,['--no-defaults','--initialize-insecure','--basedir='+mysqlBase,'--datadir='+data],{windowsHide:true});
      const init = path.join(dir,'init.sql');
      await fs.writeFile(init,"ALTER USER 'root'@'localhost' IDENTIFIED BY '"+password+"';\n");
      child = spawn(exe,['--no-defaults','--basedir='+mysqlBase,'--datadir='+data,'--bind-address=127.0.0.1','--port='+port,'--mysqlx=0','--skip-log-bin','--init-file='+init],{windowsHide:true,stdio:'ignore'});
      children.add(child);
      child.once('exit',()=>children.delete(child));
      child.on('error',()=>children.delete(child));
    }
    const adminOpts = {host:'127.0.0.1',port,user,password, database:engine === 'mysql' ? 'mysql' : 'postgres'};
    let admin, last;
    for (let i=0;i<150;i++) {
      try { admin = await connect(engine,adminOpts); break; }
      catch(e) { last=e; if (child && child.exitCode !== null) break; await sleep(200); }
    }
    if (!admin) throw Error('SQL engine failed to start: '+last);
    if (engine === 'mysql') await fs.rm(path.join(dir,'init.sql'),{force:true});
    await admin.end();
    const stop = async () => {
      if (pgCleanup) exitCleanups.delete(pgCleanup);
      if (engine === 'postgresql') {
        await exec(path.join(pgBin,'pg_ctl.exe'),['-D',data,'-m','fast','stop'],{windowsHide:true}).catch(()=>{if(pgCleanup)pgCleanup();});
      } else {
        const c = await connect(engine,adminOpts).catch(()=>null);
        if (c) { await query(c,engine,'SHUTDOWN').catch(()=>{}); await c.end().catch(()=>{}); }
        else child.kill();
      }
      await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:250}).catch(()=>{});
    };
    return {adminOpts, child, stop};
  } catch(e) {
    if (pgCleanup) { exitCleanups.delete(pgCleanup); pgCleanup(); }
    if (pgStarted) await exec(path.join(pgBin,'pg_ctl.exe'),['-D',data,'-m','immediate','stop'],{windowsHide:true}).catch(()=>{});
    if (child) child.kill();
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:250}).catch(()=>{});
    throw e;
  }
}
async function acquire(engine) {
  let entry=engines.get(engine);
  if (!entry) {
    entry={refs:0};
    entry.promise=start(engine).catch(e=>{engines.delete(engine);throw e;});
    engines.set(engine,entry);
  }
  clearTimeout(entry.timer);
  entry.refs++;
  try { return [entry,await entry.promise]; }
  catch(e) { entry.refs--; throw e; }
}
function release(engine, entry) {
  if (--entry.refs === 0) {
    entry.timer=setTimeout(async()=>{
      if (entry.refs || engines.get(engine)!==entry) return;
      engines.delete(engine);
      await (await entry.promise).stop();
    }, 1500);
    entry.timer.unref();
  }
}
const valid = s => typeof s === 'string' && /^[A-Za-z_][A-Za-z_0-9]{0,63}$/.test(s);
// Keep relationship counts outside the enumerable snapshot. Row and field keys
// remain unchanged for replay comparisons and JSON responses.
import {foreignCounts} from './relationships.mjs';
async function foreignKeys(c,engine) {
  const rows=await query(c,engine,engine==='mysql'
    ? `SELECT k.TABLE_NAME AS tbl,k.COLUMN_NAME AS col,k.REFERENCED_TABLE_NAME AS ref_tbl,k.REFERENCED_COLUMN_NAME AS ref_col
       FROM information_schema.key_column_usage k
       JOIN (SELECT TABLE_NAME,CONSTRAINT_NAME FROM information_schema.key_column_usage
         WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL
         GROUP BY TABLE_NAME,CONSTRAINT_NAME HAVING COUNT(*)=1) one_key
       ON one_key.TABLE_NAME=k.TABLE_NAME AND one_key.CONSTRAINT_NAME=k.CONSTRAINT_NAME
       WHERE k.TABLE_SCHEMA=DATABASE() AND k.REFERENCED_TABLE_SCHEMA=DATABASE()
       ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME LIMIT 128`
    : `SELECT t.relname AS tbl,a.attname AS col,rt.relname AS ref_tbl,ra.attname AS ref_col
       FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
       JOIN pg_namespace ns ON ns.oid=t.relnamespace
       JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=c.conkey[1]
       JOIN pg_class rt ON rt.oid=c.confrelid
       JOIN pg_attribute ra ON ra.attrelid=rt.oid AND ra.attnum=c.confkey[1]
       WHERE ns.nspname='public' AND rt.relnamespace=ns.oid AND c.contype='f'
       AND cardinality(c.conkey)=1 AND cardinality(c.confkey)=1
       ORDER BY t.relname,c.conname LIMIT 128`);
  return rows.filter(r=>[r.tbl,r.col,r.ref_tbl,r.ref_col].every(valid)&&
    !/pass|secret|token|credential|auth|cookie|email|credit|card|private|salt|hash|api_?key/i.test(r.col+' '+r.ref_col))
    .slice(0,32);
}
function number(v) {
  if (typeof v === 'string' && /^-?\d+$/.test(v)) {
    const n=Number(v); if(Number.isSafeInteger(n)) return n;
  }
  return v;
}
// Detect only bounded numeric counters, never arbitrary row contents. Schema
// metadata is cached per temporary database, not across sessions or replays.
async function counters(c,engine) {
  const columns=await query(c,engine,engine==='mysql'
    ? "SELECT TABLE_NAME AS tbl,COLUMN_NAME AS col,COLUMN_KEY='PRI' AS pk FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,ORDINAL_POSITION"
    : "SELECT t.relname AS tbl,a.attname AS col,COALESCE(a.attnum=ANY(i.indkey),false) AS pk FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=t.oid LEFT JOIN pg_index i ON i.indrelid=t.oid AND i.indisprimary WHERE n.nspname='public' AND t.relkind='r' AND a.attnum>0 AND NOT a.attisdropped ORDER BY t.relname,a.attnum");
  const fields=[];
  for(const {tbl:table,col:field} of columns){
    if(!/(?:^|_)(?:quantity|qty|stock|count)$|(?:Quantity|Stock|Count)$/.test(field)||/pass|secret|token|auth|login|email|credit|card|account/i.test(table+' '+field))continue;
    const keys=columns.filter(x=>x.tbl===table&&x.pk);
    if(keys.length===1)fields.push({table,key:keys[0].col,field});
    if(fields.length>=8)break;
  }
  return fields;
}
async function snapshot(engine, opts, watch, meta) {
  const c=await connect(engine,opts);
  try {
    await query(c,engine,engine==='mysql'?'START TRANSACTION READ ONLY':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const rows=await query(c,engine,engine==='mysql'
      ? "SELECT TABLE_NAME AS name FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME LIMIT 100"
      : "SELECT tablename AS name FROM pg_tables WHERE schemaname='public' ORDER BY tablename LIMIT 100");
    const out={};
    for(const {name} of rows) {
      if(!valid(name)) continue;
      const [r]=await query(c,engine,'SELECT COUNT(*) AS n FROM '+ident(engine,name));
      out[name]=number(r.n);
    }
    if(!watch.length&&rows.length)meta.fields??=await counters(c,engine);
    for(const {table,key,field,enum:allowed=[]} of (meta.fields||watch).slice(0,8)) {
      if(!valid(table)||!valid(key)||!valid(field)||!(table in out)||/password|secret|cookie|token|email|credential/i.test(field)) continue;
      const cols=await query(c,engine,engine==='mysql'
        ? 'SELECT COLUMN_NAME AS name FROM information_schema.key_column_usage WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND CONSTRAINT_NAME=\'PRIMARY\' ORDER BY ORDINAL_POSITION'
        : "SELECT a.attname AS name FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid=to_regclass(quote_ident($1)) AND i.indisprimary ORDER BY a.attnum", [table]);
      if(cols.length!==1||cols[0].name!==key) continue;
      try {
        const rs=await query(c,engine,'SELECT '+ident(engine,key)+' AS k, '+ident(engine,field)+' AS v FROM '+ident(engine,table)+' ORDER BY '+ident(engine,key)+' LIMIT 128');
        for(const r of rs) {
          const k=number(r.k), v=number(r.v);
          if(Number.isSafeInteger(k) && (Number.isSafeInteger(v) || typeof v==='string' && v.length<=32 && allowed.includes(v))) out[`${table}[${k}].${field}`]=v;
        }
      } catch(e) { if(!['42703','ER_BAD_FIELD_ERROR'].includes(e.code)) throw e; }
    }
    if(rows.length)meta.foreign??=await foreignKeys(c,engine);
    const related=new Map();
    for(const {tbl,col,ref_tbl,ref_col} of meta.foreign||[]) {
      if(!Object.hasOwn(out,tbl)||!Object.hasOwn(out,ref_tbl))continue;
      const child=ident(engine,col),parent=ident(engine,ref_col);
      const [r]=await query(c,engine,'SELECT COUNT(*) AS n FROM '+ident(engine,tbl)+' c WHERE c.'+child+
        ' IS NOT NULL AND EXISTS (SELECT 1 FROM '+ident(engine,ref_tbl)+' p WHERE p.'+parent+'=c.'+child+')');
      const n=number(r.n);
      if(!Number.isSafeInteger(n)||n<0)continue;
      if(!related.has(tbl))related.set(tbl,[]);
      related.get(tbl).push({field:col,parent:ref_tbl,count:n});
    }
    foreignCounts.set(out,related);
    return out;
  } finally {
    try{await query(c,engine,'ROLLBACK')}finally{await c.end()}
  }
}
export async function provision(engine, watch=[]) {
  if(!['postgresql','mysql'].includes(engine)) throw Error('Unsupported SQL engine');
  const [entry, runtime]=await acquire(engine);
  const database='gb'+token(), user='u_'+token().slice(0,20), password=token();
  const adminOpts=runtime.adminOpts;
  const c=await connect(engine,adminOpts).catch(e=>{release(engine,entry);throw e;});
  let madeUser=false, madeDb=false;
  const q=(sql,params)=>query(c,engine,sql,params);
  async function drop(conn) {
    const run=(sql)=>query(conn,engine,sql);
    if(madeDb) {
      if(engine==='postgresql') await run('DROP DATABASE '+ident(engine,database)+' WITH (FORCE)');
      else await run('DROP DATABASE '+ident(engine,database));
      madeDb=false;
    }
    if(madeUser) {
      await run('DROP '+(engine==='mysql' ? "USER '"+user+"'@'localhost'" : 'ROLE '+ident(engine,user)));
      madeUser=false;
    }
  }
  try {
    if(engine==='mysql') {
      await q("CREATE USER '"+user+"'@'localhost' IDENTIFIED BY '"+password+"'"); madeUser=true;
      await q('CREATE DATABASE '+ident(engine,database)+' CHARACTER SET utf8mb4'); madeDb=true;
      await q('GRANT ALL PRIVILEGES ON '+ident(engine,database)+".* TO '"+user+"'@'localhost'");
    } else {
      await q('CREATE ROLE '+ident(engine,user)+" LOGIN PASSWORD '"+password+"'"); madeUser=true;
      await q('CREATE DATABASE '+ident(engine,database)+' OWNER '+ident(engine,user)); madeDb=true;
      await q('REVOKE CONNECT ON DATABASE '+ident(engine,database)+' FROM PUBLIC');
    }
  } catch(e) {
    try {await drop(c);} finally {await c.end();release(engine,entry);}
    throw e;
  }
  await c.end();
  const opts={host:'127.0.0.1',port:adminOpts.port,user,password,database};
  const url=(engine==='postgresql'?'postgresql':'mysql')+'://'+user+':'+password+'@127.0.0.1:'+opts.port+'/'+database;
  let closing;
  const meta={};
  return {...opts,url,engine,
    observe:tables=>observe(engine,opts,tables,connect,query),
    withBlockedWrite:(table,op,fn)=>withBlockedWrite(engine,opts,adminOpts,table,op,fn,connect,query),
    async schema(){
      const conn=await connect(engine,opts);
      try{return await sqlSchema(engine,(sql,params)=>query(conn,engine,sql,params));}
      finally{await conn.end();}
    },
    snapshot:()=>snapshot(engine,opts,watch,meta),
    async executeFile(file) {
      const sql=await fs.readFile(file,'utf8'), conn=await connect(engine,opts);
      try { await query(conn,engine,sql); } finally { await conn.end(); }
    },
    close() {
      if(!closing) closing=(async()=>{
        const conn=await connect(engine,adminOpts);
        try {await drop(conn);} finally {await conn.end();release(engine,entry);}
      })();
      return closing;
    }
  };
}
