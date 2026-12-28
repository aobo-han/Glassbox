// Only catalog metadata is read. Never return defaults or raw SQL expressions.
const identifier=/^[A-Za-z_][A-Za-z_0-9]{0,63}$/;
const sensitive=/pass|secret|token|credential|auth|cookie|email|credit|card|private|salt|hash|api_?key/i;
const safeName=s=>typeof s==='string'&&identifier.test(s)&&!sensitive.test(s);
const boundedNumber=s=>Number.isFinite(Number(s))&&Math.abs(Number(s))<=Number.MAX_SAFE_INTEGER?Number(s):undefined;

// Recognize only a single identifier compared with a numeric literal.
export function numericCheck(expression) {
  if(typeof expression!=='string'||expression.length>512)return null;
  let s=expression.trim().replace(/^CHECK\s*/i,'').trim();
  for(let i=0;i<4&&s.startsWith('(')&&s.endsWith(')');i++)s=s.slice(1,-1).trim();
  s=s.replace(/\((-?\d+(?:\.\d+)?)\)::(?:numeric|integer|bigint|smallint|real|double precision)\b/gi,'$1');
  const m=/^`?([A-Za-z_][A-Za-z_0-9]{0,63})`?\s*(>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/.exec(s.replaceAll('"',''));
  if(!m||!safeName(m[1]))return null;
  const n=boundedNumber(m[3]);
  return n===undefined?null:{name:m[1],op:m[2],value:n};
}

function comparisons(expr){
  if(typeof expr!=='string'||expr.length>512||/\b(?:not|or|between)\b/i.test(expr))return [];
  if(!/\bAND\b/i.test(expr))return [numericCheck(expr)].filter(Boolean);
  if(/[^\w.\s()<>=`"-]/.test(expr))return [];
  const terms=expr.replace(/[()]/g,' ').split(/\bAND\b/i).map(numericCheck);
  return terms.every(Boolean)?terms:[];
}
function enumCheck(expression){
  if(typeof expression!=='string'||expression.length>512)return null;
  let s=expression.trim().replace(/^CHECK\s*/i,'').trim();
  for(let i=0;i<4&&s.startsWith('(')&&s.endsWith(')');i++)s=s.slice(1,-1).trim();
  // PostgreSQL normalizes IN to a typed = ANY (ARRAY[...]).
  const pg=s.replace(/::(?:character varying|text|varchar)(?:\[\])?/gi,'').replace(/[()]/g,'');
  const m=/^[`"]?([A-Za-z_][A-Za-z_0-9]{0,63})[`"]?\s+IN\s*\(\s*((?:'[A-Za-z_]+'\s*,\s*)*'[A-Za-z_]+')\s*\)$/i.exec(s)||
    /^(\w+)\s*=\s*ANY\s*ARRAY\[\s*((?:'[A-Za-z_]+'\s*,\s*)*'[A-Za-z_]+')\s*\]$/i.exec(pg);
  if(!m||!safeName(m[1]))return null;
  const values=[...m[2].matchAll(/'([A-Za-z_]+)'/g)].map(x=>x[1]);
  return values.length>=2&&values.length<=16&&values.every(v=>v.length<=24&&safeName(v))?{name:m[1],values}:null;
}

export async function sqlSchema(engine,query) {
  const mysql=engine==='mysql';
  const columns=await query(mysql?
    `SELECT c.TABLE_NAME AS tbl,c.COLUMN_NAME AS col,c.DATA_TYPE AS typ,c.IS_NULLABLE AS nullable,c.CHARACTER_MAXIMUM_LENGTH AS maxlen
     FROM information_schema.columns c JOIN information_schema.tables t ON t.TABLE_SCHEMA=c.TABLE_SCHEMA AND t.TABLE_NAME=c.TABLE_NAME
     WHERE c.TABLE_SCHEMA=DATABASE() AND t.TABLE_TYPE='BASE TABLE' ORDER BY c.TABLE_NAME,c.ORDINAL_POSITION LIMIT 2048`:
    `SELECT c.table_name AS tbl,c.column_name AS col,c.data_type AS typ,c.is_nullable AS nullable,c.character_maximum_length AS maxlen
     FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name
     WHERE c.table_schema='public' AND t.table_type='BASE TABLE' ORDER BY c.table_name,c.ordinal_position LIMIT 2048`);
  const tables=new Map();
  for(const r of columns){
    if(!safeName(r.tbl)||!safeName(r.col)||typeof r.typ!=='string'||!/^[a-z_ ]{1,40}$/i.test(r.typ))continue;
    if(!tables.has(r.tbl)){if(tables.size>=100)continue;tables.set(r.tbl,{name:r.tbl,columns:[]});}
    const t=tables.get(r.tbl);
    if(t.columns.length>=64)continue;
    const col={name:r.col,type:r.typ.toLowerCase(),nullable:r.nullable==='YES'};
    const len=Number(r.maxlen);
    if(r.maxlen!=null&&Number.isSafeInteger(len)&&len>0&&len<=1000000)col.maxLength=len;
    t.columns.push(col);
  }
  const constraints=await query(mysql?
    `SELECT k.TABLE_NAME AS tbl,k.COLUMN_NAME AS col,k.CONSTRAINT_NAME AS kind,
      k.REFERENCED_TABLE_NAME AS ref_tbl,k.REFERENCED_COLUMN_NAME AS ref_col
     FROM information_schema.key_column_usage k
     JOIN (SELECT TABLE_NAME,CONSTRAINT_NAME FROM information_schema.key_column_usage
       WHERE TABLE_SCHEMA=DATABASE() GROUP BY TABLE_NAME,CONSTRAINT_NAME HAVING COUNT(*)=1) one_key
       ON one_key.TABLE_NAME=k.TABLE_NAME AND one_key.CONSTRAINT_NAME=k.CONSTRAINT_NAME
     WHERE k.TABLE_SCHEMA=DATABASE() ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME LIMIT 2048`:
    `SELECT t.relname AS tbl,a.attname AS col,c.contype AS kind,rt.relname AS ref_tbl,ra.attname AS ref_col
     FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace ns ON ns.oid=t.relnamespace
     JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=c.conkey[1]
     LEFT JOIN pg_class rt ON rt.oid=c.confrelid
     LEFT JOIN pg_attribute ra ON ra.attrelid=rt.oid AND ra.attnum=c.confkey[1]
     WHERE ns.nspname='public' AND c.contype IN ('p','u','f') AND cardinality(c.conkey)=1
     AND (c.contype<>'f' OR (cardinality(c.confkey)=1 AND rt.relnamespace=ns.oid))
     ORDER BY t.relname,c.conname LIMIT 2048`);
  for(const r of constraints){
    const col=tables.get(r.tbl)?.columns.find(c=>c.name===r.col);
    if(!col)continue;
    if(['PRIMARY','p'].includes(r.kind)){col.primary=true;col.unique=true;}
    else if(['u'].includes(r.kind)||mysql&&!r.ref_tbl)col.unique=true;
    else if(safeName(r.ref_tbl)&&safeName(r.ref_col)&&tables.get(r.ref_tbl)?.columns.some(c=>c.name===r.ref_col))
      col.references={table:r.ref_tbl,column:r.ref_col};
  }
  const checks=await query(mysql?
    `SELECT tc.TABLE_NAME AS tbl,cc.CHECK_CLAUSE AS expr FROM information_schema.table_constraints tc
     JOIN information_schema.check_constraints cc ON cc.CONSTRAINT_SCHEMA=tc.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME=tc.CONSTRAINT_NAME
     WHERE tc.TABLE_SCHEMA=DATABASE() AND tc.CONSTRAINT_TYPE='CHECK' ORDER BY tc.TABLE_NAME LIMIT 512`:
    `SELECT t.relname AS tbl,pg_get_expr(c.conbin,c.conrelid) AS expr FROM pg_constraint c
     JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
     WHERE n.nspname='public' AND c.contype='c' ORDER BY t.relname LIMIT 512`);
  for(const r of checks){
    const enumeration=enumCheck(r.expr);
    if(enumeration){
      const col=tables.get(r.tbl)?.columns.find(c=>c.name===enumeration.name);
      if(col)col.values=enumeration.values;
      continue;
    }
    const t=tables.get(r.tbl);
    for(const {name,op,value} of comparisons(r.expr)){
      const col=t?.columns.find(c=>c.name===name);
      if(!col)continue;
      (t.checks??=[]).push(`${col.name} ${op} ${value}`);
      if(op==='>=')col.min=col.min===undefined?value:Math.max(col.min,value);
      if(op==='<=')col.max=col.max===undefined?value:Math.min(col.max,value);
    }
  }
  return {tables:[...tables.values()]};
}
