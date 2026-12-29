import * as vscode from 'vscode';
import {randomBytes} from 'node:crypto';
import {basename,relative,join} from 'node:path';
import {realpath,readFile,lstat} from 'node:fs/promises';
import {sourceText} from '../../studio/features/source-text.js';
import {isNative,excluded,sourceFile} from '../../studio/features/source-files.js';
import {digest} from '../../studio/digest.js';
import {projectWorker} from './project-worker.js';
import {lesson,coachPrompt} from '../../studio/features/lesson.js';
import {native} from '../../studio/features/indexer-native.js';
import {createCanvasController} from './canvas-panel.js';
import {createFeatureTreeProvider} from './feature-tree.js';
import {createGlassboxCodeLensProvider} from './codelens.js';
import {detectSetupTargets,runSetup} from '../../core/v2/setup.mjs';
import panel from './panel.html';

const {window,workspace,commands}=vscode;
const normalize=text=>text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
const valid=doc=>doc?.uri.scheme==='file'&&(isNative(doc.fileName)||['c','cpp'].includes(doc.languageId));
const localName=(root,file)=>root?relative(root.fsPath,file).replaceAll('\\','/'):basename(file);
const limit=3*1024*1024;
const sourceGlob='**/*.{c,C,cc,cpp,cxx,h,hh,hpp,hxx,ipp,inl,tpp,ixx,cppm}';
const projectGlob='**/*.{c,C,cc,cpp,cxx,h,hh,hpp,hxx,ipp,inl,tpp,ixx,cppm,js,mjs,cjs,ts,jsx,tsx,html,htm,vue,svelte,css,py,java,go,rs,cs,rb,php,swift,sql}';
const keyOf=doc=>doc.uri.toString();
const location=s=>({name:s.data.name,file:s.data.file,line:s.data.line});
const samePlace=(a,b)=>a?.uri.toString()===keyOf(b.document)&&
  a.selection.start.line===b.selection.start.line&&a.selection.end.line===b.selection.end.line&&
  a.selection.start.character===b.selection.start.character&&a.selection.end.character===b.selection.end.character;

// Read only the folder containing the active editor. Keep unsaved buffers in
// preference to disk and reject links outside this folder, even via parents.
async function projectFor(doc,stopped,cached){
  const root=workspace.getWorkspaceFolder(doc.uri)?.uri;
  const file=localName(root,doc.fileName);
  const sources=Object.create(null),uris=new Map([[file,doc.uri]]);
  const active=doc.getText();
  if(Buffer.byteLength(active)>=limit)throw Error('文件太大，请打开小于 3 MB 的源码。');
  if(cached?.uris.get(file)?.toString()===keyOf(doc)&&cached.sources[file]===normalize(active)){
    return {...cached,file};
  }
  sources[file]=normalize(active);
  const result={file,sources,uris};
  if(!root||!workspace.isTrusted||root.scheme!=='file')return result;
  const base=await realpath(root.fsPath);
  const found=await workspace.findFiles(new vscode.RelativePattern(root,sourceGlob),
    '**/{.git,node_modules,build,dist,vendor,CMakeFiles,cmake-build-*}/**',301);
  let budget=8*1024*1024;
  result.partial=found.length>300;
  for(const uri of found.slice(0,300)){
    if(stopped())return;
    const key=localName(root,uri.fsPath);
    if(uris.has(key)||excluded(key)||!isNative(key))continue;
    try{
      const stat=await lstat(uri.fsPath);
      if(!stat.isFile()||stat.size>=limit||stat.size>budget){result.partial=true;continue}
      if(localName({fsPath:base},await realpath(uri.fsPath))!==key)continue;
      const buffer=workspace.textDocuments.find(d=>d.uri.toString()===uri.toString());
      const text=buffer?buffer.getText():sourceText(key,await readFile(uri.fsPath));
      if(text.includes('\0'))continue;
      budget-=Buffer.byteLength(text);
      if(budget<0){result.partial=true;break}
      sources[key]=normalize(text);
      uris.set(key,uri);
    }catch{result.partial=true}
  }
  return result;
}

