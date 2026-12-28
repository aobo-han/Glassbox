import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createFlow,flowPlan} from '../../core/observe-flow.mjs';
import {readWorkspace} from '../../core/workspace.mjs';

// No build tools, dev server, or project-specific observation hooks.
const html=`<!doctype html><meta charset="utf-8">
<input type="password" aria-label="操作口令">
<label>备注<input id="note"></label>
<button aria-pressed="false">标记</button>
<script>
const button=document.querySelector('button');
function render({active,note}){
  document.querySelector('#note').value=note||'';
  button.setAttribute('aria-pressed',String(active));
  button.textContent=active?'已标记':'标记';
}
async function save(){
  const body=JSON.stringify({key:document.querySelector('input').value,note:document.querySelector('#note').value});
  const response=await fetch('/flag',{method:'POST',body});
  render(await response.json());
}
button.addEventListener('click',save);
fetch('/flag').then(response=>response.json()).then(render);
</script>`;

const backend=`import os, sqlite3
from contextlib import closing
from fastapi import FastAPI, Request

app = FastAPI()
path = os.environ["DATABASE_URL"].removeprefix("sqlite:///")

@app.get("/flag")
def read_flag():
    with closing(sqlite3.connect(path)) as db:
        row = db.execute("SELECT active, note FROM flags").fetchone()
        return {"active": bool(row and row[0]),"note":row[1] if row else ""}

@app.post("/flag")
async def set_flag(request: Request):
    value = await request.json()
    with closing(sqlite3.connect(path)) as db:
        db.execute("INSERT INTO flags(active,note) VALUES(length(?) > 0,?)", (value["key"],value["note"]))
        db.commit()
    return {"active": bool(value["key"]),"note":value["note"]}
`;

test('连续观察：表单提交 → 后端处理 → SQLite 提交 → 刷新重新读取，口令和原库受保护',async t=>{
  const python=process.env.GLASSBOX_PYTHON;
  if(!python||spawnSync(python,['-I','-c','import fastapi'],{windowsHide:true,timeout:15000}).status!==0){
    return t.skip('请显式设置 GLASSBOX_PYTHON 指向安装了 FastAPI 的 Python。');
  }
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox 连续观察 '));
  const root=tmp.path,seed=join(root,'seed.db');
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(seed);
  try{db.exec('CREATE TABLE flags(active INTEGER NOT NULL,note TEXT)')}finally{db.close()}
  const original=readFileSync(seed);
  for(const key of ['GLASSBOX_DATABASE','GLASSBOX_FLOW_ENV','GLASSBOX_LOGIN','GLASSBOX_PASSWORD']){
    const saved=process.env[key];
    t.after(()=>{if(saved===undefined)delete process.env[key];else process.env[key]=saved});
    delete process.env[key];
  }
  process.env.GLASSBOX_DATABASE=seed;
  writeFileSync(join(root,'index.html'),html);
  writeFileSync(join(root,'main.py'),backend);
  const ex={project:readWorkspace(root)};
  assert.match(flowPlan(root,ex).description,/index\.html.*main\.py.*SQLite/);
  const flow=createFlow(root,ex);
  const secret='FormValueShouldStayPrivate';
  const at=(view,file,code)=>view.result.sites.some(s=>s.file===file&&
    ex.project.sources[file].split('\n')[s.line-1]?.includes(code));
  try{
    const start=await flow.step();
    assert.ok(start.actions.some(a=>a.label==='标记'));
    const password=start.actions.find(a=>a.input&&a.secret);
    assert.ok(password);
    const filled=await flow.step({id:password.id,value:secret});
    const note='KeepFormValuesPrivate';
    const edited=await flow.step({id:filled.actions.find(a=>a.label==='备注').id,value:note});
    const submit=edited.actions.find(a=>a.label==='标记');
    assert.ok(submit);
    const saved=await flow.step({id:submit.id});
    assert.ok(saved.actions.some(a=>a.label==='已标记'));
    assert.match(saved.result.text,/POST\s+\/flag/);
    assert.match(saved.result.text,/INSERT\s+flags/);
    assert.match(saved.result.text,/COMMIT/);
    assert.match(saved.result.text,/flags.*0\s*→\s*1/);
    assert.ok(at(saved,'index.html',"fetch('/flag',{method:'POST'"));
    assert.ok(at(saved,'main.py','def set_flag'));
    assert.ok(at(saved,'main.py','INSERT INTO flags'));

    const refreshed=await flow.step({id:1});
    assert.ok(refreshed.actions.some(a=>a.label==='已标记'));
    const added=refreshed.result.text.slice(saved.result.text.length);
    assert.match(added,/GET\s+\/flag/);
    assert.match(added,/SELECT\s+flags/);
    assert.match(added,/active=true/);
    assert.match(added,/aria-pressed=true/);
    assert.match(added,/响应中读到「备注」输入值/);
    assert.match(added,/刷新后「备注」字段与输入值一致/);
    assert.ok(!JSON.stringify([edited,saved,refreshed]).includes(note));
    assert.doesNotMatch(added,/INSERT\s+flags/);
    assert.ok(at(refreshed,'main.py','SELECT active, note FROM flags'));
    assert.ok(!JSON.stringify([filled,saved,refreshed]).includes(secret),'口令泄露到观察记录。');
  }finally{await flow.close()}
  assert.deepEqual(readFileSync(seed),original,'观察写入了原始数据库。');
  assert.equal(readWorkspace(root).version,ex.project.version);
});
