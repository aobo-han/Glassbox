"""Run a trusted Flask factory against a disposable SQLite database."""
import contextlib
import http.cookiejar
import importlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sqlite3.dbapi2
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
# Reserve a dedicated protocol descriptor; all application output goes to null.
protocol = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8", buffering=1)
null = os.open(os.devnull, os.O_WRONLY)
os.dup2(null, 1)
os.dup2(null, 2)
os.close(null)
lock = threading.Lock()


def send(item):
    with lock:
        protocol.write(json.dumps(item, ensure_ascii=True, separators=(",", ":")) + "\n")
        protocol.flush()


from werkzeug.serving import make_server, WSGIRequestHandler
from observe import Observer, tables


class Quiet(WSGIRequestHandler):
    def log(self, *args):
        pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def safe_source(text):
    # Never expose common credential assignments or URI userinfo.
    text = re.sub(r"""(?im)(\[\s*["']\w*(?:secret|password|passwd|api_key|token|private_key)\w*["']\s*\]\s*=\s*)(["'])(.*?)(\2)""",
                  lambda m: m.group(1) + m.group(2) + "[redacted]" + m.group(4), text)
    text = re.sub(r"""(?im)(\b\w*(?:secret|password|passwd|api_key|token|private_key)\w*\b["']?\s*[:=]\s*)(["'])(.*?)(\2)""",
                  lambda m: m.group(1) + m.group(2) + "[redacted]" + m.group(4), text)
    text = re.sub(r"(://)[^/\s:@]+:[^/\s@]+@", r"\1[redacted]@", text)
    text = re.sub(r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b", "[redacted]", text)
    text = re.sub(r"\b(?:sk-|ghp_|github_pat_)[A-Za-z0-9_-]{16,}\b", "[redacted]", text)
    return text


def copy_sources(profile, dst):
    src = Path(profile["sourceRoot"]).resolve(strict=True)
    files = profile["files"]
    if not isinstance(files, list) or not 1 <= len(files) <= 1000:
        raise ValueError("Invalid file list")
    sources = {}
    total = 0
    for rel in files:
        p = Path(rel)
        path = (src / p).resolve(strict=True)
        if (p.is_absolute() or any(x.startswith(".") for x in p.parts)
                or not path.is_relative_to(src) or path.relative_to(src).as_posix() != rel
                or path.suffix.lower() not in {".py", ".html", ".sql", ".css", ".js", ".jsx", ".ts", ".tsx", ".vue", ".json", ".txt", ".jinja", ".jinja2"}):
            raise ValueError("Unsupported source")
        data = path.read_bytes()
        total += len(data)
        if total > 15_000_000:
            raise ValueError("Source pack too large")
        target = dst / p
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        sources[rel] = safe_source(data.decode("utf-8"))
    if profile["entry"] not in sources:
        raise ValueError("Missing entry")
    return sources


def dependencies(sources):
    import ast
    edges = []
    for p, text in sources.items():
        if not p.endswith(".py"):
            continue
        try:
            tree = ast.parse(text)
        except SyntaxError:
            continue
        for n in ast.walk(tree):
            names = []
            base = Path(p).parent
            if isinstance(n, ast.Import):
                names = [a.name for a in n.names]
                base = Path()
            elif isinstance(n, ast.ImportFrom):
                if n.level:
                    for _ in range(n.level - 1):
                        base = base.parent
                else:
                    base = Path()
                names = [n.module] if n.module else [a.name for a in n.names]
            for name in names:
                stem = base / name.replace(".", "/")
                for candidate in (stem.with_suffix(".py").as_posix(), (stem / "__init__.py").as_posix()):
                    if candidate in sources:
                        edges.append({"from": p, "to": candidate, "line": n.lineno})
                        break
    return edges


def safe_body(raw):
    text = raw.decode("utf-8", errors="replace")
    try:
        obj = json.loads(text)
    except (ValueError, TypeError):
        return safe_source(text)
    def scrub(v):
        if isinstance(v, dict):
            return {k: "[redacted]" if re.search(r"password|passwd|secret|token|authorization|cookie|api.?key", k, re.I)
                    else scrub(x) for k, x in v.items()}
        if isinstance(v, list):
            return [scrub(x) for x in v]
        return v
    cleaned = scrub(obj)
    return text if cleaned == obj else json.dumps(cleaned, ensure_ascii=False)


def sqlite_schema(db, connect):
    """Read bounded catalog metadata only; omit defaults and arbitrary SQL."""
    def safe(name):
        return (isinstance(name, str) and re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,63}", name)
                and not re.search(r"pass|secret|token|credential|auth|cookie|email|credit|card|private|salt|hash|api_?key", name, re.I))
    if not db.exists():
        return {"tables": []}
    result = {}
    with contextlib.closing(connect(db.as_uri() + "?mode=ro", uri=True)) as conn:
        rows = conn.execute("SELECT name,sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 100").fetchall()
        for name, ddl in rows:
            if not safe(name):
                continue
            cols = []
            info = conn.execute('SELECT name,type,"notnull",pk FROM pragma_table_info(?) LIMIT 64', (name,)).fetchall()
            single_pk = sum(bool(r[3]) for r in info) == 1
            for col, typ, required, pk in info:
                if not safe(col) or not re.fullmatch(r"[A-Za-z_ ]{0,40}(?:\(\d{1,8}\))?", typ or ""):
                    continue
                item = {"name": col, "type": re.sub(r"\(.*", "", typ).strip().lower() or "unknown",
                        "nullable": not (required or pk)}
                if pk and single_pk:
                    item.update(primary=True, unique=True)
                length = re.fullmatch(r"[^()]+\((\d+)\)", typ)
                if length and 0 < int(length[1]) <= 1000000:
                    item["maxLength"] = int(length[1])
                cols.append(item)
            table = {"name": name, "columns": cols}
            result[name] = table
            by_name = {c["name"]: c for c in cols}
            for idx, unique, partial in conn.execute('SELECT name,"unique",partial FROM pragma_index_list(?) LIMIT 64', (name,)):
                if not unique or partial:
                    continue
                parts = conn.execute("SELECT name FROM pragma_index_info(?) LIMIT 2", (idx,)).fetchall()
                if len(parts) == 1 and parts[0][0] in by_name:
                    by_name[parts[0][0]]["unique"] = True
            fk = conn.execute('SELECT id,"table","from","to" FROM pragma_foreign_key_list(?) LIMIT 128', (name,)).fetchall()
            for fid, target, source, dest in fk:
                if sum(r[0] == fid for r in fk) == 1 and source in by_name and safe(target) and safe(dest):
                    by_name[source]["references"] = {"table": target, "column": dest}
            # Recognize only simple numeric comparisons. Never send the DDL.
            vocabulary = set("pending active inactive approved rejected completed cancelled canceled open closed paid unpaid draft published processing shipped delivered enabled disabled true false".split())
            for match in re.finditer(r"\bCHECK\s*\(\s*([A-Za-z_][A-Za-z_0-9]{0,63})\s+IN\s*\(\s*((?:'[A-Za-z_]+'\s*,\s*)*'[A-Za-z_]+')\s*\)\s*\)", (ddl or "")[:32768], re.I):
                col, literals = match.groups()
                values = re.findall(r"'([A-Za-z_]+)'", literals)
                if col in by_name and len(values) <= 16 and all(v.lower() in vocabulary for v in values):
                    by_name[col]["values"] = values
            for match in re.finditer(r"\bCHECK\s*\(\s*([A-Za-z_][A-Za-z_0-9]{0,63})\s*(>=|<=|>|<)\s*(-?\d{1,15}(?:\.\d{1,8})?)\s*\)", (ddl or "")[:32768], re.I):
                col, op, literal = match.groups()
                if col not in by_name:
                    continue
                val = float(literal) if "." in literal else int(literal)
                table.setdefault("checks", []).append(f"{col} {op} {val}")
                if op == ">=":
                    by_name[col]["min"] = max(by_name[col].get("min", val), val)
                if op == "<=":
                    by_name[col]["max"] = min(by_name[col].get("max", val), val)
    for table in result.values():
        for col in table["columns"]:
            ref = col.get("references")
            if ref and not any(c["name"] == ref["column"] for c in result.get(ref["table"], {}).get("columns", [])):
                del col["references"]
    return {"tables": list(result.values())}


