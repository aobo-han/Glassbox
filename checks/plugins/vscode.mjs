// Windows: install the exact release VSIX and test its installed files with a
// fresh profile. No extension marketplace, account or model is required.
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempDisposableSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const repo=fileURLToPath(new URL('../../',import.meta.url));
const manifest=JSON.parse(readFileSync(join(repo,'plugins/vscode/package.json'),'utf8'));
const id=manifest.publisher+'.'+manifest.name;
const vsix=join(repo,'dist','Glassbox-Code.vsix');
assert.equal(process.platform,'win32','This smoke test uses the Windows desktop build of VS Code.');
assert.ok(existsSync(vsix),'Build dist/Glassbox-Code.vsix first.');
const code=[process.env.GLASSBOX_CODE_EXE,
  join(process.env.LOCALAPPDATA,'Programs/Microsoft VS Code/Code.exe'),
  join(process.env.ProgramFiles,'Microsoft VS Code/Code.exe')].find(p=>p&&existsSync(p));
assert.ok(code,'Set GLASSBOX_CODE_EXE to the installed Code.exe.');
// The official wrapper resolves both classic and versioned VS Code installs.
const cli=join(dirname(code),'bin','code.cmd');
const work=join(repo,'.workbench');
mkdirSync(work,{recursive:true});
using sandbox=mkdtempDisposableSync(join(work,'vscode-smoke-'));
const cwd=sandbox.path,profile=join(cwd,'data'),extensions=join(cwd,'extensions'),project=join(cwd,'project');
for(const folder of [join(profile,'User'),extensions,join(project,'src')])mkdirSync(folder,{recursive:true});
writeFileSync(join(profile,'User/settings.json'),JSON.stringify({
  'telemetry.telemetryLevel':'off','update.mode':'none','extensions.autoCheckUpdates':false,
  'extensions.autoUpdate':false,'git.enabled':false,'window.restoreWindows':'none','workbench.startupEditor':'none'
}));
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  /^(path|pathext|windir|systemroot|systemdrive|comspec|programfiles|programfiles\(x86\))$/i.test(key)));
Object.assign(env,{TEMP:cwd,TMP:cwd,APPDATA:cwd,LOCALAPPDATA:cwd,USERPROFILE:cwd});
const common=['--user-data-dir',profile,'--extensions-dir',extensions,'--disable-telemetry','--disable-updates'];
function invoke(args,asCLI=true){
  const argv=[...common,...args];
  const cliEnv={...env,GLASSBOX_TEST_CLI:cli};
  // Expand fixed variable names, never workspace paths or input as shell code.
  const params=argv.map((value,i)=>{
    cliEnv['GLASSBOX_ARG_'+i]=value;
    return '"%GLASSBOX_ARG_'+i+'%"';
  });
  try{
    const cliArgs=['/d','/v:off','/s','/c','""%GLASSBOX_TEST_CLI%" '+params.join(' ')+'"'];
    return execFileSync(asCLI?process.env.ComSpec:code,asCLI?cliArgs:argv,{
      cwd,windowsHide:true,windowsVerbatimArguments:asCLI,encoding:'utf8',env:asCLI?cliEnv:env,
      stdio:['ignore','pipe','pipe'],timeout:asCLI?30000:55000,maxBuffer:4*1024*1024
    }).trim();
  }catch(e){
    console.error((e.stdout||'').slice(-2500));
    throw e;
  }
}
const version=invoke(['--version']).split(/\r?\n/)[0];
invoke(['--install-extension',vsix,'--force']);
const installed=invoke(['--list-extensions','--show-versions']).split(/\r?\n/);
assert.ok(installed.includes(id+'@'+manifest.version),'VSIX not listed in the isolated profile.');
console.log('PASS VS Code '+version+' installed '+id+'@'+manifest.version);

// Never start a desktop build that might ignore --hidden-window. The flag
// applies only when --extensionTestsPath is set, even in supported versions.
const [major,minor]=version.split('.').map(Number);
if(process.argv.includes('--install-only')||!(major===1&&minor>=151)){
  console.log('SKIP Extension Host: hidden test windows require VS Code 1.151+ for this check.');
}else{
  const dir=readdirSync(extensions).find(name=>name===id+'-'+manifest.version);
  assert.ok(dir,'Installed extension directory not found.');
  const installedPath=join(extensions,dir);
  assert.ok(existsSync(resolve(installedPath,manifest.main)));
  writeFileSync(join(project,'src','积分.c'),'int scale(int n) {\n  return n*2;\n}\n\nint main(void) {\n  int score=scale(20);\n  return score;\n}\n');
  writeFileSync(join(project,'src','result.cpp'),'#include <iostream>\nbool passed(int score) {\n  if (score < 0) return false;\n  return score >= 60;\n}\nint main(){return passed(54);}\n');
  invoke(['--hidden-window','--disable-workspace-trust','--disable-gpu','--disable-extensions',
    '--skip-welcome','--skip-release-notes','--disable-crash-reporter','--skip-add-to-recently-opened',
    '--extensionDevelopmentPath='+installedPath,
    '--extensionTestsPath='+join(repo,'checks/plugins/vscode-host.cjs'),project],false);
  const report=JSON.parse(readFileSync(join(cwd,'result.json'),'utf8'));
  assert.equal(resolve(report.path),resolve(installedPath));
  assert.equal(report.version,manifest.version);
  console.log('PASS isolated Extension Host used installed bundle:',report.commands.join(', '));
}
