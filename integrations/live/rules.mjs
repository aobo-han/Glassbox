// Translate bounded, static declarations into hypotheses. No evaluation of application code.
import {parse} from '@babel/parser';
import {posix} from 'node:path';
const norm=s=>s?.replace(/[^a-z0-9]/gi,'').toLowerCase();
const identifier=s=>typeof s==='string'&&/^[a-z_][\w]{0,55}$/i.test(s)&&!/pass|secret|token|cookie|email|credential|hash|api_?key/i.test(s);
const name=n=>n?.type==='Identifier'?n.name:n?.type==='MemberExpression'&&!n.computed?n.property.name:
  n?.type==='CallExpression'&&['parseFloat','parseInt','Number'].includes(n.callee?.name)?name(n.arguments[0]):undefined;
function walk(node,visit,depth=0){
  if(!node?.type||depth>100)return;
  visit(node);
  for(const k in node){
    if(['loc','extra','tokens','comments','leadingComments','trailingComments','innerComments'].includes(k))continue;
    const child=node[k];
    if(Array.isArray(child))for(const c of child)walk(c,visit,depth+1);
    else if(child?.type)walk(child,visit,depth+1);
  }
}
const literal=n=>n?.type==='JSXExpressionContainer'?literal(n.expression):
  /^(String|Numeric|Boolean)Literal$/.test(n?.type)?n.value:undefined;