export function activate(context){
  let view,session,request,serial=0,loading=false,notice='';
  let following=false,hold=false,timer,navigating=false,revision=0;
  let catalog,client,returnPage;
  const pages=[];
  const folder=()=>{
    if(!workspace.isTrusted)return;
    const doc=window.activeTextEditor?.document;
    const root=(doc&&workspace.getWorkspaceFolder(doc.uri)||workspace.workspaceFolders?.[0])?.uri;
    if(root?.scheme==='file')return root;
  };
  const projectKey=()=>client&&(catalog||returnPage)?client.root:folder()?.fsPath||session?.uri.toString();
  const trail=[];
  const send=packet=>view?.webview.postMessage(packet);
  const pageTitle=p=>p&&(p.result?.kind==='flow'?'连续观察记录':p.feature?.name||'功能目录');
  const historyTitle=p=>p?.asked&&p.asked!==catalog.asked?p.asked:
    p?.position?p.position.file+':'+p.position.line:pageTitle(p);
  // Keep only view state from the same immutable worker snapshot. The editor
  // location can move after a question without changing what it referred to.
  function rememberPage(page){
    if(page.flow)return;
    pages.push({...page,busy:false});
    if(pages.length>12)pages.shift();
  }
  function syncHistory(records){
    for(const page of [catalog,...pages]){
      page.records=records;
      page.saved=records[0];
      if(!page.recordKey||records.some(r=>r.key===page.recordKey))continue;
      delete page.recordKey;
      delete page.review;
      delete page.result;
      delete page.answer;
    }
  }
  const controls=()=>({following,back:catalog?historyTitle(pages.at(-1)):trail.at(-1)?.data.name||pageTitle(returnPage),
    trail:trail.map(s=>s.id)});
  const render=(extra={})=>send({type:'show',data:session?.data,id:session?.id,serial,loading,notice,
    canBrowse:!!folder(),projectKey:projectKey(),catalog:catalog&&{...catalog,...extra},
    trusted:workspace.isTrusted,...controls()});
  function stop(){
    request?.cancel();request=undefined;
  }
  function clear(){
    clearTimeout(timer);stop();session=undefined;loading=false;notice='';hold=false;return ++serial;
  }
  async function show(mode='explain',editor=window.activeTextEditor,reason='explicit'){
    clearTimeout(timer);
    if(!valid(editor?.document)){
      if(reason!=='follow'){
        notice='当前文件不支持光标讲解，请打开 C/C++ 源码。'+(session?'下方保留上次的讲解。':'');
        render();
      }
      return;
    }
    if(catalog?.busy||catalog?.flow)return;
    if(catalog){returnPage=catalog;catalog=undefined}
    if(returnPage&&folder()?.fsPath!==client?.root)dropCatalog();
    const previous=session;
    const token=++serial,versionAtStart=revision;
    stop();notice='';
    const {document,selection}=editor;
    const start=selection.start.line+1;
    const end=Math.max(start,selection.end.line+(selection.end.character?1:0));
    const range=selection.isEmpty?null:{start,end};
    const version=document.version;
    loading=true;
    if(!previous)render();
    try{
      const project=await projectFor(document,()=>token!==serial,reason==='refresh'?null:previous?.project);
      if(!project||token!==serial)return;
      if(document.version!==version||revision!==versionAtStart)throw Error('源码已变化，请重新读取。');
      project.index??=native(project.sources);
      const data=lesson(project.sources,project.file,start,range,mode,project.index,selection.start.character);
      data.column=selection.start.character;
      if(project.sources!==previous?.project.sources)trail.length=0;
      else if(!samePlace(previous,{document,selection})&&
        (reason!=='follow'||previous.data.file!==data.file||previous.data.line!==data.line)){
        trail.push(previous);
        if(trail.length>10)trail.shift();
      }
      hold=mode!=='explain';
      session={id:token,project,data,selection,uri:document.uri,history:[]};
      if(project.partial)notice='仅索引了部分文件，可能缺少调用位置。';
      return location(session);
    }catch(e){if(token===serial)notice=e.message}
    finally{if(token===serial){loading=false;render()}}
  }
  function invalidate(message){
    dropCatalog();
    revision++;trail.length=0;
    clear();notice=message;render();
  }
  function followCursor(){
    clearTimeout(timer);
    if(catalog||!following||hold||navigating||request||view?.visible!==true)return;
    timer=setTimeout(()=>{
      const editor=window.activeTextEditor;
      if(!following||hold||navigating||request||!view?.visible||!valid(editor?.document)||samePlace(session,editor))return;
      void show('explain',editor,'follow');
    },280);
  }
  function toggle(){
    following=!following;
    send({type:'controls',serial,...controls()});
    followCursor();
    return following;
  }
  async function back(){
    if(catalog?.busy||catalog?.flow||loading||navigating)return;
    if(!trail.length&&(catalog?pages.length:returnPage)){
      const current=catalog;
      clear();
      catalog=catalog?pages.pop():returnPage;
      if(current?.result&&!current.review&&!catalog.review&&current.recordKey===catalog.recordKey&&
        current.feature?.id===catalog.feature?.id)catalog.result??=current.result;
      returnPage=undefined;
      return restorePage(catalog);
    }
    const last=trail.at(-1),current=session;
    if(!last||loading||navigating)return;
    navigating=true;
    clearTimeout(timer);
    try{
      const doc=await workspace.openTextDocument(last.uri);
      if(current!==session||last!==trail.at(-1))return;
      if(normalize(doc.getText())!==last.project.sources[last.data.file]){
        return invalidate('之前的源码有变化，请重新读取。');
      }
      const editor=await window.showTextDocument(doc,{preview:true,preserveFocus:false});
      if(current!==session||last!==trail.at(-1))return;
      editor.selection=last.selection;
      editor.revealRange(last.selection,vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      clear();session=trail.pop();
      hold=session.data.mode!=='explain'||session.history.length>0;
      render();return location(session);
    }catch{
      if(current===session)invalidate('无法打开之前的源码，请重新读取。');
    }finally{navigating=false}
  }
  async function jump(file,line,inspect,from,column){
    const current=session,uri=current?.project.uris.get(file);
    if(navigating||!uri||!Number.isInteger(line)||line<1)return;
    navigating=true;
    clearTimeout(timer);
    try{
      const doc=await workspace.openTextDocument(uri);
      if(current!==session||line>doc.lineCount)return;
      if(normalize(doc.getText())!==current.project.sources[file]){
        return invalidate('源码或文件编码有变化，请在编辑器中重新读取。');
      }
      const editor=await window.showTextDocument(doc,{preview:true,preserveFocus:false});
      if(current!==session)return;
      const pos=new vscode.Position(line-1,Number.isSafeInteger(column)&&column>0?column:0);
      editor.selection=new vscode.Selection(pos,pos);
      editor.revealRange(doc.lineAt(pos).range,vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      if(inspect){
        // On a definition link, return to the call itself unless the reader
        // selected a range: in that case preserve both ends and its direction.
          const call=current.data.steps.find(s=>s.line===from&&s.target?.file===file&&
            s.target.focus===line&&s.target.column===column);
          if(current.selection.isEmpty&&call){
            const col=call.column??0;
            current.selection=new vscode.Selection(from-1,col,from-1,col);
            current.data={...current.data,focus:from,column:col};
        }
        await show('explain',editor);
      }
    }finally{navigating=false}
  }
  async function ask(current,mode,question){
    if(request||!workspace.isTrusted||!current.data.snippet)return;
    const source=new vscode.CancellationTokenSource();
    request=source;
    const active=()=>request===source&&current===session;
    const reply=data=>{if(active())send({type:'reply',serial,...data})};
    try{
      let model=current.model;
      if(!model){
        const models=await vscode.lm.selectChatModels();
        if(!active())return;
        if(!models.length)throw Error('没有可用的 VS Code 聊天模型。可以在本机练习，或复制材料到桌面助手。');
        const picked=await window.showQuickPick(models.map(m=>({label:m.name,description:m.vendor,model:m})),
          {title:'发送预览中的代码和问题到哪个模型？',placeHolder:'选择后发送，Esc 取消'},source.token);
        if(!active()||!picked)return reply({cancelled:true});
        model=picked.model;
      }
      const Msg=vscode.LanguageModelChatMessage;
      const prompt=coachPrompt(current.data,mode);
      const messages=[Msg.User(prompt),...current.history.slice(-4).flatMap(pair=>[Msg.User(pair.question),Msg.Assistant(pair.answer)]),Msg.User(question)];
      const counts=await Promise.all(messages.map(m=>model.countTokens(m,source.token)));
      if(counts.reduce((a,b)=>a+b,0)>model.maxInputTokens)throw Error('内容超出模型容量，请选更少的行再试。');
      if(!active())return;
      const response=await model.sendRequest(messages,{},source.token);
      let answer='';
      for await(const part of response.text){
        if(!active())return;
        current.model=model;
        answer=(answer+part).slice(0,6000);
        reply({answer,model:model.name});
        if(answer.length>=6000)break;
      }
      if(!answer.trim())throw Error('模型没有返回文字，请重试。');
      current.history=[...current.history,{question,answer}].slice(-4);
    }catch(error){
      if(active())reply({error:/^(没有可用|内容超出|模型没有)/.test(error.message)?error.message:'模型暂不可用，请检查 VS Code 的模型权限或改用本机练习。'});
    }finally{
      if(active()){reply({done:true});request=undefined}
      source.dispose();
    }
  }
  function dropCatalog(){
    pages.length=0;
    catalog=returnPage=undefined;
    client?.dispose();
    client=undefined;
  }
  function dirty(root){
    return workspace.textDocuments.filter(doc=>doc.isDirty&&doc.uri.scheme==='file'&&
      workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath===root.fsPath&&sourceFile(localName(root,doc.fileName)));
  }
  async function browse(msg={}){
    const root=folder();
    if(catalog?.busy||catalog?.flow||loading||navigating)return;
    if(!root){
      notice='请打开受信任的本机工程文件夹。';
      render();return;
    }
    const previous=client?.root===root.fsPath?catalog:undefined;
    const rescan=msg.refresh&&previous;
    const history=rescan?pages.slice():[];
    const token=clear();
    trail.length=0;
    loading=true;
    try{
      const refresh=msg.refresh||client?.root!==root.fsPath;
      if(refresh){
        dropCatalog();render();
        const buffers=dirty(root).map(doc=>({file:localName(root,doc.fileName),text:normalize(doc.getText())}));
        if(buffers.reduce((n,b)=>n+Buffer.byteLength(b.text),0)>12*1024*1024)throw Error('未保存的源码超过 12 MB。');
        client=projectWorker(context.extensionPath,root.fsPath,buffers);
      }
      const query=rescan?previous.query:typeof msg.query==='string'?msg.query.slice(0,200):'';
      const state=await client.send({type:'catalog',id:msg.id,query,offset:rescan?previous.offset:msg.offset});
      if(token!==serial)return;
      if(rescan&&state.version===previous.version){
        pages.push(...history);
        catalog=previous;
        syncHistory(state.records);
        if(catalog.position)await locate(catalog.position,true);
        return {name:catalog.name,total:catalog.total,version:catalog.version,feature:catalog.feature?.name};
      }
      if(!refresh&&previous&&msg.id){
        rememberPage(previous);
      }else if(!msg.id)pages.length=0;
      catalog=state;returnPage=undefined;
      notice=state.warning||(rescan?'源码已变化，请重新选择要查证的位置。':'');
      return {name:state.name,total:state.total,version:state.version,feature:state.feature?.name};
    }catch(e){
      if(token===serial){dropCatalog();notice=e.message}
    }finally{if(token===serial){loading=false;render()}}
  }

  async function restorePage(page){
    try{
      if(page.position)await locate(page.position,true);
    }catch(e){if(page===catalog)notice=e.message}
    if(page!==catalog)return;
    render({question:page.draft??page.asked??''});
    return {name:pageTitle(page)};
  }

  async function locate({file,line,column,featureId},restoring=false){
    if(!catalog||navigating||catalog.busy)return;
    const current=client,page=catalog;
    navigating=true;
    try{
      const {version,state,label,code}=await current.send({type:'locate',file,line,column,
        id:page.feature?.id,featureId:page.flow?undefined:featureId,hasResult:!!page.result||!!page.flow});
      if(current!==client)return;
      const doc=await workspace.openTextDocument(vscode.Uri.file(join(current.root,file)));
      if(current!==client)return;
      if(digest(normalize(doc.getText()))!==version){
        return invalidate('源码或编码有变化，请刷新功能目录。');
      }
      const editor=await window.showTextDocument(doc,{preview:true,preserveFocus:false});
      if(current!==client)return;
      const pos=new vscode.Position(line-1,Number.isSafeInteger(column)&&column>=0?column:0);
      editor.selection=new vscode.Selection(pos,pos);
      editor.revealRange(doc.lineAt(pos).range,vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      if(!restoring&&!page.flow&&valid(doc))return await show('explain',editor);
      const prior=page.position;
      if(!restoring&&(state||prior?.file!==file||prior.line!==line||prior.column!==column)){
        rememberPage(page);
        if(state){
          catalog=state;
          if(!page.feature&&!page.result&&page.asked){
            const {asked,answer,questionPosition}=page;
            Object.assign(catalog,{asked,answer,questionPosition});
          }
        }
        delete catalog.structure;
      }
      catalog.position={file,line,column};
      catalog.positionLabel=label;
      catalog.positionCode=code;
      if(catalog!==page)render({question:catalog.asked});
    }finally{navigating=false}
  }

  async function endFlow(message=''){
    if(!catalog?.flow||catalog.stopping)return;
    // Invalidate a pending step (or password prompt) before closing its page.
    const page=catalog={...catalog,busy:true,stopping:true};
    serial++;render();
    try{await client.send({type:'cancel'})}
    catch(e){message=e.message}
    if(catalog!==page)return;
    delete page.flow;
    delete page.stopping;
    page.busy=false;
    notice=message||'已结束连续观察。';
    if(!page.result)notice+='没有采集到运行记录。';
    render();
  }

  async function runFlow(msg){
    const previous=catalog,worker=client;
    if(previous.busy||loading||navigating)return;
    const start=msg.type==='startFlow';
    let action;
    if(start){
      if(previous.flow||!previous.flowPlan||previous.feature)return;
      const confirmed=await window.showWarningMessage('在此工程连续操作页面并观察运行？',{modal:true,
        detail:worker.root+'\n'+previous.flowPlan.description+'\n程序以你的账户权限运行，请只运行你信任的代码。'},'开始观察');
      if(confirmed!=='开始观察'||catalog!==previous||client!==worker||!workspace.isTrusted)return;
      rememberPage(previous);
    }else{
      action=previous.flow?.actions.find(a=>a.id===msg.actionId);
      if(!action)return;
    }
    const {name,version,query,offset,total,entries,plan,flowPlan,saved,records}=previous;
    const page=catalog=start?{name,version,query,offset,total,entries,plan,flowPlan,saved,records,
      flow:{page:'正在打开页面…',actions:[]}}:{...previous};
    page.busy=true;
    serial++;notice='';render();
    try{
      let value;
      if(action?.input){
        // Values never pass through the webview, draft cache or history.
        value=await window.showInputBox({title:'填写当前页面',prompt:action.label,password:!!action.secret});
        if(value===undefined||catalog!==page)return;
      }
      const state=start?await worker.send({type:'startFlow'},progress=>{
        if(catalog!==page)return;
        page.flow.page=progress;
        render();
      }):await worker.send({type:'stepFlow',actionId:action.id,value});
      if(catalog!==page)return;
      page.flow={page:state.page,actions:state.actions};
      if(state.result?.text)page.result=state.result;
      delete page.answer;
      delete page.asked;
      delete page.questionPosition;
    }catch(e){
      if(catalog===page)await endFlow(action?.secret?'密码输入未完成。':'连续观察中断：'+e.message);
    }finally{
      if(catalog===page){page.busy=false;render()}
    }
  }

  async function directoryAction(msg){
    if(!workspace.isTrusted||!catalog||!client)return;
    if(msg.type==='stopFlow')return endFlow();
    if(msg.type==='startFlow'||msg.type==='stepFlow')return runFlow(msg);
    const page=catalog,worker=client,id=page.feature?.id;
    if(page.flow&&!['locate','clearPosition','question','save'].includes(msg.type))return;
    if(page.busy){
      if(msg.type==='stopObservation'&&page.runningBrowser&&!page.stopping){
        page.stopping=true;
        await worker.send({type:'cancel'});
      }
      return;
    }
    const active=()=>catalog===page&&client===worker;
    const request=(type,params)=>worker.send({type,id,position:page.position,...params});
    let running=false;
    notice='';
    try{
      if(msg.type==='locate')return await locate(msg);
      if(msg.type==='clearPosition'&&page.position){
        rememberPage(page);
        delete page.position;
        delete page.positionLabel;
        delete page.positionCode;
        delete page.structure;
      }
      if(msg.type==='structure'){
        const edges=await request('structure');
        page.structure=edges.slice(0,500);
        if(edges.length>500)notice='显示前 500 条关联，可选择具体功能缩小范围。';
      }
      if(msg.type==='question'){
        const question=msg.question?.trim().slice(0,600);
        if(!question)return;
        const position=page.position;
        const result=page.review||page.draft||page.result?.historicalVersion?undefined:page.result;
        const answer=await request('question',{question,result});
        if(!active()||position!==page.position)return;
        if(!page.flow&&answer.featureId&&answer.featureId!==id){
          const selected=await request('catalog',{id:answer.featureId});
          if(!active()||position!==page.position)return;
          rememberPage(page);
          catalog={...selected,asked:question,questionPosition:{},answer};
          return render({question});
        }
        if(page.asked&&(page.asked!==question||page.questionPosition?.file!==position?.file||
          page.questionPosition?.line!==position?.line||page.questionPosition?.column!==position?.column))rememberPage(page);
        delete page.draft;
        page.asked=question;
        page.questionPosition=position||{};
        page.answer=answer;
      }
      if(msg.type==='verify'){
        if(page.plan.kind==='none')return;
        const {inputs,prediction='',experiment}=msg;
        // Resolve the scope from this worker snapshot, not from the webview.
        const trial=page.plan.experiments?.find(item=>item.id===experiment&&item.kind==='reload');
        if(experiment!==undefined&&!trial)throw Error('这项实验已不可用，请重新选择。');
        const browser=!!trial||page.plan.kind==='browser';
        if(typeof prediction!=='string'||((trial||!browser)&&!prediction.trim()))throw Error('先写下你的预测。');
        const more=!browser&&page.plan.kind==='node'&&page.plan.files?['运行全部 '+page.plan.total+' 个测试文件']:[];
        const prompt=trial?'运行刷新对照实验？':browser?'自动点击「'+page.plan.action+'」并观察实际运行？':'运行此工程的代码？';
        const action=trial?'运行对照':browser?'开始观察':'运行验证';
        const confirmed=await window.showWarningMessage(prompt,{modal:true,
          detail:worker.root+'\n'+(trial?.description||page.plan.description)+'\n程序以你的账户权限运行，请只验证你信任的代码。'},action,...more);
        if(!active()||page.busy||!workspace.isTrusted||![action,...more].includes(confirmed))return;
        running=true;
        page.runningBrowser=browser;
        page.busy=true;render();
        const result=await request('verify',{inputs,prediction:prediction.slice(0,600),all:more.includes(confirmed),experiment:trial?.id});
        if(active()&&!page.stopping){
          if(page.review)rememberPage(page);
          delete page.review;
          delete page.recordKey;
          delete page.draft;
          if(['observation','flow'].includes(page.answer?.kind))delete page.answer;
          page.result=result;
        }
      }
      if(msg.type==='save'){
        const question=msg.question||page.asked;
        if(!question&&!id&&!page.position&&(!page.result||page.review))throw Error('先选一个功能、提问或完成验证。');
        const questionPosition=question===page.asked?page.questionPosition:page.position;
        // Saving a current-source follow-up must not promote old evidence.
        await request('save',{question,draft:!!question&&question!==page.asked,questionPosition:questionPosition||{},
          ...page.position,result:page.review?undefined:page.result});
        notice=page.review?'已另存当前问题与位置，未复制旧版结果。':'已新增一条本机记录，可在其他入口继续。';
      }
      if(msg.type==='forget'){
        const all=msg.all===true&&msg.key===undefined;
        const item=page.records.find(r=>r.key===msg.key);
        if(!all&&!item)return;
        const keys=all?page.records.map(r=>r.key):undefined;
        const prompt=all?'清除这个工程的全部 '+keys.length+' 条探索记录？':'删除这条探索记录？';
        const detail=(all?worker.root+'\n包括筛选后未显示的记录。':item.title+' · '+new Date(item.savedAt).toLocaleString()+
          (item.question?'\n'+item.question:''))+
          '\n记录和已保存的结果将从本机删除，所有入口都无法再恢复。';
        const action=all?'清除全部':'删除';
        const confirmed=await window.showWarningMessage(prompt,{modal:true,detail},action);
        if(!active()||confirmed!==action||!workspace.isTrusted)return;
        await request('forget',all?{all:true,keys}:{key:item.key});
        notice=all?'已清除所确认的探索记录。':'已删除这条记录。';
      }
      if(['save','forget','history'].includes(msg.type)){
        const records=await request('history');
        if(active())syncHistory(records);
      }
      if(msg.type==='resume'){
        const saved=await request('resume',{key:msg.key});
        if(!active())return;
        rememberPage(page);
        catalog=saved.state;
        syncHistory(catalog.records);
        notice=catalog.review?'已打开旧版记录，未重新运行。':'已恢复探索进度，未重新运行。';
        return await restorePage(catalog);
      }
    }catch(e){if(active())notice=e.message}
    finally{
      if(running){
        if(active()&&page.stopping)notice='已停止观察。'+(page.result?'下方仍是上次的运行记录。':'');
        delete page.stopping;
        delete page.runningBrowser;
        page.busy=false;
      }
      if(active())render();
    }
  }

  async function receive(msg){
    if(msg?.type==='ready'){
      if(!session&&!catalog&&!loading&&!notice){
        if(folder())return browse();
        if(valid(window.activeTextEditor?.document))return show();
      }
      return render();
    }
    if(msg?.type==='refresh')return show('explain',window.activeTextEditor,'refresh');
    if(msg?.type==='follow')return toggle();
    if(msg?.type==='open')return commands.executeCommand('workbench.action.files.openFile');
    if(msg?.serial!==serial)return;
    if(msg.type==='catalog')return browse(msg);
    if(msg.type==='back')return back();
    if(catalog)return directoryAction(msg);
    if(!session)return;
    const mode=['explain','practice','recap'].includes(msg.mode)?msg.mode:'explain';
    if(msg.type==='hold'){
      const paused=hold;
      hold=!!msg.value;
      if(hold)clearTimeout(timer);
      else if(paused)followCursor();
      return;
    }
    if(msg.type==='jump')return jump(msg.file,msg.line,msg.inspect,msg.from,msg.column);
    if(msg.type==='stop'){stop();return send({type:'reply',serial,done:true,cancelled:true})}
    const question=typeof msg.question==='string'?msg.question.trim().slice(0,1600):'';
    if(msg.type==='copy'&&session.data.snippet){
      const token=serial;
      await vscode.env.clipboard.writeText(coachPrompt(session.data,mode)+(question?'\n\n'+question:''));
      if(serial===token)send({type:'copied',serial});
      return;
    }
    if(msg.type==='ask'&&question)return ask(session,mode,question);
  }
  const provider={resolveWebviewView(v){
    view=v;
    v.webview.options={enableScripts:true,localResourceRoots:[]};
    v.onDidChangeVisibility(followCursor);
    v.webview.onDidReceiveMessage(message=>receive(message).catch(()=>window.showWarningMessage('操作没完成，请重新读取当前文件。')));
    v.onDidDispose(()=>{if(view===v){view=undefined;trail.length=0;dropCatalog();clear()}});
    v.webview.html=panel.replaceAll('NONCE',randomBytes(18).toString('hex'));
  }};
  const sub=context.subscriptions;
  const getRootPath=()=>folder()?.fsPath;
  let featureTree,codeLensProvider,statusBar,editorSyncTimer,prewarmTimer;
  function updateStatusBar(info={}){
    if(!statusBar)return;
    const root=getRootPath();
    if(!root){statusBar.hide();return}
    const diffCount=info.diffCount||0;
    const s=info.surfaces;
    const external=(s?.canvas||0)+(s?.mcp||0)+(s?.cli||0);
    const parts=['$(type-hierarchy-sub) Glassbox'];
    if(diffCount>0)parts.push(`${diffCount} 变动`);
    if(external>0)parts.push('Hub 同步');
    else if(info.followEditor)parts.push('跟随光标');
    statusBar.text=parts.join(' · ');
    statusBar.tooltip='点击在 Glassbox 无界画布中定位当前代码 (Alt+G)\n快捷键：Ctrl+Alt+G 打开画布 · Ctrl+Alt+Shift+G 跨端联动';
    statusBar.show();
  }
  async function sendToNativeChat(payload){
    const text=typeof payload==='string'?payload:payload?.prompt;
    if(!text)return false;
    await vscode.env?.clipboard?.writeText?.(text).catch?.(()=>{});
    try{
      await commands.executeCommand('workbench.action.chat.open',{query:text});
      window.setStatusBarMessage?.('Glassbox：已将证据上下文直接发往 AI 对话',3200);
      return true;
    }catch{
      window.showInformationMessage('已复制 Glassbox 证据上下文，可直接粘贴到 Codex / Claude Code / AI 对话。');
      return false;
    }
  }
  if(typeof window.createStatusBarItem==='function'){
    statusBar=window.createStatusBarItem(vscode.StatusBarAlignment?.Left??1,90);
    statusBar.command='glassbox.locateInCanvas';
    sub.push(statusBar);
    updateStatusBar();
  }
  const canvasController=createCanvasController(context,getRootPath,()=>{
    featureTree?.reload();
    codeLensProvider?.refresh();
  },updateStatusBar,sendToNativeChat);
  featureTree=createFeatureTreeProvider(canvasController,getRootPath);
  codeLensProvider=createGlassboxCodeLensProvider(canvasController,getRootPath);

  if(typeof vscode.languages?.registerCodeLensProvider==='function'){
    sub.push(vscode.languages.registerCodeLensProvider({scheme:'file'},codeLensProvider),codeLensProvider);
  }
  // Silent background pre-warm so opening Canvas / CodeLens is instant (<50ms)
  if(getRootPath()){
    prewarmTimer=setTimeout(()=>canvasController.prewarm(),700);
    if(typeof prewarmTimer.unref==='function')prewarmTimer.unref();
    sub.push({dispose:()=>clearTimeout(prewarmTimer)});
  }

  function scheduleEditorCanvasSync(editor=window.activeTextEditor){
    clearTimeout(editorSyncTimer);
    if(!canvasController.isOpen()||!canvasController.isFollowingEditor())return;
    const root=getRootPath();
    if(!root||!editor||editor.document.uri.scheme!=='file')return;
    const rel=relative(root,editor.document.fileName).replaceAll('\\','/');
    if(rel.startsWith('..'))return;
    const line=editor.selection.active.line+1;
    editorSyncTimer=setTimeout(()=>{
      void canvasController.syncFromEditor(rel,line);
    },220);
  }

  if(typeof window.registerTreeDataProvider==='function'){
    sub.push(window.registerTreeDataProvider('glassbox.features',featureTree));
  }
  const revealLegacyCoach=()=>commands.executeCommand('setContext','glassbox.legacyPanelVisible',true);
  sub.push(
    commands.registerCommand('glassbox.openCanvas',()=>canvasController.open()),
    commands.registerCommand('glassbox.openFeatureOnCanvas',item=>{
      const id=typeof item==='string'?item:item?.feature?.id;
      canvasController.open(id);
    }),
    commands.registerCommand('glassbox.stackFeatureOnCanvas',item=>{
      const id=typeof item==='string'?item:item?.feature?.id;
      if(id)canvasController.stackFeature(id);
    }),
    commands.registerCommand('glassbox.locateInCanvas',async()=>{
      const root=getRootPath();
      const editor=window.activeTextEditor;
      if(!root||!editor||editor.document.uri.scheme!=='file'){
        canvasController.open();
        return;
      }
      const rel=relative(root,editor.document.fileName).replaceAll('\\','/');
      if(rel.startsWith('..')){
        canvasController.open();
        return;
      }
      const line=editor.selection.active.line+1;
      try{return await canvasController.locateInCanvas(rel,line)}
      catch(err){window.showWarningMessage('定位失败：'+(err?.message||err))}
    }),
    commands.registerCommand('glassbox.sendToChat',async payload=>{
      if(payload)return sendToNativeChat(payload);
      const root=getRootPath(),editor=window.activeTextEditor;
      if(!root||!editor)return;
      const rel=relative(root,editor.document.fileName).replaceAll('\\','/');
      const line=editor.selection.active.line+1;
      return sendToNativeChat(`[Glassbox 源码定位]\n- 文件：${rel}:${line}\n请结合 Glassbox MCP 证据帮我分析这段逻辑。`);
    }),
    commands.registerCommand('glassbox.setupAiTools',async()=>{
      const root=getRootPath();
      if(!root){
        window.showWarningMessage('请先打开受信任的本地工程文件夹。');
        return;
      }
      const repoCli=join(context.extensionPath,'..','..','cli.mjs');
      const cliOpt={cliPath:repoCli};
      let plan;
      try{
        const {existsSync}=await import('node:fs');
        plan=detectSetupTargets(root,existsSync(repoCli)?cliOpt:{cliPath:null});
      }catch{plan=detectSetupTargets(root,{cliPath:null})}
      const preview=runSetup(root,{dryRun:true,cliPath:plan.entry.args[0]?.endsWith('cli.mjs')?plan.entry.args[0]:null});
      const list=preview.results.map(r=>`• ${r.name}：${r.path}${r.previousRoot?`（将从 ${r.previousRoot} 切换至当前工程）`:''}`).join('\n');
      const confirmed=await window.showInformationMessage(
        '一键将当前工程接入本机 AI 工具（首次修改自动生成 .glassbox.bak 备份）？',
        {modal:true,detail:`将写入 Glassbox MCP 接入配置到以下位置：\n${list}\n\n提示：全局配置会指向本次接入的工程；如需撤回可运行 glassbox setup --uninstall 或 --restore。`},
        '立即接入'
      );
      if(confirmed!=='立即接入')return;
      const report=runSetup(root,{dryRun:false,cliPath:plan.entry.args[0]?.endsWith('cli.mjs')?plan.entry.args[0]:null});
      const updated=report.results.filter(r=>r.status==='updated'||r.status==='unchanged').map(r=>r.name);
      window.showInformationMessage(updated.length
        ?`Glassbox 已接入：${updated.join('、')}（重载对应 AI 客户端即可共享当前 Hub）。`
        :'未修改任何配置，请在终端运行 glassbox setup 查看详情。');
    }),
    commands.registerCommand('glassbox.surfaceMenu',async()=>{
      const root=getRootPath();
      if(!root){
        window.showWarningMessage('请先打开受信任的本地工程文件夹。');
        return;
      }
      let hub=null;
      try{hub=await canvasController.getHubInfo()}catch{}
      const canvasUrl=hub?.origin?`${hub.origin}/canvas`:null;
      const items=[
        {id:'canvas',label:'$(type-hierarchy-sub) 在主编辑区打开无界画布',description:'Ctrl+Alt+G · 分屏联动源码'},
        {id:'setup',label:'$(sparkle) 一键接入本机 AI 工具',description:'自动配置 Codex / Claude Code / Cursor 共享当前 Hub'},
        {id:'follow-editor',label:canvasController.isFollowingEditor()?'$(eye-closed) 关闭画布跟随编辑光标':'$(eye) 开启画布跟随编辑光标',description:'分屏读代码时自动高亮画布对应节点'},
        ...(canvasUrl?[{id:'browser',label:'$(globe) 在独立浏览器打开同步画布',description:canvasUrl}]:[]),
        {id:'mcp',label:'$(plug) 复制 Agent (MCP) 配置 JSON',description:'手动接入其他支持 MCP 的客户端'},
        {id:'cli',label:'$(terminal) 在集成终端启动 CLI 探索',description:'按 g 推回画布，按 c 跳回编辑器'},
        {id:'legacy',label:'$(history) 打开旧版功能探索面板（兼容）',description:'C/C++ 光标讲解与 V1 连续观察'}
      ];
      const picked=await window.showQuickPick(items,{
        title:'Glassbox · 统一本机 Hub 联动',
        placeHolder:hub?.origin?`共享引擎运行中：${hub.origin}`:'选择要切换或联动的入口'
      });
      if(!picked)return;
      if(picked.id==='canvas')return canvasController.open();
      if(picked.id==='setup')return commands.executeCommand('glassbox.setupAiTools');
      if(picked.id==='follow-editor'){
        const next=canvasController.setFollowEditor(!canvasController.isFollowingEditor());
        window.showInformationMessage(next?'已开启画布跟随编辑光标（移动代码光标时静默定位对应节点）。':'已关闭画布跟随编辑光标。');
        return;
      }
      if(picked.id==='browser'&&canvasUrl){
        await vscode.env.openExternal(vscode.Uri.parse(canvasUrl));
        return;
      }
      if(picked.id==='mcp'){
        const snippet=JSON.stringify({
          mcpServers:{
            glassbox:{
              command:'glassbox',
              args:['mcp',root]
            }
          }
        },null,2);
        await vscode.env.clipboard.writeText(snippet);
        window.showInformationMessage('已复制 MCP 配置（同时可把 command 改为 node + cli.mjs 路径）；Agent 接入后将自动复用当前 VS Code Hub。');
        return;
      }
      if(picked.id==='cli'){
        const term=window.createTerminal({name:'Glassbox CLI',cwd:root});
        term.show(false);
        term.sendText('glassbox explore .',false);
        return;
      }
      if(picked.id==='legacy'){
        await revealLegacyCoach();
        await commands.executeCommand('glassbox.coach.focus');
        void browse();
      }
    }),
    commands.registerCommand('glassbox.refreshCanvasTree',()=>{
      void featureTree.reload();
      codeLensProvider?.refresh();
      canvasController.refresh();
    }),
    featureTree,
    canvasController,
    window.registerWebviewViewProvider('glassbox.coach',provider,{webviewOptions:{retainContextWhenHidden:true}})
  );
  sub.push(commands.registerCommand('glassbox.back',back),
    commands.registerCommand('glassbox.catalog',async()=>{
      await revealLegacyCoach();
      const result=browse();
      await commands.executeCommand('glassbox.coach.focus');
      return result;
    }),
    commands.registerCommand('glassbox.follow',async()=>{
      const value=toggle();
      if(!view?.visible){
        await revealLegacyCoach();
        await commands.executeCommand('glassbox.coach.focus');
      }
      return value;
    }),
    window.onDidChangeActiveTextEditor(e=>{followCursor();updateStatusBar();scheduleEditorCanvasSync(e)}),
    window.onDidChangeTextEditorSelection(e=>{if(e.textEditor===window.activeTextEditor){followCursor();scheduleEditorCanvasSync(e.textEditor)}}));
  for(const [id,mode] of [['explain','explain'],['practice','practice'],['refresh','explain']]){
    sub.push(commands.registerCommand('glassbox.'+id,async()=>{
      await revealLegacyCoach();
      const result=show(mode,window.activeTextEditor,id==='refresh'?'refresh':'explicit');
      await commands.executeCommand('glassbox.coach.focus');
      return result;
    }));
  }
  // The cached index and return trail share one immutable source snapshot.
  function changed(uri){
    if(client&&workspace.getWorkspaceFolder(uri)?.uri.fsPath===client.root&&
      sourceFile(relative(client.root,uri.fsPath).replaceAll('\\','/'))){
      if(catalog||loading){
        invalidate('项目源码已变化，请重新打开功能目录。');
        return;
      }
      dropCatalog();
    }
    // While the directory worker starts, changes outside its source snapshot
    // (e.g. generated files in out/) must not cancel it as a C++ lesson.
    if(!session&&(!loading||client&&!returnPage))return;
    if(loading||[...session.project.uris.values()].some(saved=>saved.toString()===uri.toString())){
      invalidate('源码已更新，点击「读取光标位置」重新讲解。');
      followCursor();
    }
  }
  const watcher=workspace.createFileSystemWatcher(projectGlob);
  sub.push(watcher,watcher.onDidChange(changed),watcher.onDidDelete(changed),
    watcher.onDidCreate(uri=>{
      if(client)changed(uri);
      if(!session||!workspace.isTrusted)return;
      const root=workspace.getWorkspaceFolder(session.uri);
      if(root&&workspace.getWorkspaceFolder(uri)===root&&!excluded(localName(root.uri,uri.fsPath))){
        invalidate('项目有新文件，请重新读取。');followCursor();
      }
    }),
    workspace.onDidChangeTextDocument(({document,contentChanges})=>{
      if(contentChanges.length&&(client||valid(document)))changed(document.uri);
    }),{dispose:()=>{dropCatalog();clear()}});
}
