"""Record a trusted, factory-based Flask project on loopback. See docs/Glassbox-Flask.md."""
import argparse
from contextlib import closing
import hashlib
import importlib
import json
from pathlib import Path
import re
import secrets
import sqlite3
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / ".workbench/flask-deps"))
sys.dont_write_bytecode = True

from playwright.sync_api import sync_playwright
from observer import Observer, point
from runner import dependencies, image, launch, save, server


def source_copy(src, paths, dst):
    sources, digest = {}, hashlib.sha256()
    if not 1 <= len(paths) <= 200:
        raise ValueError("Choose 1–200 explicit application source files")
    for rel in sorted(paths):
        path = (src / rel).resolve()
        if (not path.is_relative_to(src) or any(part.startswith(".") for part in Path(rel).parts)
                or path.suffix not in {".html", ".py", ".css", ".sql", ".js"}
                or path.relative_to(src).as_posix() != rel or path.stat().st_size > 2_000_000):
            raise ValueError("Unsupported project file: " + rel)
        content = path.read_bytes()
        digest.update(rel.encode() + b"\0" + hashlib.sha256(content).digest())
        target = dst / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        body = content.decode()
        sources[rel] = re.sub(r"(?m)^(\s*SECRET_KEY\s*=\s*)[^\n,]+", r'\1"[redacted]"', body)
        if sum(map(len, sources.values())) >= 2_000_000:
            raise ValueError("Source pack too large")
    return sources, digest.hexdigest()


def actions(page, url, instructions):
    if len(instructions) > 30:
        raise ValueError("Over 30 actions")
    for op, *args in instructions:
        if op == "goto" and args[0].startswith("/") and not args[0].startswith("//"):
            page.goto(url + args[0])
        elif op == "click":
            page.locator(args[0]).click()
        elif op == "fill":
            field = page.locator(args[0])
            if field.get_attribute("type") in ("password", "file", "hidden"):
                raise ValueError("Use synthetic non-secret fields only")
            field.fill(args[1])
        elif op == "wait":
            page.locator(args[0]).wait_for()
        else:
            raise ValueError("Unsupported action: " + op)
    page.wait_for_load_state("load")


def observe(app, root, sources, browser, case, url):
    blocked, errors, documents = [], [], []
    with browser.new_context(viewport={"width": 920, "height": 520}, service_workers="block") as ctx:
        def guard(route):
            if not route.request.url.startswith(url + "/"):
                blocked.append(True)
                route.abort()
            else:
                route.continue_()
        ctx.route("**/*", guard)
        page = ctx.new_page()
        page.set_default_timeout(10000)
        page.on("pageerror", lambda err: errors.append(str(err)))
        actions(page, url, case.get("setup", []))

        def receive(res):
            if res.request.resource_type == "document":
                documents.append([res.request.method, urlsplit(res.url).path, res.status])

        page.on("response", receive)
        with Observer(app, root, sources).capture() as steps:
            actions(page, url, case["record"])
        requests = [[s["values"]["方法"], s["values"]["路径"]] for s in steps if s["kind"] == "request"]
        replies = [s["values"]["HTTP 状态"] for s in steps if s["kind"] == "response"]
        if (blocked or errors or not requests or requests != [d[:2] for d in documents]
                or replies != [d[2] for d in documents] or any(status >= 500 for status in replies)):
            raise ValueError("Browser/server mismatch, unsupported navigation or script error: " + case["title"])
        for item in case.get("inspect", []):
            path, marker = item["file"], item["marker"]
            matches = [i for i, line in enumerate(sources[path].splitlines(), 1) if marker in line]
            if len(matches) != 1 or not path.endswith(".html"):
                raise ValueError("Choose one unique HTML source anchor: " + marker)
            node = page.locator(item["selector"])
            node.wait_for()
            inspected = node.inner_text().strip()[:200]
            if "expected" in item and inspected != item["expected"]:
                raise ValueError("Page assertion failed: " + item["selector"])
            steps.append(point(path, matches[0], "dom", "浏览器", "核对最终页面",
                               "Chromium 读取可见元素，源文件位置来自录制配置，非模板执行行。",
                               {"选择器": item["selector"], "显示文字": inspected, "文档请求数": len(documents)}))
        run = {"title": case["title"], "steps": steps}
        if case.get("screenshot"):
            run["image"] = image(page)
        return run


def capture(src, profile):
    with TemporaryDirectory(prefix="glassbox-flask-") as tmp:
        root = Path(tmp).resolve()
        sources, revision = source_copy(src, profile["files"], root)
        module, factory = profile["factory"].split(":")
        sys.path.insert(0, str(root))
        if profile["entry"] not in sources:
            raise ValueError("Missing entry")
        if not 1 <= len(profile["runs"]) <= 40:
            raise ValueError("Choose 1–40 runs")
        loaded = importlib.import_module(module)
        if Path(loaded.__file__).resolve() != root / profile["entry"]:
            raise ValueError("Factory must come from the selected source copy")
        create = getattr(loaded, factory)
        runs = []
        with sync_playwright() as pw, launch(pw) as browser:
            for i, case in enumerate(profile["runs"]):
                db = root / ("instance-" + str(i) + ".sqlite")
                app = create({"TESTING": True, "SECRET_KEY": secrets.token_hex(), "DATABASE": str(db)})
                if app.config["DATABASE"] != str(db):
                    raise ValueError("Factory must honor the temporary DATABASE")
                if "schema" in profile:
                    with closing(sqlite3.connect(db)) as conn:
                        conn.executescript(sources[profile["schema"]])
                with server(app) as url:
                    runs.append(observe(app, root, sources, browser, case, url))
                print(case["title"], len(runs[-1]["steps"]), flush=True)
        return dict(format="glassbox-project@1", name=profile["name"], framework="Flask · SQLite",
                    origin=profile.get("origin", ""), revision=revision, entry=profile["entry"],
                    license=profile.get("license", ""), licenseText=profile.get("licenseText", ""),
                    sources=sources, dependencies=dependencies(sources), runs=runs)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("profile", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.output.exists() or not args.output.name.endswith(".glassbox.json"):
        parser.error("Choose a new file ending in .glassbox.json")
    save(args.output, capture(args.source.resolve(), json.loads(args.profile.read_text(encoding="utf-8"))))
