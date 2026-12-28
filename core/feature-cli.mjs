import {readWorkspace} from './workspace.mjs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {stripVTControlCharacters} from 'node:util';
import {indexFeatures} from '../studio/features/indexer.js';
import {digest} from '../studio/importer/project.js';
import {readingSources} from './feature-tests.mjs';

const demo=fileURLToPath(new URL('../studio/reading',import.meta.url));

function loadProject(input){
  if(!input?.trim())throw Error('请指定目录或源码文件。');
  const root=resolve(input);
  if(root.startsWith('\\\\'))throw Error('请选择本机路径。');
  if(root===demo){
    const sources=readingSources();
    return {id:'reading',name:'拾页 · 阅读计划',version:digest(sources),sources};
  }
  return readWorkspace(root);
}

function select(features,query){
  const exact=features.find(f=>f.id===query);
  if(exact)return exact;
  const matches=features.filter(f=>f.name===query);
  if(matches.length===1)return matches[0];
  if(matches.length)throw Error('功能重名，请指定 ID：'+matches.map(f=>f.id).join('、'));
  throw Error('未找到功能。请先省略功能名，查看该项目的功能名称和 ID。');
}

function sourceBlocks(feature,sources){
  const seen=new Set(),cache=new Map(),blocks=[];
  for(const {items} of feature.groups)for(const {file,start,end} of items){
    const key=file+':'+start+'-'+end;
    if(seen.has(key))continue;
    seen.add(key);
    if(!cache.has(file))cache.set(file,sources[file].split('\n'));
    blocks.push({file,start,end,code:cache.get(file).slice(start-1,end).join('\n')});
  }
  return blocks;
}

export function featureCommand(input=demo,query){
  const project=loadProject(input),{name,version}=project;
  const features=indexFeatures(project);
  if(!features.length)throw Error('未发现可识别的功能或非空源码。');
  const lines=[name+' · '+version+' · 静态分析，未执行项目',''];
  if(query===undefined){
    for(const f of features){
      lines.push(f.name+'  ['+f.id+']  '+f.entry,'  '+f.groups.map(g=>g.name).join(' / '));
    }
    return {data:{kind:'features',name,version,features},lines:lines.map(stripVTControlCharacters)};
  }
  const feature=select(features,query),blocks=sourceBlocks(feature,project.sources);
  lines.push(feature.name+'  ['+feature.id+']  '+feature.entry);
  for(const {file,start,end,code} of blocks){
    lines.push('',file+':'+start+(end===start?'':'–'+end));
    code.split('\n').forEach((line,i)=>lines.push(String(start+i).padStart(4)+' │ '+line));
  }
  return {data:{kind:'feature',name,version,feature,blocks},lines:lines.map(stripVTControlCharacters)};
}