def run(profile, tmp):
    root = tmp / "src"
    root.mkdir()
    sources = copy_sources(profile, root)
    db = (tmp / "live.sqlite").resolve()
    original_connect = sqlite3.connect
    connections = []

    # All SQLite connections made through the standard driver must target the copy.
    def isolated_connect(database, *args, **kwargs):
        if str(database) != ":memory:" and Path(str(database)).resolve() != db:
            raise ValueError("SQLite connection outside isolated database")
        kwargs.setdefault("check_same_thread", False)
        conn = original_connect(database, *args, **kwargs)
        connections.append(conn)
        conn.set_trace_callback(observer.sql)
        return conn

    request_id = None
    def emit(step):
        send({"type": "step", "id": request_id, "step": step})
    observer = Observer(root, sources, emit)
    sqlite3.connect = sqlite3.dbapi2.connect = isolated_connect
    sys.path.insert(0, str(root))
    for extra in reversed(profile.get("pythonPaths", [])):
        sys.path.append(str(Path(extra).resolve(strict=True)))
    factory_root = Path(profile.get("factoryRoot", root)).resolve(strict=True)
    if factory_root != root:
        sys.path.insert(1, str(factory_root))
    module, name = profile["factory"].split(":", 1)
    config = {"DATABASE": str(db), "SQLALCHEMY_DATABASE_URI": "sqlite:///" + db.as_posix(),
              "SECRET_KEY": secrets.token_hex(32), "TESTING": False,
              "SQLALCHEMY_TRACK_MODIFICATIONS": False}
    app = getattr(importlib.import_module(module), name)(config)
    if profile.get("schema"):
        schema = profile["schema"]
        if schema not in sources:
            raise ValueError("Missing schema")
        with contextlib.closing(isolated_connect(str(db))) as conn:
            conn.executescript((root / schema).read_text(encoding="utf-8"))
    secret = secrets.token_hex(32)
    observer.wrap(app, secret)
    server = make_server("127.0.0.1", 0, app, threaded=False, request_handler=Quiet)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                        urllib.request.HTTPCookieProcessor(jar))
    send({"type": "ready", "sources": sources, "dependencies": dependencies(sources), "entry": profile["entry"],
          "schema": sqlite_schema(db, original_connect)})
    try:
        for line in sys.stdin:
            request_id = None
            try:
                command = json.loads(line)
                request_id = command["id"]
                method = command.get("method", "GET").upper()
                path = command["path"]
                if method == "STATE" and path == "/":
                    counts = tables(db, original_connect, profile.get("watch"))
                    send({"type": "response", "id": request_id, "status": 200,
                          "before": counts, "tables": counts, "body": "", "headers": {}})
                    continue
                parsed = urlsplit(path)
                if (method not in {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
                        or not path.startswith("/") or path.startswith("//") or parsed.netloc
                        or "\\" in path or "\r" in path or "\n" in path):
                    raise ValueError("Invalid request")
                headers = {"X-Glassbox-Control": secret, "Accept": "application/json"}
                for k, v in command.get("headers", {}).items():
                    if k.lower() in {"content-type", "accept", "authorization", "authentication-token", "x-csrf-token"}:
                        headers[k] = v
                body = command.get("body")
                data = body.encode("utf-8") if isinstance(body, str) else None
                req = urllib.request.Request("http://127.0.0.1:" + str(server.server_port) + path,
                                             data=data, headers=headers, method=method)
                before = tables(db, original_connect, profile.get("watch"))
                observer.names = set(before)
                observer.active = True
                try:
                    try:
                        res = opener.open(req, timeout=20)
                    except urllib.error.HTTPError as err:
                        res = err
                    with contextlib.closing(res):
                        raw = res.read(2_000_001)
                        if len(raw) > 2_000_000:
                            raise ValueError("Response too large")
                        status = res.status
                        content_type = res.headers.get("Content-Type", "application/octet-stream")
                finally:
                    observer.active = False
                # Independent read-only connection, never the application's transaction.
                counts = tables(db, original_connect, profile.get("watch"))
                send({"type": "response", "id": request_id, "status": status,
                      "headers": {"content-type": content_type}, "body": raw.decode("utf-8", errors="replace"),
                      "before": before, "tables": counts})
            except Exception:
                observer.active = False
                send({"type": "error", "id": request_id, "message": "Request could not be completed"})
    finally:
        server.shutdown()
        thread.join(timeout=3)
        server.server_close()
        for conn in connections:
            try:
                conn.close()
            except sqlite3.Error:
                pass
        sqlite3.connect = sqlite3.dbapi2.connect = original_connect


if __name__ == "__main__":
    try:
        profile = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
        with tempfile.TemporaryDirectory(prefix="glassbox-live-") as temporary:
            run(profile, Path(temporary).resolve())
    except Exception:
        send({"type": "error", "message": "Worker could not start; check the trusted profile and dependencies"})
        sys.exit(1)
