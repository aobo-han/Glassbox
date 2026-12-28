// Only create a new checkout. Re-running must never overwrite local edits.
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname} from 'node:path';

const root=fileURLToPath(new URL('../../.workbench/react/upstream',import.meta.url));
const rev='069c143463023c53252881a4105a22c80d2001c4';
const url='https://github.com/jeffersonRibeiro/react-shopping-cart';
function git(...args){return execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim()}
if(!existsSync(root)){
  mkdirSync(dirname(root),{recursive:true});
  mkdirSync(root);
  git('init','--quiet');
  git('remote','add','origin',url);
  git('fetch','--depth','1','origin',rev);
  git('-c','core.autocrlf=false','checkout','--detach',rev);
}
if(git('rev-parse','HEAD')!==rev||git('status','--porcelain','--','src','tsconfig.json'))
  throw Error('保留现有工作区。请使用固定提交和干净的上游源码。');
console.log('React:',rev,root);
