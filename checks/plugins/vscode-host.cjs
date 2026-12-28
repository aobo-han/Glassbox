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
  fs.writeFileSync(path.join(sandbox,'result.json'),JSON.stringify({
    path:extension.extensionPath,version:extension.packageJSON.version,commands
  }),{flag:'wx'});
};
