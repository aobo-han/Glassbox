import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {sourceFile} from '../../studio/features/source-files.js';

const run=promisify(execFile);

async function git(cwd,...args){
  try{
    const {stdout}=await run('git',['--no-optional-locks','--literal-pathspecs','-c','core.fsmonitor=false',...args],{
      cwd,windowsHide:true,timeout:8000,maxBuffer:24*1024*1024,env:{...process.env,LC_ALL:'C'}
    });
    return stdout;
  }catch{return ''}
}

// --numstat -z supplies the exact names in patch order. Parsing a "+++ b/..."
// header instead loses quoted UTF-8, TABs and paths containing line breaks.
function parsePatch(text,hunks){
  const split=text.indexOf('\0\0');
  if(split<0)return;
  const files=text.slice(0,split).split('\0').map(s=>s.replace(/^[\d-]+\t[\d-]+\t/,''));
  let i=-1,current;
  for(const line of text.slice(split+2).split(/\r?\n/)){
    if(line.startsWith('diff --git ')){i++;current=null;continue}
    const header=line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if(header&&files[i]){
      current={start:Math.max(1,Number(header[1])),added:[],removed:[]};
      if(!hunks.has(files[i]))hunks.set(files[i],[]);
      hunks.get(files[i]).push(current);
    }else if(current&&line[0]==='+')current.added.push(line.slice(1));
    else if(current&&line[0]==='-')current.removed.push(line.slice(1));
  }
}

export async function readDiff(root,sources){
  const dirtyFiles=[],addedFiles=new Set(),hunks=new Map(),tracked=[];
  const [metadata,status]=await Promise.all([
    git(root,'rev-parse','--show-prefix','--absolute-git-dir','--path-format=absolute','--git-common-dir'),
    git(root,'status','--porcelain=v1','--branch','-z','--untracked-files=all','--no-renames','--','.')
  ]);
  const [prefix,...gitDirs]=metadata.split(/\r?\n/);
  const [head,...entries]=status.split('\0');
  const branch=head.replace(/^## (?:No commits yet on |Initial commit on )?/,'').split('...')[0];
  for(const entry of entries){
    // Porcelain v1 is relative to the repository, even when cwd is a subproject.
    if(!entry.slice(3).startsWith(prefix))continue;
    const file=entry.slice(3+prefix.length);
    if(!file||/^\.glassbox(?:\/|$)/i.test(file))continue;
    dirtyFiles.push(file);
    if(!sourceFile(file))continue;
    if(entry.startsWith('??')||entry[0]==='A'){
      addedFiles.add(file);
      const text=sources[file];
      if(text)hunks.set(file,[{start:1,added:text.replace(/\n$/,'').split('\n'),removed:[]}]);
    }else tracked.push(file);
  }
  // Compare the working tree to HEAD so staged and unstaged edits use the
  // same line numbers. Limit each argument vector to fit Windows as well.
  for(let i=0;i<tracked.length;){
    const start=i;
    for(let n=0;i<tracked.length&&n<16000;i++)n+=tracked[i].length+3;
    parsePatch(await git(root,'diff','--relative','--no-renames','--no-ext-diff','--no-textconv','--no-color',
      '--numstat','-z','--patch','--unified=0','HEAD','--',...tracked.slice(start,i)),hunks);
  }
  return {dirtyFiles:dirtyFiles.sort(),addedFiles,hunks,gitDirs:gitDirs.filter(Boolean),
    branch:branch&&!branch.startsWith('HEAD (')?branch:undefined};
}
