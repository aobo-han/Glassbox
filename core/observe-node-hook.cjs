'use strict';
// Preloaded only in the disposable backend, never in the CLI or editor.
// These guards prevent accidental contact with an existing service. As with
// the ASGI worker they are not an OS sandbox for hostile project code.
const {AsyncLocalStorage}=require('node:async_hooks');
const {createHash,randomUUID}=require('node:crypto');
const {createRequire}=require('node:module');
const {join,relative,resolve,isAbsolute,sep}=require('node:path');
const {fileURLToPath}=require('node:url');
const net=require('node:net'),http=require('node:http');
const appRequire=createRequire(join(process.cwd(),'package.json'));
const sourceRoot=resolve(process.env.GLASSBOX_SOURCE_ROOT);
const db={
  host:'127.0.0.1',port:Number(process.env.GLASSBOX_MYSQL_PORT),
  database:process.env.GLASSBOX_MYSQL_DATABASE,user:process.env.GLASSBOX_MYSQL_USER,
  password:process.env.GLASSBOX_MYSQL_PASSWORD
};
const als=new AsyncLocalStorage(),pending=new Map();
const literals=new Map();
let active;
Error.stackTraceLimit=50;

function blocked(){throw Object.assign(Error('Glassbox blocked external I/O'),{code:'EACCES'})}
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){
  const options=Array.isArray(args[0])?args[0][0]:args[0];
  const port=Number(options?.port??options);
  const host=options?.host??args[1];
  if(host!=='127.0.0.1'||options?.path||!(port>0&&port===db.port))blocked();
  return connect.apply(this,args);
};
const child=require('node:child_process');
for(const method of ['exec','execFile','spawn','fork','execSync','execFileSync','spawnSync'])child[method]=blocked;
require('node:dgram').createSocket=blocked;
require('node:module').syncBuiltinESMExports();

function localFile(filename){
  const name=relative(sourceRoot,filename);
  if(isAbsolute(name)||name.split(sep).some(p=>p.startsWith('.')||p==='node_modules'))return;
  return name.split(sep).join('/');
}

// Insert a hit *inside* the actual method. A matched path for which a guard
// rejected the request is not evidence that the handler was called.
globalThis.__gbNestVisit=ts=>context=>source=>{
  const file=localFile(source.fileName);
  if(!file)return source;
  const f=context.factory;
  function visit(node){
    if(ts.isCallExpression(node)){
      // Index literals by their enclosing call. A shared SQL helper can
      // otherwise point to a forwarding line, or a neighbouring statement.
      for(const arg of node.arguments){
        if(!ts.isStringLiteralLike(arg)||!/^\s*(SELECT|INSERT|REPLACE|UPDATE|DELETE)\s/i.test(arg.text))continue;
        const callLine=source.getLineAndCharacterOfPosition(node.getStart(source)).line+1;
        const line=source.getLineAndCharacterOfPosition(arg.getStart(source)).line+1;
        literals.set(file+':'+callLine+':'+hash(arg.text),{file,line});
      }
    }
    if(!ts.isMethodDeclaration(node)||!node.body||!ts.isIdentifier(node.name)){
      return ts.visitEachChild(node,visit,context);
    }
    const route=ts.getDecorators(node)?.some(d=>{
      const expr=ts.isCallExpression(d.expression)?d.expression.expression:d.expression;
      return /^(?:Get|Post|Put|Patch|Delete|Head|Options|All|Sse)$/.test(expr.name?.text||expr.text);
    });
    const owner=node.parent?.name?.text;
    const label=(owner?owner+'.':'')+node.name.text;
    const line=source.getLineAndCharacterOfPosition(node.name.getStart(source)).line+1;
    const hit=f.createExpressionStatement(f.createCallExpression(
      f.createPropertyAccessExpression(f.createIdentifier('globalThis'),'__gbNestHit'),undefined,
      [f.createStringLiteral(file),f.createNumericLiteral(line),f.createStringLiteral(route?'route':'backend'),
       f.createStringLiteral(label)]));
    const body=ts.visitEachChild(node.body,visit,context);
    return f.updateMethodDeclaration(node,node.modifiers,node.asteriskToken,node.name,node.questionToken,
      node.typeParameters,node.parameters,node.type,f.updateBlock(body,[hit,...body.statements]));
  }
  return ts.visitEachChild(source,visit,context);
};

function add(record,site){
  const key=[site.file,site.line,site.kind,site.label].join(':');
  if(record.done||record.seen.has(key)||record.sites.length>=160&&site.kind!=='readback')return;
  record.seen.add(key);
  record.sites.push(site);
}
globalThis.__gbNestHit=(file,line,kind,name)=>{
  const record=als.getStore()?.record;
  if(!record)return;
  if(kind==='route')record.route={file,line};
  add(record,{file,line,kind,label:(kind==='route'?'路由处理':'调用')+' · '+name});
};

