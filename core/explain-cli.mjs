import {lstatSync} from 'node:fs';
import {basename,isAbsolute,relative,resolve,sep} from 'node:path';
import {stripVTControlCharacters} from 'node:util';
import {readWorkspace} from './workspace.mjs';
import {native,isNative} from '../studio/features/indexer-native.js';
import {lesson} from '../studio/features/lesson.js';

// A function ID can also end in a colon followed by digits.
const location=/^(.+\.[^\\/:]+):(-?\d+)$/;
const definition=f=>f.groups[0].items[0];
const at=(file,line)=>file+':'+line;
const outside=path=>isAbsolute(path)||path==='..'||path.startsWith('..'+sep);
const result=(data,lines)=>({data,lines:lines.map(stripVTControlCharacters)});

function findFile(input,path,sources){
  const key=relative(input,resolve(input,path)).split(sep).join('/');
  if(Object.hasOwn(sources,key))return key;
  if(process.platform==='win32'){
    const match=Object.keys(sources).find(f=>f.toLowerCase()===key.toLowerCase());
    if(match)return match;
  }
  throw Error('项目中找不到这个 C/C++ 文件。请使用项目相对路径，例如 src/main.cpp:42。');
}

function choices(matches,version,reason){
  const choices=matches.map(({id,name,groups})=>{
    const {file,focus:line}=groups[0].items[0];
    return {id,name,file,line};
  });
  const lines=[reason,matches.some(f=>definition(f).column!==undefined)?
    '同一位置有多个定义，请把 ID 加在项目路径后，例如 "'+choices[0].id+'"：':
    '把「文件:行号」或 ID 加在项目路径后，例如 "'+at(choices[0].file,choices[0].line)+'"：',''];
  for(const {name,file,line,id} of choices)lines.push(at(file,line)+'  '+name+'  ['+id+']');
  return result({kind:'choices',version,choices},lines);
}

function explain(sources,index,version,file,focus,feature){
  const column=feature?definition(feature).column:undefined;
  const {name,line,start,end,steps,callers,outline}=lesson(sources,file,focus,null,'explain',index,column);
  const data={kind:'explanation',version,id:feature?.id,name,file,line,focus,start,end,steps,callers,outline};
  const lines=[at(file,focus)+'  '+name+(line!==focus?'（定义在第 '+line+' 行）':''),''];
  const examples=new Set(steps.filter(s=>s.example).map(s=>s.line));
  const ranked=steps.filter(s=>s.example||s.target||!examples.has(s.line));
  const forward=ranked.filter(s=>s.line>=focus);
  const visible=forward.slice(0,6);
  // A line is the smallest addressable page. Never recommend the same
  // location again or wrap back to an earlier part of a long function.
  while(visible.length<forward.length&&forward[visible.length].line===visible.at(-1).line)visible.push(forward[visible.length]);
  const rest=forward.slice(visible.length);
  if(visible.length<6)visible.push(...ranked.filter(s=>s.line<focus).slice(visible.length-6));
  for(const step of visible){
    if(step.line<focus&&step===visible[forward.length])lines.push('前面的相关步骤：');
    lines.push('第 '+step.line+' 行 · '+(step.example||step.detail));
    if(step.target)lines.push('  → '+step.target.label+'  '+at(step.target.file,step.target.focus));
  }
  if(!steps.length)lines.push('这里没有识别出可逐步说明的语句。'+outline);
  const calls=rest.filter(s=>s.target).slice(0,3);
  if(calls.length)lines.push('其他可能调用：'+calls.map(s=>s.target.label+'  '+at(s.target.file,s.target.focus)).join('、'));
  if(rest.length)lines.push('更多步骤可指定行号查看，例如 '+at(file,rest[0].line)+'。');
  if(callers.length)lines.push('','可能从这里调用：'+callers.slice(0,3).map(c=>c.label+'  '+at(c.file,c.line)).join('、'));
  lines.push('','仅按本机源码分析，未运行项目。');
  return result(data,lines);
}

export function explainCommand(input='.',selector){
  const direct=selector===undefined&&input.match(location);
  if(direct){
    // Keep calls across files in the current project. Outside it, read only the requested file.
    const path=direct[1],external=outside(relative('.',path));
    if(external&&!isAbsolute(path))throw Error('相对路径超出当前项目。请指定项目目录，再给出相对文件:行号。');
    if(resolve(path).startsWith('\\\\')||!isNative(path)||!lstatSync(path,{throwIfNoEntry:false})?.isFile()){
      throw Error('找不到指定的本机 C/C++ 文件。');
    }
    if(external){
      input=path;
      selector=at(basename(path),direct[2]);
    }else{
      selector=input;
      input='.';
    }
  }
  const {sources,version}=readWorkspace(input,isNative);
  const index=native(sources);
  const functions=index.features.filter(f=>definition(f).kind==='function');
  const point=selector?.match(location);
  if(point){
    const file=findFile(input,point[1],sources),line=Number(point[2]);
    const count=sources[file].split('\n').length;
    if(!Number.isSafeInteger(line)||line<1||line>count)throw Error('行号超出范围，请输入 1 到 '+count+'。');
    const hits=functions.filter(f=>{
      const item=definition(f);
      return item.file===file&&item.start<=line&&line<=item.end;
    });
    if(hits.length>1)return choices(hits,version,'这一行属于多个函数，请选择要查看的定义。');
    return explain(sources,index,version,file,line,hits[0]);
  }
  let matches;
  if(selector!==undefined){
    matches=functions.filter(f=>f.id===selector||f.name===selector);
    if(!matches.length)throw Error('未找到这个函数。请用 features 查看函数名和 ID，或指定相对文件:行号。');
  }else{
    const mains=functions.filter(f=>f.name==='main');
    matches=mains.length?mains:functions;
    if(!matches.length)throw Error('没有识别到 C/C++ 函数。请直接指定文件和行号，例如 src/main.cpp:42。');
  }
  if(matches.length>1)return choices(matches,version,selector===undefined?'请选择从哪个函数开始。':'有多个同名函数，请选择一个位置。');
  const [feature]=matches,{file,focus}=definition(feature);
  return explain(sources,index,version,file,focus,feature);
}
