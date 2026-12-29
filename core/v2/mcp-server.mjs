import {createInterface} from 'node:readline';
import {once} from 'node:events';
import manifest from '../../package.json' with {type:'json'};
import {createDaemon} from './daemon.mjs';
import {createHubClient,discoverHub} from './hub.mjs';
import {object,publicError,V2Error} from './errors.mjs';

const protocols=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const string={type:'string',minLength:1,maxLength:600};
function tool(name,description,properties={},required=[],readOnlyHint=true){
  return {name:'glassbox_'+name,description,
    inputSchema:{type:'object',properties,required,additionalProperties:false},
    annotations:{readOnlyHint}};
}
const feature={featureId:string},node={...feature,nodeId:string};
const tools=[
  tool('list_features','读取当前工程、功能入口、源码版本及未提交变动。'),
  tool('get_feature_graph','读取当前版本的功能主干图、实测或静态证据及源码位置。',feature,['featureId']),
  tool('diff_impact','分析 Git 变动影响的功能、共享调用位置和建议验证项。'),
  tool('plan_experiment','预览单变量实验，不执行。可指定节点，未指定时返回各选项对应的 nodeId。',node,['featureId']),
  tool('run_experiment','仅在用户明确确认后，在隔离副本运行已预览的选项。建议用 same 或 change 预测。',
    {...node,optionId:string,prediction:string,confirmed:{type:'boolean',const:true},params:{type:'object'}},
    ['featureId','nodeId','optionId','prediction','confirmed'],false),
  tool('open_canvas','启动或复用当前 MCP 会话的本机画布服务，返回直达链接。',feature,[],false),
  tool('read_canvas_notes','读取用户钉选的证据、批注和保留行为。过期节点需重新核对源码。',{id:{type:'string',enum:['default']}})
];

function validate({properties,required},args){
  if(!object(args)||required.some(k=>!Object.hasOwn(args,k)))return false;
  return Object.entries(args).every(([k,v])=>{
    if(!Object.hasOwn(properties,k))return false;
    const p=properties[k];
    if(p.type==='object')return object(v);
    if(p.type==='boolean')return v===true;
    return typeof v==='string'&&!!v.trim()&&v.length<=600&&(!p.enum||p.enum.includes(v));
  });
}

function notes(doc,builder){
  const {version,staleNodeIds,notes=[],conclusions=[],preserve=[]}=doc;
  const nodes=Array.isArray(doc.nodes)?doc.nodes:[];
  const pins=doc.pinnedNodeIds??doc.pinnedNodes??doc.pins??doc.pinned??[];
  const ids=new Map();
  function pin(item){
    const id=typeof item==='string'?item:item?.nodeId??item?.id;
    if(typeof id==='string')ids.set(id,item);
  }
  if(Array.isArray(pins))pins.forEach(pin);
  else if(object(pins))for(const [id,value] of Object.entries(pins))if(value)pin({id,...value});
  for(const node of nodes)if(node?.pinned)pin(node);
  const pinned=Array.from(ids,([nodeId,item])=>{
    const saved=nodes.find(n=>n?.id===nodeId);
    const evidence=object(item)?item:saved;
    const stale=staleNodeIds.includes(nodeId);
    let location=evidence?.location??saved?.location;
    if(!location&&!stale){
      try{location=builder.expand(nodeId,'source').location}catch{/* A pin can refer to a non-source card. */}
    }
    return {nodeId,location,stale,title:evidence?.title??saved?.title,tier:evidence?.tier??saved?.tier,
      note:evidence?.note,conclusion:evidence?.conclusion,preserve:evidence?.preserve};
  });
  return {version,staleNodeIds,pinned,notes,conclusions,preserve};
}

