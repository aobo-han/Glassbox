// read.mjs
import { stripVTControlCharacters } from "node:util";

// ../../core/workspace.mjs
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";

// ../../studio/digest.js
function digest(value) {
  const s = JSON.stringify(value);
  let a = 5381, b = 2166136261;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a, 33) ^ c;
    b = Math.imul(b ^ c, 16777619);
  }
  return [a, b].map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

// ../../studio/features/source-files.js
var ignored = /^(?:\.|node_modules$|vendor$|dist$|build$|cmake-build-[^.]+$|CMakeFiles$|out$|target$|coverage$|venv$|__pycache__$|__MACOSX$)/i;
var excluded = (path) => path.split("/").some((segment) => ignored.test(segment)) || /^(?:archive|reports)\//i.test(path + "/");
var isNative = (file) => /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|ipp|inl|tpp|ixx|cppm)$/i.test(file);
var sourceFile = (path) => !excluded(path) && (isNative(path) || /\.(?:[mc]?[jt]sx?|html?|vue|svelte|py|css|java|go|rs|cs|rb|php|swift|sql)$/i.test(path)) && !/\.min\.[cm]?js$/i.test(path);
function sourceFeature(file, text) {
  const lines = text.split("\n"), focus = lines.findIndex((l) => l.trim()) + 1;
  const item = { file, start: 1, end: lines.length, focus, label: file, kind: "source" };
  return { id: "source:" + digest(file), name: file, entry: "仅源码", runIds: [], groups: [{ name: "源文件", items: [item] }] };
}
function collectSources() {
  const paths = /* @__PURE__ */ new Set(), sources = /* @__PURE__ */ Object.create(null);
  let total = 0;
  function add(file, size) {
    if (paths.has(file)) throw Error("发现重名源码，请选择它们所在的文件夹。");
    if (size >= 3 * 1024 * 1024) throw Error("单个源码文件须小于 3 MB：" + file);
    total += size;
    paths.add(file);
    if (total > 12 * 1024 * 1024 || paths.size > 1500) throw Error("源码超过 1,500 个文件或 12 MB，请选择更小的子目录。");
  }
  function put(file, text) {
    if (!text.includes("\0")) sources[file] = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  }
  function finish(name) {
    const files = Object.keys(sources).sort();
    if (!files.length) throw Error("没有可读源码，请选择 C、C++、JS、HTML 或其他源码文件。");
    const sorted = Object.fromEntries(files.map((file) => [file, sources[file]]));
    return { id: "source-" + digest([name, files]), name, sources: sorted, version: digest(sorted), sourceOnly: true };
  }
  return { add, put, finish };
}

