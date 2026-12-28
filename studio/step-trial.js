// A recipe contains only positions and one of three controls. The browser
// replica supplies the sample and the code, never a live form or user script.
export const controls={path:'点执行路径',next:'按下一步',prev:'按上一步'};
export const positionTrial=kind=>kind==='focus'||kind==='record';
export const follow=from=>from.end>from.start?'prev':'next';
export const measures=(from,kind)=>positionTrial(kind)?{
  path:'第一次选中的步骤',detail:'详情里的步骤',topic:'提问指向的步骤',
  desk:'工作台位置（focus）',stored:'这条操作的位置（run.focus）',later:'再'+controls[follow(from)]+'后的位置',
  returned:'换到另一条操作再切回来时的位置'
}:{path:'选中的步骤',detail:'详情里的步骤',topic:'提问指向的步骤',
  frame:from.reviewing?'回看画面上的提示或标题':'作品是否显示回看',reviews:'收到回看消息的次数',
  ...(from.reviewing?{replaced:'是否换了新的回看元素'}:{})};

export function entries({control,start,end}){
  if(Math.abs(end-start)!==1)return [control];
  return [control,control==='path'?(end>start?'next':'prev'):'path'];
}

export function choices(from,sites,steps){
  const routes=entries(from);
  return sites.flatMap(site=>{
    const {file,line,kind,label}=site;
    const labels=measures(from,kind);
    const match=s=>s.file===file&&s.line===line;
    // Message delivery and reuse are hypotheses from source, not observed
    // host writes. A live form has no previous review node to reuse.
    if(kind==='reuse'&&!from.reviewing)return [];
    if(!positionTrial(kind)&&!['message','reuse'].includes(kind)&&!steps.some(s=>match(s)||s.via?.some(match)))return [];
    const first={focus:'later',record:'returned',message:'frame',reuse:'replaced',call:'path'}[kind]||kind;
    const order=[first,...Object.keys(labels)];
    return [...new Set(order)].flatMap(key=>routes.map(route=>({
      id:[kind,line,route,key].join('-'),label:label+' · '+file.split('/').at(-1)+':'+line,
      metric:controls[route]+' · '+labels[key],route,key,file,line,kind
    })));
  });
}

// Compare the whole redacted observation, including caller order. Keep this
// check local so that a saved report need not be sent back to the server.
export function matchesGesture(run,baseline){
  const encode=list=>JSON.stringify(list?.map(s=>[s.file,s.line,s.kind,s.title,s.values,s.via]));
  return run.steps.length>0&&encode(run.steps)===encode(baseline);
}

export function checkedTrial(run,result){
  if(matchesGesture(run,result.baseline))return result;
  return {faithful:false,before:'未知',after:'未知',detail:'副本里的写入或调用位置与原记录不同，不能验证这次预测。'};
}
