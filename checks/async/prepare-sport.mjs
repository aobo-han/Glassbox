// Run only from the local CLI. Never write into the supplied upstream checkout.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,constants,existsSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const work=resolve(here,'../../.workbench');
const from=join(work,'mesh-sport'),to=join(work,'async-sport');
const git=(...args)=>execFileSync('git',['-C',from,...args],{encoding:'utf8',windowsHide:true});
assert.equal(git('rev-parse','HEAD').trim(),'b928ab2b49d68fd517b5d27f5ca36f110c2ef2ba');
assert.equal(git('status','--porcelain','--untracked-files=no').trim(),'','use a clean upstream checkout');
const read=file=>readFileSync(file,'utf8').replace(/\r\n/g,'\n').trimEnd();
const additions=['local-ui/package.json','local-ui/src/main.jsx','local-gateway/package.json','local-gateway/server.js','catalog-service/glassbox-fixture.sql'];
const front=`services:
  local-ui:
    build: ./local-ui
  local-gateway:
    build: ./local-gateway
    ports:
      - "8080:8080"
    environment:
      IDENTITY_URL: http://identity-service:3001
      CATALOG_URL: http://catalog-service:3002
      ORDER_URL: http://order-service:3003
      PAYMENT_URL: http://payment-service:3004`;
const compose=read(join(from,'docker-compose.yml')).replace(/^services:/,front);

const files=git('ls-files','-z').split('\0').filter(Boolean);
if(!process.argv.includes('--check')){
  assert(!existsSync(to),'sample already exists; use --check');
  mkdirSync(to);
  const copy=(root,file)=>{
    const target=join(to,file);
    mkdirSync(dirname(target),{recursive:true});
    copyFileSync(join(root,file),target,constants.COPYFILE_EXCL);
  };
  for(const file of files)if(file!=='docker-compose.yml')copy(from,file);
  for(const file of additions)copy(join(here,'sport'),file);
  writeFileSync(join(to,'docker-compose.yml'),compose+'\n',{flag:'wx'});
  const identity=join(to,'identity-service');
  const npm=join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  execFileSync(process.execPath,[npm,'install','bcrypt@6','--ignore-scripts','--no-audit','--no-fund','--prefer-offline'],
    {cwd:identity,windowsHide:true,stdio:'inherit'});
}
assert.equal(read(join(to,'docker-compose.yml')),compose);
for(const file of additions)assert.equal(read(join(to,file)),read(join(here,'sport',file)),file);
const sources=files.filter(file=>/^[^/]+-service\/.*\.[mc]?js$/.test(file));
assert(sources.length>=100);
for(const file of sources)assert(read(join(from,file))===read(join(to,file)),file+' differs from upstream');
assert.match(JSON.parse(read(join(to,'identity-service/package.json'))).dependencies.bcrypt,/^\^?6\./);
console.log(sources.length+' upstream service source files match; UI, proxy, fixture and Compose overlay verified.');
