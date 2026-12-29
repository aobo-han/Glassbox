import {readWorkspace} from '../workspace.mjs';
import {networkTrial} from './network-trial.mjs';

process.once('message',async({version,action})=>{
  try{
    const root=process.cwd(),project=readWorkspace(root);
    if(project.version!==version)throw Error();
    const report=await networkTrial(root,project,action,AbortSignal.timeout(85000));
    process.send(report,()=>process.exit(0));
  }catch{process.exit(1)}
});
