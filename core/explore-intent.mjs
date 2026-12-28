// A last resort when the question contains no exact entry name. Match the
// user's words against this snapshot, never against a fixed list of projects.
// The phrases below suggest where to look; only parsed calls are evidence of
// a storage operation. No code, tests or model requests run during retrieval.
const topics=[
  ['步骤或位置',/位置|哪一步|步骤|第\s*[一二三四五六七八九十百\d]+\s*步|position|step/i,
    /进度|位置|步骤|progress|cursor|step|focus|offset|position/i],
  ['阅读进度',/阅读进度|页码|页数|书目|第\s*[一二三四五六七八九十百\d]+\s*[页章]|翻页|读到|上次看到|page|chapter/i,
    /进度|书目|页数|阅读|progress|page|chapter/i],
  ['进度',/进度|progress/i,/进度|位置|步骤|页数|阅读|progress|cursor|step|focus|offset|position|chapter/i],
  ['收藏',/收藏|书签|星标|点亮.*星|喜欢|bookmark|favou?rite/i,/收藏|书签|星标|喜欢|bookmark|favou?rite|starred/i],
  ['购物车',/购物车|加购|购物袋|cart|basket/i,/购物车|加购|购物袋|cart|basket/i],
  ['草稿',/草稿|没写完|写到一半|draft/i,/草稿|draft/i],
  ['显示偏好',/深色|浅色|夜间|暗色|黑夜|主题|配色|dark mode|theme/i,/深色|浅色|夜间|暗色|主题|配色|theme|dark|palette/i],
  ['注册',/注册|创建.*账[号户]|新建.*用户|sign.?up|register/i,/注册|创建.*账[号户]|sign.?up|register/i],
  ['登录',/登录|登陆|登入|登不|进不去|密码|口令|login|sign.?in/i,/登录|登陆|登入|密码|口令|login|sign.?in|authen/i],
  ['查询',/搜索|搜不|搜到|查找|筛选|过滤|search|filter/i,/搜索|查询|查找|筛选|过滤|search|filter/i],
  ['计数',/计数|次数|积分|分数|得分|count|score/i,/计数|次数|积分|分数|得分|count|score|points/i]
];
const save=/保存|记住|存下|存到|存[在到]?哪|写入|存储|持久|save|persist/i;
export const reopen=/重开|重启|重载|刷新|(?:重新|再次?|下次|第二次|下回|又)\s*(?:打开|进|来|启动)|打开[后时]|关闭后|还在|找回|读回|恢复|丢了|没(?:有)?记住|reload|reopen|refresh/i;
const writeName=/保存|写入|记下|记录|提交|save|store|persist|write|submit/i;
const excluded=/保存|点击|打开|关闭|按钮|页面|功能|数据|哪里|为什么|什么|怎么|重新|刷新|之后|现在|显示|切换|输入|运行|开始|继续|查看|还是|项目|操作|一次|能否|已经|这个|那个|进行|系统|内容|当前|回到/g;
const first=f=>f.groups[0].items[0];
const loc=(f,item,label)=>({file:item.file,line:item.focus,column:item.column,featureId:f.id,label});
const words=s=>s.toLowerCase().replace(excluded,' ').match(/[\p{Script=Han}]{2,}|[a-z]{3,}/gu)||[];

// Match partial, project-specific UI text too (e.g. a noun inside a longer
// button label or console prompt). Never treat a match as a runtime fact.
function overlap(label,question){
  for(const word of words(label)){
    if(question.includes(word))return word;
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
      const sample=lines[line-1]?.slice(0,200);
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
    const edges=items.flatMap(i=>outgoing.get(i)||[]);
    const helpers=new Set(edges.filter(c=>c.receiver==='indexedDB'&&c.method==='open').map(c=>c.from));
    const stores=new Set([...helpers,...edges.filter(c=>helpers.has(c.to)).map(c=>c.from)]);
    const writes=edges.filter(c=>webStorage(c)&&c.method==='setItem'||stores.has(c.from)&&['put','add'].includes(c.method));
    const reads=edges.filter(c=>webStorage(c)&&c.method==='getItem'||stores.has(c.from)&&['get','getAll'].includes(c.method));
    // The caller often names the state being persisted, while a storage
    // helper may only say set(value). Limit this cue to the write and its
    // immediate callers. Never quote raw source in a suggestion.
    const writers=new Set(writes.map(c=>c.from));
    const context=new Set([...writers,...edges.filter(c=>writers.has(c.to)).map(c=>c.from)]);
    const state=new Map();
    for(const i of context)for(const [topic,site] of stateHints(i)){
      if(!state.has(topic))state.set(topic,site);
    }
    const caption=[f.name,...(f.outputs||[]).map(o=>o.title)].join(' ');
    const symbols=items.slice(0,10).map(i=>i.label.split('(')[0]).join(' ');
    index.set(f,{f,writes,reads,caption,symbols,state});
  }

  // An initial read can be outside the selected action. A shared *literal*
  // key in the same API is a lead, not proof of a shared browser origin.
  function storage(f,q){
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
  function suggest(q){
    const again=reopen.test(q),persist=again||save.test(q);
    const subjects=topics.filter(([,ask])=>ask.test(q));
    const question=words(q).join(' ');
    const choices=[];
    for(const entry of index.values()){
      const {f,writes,reads,caption,symbols,state}=entry;
      const common=overlap(caption,question);
      const title=subjects.find(t=>t[2].test(caption));
      const detail=subjects.find(t=>t[2].test(symbols)||state.has(t));
      const local=persist&&(writes.length||reads.length);
      if(!common&&!title&&!detail&&!local)continue;
      const cues=[];
      if(common)cues.push('文字含「'+common+'」');
      else if(title||detail)cues.push((title?'名称':'关联代码')+'涉及'+(title||detail)[0]);
      if(local)cues.push(writes.length?'有写入候选':'有读取候选');
      const score=(common?6:title?5:detail?4:0)+(local?(writes.length?6:2):0)+
        (local&&writeName.test(f.name)?2:0)+(f.category==='action'?1:0);
      choices.push({...entry,score,cue:cues.join('，'),specific:!!(common||title||detail),hint:state.get(detail),detail});
    }
    if(!choices.length)return;
    // A related control outranks an unrelated storage helper, even if we
    // couldn't resolve how that control persists its state.
    choices.sort((a,b)=>Number(b.specific)-Number(a.specific)||b.score-a.score);
    const [best,next]=choices;
    const {f,writes,specific,hint,detail}=best;
    // Generic storage evidence alone cannot tell us which object the user
    // means. A close second also requires a choice, not an arbitrary binding.
    if(!specific||next?.specific&&best.score-next.score<=2){
      const close=choices.filter(c=>c.score>=best.score-2&&c.specific===specific);
      const shortlist=close.slice(0,10);
      let why=specific?'有几个可能的入口。':'还不能确定具体对象。下面仅按源码中的存储操作列出候选。';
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
    if(hint&&(hint.file!==first(f).file||hint.focus!==first(f).focus))sites.push(loc(f,hint,'关联代码 · '+detail[0]));
    const evidence=persist&&storage(f,q);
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
  return {suggest,storage};
}
