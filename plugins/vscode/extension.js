import * as vscode from 'vscode';
import {randomBytes} from 'node:crypto';
import {basename,relative} from 'node:path';
import {realpath,readFile,lstat} from 'node:fs/promises';
import {sourceText} from '../../studio/features/source-text.js';
import {isNative,excluded} from '../../studio/features/source-files.js';
import {lesson,coachPrompt} from '../../studio/features/lesson.js';
import {native} from '../../studio/features/indexer-native.js';
import panel from './panel.html';

const {window,workspace,commands}=vscode;
const normalize=text=>text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
const valid=doc=>doc?.uri.scheme==='file'&&(isNative(doc.fileName)||['c','cpp'].includes(doc.languageId));
const localName=(root,file)=>root?relative(root.fsPath,file).replaceAll('\\','/'):basename(file);
const limit=3*1024*1024;
const sourceGlob='**/*.{c,C,cc,cpp,cxx,h,hh,hpp,hxx,ipp,inl,tpp,ixx,cppm}';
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
  const trail=[];
  const send=packet=>view?.webview.postMessage(packet);
  const controls=()=>({following,back:trail.at(-1)?.data.name,trail:trail.map(s=>s.id)});
  const render=()=>send({type:'show',data:session?.data,id:session?.id,serial,loading,notice,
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
      if(reason==='explicit'&&!session)render();
      return;
    }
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
      const data=lesson(project.sources,project.file,start,range,mode,project.index);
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
    revision++;trail.length=0;
    clear();notice=message;render();
  }
  function followCursor(){
    clearTimeout(timer);
    if(!following||hold||navigating||request||view?.visible!==true)return;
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
  async function jump(file,line,inspect,from){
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
      const pos=new vscode.Position(line-1,0);
      editor.selection=new vscode.Selection(pos,pos);
      editor.revealRange(doc.lineAt(pos).range,vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      if(inspect){
        // On a definition link, return to the call itself unless the reader
        // selected a range: in that case preserve both ends and its direction.
        if(current.selection.isEmpty&&current.data.steps.some(s=>s.line===from&&s.target?.file===file&&s.target.focus===line)){
          current.selection=new vscode.Selection(from-1,0,from-1,0);
          current.data={...current.data,focus:from};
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
  async function receive(msg){
    if(msg?.type==='ready'){
      if(!session&&!loading&&!notice&&valid(window.activeTextEditor?.document))return show();
      return render();
    }
    if(msg?.type==='refresh')return show('explain',window.activeTextEditor,'refresh');
    if(msg?.type==='follow')return toggle();
    if(msg?.type==='open')return commands.executeCommand('workbench.action.files.openFile');
    if(!session||msg?.serial!==serial)return;
    const mode=['explain','practice','recap'].includes(msg.mode)?msg.mode:'explain';
    if(msg.type==='hold'){
      hold=!!msg.value;
      if(hold)clearTimeout(timer);
      return;
    }
    if(msg.type==='back')return back();
    if(msg.type==='jump')return jump(msg.file,msg.line,msg.inspect,msg.from);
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
    v.onDidDispose(()=>{if(view===v){view=undefined;trail.length=0;clear()}});
    v.webview.html=panel.replaceAll('NONCE',randomBytes(18).toString('hex'));
  }};
  const sub=context.subscriptions;
  sub.push(window.registerWebviewViewProvider('glassbox.coach',provider,{webviewOptions:{retainContextWhenHidden:true}}));
  sub.push(commands.registerCommand('glassbox.back',back),
    commands.registerCommand('glassbox.follow',async()=>{
      const value=toggle();
      if(!view?.visible)await commands.executeCommand('glassbox.coach.focus');
      return value;
    }),
    window.onDidChangeActiveTextEditor(followCursor),
    window.onDidChangeTextEditorSelection(e=>{if(e.textEditor===window.activeTextEditor)followCursor()}));
  for(const [id,mode] of [['explain','explain'],['practice','practice'],['refresh','explain']]){
    sub.push(commands.registerCommand('glassbox.'+id,async()=>{
      const result=show(mode,window.activeTextEditor,id==='refresh'?'refresh':'explicit');
      await commands.executeCommand('glassbox.coach.focus');
      return result;
    }));
  }
  // The cached index and return trail share one immutable source snapshot.
  function changed(uri){
    if(!session&&!loading)return;
    if(loading||[...session.project.uris.values()].some(saved=>saved.toString()===uri.toString())){
      invalidate('源码已更新，点击「读取光标位置」重新讲解。');
      followCursor();
    }
  }
  const watcher=workspace.createFileSystemWatcher(sourceGlob);
  sub.push(watcher,watcher.onDidChange(changed),watcher.onDidDelete(changed),
    watcher.onDidCreate(uri=>{
      if(!session||!workspace.isTrusted)return;
      const root=workspace.getWorkspaceFolder(session.uri);
      if(root&&workspace.getWorkspaceFolder(uri)===root&&!excluded(localName(root.uri,uri.fsPath))){
        invalidate('项目有新文件，请重新读取。');followCursor();
      }
    }),
    workspace.onDidChangeTextDocument(({document,contentChanges})=>{
      if(contentChanges.length&&valid(document))changed(document.uri);
    }),{dispose:clear});
}
