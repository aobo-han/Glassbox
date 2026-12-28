// Maintainer smoke test. Install into a disposable Codex profile, then use
// the installed scripts against projects with no .agents folder or dependencies.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {unzip} from './unzip.mjs';

const archive=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL('../../dist/Glassbox-Codex.zip',import.meta.url));
const codex=process.env.GLASSBOX_CODEX_BIN||(process.platform==='win32'?'codex.exe':'codex');
using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox-codex-'));
const root=/\.zip$/i.test(archive)?join(temp.path,'本地市场'):archive;
if(root!==archive){
  unzip(archive,root);
  assert.match(readFileSync(join(root,'安装 Codex 插件.html'),'utf8'),/codex:\/\/plugins\/glassbox\?marketplacePath=/);
}
const profile=join(temp.path,'profile'),cwd=join(temp.path,'学生 项目'),scratch=join(temp.path,'tmp');
const web=join(temp.path,'网页 项目');
for(const dir of [profile,cwd,web,scratch])mkdirSync(dir);
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|LANG|LC_ALL)$/i.test(k)));
Object.assign(env,{CODEX_HOME:profile,USERPROFILE:profile,HOME:profile,LOCALAPPDATA:profile,APPDATA:profile,
  TEMP:scratch,TMP:scratch,TMPDIR:scratch,GLASSBOX_EXPLORATIONS_DIR:join(profile,'history')});
const options={cwd,env,encoding:'utf8',windowsHide:true,timeout:20000,stdio:'pipe'};
const plugin=(...args)=>JSON.parse(execFileSync(codex,['plugin',...args,'--json'],options));
const market='glassbox-tools',id='glassbox@'+market;
const list=()=>plugin('list','--available','--marketplace',market);
assert.equal(plugin('marketplace','add',root).marketplaceName,market);
const found=list().available.find(p=>p.pluginId===id);
assert.equal(found?.installPolicy,'AVAILABLE');
const {installedPath,version}=plugin('add',id);
assert.equal(version,found.version);
assert.ok(list().installed.some(p=>p.pluginId===id&&p.enabled));
const manifest=JSON.parse(readFileSync(join(installedPath,'.codex-plugin/plugin.json'),'utf8'));
assert.equal(version,manifest.version);
for(const icon of [manifest.interface.logo,manifest.interface.composerIcon]){
  assert.ok(readFileSync(join(installedPath,icon)).length);
}
const skill=join(installedPath,manifest.skills,'glassbox');
const instructions=readFileSync(join(skill,'SKILL.md'),'utf8');
assert.equal(instructions,readFileSync(join(root,'plugins/glassbox/skills/glassbox/SKILL.md'),'utf8'));
assert.match(instructions,/scripts\/explore\.mjs/);
writeFileSync(join(cwd,'入口.cpp'),'#include "math.hpp"\nint main() { return twice(6); }');
writeFileSync(join(cwd,'math.hpp'),'inline int twice(int n) { return n * 2; }');
const trace=execFileSync(process.execPath,[join(skill,'scripts/read.mjs'),'main'],options);
assert.match(trace,/入口\.cpp/);
assert.match(trace,/return n \* 2/);

function explore(project,request){
  const reply=JSON.parse(execFileSync(process.execPath,[join(skill,'scripts/explore.mjs')],
    {...options,cwd:project,input:JSON.stringify(request)}));
  assert.equal(reply.ok,true,reply.error);
  return reply;
}
const {features}=explore(cwd,{action:'features'});
const twice=features.find(f=>f.name==='twice');
assert.ok(twice);
const callers=explore(cwd,{action:'ask',id:twice.id,question:'谁调用它？'}).answer.sites;
assert.ok(callers.some(s=>s.file==='入口.cpp'&&s.line===2));
assert.equal(explore(cwd,{action:'plan',id:twice.id}).plan.kind,'native');

writeFileSync(join(web,'index.html'),'<button id="switch">切一下</button><script src="app.js"></script>');
writeFileSync(join(web,'app.js'),[
  "const initial=localStorage.getItem('theme');",
  "document.querySelector('#switch').onclick=()=>localStorage.setItem('theme','dark');",
  "sessionStorage.getItem('theme');"
].join('\n'));
const {answer}=explore(web,{action:'ask',question:'夜间模式怎么一刷新又变亮了？'});
assert.ok(answer.featureId);
assert.deepEqual([...new Set(answer.sites.map(s=>s.file+':'+s.line))].sort(),['app.js:1','app.js:2']);
const page=explore(web,{action:'plan',id:answer.featureId});
assert.equal(page.plan.kind,'browser');
const [reload]=page.plan.experiments;
assert.deepEqual([reload.kind,reload.storage,reload.key],['reload','localStorage','theme']);
const comparison=explore(web,{action:'plan',id:answer.featureId,experiment:reload.id});
assert.notEqual(comparison.planId,page.planId);
assert.match(comparison.plan.description,/4 个隔离页面/);
plugin('remove',id);
assert.ok(!list().installed.some(p=>p.pluginId===id));
console.log('PASS',id,version,'· 本地市场安装、C++ 索引与调用、页面读写定位、两种验证计划与卸载');
