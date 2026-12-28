import {createServer} from 'node:net';
import {randomBytes} from 'node:crypto';
import {launch} from '../node-stack/launch.mjs';
import {readFileSync} from 'node:fs';
import {projectSqlPath} from '../../core/project-schema.mjs';

async function reserve(){
  const s=createServer();
  await new Promise((ok,fail)=>s.on('error',fail).listen(0,'127.0.0.1',ok));
  return {port:s.address().port,close:()=>new Promise(ok=>s.close(ok))};
}
export async function startGraph(profile,control,emit,cancelled){
  const stores=new Map(),workers=new Map(),ports=new Map();
  const secret=randomBytes(32).toString('hex');
  const close=async group=>Promise.allSettled([...group.values()].map(w=>w.close()));
  const service={
    close:()=>close(workers),
    flush:id=>Promise.all([...workers.values()].map(w=>w.flush(id)))
  };
  let cache;
  const db={
    async withBlockedWrite(qualified,op,fn){
      const parts=qualified.split('/');
      const store=stores.get(parts[0]);
      if(parts.length!==2||!store?.withBlockedWrite)throw Error('没有可操作的隔离数据服务。');
      return store.withBlockedWrite(parts[1],op,fn);
    },
    async schema(){
      const tables=[];
      for(const [name,store] of stores){
        const result=await store.schema?.();
        for(const table of result?.tables||[]){
          tables.push({...table,name:name+'/'+table.name,columns:table.columns.map(col=>
            col.references?{...col,references:{...col.references,table:name+'/'+col.references.table}}:{...col})});
        }
      }
      return {tables};
    },
    async snapshot(){
      const out={};
      await Promise.all([...stores].map(async ([name,store])=>{
        const rows=await store.snapshot();
        for(const [key,value] of Object.entries(rows))out[name+'/'+key]=value;
      }));
      return out;
    },
    async close(){await close(stores);await cache?.close()}
  };
  try{
    for(const s of profile.services)ports.set(s.name,await reserve());
    const endpoints=profile.services.map(({name,hosts,declaredPort})=>({name,hosts,declaredPort,port:ports.get(name).port}));
    if(profile.redis)cache=await (await import('../redis/database.mjs')).provision();
    for(const s of profile.services.toSorted((a,b)=>Number(a.name===profile.gateway)-Number(b.name===profile.gateway))){
      if(cancelled())throw Error('已取消启动。');
      const {name,engine}=s;
      let store={engine};
      if(engine!=='none'){
        const provider=engine==='mongodb'?await import('../mongo/database.mjs'):await import('../sql/database.mjs');
        store=await provider.provision(engine);
        stores.set(name,store);
      }
      const env={...s.env,JWT_SECRET:secret,JWT_KEY:secret,SECRET:secret,JWT_SECRET_KEY:secret,
        ADMIN_EMAIL:'admin@example.test',ADMIN_PASSWORD:'GlassboxTest123!',DB_PASS:store.password};
      if(cache)Object.assign(env,{REDIS_URL:'redis://127.0.0.1:'+cache.port,REDIS_HOST:'127.0.0.1',REDIS_PORT:String(cache.port)});
      if(engine==='mongodb')Object.assign(env,{MONGO_URI:store.url,MONGO_URL:store.url,MONGODB_URI:store.url,MONGODB_URL:store.url});
      if(engine==='mysql')Object.assign(env,{MYSQL_HOST:store.host,MYSQL_PORT:String(store.port),MYSQL_USER:store.user,MYSQL_PASSWORD:store.password,MYSQL_DATABASE:store.database});
      const {port}=ports.get(name);
      const mesh={name,port,peers:endpoints.filter(p=>p.name!==name),env,redisPort:cache?.port};
      await ports.get(name).close();ports.delete(name);
      try{
        workers.set(name,await launch({...s,sourceRoot:s.runRoot||s.sourceRoot,mesh},{...store,control},(step,token)=>{
          const values={...step.values};
          if(step.place==='数据库'){
            values.引擎=engine;
            if(values.表||values.集合)values.表=name+'/'+(values.表||values.集合);
          }
          emit({...step,file:name+'/'+step.file,values},token);
        }));
        if(s.fixture){
          const file=projectSqlPath(s.sourceRoot,s.fixture);
          const rows=readFileSync(file,'utf8').split(';').map(x=>x.trim()).filter(Boolean);
          if(!rows.length||!rows.every(q=>/^INSERT\s+INTO\s+\w+\s*\([\w,\s]+\)\s*VALUES\s*\(/i.test(q)))
            throw Error('临时数据只接受 INSERT INTO … VALUES。');
          await store.executeFile(file);
        }
      }catch(e){throw Error(name+'：'+e.message)}
    }
    service.port=workers.get(profile.gateway).port;
    return {db,service};
  }catch(e){await close(ports);await service.close();await db.close();throw e}
}