// ../../studio/features/indexer-native.js
var spans = /* @__PURE__ */ new WeakMap();
var identifier = /^[_\p{ID_Start}][_\p{ID_Continue}]*$/u;
var control = /* @__PURE__ */ new Set(["if", "else", "switch", "while", "for", "catch", "sizeof", "decltype", "alignof", "noexcept", "requires"]);
var input = /* @__PURE__ */ new Set(["scanf", "fscanf", "sscanf", "gets", "fgets", "getchar", "fread", "getline"]);
var output = /* @__PURE__ */ new Set(["printf", "fprintf", "sprintf", "puts", "fputs", "putchar", "fwrite"]);
function tokens(text, macros) {
  const re = /\s+|\/\/(?:\\\r?\n|[^\n])*|\/\*[\s\S]*?(?:\*\/|$)|#(?:\\\r?\n|[^\n])*|(?:u8|u|U|L)?R"([^\s()\\]{0,16})\(|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|[_\p{ID_Start}][_\p{ID_Continue}]*|[0-9](?:'?\w)*|::|->|<<|>>|./gu;
  const out = [], stack = [], conditions = [];
  let line = 1, lineStart = 0, skip = false, m;
  while (m = re.exec(text)) {
    const value = m[0], at = line, column = m.index - lineStart;
    if (m[1] !== void 0) {
      const end = ")" + m[1] + '"', index = text.indexOf(end, re.lastIndex);
      re.lastIndex = index < 0 ? text.length : index + end.length;
    }
    for (let i = m.index; i < re.lastIndex; i++) if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
    if (value.startsWith("#")) {
      const [, directive, expr] = value.match(/^#\s*(\w+)\s*([^\n]*)/) || [];
      if (["if", "ifdef", "ifndef"].includes(directive)) {
        const known = directive === "if" ? expr?.trim() : "";
        conditions.push({ outer: skip, taken: known === "1" });
        skip = skip || known === "0";
      } else if (conditions.length && (directive === "else" || directive === "elif")) {
        const branch = conditions.at(-1);
        skip = branch.outer || branch.taken || directive === "elif" && expr.trim() === "0";
        if (directive === "elif" && expr.trim() === "1") branch.taken = true;
      } else if (conditions.length && directive === "endif") skip = conditions.pop().outer;
      const name = value.match(/^#\s*define\s+(\w+)/)?.[1];
      if (name && !skip) macros.add(name);
      continue;
    }
    if (skip || m[1] !== void 0 || /^(?:\s|\/\/|\/\*|"|')/.test(value)) continue;
    if (out.length >= 25e4) return [];
    const token = { value, line: at, offset: m.index, column };
    if (value === "(" || value === "{") stack.push(out.length);
    if (value === ")" || value === "}") {
      const open = stack.pop();
      if (out[open]?.value !== (value === ")" ? "(" : "{")) return [];
      token.pair = open;
      out[open].pair = out.length;
    }
    out.push(token);
  }
  return out;
}
function statementBlock(list, j) {
  const before = list[j - 1];
  if (["{", "}", ";", ":", "else", "do", "try"].includes(before.value)) return true;
  if (before.value !== ")") return false;
  const word = list[before.pair - 1]?.value;
  return ["if", "while", "for", "switch", "catch"].includes(word) || word === "constexpr" && list[before.pair - 2]?.value === "if";
}
function body(list, begin, end, fn, params) {
  const val = (i) => list[i]?.value;
  for (let j = begin; j < end; j++) {
    const word = val(j), next = val(j + 1), prev = val(j - 1);
    if (word === "{" && !statementBlock(list, j)) {
      const close = list[j].pair;
      fn.span.hidden.push({ start: list[j].line, from: list[j].column + 1, end: list[close].line, to: list[close].column });
      for (let k = j + 1; k < close; k++) {
        if (val(k) === "return") fn.span.marks.push({ kind: "nested", focus: list[k].line, column: list[k].column });
      }
      j = close;
      continue;
    }
    if (!identifier.test(word) || prev === "." || prev === "->") continue;
    const simple = prev !== "::" || val(j - 2) === "std";
    const { line: focus, column } = list[j];
    if (simple) {
      let kind;
      if (/^(if|switch|while|for)$/.test(word)) kind = "branch";
      else if (next === "(" && input.has(word) || word === "cin" && next === ">>") kind = "input";
      else if (next === "(" && output.has(word) || word === "cout" && next === "<<") kind = "output";
      if (kind) fn.span.marks.push({ kind, focus, column, label: word + " · 第 " + focus + " 行" });
    }
    if (next !== "(" || control.has(word) || params.has(word) || fn.calls.length >= 80) continue;
    let first = j;
    while (first - 2 >= begin && val(first - 1) === "::" && identifier.test(val(first - 2))) first -= 2;
    const before = val(first - 1);
    if (before === "." || before === "->" || identifier.test(before || "") && !/^(return|co_return|else|throw)$/.test(before)) continue;
    const target = list.slice(first, j + 1).map((t) => t.value).join("");
    fn.calls.push({ target, word, focus, column });
  }
}
function examine(file, text, macros) {
  const list = tokens(text, macros), defs = [], scopes = [];
  const val = (i) => list[i]?.value;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    if (val(i) === "}") scopes.pop();
    if ([";", "}"].includes(val(i)) || val(i) === ":" && /^(public|private|protected)$/.test(val(i - 1))) {
      start = i + 1;
      continue;
    }
    if (val(i) !== "{" || list[i].pair === void 0) continue;
    const end = list[i].pair, head = list.slice(start, i).map((t) => t.value);
    const scope = head.findLastIndex((v) => /^(?:class|struct|namespace|union)$/.test(v));
    if (scope >= 0 && !head.includes("(") || head.length === 1 && head[0] === "extern") {
      let name = scope >= 0 ? head[scope + 1] : "";
      if (head[scope] === "namespace") name = head.slice(scope + 1).join("");
      scopes.push({ name, internal: head[scope] === "namespace" && !name });
      start = i + 1;
      continue;
    }
    let close = i - 1;
    while (/^(?:const|noexcept|override|final|volatile|&)$/.test(val(close))) close--;
    if (head.includes("->")) close = start + head.lastIndexOf("->") - 1;
    if (val(close) === ")" && val(list[close].pair - 1) === "noexcept") close = list[close].pair - 2;
    if (val(close) === ")") {
      const at = list[close].pair - 1, name = val(at);
      let first = at;
      while (first - 2 >= start && val(first - 1) === "::" && identifier.test(val(first - 2))) first -= 2;
      const prefix = head.slice(0, first - start);
      if (first > start && identifier.test(name || "") && !control.has(name) && !prefix.some((v) => /^(?:=|:|\(|\)|return|operator)$/.test(v))) {
        const local = list.slice(first, at + 1).map((t) => t.value).join("");
        const full = [...scopes.map((s) => s.name).filter(Boolean), local].join("::");
        const item = { file, start: list[start].line, end: list[end].line, focus: list[at].line, label: full + "()", kind: "function" };
        const internal = prefix.includes("static") || scopes.some((s) => s.internal);
        const type = head.includes("->") ? head.slice(head.lastIndexOf("->") + 1) : prefix;
        const result = type.filter((v) => !["inline", "static", "extern", "constexpr", "consteval", "const", "virtual"].includes(v)).join(" ");
        const span = { from: list[start].column, to: list[end].column + 1, column: list[at].column, result, hidden: [], marks: [] };
        const fn = { name: full, item, offset: list[at].offset, internal, calls: [], span };
        const params = new Set(list.slice(at + 2, close).map((t) => t.value));
        body(list, i + 1, end, fn, params);
        defs.push(fn);
      }
    }
    i = end;
    start = end + 1;
  }
  return defs;
}
function native(sources) {
  const functions = [], files = [], macros = /* @__PURE__ */ new Set(), names = /* @__PURE__ */ new Map();
  for (const [file, text] of Object.entries(sources)) {
    if (!isNative(file) || !text?.trim()) continue;
    const defs = examine(file, text, macros);
    if (!defs.length) files.push(sourceFeature(file, text));
    for (const [i, fn] of defs.entries()) {
      const previous = defs[i - 1];
      if (previous?.item.end === fn.item.start) {
        previous.span.sharedEnd = true;
        fn.span.sharedStart = true;
      }
      functions.push(fn);
      names.set(fn.name, names.has(fn.name) ? null : fn);
    }
  }
  functions.sort((a, b) => Number(b.name === "main") - Number(a.name === "main"));
  const features = functions.map(({ name, item, offset, calls, span }) => {
    const { file, focus } = item;
    if (span.sharedStart && item.start === focus || span.sharedEnd && item.end === focus) item.column = span.column;
    spans.set(item, span);
    const groups = [{ name: "函数定义", items: [item] }];
    const scope = name.includes("::") ? name.slice(0, name.lastIndexOf("::") + 2) : "";
    for (const { target, word, focus: line, column } of calls) {
      const key = target.includes("::") ? target : scope + target;
      const fn = names.get(key);
      if (!fn || macros.has(word) || fn.internal && fn.item.file !== file) continue;
      const pos = { ...item, focus: line, column, kind: "call", label: target + "() · 第 " + line + " 行" };
      groups.push({ name: "可能调用 " + target, items: [pos, fn.item] });
    }
    const marks = span.marks.filter((m) => m.kind !== "nested").slice(0, 24).map((mark) => ({ ...item, ...mark }));
    for (const [title, kind] of [["输入与输出", "io"], ["分支与循环", "branch"]]) {
      const items = marks.filter((m) => kind === "io" ? m.kind !== "branch" : m.kind === "branch");
      if (items.length) groups.push({ name: title, items });
    }
    return { id: "native:" + digest([file, name, offset]), name, entry: file + ":" + focus, runIds: [], groups };
  });
  return { features: features.concat(files), symbols: functions.map((fn) => fn.item) };
}

// ../../studio/features/source-text.js
function sourceText(file, bytes) {
  if (!isNative(file)) return new TextDecoder().decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030").decode(bytes);
  }
}

// ../../core/workspace.mjs
function readWorkspace(input2, include) {
  if (!input2?.trim()) throw Error("请指定目录或源码文件。");
  const root = resolve(input2);
  if (root.startsWith("\\\\")) throw Error("请选择本机路径。");
  const files = collectSources();
  let visited = 0;
  function visit(full, file) {
    if (++visited > 3e4) throw Error("目录项目超过 30,000 项，请选择子目录。");
    if (file && excluded(file)) return;
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (!stat) {
      if (!file) throw Error("找不到指定目录或源码文件。");
      return;
    }
    if (stat.isDirectory()) {
      for (const child of readdirSync(full).sort()) visit(join(full, child), file ? file + "/" + child : child);
      return;
    }
    const key = file || basename(full);
    if (!stat.isFile() || !sourceFile(key) || include && !include(key)) return;
    files.add(key, stat.size);
    files.put(key, sourceText(key, readFileSync(full)));
  }
  visit(root, "");
  return files.finish(basename(root));
}

// ../../studio/features/chat.js
function cleanText(value, limit) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, limit).replace(/(?:sail2026|not-right|linxia|manyu_research=[^;\s]+|(?:sk-|github_pat_|ghp_)[\w-]{12,})/gi, "[隐藏]").replace(/(:\/\/)[^/\s:@]+:[^/\s@]+@/g, "$1[隐藏]@").replace(/\b(?:Bearer|Basic)\s+[\w+./=-]+/gi, "[隐藏]");
}
function cleanChatText(value, limit) {
  return cleanText(value, limit).replace(/((?:password|passcode|cookie|secret|token|authorization|private.?key|api.?key|口令|密码|密钥)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, "$1[隐藏]");
}
var nativeBinding = /(?:password|passcode|cookie|secret|token|authorization|private.?key|api.?key|口令|密码|密钥)\w*["']?\s*(?:\[[^\]]*\]\s*)*(?:=(?!=)|:(?!:)|\{|(?:\(|[!=]=)\s*(?:u8|[uUL])?R?["'])/i;
function allowedLine(file, code) {
  if (!isNative(file)) return cleanChatText(code, 360) === code && !/^\*|^[{};\s]+$/.test(code);
  return cleanText(code, 360) === code && !nativeBinding.test(code) && !/^\*\/|^#\s*define\s+\w*(?:password|passcode|cookie|secret|token|authorization|private_?key|api_?key|口令|密码|密钥)\w*\s+/i.test(code);
}
function allowedSource(file, code) {
  return typeof file === "string" && file && cleanChatText(file, 512) === file && !/^(?:[a-z]:|[/\\])|[\r\n\0]|(?:^|[/\\])(?:\.\.?|\.env(?:\..*)?|credentials[^/\\]*)($|[/\\])|\.(?:pem|key|pfx)$/i.test(file) && typeof code === "string" && code && allowedLine(file, code) && !/[\r\n]|^\s*(?:\/\/|\/\*|<!--)|-----BEGIN .*PRIVATE KEY/.test(code) && !(/(?:password|passcode|cookie|secret|token|authorization|api.?key|口令|密码|密钥)/i.test(code) && /\b(?:set|get)Item\(/.test(code));
}
function evidenceContext(value) {
  let observations = value, directory = "";
  if (typeof value === "string" && value.trimStart().startsWith("{")) {
    try {
      const data = JSON.parse(value);
      if (Array.isArray(data.目录)) {
        directory = cleanChatText(JSON.stringify(data.目录.slice(0, 14)), 1600);
        const run = Array.isArray(data.当前操作?.步骤) && data.当前操作.步骤.length ? data.当前操作 : null;
        const tests = Array.isArray(data.测试) ? data.测试 : [];
        observations = run || tests.length ? JSON.stringify({ 当前操作: run, 测试: tests }) : "";
      }
    } catch {
    }
  }
  return { directory, evidence: cleanChatText(observations, 2400) };
}
function scopePayload({ project, scope, items, question, history = [], evidence }) {
  if (!question?.trim() || question.trim().length > 600) throw Error("请输入 1–600 字的问题。");
  const sources = project.sources, cache = /* @__PURE__ */ new Map(), seen = /* @__PURE__ */ new Set(), rows = [];
  const terms = [...new Set(question.toLowerCase().match(/[a-z_$][\w$]+|[\u4e00-\u9fff]{2}/g))].slice(0, 32);
  const ranked = items.map((item, i) => {
    const haystack = (item.file + " " + item.label).toLowerCase();
    return { item, score: i === 0 ? Infinity : terms.filter((term) => haystack.includes(term)).length };
  }).sort((a, b) => b.score - a.score);
  for (const { item: { file, start, end, focus } } of ranked) {
    if (!Object.hasOwn(sources, file) || typeof sources[file] !== "string" || !Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) continue;
    if (!cache.has(file)) cache.set(file, sources[file].split(/\r?\n/));
    const lines = cache.get(file);
    const at = Number.isInteger(focus) && focus >= start && focus <= end ? focus : start;
    const first = Math.max(start, Math.min(at - 16, end - 47));
    for (let line = first; line <= Math.min(lines.length, end, first + 47); line++) {
      const key = file + ":" + line;
      if (seen.has(key)) continue;
      seen.add(key);
      const code = lines[line - 1].trim();
      if (allowedSource(file, code)) rows.push({ file, line, code, distance: Math.abs(line - at) });
    }
    if (rows.length >= 4096) break;
  }
  const snippets = rows.sort((a, b) => a.distance - b.distance).slice(0, 192).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line).map(({ file, line, code }) => ({ file, line, code }));
  if (!snippets.length) throw Error("当前范围没有可提交的源码，请选择其他功能或代码段。");
  const prior = history.filter((h) => h && (!h.version || h.version === project.version) && (!h.projectId || h.projectId === project.id)).slice(-4).map((h) => ({ question: cleanChatText(h.question, 600), answer: cleanChatText(h.answer, 800) }));
  return {
    name: cleanChatText(project.name, 180),
    version: cleanChatText(project.version, 128),
    scope: cleanChatText(scope, 500),
    question: cleanChatText(question, 600),
    ...evidenceContext(evidence),
    history: prior,
    snippets
  };
}

// read.mjs
function inspect(selector) {
  const project = readWorkspace(".", isNative);
  const { features } = native(project.sources);
  if (!features.length) throw Error("没有可读的 C/C++ 函数或文件。");
  const rows = ["Glassbox · C/C++ · " + project.version + " · 静态索引，未编译或运行。"];
  const title = (f) => f.name + "  [" + f.id + "]  " + f.entry;
  if (!selector) {
    rows.push(...features.slice(0, 120).map(title));
    if (features.length > 120) rows.push("只列前 120 个入口，可直接按函数名查询。");
    rows.push("使用函数名或方括号内的 ID 查看关联行，未识别的文件可自行打开核对。");
    return rows;
  }
  const matches = features.filter((f) => f.id === selector || f.name === selector);
  if (!matches.length) throw Error("没有该函数或 ID，省略参数查看目录。");
  if (matches.length > 1) throw Error("同名函数，请改用 ID：\n" + matches.slice(0, 20).map(title).join("\n"));
  const [feature] = matches;
  const items = feature.groups.flatMap((g) => g.items);
  const { snippets } = scopePayload({ project, items, scope: feature.name, question: "核对函数和关联代码" });
  rows.push(title(feature), "调用关系仅为同名候选；部分行可能省略，按行号核实。");
  for (const group of feature.groups.slice(1)) {
    rows.push(group.name + "：" + group.items.map((i) => i.file + ":" + i.focus).join(" · "));
  }
  let previous;
  for (const { file, line, code } of snippets) {
    if (file !== previous) rows.push("\n" + file);
    rows.push(line + " │ " + code);
    previous = file;
  }
  return rows;
}
try {
  if (process.argv.length > 3) throw Error("请传入一个函数名或 ID。");
  console.log(stripVTControlCharacters(inspect(process.argv[2]).join("\n")));
} catch (error) {
  console.error("Glassbox：" + stripVTControlCharacters(error.message));
  process.exitCode = 1;
}
