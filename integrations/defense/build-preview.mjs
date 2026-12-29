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
const start=`Glassbox ${version} · 面向 AI 时代开发者的证据优先空间调试台

完整解压后，任选下面一种方式，30 秒即可上手体验（支持自己的任意本地项目，也内置了 example 示例）：

一、VS Code 扩展（推荐主入口，需要 VS Code 1.96+）
  1. 在 VS Code 左侧「扩展」右上角点 ⋯ →「从 VSIX 安装…」→ 选择 Glassbox-Code.vsix。
  2. 打开你的项目（或本包里的 example 文件夹），活动栏点 Glassbox 图标：
     - 点击任意功能在主编辑区打开无界画布，点卡片 file:line 直接中右分屏高亮源码；
     - 读代码时直接点函数上方的 Glassbox CodeLens，或在任意代码行按 Alt+G 秒定位到画布；
     - 点左下角状态栏 Glassbox 或标题栏插头图标（Ctrl+Alt+Shift+G）可一键接入本机 Codex / Claude Code / Cursor，或在独立浏览器打开同步画布；
     - 画布支持方向键游走卡片、Enter 展开源码、O 跳回编辑器、C 发给 AI 对话、⌘K 命令面板（Shift+Enter 叠放多条功能对比共用链路）、? 查看全部快捷键。

二、命令行 + 一键接入 AI Agent（需要 Node.js 24+）
  在解压目录打开终端，安装本地 CLI：
    npm install -g ./${cli}

  常用命令（与 VS Code 自动共享同一个本机 Hub，实时同步焦点与实测轨迹）：
    glassbox setup .          一键探测并接入本机 Codex / Claude Code / Cursor（自动备份原配置，可加 --dry-run 预览）
    glassbox open .           后台启动或复用本机 Hub，立即在浏览器打开无界画布且不阻塞终端
    glassbox explore .        终端连续探索（按 g 一键推到画布，按 c 跳回 VS Code，? 看帮助，q 退出）
    glassbox status .         查看本机 Hub 状态、当前焦点与 MCP 配置
    glassbox stop .           优雅关闭后台 Hub

三、用内置 C++ 示例快速体验（example/）
  问题：输入 60 和 -1，「成绩判定」明明不同，为什么程序的退出码都是 0？
  - 用 VS Code 打开 example 文件夹，或在终端进入 example 目录运行 glassbox explore：
    1. 定位 main → 进入 grade(score)（grade.hpp），对照 59、60、-1 三个值；
    2. 如本机装有 g++，在终端输入 x（或在画布节点点「对照实验」），先用 59 和 60、再改 60 和 -1 实测退出码与输出差异。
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
