// Exercise npm's generated shell entry, not just the source checkout.
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const root=fileURLToPath(new URL('../../',import.meta.url));
const {name,version}=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
const tgz=join(root,'dist',name+'-'+version+'.tgz');
using project=mkdtempDisposableSync(join(tmpdir(),'Glassbox 安装检查 '));
const cwd=project.path,options={cwd,encoding:'utf8',windowsHide:true,timeout:20000};
execFileSync(process.execPath,[process.env.npm_execpath,'install','--prefix',cwd,'--offline',
  '--ignore-scripts','--no-audit','--no-fund',tgz],{...options,timeout:60000});
mkdirSync(join(cwd,'src'));
writeFileSync(join(cwd,'main.cpp'),'int main() { return grade(59); }');
writeFileSync(join(cwd,'src/grade.hpp'),'int grade(int n){\n  if (n >= 60) return 1;\n  return 0;\n}');
function run(...args){
  const json=process.platform==='win32'
    ?execFileSync(process.env.ComSpec,['/d','/c','node_modules\\.bin\\glassbox.cmd',...args,'--json'],options)
    :execFileSync('./node_modules/.bin/glassbox',[...args,'--json'],options);
  return JSON.parse(json);
}
const main=run('explain');
assert.equal(main.name,'main');
assert.equal(main.steps.find(s=>s.target)?.target.file,'src/grade.hpp');
const branch=run('explain','src/grade.hpp:2');
assert.match(branch.steps.find(s=>s.example).example,/60.*59/);
assert.equal(branch.callers[0].file,'main.cpp');
assert.equal(run('features','.','grade').feature.id,branch.id);
assert.equal(run('self').kind,'index');
const explore={...options,input:'1\n1\n谁调用它\nb\nq\n'};
const session=process.platform==='win32'
  ?execFileSync(process.env.ComSpec,['/d','/c','node_modules\\.bin\\glassbox.cmd','explore'],explore)
  :execFileSync('./node_modules/.bin/glassbox',['explore'],explore);
assert.match(session,/功能目录[\s\S]*函数 grade[\s\S]*main → grade/);
console.log('PASS CLI',version,'· 离线安装、命令入口、跨文件、条件边界、功能目录和自身索引');
