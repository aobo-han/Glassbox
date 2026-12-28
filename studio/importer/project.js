import {parse} from './acorn.js';
import {digest} from '../digest.js';
export {digest};

// Resolve only literal, reachable references. No user file is served by the
// host; opaque frames receive already checked strings over a dedicated port.
const limit=512*1024;
function check(ok,message){if(!ok)throw Error(message)}
const extensions=/\.(?:html?|m?js|css|json)$/i;

function resolve(raw,kind,base=''){
  const path=String(raw||'').trim();
  const ext=kind==='script'||kind==='module'?/\.m?js$/i:kind==='style'?/\.css$/i:/\.json$/i;
  const msg='只能引用目录内的相对路径：'+path.slice(0,75);
  check(path.length<=240 && !path.startsWith('/') && !/[\\:?%#<>"'\u0000-\u001f]/.test(path) && ext.test(path),msg);
  if(kind==='module')check(/^\.\.?\//.test(path),'模块路径应以 ./ 或 ../ 开头：'+path);
  const parts=base.split('/').slice(0,-1);
  for(const segment of path.split('/')){
    if(segment==='.')continue;
    if(segment==='..'){check(parts.length,msg);parts.pop();continue}
    check(segment&&!segment.startsWith('.')&&segment!=='node_modules',msg);
    parts.push(segment);
  }
  return parts.join('/');
}

const banned=new Set(('XMLHttpRequest WebSocket EventSource Worker WebTransport RTCPeerConnection navigator Notification '+
  'location history open postMessage parent top opener frames eval Function constructor WebAssembly setInterval '+
  'requestAnimationFrame sessionStorage indexedDB cookie MutationObserver ResizeObserver SharedWorker BroadcastChannel '+
  'sendBeacon alert prompt confirm').split(' '));
function analyze({file,code,offset,module}){
  const error=(line,msg)=>Error(file+' 第 '+(line+offset)+' 行：'+msg);
  let ast;
  try{ast=parse(code,{ecmaVersion:'latest',sourceType:module?'module':'script',locations:true})}
  catch(e){throw error(e.loc?.line||1,'脚本无法解析：'+e.message)}
  check(!/source(?:Mapping)?URL\s*=/.test(code),'请移除脚本中的 sourceURL 标记。');
  const imports=[],json=[],strings=new Map();
  const literal=v=>v?.type==='Literal'?v.value:v?.type==='Identifier'?strings.get(v.name):
    v?.type==='TemplateLiteral'&&!v.expressions.length?v.quasis[0].value.cooked:undefined;
  function visit(node,depth,parent){
    if(!node?.type)return;
    const {type,loc}=node,line=loc.start.line;
    if(type==='VariableDeclaration'&&node.kind==='const'){
      for(const decl of node.declarations){
        const s=literal(decl.init);
        if(decl.id.type==='Identifier'&&typeof s==='string')strings.set(decl.id.name,s);
      }
    }
    if(['ImportDeclaration','ExportAllDeclaration','ExportNamedDeclaration'].includes(type)&&node.source){
      const {start,end,value}=node.source;
      check(!node.attributes?.length,'暂不支持导入属性。');
      imports.push({start,end,to:resolve(value,'module',file),line:line+offset});
    }
    if(type==='ImportExpression'||type==='MetaProperty'||
      !depth&&(type==='AwaitExpression'||type==='ForOfStatement'&&node.await))
      throw error(line,'仅支持静态模块。请把 await 放在函数内。');
    if(type==='Identifier'&&banned.has(node.name)&&
       !(parent?.type==='Property'&&node===parent.key&&!parent.computed&&!parent.shorthand))
      throw error(line,'不支持「'+node.name+'」。请选择无外部资源、无导航的本地网页。');
    if(type==='WhileStatement'||type==='DoWhileStatement'||type==='ForStatement'&&!node.test)
      throw error(line,'请使用有明确结束条件的 for 循环。');
    if(type==='CallExpression'){
      const call=node.callee;
      const fn=call.type==='MemberExpression'?call.computed?literal(call.property):call.property.name:call.name;
      if(fn==='fetch'){
        const raw=literal(node.arguments[0]);
        if(typeof raw!=='string')throw error(line,'fetch 仅支持本地 JSON 的字面量路径或文本常量。');
        const method=node.arguments[1]?.properties?.find(p=>p.key?.name==='method'||p.key?.value==='method');
        if(method&&String(literal(method.value)).toUpperCase()!=='GET')throw error(line,'只支持 GET 本地 JSON。');
        // Like native fetch, resolve relative to the HTML document, not the JS module.
        json.push({raw,to:resolve(raw,'json'),line:line+offset});
      }
      if(fn==='setTimeout'&&Number(literal(node.arguments[1]))>1000)
        throw error(line,'定时器单次等待不能超过 1 秒。');
      if(['click','submit','requestSubmit','write','writeln'].includes(fn)&&call.type==='MemberExpression'&&
        (fn!=='write'||call.object?.name==='document'))throw error(line,'不支持主动触发的点击、提交或文档写入。');
    }
    const next=depth+Number(/Function/.test(type));
    for(const child of Object.values(node)){
      if(Array.isArray(child)){for(const v of child)if(v?.type)visit(v,next,node)}
      else if(child?.type)visit(child,next,node);
    }
  }
  visit(ast,0,null);
  return {imports,json};
}
function inspect(html,entry){
  check(!/<(?:html|body|head)\b[^>]*\son[a-z]+\s*=/i.test(html),'请移除内联事件属性，改用脚本监听。');
  const page=document.createElement('template');
  page.innerHTML=html;
  const root=page.content;
  check(root.querySelectorAll('*').length<=1600,'本地网页最多支持 1,600 个元素。');
  check(!root.querySelector('a[href],base,iframe,frame,img,embed,object,audio,video,source,track,math,meta[http-equiv],portal,foreignObject,use,template'),
    '暂不支持图片链接、跳转或内嵌页面。可使用无外部引用的行内 SVG。');
  check(!root.querySelector('[contenteditable],select[multiple],input[type=password],input[type=file]'),
    '请移除密码、上传、多选列表和富文本控件，只用演示数据。');
  for(const input of root.querySelectorAll('input,select,textarea')){
    check(!input.matches('input')||['text','search','number','button','submit','reset','checkbox','radio','hidden','range'].includes(input.type),
      '暂不支持输入框类型：'+input.type);
    check(!/(?:password|passcode|authorization|secret|token|api.?key|口令|密码|密钥)/i.test(input.name+' '+input.id+' '+input.autocomplete),
      '请使用不含敏感字段的网页。');
  }
  for(const el of root.querySelectorAll('*')){
    for(const a of el.attributes){
      const okURL=el.matches('script[src]')&&a.name==='src'||el.matches('link[href]')&&a.name==='href';
      check(!/^on/i.test(a.name)&&(!/(?:^|:)(?:href|src|srcset|action|formaction|ping|srcdoc|poster)$/i.test(a.name)||okURL),
        '不支持跳转和内联事件属性，请使用独立脚本监听。');
    }
  }
  const title=root.querySelector('title')?.textContent.trim().slice(0,48);
  const masked=html.replace(/<!--[\s\S]*?-->|(<(?:script|style|textarea)\b[^>]*>)[\s\S]*?<\/(?:script|style|textarea)\s*>/gi,
    (str,tag)=>(tag||'')+str.slice(tag?.length||0).replace(/[^\n]/g,' '));
  const locs=kind=>[...masked.matchAll(new RegExp('<(?:'+kind+')\\b[^>]*>','gi'))].map(m=>({
    name:m[0].match(/^<\w+/)[0].slice(1).toLowerCase(),
    line:html.slice(0,m.index).split('\n').length,
    offset:html.slice(0,m.index+m[0].length).split('\n').length-1
  }));
  const controls=locs('form|input|textarea|select|button');
  const nodes=[...root.querySelectorAll('form,input,textarea,select,button')];
  const accurate=nodes.length===controls.length&&controls.every((p,i)=>p.name===nodes[i].localName);
  const inputs=accurate?controls.map(({line})=>({file:entry,line})):[];
  const styles=locs('link');
  const links=[...root.querySelectorAll('link')].map((el,i)=>{
    check(el.rel==='stylesheet'&&styles[i],'当前只支持本地样式表链接。');
    return {el,file:resolve(el.getAttribute('href'),'style'),line:styles[i].line};
  });
  const starts=locs('script');
  const scriptTags=[...root.querySelectorAll('script')];
  check(scriptTags.length>0&&starts.length===scriptTags.length&&starts.length<=32,'请使用 1–32 个标准 <script> 标签。');
  const roots=scriptTags.map((node,i)=>{
    const module=node.type==='module';
    check(node.namespaceURI==='http://www.w3.org/1999/xhtml'&&
      (module||!node.type||/^(text|application)\/javascript$/i.test(node.type))&&!node.async,
      '只支持经典脚本或 type="module"；请移除 async 加载属性。');
    if(node.hasAttribute('src'))return {file:resolve(node.getAttribute('src'),'script'),module,offset:0,line:starts[i].line};
    return {code:node.textContent,module,offset:starts[i].offset,line:starts[i].line};
  });
  for(const el of root.querySelectorAll('title,meta,script,noscript'))el.remove();
  return {page,title,links,roots,inputs};
}

// The same graph walk drives directory selection and a saved/in-memory project.
// Yield each reachable file before reading it; unrelated files are never opened.
function* graph({sources,entry}){
  yield entry;
  const {page,title,links,roots,inputs}=inspect(sources[entry],entry);
  const edges=[],resources=Object.create(null),scripts=[],loaded=new Map(),active=new Set(),sequence=[];
  const edge=(from,to,line)=>edges.push({from,to,line});
  for(const {el,file,line} of links){
    yield file;edge(entry,file,line);
    const style=document.createElement('style');
    check(!/<\/style/i.test(sources[file]),'无法载入该样式表。');
    style.textContent=sources[file];el.replaceWith(style);
  }
  check(!/url\s*\(|@import/i.test(page.innerHTML),'样式需要完全离线，请移除资源链接。');
  function* walk(item){
    const {module,offset}=item;
    const file=item.file||entry;
    if(module&&item.file){
      check(!active.has(file),'检测到循环模块引用：'+file);
      if(loaded.has(file))return loaded.get(file);
      active.add(file);
    }
    if(item.file)yield file;
    const row={module,file,offset,code:item.file?sources[file]:item.code};
    const {imports,json}=analyze(row);
    const replacements=[];
    for(const imp of imports){
      edge(file,imp.to,imp.line);
      const index=yield* walk({file:imp.to,offset:0,module:true});
      replacements.push({start:imp.start,end:imp.end,index});
    }
    for(const ref of json){
      edge(file,ref.to,ref.line);
      yield ref.to;
      try{JSON.parse(sources[ref.to])}catch{throw Error(ref.to+' 不是有效 JSON。')}
      resources[ref.raw]={file:ref.to,text:sources[ref.to]};
    }
    const index=scripts.push({...row,replacements})-1;
    if(module&&item.file){loaded.set(file,index);active.delete(file)}
    return index;
  }
  for(const item of roots){
    if(item.file)edge(entry,item.file,item.line);
    sequence.push(yield* walk(item));
  }
  sequence.sort((x,y)=>Number(scripts[x].module)-Number(scripts[y].module));
  return {markup:page.innerHTML,scripts,sequence,inputs,resources,dependencies:edges,title};
}
export function compile(project){
  const steps=graph(project);
  let next=steps.next();
  while(!next.done){
    check(Object.hasOwn(project.sources,next.value),'缺少项目文件：'+next.value);
    next=steps.next();
  }
  return next.value;
}

export async function fromFiles(input,selectedEntry){
  const files=[...input];
  check(files.length&&files.length<=2500,'请选择小型网页项目目录，最多 2,500 个文件。');
  const index=new Map();
  let directory='';
  for(const f of files){
    const path=f.webkitRelativePath||f.name;
    if(!extensions.test(path))continue;
    const parts=path.split('/');
    if(f.webkitRelativePath)directory=parts.shift();
    if(parts.some(p=>!p||p.startsWith('.')||p==='node_modules'))continue;
    const name=parts.join('/');
    check(!index.has(name),'文件名重复：'+name);index.set(name,f);
  }
  const pages=[...index.keys()].filter(n=>!n.includes('/')&&/\.html?$/i.test(n));
  const entry=selectedEntry||pages.find(n=>n==='index.html')||(pages.length===1?pages[0]:'');
  check(!selectedEntry||pages.includes(selectedEntry),'请选择目录根部的 HTML 文件。');
  check(entry,'请直接选择包含 index.html 的网页目录。');
  const sources=Object.create(null);
  let bytes=0;
  const steps=graph({sources,entry});
  let next=steps.next();
  while(!next.done){
    const file=next.value;
    if(!Object.hasOwn(sources,file)){
      const f=index.get(file);
      check(f,'找不到 '+file+'，请选择包含全部引用文件的目录。');
      check(Object.keys(sources).length<=32,'单个入口最多支持 32 个引用文件。');
      bytes+=f.size;
      check(bytes<=limit,'入口与引用文件合计不能超过 512 KB。');
      sources[file]=(await f.text()).replace(/\r\n?/g,'\n');
    }
    next=steps.next();
  }
  const {title,dependencies}=next.value;
  const name=title||directory||entry;
  return {name,id:'local-'+digest([directory||name,entry]),entry,sources,dependencies,version:digest(sources)};
}
