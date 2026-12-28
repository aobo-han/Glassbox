import {captureGame,commit,contrast,demoTape,maxFrames,replayOperation,sources,version} from './session.js';
import {render} from './draw.js';

export async function demo() {
  return {id:'game',name:'跳跃平台',version,sources};
}

const svg=(paths)=>'<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none"><path d="'+paths+'"/></svg>';
const play=svg('M7 4 L19 12 7 20Z');
const pause=svg('M8 5v14M16 5v14');
const arrows=[svg('M20 12H4l7-7M4 12l7 7'),svg('M4 12h16l-7-7m7 7-7 7'),svg('M12 20V4l-7 7M12 4l7 7')];
const field=(name)=>'<div class="field" id="'+name+'"><div class="summary"></div><div class="position"></div><canvas width="1600" height="1000"></canvas></div>';

function template() {
  return '<section class="jump" aria-label="跳跃平台，录制和逐帧观察">'+
    '<header><span id="mode"></span><button id="exit" hidden>回到原操作</button>'+
    '<div class="switch"><button id="guide" aria-pressed="true" title="基于实际位置的轨迹示意">轨迹图</button>'+
    '<button id="raw" aria-pressed="false" title="用游戏的绘制指令还原画面">原画</button></div></header>'+
    '<div class="fields">'+field('base')+field('variant')+'</div>'+
    '<div id="timeline">'+
      '<button id="play" aria-label="播放轨迹">'+play+'</button>'+
      '<button id="prev" aria-label="上一帧">'+svg('M6 5v14M18 5 9 12l9 7Z')+'</button>'+
      '<input id="scrub" aria-label="选择回放帧" type="range" min="1" max="22" value="1">'+
      '<button id="next" aria-label="下一帧">'+svg('M18 5v14M6 5l9 7-9 7Z')+'</button>'+
      '<output id="counter"></output></div>'+
    '<button id="jump" hidden></button>'+
    '<footer><button id="record">录制一局</button><span id="hint"></span>'+
    '<button data-key="ArrowLeft" aria-label="左移" title="左方向键">'+arrows[0]+'</button>'+
    '<button data-key="ArrowRight" aria-label="右移" title="右方向键">'+arrows[1]+'</button>'+
    '<button data-key="Space" aria-label="跳跃" title="空格跳跃">'+arrows[2]+'跳跃</button></footer></section>';
}

