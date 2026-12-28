// Shared by the Node verifier and browser. No interpretation of model-supplied JS.
import { bind, source, sites } from './probe-game.js';
export { source, sites };

const byId = new Map(sites.map(s => [s.id, s]));
const defaults = Object.create(null);
for (const s of sites) {
  defaults[s.id] = s.base;
  if (s.options) Object.freeze(s.options);
  Object.freeze(s);
}
Object.freeze(sites);

function settings(changes) {
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes)) throw new TypeError('需要实验参数对象');
  const values = Object.assign(Object.create(null),defaults);
  for (const [id,value] of Object.entries(changes)) {
    const site = byId.get(id);
    if (!site) throw new RangeError('未知干预点：' + id);
    if (site.options ? !site.options.includes(value) :
        !Number.isFinite(value) || value < site.min || value > site.max)
      throw new RangeError('实验数值超出范围：' + id);
    values[id] = value;
  }
  return values;
}

const cmp = {
  '<':(a,b)=>a<b, '<=':(a,b)=>a<=b, '>':(a,b)=>a>b, '>=':(a,b)=>a>=b,
  '===':(a,b)=>a===b, '!==':(a,b)=>a!==b
};
const allowedKeys = new Set(['ArrowLeft','ArrowRight','Space']);

function snapshot(roots) {
  const state = {};
  function visit(value,key) {
    if (typeof value === 'number' || typeof value === 'boolean') state[key] = value;
    else if (Array.isArray(value)) value.forEach((v,i)=>visit(v,key+'['+i+']'));
    else if (value && typeof value === 'object') {
      for (const k in value) visit(value[k],key ? key+'.'+k : k);
    }
  }
  visit(roots,'');
  return state;
}

// One instance = one isolated replay. Listeners, closures and the RAF queue
// belong to the original game. step() drives it manually, without wall time.
export function create(changes={}, observe) {
  const values = settings(changes);
  const names = new WeakMap();
  let lines = new Set(), writes = [], changesInFrame=[], inputs = [], checks = [], drawLines = [];
  let rects = [], texts = [], keys = new Set(), queued = [];
  function painted(shape,data){
    if(observe) observe('draw',drawLines.at(-1),{shape,...data});
  }
  const ctx = {
    clearRect(){ rects=[]; texts=[]; },
    fillRect(x,y,w,h){ rects.push({x,y,w,h,color:this.fillStyle}); painted('rect',rects.at(-1)); },
    fillText(text,x,y){ texts.push({text,x,y,color:this.fillStyle,font:this.font}); painted('text',texts.at(-1)); }
  };
  const listeners = new Map();
  const document = {
    body:{style:{},appendChild(){}},
    createElement(name){
      if (name !== 'canvas') throw new Error('Unsupported element: ' + name);
      return {getContext:kind=>kind==='2d'?ctx:null};
    },
    addEventListener(name,fn){
      if (!listeners.has(name)) listeners.set(name,[]);
      listeners.get(name).push(fn);
    }
  };
  function dispatch(name,code){
    for (const fn of listeners.get(name)||[]) fn({type:name,code});
  }
  // "reach" describes line coverage in a frame. Preserve occurrence counts
  // separately, even when a loop revisits the same line on that frame.
  const mark = line => {
    if (!lines.has(line)) {
      lines.add(line);
      observe?.('reach',line,{unit:'frame'});
    }
  };
  function checked(line,info){
    checks.push({line,...info});
    observe?.('condition',line,info);
  }
  const probe = {
    mark,
    take(id,line){ mark(line); return values[id]; },
    input(line,type,code){ mark(line); inputs.push(line); observe?.('input',line,{type,code}); },
    enabled(id,line){
      mark(line);
      return values[id] !== 'skip';
    },
    wrote(id,line,object,prop,before,after){
      const field=names.get(object)+'.'+prop;
      const changed=!Object.is(before,after);
      writes.push(line);
      observe?.('write',line,{id,field,before,after,changed});
      if (changed) {
        changesInFrame.push(line);
        observe?.('change',line,{id,field,before,after});
      }
      return after;
    },
    draw(id,line){
      if(!this.enabled(id,line))return false;
      drawLines.push(line);return true;
    },
    compare(id,line,left,right){
      mark(line);
      const op = values[id], result = cmp[op](left,right);
      checked(line,{id,test:'comparison',result,left,op,right});
      return result;
    },
    branch(id,line,value){
      const result = values[id] === 'auto' ? !!value : values[id] === 'true';
      checked(line,{id,test:'branch',matched:!!value,override:values[id],result});
      return result;
    }
  };
  const game = bind(probe,document,fn=>queued.push(fn));
  for(const [key, obj] of Object.entries(game.roots)){
    if(Array.isArray(obj))obj.forEach((item,i)=>names.set(item,key+'['+i+']'));
    else names.set(obj,key);
  }
  queued.push(game.start);
  return {
    step(pressed=[]){
      const next = new Set(pressed);
      for (const code of next) if (!allowedKeys.has(code)) throw new TypeError('无效按键');
      for (const code of keys) if (!next.has(code)) dispatch('keyup',code);
      for (const code of next) if (!keys.has(code)) dispatch('keydown',code);
      keys = next;
      const run = queued;
      queued = [];
      for (const fn of run) fn();
      const result = {state:snapshot(game.roots),lines:[...lines],rects,texts,writes,changes:changesInFrame,inputs,checks,drawLines};
      lines.clear();
      writes=[]; changesInFrame=[]; inputs=[]; checks=[]; drawLines=[];
      return result;
    }
  };
}
