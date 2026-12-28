"""Run a copied ASGI application in process; return only locations and counts as evidence."""
import ast
import asyncio
import base64
import contextvars
import hashlib
import importlib
import inspect
import json
import os
import re
import sqlite3
import sys
import threading
from contextlib import closing, asynccontextmanager
from functools import lru_cache
from pathlib import Path
from urllib.parse import unquote

active = contextvars.ContextVar("request", default=None)
connect = sqlite3.connect
ASGI = {"version": "3.0", "spec_version": "2.4"}


def restrict(event, args):
    # This is a guard against accidental side effects, not an OS sandbox.
    if event in ("socket.connect", "socket.bind", "socket.getaddrinfo", "socket.sendto",
                 "socket.sendmsg", "socket.gethostbyname", "socket.gethostbyaddr",
                 "subprocess.Popen", "os.system", "sqlite3.load_extension"):
        raise PermissionError(event)
    if event == "sqlite3.connect":
        name = os.fsdecode(args[0])
        if name != ":memory:" and Path(name).resolve() != database:
            raise PermissionError(event)


@lru_cache(maxsize=4096)
def source(filename):
    if not filename.endswith(".py"):
        return None
    try:
        path = Path(filename).resolve().relative_to(root)
    except (OSError, ValueError):
        return None
    if not any(p.startswith(".") or p in ("site-packages", "venv") for p in path.parts):
        return path.as_posix()


@lru_cache(maxsize=256)
def functions(file):
    try:
        tree = ast.parse((root / file).read_bytes())
    except (OSError, SyntaxError):
        return {}
    return {(n.name, min([n.lineno] + [d.lineno for d in n.decorator_list])): n.lineno
            for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}


def trace(frame, event, arg):
    record = active.get()
    if event != "call" or record is None:
        return
    code = frame.f_code
    file = source(code.co_filename)
    if file:
        line = functions(file).get((code.co_name, code.co_firstlineno))
        if line:
            endpoint = record.scope.get("endpoint")
            if endpoint and getattr(inspect.unwrap(endpoint), "__code__", None) is code:
                record.route = (file, line)
                record.add((file, line), "route", "路由处理 · " + code.co_name)
            elif len(record.sites) < 50:
                record.add((file, line), "backend", "调用 · " + code.co_name)


def location():
    frame = sys._getframe(1)
    while frame:
        file = source(frame.f_code.co_filename)
        if file:
            return file, frame.f_lineno
        frame = frame.f_back


def snapshot(table):
    """Compare committed rows via another connection. Keep no raw values."""
    if not database.is_file():
        return None
    try:
        with closing(connect(str(database), timeout=0.2)) as db:
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            count = db.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0]
            if count > 2000:
                return count, None
            keys = [i for i, col in enumerate(db.execute(f'PRAGMA table_info("{table}")')) if col[5]]
            columns = "*" if keys else "rowid,*"
            rows = {}
            for row in db.execute(f'SELECT {columns} FROM "{table}"'):
                key = tuple(row[i] for i in keys) if keys else row[0]
                rows[hashlib.sha256(repr(key).encode()).digest()] = hashlib.sha256(repr(row).encode()).digest()
            return count, rows if len(rows) == count else None
    except sqlite3.Error:
        return None


class Record:
    def __init__(self, scope):
        self.scope = scope
        self.sites = []
        self.seen = set()
        self.route = None
        self.writes = {}

    def add(self, loc, kind, label, **fields):
        key = loc, kind, label
        if loc and key not in self.seen and (len(self.sites) < 120 or kind in ("route", "readback")):
            self.seen.add(key)
            self.sites.append(dict(file=loc[0], line=loc[1], kind=kind, label=label, **fields))

    def sql(self, op, table, tracked):
        loc = location() or self.route
        if not loc:
            return
        fields = {"op": op}
        if table:
            fields["table"] = table
            if tracked and op != "SELECT" and table not in self.writes and len(self.writes) < 12:
                self.writes[table] = loc, snapshot(table)
        label = "SQLite · " + op + (" " + table if table else "")
        self.add(loc, "sql", label, **fields)

    def finish(self):
        for table, (loc, before) in self.writes.items():
            after = snapshot(table)
            if before is None or after is None:
                continue
            fields = dict(table=table, before=before[0], after=after[0])
            label = f"独立回读 · {table}：{before[0]} → {after[0]} 行"
            old, new = before[1], after[1]
            if old is not None and new is not None:
                added = len(new.keys() - old.keys())
                removed = len(old.keys() - new.keys())
                updated = sum(new[k] != old[k] for k in new.keys() & old.keys())
                fields.update(added=added, removed=removed, updated=updated)
                label += f"（新增 {added}，删除 {removed}，更新 {updated}）"
            self.add(loc, "readback", label, **fields)
        return self.sites


