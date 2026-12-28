import {decisionInfo} from '../studio/features/indexer-js.js';

// A last resort when the question contains no exact entry name. Match the
// user's words against this snapshot, never against a fixed list of projects.
// The phrases below suggest where to look; only parsed calls are evidence of
// a storage operation. No code, tests or model requests run during retrieval.
const topics=[
  ['步骤或位置',/位置|哪一步|步骤|第\s*[一二三四五六七八九十百\d]+\s*步|position|step/i,
    /进度|位置|步骤|progress|cursor|step|focus|offset|position/i],
  ['阅读进度',/阅读进度|页码|页数|书目|第\s*[一二三四五六七八九十百\d]+\s*[页章]|翻页|读到|上次看到|page|chapter/i,
    /进度|书目|页数|阅读|progress|page|chapter/i],
  ['进度',/进度|progress/i,/进度|位置|步骤|页数|阅读|progress|cursor|step|focus|offset|position|chapter|pages\b/i],
  ['收藏',/收藏|书签|星标|点亮.*星|喜欢|bookmark|favou?rite/i,/收藏|书签|星标|喜欢|bookmark|favou?rite|starred/i],
  ['购物车',/购物车|加购|购物袋|cart|basket/i,/购物车|加购|购物袋|cart|basket/i],
  ['草稿',/草稿|没写完|写到一半|没发出去的|打到一半|draft/i,/草稿|draft/i],
  ['显示偏好',/深色|浅色|夜间|暗色|黑夜|黑暗模式|亮色|主题|配色|换肤|皮肤|dark mode|theme/i,/深色|浅色|夜间|暗色|主题|配色|皮肤|theme|dark|palette|skin/i],
  ['语言',/语言|中英文|切成英文|切成中文|语种|language|locale/i,/语言|语种|language|locale|lang\b|i18n/i],
  ['字号',/字号|字体|字太[小大]|放大文字|font.?size/i,/字号|字体|font|text.?size/i],
  ['声音',/静音|声音|音量|音效|volume|mute/i,/静音|声音|音量|音效|volume|mute|sound|audio/i],
  ['通知',/通知|消息提醒|推送|notification/i,/通知|提醒|推送|notif|alert|remind/i],
  ['注册',/注册|创建.*账[号户]|新建.*用户|sign.?up|register/i,/注册|创建.*账[号户]|sign.?up|register/i],
  ['登录',/登录|登陆|登入|登不|进不去|密码|口令|login|sign.?in/i,/登录|登陆|登入|密码|口令|login|sign.?in|authen/i],
  ['查询',/搜索|搜不|搜到|查找|筛选|过滤|search|filter/i,/搜索|查询|查找|筛选|过滤|search|filter/i],
  ['计数',/计数|次数|积分|分数|得分|\bcount|score/i,/计数|次数|积分|分数|得分|(?<!ac)count|score|points/i]
];
const save=/保存|记住|存下|存到|存[在到]?哪|存了|存的|保留|写[到进入]|存储|持久|save|persist/i;
export const reopen=/重开|重启|重载|刷新|(?:重新|再次?|下次|第二次|下回|又)\s*(?:打开|进|来|启动)|打开[后时]|关闭后|关掉.*打开|还在|找回|读回|恢复|丢了|消失|不见了|没(?:有)?记住|reload|reopen|refresh/i;
const removal=/删除|删掉|移除|抹掉|清空|清除|清理|取消收藏|remove|delete|clear/i;
export const storing=q=>reopen.test(q)||save.test(q)||/数据库|哪张表|读取|加载|取回|localStorage|sessionStorage|IndexedDB/i.test(q);
export const requesting=q=>/请求|接口|后端|服务端|发到哪|发给谁|fetch|xhr|\/api\//i.test(q);
// Only drop a rejected clause when there is an explicit correction. "是不是"
// and ordinary questions about two controls must retain both alternatives.
export function affirmedQuestion(q){
  const match=q.match(/(?<!是)不是.{1,240}?(?:而是|[，,；;]\s*(?:是(?!不是)|(?:请|帮我)?(?:查找|定位))|(?:我(?:想要|想|要)?|这里)(?:问|说|指|看|找|查找|定位|知道)(?:的是|的是指|一下|的)?)[\s:：]*(.+)/);
  if(match)return match[1];
  return q.replace(/[，,；;]\s*(?:而)?不是(?!不是|说|应该|必须).+$/,'').trim();
}
function direction(text){
  const up=/增加|加[一到满不上号1]|再加|变多|调[高大]|升高|上调|提高|上涨|往上|递增|放大|增大|增多|变大|多加|加分|[+＋]1|^([+＋]|加)$|\b(?:add|inc|increment|increase|plus|raise)\b/i.test(text);
  const down=/减少|减[一到完不下号1]|再减|变少|调[低小]|降低|下调|下降|往下|递减|缩小|减小|变小|扣分|扣除|[-－−]1|^([-－−]|减)$|\b(?:dec|decrement|decrease|minus|lower|subtract)\b/i.test(text);
  return up===down?0:up?1:-1;
}
export function branchAnswer(f,q){
  const limit=/上下限|上限|下限|限制|阈值|边界|最多|最少|最大|最小|封顶|到顶|不动|不再|不能继续|不能再|无法继续|无法再|加不|减不|不让|不涨|卡在|临界/.test(q);
  if(!limit&&!/判断|条件|分支|拦住|提前返回|怎么停|为什么停/.test(q))return;
  if(!f.id.startsWith('js:'))return;
  const facts=decisionInfo(f);
  if(!facts?.conditions.length)return {text:'暂未识别到这个入口的条件判断，不能确定限制来自哪里。',sites:[]};
  const bounds=facts.conditions.filter(s=>s.bound);
  const sites=(limit&&bounds.length?bounds:facts.conditions).map(({file,line,column,label})=>({file,line,column,label}));
  return {text:'「'+f.name+'」相关的源码条件：'+sites.slice(0,3).map(s=>s.label).join('；')+'。是否命中需运行核对。',sites};
}
const generic=/^(?:打开|关闭|刷新|重开|重启|恢复|重新打开|提交|保存|写入|读取|继续|返回|重新加载|确认|确定|加载|取消|清除|删除|切换|下一步|开始|查看|添加|更新|设置|save|submit|reset|close|open|refresh|continue)$/i;
function* mentions(text,name){
  // Match whole Latin identifiers, including identifiers next to Han text.
  if(!name)return;
  for(let pos=text.indexOf(name);pos!==-1;pos=text.indexOf(name,pos+1)){
    if(/^\w/.test(name)&&/\w/.test(text.charAt(pos-1))||
       /\w$/.test(name)&&/\w/.test(text.charAt(pos+name.length)))continue;
    yield pos;
  }
}
const mentioned=(text,name)=>!mentions(text,name).next().done;
export function namedFeatures(features,q,term){
  const exact=term&&(!generic.test(term)||term===q)?features.filter(f=>f.name===term):[];
  if(exact.length)return exact;
  const text=q.toLowerCase(),quoted=new Set(Array.from(text.matchAll(/[「“"‘']([^」”"’']+)[」”"’']/g),m=>m[1].trim()));
  const candidates=[],spans=[];
  for(const f of features){
    if(f.category!=='action'&&f.category!=='api'&&!f.id.startsWith('native:'))continue;
    const name=f.name.toLowerCase();
    if(name.length<2&&!quoted.has(name)&&!text.includes(name+'('))continue;
    for(const pos of mentions(text,name)){
      const end=pos+name.length;
      if(generic.test(name)&&!quoted.has(name)&&!f.id.startsWith('native:')){
        // "保存在哪" asks about persistence, not necessarily an unrelated
        // button named 保存. Keep an explicitly targeted button or comparison.
        const before=text.slice(0,pos),after=text.slice(end);
        if(!/(?:点|点击|按|按下|选择|触发)(?:了|一下)?\s*$/.test(before)&&
          !/^\s*(?:这个)?(?:按钮|控件|选项)/.test(after)&&
          !/(?:和|与|跟|、|或|还是)\s*$/.test(before)&&!/^\s*(?:和|与|跟|、|或|还是)/.test(after))continue;
      }
      spans[pos]=Math.max(spans[pos]||0,end);
      candidates.push({f,pos,end});
    }
  }
  // "取消收藏" alone is one control. "收藏和取消收藏" names two.
  let furthest=0;
  for(let i=0;i<spans.length;i++){
    if(spans[i]>furthest)furthest=spans[i];
    else spans[i]=0;
  }
  const names=[...new Set(candidates.filter(c=>spans[c.pos]===c.end).map(c=>c.f))];
  if(names.length>1){
    const qualified=names.filter(f=>mentioned(text,first(f).file.toLowerCase()));
    if(qualified.length)return qualified;
    const files=names.filter(f=>mentioned(text,first(f).file.split('/').at(-1).toLowerCase()));
    if(files.length)return files;
  }
  return names;
}
const writeName=/保存|写入|记下|记录|提交|save|store|persist|write|submit/i;
const excluded=/保存|点击|打开|关闭|按钮|页面|功能|数据|哪里|为什么|什么|怎么|重新|刷新|之后|现在|显示|切换|输入|运行|开始|继续|查看|还是|项目|操作|一次|能否|已经|这个|那个|进行|系统|内容|当前|回到|代码|源码|写入|读回|读取|存储|读写|实现/g;
const first=f=>f.groups[0].items[0];
const loc=(f,item,label)=>({file:item.file,line:item.focus,column:item.column,featureId:f.id,label});
const words=s=>s.toLowerCase().replace(excluded,' ').match(/[\p{Script=Han}]{2,}|[a-z]{3,}/gu)||[];

