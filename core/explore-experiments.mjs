import {digest} from '../studio/digest.js';
import {bodyInfo} from '../studio/features/indexer-native.js';
import {boundaryValues,readableLines} from '../studio/features/lesson.js';

const root=f=>f.groups[0].items[0];
const candidates=new WeakMap();
function reloads(ex,f){
  const seen=new Set(),items=[];
  for(const {storage,key,file,line} of ex.storageWrites(f.id)){
    if(!['localStorage','sessionStorage'].includes(storage)||typeof key!=='string'||
        !key.trim()||key.length>100||/[\p{Cc}\p{Cf}]/u.test(key))continue;
    const id='reload:'+digest([ex.project.version,f.id,storage,key]);
    if(seen.has(id))continue;
    seen.add(id);
    const label='刷新对照 · '+storage+'「'+key+'」';
    items.push({id,kind:'reload',storage,key,file,line,label,description:
      file+':'+line+' 可能写入 '+storage+' 的「'+key+'」。用本机浏览器和已安装的构建依赖，在 4 个隔离页面中分别点击「'+
      f.name+'」并刷新。两组保留该键，两组只移除实验副本里的这个键，比较刷新后的页面。阻止页面联网，不运行项目测试。'});
    if(items.length===8)break;
  }
  return items;
}

// Only suggest scalar standard inputs. Read the actual input token identified
// by the native index; never infer input variables from nearby comments.
function inputOf(entry,rows,raw){
  const marks=bodyInfo(entry).marks.filter(m=>m.kind==='input');
  if(marks.length!==1)return;
  const {focus,column}=marks[0];
  const code=rows[focus-1].slice(column);
  let name=code.match(/^cin\s*>>\s*(\w+)\s*[;)]/)?.[1];
  if(/^scanf\s*\(/.test(code))
    name=raw[focus-1].slice(column).match(/^scanf\s*\(\s*"%d"\s*,\s*&\s*(\w+)\s*\)/)?.[1];
  const line=code.match(/^getline\s*\(\s*(?:std::)?cin\s*,\s*(\w+)\s*\)/)?.[1];
  // Also recognize the preview's one-line string-to-integer conversion.
  if(line){
    for(let n=focus;n<Math.min(focus+6,entry.end);n++){
      const conversion=rows[n].match(/\bistringstream\s*\(\s*(\w+)\s*\)\s*>>\s*(\w+)\s*[;)]/);
      if(conversion?.[1]===line)return {name:conversion[2],line:n+1,column:conversion.index};
    }
  }
  if(name)return {name,line:focus,column};
}

function boundaries(ex,entry,selected){
  const main=root(entry),files=new Map();
  const rows=file=>{
    if(!files.has(file))files.set(file,readableLines(ex.project.sources[file]));
    return files.get(file);
  };
  const source=rows(main.file);
  const input=inputOf(main,source,ex.project.sources[main.file].split('\n'));
  if(!input)return [];
  const before=source.slice(main.start-1,input.line);
  before[before.length-1]=before.at(-1).slice(0,input.column);
  before[0]=before[0].slice(bodyInfo(main).from);
  if(!new RegExp('(?:^|[;{}])\\s*(?:signed\\s+)?int\\s+'+input.name+'\\s*(?:[=;{])').test(before.join('\n')))return [];
  const precedes=mark=>mark.focus<input.line||mark.focus===input.line&&mark.column<input.column;
  const targets=[{item:main,name:input.name,line:input.line}];
  for(const {items:[call,item]} of entry.groups){
    if(call.kind!=='call'||!item||precedes(call))continue;
    const arg=source[call.focus-1].slice(call.column).match(/^\w+\s*\(\s*(\w+)\s*\)/);
    if(arg?.[1]!==input.name)continue;
    const param=rows(item.file)[item.focus-1].slice(bodyInfo(item).column)
      .match(/^\w+\s*\(\s*(?:const\s+)?(?:signed\s+)?int\s+(\w+)\s*\)/);
    if(param)targets.push({item,name:param[1],line:item.focus});
  }
  const items=[],seen=new Set();
  for(const {item,name,line} of targets){
    if(selected&&selected!==entry&&root(selected)!==item)continue;
    for(const mark of bodyInfo(item).marks){
      if(mark.kind!=='branch'||mark.focus<line||item===main&&precedes(mark))continue;
      const code=rows(item.file)[mark.focus-1].slice(mark.column);
      const condition=code.match(/^if\s*\(\s*(\w+)\s*(<=|>=|!=|==|<|>)\s*(-?(?:0|[1-9]\d{0,4}))\s*\)/);
      if(!condition||condition[1]!==name||Math.abs(Number(condition[3]))>=32767)continue;
      const [,variable,op,n]=condition;
      const inputs=boundaryValues(op,Number(n)).map(String);
      const file=item.file,label=variable+' '+op+' '+n+' · '+inputs.join(' / ');
      const id='boundary:'+digest([ex.project.version,file,mark.focus,mark.column,inputs]);
      if(seen.has(id))continue;
      seen.add(id);
      items.push({kind:'boundary',id,file,line:mark.focus,inputs,label,description:
        file+':'+mark.focus+' 的条件是 '+variable+' '+op+' '+n+'。试用 '+inputs.join(' 和 ')+
        ' 作为标准输入，可自行调整。程序可能先转换输入或提前返回，需核对输出和执行计数。'});
      if(items.length===8)return items;
    }
  }
  return items;
}

export function experiments(ex,plan,feature){
  const key=feature||ex;
  if(!candidates.has(key)){
    let items=[];
    if(feature?.action)items=reloads(ex,feature);
    else if(plan.kind==='native'){
      const main=ex.features.find(f=>f.name==='main'&&root(f).file===plan.file);
      if(main)items=boundaries(ex,main,feature);
    }
    candidates.set(key,items);
  }
  return candidates.get(key);
}
