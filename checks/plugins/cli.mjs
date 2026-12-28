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
function explore(input){
  const opts={...options,input:input+'\nq\n',env:{...process.env,GLASSBOX_EXPLORATIONS_DIR:join(cwd,'.history')}};
  return process.platform==='win32'
    ?execFileSync(process.env.ComSpec,['/d','/c','node_modules\\.bin\\glassbox.cmd','explore'],opts)
    :execFileSync('./node_modules/.bin/glassbox',['explore'],opts);
}
const session=explore('1\n1\n谁调用它\nb');
assert.match(session,/功能目录[\s\S]*函数 grade[\s\S]*main → grade/);
writeFileSync(join(cwd,'index.html'),'<button id="a">收藏文章</button>');
writeFileSync(join(cwd,'mark.js'),"document.querySelector('#a').onclick=()=>localStorage.setItem('star','1');");
assert.match(explore('我的书签怎么刷新就没了？\nw\n1\nw'),/当前功能：收藏文章[\s\S]*localStorage[\s\S]*已保存到本机/);
assert.match(explore('l\nr 2'),/探索记录 · 2 条[\s\S]*已恢复本机记录/);
console.log('PASS CLI',version,'· 离线安装、跨文件、条件边界、自身索引、描述现象和跨会话历史');
