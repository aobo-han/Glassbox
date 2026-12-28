// Generate the local test database input only. Leave the upstream tree tracked
// files intact and never put connection settings or credentials in a report.
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

const root=new URL('../../.workbench/cycle-inventory/',import.meta.url);
const bcrypt=createRequire(new URL('backend/package.json',root))('bcryptjs');
const page=await readFile(new URL('frontend/src/pages/Login.jsx',root),'utf8');
const sample=page.match(/Demo Credentials[\s\S]*?<\/strong>\s*\w+ \/ ([\w!-]+)<\/span>/);
assert(sample,'expected the published demo login');
const hash=await bcrypt.hash(sample[1],10);
const upstream=await readFile(new URL('database/schema.sql',root),'utf8');
let users=0;
const sql=upstream.replace(/CREATE DATABASE IF NOT EXISTS inventory_management;\s*USE inventory_management;/,'')
  .replace(/email V0=-\s*ARCHAR\(100\)/,'email VARCHAR(100)')
  .replace("status ENUM('Pending', 'Completed', 'Cancelled') DEFAULT 'Pending'","status VARCHAR(20) DEFAULT 'pending'")
  .replace("type ENUM('IN', 'OUT')","type ENUM('stock_in', 'stock_out')")
  .replace(/'[$]2[aby][$][^']+'/g,()=>{users++;return "'"+hash+"'"});
assert.equal(users,2);
assert(!/V0=-|CREATE DATABASE|USE inventory_management/i.test(sql));
const output=new URL('backend/glassbox-schema.sql',root);
if(process.argv.includes('--check')){
  const actual=await readFile(output,'utf8');
  const normalized=s=>s.replace(/'[$]2[aby][$][^']+'/g,"'demo'").replace(/\s+/g,' ').trim();
  assert(normalized(sql)===normalized(actual),'local schema differs from the documented fixture');
}else{
  await writeFile(output,sql,{flag:'wx'});
  await writeFile(new URL('glassbox.live.json',root),JSON.stringify({schemaFiles:['glassbox-schema.sql']}),{flag:'wx'});
}
