import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempDisposableSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const worker=fileURLToPath(new URL('../../core/observe-asgi.py',import.meta.url));
const python=process.env.GLASSBOX_PYTHON||(process.platform==='win32'?'python':'python3');

// No framework dependencies: the fixture implements ASGI's HTTP and lifespan protocols.
const service=String.raw`
import asyncio, os, socket, sqlite3
from contextlib import closing

path = os.environ["DATABASE_URL"][len("sqlite:///"):]
def decorate(fn):
    return fn

@decorate
def change(method, value):
    print("PRIVATE:", value)
    with closing(sqlite3.connect(path)) as db:
        if method == "POST":
            db.execute("INSERT INTO notes(value) VALUES (?)", (value,))
        elif method == "PATCH":
            db.execute("UPDATE notes SET value=?", (value,))
        elif method in ("PUT", "DELETE"):
            db.execute("DELETE FROM notes")
        if method == "PUT":
            db.rollback()
        else:
            db.commit()
        return db.execute("SELECT count(*) FROM notes").fetchone()[0]

def isolated():
    try:
        sqlite3.connect("unexpected.sqlite")
        return False
    except PermissionError:
        pass
    try:
        sqlite3.connect(":memory:").execute("ATTACH DATABASE 'attached.sqlite' AS other")
        return False
    except sqlite3.DatabaseError:
        pass
    try:
        socket.getaddrinfo("localhost", 80)
        return False
    except PermissionError:
        return True

async def app(scope, receive, send):
    if scope["type"] == "lifespan":
        assert (await receive())["type"] == "lifespan.startup"
        with closing(sqlite3.connect(path)) as db:
            db.execute("CREATE TABLE notes(id INTEGER PRIMARY KEY, value TEXT)")
        scope["state"]["started"] = True
        await send({"type": "lifespan.startup.complete"})
        assert (await receive())["type"] == "lifespan.shutdown"
        await send({"type": "lifespan.shutdown.complete"})
        return
    assert scope["state"]["started"] and isolated()
    assert scope["path"] == "/notes" and scope["query_string"] == b"page=1"
    scope["endpoint"] = change
    value = (await receive())["body"].decode()
    assert int(dict(scope["headers"])[b"content-length"]) == len(value.encode())
    count = await asyncio.to_thread(change, scope["method"], value)
    headers = [(b"x-count", str(count).encode()), (b"set-cookie", b"a=1"), (b"set-cookie", b"b=2")]
    await send({"type": "http.response.start", "status": 200, "headers": headers})
    await send({"type": "http.response.body", "body": str(count).encode()})
`;

test('ASGI：串行请求经过实际处理函数；独立回读区分新增、更新、回滚和删除，证据无参数',t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox 数据库 '));
  const cwd=join(tmp.path,'server');
  mkdirSync(cwd);
  writeFileSync(join(cwd,'api.py'),service);
  const input=['POST','PATCH','PUT','GET','DELETE'].map((method,i)=>JSON.stringify({
    path:'/notes?page=1',method,headers:{authorization:'Bearer PRIVATE'},
    body:Buffer.from('PRIVATE-'+i).toString('base64')
  })).join('\n')+'\n';
  const child=spawnSync(python,['-I','-B','-u',worker,tmp.path,'server','api:app'],{
    cwd,input,encoding:'utf8',timeout:15000,
    env:{...process.env,DATABASE_URL:'sqlite:///'+join(tmp.path,'session.sqlite').replaceAll('\\','/')}
  });
  if(child.error?.code==='ENOENT')return t.skip('未安装 Python。');
  assert.ifError(child.error);
  assert.equal(child.status,0,child.stderr||child.stdout);
  assert.doesNotMatch(child.stdout+child.stderr,/PRIVATE|Bearer/);
  assert.ok(!existsSync(join(cwd,'unexpected.sqlite'))&&!existsSync(join(cwd,'attached.sqlite')));
  const [start,...responses]=child.stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(start,{ready:true});
  assert.deepEqual(responses.map(r=>r.status),[200,200,200,200,200]);
  assert.deepEqual(responses.map(r=>Buffer.from(r.body,'base64').toString()),['1','1','1','1','0']);
  const [post,patch,rollback,read,del]=responses;
  const sourceLine=part=>service.split('\n').findIndex(line=>line.includes(part))+1;
  for(const {sites} of responses){
    const route=sites.find(s=>s.kind==='route');
    assert.equal(route.file,'server/api.py');
    assert.equal(route.line,sourceLine('def change'));
    assert.ok(sites.some(s=>s.op==='SELECT'&&s.table==='notes'));
  }
  assert.ok(post.sites.some(s=>s.op==='INSERT'&&s.line===sourceLine('INSERT INTO')));
  assert.ok(post.sites.some(s=>s.op==='COMMIT'));
  assert.ok(patch.sites.some(s=>s.op==='UPDATE'));
  assert.ok(rollback.sites.some(s=>s.op==='ROLLBACK'));
  assert.ok(!read.sites.some(s=>s.kind==='readback'));
  assert.equal(read.headers['x-count'],'1');
  assert.equal(read.headers['set-cookie'],'a=1\nb=2');
  assert.ok(del.sites.some(s=>s.op==='DELETE'));
  const changes=responses.flatMap(r=>r.sites.filter(s=>s.kind==='readback').map(s=>
    [s.table,s.before,s.after,s.added,s.updated,s.removed]));
  assert.deepEqual(changes,[['notes',0,1,1,0,0],['notes',1,1,0,1,0],['notes',1,1,0,0,0],['notes',1,0,0,0,1]]);
});
