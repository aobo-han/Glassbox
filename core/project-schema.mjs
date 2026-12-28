import {readFileSync,realpathSync,statSync,readdirSync} from 'node:fs';
import {join,relative,sep,isAbsolute} from 'node:path';
import {createRequire} from 'node:module';

const require=createRequire(new URL('../integrations/sql/package.json',import.meta.url));
export function projectSqlPath(root,file){
  if(!root||!file||isAbsolute(file)||file.split(/[\\/]/).some(s=>!s||s.startsWith('.')))throw Error('项目 SQL 路径无效。');
  const base=realpathSync(root),path=realpathSync(join(base,file));
  if(relative(base,path).split(sep).join('/')!==file||!statSync(path).isFile()||statSync(path).size>256*1024)
    throw Error('项目 SQL 超出目录或大小限制。');
  return path;
}
export function discoverProjectSql(root,back){
  const files=[];
  for(const dir of ['', 'database','db','sql']){
    let entries;try{entries=readdirSync(join(root,dir),{withFileTypes:true})}catch{continue}
    for(const e of entries.sort((a,b)=>a.name.localeCompare(b.name))){
      if(!e.isFile()||! /\.sql$/i.test(e.name))continue;
      const file=dir?dir+'/'+e.name:e.name;
      const path=projectSqlPath(root,file);
      if(relative(realpathSync(back),path).split(sep)[0]!=='..')continue;
      if(!tableStatements(readFileSync(path,'utf8')).length)continue;
      files.push(file);
      if(files.length>8)throw Error('项目 SQL 文件超过限制。');
    }
  }
  return files;
}

// Split only outside SQL strings and comments. Preserve source offsets for evidence.
export function tableStatements(sql){
  if(sql.length>256*1024)throw Error('项目 SQL 超出大小限制。');
  // Backslash escapes and nested comments differ across SQL engines.
  // Reject them rather than interpreting a different statement boundary.
  if(sql.includes('\0'))throw Error('项目 SQL 包含无效字符。');
  const parts=[];let start=0,clean='',quote='',comment='';
  for(let i=0;i<sql.length;i++){
    const c=sql[i],n=sql[i+1];
    if(comment){
      if(comment==='block'&&c==='/'&&n==='*')throw Error('项目 SQL 包含嵌套注释。');
      if(comment==='line'&&c==='\n'){comment='';clean+='\n'}
      else if(comment==='block'&&c==='*'&&n==='/'){comment='';clean+='  ';i++}
      else clean+=c==='\n'?'\n':' ';
      continue;
    }
    if(quote){
      if(c==='\\')throw Error('项目 SQL 包含不支持的转义。');
      clean+=c;
      if(c===quote){if(n===quote){clean+=n;i++}else quote=''}
      continue;
    }
    if(c==='\\')throw Error('项目 SQL 包含不支持的转义。');
    if(c==='-'&&n==='-'){comment='line';clean+='  ';i++;continue}
    if(c==='/'&&n==='*'){comment='block';clean+='  ';i++;continue}
    if(c==="'"||c==='"'||c==='\u0060'){quote=c;clean+=c;continue}
    if(c===';'){parts.push({sql:clean,start});clean='';start=i+1;continue}
    clean+=c;
  }
  if(quote||comment==='block')throw Error('项目 SQL 包含未闭合的字符串或注释。');
  if(clean.trim())parts.push({sql:clean,start});
  const allowedCalls=new Set('varchar char character numeric decimal int integer bigint smallint serial bigserial smallserial timestamp time text boolean bool date double precision real float json jsonb uuid bytea enum check in unique primary key foreign references gen_random_uuid now current_timestamp'.split(' '));
  const out=[];
  for(const part of parts){
    const s=part.sql.trim();
    if(!/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[a-z_]\w*\s*\(/i.test(s))continue;
    // Mask quoted values and identifiers before inspecting SQL structure.
    const masked=s.replace(/'(?:''|\\.|[^'\\])*'/g,'0').replace(/"(?:""|[^"])*"|\u0060(?:\u0060\u0060|[^\u0060])*\u0060/g,'quoted_identifier');
    const inspected=masked.replace(/\bON\s+(?:DELETE|UPDATE)\s+(?:CASCADE|RESTRICT|SET\s+(?:NULL|DEFAULT)|NO\s+ACTION)\b/gi,'')
      .replace(/\bON\s+UPDATE\s+CURRENT_TIMESTAMP\b/gi,'');
    if(/\b(?:select|insert|update|delete|drop|alter|execute|copy|call|grant|revoke|truncate|into|as|inherits|partition|tablespace|like|temporary|temp|unlogged|generated|trigger|function|procedure|extension|using|do)\b|[\\$]/i.test(inspected))continue;
    const head=masked.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[a-z_]\w*\s*\(/i);
    let depth=1,end=-1;
    for(let i=head[0].length;i<masked.length;i++){
      if(masked[i]==='(')depth++;
      if(masked[i]===')'&&!--depth){end=i;break}
    }
    if(end<0||masked.slice(end+1).trim())continue;
    const body=masked.slice(head[0].length,end);
    let valid=true;
    for(const m of body.matchAll(/\b([a-z_]\w*)\s*\(/gi)){
      const before=body.slice(0,m.index);
      if(!allowedCalls.has(m[1].toLowerCase())&&!/\breferences\s+$/i.test(before)){valid=false;break}
    }
    if(!valid||out.length>=100)continue;
    out.push({sql:s,start:part.start+part.sql.indexOf(s)});
  }
  return out;
}
export function projectSqlSource(root,file){
  const raw=readFileSync(projectSqlPath(root,file),'utf8');
  const chars=raw.split('').map(c=>c==='\n'?'\n':' ');
  for(const item of tableStatements(raw))for(let i=0;i<item.sql.length;i++)chars[item.start+i]=item.sql[i];
  return chars.join('');
}
export async function applyProjectSql(root,files,db){
  if(files.length>8)throw Error('项目 SQL 文件超过限制。');
  const statements=files.flatMap(f=>tableStatements(readFileSync(projectSqlPath(root,f),'utf8')));
  if(statements.length>100)throw Error('项目建表数量超过限制。');
  if(!statements.length)return;
  const conn=db.engine==='postgresql'?new (require('pg').Client)({connectionString:db.url}):await require('mysql2/promise').createConnection(db.url);
  if(db.engine==='postgresql')await conn.connect();
  try{for(const item of statements)await conn.query(item.sql)}finally{await conn.end()}
}
