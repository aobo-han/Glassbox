import {cases as game} from './game.mjs';
import {cases as login} from './login.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {version} from '../core/sample.mjs';
const stamp=new Date().toISOString(),root=new URL('../reports/',import.meta.url);
mkdirSync(root,{recursive:true});
const file=new URL('round-'+stamp.replace(/[:.]/g,'-')+'.json',root);
const cases=game.concat(login).sort((a,b)=>a.id.localeCompare(b.id));
if(new Set(cases.map(t=>t.id)).size!==12||!['E','N','U'].every(x=>cases.filter(t=>t.id.startsWith(x)).length===4))throw Error('检查集必须为 4+4+4 例');
const report={stamp,version,scope:'固定离线回归；不计作模型自主成功率、实际用户数据或陌生项目测试',results:[]};
for(const t of cases){
 const r={id:t.id,group:t.group,name:t.name};
 try{Object.assign(r,await t.run());r.pass=true}
 catch(e){r.pass=false;r.failure=e.message;process.exitCode=1}
 report.results.push(r);
 writeFileSync(file,JSON.stringify(report,null,2));
 console.log(r.pass?'PASS':'FAIL',r.id,t.name,'·',r.实测?.判定??r.failure)
}
console.log(report.results.filter(r=>r.pass).length+'/12',fileURLToPath(file));
