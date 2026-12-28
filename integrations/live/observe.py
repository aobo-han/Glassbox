"""Bounded, value-free request evidence and independent SQLite readback."""
import ast
import inspect
import hashlib
import json
import re
import sqlite3
import sys
from pathlib import Path


class Observer:
    def __init__(self, root, sources, emit):
        self.emit = emit
        self.files = {str((root / p).resolve()): p for p in sources if p.endswith(".py")}
        self.defs = {}
        for p in self.files.values():
            try:
                tree = ast.parse(sources[p])
            except SyntaxError:
                continue
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    # Several view classes may implement the same verb. Decorators
                    # shift co_firstlineno, so match the code object's start too.
                    start = min([node.lineno] + [d.lineno for d in node.decorator_list])
                    self.defs[p, node.name, start] = node.lineno
        self.count = 0

    def step(self, loc, kind, title, detail, values=None, place="服务器"):
        if loc and self.count < 120:
            self.count += 1
            self.emit(dict(file=loc[0], line=loc[1], kind=kind, title=title,
                           detail=detail, values=values or {}, place=place))

    def location(self):
        f = sys._getframe(1)
        while f:
            p = self.files.get(f.f_code.co_filename)
            if p:
                return p, f.f_lineno
            f = f.f_back

    def sql(self, statement):
        # SQLite trace strings can contain expanded parameters. Emit only operation.
        if not self.active:
            return
        match = re.match(r"\s*(SELECT|INSERT|UPDATE|DELETE|COMMIT|ROLLBACK|BEGIN)\b", statement, re.I)
        if match:
            op = match.group(1).upper()
            loc = self.location()
            table = re.search(r'\b(?:FROM|INTO|UPDATE)\s+["`\[]?([A-Za-z_][\w]*)', statement, re.I)
            info = {"操作": op}
            if table and table[1] in self.names:
                info["表"] = table[1]
            self.step(loc, "query" if op == "SELECT" else "write",
                      "SQLite · " + op, "SQLite 执行此语句；提交结果通过独立连接回读。",
                      info, "数据库")

    def trace(self, frame, event, arg):
        p = self.files.get(frame.f_code.co_filename)
        if not p:
            return None
        self.last = p, frame.f_lineno
        if event == "call":
            name = frame.f_code.co_name
            key = p, name, frame.f_code.co_firstlineno
            if key in self.defs:
                info = {"函数": name}
                # before_request handlers (e.g. an authentication check) may
                # precede the actual Flask endpoint. Match code objects rather
                # than inferring an endpoint from its order in the call log.
                if not self.endpoint_seen:
                    from flask import has_request_context, current_app, request
                    if has_request_context() and request.endpoint:
                        view = current_app.view_functions.get(request.endpoint)
                        cls = getattr(view, "view_class", None)
                        target = getattr(cls, request.method.lower(), None) if cls else view
                        if target and getattr(inspect.unwrap(target), "__code__", None) is frame.f_code:
                            info["路由处理"] = True
                            self.endpoint_seen = True
                self.step((p, self.defs[key]), "handler", "进入 " + name,
                          "Python 在本次请求中调用了此函数。", info)
        return self.trace

    active = False
    names = ()

    def wrap(self, app, secret):
        original = app.wsgi_app
        def middleware(environ, start_response):
            if environ.get("HTTP_X_GLASSBOX_CONTROL") != secret or not self.active:
                return original(environ, start_response)
            self.count = 0
            self.endpoint_seen = False
            def response(status, headers, exc_info=None):
                self.step(self.location() or self.last, "response", "HTTP " + status.split()[0],
                          "应用已生成 HTTP 响应头。", {"状态": int(status.split()[0])})
                return start_response(status, headers, exc_info)
            old = sys.gettrace()
            self.last = None
            try:
                sys.settrace(self.trace)
                result = original(environ, response)
                # Consume streaming bodies while tracing remains active.
                try:
                    return list(result)
                finally:
                    if hasattr(result, "close"):
                        result.close()
            finally:
                sys.settrace(old)
        app.wsgi_app = middleware


def tables(db, connect=sqlite3.connect, watch=None):
    """Read committed state via a separate read-only connection."""
    if not db.exists():
        return {}
    conn = connect(db.as_uri() + "?mode=ro", uri=True)
    try:
        names = [r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        result = {}
        for name in names[:100]:
            if re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,99}", name):
                result[name] = conn.execute('SELECT count(*) FROM "' + name + '"').fetchone()[0]
        # Only opt-in business fields. Never export the contents of arbitrary
        # rows or inspect text except for explicitly allowed enum members.
        for spec in (watch or [])[:8]:
            name, key, field = (spec[k] for k in ("table", "key", "field"))
            if name not in result or not all(re.fullmatch(r"[A-Za-z_]\w{0,63}", x) for x in [key, field]):
                continue
            if re.search("password|secret|cookie|token|email|credential", field, re.I):
                continue
            cols = conn.execute(f'PRAGMA table_info("{name}")').fetchall()
            if [c[1] for c in cols if c[5]] != [key] or not any(c[1] == field for c in cols):
                continue
            for pk, value in conn.execute(f'SELECT "{key}", "{field}" FROM "{name}" ORDER BY "{key}" LIMIT 128'):
                if isinstance(pk, int) and (isinstance(value, int) or
                        isinstance(value, str) and len(value) <= 32 and value in spec.get("enum", [])):
                    result[f"{name}[{pk}].{field}"] = value
        return result
    finally:
        conn.close()
