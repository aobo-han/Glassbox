const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vscode=require('vscode');

exports.run=async()=>{
  const project=vscode.workspace.workspaceFolders[0].uri;
  const sandbox=path.dirname(project.fsPath);
  assert.equal(path.basename(project.fsPath),'project');
  assert.match(path.basename(sandbox),/^vscode-smoke-/);
  const extension=vscode.extensions.getExtension('aobo-han.glassbox-code');
  assert.ok(extension,'Glassbox is not loaded by the Extension Host.');
  const commands=[];
  const catalog=await vscode.commands.executeCommand('glassbox.catalog');
  assert.ok(catalog?.total>=4,'Expected indexed definitions in the installed extension: '+JSON.stringify(catalog));
  assert.equal(catalog.name,'project');
  commands.push('glassbox.catalog → '+catalog.total+' entries');
  for(const [command,file,lang,row,name,line] of [
    ['glassbox.explain','src/积分.c','c',6,'main',5],
    ['glassbox.practice','src/result.cpp','cpp',3,'passed',2]
  ]){
    const doc=await vscode.workspace.openTextDocument(vscode.Uri.joinPath(project,file));
    assert.equal(doc.languageId,lang);
    const editor=await vscode.window.showTextDocument(doc,{preview:false});
    const range=doc.lineAt(row-1).range;
    editor.selection=new vscode.Selection(range.start,range.end);
    const selected=await vscode.commands.executeCommand(command);
    assert.ok(extension.isActive);
    assert.equal(selected?.name,name,command+' did not pick the selected function.');
    assert.equal(selected.file.replaceAll('\\','/'),file);
    assert.equal(selected.line,line);
    assert.equal(doc.isDirty,false,'A read-only command edited the source.');
    commands.push(command+' → '+file+':'+line+' '+name);
  }

  const open=file=>vscode.workspace.openTextDocument(vscode.Uri.joinPath(project,file));
  const first=await open('src/积分.c'),second=await open('src/result.cpp');
  const show=doc=>vscode.window.showTextDocument(doc,{preview:false});
  const run=id=>vscode.commands.executeCommand('glassbox.'+id);
  const current=()=>vscode.window.activeTextEditor;
  const position=({anchor,active})=>[anchor.line,anchor.character,active.line,active.character];
  const explainSecond=async()=>{
    const editor=await show(second);
    editor.selection=new vscode.Selection(2,4,2,4);
    assert.deepEqual(await run('explain'),{name:'passed',file:'src/result.cpp',line:2});
  };

  // Move the cursor away before switching files. Otherwise VS Code's own
  // remembered selection can conceal a broken history implementation.
  const editor=await show(first);
  const original=new vscode.Selection(6,14,5,6);
  editor.selection=original;
  const expected={name:'main',file:'src/积分.c',line:5};
  assert.deepEqual(await run('explain'),expected);
  editor.selection=new vscode.Selection(1,2,1,2);
  await explainSecond();
  assert.deepEqual(await run('back'),expected,'Back did not restore the original lesson.');
  assert.equal(current()?.document.uri.toString(),first.uri.toString());
  assert.deepEqual(position(current().selection),position(original),'Back lost selection columns or direction.');
  assert.ok(!first.isDirty&&!second.isDirty,'Navigation edited the source.');
  commands.push('glassbox.back → main + reversed multiline selection');

  // Change the previous document in memory without switching away from
  // result.cpp. A stale history item must not steal focus or reselect text.
  await explainSecond();
  const edit=new vscode.WorkspaceEdit();
  edit.insert(first.uri,new vscode.Position(0,0),'// Shift the old line numbers.\n');
  assert.ok(await vscode.workspace.applyEdit(edit));
  assert.ok(first.isDirty);
  assert.equal(current()?.document.uri.toString(),second.uri.toString());
  assert.equal(await run('back'),undefined,'Back returned a stale lesson after an edit.');
  assert.equal(current()?.document.uri.toString(),second.uri.toString(),'Back reopened changed source.');
  assert.ok(await first.save());
  commands.push('glassbox.back → rejected stale history');

  assert.equal(await run('follow'),true,'Follow should start off.');
  assert.equal(await run('follow'),false,'Follow did not switch off again.');
  commands.push('glassbox.follow → on/off');
  fs.writeFileSync(path.join(sandbox,'result.json'),JSON.stringify({
    path:extension.extensionPath,version:extension.packageJSON.version,commands
  }),{flag:'wx'});
};