function stack(){
  const frames=[];
  for(const row of new Error().stack.split('\n')){
    const m=row.match(/(?:\(|\s)(file:\/\/\/.*?|[A-Za-z]:[\\/].*?|\/.*?):(\d+):\d+\)?$/);
    if(!m)continue;
    const file=localFile(m[1].startsWith('file:')?fileURLToPath(m[1]):m[1]);
    if(file&&/\.[cm]?[jt]s$/.test(file))frames.push({file,line:Number(m[2])});
  }
  return frames;
}

// Keep the project's call stack across TypeORM and pool await boundaries.
// Preserve synchronous return values, including the driver's Query objects.
function remember(prototype,methods){
  for(const method of methods){
    const original=prototype?.[method];
    if(!original)continue;
    prototype[method]=function(...args){
      const ctx=als.getStore();
      if(!ctx||ctx.frames?.length)return original.apply(this,args);
      return als.run({...ctx,frames:stack()},()=>original.apply(this,args));
    };
  }
}

// mysql2 may have expanded the placeholders. Remove comments and string
// literals first; do not expose the statement, bindings or query results.
function operations(raw){
  if(typeof raw!=='string'||raw.length>8*1024*1024)return [];
  const sql=raw.replace(/'(?:\\.|''|[^'\\])*'|"(?:\\.|""|[^"\\])*"|\/\*[\s\S]*?\*\/|(?:--\s|#)[^\n]*/g,' ')
    .replace(/\x60(\w+)\x60/g,'$1').trim();
  const verb=sql.match(/^(BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK|SELECT|INSERT|UPDATE|REPLACE|DELETE)\b/i)?.[1]?.toUpperCase();
  if(!verb)return [];
  if(verb.startsWith('START'))return [{op:'BEGIN'}];
  if(/^(?:BEGIN|ROLLBACK|COMMIT)$/.test(verb))return [{op:verb}];
  const name=/^(?:INSERT|REPLACE)\s+(?:IGNORE\s+)?(?:INTO\s+)?(?:\w+\.)?(\w+)|^UPDATE\s+(?:IGNORE\s+)?(?:\w+\.)?(\w+)|^DELETE\s+FROM\s+(?:\w+\.)?(\w+)/i.exec(sql);
  if(name)return [{op:verb,table:name[1]||name[2]||name[3],
    upsert:verb==='INSERT'&&/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/i.test(sql)}];
  if(verb!=='SELECT')return [];
  return [...sql.matchAll(/\b(?:FROM|JOIN)\s+(?:\w+\.)?(\w+)\b/ig)].slice(0,12).map(m=>({op:verb,table:m[1]}));
}

function location(frames,raw,fallback){
  const key=hash(raw);
  for(const {file,line} of frames){
    const match=literals.get(file+':'+line+':'+key);
    if(match)return match;
  }
  return frames[0]||fallback;
}

const mysql=appRequire('mysql2');
try{
  const {DataSource,EntityManager}=appRequire('typeorm');
  remember(EntityManager.prototype,['query']);
  remember(DataSource.prototype,['query']);
}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error}
remember(mysql.Pool.prototype,['query','execute']);
const originalCommand=mysql.Connection.prototype.addCommand;
mysql.Connection.prototype.addCommand=function(command){
  const ctx=als.getStore();
  if(ctx&&!ctx.record.done&&['Query','Execute'].includes(command.constructor.name)){
    const {record}=ctx,frames=ctx.frames?.length?ctx.frames:stack();
    const sql=command._queryOptions?.sql??command.sql;
    const ops=operations(sql),at=ops.length?location(frames,sql,record.route):null;
    const success=()=>{
      for(const {op,table,upsert} of ops){
        if(!at)continue;
        add(record,{...at,kind:'sql',label:'MySQL · '+op+(table?' '+table:'')+(upsert?'（重复键时更新）':''),op,table,upsert});
        if(table&&op!=='SELECT'&&record.writes.size<12){
          if(!record.writes.has(table)||op==='UPDATE'||op==='DELETE')record.writes.set(table,at);
        }
      }
    };
    const original=command.onResult;
    if(original){
      command.onResult=function(error,...args){
        if(!error)success();
        return als.run({record},()=>original.call(this,error,...args));
      };
    }else command.once('result',success);
  }
  return originalCommand.call(this,command);
};

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function snapshot(conn,table){
  // Only identifiers obtained from the statement classifier can reach here.
  if(!/^\w{1,64}$/.test(table))return;
  const name=mysql.escapeId(table);
  const [[{n}]]=await conn.query('SELECT COUNT(*) n FROM '+name);
  const count=Number(n);
  if(count>2000)return {count};
  const [rows,fields]=await conn.query('SELECT * FROM '+name+' LIMIT 2001');
  const keys=fields.filter(f=>f.flags&2).map(f=>f.name);
  if(!keys.length||rows.length!==count)return {count};
  const hashes=new Map(rows.map(row=>[hash(keys.map(k=>row[k])),hash(row)]));
  return {count,hashes:hashes.size===count?hashes:undefined};
}
async function readback(conn,record){
  const before=new Map();
  for(const table of record.writes.keys()){
    const prior=await snapshot(conn,table).catch(()=>null);
    if(prior)before.set(table,prior);
  }
  await conn.rollback();
  for(const [table,prior] of before){
    const after=await snapshot(conn,table).catch(()=>null);
    if(!after)continue;
    const info={table,before:prior.count,after:after.count};
    let label='独立回读 · '+table+'：'+info.before+' → '+info.after+' 行';
    const a=prior.hashes,b=after.hashes;
    if(a&&b){
      info.removed=[...a.keys()].filter(k=>!b.has(k)).length;
      info.added=[...b.keys()].filter(k=>!a.has(k)).length;
      info.updated=[...a.keys()].filter(k=>b.has(k)&&b.get(k)!==a.get(k)).length;
      label+='（新增 '+info.added+'，删除 '+info.removed+'，更新 '+info.updated+'）';
    }
    add(record,{...record.writes.get(table),...info,kind:'readback',label});
  }
}

