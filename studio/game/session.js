import {sites, source, trial} from '../../lab/adapter.js';
import {create} from '../../lab/probe.js';
import {countTrace, diff, pressed, src, validSite} from '../../lab/replay.js';
import recording from '../../lab/recorded-input.json' with {type:'json'};

export const version = recording.revision;
export const demoTape = recording.landingInput;
export const maxFrames = 360;
export const sources = {'game.js':source};
const keyNames = {ArrowLeft:'左移',ArrowRight:'右移',Space:'跳跃'};
const terms = {id:'观测点',field:'字段',before:'写入前',after:'写入后',changed:'值已改变',
  type:'动作',code:'按键',test:'判断类型',result:'成立',left:'左值',op:'比较',right:'右值',
  shape:'形状',text:'绘制文字',font:'字体',x:'横坐标',y:'纵坐标',color:'颜色',w:'宽',h:'高'};

// Both the live player and offline verifier run the same fixed-step game.
// Keep live observations until the operation is committed, never persist a
// second simulated pass as the user's observation.
export function captureGame() {
  const frames=[], events=[], tape=[];
  const game=create({}, (kind,line,value) => {
    events.push({kind,line,value,frame:frames.length + 1});
  });
  return {
    tape,frames,events,
    advance(mask) {
      if (frames.length >= maxFrames || !Number.isInteger(mask) || mask<0 || mask>7)
        throw Error('按键记录超出范围。');
      tape.push(mask);
      const frame=game.step(pressed(mask));
      frames.push(frame);
      return frame;
    }
  };
}

// One step is one specific probe hit, not one source line per frame.
// Display only the first occurrence of each landmark, preserving order.
function landmarks({events,frames}) {
  const steps=[], seen=new Set();
  const end=frames.length;
  function add(event,key,title,detail) {
    if (seen.has(key)) return;
    seen.add(key);
    const {frame,kind,line,value}=event;
    steps.push({
      frame,kind,title,detail:'第 '+frame+' 帧 · '+detail,
      file:'game.js',line,values:{帧:frame,...Object.fromEntries(Object.entries(value).map(([key,v])=>[terms[key]||key,v]))}
    });
  }
  for (const event of events) {
    const {frame:f,kind,line,value:v}=event;
    if(kind==='input' && v.type==='keydown'){
      add(event,v.code,'按下'+keyNames[v.code]+'键','游戏收到了 '+v.code+'。');
    }
    if (kind==='condition' && line===62 && v.test==='comparison') {
      if(v.left===v.right) {
        add(event,'edge','脚底贴边时再判断',v.left+' '+v.op+' '+v.right+' '+(v.result?'成立':'不成立')+'。这是对上一位置与平台高度的比较。');
      }
    }
    if (kind==='write') {
      const change=v.before+' → '+v.after;
      if (line===54) add(event,line,'重力改变速度','竖直速度 '+change+'，正值表示向下。');
      if (line===50 || line===51) add(event,line,'方块'+(line===50?'左移':'右移'),'横坐标 '+change+'。');
      if (line===87) add(event,line,'紫色平台移动','平台横坐标 '+change+'。');
      if (line===66) add(event,line,'修正落点','方块顶边的纵坐标 '+change+'，脚底与平台对齐。');
      if (line===68) add(event,line,'标记站稳','落地标记从“'+asText(v.before)+'”变为“'+asText(v.after)+'”。');
      if (line===69) add(event,line,'执行计分','分数 '+change+'。');
      if (line===75) add(event,line,'起跳','竖直速度 '+change+'。');
      if (line===80) add(event,line,'越界后重置','纵坐标 '+change+'。');
      if (line===82) add(event,line,'重置分数','分数 '+change+'。');
    }
    if (kind==='draw' && f===end) {
      if(line===107) add(event,line,'绘制方块','方块左上角位于 ('+v.x+', '+v.y+')。');
      if(line===130) add(event,line,'绘制分数','画布文字为「'+v.text+'」。');
    }
  }
  return steps;
}

