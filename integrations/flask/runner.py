"""Loopback server, temporary application files and reusable export helpers."""
from contextlib import contextmanager
import ast
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import zipfile
from tempfile import TemporaryDirectory

from werkzeug.serving import make_server, WSGIRequestHandler


class Silent(WSGIRequestHandler):
    def log(self, *args):
        pass


@contextmanager
def server(app):
    httpd = make_server("127.0.0.1", 0, app, threaded=False, request_handler=Silent)
    thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": .025}, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{httpd.server_port}"
    finally:
        httpd.shutdown()
        thread.join(timeout=3)
        httpd.server_close()


@contextmanager
def sources_at(repository, revision, folder, workdir):
    """Extract only pinned Git blobs. Never run mutable working tree files."""
    def git(*args):
        return subprocess.check_output(["git", "-C", repository, *args])
    hashes = {}
    with TemporaryDirectory(dir=workdir, prefix="flask-src-") as tmp:
        root = Path(tmp).resolve()
        sources = {}
        blobs = zipfile.ZipFile(io.BytesIO(git("archive", "--format=zip", revision, folder, "LICENSE.txt")))
        for blob in blobs.namelist():
            rel = blob.removeprefix(folder.rsplit("/", 1)[0] + "/")
            if not rel.endswith((".py", ".html", ".sql", ".css")):
                continue
            dst = (root / rel).resolve()
            if not dst.is_relative_to(root):
                raise ValueError("Invalid source path")
            data = blobs.read(blob)
            hashes[rel] = hashlib.sha256(data).hexdigest()
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(data)
            text = data.decode()
            sources[rel] = re.sub(r"(?m)^(\s*SECRET_KEY\s*=\s*)[^\n,]+", r'\1"[redacted]"', text)
        license_text = blobs.read("LICENSE.txt").decode()
        blobs.close()
        sys.path.insert(0, str(root))
        try:
            yield root, sources, hashes, license_text
        finally:
            sys.path.remove(str(root))


def dependencies(sources):
    """Relative Python imports, literal resource/template references, Jinja inheritance."""
    edges = []

    def edge(path, to, line):
        if to in sources:
            edges.append({"from": path, "to": to, "line": line})

    for path, text in sources.items():
        base = path.split("/")[0] + "/"
        if path.endswith(".py"):
            for node in ast.walk(ast.parse(text)):
                if isinstance(node, ast.ImportFrom) and node.level:
                    names = [node.module] if node.module else [n.name for n in node.names]
                    parent = Path(path).parents[node.level - 1]
                    for name in names:
                        edge(path, (parent / (name.replace(".", "/") + ".py")).as_posix(), node.lineno)
                elif isinstance(node, ast.Call) and node.args and isinstance(node.args[0], ast.Constant):
                    func = getattr(node.func, "id", None) or getattr(node.func, "attr", None)
                    if func in ("render_template", "open_resource"):
                        target = base + ("templates/" if func == "render_template" else "")
                        edge(path, target + str(node.args[0].value), node.lineno)
        if path.endswith(".html"):
            for i, line in enumerate(text.splitlines(), 1):
                for to in re.findall(r"""{%\s*(?:extends|include)\s+["']([^"']+)["']""", line):
                    edge(path, base + "templates/" + to, i)
                for to in re.findall(r"""url_for\(['"]static['"],\s*filename=['"]([^'"]+)['"]""", line):
                    edge(path, base + "static/" + to, i)
    return edges


def launch(pw):
    shell = Path(os.getenv("LOCALAPPDATA", ".")) / "ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-win64/chrome-headless-shell.exe"
    return pw.chromium.launch(headless=True, executable_path=os.getenv("BROWSER_EXE") or (str(shell) if shell.exists() else None))


def image(page):
    data = page.screenshot(type="png", animations="disabled")
    if len(data) > 300000:
        raise ValueError("Screenshot too large")
    return "data:image/png;base64," + base64.b64encode(data).decode()


def save(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