def observed_connect(*args, **kwargs):
    # SQLite supplies resolved table names at prepare time, and calls trace only
    # on execution. Disable statement reuse to keep these events paired.
    if len(args) > 6:
        args = args[:6] + (0,) + args[7:]
    else:
        kwargs["cached_statements"] = 0
    db = connect(*args, **kwargs)
    tracked = os.fsdecode(args[0] if args else kwargs["database"]) != ":memory:"
    operations = {sqlite3.SQLITE_READ: "SELECT", sqlite3.SQLITE_INSERT: "INSERT",
                  sqlite3.SQLITE_UPDATE: "UPDATE", sqlite3.SQLITE_DELETE: "DELETE"}
    tables = {}

    def authorize(action, table, column, schema, trigger):
        if action == sqlite3.SQLITE_ATTACH:
            return sqlite3.SQLITE_DENY
        # count(*) reports no schema; ATTACH is denied above.
        if action in operations and active.get() and schema in ("main", None) and not trigger:
            if table and not table.startswith("sqlite_") and re.fullmatch(r"\w{1,100}", table):
                tables[operations[action], table] = None
        return sqlite3.SQLITE_OK

    def execute(statement):
        record = active.get()
        if record is None:
            tables.clear()
            return
        # Implicit BEGIN may execute between preparing and running the DML.
        # Never emit statement (it contains expanded values).
        txn = re.match(r"\s*(BEGIN|COMMIT|ROLLBACK|END)\b", statement, re.I)
        if txn:
            op = txn[1].upper()
            record.sql("COMMIT" if op == "END" else op, None, tracked)
            return
        writes = {name for op, name in tables if op != "SELECT"}
        for op, table in tables:
            # Reading an UPDATE/DELETE predicate isn't a separate SELECT.
            if op != "SELECT" or table not in writes:
                record.sql(op, table, tracked)
        tables.clear()

    db.set_authorizer(authorize)
    db.set_trace_callback(execute)
    return db


@asynccontextmanager
async def lifespan(app):
    state, incoming, outgoing = {}, asyncio.Queue(), asyncio.Queue()
    scope = {"type": "lifespan", "state": state, "asgi": ASGI}

    async def run():
        try:
            await app(scope, incoming.get, outgoing.put)
        finally:
            await outgoing.put({"type": "done"})

    task = asyncio.create_task(run())
    try:
        await incoming.put({"type": "lifespan.startup"})
        reply = (await asyncio.wait_for(outgoing.get(), 30))["type"]
        if reply == "done":
            # Applications without lifespan support may reject this scope.
            await asyncio.gather(task, return_exceptions=True)
        elif reply != "lifespan.startup.complete":
            raise RuntimeError("startup")
        yield state
    finally:
        if not task.done():
            await incoming.put({"type": "lifespan.shutdown"})
            await asyncio.wait_for(task, 5)


async def request(app, state, message):
    path, _, query = message["path"].partition("?")
    if not path.startswith("/") or path.startswith("//"):
        raise ValueError("path")
    body = base64.b64decode(message.get("body", ""), validate=True)
    headers = [(name.lower().encode("ascii"), value.encode("latin1"))
               for name, value in message.get("headers", {}).items() if name.lower() != "content-length"]
    if body or message["method"].upper() in ("POST", "PUT", "PATCH"):
        headers.append((b"content-length", str(len(body)).encode()))
    scope = dict(type="http", asgi=ASGI, http_version="1.1", method=message["method"].upper(),
                 scheme="http", path=unquote(path), raw_path=path.encode(),
                 query_string=query.encode(), root_path="", headers=headers,
                 client=("127.0.0.1", 50000), server=("127.0.0.1", 80), state=state.copy())
    record = Record(scope)
    result, content = {}, bytearray()
    done = asyncio.Event()
    delivered = False

    async def receive():
        nonlocal delivered
        if not delivered:
            delivered = True
            return dict(type="http.request", body=body, more_body=False)
        await done.wait()
        return {"type": "http.disconnect"}

    async def send(event):
        if event["type"] == "http.response.start":
            response = {}
            for key, raw in event.get("headers", []):
                name, value = key.decode("latin1").lower(), raw.decode("latin1")
                # Playwright splits repeated Set-Cookie fields on newlines.
                if name in response:
                    value = response[name] + ("\n" if name == "set-cookie" else ", ") + value
                response[name] = value
            result.update(status=event["status"], headers=response)
            if response.get("content-type", "").startswith("text/event-stream"):
                # A long-lived stream cannot occupy the serial request channel.
                done.set()
                raise ConnectionAbortedError()
        elif event["type"] == "http.response.body":
            content.extend(event.get("body", b""))
            if len(content) > 8 * 1024 * 1024:
                raise ValueError("response size")
            if not event.get("more_body"):
                done.set()

    token = active.set(record)
    try:
        await asyncio.wait_for(app(scope, receive, send), timeout=25)
    except Exception:
        if not done.is_set():
            raise
    finally:
        active.reset(token)
    if not done.is_set() or "status" not in result:
        raise RuntimeError("incomplete response")
    result.update(body=base64.b64encode(content).decode("ascii"), sites=record.finish())
    return result


def emit(message):
    wire.write(json.dumps(message, separators=(",", ":")).encode() + b"\n")
    wire.flush()


async def main():
    global root, database
    _, project, relative, target = sys.argv
    root = Path(project).resolve()
    backend = (root / relative).resolve()
    backend.relative_to(root)
    url = os.environ["DATABASE_URL"]
    if not url.startswith("sqlite:///"):
        raise ValueError("DATABASE_URL")
    database = Path(url[len("sqlite:///"):]).resolve()
    database.relative_to(root)
    module, name = target.split(":")
    sys.addaudithook(restrict)
    sqlite3.connect = sqlite3.dbapi2.connect = observed_connect
    sys.path.insert(0, str(backend))
    app = getattr(importlib.import_module(module), name)
    threading.settrace(trace)
    async with lifespan(app) as state:
        emit({"ready": True})
        while line := await asyncio.to_thread(sys.stdin.buffer.readline):
            try:
                sys.settrace(trace)
                result = await request(app, state, json.loads(line))
                emit(result)
            except Exception as exc:
                emit({"error": type(exc).__name__})
            finally:
                sys.settrace(None)


if __name__ == "__main__":
    # Keep the wire separate from application logs, even native stdout writes.
    wire = os.fdopen(os.dup(1), "wb")
    with open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
    try:
        asyncio.run(main())
    except Exception as exc:
        emit({"error": type(exc).__name__})
        sys.exit(1)
