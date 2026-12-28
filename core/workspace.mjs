import {lstatSync,readFileSync,readdirSync} from 'node:fs';
import {basename,join,resolve} from 'node:path';
import {collectSources,excluded,sourceFile} from '../studio/features/source-files.js';
import {sourceText} from '../studio/features/source-text.js';

// Only local CLI/launcher parameters can supply a path. No HTTP path resolution.
export function readWorkspace(input,include){
  if(!input?.trim())throw Error('请指定目录或源码文件。');
  const root=resolve(input);
  if(root.startsWith('\\\\'))throw Error('请选择本机路径。');
  const files=collectSources();
  let visited=0;
  function visit(full,file){
    if(++visited>30000)throw Error('目录项目超过 30,000 项，请选择子目录。');
    if(file&&excluded(file))return;
    const stat=lstatSync(full,{throwIfNoEntry:false});
    if(!stat){if(!file)throw Error('找不到指定目录或源码文件。');return}
    if(stat.isDirectory()){
      for(const child of readdirSync(full).sort())visit(join(full,child),file?file+'/'+child:child);
      return;
    }
    const key=file||basename(full);
    if(!stat.isFile()||!sourceFile(key)||include&&!include(key))return;
    files.add(key,stat.size);
    files.put(key,sourceText(key,readFileSync(full)));
  }
  visit(root,'');
  return files.finish(basename(root));
}
