import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {unzip} from './unzip.mjs';

export const dist=fileURLToPath(new URL('../../dist/',import.meta.url));
const json=file=>JSON.parse(readFileSync(file,'utf8'));
const {version,name}=json(new URL('../../package.json',import.meta.url));
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');

// Test only the files installed from dist, with no reference back to the
// checkout for code, dependencies, browser workers or history.
export function install(dir,{cross=false}={}){
  const market=join(dir,'market'),modules=join(dir,'node_modules');
  const zip='Glassbox-Codex.zip',tgz='dsh-plugin-glassbox-'+version+'.tgz';
  assert.equal(readFileSync(join(dist,'Glassbox-Desktop-'+version+'.sha256'),'utf8'),
    [zip,tgz].map(file=>digest(join(dist,file))+'  '+file+'\n').join(''));
  unzip(join(dist,zip),market);
  const packages=[join(dist,tgz)];
  if(cross)packages.push(join(dist,name+'-'+version+'.tgz'));
  execFileSync(process.execPath,[process.env.npm_execpath,'install','--prefix',dir,'--offline','--ignore-scripts',
    '--no-audit','--no-fund',...packages],{cwd:dir,windowsHide:true,timeout:90000});
  const {plugins}=json(join(market,'.agents/plugins/marketplace.json'));
  const codex=join(market,plugins[0].source.path),harness=join(modules,'dsh-plugin-glassbox');
  const manifest=json(join(codex,'.codex-plugin/plugin.json'));
  assert.equal(manifest.version,version);
  assert.equal(json(join(harness,'package.json')).version,version);
  const skill=join(codex,manifest.skills,'glassbox');
  assert.match(readFileSync(join(skill,'SKILL.md'),'utf8'),/scripts\/explore\.mjs/);
  for(const file of ['explore.mjs','out/explore.mjs','out/observe-worker.mjs','out/workspace-reporter.mjs',
    'out/playwright-core/package.json']){
    assert.equal(digest(join(skill,'scripts',file)),digest(join(harness,'scripts',file)));
  }
  process.env.GLASSBOX_EXPLORATIONS_DIR=join(dir,'history');
  function client(base){
    return (cwd,request,error)=>{
      const child=spawnSync(process.execPath,[join(base,'scripts/explore.mjs')],{
        input:JSON.stringify(request),cwd,encoding:'utf8',windowsHide:true,timeout:100000,maxBuffer:4*1024*1024
      });
      if(child.error)throw child.error;
      assert.equal(child.status,error?1:0,child.stderr||child.stdout);
      const reply=JSON.parse(child.stdout);
      assert.equal(reply.ok,!error);
      if(error)assert.match(reply.error,error);
      return reply;
    };
  }
  return {codex:client(skill),harness:client(harness),cli:join(modules,name,'cli.mjs')};
}
