import {parse} from '../studio/importer/acorn.js';

// In a private worker or browser. Tap the *value* of a selected initializer or return
// expression, after it ran. Never evaluate an expression twice or add a line.
// Selectors and projections are maintained by the host, never supplied over HTTP.
export function observeSource(file,source,selectors) {
  const ast=parse(source,{ecmaVersion:'latest',sourceType:'module',locations:true});
  const edits=[],seen=new Set();
  function walk(node,scope='',nested=false){
    if(!node?.type)return;
    if(node.type==='FunctionDeclaration'){scope=node.id?.name||'';nested=false}
    if(node.type==='ArrowFunctionExpression'||node.type==='FunctionExpression')nested=true;
    let name,expression;
    if(node.type==='VariableDeclarator'&&node.id.type==='Identifier'){
      name=node.id.name;expression=node.init;
    }else if(node.type==='AssignmentExpression'&&node.operator==='='&&node.left.type==='MemberExpression'){
      name=source.slice(node.left.start,node.left.end);expression=node.right;
    }else if(node.type==='CallExpression'&&node.callee.type==='MemberExpression'){
      name='call.'+source.slice(node.callee.start,node.callee.end);expression=node;
    }else if(!nested&&node.type==='ReturnStatement'){
      name='return';expression=node.argument;
    }
    const key=scope+':'+name;
    if(expression&&selectors.has(key)){
      if(seen.has(key)&&name!=='return')throw Error('观察位置不唯一：'+file+' '+key);
      seen.add(key);
      const site=JSON.stringify({file,line:expression.loc.start.line,key});
      edits.push([expression.start,'globalThis.__glassboxTap('+site+',('],[expression.end,'))']);
    }
    for(const value of Object.values(node)){
      if(Array.isArray(value))for(const child of value)walk(child,scope,nested);
      else if(value?.type)walk(value,scope,nested);
    }
  }
  walk(ast);
  for(const key of selectors)if(!seen.has(key))throw Error('源码已变化，未找到观察位置：'+file+' '+key);
  let result=source;
  for(const [at,text] of edits.sort((a,b)=>b[0]-a[0]))result=result.slice(0,at)+text+result.slice(at);
  return result;
}
