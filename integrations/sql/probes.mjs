import {randomBytes} from 'node:crypto';
import {sqlSchema} from './metadata.mjs';

const valid=s=>typeof s==='string'&&/^[A-Za-z_][A-Za-z_0-9]{0,63}$/.test(s);
const quote=(e,s)=>e==='mysql'?'\x60'+s.replaceAll('\x60','\x60\x60')+'\x60':'"'+s.replaceAll('"','""')+'"';
const sensitive=/pass|secret|token|credential|auth|cookie|email|credit|card|private|salt|hash|account/i;
const states=new Set(['pending','paid','unpaid','processing','completed','complete','cancelled','canceled','failed','active','inactive','open','closed','draft','approved','rejected','shipped','delivered','refunded','reserved','confirmed','expired','true','false','new','ready','enabled','disabled','todo','inprogress','done','accepted','returned']);
const counterName=/(?:^|_)(?:quantity|qty|stock|count|inventory)(?:$|_)|(?:Quantity|Qty|Stock|Count|Inventory)$/;
const stateName=/(?:^|_)(?:status|state|phase|enabled|active)(?:$|_)|(?:Status|State|Phase|Enabled|Active)$/;
const safeNum=v=>{const n=Number(v);return Number.isFinite(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER?n:null;};

export async function observe(engine,opts,tables,connect,query){
  if(!Array.isArray(tables)||tables.length>100||!tables.every(valid))throw Error('Invalid observation tables');
  const c=await connect(engine,opts), q=(s,p)=>query(c,engine,s,p), id=s=>quote(engine,s);
  try{
    await q(engine==='mysql'?'START TRANSACTION READ ONLY':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const schema=await sqlSchema(engine,q), map=new Map(schema.tables.map(t=>[t.name,t]));
    if(tables.some(t=>!map.has(t)))throw Error('Unknown observation table');
    const out={};
    for(const table of new Set(tables)){
      const t=map.get(table), [r]=await q('SELECT COUNT(*) AS n FROM '+id(table));
      const entry={rows:safeNum(r.n),states:{},links:{},counters:{}};
      if(!Number.isSafeInteger(entry.rows))throw Error('Invalid row count');
      for(const col of t.columns){
        const field=col.name;
        if(!valid(field)||sensitive.test(field))continue;
        if(stateName.test(field)){
          const groups=await q('SELECT '+id(field)+' AS v, COUNT(*) AS n FROM '+id(table)+' GROUP BY '+id(field)+' ORDER BY '+id(field)+' LIMIT 32');
          for(const g of groups){
            const v=typeof g.v==='boolean'?String(g.v):g.v===0||g.v===1?String(!!g.v):typeof g.v==='string'?g.v.toLowerCase():'';
            const label=(g.v===0||g.v===1)?(g.v?'true':'false'):v;
            if(states.has(label)&&Number.isSafeInteger(safeNum(g.n)))entry.states[field+'='+label]=safeNum(g.n);
          }
        }
        if(counterName.test(field)&&/^(?:smallint|integer|int|bigint|tinyint|mediumint|numeric|decimal|real|double|float)/i.test(col.type)){
          const [sum]=await q('SELECT SUM('+id(field)+') AS n FROM '+id(table));
          const n=safeNum(sum.n??0);
          if(n!==null)entry.counters[field]=n;
        }
        const ref=col.references;
        if(ref&&map.get(ref.table)?.columns.some(x=>x.name===ref.column)){
          const [n]=await q('SELECT COUNT(*) AS n FROM '+id(table)+' c WHERE c.'+id(field)+' IS NOT NULL AND EXISTS (SELECT 1 FROM '+id(ref.table)+' p WHERE p.'+id(ref.column)+'=c.'+id(field)+')');
          if(Number.isSafeInteger(safeNum(n.n)))entry.links[field]=safeNum(n.n);
        }
      }
      Object.defineProperty(out,table,{value:entry,enumerable:true,configurable:true,writable:true});
    }
    return out;
  } finally {try{await q('ROLLBACK');}finally{await c.end();}}
}

export async function withBlockedWrite(engine,opts,adminOpts,table,op,fn,connect,query){
  if(!valid(table)||!['INSERT','UPDATE'].includes(op)||typeof fn!=='function')throw Error('Invalid write probe');
  const c=await connect(engine,{...adminOpts,database:opts.database}), q=(s,p)=>query(c,engine,s), id=s=>quote(engine,s);
  const name='gbp_'+randomBytes(10).toString('hex'), cleanup=[];
  try{
    const schema=await sqlSchema(engine,q);
    if(!schema.tables.some(t=>t.name===table))throw Error('Unknown write probe table');
    if(engine==='mysql'){
      await q('CREATE DATABASE '+id(name));
      cleanup.push('DROP DATABASE '+id(name));
      await q('CREATE TABLE '+id(name)+'.hits (n INT NOT NULL) ENGINE=MyISAM');
      await q('CREATE TRIGGER '+id(name)+' BEFORE '+op+' ON '+id(table)+' FOR EACH ROW BEGIN INSERT INTO '+id(name)+'.hits VALUES (1); SIGNAL SQLSTATE \'45000\' SET MESSAGE_TEXT=\'glassbox blocked write\'; END');
      cleanup.push('DROP TRIGGER '+id(name));
    }else{
      await q('CREATE SCHEMA '+id(name));
      cleanup.push('DROP SCHEMA '+id(name)+' CASCADE');
      await q('CREATE SEQUENCE '+id(name)+'.hits');
      await q('CREATE FUNCTION '+id(name)+'.block() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$ BEGIN PERFORM nextval(\''+name+'.hits\'); RAISE EXCEPTION \'glassbox blocked write\'; END $$');
      await q('REVOKE ALL ON FUNCTION '+id(name)+'.block() FROM PUBLIC');
      await q('CREATE TRIGGER '+id(name)+' BEFORE '+op+' ON '+id(table)+' FOR EACH ROW EXECUTE FUNCTION '+id(name)+'.block()');
      cleanup.push('DROP TRIGGER '+id(name)+' ON '+id(table));
    }
    const value=await fn();
    const [r]=await q(engine==='mysql'?'SELECT COUNT(*) AS n FROM '+id(name)+'.hits':'SELECT is_called AS hit FROM '+id(name)+'.hits');
    return {value,hit:engine==='mysql'?Number(r.n)>0:r.hit===true};
  } finally {
    let failure;
    for(const sql of cleanup.reverse())try{await q(sql);}catch(e){failure??=e;}
    try{await c.end();}finally{if(failure)throw failure;}
  }
}