// Match partial, project-specific UI text too (e.g. a noun inside a longer
// button label or console prompt). Never treat a match as a runtime fact.
function overlap(label,question){
  for(const word of words(label)){
    if(mentioned(question,word))return word;
    if(/^[a-z]/.test(word))continue;
    for(let i=0;i<word.length-1;i++){
      const part=word.slice(i,i+2);
      if(question.includes(part))return part;
    }
  }
}

export function intentFinder(features,calls,rows,js){
  const outgoing=new Map(),readers=new Map();
  const webStorage=c=>['localStorage','sessionStorage'].includes(c.receiver);
  const key=c=>c.args[0]!=null?c.receiver+':'+c.args[0]:null;
  for(const c of calls){
    if(!outgoing.has(c.from))outgoing.set(c.from,[]);
    outgoing.get(c.from).push(c);
    if(webStorage(c)&&c.method==='getItem'&&key(c)){
      if(!readers.has(key(c)))readers.set(key(c),[]);
      readers.get(key(c)).push(c.at);
    }
  }
  // Retain only the matching source positions, not copies of function bodies.
  const hints=new Map();
  function stateHints(i){
    if(hints.has(i))return hints.get(i);
    const matches=new Map();
    const lines=rows(i.file);
    for(let line=i.start;line<=Math.min(i.end,i.start+19);line++){
      // Web Storage keys come from parsed calls below. Raw constants, comments
      // and adjacent inline actions on a compact line are not state variables.
      const sample=lines[line-1]?.slice(0,200).replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*.*?\*\/|\/\/.*/g,' ');
      if(!sample||/^\s*(?:\/\/|\/\*|\*)/.test(sample))continue;
      for(const topic of topics){
        if(!matches.has(topic)&&topic[2].test(sample))matches.set(topic,{file:i.file,focus:line});
      }
    }
    hints.set(i,matches);
    return matches;
  }
  const index=new Map();
  for(const f of features){
    if(!f.category&&!f.outputs?.length)continue;
    const items=f.groups.flatMap(g=>g.items);
    const edges=[...new Set(items)].flatMap(i=>outgoing.get(i)||[]);
    const helpers=new Set(edges.filter(c=>c.receiver==='indexedDB'&&c.method==='open').map(c=>c.from));
    const stores=new Set([...helpers,...edges.filter(c=>helpers.has(c.to)).map(c=>c.from)]);
    const writes=edges.filter(c=>webStorage(c)&&c.method==='setItem'||stores.has(c.from)&&['put','add'].includes(c.method));
    const reads=edges.filter(c=>webStorage(c)&&c.method==='getItem'||stores.has(c.from)&&['get','getAll'].includes(c.method));
    const removes=edges.filter(c=>webStorage(c)&&['removeItem','clear'].includes(c.method));
    const requests=edges.filter(c=>c.at.label==='fetch()');
    // The caller often names the state being persisted, while a storage
    // helper may only say set(value). Limit this cue to the write and its
    // immediate callers. Never quote raw source in a suggestion.
    const writers=new Set(writes.map(c=>c.from));
    const context=new Set([...writers,...edges.filter(c=>writers.has(c.to)).map(c=>c.from)]);
    const state=new Map(),keys=new Map();
    const web=[...writes,...reads,...removes].filter(c=>webStorage(c)&&key(c));
    for(const c of web)for(const t of topics){
      if(t[2].test(c.args[0]))keys.set(t,c.at);
    }
    for(const i of context)for(const [topic,site] of stateHints(i)){
      if(!state.has(topic))state.set(topic,site);
    }
    const caption=[f.name,...(f.outputs||[]).map(o=>o.title)].join(' ');
    const symbols=items.slice(0,10).map(i=>i.label.split('(')[0]).join(' ');
    const sign=direction(f.name)||decisionInfo(f)?.direction||direction(symbols.replace(/([a-z])([A-Z])/g,'$1 $2'));
    index.set(f,{f,writes,reads,removes,requests,caption,symbols,state,keys,web,sign});
  }

  function request(f){
    const {requests=[]}=index.get(f)||{};
    const routes=f.groups.filter(g=>g.name==='接口入口'||g.name==='接口实现').flatMap(g=>g.items);
    if(!requests.length&&!routes.length)return;
    const sites=requests.map(c=>loc(f,c.at,'请求候选 · fetch()'));
    sites.push(...routes.map(i=>loc(f,i,'接口候选 · '+i.label)));
    return {text:'源码中的请求候选位置。是否实际发出、后端是否接收，需要运行核对。',sites};
  }

  // An initial read can be outside the selected action. A shared *literal*
  // key in the same API is a lead, not proof of a shared browser origin.
  function storage(f,q){
    const entry=index.get(f);
    if(entry?.removes.length&&(removal.test(q)||!entry.writes.length&&!entry.reads.length)){
      return {text:'找到清除存储的源码位置，实际是否移除需运行核对。',
        sites:entry.removes.map(c=>loc(f,c.at,c.receiver+'.'+c.method+'()'+(key(c)?' · '+c.args[0]:'')))};
    }
    const evidence=js.storage(f,q);
    if(!evidence)return;
    const extra=[];
    const seen=new Set(evidence.sites.map(s=>s.file+':'+s.line));
    for(const c of index.get(f)?.writes||[]){
      if(!webStorage(c)||!key(c))continue;
      for(const item of readers.get(key(c))||[]){
        const id=item.file+':'+item.focus;
        if(seen.has(id))continue;
        seen.add(id);
        extra.push(loc(f,item,'同名存储键的读取候选 · '+item.label));
        if(extra.length>=5)break;
      }
      if(extra.length>=5)break;
    }
    if(!extra.length)return evidence;
    const read=reopen.test(q)||/读取|加载|取回/.test(q);
    const summary=read?js.storage(f,'').text:evidence.text;
    return {text:summary+' 另有同名键的读取候选，需核对页面来源和运行结果。',
      sites:read?[...extra,...evidence.sites]:[...evidence.sites,...extra]};
  }
  function suggest(q,current){
    const again=reopen.test(q),network=requesting(q),persist=storing(q)&&!network,remove=removal.test(q);
    // "位置" by itself may describe a progress cursor. In "写入的位置"
    // the user is asking for source coordinates, not changing the subject.
    const subject=q.replace(/(?:源码|代码|调用|实现|函数|入口|定义|读写|写入|读取|读回|存储|存放|请求|具体|准确|执行|文件|行号)(?:的)?(?:具体)?位置/g,' ');
    const subjects=topics.filter(([,ask])=>ask.test(subject));
    const question=words(subject).join(' ');
    const sign=direction(subject);
    const choices=[];
    for(const entry of index.values()){
      const {f,writes,reads,removes,requests,caption,symbols,state,keys,web}=entry;
      const common=!generic.test(caption)&&overlap(caption,question);
      const title=subjects.find(t=>t[2].test(caption));
      const detail=subjects.find(t=>t[2].test(symbols)||state.has(t));
      const matchedKey=web.find(c=>c.args[0].length>=2&&mentioned(q.toLowerCase(),c.args[0].toLowerCase()));
      const keyTopic=subjects.find(t=>keys.has(t));
      const local=persist&&(writes.length||reads.length);
      const sameDirection=sign&&sign===entry.sign;
      // A sign resolves a tie about the same state. An unrelated ++ is
      // insufficient to identify a feature, especially for an unseen topic.
      if(sign&&entry.sign===-sign)continue;
      if(!common&&!title&&!detail&&!local&&!matchedKey&&!keyTopic&&!(network&&requests.length||remove&&removes.length))continue;
      const cues=[];
      if(common)cues.push('文字含「'+common+'」');
      else if(matchedKey||keyTopic)cues.push(matchedKey?'匹配到存储键':'存储键涉及'+keyTopic[0]);
      else if(title||detail)cues.push((title?'名称':'关联代码')+'涉及'+(title||detail)[0]);
      if(local)cues.push(writes.length?'有写入候选':'有读取候选');
      if(network&&requests.length)cues.push('有请求候选');
      if(remove&&removes.length)cues.push('有清除候选');
      if(sameDirection)cues.push(sign>0?'有增加线索':'有减少线索');
      const score=(matchedKey?10:common||keyTopic?6:title?5:detail?4:0)+(local?(writes.length?6:2):0)+
        (network&&requests.length?5:0)+(remove&&removes.length?9:0)+sign*entry.sign*5+
        (local&&writeName.test(f.name)?2:0)+(f.category==='action'?1:0);
      const hint=matchedKey?.at||keys.get(keyTopic)||state.get(detail);
      choices.push({...entry,score,cue:cues.join('，'),specific:!!(common||title||detail||keyTopic||matchedKey),
        hint,hintName:matchedKey?'存储键':(keyTopic||detail)?.[0]});
    }
    if(!choices.length){
      if(current?.category&&subjects.length)return {text:'没有定位到与新问题对应的入口。请补充控件文字或源码位置。',sites:[]};
      return;
    }
    // A related control outranks an unrelated storage helper, even if we
    // couldn't resolve how that control persists its state.
    choices.sort((a,b)=>Number(b.specific)-Number(a.specific)||b.score-a.score);
    const [best,next]=choices;
    const {f,writes,specific,hint,hintName}=best;
    // "从哪里读回" is a follow-up, not a fresh search across projects.
    if(current&&!specific&&!subjects.length)return;
    // Generic storage evidence alone cannot tell us which object the user
    // means. A close second also requires a choice, not an arbitrary binding.
    if(!specific||next?.specific&&best.score-next.score<=2){
      const close=choices.filter(c=>c.score>=best.score-2&&c.specific===specific);
      const shortlist=close.slice(0,10);
      if(current&&specific&&close.some(c=>c.f===current)&&subjects.length<=1)return;
      let why=specific?'有几个可能的入口。':'还不能确定具体对象。下面仅按源码中的'+(network?'请求':'存储')+'操作列出候选。';
      // Only name a common site if the very same parsed call is reachable
      // from every candidate, including the ones beyond the display limit.
      if(specific&&persist&&close.length>1){
        const shared=[];
        for(const [kind,label] of [['reads','读取'],['writes','写入']]){
          const edge=best[kind].find(e=>close.every(c=>c[kind].includes(e)));
          if(edge)shared.push(label+' '+edge.at.file+':'+edge.at.focus);
        }
        if(shared.length)why+='这些入口的源码都关联到'+shared.join('、')+'，不一定每次都执行。';
      }
      return {text:why+'请选一处核对，或补充页面上的文字。仅凭源码不能确认实际原因。',
        sites:shortlist.map(c=>loc(c.f,first(c.f),c.f.name+' · '+c.cue))};
    }
    const sites=[loc(f,first(f),'候选入口 · '+f.name)];
    const text=['可能是「'+f.name+'」：'+best.cue+'。'];
    if(hint&&(hint.file!==first(f).file||hint.focus!==first(f).focus))sites.push(loc(f,hint,'关联代码 · '+hintName));
    const evidence=branchAnswer(f,q)||(network?request(f):(persist||remove)&&storage(f,q));
    if(evidence){
      text.push(evidence.text);
      for(const site of evidence.sites)sites.push({...site,featureId:f.id});
      if(again&&writes.length)text.push('如果能单独保存，试着对比两次：一次更改后保存，一次只更改。重新打开，核对读回的值。');
    }else{
      text.push('这是源码线索，尚未确认这次实际经过了哪些位置。');
      for(const item of f.outputs||[])sites.push(loc(f,item,'输出 · '+item.title));
      for(const {to} of js.route(f))sites.push(loc(f,to,'候选调用 · '+to.label));
    }
    return {featureId:f.id,text:text.join('\n'),sites:sites.slice(0,10)};
  }
  return {suggest,storage,request};
}
