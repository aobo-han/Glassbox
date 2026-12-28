// Maintainer smoke test. Install into a disposable Codex profile, then use
// the installed reader against a different project with no .agents folder.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL('../../',import.meta.url));
const codex=process.env.GLASSBOX_CODEX_BIN||(process.platform==='win32'?'codex.exe':'codex');
using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox-codex-'));
const profile=join(temp.path,'profile'),cwd=join(temp.path,'学生项目'),scratch=join(temp.path,'tmp');
for(const dir of [profile,cwd,scratch])mkdirSync(dir);
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|LANG|LC_ALL)$/i.test(k)));
Object.assign(env,{CODEX_HOME:profile,USERPROFILE:profile,HOME:profile,LOCALAPPDATA:profile,APPDATA:profile,
  TEMP:scratch,TMP:scratch,TMPDIR:scratch});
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
for(const icon of [manifest.interface.logo,manifest.interface.composerIcon]){
  assert.ok(readFileSync(join(installedPath,icon)).length);
}
const skill=join(installedPath,manifest.skills,'glassbox');
assert.equal(readFileSync(join(skill,'SKILL.md'),'utf8'),
  readFileSync(join(root,'plugins/glassbox/skills/glassbox/SKILL.md'),'utf8'));
writeFileSync(join(cwd,'入口.cpp'),'int main() { return twice(6); }');
writeFileSync(join(cwd,'math.hpp'),'inline int twice(int n) { return n * 2; }');
const trace=execFileSync(process.execPath,[join(skill,'scripts/read.mjs'),'main'],options);
assert.match(trace,/入口\.cpp/);
assert.match(trace,/return n \* 2/);
plugin('remove',id);
assert.ok(!list().installed.some(p=>p.pluginId===id));
console.log('PASS',id,version,'· 本地市场安装、资源加载、跨目录源码索引与卸载');
