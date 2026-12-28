import {parse} from '../importer/acorn.js';

// A source snapshot is immutable. Keep only the small import records, never
// the AST or a process-global lookup keyed by user-supplied file names.
const snapshots=new WeakMap();
function snapshot(sources){
  if(!snapshots.has(sources))snapshots.set(sources,new Map());
  return snapshots.get(sources);
}

function localFile(sources,file,path){
  if(typeof path!=='string'||!/^\.\.?\//.test(path))return;
  const parts=file.split('/').slice(0,-1);
  for(const segment of path.split(/[?#]/,1)[0].split('/')){
    if(segment==='..'){if(!parts.length)return;parts.pop()}
    else if(segment!=='.')parts.push(segment);
  }
  const resolved=parts.join('/');
  if(Object.hasOwn(sources,resolved)&&/\.[cm]?js$/i.test(resolved))return resolved;
}

// Called during normal indexing, also usable on its own for snapshots where
// some modules aren't part of the feature index (e.g. test files).
export function scanImports(sources,file,tree){
  const cache=snapshot(sources);
  if(cache.has(file))return cache.get(file);
  const imports=[];
  cache.set(file,imports);
  if(!tree){
    const text=sources[file];
    if(typeof text!=='string'||text.length>1024*1024)return imports;
    try{tree=parse(text,{ecmaVersion:'latest',sourceType:'module',locations:true})}
    catch{return imports}
  }
  const nodes=[tree];
  while(nodes.length){
    const node=nodes.pop();
    if(['ImportDeclaration','ImportExpression','ExportAllDeclaration','ExportNamedDeclaration'].includes(node.type)){
      const to=localFile(sources,file,node.source?.value);
      if(to){
        const kind=node.type==='ImportExpression'?'import()':node.type==='ImportDeclaration'?'import':'export';
        imports.push({from:file,line:node.loc.start.line,to,kind});
      }
    }
    for(const field of Object.values(node)){
      if(Array.isArray(field)){
        for(const child of field)if(child?.type)nodes.push(child);
      }else if(field?.type)nodes.push(field);
    }
  }
  return imports.sort((a,b)=>a.line-b.line);
}

export const folder=file=>file.slice(0,file.lastIndexOf('/')+1)||'./';

// Each line is evidence for one directed link. A cycle is two links, not
// one undirected dependency. Intra-directory imports stay on the center node.
export function moduleGraph(sources){
  const dirs=new Map();
  const link=(map,key,site)=>{
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(site);
  };
  const files=Object.keys(sources).filter(file=>/\.[cm]?js$/i.test(file)).sort();
  let count=0;
  for(const file of files){
    const name=folder(file);
    if(!dirs.has(name))dirs.set(name,{name,inside:[],incoming:new Map(),outgoing:new Map()});
  }
  for(const file of files){
    const from=dirs.get(folder(file));
    for(const site of scanImports(sources,file)){
      const to=dirs.get(folder(site.to));
      count++;
      if(from===to)from.inside.push(site);
      else{
        link(from.outgoing,to.name,site);
        link(to.incoming,from.name,site);
      }
    }
  }
  const degree=dir=>dir.incoming.size+dir.outgoing.size;
  const nodes=[...dirs.values()].filter(dir=>degree(dir)||dir.inside.length)
    .sort((a,b)=>degree(b)-degree(a)||b.inside.length-a.inside.length);
  return {nodes,count};
}
