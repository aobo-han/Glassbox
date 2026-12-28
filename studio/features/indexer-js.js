import {parse} from '../importer/acorn.js';
import {digest} from '../importer/project.js';
import {scanImports} from './module-graph.js';

// This graph describes possible local calls, never an execution order. Resolve
// direct bindings only. In particular a method name isn't a global function.
const isFn=n=>n&&['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n.type);
const literal=n=>typeof n?.value==='string'?n.value:null;
const prop=n=>n?.computed?literal(n.property):n?.property?.name;
const verb=new Map(Object.entries({click:'点击',submit:'提交',change:'切换',input:'输入',reset:'重置',
  keydown:'按键',keyup:'松开按键',load:'打开页面',DOMContentLoaded:'载入页面',scroll:'滚动'}));
const role={storage:'本地读写',request:'请求与数据',render:'更新页面',function:'处理逻辑'};
const testFile=file=>/(^|\/)(?:checks|tests?|__tests__)\//i.test(file)||/\.(?:test|spec)\.[cm]?js$/i.test(file);

// Optional question index. Keep a few decision sites, never AST nodes or a
// copy of the function. A shared helper can belong to more than one action.
const decisions=new WeakMap();
export const decisionInfo=f=>decisions.get(f);

// Read plain text only, including labels after an icon. Local HTML and static
// templates take precedence over unrelated pages that happen to reuse an id.
function controls(sources){
  const names=new Map(),prefixes=new Map(),captions=new Map();
  const dir=file=>file.slice(0,file.lastIndexOf('/')+1);
  function scan(file,html){
    for(const match of html.matchAll(/<(button|input|form|select|textarea|a)\b([^>]*)>/gi)){
      const attr=match[2],id=attr.match(/\sid\s*=\s*["']([^"']+)["']/i)?.[1];
      if(!id)continue;
      let label=attr.match(/\s(?:aria-label|title|placeholder)\s*=\s*["']([^"']+)["']/i)?.[1];
      if(!label&&/^(?:button|a)$/i.test(match[1])){
        const pos=match.index+match[0].length;
        const body=html.slice(pos,pos+400).split(/<\/(?:button|a)\s*>/i);
        if(body.length>1)label=body[0].replace(/<[^>]*>/g,'').trim();
      }
      if(!label||label.includes('\0'))continue;
      label=label.replace(/\s+/g,' ').slice(0,48);
      const key=dir(file)+id;
      names.set(key,names.has(key)&&names.get(key)!==label?null:label);
    }
  }
  for(const [file,html] of Object.entries(sources)){
    if(/\.html?$/i.test(file)&&typeof html==='string')scan(file,html);
  }
  return {scan,caption(file,id,text){
    const key=dir(file)+id;
    text=text.replace(/[\s·:：\-]+$/,'').slice(0,48);
    if(text)captions.set(key,captions.has(key)&&captions.get(key)!==text?null:text);
  },prefix(file,value){
    const key=dir(file);
    prefixes.set(key,prefixes.has(key)&&prefixes.get(key)!==value?null:value);
  },lookup(file,id){
    if(!id)return;
    for(let key=dir(file);;key=dir(key.slice(0,-1))){
      const prefix=prefixes.get(key);
      if(names.has(key+id))return names.get(key+id);
      if(prefix&&names.has(key+prefix+id))return names.get(key+prefix+id);
      if(captions.has(key+id))return captions.get(key+id);
      if(!key)break;
    }
  }};
}

function target(file,path){
  if(!/^\.\.?\//.test(path))return;
  const parts=file.split('/').slice(0,-1);
  for(const segment of path.split('/')){
    if(segment==='..'){if(!parts.length)return;parts.pop()}
    else if(segment!=='.')parts.push(segment);
  }
  return parts.join('/');
}

// Node's built-in HTTP server often dispatches on req.url without a router.
// Only index exact local paths. A prefix or a dynamic string isn't an endpoint.
function condition(node,key,negative=false){
  if(node?.type!=='BinaryExpression'||!(negative?['!==','!=']:['===','==']).includes(node.operator))return;
  const member=prop(node.left)===key?node.left:prop(node.right)===key?node.right:null;
  const value=literal(member===node.left?node.right:node.left);
  if(member?.object?.name&&value)return {request:member.object.name,value};
}
function paths(test){
  if(test.operator==='||'){
    const a=paths(test.left),b=paths(test.right);
    if(a.length&&b.length&&a[0].request===b[0].request)return [...a,...b];
  }
  const check=condition(test,'url');
  return check&&check.value.startsWith('/')?[check]:[];
}

function* scripts(sources){
  for(const [file,text] of Object.entries(sources)){
    if(typeof text!=='string'||text.length>1024*1024)continue;
    if(/\.[cm]?js$/i.test(file))yield {file,text,offset:0};
    else if(/\.html?$/i.test(file)){
      let line=0,last=0;
      for(const match of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)){
        const pos=match.index+match[0].indexOf('>')+1;
        line+=text.slice(last,pos).split('\n').length-1;
        last=pos;
        if(match[1].trim())yield {file,text:match[1],offset:line};
      }
    }
  }
}

function analyze({file,text,offset},names,sources,questions){
  let tree;
  for(const sourceType of ['module','script']){
    try{tree=parse(text,{ecmaVersion:'latest',locations:true,sourceType});break}catch{}
  }
  if(!tree)return;
  if(!offset&&/\.[cm]?js$/i.test(file))scanImports(sources,file,tree);
  const item=(node,label,kind)=>({label,file,start:offset+node.loc.start.line,end:offset+node.loc.end.line,
    focus:offset+node.loc.start.line,kind});
  const span=node=>text.slice(node.start,Math.min(node.end,node.start+60)).replace(/\s+/g,' ');
  const root={file,bindings:new Map(),exports:new Map(),handlers:[],defs:[],calls:[],scopes:[],classic:!file.endsWith('.mjs')};
  root.scopes.push(root);
  function bind(scope,name,value){
    if(name)scope.bindings.set(name,scope.bindings.has(name)?null:value);
  }
  function bindPattern(scope,pattern,from){
    if(pattern.type==='ObjectPattern'){
      for(const field of pattern.properties){
        const key=!field.computed&&field.key?.name;
        bind(scope,field.value?.name,key&&from?{from,key}:null);
      }
    }else bind(scope,pattern.name,from?{from,key:'*'}:null);
  }
  function dynamic(node){
    return node?.type==='ImportExpression'?target(file,literal(node.source)):null;
  }
  function endpoint(scope,node,urls){
    const branch={outer:scope,bindings:new Map(),calls:[],inline:true,urls};
    root.scopes.push(branch);
    for(const {request,value:path} of urls){
      const method=scope.method?.request===request?scope.method.value:'';
      const event=(method||'接口')+' '+path;
      const at=item(node,event,'event');
      branch.item=at;
      root.handlers.push({event,scope,method,path,at,fn:branch});
    }
    return branch;
  }
  function visit(node,parent,scope){
    if(!node?.type)return;
    const {type}=node;
    if(questions&&scope.item){
      const test=node.test||node.discriminant;
      const clamp=type==='CallExpression'&&node.callee.object?.name==='Math'&&['min','max'].includes(prop(node.callee));
      if((test||clamp)&&(scope.decisions?.length||0)<12){
        const expr=test||node;
        const bound=clamp||['<','<=','>','>='].includes(expr.operator);
        let label=clamp?'Math.'+prop(node.callee)+'()':node.discriminant?'switch 判断':
          type==='ConditionalExpression'?'条件表达式':type==='IfStatement'?'if 判断':'循环条件';
        if(bound&&!clamp&&expr.left.type==='Identifier'&&
          (expr.right.type==='Identifier'||typeof expr.right.value==='number')){
          label+=' · '+expr.left.name.slice(0,40)+' '+expr.operator+' '+(expr.right.name?.slice(0,40)??expr.right.value);
        }
        (scope.decisions??=[]).push({file,line:offset+expr.loc.start.line,column:expr.loc.start.column,label,bound});
      }
      // Only infer the sign of a literal step; x += delta can go either way.
      if(parent?.type!=='ForStatement'&&(type==='UpdateExpression'||type==='AssignmentExpression')){
        let op=node.operator;
        if(op==='='&&node.left.type==='Identifier'&&node.right.left?.name===node.left.name&&
          typeof node.right.right?.value==='number'&&node.right.right.value>0)op=node.right.operator+'=';
        else if(type==='AssignmentExpression'&&!(typeof node.right.value==='number'&&node.right.value>0))op='';
        if(op==='++'||op==='+=')scope.signs=(scope.signs||0)|1;
        if(op==='--'||op==='-=')scope.signs=(scope.signs||0)|2;
      }
    }
    if(type==='BlockStatement'&&scope.item){
      for(const child of node.body){
        visit(child,node,scope);
        // A terminating rejection constrains all subsequent lines of this block.
        if(child.type!=='IfStatement'||child.alternate||child.consequent.type!=='ReturnStatement')continue;
        const test=child.test;
        const method=condition(test.operator==='||'?test.left:test,'method',true);
        if(method)scope={...scope,method};
        const url=condition(test,'url',true);
        if(url?.value.startsWith('/'))scope=endpoint(scope,{loc:{start:child.loc.start,end:node.loc.end}},[url]);
      }
      return;
    }
    if(type==='IfStatement'&&scope.item){
      const method=condition(node.test,'method'),urls=paths(node.test);
      if(method||urls.length){
        const branch=method?{...scope,method}:endpoint(scope,node,urls);
        visit(node.consequent,node,branch);
        visit(node.alternate,node,scope);
        return;
      }
    }
    // A combined guard may split again when choosing the handler. Restrict
    // calls to the matching paths instead of linking every API to both arms.
    if(type==='ConditionalExpression'&&scope.urls){
      const t=node.test,check=condition(t,'url');
      const suffix=t.type==='CallExpression'&&prop(t.callee)==='endsWith'&&prop(t.callee.object)==='url'&&literal(t.arguments[0]);
      const request=check?.request||(suffix&&t.callee.object.object.name);
      if(request===scope.urls[0].request){
        for(const arm of [node.consequent,node.alternate]){
          const calls=[];
          visit(arm,node,{...scope,calls});
          const allows=path=>(check?path===check.value:path.endsWith(suffix))===(arm===node.consequent);
          for(const call of calls)scope.calls.push({...call,allows});
        }
        return;
      }
    }
    if(type==='TemplateLiteral'&&node.quasis.some(q=>q.value.raw.includes(' id='))){
      names.scan(file,node.quasis.map(q=>q.value.raw).join('\0'));
    }
    if(type==='ImportDeclaration'){
      root.classic=false;
      for(const spec of node.specifiers){
        bind(root,spec.local.name,{from:target(file,node.source.value),key:spec.imported?.name||
          (spec.type==='ImportNamespaceSpecifier'?'*':'default')});
      }
    }
    if(type.startsWith('Export')){
      root.classic=false;
      const d=node.declaration;
      if(type==='ExportDefaultDeclaration')root.exports.set('default',d.id?.name||d.name||'default');
      else if(d?.id?.name)root.exports.set(d.id.name,d.id.name);
      for(const decl of d?.declarations||[])root.exports.set(decl.id.name,decl.id.name);
      for(const spec of node.specifiers||[]){
        root.exports.set(spec.exported.name,node.source?{from:target(file,node.source.value),key:spec.local.name}:spec.local.name);
      }
    }
    if(type==='VariableDeclarator'&&!isFn(node.init)){
      const call=node.init;
      const selector=call?.type==='CallExpression'&&(['querySelector','getElementById'].includes(prop(call.callee))||call.callee.name==='$')
        ?literal(call.arguments[0]):null;
      if(selector)bind(scope,node.id.name,{selector});
      else if(parent.kind==='const'&&literal(call))bind(scope,node.id.name,{literal:literal(call)});
      else bindPattern(scope,node.id,call?.type==='AwaitExpression'?dynamic(call.argument):null);
    }
    if(isFn(node)){
      const decl=parent.type==='VariableDeclarator';
      const name=decl?parent.id.name:node.type==='FunctionDeclaration'?node.id?.name:
        parent.type==='ExportDefaultDeclaration'?node.id?.name:undefined;
      const id=name||(parent.type==='ExportDefaultDeclaration'?'default':undefined);
      const fn={outer:scope,bindings:new Map(),calls:[],params:node.params,item:item(decl?parent:node,
        (id||'匿名函数')+'('+node.params.map(span).join(', ').slice(0,75)+')','function')};
      root.scopes.push(fn);
      if(id){bind(scope,id,fn);root.defs.push(fn)}
      else fn.inline=true;
      const module=parent.type==='CallExpression'&&prop(parent.callee)==='then'&&parent.arguments[0]===node
        ?dynamic(parent.callee.object):null;
      node.params.forEach((param,i)=>bindPattern(fn,param,i===0?module:null));
      // Inline registered handlers are entry points in their own right. Other
      // inline callbacks (then, forEach, etc.) stay with their enclosing code.
      if(!id){
        const event=root.handlers.at(-1);
        if(event?.cb===node)event.fn=fn;
        else if(['CallExpression','NewExpression'].includes(parent.type)){
          fn.callback=true;fn.expression=node;scope.calls.push({fn});
        }
      }
      scope=fn;
    }
    let event,cb,receiver;
    if(type==='CallExpression'){
      const callee=node.callee,method=prop(callee);
      const [first,second]=node.arguments;
      if(method==='getElementById'&&first?.operator==='+'&&literal(first.left)&&first.right.type==='Identifier'){
        names.prefix(file,literal(first.left));
      }
      if(method==='addEventListener'){
        event=literal(first);cb=second;receiver=callee.object;
      }else if(['app','router'].includes(callee.object?.name)&&['get','post','put','delete','patch'].includes(method)&&literal(first)){
        event=method.toUpperCase()+' '+first.value;cb=node.arguments.at(-1);
      }else{
        scope.calls.push({callee,node,at:item(node,span(callee)+'()','event')});
        if(scope.item){
          if(['localStorage','sessionStorage','indexedDB'].includes(callee.object?.name)){
            let owner=scope;
            while(owner.callback)owner=owner.outer;
            if(owner.item?.kind==='function')owner.item.kind='storage';
            scope.item.kind='storage';
          }
          else if(callee.name==='fetch')scope.item.kind='request';
        }
      }
    }
    if(type==='AssignmentExpression'){
      const key=prop(node.left);
      if(/^on[a-z]+$/.test(key)&&node.right.type!=='Literal'){event=key.slice(2);cb=node.right;receiver=node.left.object}
      else if(scope.item&&['textContent','innerText','innerHTML','hidden'].includes(key)){
        if(scope.item.kind==='function')scope.item.kind='render';
        const object=node.left.object;
        const id=object?.type==='CallExpression'&&literal(object.arguments[0]);
        const text=literal(node.right)||(node.right.operator==='+'&&literal(node.right.left));
        if(id&&text&&['textContent','innerText'].includes(key))names.caption(file,id,text);
      }
    }
    if(event&&cb){
      let holder=scope;
      while(holder.outer&&!holder.bindings.has(receiver?.name))holder=holder.outer;
      const selector=receiver?.type==='CallExpression'?literal(receiver.arguments[0]):
        holder.bindings.get(receiver?.name)?.selector;
      const route=event.match(/^(GET|POST|PUT|PATCH|DELETE) (\/.*)$/);
      root.handlers.push({event,scope,cb,selector,target:selector||receiver?.name,method:route?.[1],path:route?.[2],
        at:item(node,event+(cb.name?' → '+cb.name:''),'event')});
    }
    for(const child of Object.values(node)){
      if(Array.isArray(child))for(const next of child)visit(next,node,scope);
      else if(child?.type)visit(child,node,scope);
    }
  }
  visit(tree,null,root);
  return root;
}

export function javascript(sources,links){
  const files=new Map(),globals=new Map(),roots=[],features=[],symbols=[];
  const names=controls(sources),counts=new Map();
  for(const script of scripts(sources)){
    let root;
    try{root=analyze(script,names,sources,!!links)}catch{continue} // Deep/unparseable input stays available as source.
    if(!root)continue;
    roots.push(root);files.set(root.file,root);
    for(const fn of root.defs)symbols.push(fn.item);
    if(root.classic)for(const [name,fn] of root.bindings)globals.set(name,globals.has(name)?null:fn);
  }
  function resolve(scope,expr){
    const member=expr?.type==='MemberExpression';
    const name=member?expr.object.name:expr?.name;
    if(!name)return;
    while(scope.outer&&!scope.bindings.has(name))scope=scope.outer;
    const binding=scope.bindings.has(name)?scope.bindings.get(name):scope.classic?globals.get(name):null;
    if(!binding)return;
    if(!binding.from)return member?undefined:binding;
    if(member!==(binding.key==='*'))return;
    let path=binding.from,key=member?prop(expr):binding.key;
    // Re-export chains can contain cycles and intermediary imported bindings.
    for(let links=0;path&&links<16;links++){
      const file=files.get(path),exported=file?.exports.get(key);
      const value=typeof exported==='string'?file.bindings.get(exported):exported;
      if(!value?.from)return value;
      path=value.from;key=value.key;
    }
  }
  // Follow control factories such as button(label, onClick). A callback
  // registered by the factory is a new action, not part of rendering the UI.
  const callers=new Map(),expressions=new WeakMap();
  const production=roots.some(root=>!testFile(root.file)&&(root.handlers.length||root.defs.length));
  for(const root of roots){
    if(production&&testFile(root.file))continue;
    const events=links&&new Map(root.handlers.filter(h=>h.fn?.inline).map(h=>[h.fn,h.at]));
    for(const scope of root.scopes){
      if(scope.expression)expressions.set(scope.expression,scope);
      for(const call of scope.calls){
        const fn=resolve(scope,call.callee);
        if(links&&call.at){
          let owner=scope;
          while(owner.callback)owner=owner.outer;
          links.push({from:events.get(owner)||owner.item||call.at,to:fn?.item,at:call.at,
            context:!owner.item?(owner===scope?'模块顶层':'回调'):undefined,
            method:prop(call.callee),receiver:call.callee.object?.name,
            args:call.node.arguments.slice(0,2).map(literal)});
        }
        if(!fn?.item)continue;
        if(!callers.has(fn))callers.set(fn,[]);
        callers.get(fn).push({scope,call});
      }
    }
  }
  function factory(h){
    const params=h.scope.params;
    if(h.event!=='click'||!h.cb?.name||!params)return;
    const callback=params.findIndex(param=>param.name===h.cb.name);
    const caption=params.findIndex(param=>/^(?:label|text|caption|title)$/i.test(param.name));
    if(callback<0||caption<0||!callers.has(h.scope))return;
    const actions=[];
    for(const {scope,call} of callers.get(h.scope)){
      const arg=call.node.arguments[callback],name=call.node.arguments[caption];
      const label=literal(name)||(name?.type==='ConditionalExpression'&&literal(name.alternate));
      const inline=expressions.get(arg);
      if(inline)inline.registered=true;
      if(!label||!arg)continue;
      let fn=inline||resolve(scope,arg);
      const via=scope.params?.findIndex(p=>p.name&&p.name===arg.name);
      if(!fn&&via>=0){
        const inputs=callers.get(scope)||[];
        const bindings=inputs.map(c=>resolve(c.scope,c.call.node.arguments[via]));
        if(new Set(bindings).size===1)fn=bindings[0];
      }
      if(fn?.item)actions.push({fn,label:label.slice(0,48),at:{...call.at,label},event:h.event});
    }
    return actions.length?actions:null;
  }
  const routes=new Map(),ranks=new Map();
  for(const root of roots)for(const handler of root.handlers){
    if(production&&testFile(root.file))continue;
    if(!handler.path)continue;
    if(!routes.has(handler.path))routes.set(handler.path,[]);
    routes.get(handler.path).push(handler);
  }
  function handler(h){
    const fn=h.fn||resolve(h.scope,h.cb);
    if(!fn?.urls)return fn;
    return {...fn,item:h.at,calls:fn.calls.filter(c=>!c.allows||c.allows(h.path))};
  }
  function routeFor(scope,call,fn,depth){
    const args=call.node?.arguments,first=args?.[0];
    const prefix=first?.operator==='+'&&resolve(scope,first.left)?.literal;
    const path=literal(first)||resolve(scope,first)?.literal||(prefix&&literal(first.right)&&prefix+first.right.value);
    if(!routes.has(path))return;
    const direct=call.callee.name==='fetch';
    // Also accept a project-defined wrapper that forwards parameter 0 to fetch.
    if(!direct&&(depth>1||!fn?.calls?.some(c=>c.callee?.name==='fetch'&&fn.params?.[0]?.name&&
      c.node.arguments[0]?.name===fn.params[0].name)))return;
    const options=args[1];
    const method=!direct?null:!options?'GET':literal(options.properties?.find(p=>p.key?.name==='method')?.value)?.toUpperCase();
    const matches=routes.get(path).filter(r=>!method||!r.method||r.method===method);
    return matches.length===1?matches[0]:null;
  }
  function add(name,event,at,targets,rank=4){
    const items=new Map(),seen=new Set();
    const endpoints=new Set();
    function put(section,code){
      if(!items.has(section))items.set(section,[]);
      items.get(section).push(code);
    }
    function expand(start,backend){
      const queue=start.filter(Boolean).map(fn=>({fn,depth:0}));
      const limit=seen.size+(backend?36:80);
      for(const {fn,depth} of queue){
        if(seen.size>=limit)break;
        if(!fn?.item||seen.has(fn))continue;
        seen.add(fn);
        const code=fn.item;
        if(!fn.inline&&!at.includes(code))put(backend?'接口实现':role[code.kind],code);
        // A shared renderer or dispatcher is still relevant. Don't expand
        // all of its possible branches below every unrelated action.
        if(depth>0&&callers.get(fn)?.length>=5&&fn.calls.length>4)continue;
        if(!backend&&depth>=5&&roots.length>8)continue;
        for(const call of fn.calls){
          if(call.fn?.registered)continue;
          const next=call.fn||resolve(fn,call.callee);
          if(next?.item&&!seen.has(next))queue.push({fn:next,depth:depth+Number(!next.inline)});
          if(!backend&&depth<=3){
            const route=routeFor(fn,call,next,depth);
            if(route&&!endpoints.has(route)){
              endpoints.add(route);
              put('接口入口',route.at);
            }
          }
        }
      }
    }
    expand(targets,false);
    expand(Array.from(endpoints,handler),true);
    const first=at[0],base=digest([first.file,first.start,event,first.label]);
    counts.set(base,(counts.get(base)||0)+1);
    const id='js:'+base+':'+counts.get(base);
    const files=new Set([first.file,...Array.from(items.values()).flat().map(site=>site.file)]);
    ranks.set(id,rank*100-Math.min(files.size,16));
    const category=rank<=1?'action':rank===2?'api':'event';
    const feature={id,name,category,entry:first.file+':'+first.focus+' · '+event,runIds:[],
      groups:[{name:'操作入口',items:at},...Array.from(items,([name,items])=>({name,items}))]};
    features.push(feature);
    if(links){
      const conditions=[];
      let signs=0;
      for(const fn of seen){
        signs|=fn.signs||0;
        if(fn.decisions&&conditions.length<12)conditions.push(...fn.decisions.slice(0,12-conditions.length));
      }
      if(signs||conditions.length)decisions.set(feature,{conditions,direction:signs===1?1:signs===2?-1:0});
    }
  }
  const menu=roots.filter(root=>!production||!testFile(root.file));
  for(const root of menu)root.handlers=root.handlers.flatMap(h=>factory(h)||h);
  for(const root of menu){
    for(const h of root.handlers){
      const fn=handler(h);
      const label=h.label||names.lookup(root.file,h.selector?.replace(/^#/,''));
      const action=verb.get(h.event)||h.event;
      const named=fn?.inline?fn.calls.map(c=>resolve(fn,c.callee)).find(f=>f?.item&&!f.item.label.startsWith('$(')):fn;
      const hint=named?.item?.label.split('(')[0];
      const title=h.path?h.event:label&&['click','change','submit'].includes(h.event)?label:
        [action,label||h.target,!label&&hint&&'· '+hint+'()'].filter(Boolean).join(' ').slice(0,65);
      const manual=['click','submit','change'].includes(h.event);
      const rank=h.path?2:label&&manual?/[\u4e00-\u9fff]/.test(label)?0:1:verb.has(h.event)?3:4;
      add(title,h.event,[h.at],[fn],rank);
    }
    const top=root.calls.filter(c=>c.at&&resolve(root,c.callee)?.item);
    if(top.length)add('初始化 · '+root.file,'load',top.map(c=>c.at),top.map(c=>resolve(root,c.callee)));
  }
  if(features.length>8)features.sort((a,b)=>ranks.get(a.id)-ranks.get(b.id));
  if(!features.length){
    for(const root of menu)for(const fn of root.defs){
      if(fn.outer===root)add('函数 · '+fn.item.label,'function',[fn.item],[fn]);
    }
  }
  return {features,symbols};
}
