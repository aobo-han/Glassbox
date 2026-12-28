# Glassbox

从一次操作或一组输入出发，看懂自己的代码。找到决定结果的那几行，先猜改一个条件会发生什么，再用实际结果核对。

**[下载 v0.3.0](https://github.com/aobo-han/Glassbox/releases/tag/v0.3.0)** · [VS Code 插件](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-Code.vsix) · [CLI 安装包](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/glassbox-research-0.3.0.tgz) · [合并体验包（含 C++ 示例）](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-0.3.0.zip)

## 日常读代码

在 VS Code 里点一行，或在终端输入一个位置。两个入口用同一套本机分析解释 C/C++，不编译、不执行项目。先看改变结果的判断，再决定要不要追进另一个函数。

**VS Code 桌面版**：安装 0.3.0 的 `Glassbox-Code.vsix`，右键「用 Glassbox 讲解」。勾选「跟随光标」后，停在一行就能看对应步骤。点「查看」打开候选定义，点「← 返回」回到调用行或原来选中的几行。[查看操作截图](docs/Glassbox-Plugins.md)

**CLI**：装好 Node.js 24 后，用 `npm install -g ./glassbox-research-0.3.0.tgz` 安装本地包。在自己的工程目录中运行：

```sh
glassbox explain
glassbox explain src/main.cpp:42
glassbox explain . calculate
```

不给位置时从唯一的 `main` 开始。按行号看当前函数时，输出里会给出调用者或候选定义的 `文件:行号`，可以直接传给下一次讲解。同名时会列出候选位置。已有源码仓库也可以直接运行 `node cli.mjs explain ./项目目录 src/main.cpp:42`，加 `--json` 获取结构化步骤。

从源码构建 0.3.0 的两个包：在仓库根目录运行 `npm ci --prefix integrations`、`npm ci --prefix plugins/vscode --ignore-scripts`、`npm run build:vscode` 和 `npm run build:cli`，在 `dist/` 里取对应文件。CLI 打包需要 Git 检出。

## 明天要答辩，今晚从哪开始？

挑你看 C / C++ 代码时用的那个窗口，**只装一份，不用终端**。VS Code 使用 v0.3.0，两个桌面助手和离线版仍从 [v0.2.0](https://github.com/aobo-han/Glassbox/releases/tag/v0.2.0) 下载。

| 平时用什么 | 点这里下载 | 怎么开始 |
| --- | --- | --- |
| VS Code 桌面版 | [Glassbox-Code.vsix](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-Code.vsix) | 扩展 → ⋯ → 从 VSIX 安装。把光标放在函数里或选中几行，右键 **用 Glassbox 讲解**。 |
| DeepSeek Harness | [dsh-plugin-glassbox-0.2.0.tgz](https://github.com/aobo-han/Glassbox/releases/download/v0.2.0/dsh-plugin-glassbox-0.2.0.tgz) | 插件 → 添加插件，粘贴包的完整路径或下载链接。启用后，在输入框旁点 **答辩**。 |
| Codex 桌面应用 | [Glassbox-Codex.zip](https://github.com/aobo-han/Glassbox/releases/download/v0.2.0/Glassbox-Codex.zip) | 完整解压，双击 **安装 Codex 插件.html**。安装后在自己的项目中新建对话，输入 `@` 选 Glassbox。 |
| 想先离线看一下 | [Glassbox-Defense.zip](https://github.com/aobo-han/Glassbox/releases/download/v0.2.0/Glassbox-Defense.zip) | 解压后双击 **Glassbox.html**，点击「打开项目文件夹」。[离线版说明](docs/Glassbox-Defense.md) |

先选一个你明天要演示的功能，从 `main` 找到决定结果的那几行。拿一组输入，自己讲一遍变量怎么变；再点「模拟答辩」，回答一道追问。最后用「一分钟复习」试着脱稿讲出来。

比如离线版的成绩判断示例：输入 59 和 60，结果为什么不同？输入 101，程序会在哪一行返回？试着指着条件说明理由，再换一组输入验证。

## 启动完整工作台

安装 Node.js 24，在仓库根目录运行 `node server.mjs`，打开 [本机工作台](http://127.0.0.1:43191/)。Windows 也可双击 `Start.cmd` 或 `Open-Features.cmd`。进入「功能目录」→「添加项目」选择本地源码。工作台内的「问 Codex」需要已登录的 Codex CLI。

- **功能目录**：查看 C/C++ 函数和 JavaScript 事件入口，按位置核对引用。静态关系不代表代码已经执行，也不能代替编译器解析重载、宏或动态调用。
- **运行回看**：在内置「拾页」记下阅读页数，对照页面显示和本地写入。再看一次重开时的数据从哪里来。
- **对照实验**：先给出预测，比较原版与副本的记录。外部全栈工程需另外安装对应依赖，仅运行你信任的工程。

命令行可独立使用：

```sh
node cli.mjs features
node cli.mjs features ./path/to/project main
node cli.mjs self contrast
```

## 从源码构建和验证

浏览器检查使用 Playwright Chromium；线程池示例需 Python 3（`python` 命令）。构建 ZIP 时，Windows 使用 `python`，其他系统使用 `python3`。

```sh
npm ci
npx playwright-core install chromium
npm ci --prefix integrations
npm ci --prefix plugins/vscode --ignore-scripts
npm run build:plugins
npm run build:cli
npm run verify:cli
npm run test:plugins
npm run build:defense
npm run verify:defense
npm run test:features
npm run test:self
npm run verify:features
npm test
```

安装包均输出到 `dist/`。[检查插件安装](docs/Glassbox-Plugins.md#从源码验证)。研究用的第三方工程检出、数据库、模型对话记录及本机缓存不随仓库分发。专项全栈测试依赖额外准备的工程与数据库。

## 许可证

Glassbox 采用 [MIT](LICENSE)。第三方材料各自适用原许可证：[Acorn](studio/importer/acorn-LICENSE.txt)、[Vue Devtools](integrations/vue/DEVTOOLS-LICENSE.txt)、[跳跃游戏示例](lab/upstream/LICENSE)。