const emit=http.Server.prototype.emit;
http.Server.prototype.emit=function(event,...args){
  if(event!=='request')return emit.call(this,event,...args);
  const [req,res]=args,record=pending.get(req.headers['x-glassbox-request']);
  if(!record){res.writeHead(403);res.end();return true}
  delete req.headers['x-glassbox-request'];
  return als.run({record},()=>emit.call(this,event,...args));
};

function relay(message,key){
  const {method,path,headers,body}=message;
  if(!/^\/(?!\/)/.test(path))throw Error('Invalid request path');
  const bytes=Buffer.from(body||'','base64');
  return new Promise((resolve,reject)=>{
    const request=http.request({
      host:'127.0.0.1',port:active.address().port,path,method,
      headers:{...headers,'x-glassbox-request':key,'content-length':bytes.length,connection:'close'},
      // Only this private IPC bridge may open the loopback HTTP connection.
      createConnection:()=>connect.call(new net.Socket(),active.address().port,'127.0.0.1')
    },res=>{
      const chunks=[];
      let size=0;
      res.on('data',chunk=>{
        if((size+=chunk.length)>8*1024*1024)res.destroy(Error('Response too large'));
        else chunks.push(chunk);
      });
      res.once('error',reject);
      res.once('end',()=>{
        const fields={};
        for(const [name,value] of Object.entries(res.headers)){
          fields[name]=Array.isArray(value)?value.join(name==='set-cookie'?'\n':', '):value;
        }
        resolve({status:res.statusCode,headers:fields,body:Buffer.concat(chunks).toString('base64')});
      });
    });
    request.once('error',reject);
    request.setTimeout(25000,()=>request.destroy(Error('Request timeout')));
    request.end(bytes);
  });
}
async function handle(message){
  const key=randomUUID(),record={sites:[],seen:new Set(),writes:new Map()};
  const observer=await appRequire('mysql2/promise').createConnection({
    ...db,dateStrings:true,supportBigNumbers:true,bigNumberStrings:true
  });
  try{
    // Establish the InnoDB before-image, but only read tables the app
    // successfully mutated. Observer queries are outside request ALS.
    await observer.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await observer.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    pending.set(key,record);
    const response=await relay(message,key);
    await readback(observer,record);
    return {...response,sites:record.sites};
  }finally{
    record.done=true;
    pending.delete(key);
    await observer.end();
  }
}
const listen=net.Server.prototype.listen;
net.Server.prototype.listen=function(...args){
  if(active||!(this instanceof http.Server))blocked();
  active=this;
  this.once('listening',()=>{
    if(!process.send)return;
    let queue=Promise.resolve();
    process.on('message',message=>{
      queue=queue.then(()=>handle(message)).then(
        result=>process.send({id:message.id,...result}),
        error=>process.send({id:message.id,error:/^(?:ER_|E[A-Z])\w+$/.test(error.code)?error.code:'REQUEST_FAILED'})
      );
    });
    process.once('disconnect',()=>process.exit(0));
    process.send({ready:true,port:this.address().port});
  });
  const cb=typeof args.at(-1)==='function'?args.at(-1):undefined;
  return listen.call(this,{host:'127.0.0.1',port:0},cb);
};