function createTools(daemon){
  let listening;
  const {engine}=daemon;

  async function remoteHub(){
    const found=await discoverHub(engine.root);
    if(!found||found.pid===process.pid)return null;
    return createHubClient(found.origin,{clientKind:'mcp'});
  }

  async function syncFocus(hub,patch){
    const payload={...patch,source:'mcp'};
    engine.setFocus(payload);
    if(hub)await hub.setFocus(payload).catch(()=>{});
  }

  return async(name,args,signal)=>{
    const hub=await remoteHub();
    if(name==='glassbox_run_experiment'){
      if(hub){
        try{return await hub.experiment(args,signal)}
        catch(e){if(e?.status&&e.status<500)throw e}
      }
      return engine.experiment(args,signal);
    }
    const {snapshot,builder}=await engine.read();
    signal.throwIfAborted();
    const {featureId,nodeId}=args;
    switch(name){
      case 'glassbox_list_features':{
        if(hub){
          try{return await hub.workspace()}catch{}
        }
        return snapshot;
      }
      case 'glassbox_get_feature_graph':{
        let graph;
        if(hub){
          try{graph=await hub.graph(featureId)}
          catch(e){if(e?.status===404)throw e}
        }
        graph??=builder.graph(featureId);
        const entry=snapshot.features.find(f=>f.id===featureId);
        await syncFocus(hub,{featureId,nodeId:graph.nodes[0]?.id,label:entry?.name});
        return graph;
      }
      case 'glassbox_diff_impact':return builder.impact();
      case 'glassbox_plan_experiment':{
        const {nodes}=builder.graph(featureId);
        if(nodeId&&!nodes.some(n=>n.id===nodeId))throw new V2Error(404,'NODE_NOT_FOUND','该节点不属于当前功能。');
        const options=new Map();
        for(const n of nodes){
          if(nodeId&&n.id!==nodeId)continue;
          for(const item of builder.expand(n.id,'experiment').available)
            if(!options.has(item.id))options.set(item.id,nodeId?item:{...item,nodeId:n.id});
        }
        return [...options.values()];
      }
      case 'glassbox_read_canvas_notes':{
        const doc=hub
          ?await hub.readCanvas(args.id||'default').catch(()=>engine.canvas.read(snapshot.version,args.id))
          :engine.canvas.read(snapshot.version,args.id);
        const activeFocus=hub
          ?(await hub.getFocus().catch(()=>({focus:engine.getFocus()}))).focus
          :engine.getFocus();
        return {...notes(doc,builder),focus:activeFocus??null};
      }
      case 'glassbox_open_canvas':{
        const id=featureId??snapshot.features[0]?.id??null;
        if(id)builder.graph(id);
        const entry=id?snapshot.features.find(f=>f.id===id):null;
        let origin;
        if(hub){
          origin=hub.origin;
        }else{
          // Advertise our Hub so VS Code, CLI, and browser tabs opened next share this exact runtime.
          listening??=daemon.listen(0,{advertise:true}).catch(e=>{listening=undefined;throw e});
          origin=await listening;
        }
        if(id)await syncFocus(hub,{featureId:id,label:entry?.name});
        const url=new URL('/canvas',origin);
        if(id)url.searchParams.set('feature',id);
        return {url:url.href,featureId:id,version:snapshot.version,reusedHub:Boolean(hub)};
      }
    }
  };
}

// One UTF-8 JSON-RPC message per line. Only protocol messages go to stdout.
export async function mcpCommand(root){
  const daemon=createDaemon(root),call=createTools(daemon);
  const pending=new Map();
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
  let initialized=false;
  function send(id,body){
    return process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...body})+'\n');
  }
  const error=(id,code,message)=>send(id,{error:{code,message}});
  async function invoke(id,name,args,signal){
    let result;
    try{
      const data=await call(name,args,signal);
      result={content:[{type:'text',text:JSON.stringify(data)}],
        structuredContent:Array.isArray(data)?{available:data}:data,isError:false};
    }catch(e){
      const {code,message}=publicError(e);
      result={content:[{type:'text',text:JSON.stringify({error:{code,message}})}],isError:true};
    }
    if(!signal.aborted&&!send(id,{result}))await once(process.stdout,'drain');
  }
  function receive(line){
    let message;
    try{message=JSON.parse(line)}catch{return error(null,-32700,'Parse error')}
    if(!object(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string')
      return error(null,-32600,'Invalid request');
    const {id,method,params={}}=message;
    if(id===undefined){
      if(method==='notifications/cancelled')pending.get(params?.requestId)?.controller.abort();
      return;
    }
    if((typeof id!=='string'&&!Number.isSafeInteger(id))||pending.has(id))return error(null,-32600,'Invalid request ID');
    if(!object(params))return error(id,-32602,'Invalid params');
    if(method==='ping')return send(id,{result:{}});
    if(method==='initialize'){
      if(initialized)return error(id,-32600,'Already initialized');
      if(typeof params.protocolVersion!=='string')return error(id,-32602,'Missing protocolVersion');
      initialized=true;
      const protocolVersion=protocols.includes(params.protocolVersion)?params.protocolVersion:protocols[0];
      return send(id,{result:{protocolVersion,capabilities:{tools:{listChanged:false}},
        serverInfo:{name:'glassbox',version:manifest.version}}});
    }
    if(!initialized)return error(id,-32002,'Server not initialized');
    if(method==='tools/list')return send(id,{result:{tools}});
    if(method!=='tools/call')return error(id,-32601,'Method not found');
    const {name,arguments:args={}}=params;
    const spec=tools.find(t=>t.name===name);
    if(!spec)return error(id,-32602,'Unknown tool');
    if(!validate(spec.inputSchema,args)){
      if(name==='glassbox_run_experiment'&&args?.confirmed!==true)
        return send(id,{result:{isError:true,content:[{type:'text',text:'CONFIRMATION_REQUIRED: 请先明确确认运行对照实验。'}]}});
      return error(id,-32602,'Invalid tool arguments');
    }
    const controller=new AbortController();
    const done=invoke(id,name,args,controller.signal).finally(()=>pending.delete(id));
    pending.set(id,{controller,done});
  }
  const stop=()=>{
    for(const {controller} of pending.values())controller.abort();
    lines.close();
  };
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,stop);
  try{
    for await(const line of lines){
      if(line.trim())receive(line);
    }
    await Promise.allSettled([...pending.values()].map(p=>p.done));
  }finally{
    for(const signal of ['SIGTERM','SIGINT'])process.off(signal,stop);
    await daemon.close();
  }
}
