"""Read-only evidence collector for a local, synchronous Flask / SQLite instance."""
import ast
import inspect
import re
import sqlite3
import sys
from contextlib import contextmanager
from pathlib import Path

from flask import request, request_started, template_rendered


def point(file, line, kind, place, title, detail, values):
    return dict(file=file, line=line, kind=kind, place=place, title=title,
                detail=detail, values=values)


class Observer:
    """Use only on an isolated, single-threaded dev server with synthetic inputs.

    Source paths must be explicitly allowed. No locals, parameter values, expanded
    SQL, headers, cookies or URL query strings leave the collector.
    """
    def __init__(self, app, root: Path, sources: dict):
        self.app = app
        self.sources = sources
        # Jinja compiles templates into Python code bearing the HTML filename;
        # generated Python line numbers have no direct relationship to HTML.
        self.files = {str((root / path).resolve()): path for path in sources if path.endswith(".py")}
        self.steps = []
        self.defs = {}
        self.branch = {}
        for path, body in sources.items():
            if path.endswith(".py"):
                for node in ast.walk(ast.parse(body)):
                    if isinstance(node, ast.FunctionDef):
                        self.defs[path, node.name] = node.lineno
                    if isinstance(node, ast.If):
                        self.branch[path, node.lineno] = node.body[0].lineno

    def append(self, loc, kind, title, detail, values, layer="服务器"):
        if loc and len(self.steps) < 120:
            self.steps.append(point(*loc, kind, layer, title, detail, values))

    def project_location(self):
        frame = sys._getframe(1)
        while frame:
            path = self.files.get(frame.f_code.co_filename)
            if path:
                return path, frame.f_lineno
            frame = frame.f_back

    def sql(self, statement):
        # SQLite expands bound values. Do not emit the expanded text.
        op = statement.lstrip().split(maxsplit=1)[0].upper()
        names = {"SELECT": "执行查询", "INSERT": "插入记录", "UPDATE": "更新记录",
                 "DELETE": "删除记录", "COMMIT": "提交事务", "ROLLBACK": "回滚事务"}
        if op not in names:
            return
        fields = {"语句类型": op}
        match = re.search(r"(?i)\b(?:FROM|INTO|UPDATE)\s+(\w+)", statement)
        if match:
            fields["目标表"] = match.group(1)
        self.append(self.project_location(), "query" if op == "SELECT" else "write",
                    names[op], "SQLite 记录到此语句开始执行。持久化结果以独立回读为准。",
                    fields, "数据库")

    def trace(self, frame, event, value):
        path = self.files.get(frame.f_code.co_filename)
        if not path:
            return
        name = frame.f_code.co_name
        if event == "call" and (path, name) in self.defs and not name.startswith(("get_db", "close_db")):
            self.append((path, self.defs[path, name]), "handler", "进入 " + name,
                        "项目函数在当前请求内被调用。", {"函数": name})
        if event == "return":
            if isinstance(value, sqlite3.Connection):
                value.set_trace_callback(self.sql)
            self.pending.pop(id(frame), None)
        elif event == "line":
            prev = self.pending.pop(id(frame), None)
            if prev:
                self.append((path, prev), "condition", "检查条件",
                            "依据 Python 跟踪器下一条实际执行的源码行判断是否进入分支。",
                            {"进入 if 分支": frame.f_lineno == self.branch[path, prev],
                             "下一行": frame.f_lineno})
            if (path, frame.f_lineno) in self.branch:
                self.pending[id(frame)] = frame.f_lineno
            if self.sources[path].splitlines()[frame.f_lineno - 1].strip().startswith("return redirect("):
                self.redirect = path, frame.f_lineno
        return self.trace

    def started(self, sender, **kwargs):
        view = self.app.view_functions.get(request.endpoint)
        if view:
            fn = inspect.unwrap(view)
            path = self.files.get(getattr(getattr(fn, "__code__", None), "co_filename", None))
            if path:
                self.route = path, fn.__code__.co_firstlineno
                self.append(self.route, "request", "收到 " + request.method + " 请求",
                            "Flask 收到浏览器请求。路由已匹配，尚不能据此判断处理函数是否执行。",
                            {"方法": request.method, "路径": request.path, "端点": request.endpoint})

    def rendered(self, sender, template, context, **kwargs):
        self.render = self.project_location()
        self.append(self.render, "render", "完成模板渲染",
                    "Flask 发出了模板渲染完成信号。", {"模板": template.name})

    @contextmanager
    def capture(self):
        self.steps.clear()
        app = self.app
        original = app.wsgi_app

        def observe(environ, start_response):
            if environ.get("HTTP_SEC_FETCH_DEST") != "document":
                return original(environ, start_response)
            self.pending = {}
            self.redirect = self.route = self.render = None

            def response(status, headers, exc_info=None):
                values = {"HTTP 状态": int(status.split()[0])}
                for key, value in headers:
                    if key.lower() == "location" and value.startswith("/"):
                        values["跳转到"] = value.split("?", 1)[0]
                self.append(self.redirect or self.render or self.route, "response", "返回 " + status.split()[0],
                            "WSGI 响应头已生成。", values)
                return start_response(status, headers, exc_info)

            old = sys.gettrace()
            try:
                sys.settrace(self.trace)
                return original(environ, response)
            finally:
                sys.settrace(old)

        app.wsgi_app = observe
        try:
            with request_started.connected_to(self.started, app), template_rendered.connected_to(self.rendered, app):
                yield self.steps
        finally:
            app.wsgi_app = original
