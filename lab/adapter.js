// Adapter for the reviewed single-script jumpinggame sample. The host adds
// project/operation identifiers, links and the evidence category.
import { create } from './probe.js';
import { pressed } from './replay.js';
export { sites, source } from './probe.js';

export function trial(tape, changes={}, runId='lab', origin=Object.keys(changes).length?'experiment':'original') {
  if(!Array.isArray(tape)||!tape.length||tape.some(m=>!Number.isInteger(m)||m<0||m>7))
    throw new RangeError('A trial needs one or more valid input masks (0–7).');
  let frame=1; // The original script initializes its globals on its first frame.
  const events=[], frames=[];
  const sim=create(changes,(kind,line,value)=>{
    events.push({kind,time:frame,frame,file:'game.js',line,value,runId,origin});
  });
  for(const mask of tape) {
    frames.push(sim.step(pressed(mask)));
    frame++;
  }
  const metrics={...frames.at(-1).state};
  return {frames,events,metrics};
}
