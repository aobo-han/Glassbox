import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const {name,version}=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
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
展开「验证预测」或在终端输入 v。先用 59 和 60，再用 60 和 -1。
输入留空时默认 59。先预测输出和退出码是否都不变，再确认运行。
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
import io, json, sys, tarfile, zipfile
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
Path(sys.argv[1]).write_bytes(buffer.getvalue())
`,zip],{cwd:root,windowsHide:true,input:JSON.stringify({version,cli,examples:{
  'START.txt':start,'example/main.cpp':main,'example/grade.hpp':grade
}})});
console.log(zip);
