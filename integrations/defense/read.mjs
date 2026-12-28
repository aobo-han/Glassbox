import {stripVTControlCharacters} from 'node:util';
import {readWorkspace} from '../../core/workspace.mjs';
import {isNative,native} from '../../studio/features/indexer-native.js';
import {scopePayload} from '../../studio/features/chat.js';

// No path arguments: the installed Skill reads only C/C++ in the current
// directory tree. A selector is looked up in the index, never used as a path.
function inspect(selector){
  const project=readWorkspace('.',isNative);
  const {features}=native(project.sources);
  if(!features.length)throw Error('没有可读的 C/C++ 函数或文件。');
  const rows=['Glassbox · C/C++ · '+project.version+' · 静态索引，未编译或运行。'];
  const title=f=>f.name+'  ['+f.id+']  '+f.entry;
  if(!selector){
    rows.push(...features.slice(0,120).map(title));
    if(features.length>120)rows.push('只列前 120 个入口，可直接按函数名查询。');
    rows.push('使用函数名或方括号内的 ID 查看关联行，未识别的文件可自行打开核对。');
    return rows;
  }
  const matches=features.filter(f=>f.id===selector||f.name===selector);
  if(!matches.length)throw Error('没有该函数或 ID，省略参数查看目录。');
  if(matches.length>1)throw Error('同名函数，请改用 ID：\n'+matches.slice(0,20).map(title).join('\n'));
  const [feature]=matches;
  const items=feature.groups.flatMap(g=>g.items);
  const {snippets}=scopePayload({project,items,scope:feature.name,question:'核对函数和关联代码'});
  rows.push(title(feature),'调用关系仅为同名候选；部分行可能省略，按行号核实。');
  for(const group of feature.groups.slice(1)){
    rows.push(group.name+'：'+group.items.map(i=>i.file+':'+i.focus).join(' · '));
  }
  let previous;
  for(const {file,line,code} of snippets){
    if(file!==previous)rows.push('\n'+file);
    rows.push(line+' │ '+code);
    previous=file;
  }
  return rows;
}

try{
  if(process.argv.length>3)throw Error('请传入一个函数名或 ID。');
  console.log(stripVTControlCharacters(inspect(process.argv[2]).join('\n')));
}catch(error){
  console.error('Glassbox：'+stripVTControlCharacters(error.message));
  process.exitCode=1;
}
