// Prepare the pinned upstream project using the generic local installer.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir, readFile, writeFile, copyFile, access} from 'node:fs/promises';
import {dirname, resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const exec = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const work = join(repo, '.workbench');
const source = join(work, 'third-live-taskflow');
const ui = join(work, 'third-live-taskflow-ui');
const profile = join(work, 'third-live-taskflow-profile.json');
const revision = '976432e743a7cc2c706a9e54fccb1a12df6bf554';
async function exists(p) { try { await access(p); return true; } catch { return false; } }
async function main() {
  await mkdir(work, {recursive: true});
  if (await exists(ui) || await exists(profile) || await exists(join(work, 'live-taskflow')))
    throw Error('TaskFlow staging or registration already exists; inspect it before removing it.');
  if (!await exists(source)) {
    await exec('git', ['clone', '--no-checkout', 'https://github.com/KK-Dev0/TaskFlow.git', source]);
    await exec('git', ['-C', source, 'checkout', '--detach', revision]);
  }
  const head = (await exec('git', ['-C', source, 'rev-parse', 'HEAD'])).stdout.trim();
  const dirty = (await exec('git', ['-C', source, 'status', '--porcelain'])).stdout.trim();
  if (head !== revision || dirty) throw Error('The TaskFlow checkout must be clean and pinned.');
  const template = await readFile(join(source, 'templates/app.html'), 'utf8');
  const body = template.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1];
  if (!body) throw Error('TaskFlow body not found.');
  const markup = body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replaceAll('{{ csrf_token }}', 'taskflow-local-demo');
  await mkdir(ui);
  for (const name of ['app.js', 'timer.js', 'style.css'])
    await copyFile(join(source, 'static', name), join(ui, name));
  // The upstream HTML is rendered before its original scripts run. An opaque
  // iframe cannot use persistent storage, so provide a per-frame fallback.
  const bridge = [
    "import './style.css';",
    "try { localStorage.getItem('probe'); } catch {",
    "  const store = new Map();",
    "  Object.defineProperty(window, 'localStorage', {value: {",
    "    getItem: k => store.has(k) ? store.get(k) : null,",
    "    setItem: (k,v) => store.set(k,String(v)), removeItem: k => store.delete(k),",
    "    clear: () => store.clear() }});",
    "}",
    "document.head.insertAdjacentHTML('beforeend', '<meta name=\"csrf-token\" content=\"taskflow-local-demo\">');",
    "document.getElementById('root').innerHTML = " + JSON.stringify(markup) + ";",
    "document.addEventListener('submit', e => { if (e.target.matches('form[action=\"/logout\"]')) e.preventDefault(); });",
    "import('./timer.js').then(() => import('./app.js'));",
  ].join('\n');
  await writeFile(join(ui, 'bridge.js'), bridge, {flag: 'wx'});
  await writeFile(profile, JSON.stringify({
    name: 'TaskFlow',
    sourceRoot: './third-live-taskflow',
    files: ['app.py', 'api.py', 'auth.py', 'db.py', 'ai_agent.py', 'nlp.py', 'planner.py', 'util.py'],
    entry: 'app.py',
    factory: 'adapter:create_app',
    factoryRoot: '../integrations/live/third-taskflow',
  }, null, 2), {flag: 'wx'});
  const result = await exec(process.execPath, [join(repo, 'integrations/live/register.mjs'),
    'taskflow', ui, 'bridge.js', profile, '--api-origin=http://localhost:5000'], {cwd: repo});
  process.stdout.write(result.stdout);
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
