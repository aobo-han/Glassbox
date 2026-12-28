import {digest} from '../digest.js';
import {isNative,sourceFeature} from './source-files.js';

export {isNative};

// Shared by the editor and by callers that retain only indexFeatures().
// Keep the detailed ranges out of directory exports and model payloads.
const spans=new WeakMap();
export const bodyInfo=definition=>spans.get(definition);

// This is a source navigator, not a compiler. Never expand includes or macros,
// infer receiver types, or treat a matching spelling as runtime evidence.
const identifier=/^[_\p{ID_Start}][_\p{ID_Continue}]*$/u;
const control=new Set(['if','else','switch','while','for','catch','sizeof','decltype','alignof','noexcept','requires']);
const input=new Set(['scanf','fscanf','sscanf','gets','fgets','getchar','fread','getline']);
const output=new Set(['printf','fprintf','sprintf','puts','fputs','putchar','fwrite']);

// Skip literals, directives and comments before matching parentheses and
// braces. Keep physical line numbers, including continued preprocessor lines.
function tokens(text,macros){
  const re=/\s+|\/\/(?:\\\r?\n|[^\n])*|\/\*[\s\S]*?(?:\*\/|$)|#(?:\\\r?\n|[^\n])*|(?:u8|u|U|L)?R"([^\s()\\]{0,16})\(|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|[_\p{ID_Start}][_\p{ID_Continue}]*|[0-9](?:'?\w)*|::|->|<<|>>|./gu;
  const out=[],stack=[],conditions=[];
  let line=1,lineStart=0,skip=false,m;
  while((m=re.exec(text))){
    const value=m[0],at=line,column=m.index-lineStart;
    if(m[1]!==undefined){
      const end=')'+m[1]+'"',index=text.indexOf(end,re.lastIndex);
      re.lastIndex=index<0?text.length:index+end.length;
    }
    for(let i=m.index;i<re.lastIndex;i++)if(text[i]==='\n'){line++;lineStart=i+1}
    if(value.startsWith('#')){
      // Recognize only literal #if 0 / #if 1. Unknown conditions, including
      // ordinary header guards, contribute candidates from either branch.
      const [,directive,expr]=value.match(/^#\s*(\w+)\s*([^\n]*)/)||[];
      if(['if','ifdef','ifndef'].includes(directive)){
        const known=directive==='if'?expr?.trim():'';
        conditions.push({outer:skip,taken:known==='1'});
        skip=skip||known==='0';
      }else if(conditions.length&&(directive==='else'||directive==='elif')){
        const branch=conditions.at(-1);
        skip=branch.outer||branch.taken||directive==='elif'&&expr.trim()==='0';
        if(directive==='elif'&&expr.trim()==='1')branch.taken=true;
      }else if(conditions.length&&directive==='endif')skip=conditions.pop().outer;
      const name=value.match(/^#\s*define\s+(\w+)/)?.[1];
      if(name&&!skip)macros.add(name);
      continue;
    }
    if(skip||m[1]!==undefined||/^(?:\s|\/\/|\/\*|"|')/.test(value))continue;
    // Large generated translation units remain available as plain source.
    if(out.length>=250000)return [];
    const token={value,line:at,offset:m.index,column};
    if(value==='('||value==='{')stack.push(out.length);
    if(value===')'||value==='}'){
      const open=stack.pop();
      if(out[open]?.value!==(value===')'?'(':'{'))return [];
      token.pair=open;
      out[open].pair=out.length;
    }
    out.push(token);
  }
  return out;
}

// Only descend into ordinary statement blocks. A lambda or local class can
// contain its own return statements, which must not be attributed to main.
function statementBlock(list,j){
  const before=list[j-1];
  if(['{','}',';',':','else','do','try'].includes(before.value))return true;
  if(before.value!==')')return false;
  const word=list[before.pair-1]?.value;
  return ['if','while','for','switch','catch'].includes(word)||
    word==='constexpr'&&list[before.pair-2]?.value==='if';
}

// Only follow a direct spelling like f() or util::f(). Receiver types,
// function pointers, overloaded names and macro arguments need a compiler.
function body(list,begin,end,fn,params){
  const val=i=>list[i]?.value;
  for(let j=begin;j<end;j++){
    const word=val(j),next=val(j+1),prev=val(j-1);
    if(word==='{'&&!statementBlock(list,j)){
      const close=list[j].pair;
      fn.span.hidden.push({start:list[j].line,from:list[j].column+1,end:list[close].line,to:list[close].column});
      for(let k=j+1;k<close;k++){
        if(val(k)==='return')fn.span.marks.push({kind:'nested',focus:list[k].line,column:list[k].column});
      }
      j=close;
      continue;
    }
    if(!identifier.test(word)||prev==='.'||prev==='->')continue;
    const simple=prev!=='::'||val(j-2)==='std';
    const {line:focus,column}=list[j];
    if(simple){
      let kind;
      if(/^(if|switch|while|for)$/.test(word))kind='branch';
      else if(next==='('&&input.has(word)||word==='cin'&&next==='>>')kind='input';
      else if(next==='('&&output.has(word)||word==='cout'&&next==='<<')kind='output';
      if(kind)fn.span.marks.push({kind,focus,column,label:word+' · 第 '+focus+' 行'});
    }
    if(next!=='('||control.has(word)||params.has(word)||fn.calls.length>=80)continue;
    let first=j;
    while(first-2>=begin&&val(first-1)==='::'&&identifier.test(val(first-2)))first-=2;
    const before=val(first-1);
    if(before==='.'||before==='->'||identifier.test(before||'')&&!/^(return|co_return|else|throw)$/.test(before))continue;
    const target=list.slice(first,j+1).map(t=>t.value).join('');
    fn.calls.push({target,word,focus,column});
  }
}

function examine(file,text,macros){
  const list=tokens(text,macros),defs=[],scopes=[];
  const val=i=>list[i]?.value;
  let start=0;
  for(let i=0;i<list.length;i++){
    if(val(i)==='}')scopes.pop();
    if([';','}'].includes(val(i))||val(i)===':'&&/^(public|private|protected)$/.test(val(i-1))){
      start=i+1;
      continue;
    }
    if(val(i)!=='{'||list[i].pair===undefined)continue;
    const end=list[i].pair,head=list.slice(start,i).map(t=>t.value);
    const scope=head.findLastIndex(v=>/^(?:class|struct|namespace|union)$/.test(v));
    if((scope>=0&&!head.includes('('))||head.length===1&&head[0]==='extern'){
      let name=scope>=0?head[scope+1]:'';
      if(head[scope]==='namespace')name=head.slice(scope+1).join('');
      scopes.push({name,internal:head[scope]==='namespace'&&!name});
      start=i+1;
      continue;
    }
    let close=i-1;
    while(/^(?:const|noexcept|override|final|volatile|&)$/.test(val(close)))close--;
    if(head.includes('->'))close=start+head.lastIndexOf('->')-1;
    if(val(close)===')'&&val(list[close].pair-1)==='noexcept')close=list[close].pair-2;
    if(val(close)===')'){
      const at=list[close].pair-1,name=val(at);
      let first=at;
      while(first-2>=start&&val(first-1)==='::'&&identifier.test(val(first-2)))first-=2;
      const prefix=head.slice(0,first-start);
      if(first>start&&identifier.test(name||'')&&!control.has(name)&&
         !prefix.some(v=>/^(?:=|:|\(|\)|return|operator)$/.test(v))){
        const local=list.slice(first,at+1).map(t=>t.value).join('');
        const full=[...scopes.map(s=>s.name).filter(Boolean),local].join('::');
        const item={file,start:list[start].line,end:list[end].line,focus:list[at].line,label:full+'()',kind:'function'};
        const internal=prefix.includes('static')||scopes.some(s=>s.internal);
        const type=head.includes('->')?head.slice(head.lastIndexOf('->')+1):prefix;
        const result=type.filter(v=>!['inline','static','extern','constexpr','consteval','const','virtual'].includes(v)).join(' ');
        const span={from:list[start].column,to:list[end].column+1,column:list[at].column,result,hidden:[],marks:[]};
        const fn={name:full,item,offset:list[at].offset,internal,calls:[],span};
        const params=new Set(list.slice(at+2,close).map(t=>t.value));
        body(list,i+1,end,fn,params);
        defs.push(fn);
      }
    }
    i=end;start=end+1;
  }
  return defs;
}

export function native(sources){
  const functions=[],files=[],macros=new Set(),names=new Map();
  for(const [file,text] of Object.entries(sources)){
    if(!isNative(file)||!text?.trim())continue;
    const defs=examine(file,text,macros);
    if(!defs.length)files.push(sourceFeature(file,text));
    for(const [i,fn] of defs.entries()){
      const previous=defs[i-1];
      if(previous?.item.end===fn.item.start){
        previous.span.sharedEnd=true;
        fn.span.sharedStart=true;
      }
      functions.push(fn);
      names.set(fn.name,names.has(fn.name)?null:fn);
    }
  }
  functions.sort((a,b)=>Number(b.name==='main')-Number(a.name==='main'));
  const features=functions.map(({name,item,offset,calls,span})=>{
    const {file,focus}=item;
    if(span.sharedStart&&item.start===focus||span.sharedEnd&&item.end===focus)item.column=span.column;
    spans.set(item,span);
    const groups=[{name:'函数定义',items:[item]}];
    const scope=name.includes('::')?name.slice(0,name.lastIndexOf('::')+2):'';
    for(const {target,word,focus:line,column} of calls){
      const key=target.includes('::')?target:scope+target;
      const fn=names.get(key);
      if(!fn||macros.has(word)||fn.internal&&fn.item.file!==file)continue;
      const pos={...item,focus:line,column,kind:'call',label:target+'() · 第 '+line+' 行'};
      groups.push({name:'可能调用 '+target,items:[pos,fn.item]});
    }
    // Keep the project-wide directory compact. The active walkthrough uses
    // the full, column-aware list so a late cursor position remains reachable.
    const marks=span.marks.filter(m=>m.kind!=='nested').slice(0,24).map(mark=>({...item,...mark}));
    for(const [title,kind] of [['输入与输出','io'],['分支与循环','branch']]){
      const items=marks.filter(m=>kind==='io'?m.kind!=='branch':m.kind==='branch');
      if(items.length)groups.push({name:title,items});
    }
    return {id:'native:'+digest([file,name,offset]),name,entry:file+':'+focus,runIds:[],groups};
  });
  return {features:features.concat(files),symbols:functions.map(fn=>fn.item)};
}
