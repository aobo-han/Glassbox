import * as vscode from 'vscode';
import {randomBytes} from 'node:crypto';
import {basename,relative} from 'node:path';
import {realpath,readFile,lstat} from 'node:fs/promises';
import {sourceText} from '../../studio/features/source-text.js';
import {isNative,excluded} from '../../studio/features/source-files.js';
import {lesson,coachPrompt} from './lesson.js';
import panel from './panel.html';

const {window,workspace,commands}=vscode;
const normalize=text=>text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
const valid=doc=>doc?.uri.scheme==='file'&&(isNative(doc.fileName)||['c','cpp'].includes(doc.languageId));
const localName=(root,file)=>root?relative(root.fsPath,file).replaceAll('\\','/'):basename(file);
const limit=3*1024*1024;

// Read only the folder containing the active editor. Keep unsaved buffers in
// preference to disk and reject links outside this folder, even via parents.
async function projectFor(doc,stopped){
  const root=workspace.getWorkspaceFolder(doc.uri)?.uri;
  const file=localName(root,doc.fileName);
  const sources=Object.create(null),uris=new Map([[file,doc.uri]]);
  const active=doc.getText();
  if(Buffer.byteLength(active)>=limit)throw Error('文件太大，请打开小于 3 MB 的源码。');
  sources[file]=normalize(active);
  const result={file,sources,uris};
  if(!root||!workspace.isTrusted||root.scheme!=='file')return result;
  const base=await realpath(root.fsPath);
  const found=await workspace.findFiles(new vscode.RelativePattern(root,'**/*.{c,C,cc,cpp,cxx,h,hh,hpp,hxx,ipp,inl,tpp,ixx,cppm}'),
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
  const send=packet=>view?.webview.postMessage(packet);
  const render=()=>send({type:'show',data:session?.data,serial,loading,notice,trusted:workspace.isTrusted});
  function stop(){
    request?.cancel();request=undefined;
  }
  function clear(){
    stop();session=undefined;loading=false;notice='';return ++serial;
  }
  async function show(mode='explain',editor=window.activeTextEditor){
    const token=clear();
    if(!valid(editor?.document)){render();return}
    const {document,selection}=editor;
    const start=selection.start.line+1;
    const end=Math.max(start,selection.end.line+(selection.end.character?1:0));
    const range=selection.isEmpty?null:{start,end};
    const version=document.version;
    loading=true;render();
    try{
      const project=await projectFor(document,()=>token!==serial);
      if(!project||token!==serial)return;
      if(document.version!==version)throw Error('源码已变化，请重新读取。');
      const data=lesson(project.sources,project.file,start,range,mode);
      session={project,data,history:[]};
      if(project.partial)notice='仅索引了部分文件，可能缺少调用位置。';
      return {name:data.name,file:data.file,line:data.line};
    }catch(e){if(token===serial)notice=e.message}
    finally{if(token===serial){loading=false;render()}}
  }
  async function jump(file,line,inspect){
    const current=session,uri=current?.project.uris.get(file);
    if(!uri||!Number.isInteger(line)||line<1)return;
    const doc=await workspace.openTextDocument(uri);
    if(current!==session||line>doc.lineCount)return;
    if(normalize(doc.getText())!==current.project.sources[file]){
      clear();notice='源码或文件编码有变化，请在编辑器中重新读取。';return render();
    }
    const editor=await window.showTextDocument(doc,{preview:true,preserveFocus:false});
    const pos=new vscode.Position(line-1,0);
    editor.selection=new vscode.Selection(pos,pos);
    editor.revealRange(doc.lineAt(pos).range,vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    if(inspect&&current===session)await show('explain',editor);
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
    if(msg?.type==='refresh')return show();
    if(msg?.type==='open')return commands.executeCommand('workbench.action.files.openFile');
    if(!session||msg?.serial!==serial)return;
    const mode=['explain','practice','recap'].includes(msg.mode)?msg.mode:'explain';
    if(msg.type==='jump')return jump(msg.file,msg.line,msg.inspect);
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
    v.webview.onDidReceiveMessage(message=>receive(message).catch(()=>window.showWarningMessage('操作没完成，请重新读取当前文件。')));
    v.onDidDispose(()=>{if(view===v){view=undefined;clear()}});
    v.webview.html=panel.replaceAll('NONCE',randomBytes(18).toString('hex'));
  }};
  const sub=context.subscriptions;
  sub.push(window.registerWebviewViewProvider('glassbox.coach',provider,{webviewOptions:{retainContextWhenHidden:true}}));
  for(const [id,mode] of [['explain','explain'],['practice','practice'],['refresh','explain']]){
    sub.push(commands.registerCommand('glassbox.'+id,async()=>{
      const result=show(mode);
      await commands.executeCommand('glassbox.coach.focus');
      return result;
    }));
  }
  sub.push(workspace.onDidChangeTextDocument(({document,contentChanges})=>{
    if(!contentChanges.length||!session)return;
    if([...session.project.uris.values()].some(uri=>uri.toString()===document.uri.toString())){
      clear();notice='源码已更新，点击「读取光标位置」重新讲解。';render();
    }
  }),{dispose:clear});
}
