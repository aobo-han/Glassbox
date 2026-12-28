// Inspect the shipped bytes, not just the two version strings. No installation,
// browser or service is needed to repeat this check after a build.
import {execFileSync,spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const options={cwd:root,windowsHide:true,encoding:'utf8'};
const manifest=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const files=execFileSync('git',['ls-files','-z','--',...manifest.files,'README.md','LICENSE','package.json'],options)
  .split('\0').filter(Boolean);
const check=spawnSync(process.platform==='win32'?'python':'python3',['-I','-c',String.raw`
import hashlib, json, sys, tarfile, zipfile
from pathlib import Path

def check(ok, name):
    if not ok:
        raise ValueError('Preview mismatch: ' + str(name))

manifest = json.loads(Path('package.json').read_bytes())
version = manifest['version']
vsix = Path('dist/Glassbox-Code.vsix')
cli = Path('dist') / (manifest['name'] + '-' + version + '.tgz')
preview = Path('dist/Glassbox-' + version + '.zip')
checksums = ''.join(hashlib.sha256(p.read_bytes()).hexdigest() + '  ' + p.name + '\n'
                    for p in (vsix, cli, preview))
check(preview.with_suffix('.sha256').read_bytes() == checksums.encode(), 'SHA256')
with zipfile.ZipFile(preview) as z:
    expected = [vsix.name, cli.name, 'LICENSE', 'START.txt', 'example/main.cpp', 'example/grade.hpp']
    check(sorted(z.namelist()) == sorted(expected), 'preview files')
    for p in (vsix, cli, Path('LICENSE')):
        check(z.read(p.name) == p.read_bytes(), p)
    check(cli.name in z.read('START.txt').decode(), 'install command')
    check(b'grade.hpp' in z.read('example/main.cpp') and b'grade(' in z.read('example/grade.hpp'), 'C++ example')

with tarfile.open(cli, 'r:gz') as package:
    sources = json.load(sys.stdin.buffer)
    shipped = [p for p in package.getnames() if not p.startswith('package/node_modules/')]
    check(sorted(shipped) == sorted('package/' + p for p in sources), 'CLI source list')
    for name in sources:
        check(package.extractfile('package/' + name).read() == Path(name).read_bytes(), name)
    for name, dep in json.loads(Path('package-lock.json').read_bytes())['packages'].items():
        if dep.get('inBundle'):
            actual = json.loads(package.extractfile('package/' + name + '/package.json').read())
            check(actual['version'] == dep['version'], name)

with zipfile.ZipFile(vsix) as editor:
    desc = json.loads(editor.read('extension/package.json'))
    check(desc == json.loads(Path('plugins/vscode/package.json').read_bytes()), 'extension manifest')
    check(desc['version'] == version, 'extension version')
    for name in ['extension.cjs', 'catalog.mjs', 'observe-journey.mjs', 'observe-worker.mjs',
                 'workspace-reporter.mjs', 'observe-asgi.py', 'GlassboxAgent.java',
                 'observe-node-hook.cjs', 'observe-node-compile.cjs', 'playwright-core/package.json']:
        check(editor.read('extension/out/' + name) == (Path('plugins/vscode/out') / name).read_bytes(), name)
    check(editor.testzip() is None, 'VSIX integrity')
`],{...options,input:JSON.stringify(files),stdio:['pipe','inherit','inherit']});
if(check.error)throw check.error;
if(check.status!==0)throw Error('预览包校验失败，请检查上方不匹配项并重新构建。');
console.log('PASS Preview',manifest.version,'· VSIX 运行文件、CLI 源码和依赖、体验包及 SHA256');
