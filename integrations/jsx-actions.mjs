import {parse} from '@babel/parser';
import {digest} from '../studio/digest.js';

const ignored=/(^|\/)(?:node_modules|__tests__|tests?|checks|e2e|fixtures?|coverage|dist|build)\/|\.(?:test|spec|stories)\.[jt]sx?$/i;
const callable=n=>n&&['FunctionDeclaration','ArrowFunctionExpression','FunctionExpression'].includes(n.type);
const attr=(n,key)=>n.attributes.find(a=>a.type==='JSXAttribute'&&a.name.name===key);
const distinct=items=>[...new Set(items)].slice(0,8);

// Read only literal alternatives. An expression such as user.name can't be
// guessed from source. Avoid unbounded products of adjacent ternary labels.
function captions(n){
  if(!n)return [];
  if(n.type==='JSXText'||n.type==='StringLiteral')return [n.value];
  if(n.type==='TemplateLiteral'&&!n.expressions.length)return [n.quasis[0].value.cooked];
  if(n.type==='JSXExpressionContainer')return captions(n.expression);
  if(n.type==='ConditionalExpression')return distinct([...captions(n.consequent),...captions(n.alternate)]);
  if(n.type==='JSXEmptyExpression'||n.type==='NullLiteral')return [''];
  if(n.type==='JSXFragment'||n.type==='JSXElement'){
    const opening=n.openingElement;
    const hidden=opening&&attr(opening,'aria-hidden')?.value;
    if(opening&&(opening.name.type!=='JSXIdentifier'||!/^[a-z]/.test(opening.name.name)||
      hidden?.value==='true'||hidden?.expression?.value===true))return [''];
    let parts=[''];
    for(const child of n.children){
      const options=captions(child);
      if(!options.length)return [];
      parts=distinct(parts.flatMap(s=>options.map(t=>s+t)));
    }
    return parts;
  }
  return [];
}
function labels(element){
  const tag=element.openingElement;
  const value=key=>attr(tag,key)?.value;
  for(const source of [value('aria-label'),element,tag.name.name==='input'&&value('value'),value('title')]){
    const labels=distinct(captions(source).map(s=>s.replace(/\s+/g,' ').trim()).filter(s=>s&&s.length<=120));
    if(labels.length)return labels;
  }
  return [];
}

function* children(n){
  for(const field of Object.values(n)){
    if(Array.isArray(field)){
      for(const child of field)if(child?.type)yield child;
    }else if(field?.type)yield field;
  }
}

function shadow(scope,pattern){
  if(pattern.type==='Identifier')scope.names.set(pattern.name,null);
  if(pattern.type==='ObjectPattern')for(const field of pattern.properties)shadow(scope,field.value||field.argument);
  if(pattern.type==='ArrayPattern')for(const el of pattern.elements)if(el)shadow(scope,el);
  if(pattern.type==='AssignmentPattern')shadow(scope,pattern.left);
  if(pattern.type==='RestElement')shadow(scope,pattern.argument);
}

function index(file,text){
  const plugins=['jsx','decorators-legacy'];
  if(/\.tsx$/i.test(file))plugins.push('typescript');
  const tree=parse(text,{sourceType:'unambiguous',plugins,attachComment:false});
  const sites=[],scopes=new WeakMap();
  // Keep bindings local to each component. Collect before linking so a
  // function declared after the component's return can still be resolved.
  function visit(n,scope){
    if(n.type==='FunctionDeclaration'&&n.id)scope.names.set(n.id.name,n);
    if(callable(n)||n.type==='BlockStatement'){
      scope={names:new Map(),parent:scope};
      for(const param of n.params||[])shadow(scope,param);
    }
    if(n.type==='VariableDeclarator'){
      shadow(scope,n.id);
      const init=n.init?.callee?.name==='useCallback'?n.init.arguments[0]:n.init;
      if(n.id.type==='Identifier'&&callable(init))scope.names.set(n.id.name,init);
    }
    if(n.type==='JSXElement'){
      const open=n.openingElement,click=attr(open,'onClick');
      const expr=click?.value?.expression;
      if(expr&&!['NullLiteral','BooleanLiteral'].includes(expr.type)&&open.name.type==='JSXIdentifier'&&/^[a-z]/.test(open.name.name)){
        sites.push({element:n,click,tag:open.name.name});
      }
    }
    scopes.set(n,scope);
    for(const child of children(n))visit(child,scope);
  }
  visit(tree.program,{names:new Map()});
  const point=(n,label,kind)=>({file,label,kind,start:n.loc.start.line,end:n.loc.end.line,
    focus:n.loc.start.line,column:n.loc.start.column});
  const span=n=>text.slice(n.start,n.end).replace(/\s+/g,' ').slice(0,84);
  function related(click){
    const definitions=[],calls=[],seen=new Set();
    function follow(id,depth){
      let scope=scopes.get(id);
      while(scope&&!scope.names.has(id.name))scope=scope.parent;
      const fn=scope?.names.get(id.name);
      if(!fn||seen.has(fn)||seen.size>=10)return;
      seen.add(fn);
      definitions.push(point(fn,id.name+'('+fn.params.map(span).join(', ')+')','function'));
      if(depth<2)scan(fn.body,depth+1);
    }
    function scan(n,depth){
      if(callable(n)||n.type==='JSXElement'||calls.length>=12)return;
      if(n.type==='CallExpression'&&n.callee.type==='Identifier'){
        calls.push(point(n,span(n),'invoke'));
        follow(n.callee,depth);
      }
      for(const child of children(n))scan(child,depth);
    }
    const expr=click.value.expression;
    if(expr.type==='Identifier')follow(expr,0);
    else if(callable(expr))scan(expr.body,0);
    return [{name:'处理函数',items:definitions},{name:'候选调用',items:calls}].filter(g=>g.items.length);
  }
  const result=[];
  for(const {element,click,tag} of sites){
    const {line,column}=click.loc.start;
    for(const label of labels(element)){
      const action={file,line,column,tag,label};
      result.push({id:'jsx:'+digest(action),category:'action',name:label,entry:file+':'+line+' · click',
        action,runIds:[],groups:[{name:'操作入口',items:[point(click,span(click),'event')]},...related(click)]});
    }
  }
  return result;
}

export function jsxActions(sources){
  const actions=[];
  for(const [file,text] of Object.entries(sources)){
    if(!/\.(?:[jt]sx|js)$/i.test(file)||ignored.test(file)||!text.includes('onClick'))continue;
    try{actions.push(...index(file,text))}
    catch(error){if(!(error instanceof SyntaxError))throw error}
  }
  return actions;
}
