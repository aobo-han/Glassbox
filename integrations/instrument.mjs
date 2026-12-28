import {parse} from '@babel/parser';
import MagicString from 'magic-string';

const callable=/^(?:ArrowFunctionExpression|FunctionExpression|FunctionDeclaration|ObjectMethod|ClassMethod)$/;
const nameOf=n=>n?.name||n?.value;
export function instrument(source,file,{offset=0,lang='',browserInterop=false,observe=false}={}){
  const plugins=['decorators-legacy'];
  if(!/\.ts$/i.test(file)&&lang!=='ts')plugins.push('jsx');
  if(/\.tsx?$/i.test(file)||/^tsx?$/.test(lang))plugins.push('typescript');
  const tree=parse(source,{sourceType:'unambiguous',plugins});
  const out=new MagicString(source);
  // Browser bundlers commonly unwrap Babel/webpack CJS exports. In a
  // type:module workspace esbuild uses Node semantics even in a browser build.
  if(browserInterop)for(const decl of tree.program.body){
    if(decl.type!=='ImportDeclaration'||decl.importKind==='type'||!/^(?:@[\w-]+\/|[\w-])/.test(decl.source.value))continue;
    const local=decl.specifiers.find(s=>s.type==='ImportDefaultSpecifier')?.local;
    if(!local)continue;
    const binding='__gbImport'+local.start;
    out.overwrite(local.start,local.end,binding);
    out.appendLeft(decl.end,';const '+local.name+'='+binding+'?.__esModule&&Object.hasOwn('+binding+',"default")?'+binding+'.default:'+binding+';');
  }
  const text=n=>source.slice(n.start,n.end).trim().replace(/\s+/g,' ').slice(0,50);
  function prefix(n,kind,label){
    return 'globalThis.__gbEvent('+JSON.stringify(file)+','+(n.loc.start.line+offset)+','+
      JSON.stringify(kind)+','+JSON.stringify(String(label).slice(0,64))+',';
  }
  function wrap(n,kind,label){
    if(!n||n.type==='JSXElement'||n.type==='JSXFragment')return;
    out.appendLeft(n.start,prefix(n,kind,label)+'(');
    out.prependLeft(n.end,'))');
  }
  function visit(n,p,g,fn=''){
    if(!n?.type)return;
    if(observe&&n.type==='JSXAttribute'&&n.name.name==='onClick'&&/^[a-z]/.test(p.name.name)){
      const {line,column}=n.loc.start;
      out.appendLeft(n.start,'data-glassbox-site='+JSON.stringify(encodeURIComponent(file)+':'+line+':'+column)+' ');
    }
    if(callable.test(n.type)&&n.body){
      let name=nameOf(n.id)||nameOf(n.key)||nameOf(p.id)||nameOf(p.key);
      if(!name&&p.type==='JSXExpressionContainer')name=nameOf(g?.name);
      if(!name&&p.type==='CallExpression')name=text(p.callee);
      const label=name||fn||'匿名函数';
      const component=/\.[jt]sx$/i.test(file)&&/^[A-Z][\w$]*$/.test(name||'')&&p.type!=='CallExpression';
      const kind=component?'render':p.type==='CallExpression'||/^(on|handle|submit|click|toggle|change)|^useEffect/i.test(label)||!name?'handler':'call';
      const args=n.params.filter(a=>a.type==='Identifier'&&a.name!=='this').slice(0,5).map(a=>a.name);
      const hit=prefix(n,kind,label)+'['+args.join(',')+'],'+JSON.stringify(args)+')';
      if(n.body.type==='BlockStatement'){
        const at=n.body.directives?.at(-1)?.end??n.body.start+1;
        out.appendLeft(at,';'+hit+';');
      }else{
        out.appendLeft(n.body.start,'('+hit+',');
        out.prependLeft(n.body.end,')');
      }
      fn=label;
    }
    if(n.type==='AssignmentExpression'||n.type==='UpdateExpression'){
      const target=n.left||n.argument;
      if(!['ObjectPattern','ArrayPattern'].includes(target.type)){
        wrap(n,n.type==='UpdateExpression'&&!n.prefix?'result':'state',text(target)+(n.operator==='='?'':' '+n.operator));
      }
    }else if(observe&&n.type==='LogicalExpression'&&n.operator==='&&'&&n.right.type==='JSXElement'){
      wrap(n.left,'visible',text(n.left));
    }else if(['IfStatement','ConditionalExpression'].includes(n.type))wrap(n.test,'condition',text(n.test));
    else if(n.type==='ReturnStatement'&&n.argument&&!callable.test(n.argument.type))wrap(n.argument,'result',fn||'函数');
    // Compare values from renders, not setter calls. Preserve hook identity.
    else if(observe&&n.type==='VariableDeclarator'&&n.id.type==='ArrayPattern'&&n.init?.type==='CallExpression'&&
      ['useState','useReducer'].includes(n.init.callee.name||n.init.callee.property?.name)){
      wrap(n.init,'hook',n.id.elements[0]?.name||'state');
    }else if(n.type==='VariableDeclarator'&&fn&&n.init&&!callable.test(n.init.type)&&
      ['MemberExpression','BinaryExpression','LogicalExpression','UnaryExpression','CallExpression','AwaitExpression','ConditionalExpression'].includes(n.init.type)){
      wrap(n.init,'read',text(n.id));
    }else if(n.type==='CallExpression'&&(p.type==='ExpressionStatement'||
      (observe&&p.type==='ArrowFunctionExpression'&&p.body===n&&n.callee.type==='MemberExpression'))&&fn&&n.callee.type!=='Super'){
      wrap(n,'invoke',text(n.callee));
    }
    if(n.type==='CallExpression' && (/^(?:(?:window\.)?fetch|axios|[\w$.]+\.(?:get|post|put|patch|delete|request))$/i.test(text(n.callee)))&&
      (!/\.get$/i.test(text(n.callee))||/axios|http|api|client|request/i.test(text(n.callee)))){
      out.appendLeft(n.start,'('+prefix(n,'network-call',text(n.callee))+'[],[]),');
      out.prependLeft(n.end,')');
    }
    for(const child of Object.values(n)){
      if(Array.isArray(child)){for(const item of child)if(item?.type)visit(item,n,p,fn)}
      else if(child?.type)visit(child,n,p,fn);
    }
  }
  visit(tree);
  return out.toString();
}
