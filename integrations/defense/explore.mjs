// One request per invocation. Only the host selects the working directory.
import {createHash} from 'node:crypto';
import {readWorkspace} from '../../core/workspace.mjs';
import {createExplorer} from '../../core/explorer.mjs';
import {listExplorations,loadExploration,saveExploration,verificationPlan,verifyProject} from '../../core/explore-actions.mjs';

const fields={
  features:['query','offset'], history:['query','offset'], load:['key'],
  ask:['question','id','position','key'], save:['question','id','position','version'],
  plan:['id','experiment'], verify:['id','version','planId','confirmed','inputs','prediction','save','question','experiment']
};
async function request(){
  const chunks=[];
  let size=0;
  for await(const chunk of process.stdin){
    size+=chunk.length;
    if(size>32768)throw Error('请求过长。');
    chunks.push(chunk);
  }
  let m;
  try{m=JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,''))}
  catch{throw Error('请通过标准输入提供一个 UTF-8 JSON 对象。')}
  if(typeof m?.action!=='string'||!Object.hasOwn(fields,m.action))throw Error('未知探索操作。');
  if(Object.keys(m).some(k=>k!=='action'&&!fields[m.action].includes(k)))throw Error('该操作包含不支持的字段。');
  for(const name of ['query','question','prediction','key','id']){
    if(Object.hasOwn(m,name)&&(typeof m[name]!=='string'||!m[name].trim()||m[name].length>600))
      throw Error(name+' 须为 1–600 字的文本。');
  }
  if(['ask','save'].includes(m.action)&&!m.question)throw Error('请提供探索问题。');
  return m;
}

function page(items,offset=0){
  if(!Number.isSafeInteger(offset)||offset<0)throw Error('offset 须为非负整数。');
  return {total:items.length,offset,rows:items.slice(offset,offset+20)};
}
async function explore(root,ex,m){
  const {version}=ex.project;
  const lookup=id=>{
    const feature=ex.features.find(f=>f.id===id);
    if(!feature)throw Error('入口已变化，请重新查找。');
    return feature;
  };
  if(m.id)lookup(m.id);
  if(m.action==='features'){
    const {rows,...meta}=page(ex.search(m.query||''),m.offset);
    return {...meta,features:rows.map(f=>{
      const {file,focus,column}=f.groups[0].items[0];
      return {id:f.id,name:f.name,display:f.display,entry:f.entry,file,line:focus,column};
    })};
  }
  if(m.action==='history'){
    const query=m.query?.toLowerCase();
    const matches=listExplorations(root,ex).filter(r=>!query||
      [r.title,r.question,r.status].some(s=>s?.toLowerCase().includes(query)));
    const {rows,...meta}=page(matches,m.offset);
    return {...meta,records:rows};
  }
  if(m.action==='load'||m.key){
    const record=loadExploration(root,ex,m.key);
    if(!record)throw Error('没有找到本机记录。');
    if(m.action==='load')return {record};
    if(record.historical||record.draft)throw Error('历史记录或草稿不能作为本版实测，请重新查找或复验。');
    if(m.id||m.position)throw Error('追问记录时请勿另选入口或位置。');
    // Node and native reports can contain evidence that a static source
    // answer cannot express (e.g. exit status and actual program output).
    const answer=ex.answer(m.question,record.id,record.questionPosition,record.result);
    if(answer.kind!=='flow'&&(answer.featureId!==record.id||
        !answer.featureId&&answer.sites.some(site=>site.featureId)))return {answer};
    return {question:record.question,result:record.result,answer};
  }
  if(m.action==='ask'||m.action==='save'){
    let position;
    if(m.position!==undefined){
      const {file,line,column}=m.position||{};
      if(typeof file!=='string'||column!==undefined&&(!Number.isInteger(column)||column<0))
        throw Error('请提供有效的源码位置。');
      ex.source(file,line,0); // Validates against the indexed snapshot, never opens a supplied path.
      position={file,line,column};
    }
    const id=m.id||(position&&ex.at(position.file,position.line,position.column)?.id);
    const answer=ex.answer(m.question,id,position);
    if(m.action==='ask')return {answer};
    if(m.version!==version)throw Error('保存前请重新查询当前源码版本。');
    const selected=answer.featureId||id;
    if(id&&id!==selected)throw Error('问题指向另一入口，请核对后重新保存。');
    const record=saveExploration(root,ex,{id:selected,question:m.question,questionPosition:position,...position});
    return {answer,record};
  }
  const plan=verificationPlan(ex,m.id,false,m.experiment);
  // A correlation ID, not an authorization secret. The host must obtain consent.
  const planId=createHash('sha256').update(JSON.stringify([root,version,m.id,plan])).digest('hex');
  if(m.action==='plan')return {plan,planId};
  if(m.confirmed!==true||m.version!==version||m.planId!==planId)
    throw Error('须先查看并确认当前项目、入口和版本的验证计划。');
  if(!m.prediction)throw Error('请先提供预测。');
  if(m.save!==undefined&&typeof m.save!=='boolean')throw Error('save 必须为布尔值。');
  if(m.question){
    const selected=ex.answer(m.question,m.id).featureId;
    if(selected&&selected!==m.id)throw Error('问题指向另一入口，请重新核对验证计划。');
  }
  const result=await verifyProject(root,ex,{id:m.id,prediction:m.prediction,inputs:m.inputs,experiment:m.experiment});
  if(!m.save)return {result};
  try{
    return {result,record:saveExploration(root,ex,{id:m.id,question:m.question,result})};
  }catch(error){
    // The project already ran. A persistence failure must not imply a retry.
    return {result,saveError:error.message};
  }
}

try{
  if(Number(process.versions.node.split('.')[0])<24)throw Error('本地探索需要 Node.js 24 或更高版本。');
  const m=await request();
  const root=process.cwd(),ex=createExplorer(readWorkspace(root));
  const reply=await explore(root,ex,m);
  console.log(JSON.stringify({ok:true,version:ex.project.version,...reply}));
}catch(error){
  console.log(JSON.stringify({ok:false,error:error.message}));
  process.exitCode=1;
}
