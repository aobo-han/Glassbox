import {parse} from '../studio/importer/acorn.js';

// Plain source strings only. A dependency is a reference in the syntax tree,
// never evidence that the target ran. Don't guess extensions or package aliases.
function target(sources,file,spec){
  if(typeof spec!=='string'||!/^\.\.?\//.test(spec))return;
  const parts=file.split('/').slice(0,-1);
  for(const part of spec.split('/')){
    if(part==='.')continue;
    if(part==='..'){
      if(!parts.length)return;
      parts.pop();
    }else parts.push(part);
  }
  const resolved=parts.join('/');
  if(Object.hasOwn(sources,resolved))return resolved;
}

function walk(node,visit){
  if(!node?.type)return;
  visit(node);
  for(const value of Object.values(node)){
    if(Array.isArray(value))for(const child of value)walk(child,visit);
    else if(value?.type)walk(value,visit);
  }
}

const isFunction=node=>node?.type==='FunctionExpression'||node?.type==='ArrowFunctionExpression';
const imports=new Set(['ImportDeclaration','ExportAllDeclaration','ExportNamedDeclaration','ImportExpression']);

export function indexSources(sources){
  const dependencies=[],symbols=[];
  for(const [file,code] of Object.entries(sources)){
    if(!/\.[cm]?js$/i.test(file))continue;
    let ast;
    try{ast=parse(code,{ecmaVersion:'latest',sourceType:'module',locations:true})}
    catch{continue} // Unsupported syntax is still searchable as text.
    walk(ast,node=>{
      if(imports.has(node.type)&&node.source){
        const s=node.source;
        const spec=s.type==='TemplateLiteral'&&!s.expressions.length?s.quasis[0].value.cooked:s.value;
        const to=target(sources,file,spec);
        if(to)dependencies.push({from:file,to,line:node.loc.start.line});
      }
      let id;
      if(node.type==='FunctionDeclaration'||node.type==='FunctionExpression')id=node.id;
      if(node.type==='VariableDeclarator'&&isFunction(node.init))id=node.id;
      if((node.type==='MethodDefinition'||node.type==='Property')&&!node.computed&&isFunction(node.value))id=node.key;
      if(id?.name)symbols.push({name:id.name,file,line:id.loc.start.line});
    });
  }
  return {dependencies,symbols};
}

export function findSource(sources,query,{limit=12}={}){
  if(typeof query!=='string'||!query.trim()||/[\r\n\u2028\u2029]/.test(query))throw Error('请输入一行要查找的源码。');
  if(!Number.isSafeInteger(limit)||limit<0)throw Error('结果数量应为非负整数。');
  const needle=query.trim().toLowerCase();
  const definitions=new Set(indexSources(sources).symbols.filter(s=>s.name.toLowerCase()===needle)
    .map(s=>s.file+':'+s.line));
  const ranked=[[],[],[]];
  for(const [file,code] of Object.entries(sources)){
    code.split(/\r\n?|[\n\u2028\u2029]/).forEach((raw,i)=>{
      const content=raw.trim(),at=content.toLowerCase().indexOf(needle);
      if(at<0)return;
      const line=i+1,rank=definitions.has(file+':'+line)?0:/^(?:\/\/|\/\*|\*|<!--)/.test(content)?2:1;
      if(ranked[rank].length>=limit)return;
      const start=Math.max(0,at-80),end=start+240;
      const text=(start?'…':'')+content.slice(start,end)+(end<content.length?'…':'');
      ranked[rank].push({file,line,text});
    });
  }
  return ranked.flat().slice(0,limit);
}
