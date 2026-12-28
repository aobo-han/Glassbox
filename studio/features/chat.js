import {api} from '../shared.js';
import {isNative} from './indexer-native.js';

// These checks also run on the server. Never send an entire File, a directory
// path, or a project object just to discuss one selected function.
function cleanText(value,limit){
  if(typeof value!=='string')return '';
  return value.trim().slice(0,limit)
    .replace(/(?:sail2026|not-right|linxia|manyu_research=[^;\s]+|(?:sk-|github_pat_|ghp_)[\w-]{12,})/gi,'[隐藏]')
    .replace(/(:\/\/)[^/\s:@]+:[^/\s@]+@/g,'$1[隐藏]@')
    .replace(/\b(?:Bearer|Basic)\s+[\w+./=-]+/gi,'[隐藏]');
}
export function cleanChatText(value,limit){
  return cleanText(value,limit)
    .replace(/((?:password|passcode|cookie|secret|token|authorization|private.?key|api.?key|口令|密码|密钥)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,'$1[隐藏]');
}

// Native code can initialize a char array or construct a string without an
// assignment. Keep ordinary comparisons like token == EOF, but not literals.
const nativeBinding=/(?:password|passcode|cookie|secret|token|authorization|private.?key|api.?key|口令|密码|密钥)\w*["']?\s*(?:\[[^\]]*\]\s*)*(?:=(?!=)|:(?!:)|\{|(?:\(|[!=]=)\s*(?:u8|[uUL])?R?["'])/i;
function allowedLine(file,code){
  if(!isNative(file))return cleanChatText(code,360)===code&&!/^\*|^[{};\s]+$/.test(code);
  return cleanText(code,360)===code&&!nativeBinding.test(code)&&
    !/^\*\/|^#\s*define\s+\w*(?:password|passcode|cookie|secret|token|authorization|private_?key|api_?key|口令|密码|密钥)\w*\s+/i.test(code);
}

export function allowedSource(file,code){
  return typeof file==='string'&&file&&cleanChatText(file,512)===file&&
    !/^(?:[a-z]:|[/\\])|[\r\n\0]|(?:^|[/\\])(?:\.\.?|\.env(?:\..*)?|credentials[^/\\]*)($|[/\\])|\.(?:pem|key|pfx)$/i.test(file)&&
    typeof code==='string'&&code&&allowedLine(file,code)&&
    !/[\r\n]|^\s*(?:\/\/|\/\*|<!--)|-----BEGIN .*PRIVATE KEY/.test(code)&&
    !(/(?:password|passcode|cookie|secret|token|authorization|api.?key|口令|密码|密钥)/i.test(code)&&/\b(?:set|get)Item\(/.test(code));
}

// The directory is useful when no run exists, but cannot substantiate a
// runtime claim. Split it out before truncating the potentially long JSON.
export function evidenceContext(value){
  let observations=value,directory='';
  if(typeof value==='string'&&value.trimStart().startsWith('{')){
    try{
      const data=JSON.parse(value);
      if(Array.isArray(data.目录)){
        directory=cleanChatText(JSON.stringify(data.目录.slice(0,14)),1600);
        const run=Array.isArray(data.当前操作?.步骤)&&data.当前操作.步骤.length?data.当前操作:null;
        const tests=Array.isArray(data.测试)?data.测试:[];
        observations=run||tests.length?JSON.stringify({当前操作:run,测试:tests}):'';
      }
    }catch{ /* A plain-text measurement may also start with a brace. */ }
  }
  return {directory,evidence:cleanChatText(observations,2400)};
}

export function scopePayload({project,scope,items,question,history=[],evidence}){
  if(!question?.trim()||question.trim().length>600)throw Error('请输入 1–600 字的问题。');
  const sources=project.sources,cache=new Map(),seen=new Set(),rows=[];
  const terms=[...new Set(question.toLowerCase().match(/[a-z_$][\w$]+|[\u4e00-\u9fff]{2}/g))].slice(0,32);
  // Prefer the selection and terms in the question. Visit the focus of each
  // function before spending the remaining budget on its surroundings.
  const ranked=items.map((item,i)=>{
    const haystack=(item.file+' '+item.label).toLowerCase();
    return {item,score:i===0?Infinity:terms.filter(term=>haystack.includes(term)).length};
  }).sort((a,b)=>b.score-a.score);
  for(const {item:{file,start,end,focus}} of ranked){
    if(!Object.hasOwn(sources,file)||typeof sources[file]!=='string'||
       !Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start)continue;
    if(!cache.has(file))cache.set(file,sources[file].split(/\r?\n/));
    const lines=cache.get(file);
    const at=Number.isInteger(focus)&&focus>=start&&focus<=end?focus:start;
    const first=Math.max(start,Math.min(at-16,end-47));
    for(let line=first;line<=Math.min(lines.length,end,first+47);line++){
      const key=file+':'+line;
      if(seen.has(key))continue;
      seen.add(key);
      const code=lines[line-1].trim();
      if(allowedSource(file,code))rows.push({file,line,code,distance:Math.abs(line-at)});
    }
    if(rows.length>=4096)break;
  }
  const snippets=rows.sort((a,b)=>a.distance-b.distance).slice(0,192)
    .sort((a,b)=>a.file.localeCompare(b.file)||a.line-b.line)
    .map(({file,line,code})=>({file,line,code}));
  if(!snippets.length)throw Error('当前范围没有可提交的源码，请选择其他功能或代码段。');
  const prior=history.filter(h=>h&&(!h.version||h.version===project.version)&&(!h.projectId||h.projectId===project.id))
    .slice(-4).map(h=>({question:cleanChatText(h.question,600),answer:cleanChatText(h.answer,800)}));
  return {name:cleanChatText(project.name,180),version:cleanChatText(project.version,128),
    scope:cleanChatText(scope,500),question:cleanChatText(question,600),
    ...evidenceContext(evidence),history:prior,snippets};
}

export async function askScope(input){
  const {signal,project}=input;
  signal?.throwIfAborted();
  const data=scopePayload(input);
  const {answer,refs}=await api('/api/studio/features/ask',data,signal);
  signal?.throwIfAborted();
  if(cleanChatText(project.version,128)!==data.version||!Array.isArray(refs)||
    refs.some(({file,line})=>{
      const row=data.snippets.find(s=>s.file===file&&s.line===line);
      return !row||project.sources[file]?.split(/\r?\n/)[line-1]?.trim()!==row.code;
    }))throw Error('引用与当前源码不符，请重新选择功能提问。');
  return {answer,refs};
}