// Select pedagogically useful single-variable comparisons from the probe's
// bounds and the actual trace. No variant runs before a prediction is made.
function candidates(frames) {
  const trace = countTrace(frames);
  const all=[];
  const state=frames.at(-1).state;
  const add=(site,to,label,metric,read)=>{
    if(site.base===to || !validSite(site,to)) return;
    const id=site.id+':'+String(to)+':'+metric;
    all.push({id,site:site.id,file:'game.js',line:site.line,from:site.base,to,
      label,metric,before:asText(read(state,trace)),read});
  };
  const attr=key=>s=>s[key];
  const writes=(_,t)=>t[69]?.write?.count??0;
  const changes=(_,t)=>t[69]?.change?.count??0;
  for (const point of sites) {
    const n=point.line;
    if (!trace[n]?.visit) continue;
    const {id,label,base}=point;
    if(id[0]==='c' && n===62 && base==='<') {
      add(point,'<=','脚底贴边也允许落地','末帧站稳',attr('player.grounded'));
      add(point,'<=','脚底贴边也允许落地','末帧分数',attr('player.score'));
      add(point,'<=','脚底贴边也允许落地','计分写入次数',writes);
    }
    if(id[0]==='k' && label==='player.color')
      add(point,'orange','只把方块改成橙色','末帧站稳',attr('player.grounded'));
    if(id[0]!=='n') continue;
    if (label==='player.gravity')
      add(point,base/2,'重力减半','末帧纵坐标',attr('player.y'));
    if (label==='player.speed' && (trace[50]?.write || trace[51]?.write))
      add(point,base*2,'方块左右速度翻倍','末帧横坐标',attr('player.x'));
    if (label==='player.jumpPower' && trace[75]?.write)
      add(point,base*1.5,'起跳力度增至 1.5 倍','末帧纵坐标',attr('player.y'));
    if (label==='movingPlatforms[0].speed')
      add(point,base*2,'紫色平台速度翻倍','平台末帧横坐标',attr('movingPlatforms[0].x'));
    if (label==='enemies[0].speed')
      add(point,base/2,'红块速度减半','红块末帧横坐标',attr('enemies[0].x'));
    if (n===69 && label==='player.score') {
      add(point,0,'每次落地加 0 分','计分写入次数',writes);
      add(point,0,'每次落地加 0 分','计分改值次数',changes);
    }
  }
  return all.sort((a,b)=>Number(b.line===62)-Number(a.line===62));
}

const asText=value=>value===true?'是':value===false?'否':String(value);
function publicOptions(frames) {
  return candidates(frames).map(({read,...option})=>option);
}
async function fingerprint(frames) {
  // Cover every observation including state, input, conditions and draws;
  // avoid retaining thousands of duplicate fields in the journal.
  const bytes=new TextEncoder().encode(JSON.stringify(frames));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

export async function commit(game, sample=false) {
  const {tape,frames}=game;
  if (!tape.length || tape.length!==frames.length) throw Error('没有完整的游戏帧。');
  const steps=landmarks(game);
  return {
    id:crypto.randomUUID(), title:(sample?'落地观察':'按键录制')+' · '+tape.length+' 帧',
    version,gameVersion:version, sample, tape:[...tape], steps, focus:sample?0:steps.length-1,
    options:publicOptions(frames), fingerprint:await fingerprint(frames)
  };
}

export function replayOperation(run){
  if (run.gameVersion!==version || !Array.isArray(run.tape) || run.tape.length>maxFrames)
    throw Error('游戏版本或按键轨迹不匹配，请重新录制。');
  return trial(run.tape,{},run.id+':baseline','baseline');
}

export async function contrast(run,optionId) {
  const base=replayOperation(run);
  const pick=candidates(base.frames).find(p=>p.id===optionId);
  if(!pick) throw Error('这条轨迹没有可用的对应实验。');
  const faithful=await fingerprint(base.frames)===run.fingerprint
    && JSON.stringify(landmarks(base))===JSON.stringify(run.steps)
    && run.options?.find(o=>o.id===optionId)?.before===pick.before;
  if(!faithful) throw Error('基准副本未重现原始轨迹，请重新录制。');
  const variant=trial(run.tape,{[pick.site]:pick.to},run.id+':variant','variant');
  const stats=[base,variant].map(sample=>countTrace(sample.frames));
  const deltas=diff(base.frames,variant.frames,Object.keys(base.metrics));
  const before=pick.before,after=asText(pick.read(variant.metrics,stats[1]));
  const change=deltas.first ? '第 '+deltas.first+' 帧起状态出现差异。'
    : deltas.visual ? '仅绘制有差异，采集的状态相同。' : '采集的状态和绘制均相同。';
  const score=stats.map(t=>t[69]?.write?.count??0);
  const scores=[base,variant].map(t=>t.metrics['player.score']);
  const rows=[
    ['末帧站稳','player.grounded'],['末帧纵坐标','player.y'],
    ['末帧横坐标','player.x'],['末帧分数','player.score']
  ].map(([name,key])=>({name,before:base.metrics[key],after:variant.metrics[key]}));
  for(const [name,key] of [['计分写入次数','write'],['计分改值次数','change']]){
    rows.push({name,before:stats[0][69]?.[key]?.count??0,after:stats[1][69]?.[key]?.count??0});
  }
  if(!rows.some(r=>r.name===pick.metric))rows.unshift({name:pick.metric,before,after});
  const result={
    before,after,faithful,rows,steps:landmarks(variant),
    detail:'同一串 '+run.tape.length+' 帧按键，game.js:'+pick.line+' 仅改 '+pick.from+' → '+pick.to+'。'+change+
      '计分写入 '+score.join(' → ')+' 次，末帧分数 '+scores.join(' → ')+'。',
    evidence:{optionId,line:pick.line,source:src[pick.line-1].trim(),site:pick.site,from:pick.from,to:pick.to,
      firstState:deltas.first||null,firstDraw:deltas.visual||null,scoreWrites:score,scores}
  };
  return {result,base:base.frames,variant:variant.frames};
}
