import {judge} from './evidence.mjs';
import {simulate} from './isolate.mjs';
import {fixture,describeRun,metricNames,variantLabels,measures,version} from './sample.mjs';

export function prepare(run,choice){
 const {variable,to,metric,expected}=choice;
 if(!Object.hasOwn(variantLabels,variable)||!Object.hasOwn(variantLabels[variable],to)||
    !Object.hasOwn(metricNames,metric)||typeof expected!=='boolean')throw Error('请选择可用条件和预测。');
 const base=fixture(run);
 if(!base||run.version!==version)throw Error('这份记录不足以重建实验基准。');
 if(variable==='passcode'&&base.account!=='known'&&base.passcode!=='empty'&&to!=='empty')
   throw Error('原口令未经核对，无法判断改为该条件是否真的不同。');
 if(base[variable]===to)throw Error('原来就是这个条件，请选一个不同的设置。');
 if(variable==='account'&&to==='known'&&base.account!=='known'&&base.passcode!=='empty')
   throw Error('原记录没有核对这个示例账号的口令，不能保持其他条件不变。');
 const name=metricNames[metric];
 const label=variantLabels[variable][to];
 const prediction='仅改为“'+label+'”，预计'+(expected?'会':'不会')+name;
 const refute='在同样的基准下，改动后'+(expected?'没有':'仍然')+name+'。';
 return {variable,to,key:metric,metric:name,expected,prediction,refute};
}
const fingerprint=run=>JSON.stringify(run.events.map(e=>[e.kind,e.value]));
export async function contrast(run,plan){
 const {variable,to,key,expected}=plan;
 const original=measures(run);
 const base=fixture(run);
 const test={...base,[variable]:to};
 const runCopy=async (params,origin)=>describeRun(await simulate(params),{operationId:run.operationId,origin,parentRun:run.runId});
 const [before,after]=await Promise.all([runCopy(base,'baseline'),runCopy(test,'variant')]);
 const a=measures(before),b=measures(after);
 const faithful=fingerprint(run)===fingerprint(before);
 const claim=original[key]===expected?'stable':'change';
 const outcome=judge({metric:key,expected,original:original[key],baseline:a[key],variant:b[key],faithful,claim,changed:base[variable]!==to});
 const order=[key,...Object.keys(metricNames).filter(k=>k!==key)];
 const rows=order.map(k=>({name:metricNames[k],before:a[k],after:b[k]}));
 const asText=n=>n===null?'未知':n?'是':'否';
 const reason=plan.metric+'：基准“'+asText(a[key])+'”，改动后“'+asText(b[key])+'”。'+outcome.reason+
  (!faithful?'':outcome.verdict==='冲突'?'保留实测，撤回这项预测。可点对应步骤或继续追问。':'');
 return {...outcome,reason,rows,baseline:before.events.map(e=>e.kind),variant:after.events.map(e=>e.kind),
   evidence:{before,after,conditions:{base,test},faithful,claim,expected,metric:key}};
}