const reversed={'<':'>=','<=':'>','>':'<=','>=':'<'};
export function inferRules(sources,schema){
  const tables=schema?.tables||[],rules=[],roles=[],bindings=[],transforms=[],dedup=new Set();
  let truncated=false;
  function role(s,at){
    if(!identifier(s))return;
    const key=s.replace(/^role_/i,'').toLowerCase();
    if(!roles.some(r=>r.name===key)&&roles.length<48)roles.push({name:key,...at});
    return key;
  }
  function add(field,kind,description,at,extra={}){
    if(!identifier(field))return;
    const key=[at.table,at.file,field,description].join('|');
    if(dedup.has(key))return;
    if(rules.length>=420){truncated=true;return}
    dedup.add(key);
    rules.push({id:'r'+rules.length,field,kind,description,...at,...extra,status:'candidate',runIds:[]});
  }
  function bound(field,op,value,at,length=false){
    if(!Number.isFinite(value)||Math.abs(value)>1e8)return;
    add(field,length?'length':'range',(length?'长度 ':'')+op+' '+value,at,{op,value});
  }
  for(const t of tables){
    const at={table:t.name,origin:'数据库'};
    for(const col of t.columns){
      const f=col.name;
      if(col.primary)continue;
      if(col.references)add(f,'foreign','引用 '+col.references.table+'.'+col.references.column,at,{parent:col.references.table});
      if(col.unique)add(f,'unique','单列唯一',at);
      if(!col.nullable)add(f,'notNull','不允许 NULL',at);
      if(col.values?.length){
        add(f,'enum','取值 '+col.values.join(' / '),at,{values:col.values});
        if(/^role$/i.test(f))col.values.forEach(v=>role(v,at));
      }
      bound(f,'<=',col.maxLength,at,true);
      bound(f,'>=',col.min,at);bound(f,'<=',col.max,at);
    }
    for(const check of t.checks||[]){
      const m=/^(\w+)\s*(>=|<=|>|<)\s*(-?[\d.]+)$/.exec(check);
      if(m)bound(m[1],m[2],Number(m[3]),at);
    }
  }
  let budget=3800000;
  const mounts=new Map(),routes=new WeakMap();
  for(const [file,src] of Object.entries(sources)){
    if(!/\.[mc]?[jt]sx?$/i.test(file)||typeof src!=='string')continue;
    if(src.length>280000||(budget-=src.length)<0){truncated=true;continue}
    let tree;
    try{tree=parse(src,{sourceType:'unambiguous',plugins:['jsx','typescript','decorators-legacy'],attachComment:false})}
    catch{truncated=true;continue}
    const address=n=>({origin:file.startsWith('server/')?'服务源码':'页面源码',file,line:n.loc.start.line});
    const derived=new Map(),calls=[],imports=new Map();
    walk(tree,n=>{
      const at=address(n);
      if(n.type==='ImportDeclaration'&&n.source.value.startsWith('.')){
        for(const spec of n.specifiers.filter(s=>s.type==='ImportDefaultSpecifier'))
          imports.set(spec.local.name,posix.join(posix.dirname(file),n.source.value).replace(/\.js$/,''));
      }
      if(n.type==='VariableDeclarator'&&name(n.init?.callee)==='require'){
        const path=literal(n.init.arguments[0]);
        if(typeof path==='string'&&path.startsWith('.'))imports.set(name(n.id),posix.join(posix.dirname(file),path).replace(/\.js$/,''));
      }
      if(n.type==='JSXOpeningElement'&&['input','select','textarea'].includes(n.name.name)){
        const attrs=Object.fromEntries(n.attributes.filter(a=>a.name).map(a=>[a.name.name,a.value==null?true:literal(a.value)]));
        const boundField=name(n.attributes.find(a=>a.name?.name==='value')?.value?.expression);
        const f=[attrs.name,attrs.id,boundField].find(identifier);
        if(!identifier(f)||attrs.type==='password')return;
        const hints=[attrs.name,attrs.id,attrs.placeholder,attrs['aria-label']].filter(v=>typeof v==='string'&&v.length<55&&/[a-z]/i.test(v)&&!v.includes('@'));
        if(bindings.length<400)bindings.push({field:f,hints,...at});
        if(attrs.required===true)add(f,'required','页面要求填写',at);
        for(const k of ['min','max','minLength','maxLength'])if(attrs[k]!=null)bound(f,k.startsWith('min')?'>=':'<=',Number(attrs[k]),at,k.endsWith('Length'));
      }
      if(n.type==='BinaryExpression'&&/^(?:user)?role$/i.test(name(n.left)))role(literal(n.right),at);
      if(n.type==='CallExpression'){
        const fn=name(n.callee);
        const path=literal(n.arguments[0]);
        if(typeof path==='string'&&/^\/[\w:/-]*$/.test(path)){
          if(fn==='use'&&imports.has(name(n.arguments.at(-1)))){
            const target=imports.get(name(n.arguments.at(-1)));
            mounts.set(target,mounts.has(target)?null:path);
          }
          if(/^(get|put|post|patch|delete)$/.test(fn))for(const arg of n.arguments.slice(1))routes.set(arg,{path,method:fn.toUpperCase()});
          // Bind a null guard to the field it reads in this handler. Do not
          // apply a local variable alias to another endpoint in the same file.
          if(fn==='get'&&file.startsWith('server/')){
            const handler=n.arguments.at(-1),locals=new Map();
            if(handler?.body)walk(handler.body,x=>{
              if(x.type==='VariableDeclarator'&&x.init?.type==='MemberExpression'&&x.id.type==='Identifier')
                locals.set(x.id.name,name(x.init));
              if(x.type!=='IfStatement')return;
              const tests=x.test.operator==='||'?[x.test.left,x.test.right]:[x.test];
              const field=locals.get(name(tests[0].left));
              if(!identifier(field)||!tests.every(t=>['==','==='].includes(t.operator)&&locals.get(name(t.left))===field&&
                (t.right.type==='NullLiteral'||name(t.right)==='undefined')))return;
              const rejection=/^\s*\{?\s*return\s+\w+\.status\(\s*(4\d\d)\s*\)/.exec(src.slice(x.consequent.start,x.consequent.end));
              const candidates=tables.filter(t=>t.columns.some(c=>c.name===field));
              if(rejection&&candidates.length===1)add(field,'guard','读取 '+path+' 前需要设置该字段',
                {...address(x),table:candidates[0].name},{route:{method:'GET',path},rejectCode:Number(rejection[1])});
            });
          }
        }
        if(/^(requireRoles?|hasRole|allowRoles?|authorizeRoles?|checkRoles?|rolesAllowed)$/i.test(fn)){
          const names=n.arguments.flatMap(a=>a.elements||[a]).map(a=>role(literal(a),at)).filter(Boolean);
          const route=routes.get(n);
          if(names.length)add('role','access',(route?route.method+' '+route.path+' · ':'')+'角色条件：'+names.join(' / '),at,{allowed:names,route});
        }
        if(n.callee.type==='Identifier'&&n.arguments.length>=2)calls.push(n);
      }

      if(n.type==='ObjectProperty'&&!file.startsWith('server/')){
        const v=n.value,rounded=v.type==='CallExpression'&&name(v.callee?.object)==='Math'&&name(v.callee)==='round';
        const expr=rounded?v.arguments[0]:v;
        if(expr?.type==='BinaryExpression'&&expr.operator==='*'){
          const scale=literal(expr.right),from=name(expr.left),field=name(n.key);
          if(identifier(field)&&identifier(from)&&Number.isInteger(scale)&&scale>1&&scale<=100000&&transforms.length<80){
            transforms.push({from,field,scale,rounded,...at});
            add(field,'transform',from+' × '+scale+(rounded?' 后取整':''),at);
          }
        }
      }
      if(n.type==='ObjectProperty'&&n.value?.type==='CallExpression'){
        const f=name(n.key),chain=[];
        let expr=n.value;
        while(expr?.type==='CallExpression'&&expr.callee.type==='MemberExpression'){
          chain.push([name(expr.callee),literal(expr.arguments[0]),address(expr.callee.property)]);
          expr=expr.callee.object;
        }
        if(name(expr)!=='z'||!chain.length)return;
        const type=chain.at(-1)[0];
        if(!['number','string'].includes(type))return;
        for(const [method,v,pos] of chain){
          const op=({gt:'>',gte:'>=',lt:'<',lte:'<=',min:'>=',max:'<=',length:'='})[method];
          if(op)bound(f,op,v,pos,type==='string');
          if(method==='positive')bound(f,'>',0,pos);
        }
      }
      if(n.type==='IfStatement'&&n.test.type==='BinaryExpression'&&reversed[n.test.operator]){
        const test=n.test,body=src.slice(n.consequent.start,n.consequent.end);
        if(/^\s*\{?\s*(?:throw\s|return\s+\w+\.status\(\s*4\d\d\s*\))/.test(body)){
          const f=name(test.left),other=name(test.right),op=reversed[test.operator];
          if(identifier(other))add(f,'compare',op+' '+other,at,{op,other});
          else bound(f,op,literal(test.right),at);
        }
      }
      if(n.type==='VariableDeclarator'&&n.init?.type==='ArrowFunctionExpression'&&n.init.params.length>=2){
        const args=n.init.params.map(name);
        walk(n.init.body,x=>{
          if(x.type!=='BinaryExpression'||x.operator!=='*'||literal(x.right)!==100||x.left.operator!=='/')return;
          const i=args.indexOf(name(x.left.left)),j=args.indexOf(name(x.left.right));
          if(i>=0&&j>=0&&i!==j&&args[i]&&args[j])derived.set(name(n.id),{i,j,at:address(x)});
        });
      }
    });
    for(const call of calls){
      const d=derived.get(name(call.callee));
      if(!d)continue;
      const f=name(call.arguments[d.i]),other=name(call.arguments[d.j]);
      if(identifier(other)&&identifier(f)&&norm(f)!==norm(other)){
        add(f,'ratio','÷ '+other+' × 100；超出 100% 是否允许？',d.at,{other,hypothesis:true,callLine:call.loc.start.line});
      }
    }
  }
  for(const r of rules.filter(r=>r.route)){
    const prefix=mounts.get(r.file.replace(/\.js$/,''));
    if(prefix)r.endpoint=posix.join(prefix,r.route.path);
  }
  return {tables:tables.length,schema:tables,roles,rules,bindings,transforms,truncated,metadata:!!schema};
}
