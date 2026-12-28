// Local operator only. No web endpoint invokes this installer.
import {execFile} from 'node:child_process';
import {promisify, parseArgs} from 'node:util';
import {mkdir, mkdtemp, readFile, realpath, stat, lstat, writeFile, unlink, rmdir} from 'node:fs/promises';
import {dirname, resolve, join, relative, isAbsolute, basename, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';

const exec = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const work = join(repo, '.workbench');
const usage = 'node integrations/live/register.mjs <slug> <frontendDir> <entry> <profile.json> --api-origin=http://localhost:5000 [--mount=root]';
const ensure = (ok, message) => { if (!ok) throw Error(message); };
const local = p => typeof p === 'string' && p.length > 0 && !/^(?:\\\\|\/\/)/.test(p) && !/[\0\r\n]/.test(p);
const inside = (root, p) => { const r = relative(root, p); return r !== '' && !isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep); };
async function physical(base, p, directory) {
  ensure(local(p), '路径须为本机路径。');
  const result = await realpath(resolve(base, p));
  ensure(local(result), '拒绝网络路径。');
  const info = await stat(result);
  ensure(directory ? info.isDirectory() : info.isFile(), '路径类型不匹配。');
  return result;
}
async function exists(p) {
  try { await lstat(p); return true; }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}
async function profileAt(file) {
  const p = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const base = dirname(file);
  ensure(p && typeof p === 'object' && !Array.isArray(p), 'Profile 格式无效。');
  const root = await physical(base, p.sourceRoot, true);
  ensure(Array.isArray(p.files) && p.files.length > 0 && p.files.length <= 1000, '请选择 1–1000 个源码文件。');
  const files = [];
  for (const f of p.files) {
    ensure(local(f) && !isAbsolute(f) && !f.includes('\\') && !f.split('/').some(s => !s || s.startsWith('.')) &&
      /\.(?:py|html|sql|css|js|jsx|ts|tsx|vue|json|txt|jinja|jinja2)$/i.test(f) &&
      !/(?:^|\/)(?:secrets?|credentials?|private[-_]?key|passwords?)(?:[._-]|$)/i.test(f), '不支持的源码路径。');
    const path = await physical(root, f, false);
    ensure(inside(root, path) && relative(root, path).split(sep).join('/') === f, '源码路径越界或包含链接。');
    files.push(f);
  }
  ensure(new Set(files).size === files.length && files.includes(p.entry) && p.entry.endsWith('.py'), '入口须为已选 Python 文件。');
  ensure(typeof p.factory === 'string' && /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*:[A-Za-z_]\w*$/.test(p.factory), '工厂须为 module:callable。');
  const out = {sourceRoot: root, files, entry: p.entry, factory: p.factory};
  if(p.watch){
    ensure(Array.isArray(p.watch)&&p.watch.length<=8&&p.watch.every(s=>['table','key','field'].every(k=>/^[A-Za-z_]\w{0,63}$/.test(s?.[k]||''))&&
      (s.enum==null||Array.isArray(s.enum)&&s.enum.every(v=>typeof v==='string'&&v.length<=32))),'Invalid database watch fields');
    out.watch=p.watch;
  }
  if (p.schema != null) { ensure(files.includes(p.schema) && p.schema.endsWith('.sql'), 'schema 须为已选 SQL 文件。'); out.schema = p.schema; }
  if (p.factoryRoot != null) out.factoryRoot = await physical(base, p.factoryRoot, true);
  if (p.pythonPaths != null) {
    ensure(Array.isArray(p.pythonPaths) && p.pythonPaths.length <= 30, 'pythonPaths 格式无效。');
    out.pythonPaths = await Promise.all(p.pythonPaths.map(x => physical(base, x, true)));
  }
  if (p.pythonExe != null) {
    const exe = await physical(base, p.pythonExe, false);
    const invocation = resolve(base, p.pythonExe);
    ensure(/^python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(basename(invocation)) &&
      /^python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(basename(exe)), 'pythonExe 须为本机 Python 解释器。');
    // Preserve the virtual environment's executable symlink on POSIX.
    out.pythonExe = invocation;
  }
  return {worker: out, name: typeof p.name === 'string' ? p.name : null};
}
async function main() {
  const {positionals, values} = parseArgs({allowPositionals: true, options: {
    'api-origin': {type: 'string'}, mount: {type: 'string', default: 'root'}, help: {type: 'boolean'}
  }});
  if (values.help) { console.log(usage); return; }
  const [slug, frontend, entry, profile] = positionals;
  ensure(positionals.length === 4 && slug && frontend && entry && profile && values['api-origin'], usage);
  ensure(/^[a-z][a-z0-9-]{0,49}$/.test(slug) && !['react', 'vue'].includes(slug), '工程名无效或属于内置工程。');
  let origin;
  try { origin = new URL(values['api-origin']); } catch { throw Error('API origin 无效。'); }
  ensure(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) &&
    !origin.username && !origin.password && origin.pathname === '/' && !origin.search && !origin.hash,
    'API origin 须为本机 HTTP 地址，不含路径或凭据。');
  ensure(/^[a-zA-Z][\w-]{0,80}$/.test(values.mount), '挂载点须为元素 id。');
  const front = await physical(process.cwd(), frontend, true);
  ensure(local(entry) && !isAbsolute(entry) && !entry.split(/[\\\\/]/).some(s => s === '..' || s === '.'),
    '入口须为前端目录内的相对路径。');
  const frontEntry = await physical(front, entry, false);
  ensure(inside(front, frontEntry) && /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(frontEntry), '前端入口无效。');
  const file = await physical(process.cwd(), profile, false);
  const {worker, name} = await profileAt(file);
  ensure(!name || (name.length <= 60 && !/[\r\n\0]/.test(name)), '工程名称最长 60 字符。');
  const label = name || slug;
  await mkdir(work, {recursive: true});
  ensure(!(await lstat(work)).isSymbolicLink() && await realpath(work) === work, '工作目录不能为链接。');
  const target = join(work, 'live-' + slug);
  ensure(!(await exists(target)), '工程目录已存在，请选择新名称。');
  const temp = await mkdtemp(join(tmpdir(), 'glassbox-register-'));
  const bundle = join(temp, 'app.glassbox.json');
  let created = false;
  const written = [];
  try {
    try {
      await exec(process.execPath, [join(repo, 'integrations/pack.mjs'), front, relative(front, frontEntry), bundle,
        '--mount=' + values.mount, '--name=' + label], {cwd: repo, maxBuffer: 2_000_000});
    } catch { throw Error('前端打包失败，请单独运行 pack.mjs 检查项目和依赖。'); }
    const app = JSON.parse(await readFile(bundle, 'utf8'));
    app.apiOrigins = [origin.origin];
    await mkdir(target); created = true;
    for (const [file, value] of [['app.json', app], ['worker.json', worker],
      ['registered.json', {slug, registeredAt: new Date().toISOString()}]]) {
      const path = join(target, file);
      await writeFile(path, JSON.stringify(value), {flag: 'wx'});
      written.push(path);
    }
    console.log('已注册本机工程 ' + slug + '。');
  } catch (e) {
    if (created) {
      for (const path of written.reverse()) await unlink(path).catch(() => {});
      await rmdir(target).catch(() => {});
    }
    throw e;
  } finally {
    await unlink(bundle).catch(() => {});
    await rmdir(temp).catch(() => {});
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