export function mount(container,project,{onRun,onError,onStep}) {
  const host=document.createElement('div');
  host.style.cssText='display:block;width:100%;height:100%;min-height:320px;';
  const root=host.attachShadow({mode:'open'});
  const style=document.createElement('link');
  style.rel='stylesheet';
  style.href=new URL('./style.css',import.meta.url).href;
  root.innerHTML=template();
  root.querySelector('.jump').hidden=true;
  style.onload=()=>{root.querySelector('.jump').hidden=false;draw();};
  style.onerror=()=>onError?.('游戏样式未能加载。');
  root.prepend(style);
  container.replaceChildren(host);
  const $=id=>root.getElementById(id);
  const fields=['base','variant'].map(id=>({
    coords:$(id).querySelector('.position'),canvas:$(id).querySelector('canvas'),summary:$(id).querySelector('.summary')
  }));
  const buttons=[...root.querySelectorAll('[data-key]')];
  const events=new AbortController(), options={signal:events.signal};
  let run,base=[],variant=null,index=0,guide=true,recording=null;
  let epoch=0, raf=0, playing=false, syncedIndex=-1, dispatching=false;
  let busy=false;
  const down=new Set();
  const pressedByPointer=new Map();
  const report=error=>onError?.(error.message||String(error));
  function invalid() {return events.signal.aborted;}
  function syncStep() {
    if (!run || !onStep || recording) return;
    const active=run.steps.findLastIndex(s=>s.frame<=index+1);
    if(active>=0 && active!==syncedIndex) {
      syncedIndex=active;
      dispatching=true;
      try{ onStep(active); } finally { dispatching=false; }
    }
  }
  function draw() {
    const frames=recording?.frames || base;
    if(!frames.length) return;
    for(const [i,field] of fields.entries()){
      if(i && !variant) continue;
      const list=i?variant:frames, state=list[index].state;
      const grounded=state['player.grounded']?'站稳':'未站稳';
      field.summary.textContent=(variant?(i?'改动 · ':'基准 · '):'')+state['player.score']+' 分 · '+grounded;
      field.coords.textContent='X '+state['player.x']+'　Y '+state['player.y']+(variant?'':'　竖直速度 '+state['player.velocityY']);
      field.coords.hidden=!guide;
      field.canvas.setAttribute('aria-label',field.summary.textContent+'，第 '+(index+1)+' 帧，横坐标 '+state['player.x']+'，纵坐标 '+state['player.y']);
      render(field.canvas,list,index,!guide);
    }
    $('scrub').max=String(recording?maxFrames:frames.length);
    $('scrub').value=String(index+1);
    $('counter').textContent=(index+1)+' / '+$('scrub').max+' 帧';
    $('prev').disabled=busy || !!recording || index===0;
    $('next').disabled=busy || !!recording || index===frames.length-1;
  }
  function chrome() {
    const locked=busy || !!recording;
    const split=!!variant;
    $('exit').hidden=!split;
    if(!split)$('jump').hidden=true;
    $('variant').hidden=!split;
    $('mode').textContent=recording?'按键录制中':split?'同步对照':run?.sample?'示例回放':'录制回放';
    $('record').textContent=recording?'结束录制':'录制一局';
    $('record').disabled=busy;
    $('record').classList.toggle('recording',!!recording);
    $('hint').textContent=recording?'左右移动，空格跳跃':'按键也可开始录制';
    $('record').closest('footer').hidden=split;
    $('play').disabled=locked;
    $('scrub').disabled=locked;
    $('play').innerHTML=playing?pause:play;
    $('play').setAttribute('aria-label',playing?'暂停轨迹':'播放轨迹');
    for(const node of buttons)node.disabled=busy;
    draw();
  }
  function mask() {
    return buttons.reduce((n,node,i)=>{
      const hold=down.has(node.dataset.key)||[...pressedByPointer.values()].includes(node.dataset.key);
      node.classList.toggle('held',hold);
      return hold?n|(1<<i):n;
    },0);
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf=0;playing=false;
  }
  function reset() {
    epoch++;
    stop();busy=false;
    recording=null;variant=null;
    down.clear();pressedByPointer.clear();mask();
    syncedIndex=-1;
  }
  async function save(game,sample) {
    reset();
    const stamp=epoch;
    base=game.frames;index=sample?0:base.length-1;
    busy=true;chrome();
    try{
      const saved=await commit(game,sample);
      if(stamp!==epoch || invalid())return;
      run=saved;busy=false;chrome();
      onRun(run);
    }catch(error){
      if(stamp===epoch && !invalid()){ busy=false;chrome();report(error); }
    }
  }
  function reload() {
    if(invalid())return;
    const game=captureGame();
    demoTape.forEach(value=>game.advance(value));
    return save(game,true);
  }
  function select(n,notify=true) {
    if(recording || busy || !base.length)return;
    index=Math.min(base.length-1,Math.max(0,n));
    draw();
    if(notify)syncStep();
  }
  function scrub(n) {
    stop();select(n);chrome();
  }
  function seek(item,step) {
    if(dispatching || invalid() || !item?.steps[step])return;
    try {
      const frames=run?.id===item.id && !recording && !busy ? base : replayOperation(item).frames;
      reset();run=item;base=frames;syncedIndex=step;
      index=Math.min(base.length-1,Math.max(0,item.steps[step].frame-1));
      chrome();
    } catch(error) { report(error); }
  }
  function startRecording() {
    if(busy || recording || variant)return;
    stop();
    recording=captureGame();
    let last=performance.now();
    function tick(now) {
      if(!recording)return;
      if(now-last>=1000/30){
        last=now-(now-last)%(1000/30);
        recording.advance(mask());index++;
        draw();
        if(recording.tape.length===maxFrames) { save(recording,false);return; }
      }
      raf=requestAnimationFrame(tick);
    }
    index=0;recording.advance(mask());chrome();
    raf=requestAnimationFrame(tick);
  }
  function togglePlay(){
    if(playing) {stop();chrome();return;}
    if(index===base.length-1)select(0);
    playing=true;chrome();
    let last=performance.now();
    function advance(now) {
      if(!playing)return;
      const period=base.length>90?1000/24:1000/8;
      if(now-last>=period) {
        last=now-(now-last)%period;
        select(index+1);
        if(index===base.length-1){stop();chrome();return;}
      }
      raf=requestAnimationFrame(advance);
    }
    raf=requestAnimationFrame(advance);
  }
  async function compare(item,id) {
    if(recording || busy) throw Error('先结束当前录制，再查看实验。');
    const stamp=epoch, pair=await contrast(item,id);
    if(invalid() || stamp!==epoch || recording)return;
    reset();run=item;base=pair.base;variant=pair.variant;
    const {firstDraw,firstState}=pair.result.evidence;
    const start=Math.min(firstDraw || Infinity,firstState || Infinity);
    $('jump').hidden=!Number.isFinite(start);
    $('jump').textContent='定位首个差异 · 第 '+start+' 帧';
    $('jump').onclick=()=>scrub(start-1);
    index=base.length-1;chrome();syncStep();
  }
  function view(useGuide) {
    guide=useGuide;
    $('guide').setAttribute('aria-pressed',String(guide));
    $('raw').setAttribute('aria-pressed',String(!guide));
    draw();
  }
  $('guide').onclick=()=>view(true);
  $('raw').onclick=()=>view(false);
  $('record').onclick=()=>recording?save(recording,false):startRecording();
  $('play').onclick=togglePlay;
  $('exit').onclick=()=>{reset();chrome();syncStep();};
  $('scrub').oninput=()=>scrub(Number($('scrub').value)-1);
  $('prev').onclick=()=>scrub(index-1);
  $('next').onclick=()=>scrub(index+1);

  for (const node of buttons) {
    node.onpointerdown=event=>{
      if(event.button!==0)return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      pressedByPointer.set(event.pointerId,node.dataset.key);mask();startRecording();
    };
    node.onpointerup=node.onpointercancel=node.onlostpointercapture=event=>{
      pressedByPointer.delete(event.pointerId);mask();
    };
    node.onclick=event=>{
      if(event.detail!==0 || recording)return;
      // Keyboard / assistive-tech activation: give this key a single frame.
      down.add(node.dataset.key);startRecording();down.delete(node.dataset.key);mask();
    };
  }
  window.addEventListener('keydown',event=>{
    if(busy || variant || event.defaultPrevented || !host.getClientRects().length ||
       event.altKey || event.metaKey || event.ctrlKey || !buttons.some(b=>b.dataset.key===event.code))return;
    const target=event.composedPath()[0];
    if(target.closest?.('input,textarea,select,[contenteditable=true],dialog') ||
       (target.closest?.('button') && event.code==='Space' && (!recording || !root.contains(target)))) return;
    event.preventDefault();
    if(!event.repeat){ down.add(event.code);mask();startRecording(); }
  },options);
  window.addEventListener('keyup',event=>{ down.delete(event.code);mask(); },options);
  window.addEventListener('blur',()=>{ down.clear();pressedByPointer.clear();mask(); },options);
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden)return;
    if(recording)save(recording,false);
    else if(playing){stop();chrome();}
  },options);

  const resize=new ResizeObserver(([entry])=>{
    if(invalid())return;
    if(!entry.contentRect.width) {
      if(recording)save(recording,false);
      else if(playing){stop();chrome();}
    } else draw();
  });
  resize.observe(host);
  return {
    ready:reload(),reload,seek,compare,
    async experiment(item,optionId){return (await contrast(item,optionId)).result;},
    destroy(){reset();resize.disconnect();events.abort();host.remove();}
  };
}
