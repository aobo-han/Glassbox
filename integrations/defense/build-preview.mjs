import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const {name,version}=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const editor=JSON.parse(await readFile(join(root,'plugins/vscode/package.json'),'utf8'));
if(editor.version!==version)throw Error('请统一 VS Code 和 CLI 的版本号。');
const untracked=execFileSync('git',['ls-files','-z','--others','--exclude-standard','--','plugins/vscode',
  'integrations/defense/build-preview.mjs','checks/plugins/preview.mjs'],{cwd:root,encoding:'utf8',windowsHide:true})
  .split('\0').filter(file=>/\.(?:[cm]?js|html|svg)$/.test(file));
if(untracked.length)throw Error('预览版源码尚未纳入 Git，请先确认这些文件：\n'+untracked.join('\n'));

// Same-version artifacts may be left from a different checkout. Always build
// both entry points against this tree before assembling the preview.
await import('./build-cli.mjs');
await import('./build-vscode.mjs');
const cli=name+'-'+version+'.tgz';
const zip=join(root,'dist','Glassbox-'+version+'.zip');
const start=`输入 60 和 -1，「成绩判定」明明不同，为什么程序的退出码都是 0？

Glassbox ${version} 本地预览版。完整解压后，选一种方式打开 example 文件夹。

VS Code
在「扩展 → ⋯ → 从 VSIX 安装…」选择 Glassbox-Code.vsix。
打开 example 文件夹，点活动栏的 Glassbox，搜索「成绩判定」，打开 main。

命令行（Node.js 24 或更高版本）
在解压目录打开终端，依次运行：
  npm install -g ./${cli}
  cd example
  glassbox
进入后输入 /成绩判定，再输入编号打开 main。输入 b 返回，? 查看帮助，q 退出。

先看代码
找到 grade(score)，进入 grade.hpp，试着把 59、60、-1 代入两个判断。
返回 main.cpp，对照输出和最后一行。哪些值会让程序返回 0？

再验证预测（需要能在终端运行 g++）
在「验证预测」中选择「实验方式」，或在终端输入 x，查看从两个条件得到的边界建议。
先用 59 和 60，再改成 60 和 -1。先预测输出和退出码是否都不变，再确认运行。
在终端的边界实验中直接回车会采用建议，输入 /空 表示空输入；程序读到空行时按 59 处理。
核对每组的输出和退出码。点「保存进度」或输入 w，下次可继续查看。
`;
const main=String.raw`#include <iostream>
#include <sstream>
#include <string>
#include "grade.hpp"

int main() {
  std::string line;
  std::getline(std::cin, line);
  int score = 59;
  if (!line.empty() && !(std::istringstream(line) >> score)) return 2;
  int pass = grade(score);
  std::cout << "成绩判定 " << pass << '\n';
  return pass ? 0 : 1;
}
`;
const grade=`inline int grade(int score) {
  if (score < 0) return -1;
  if (score >= 60) return 1;
  return 0;
}
`;

// Check both artifacts before touching an existing preview. Fixed ZIP entry
// times make unchanged input packages produce the same preview on rebuild.
execFileSync(process.platform==='win32'?'python':'python3',['-c',`
import hashlib, io, json, sys, tarfile, zipfile
from pathlib import Path
data = json.load(sys.stdin.buffer)
vsix = Path('dist/Glassbox-Code.vsix')
cli = Path('dist') / data['cli']
with zipfile.ZipFile(vsix) as editor, tarfile.open(cli, 'r:gz') as package:
    for manifest in [editor.read('extension/package.json'), package.extractfile('package/package.json').read()]:
        if json.loads(manifest)['version'] != data['version']:
            raise ValueError('Rebuild the editor and CLI for version ' + data['version'])
buffer = io.BytesIO()
with zipfile.ZipFile(buffer, 'w') as archive:
    for file in [vsix, cli, Path('LICENSE')]:
        archive.writestr(zipfile.ZipInfo(file.name), file.read_bytes(), zipfile.ZIP_DEFLATED)
    for path, text in data['examples'].items():
        archive.writestr(zipfile.ZipInfo(path), text, zipfile.ZIP_DEFLATED)
preview = Path(sys.argv[1])
preview.write_bytes(buffer.getvalue())
preview.with_suffix('.sha256').write_bytes(''.join(
    hashlib.sha256(file.read_bytes()).hexdigest() + '  ' + file.name + '\\n'
    for file in (vsix, cli, preview)
).encode('utf-8'))
`,zip],{cwd:root,windowsHide:true,input:JSON.stringify({version,cli,examples:{
  'START.txt':start,'example/main.cpp':main,'example/grade.hpp':grade
}})});
await import('../../checks/plugins/preview.mjs');
console.log(zip);
