import {create,sites,source} from './probe.js';
export const keys=['ArrowLeft','ArrowRight','Space'];
export const byId=new Map(sites.map(s=>[s.id,s]));
export const src=source.split(/\r?\n/);
export const limit=900;
export const pressed=m=>keys.filter((k,i)=>m&(1<<i));
export function replay(tape,mods={},end=tape.length){
  const sim=create(mods), frames=[];
  for(let n=0;n<end;n++)frames.push(sim.step(pressed(tape[n]||0)));
  return frames;
}
export function spans(tape){
  const out=[];
  for(let i=0;i<tape.length;) {
    let j=i+1;
    while(j<tape.length&&tape[j]===tape[i])j++;
    if(tape[i])out.push([i+1,j,pressed(tape[i]).join('+')]);
    i=j;
  }
  return out;
}
export function diff(a,b,fields,from=0){
  const changed={},max={},peak={},n=Math.min(a.length,b.length);
  let first=0,visual=0;
  for(let i=from;i<n;i++){
    const l=a[i],r=b[i];
    for(const k of fields){
      const x=l.state[k],y=r.state[k];
      if(x===y)continue;
      if(!first)first=i+1;
      if(!changed[k])changed[k]=i+1;
      const d=Math.abs(+x-(+y));
      if(d>(max[k]||0)){max[k]=d;peak[k]=i+1}
    }
    if(!visual&&(JSON.stringify(l.rects)!==JSON.stringify(r.rects)||JSON.stringify(l.texts)!==JSON.stringify(r.texts)))visual=i+1;
  }
  return {first,visual,changed,max,peak};
}
export function countTrace(frames){
  const trace={};
  function add(l,k,i){
    const row=trace[l]??={};
    const entry=row[k]??={count:0,frames:0,first:i+1};
    if(entry.last!==i+1)entry.frames++;
    entry.last=i+1;entry.count++;
  }
  frames.forEach((s,i)=>{
    for(const l of s.lines)add(l,'visit',i);
    for(const l of s.writes)add(l,'write',i);
    for(const l of s.changes)add(l,'change',i);
    for(const c of s.checks){
      // Several operands can be compared on one line before its final branch.
      // Don't count those as extra executions of the branch.
      add(c.line,c.test==='branch'?(c.result?'yes':'no'):(c.result?'comparisonYes':'comparisonNo'),i);
    }
  });
  return trace;
}
export function validSite(s,v){
  return !!s&&(s.options?s.options.includes(v):Number.isFinite(v)&&v>=s.min&&v<=s.max);
}
