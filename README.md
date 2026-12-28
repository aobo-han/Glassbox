# Glassbox

**AI 帮助你创造，Glassbox 帮助你理解自己的创造。**

Glassbox 帮你看懂自己和团队写出来的代码，包括由 AI 实现的部分。你可以从熟悉的功能开始，不必先知道它写在哪个文件里。

比如，点「保存」后页面上的数字变了。这个数字存到哪里了？关掉再打开，程序从哪里把它读回来？沿着这两次操作回到源码，你就能分清哪段代码更新了界面，哪段代码负责保存和读取。

## 从一个功能开始

**0.5.0 是本地预览版，尚未发布。** 在源码仓库根目录用 Node.js 24 运行 `node cli.mjs explore .` 即可试用。也可以[安装 VS Code 插件或 CLI](docs/Glassbox-Plugins.md#安装本地预览版)，或[在 Codex 和 DeepSeek Harness 里探索](docs/Glassbox-Plugins.md#在桌面助手里读代码)。

- **VS Code**：打开受信任的本地工程文件夹，点活动栏的 Glassbox。可以直接描述现象，点「查找依据」；也可以搜索功能、函数或文件。展开「查看结构」核对哪些地方可能共用同一段代码。
- **终端**：安装后在工程目录输入 `glassbox`。输入 `/关键词` 搜索，输入编号打开，直接输入问题。用 `b` 返回、`s` 看结构、`x` 选实验、`?` 看帮助、`q` 退出。
- **Codex 和 DeepSeek Harness**：在项目对话中选择 Glassbox，直接说出你看到的现象。可以让它找出写入和读回的位置，或说「继续上次探索，告诉我哪些证据仍适用」。两款助手需要本地工具权限才能调用随包提供的引擎。

VS Code 和 CLI 默认在本机查找，无需模型。目录能识别部分 JavaScript 事件、接口和 C/C++ 函数，其他源码可按文件查看。C/C++ 还可右键「用 Glassbox 讲解」或运行 `glassbox explain 文件:行号`，沿判断和候选调用往下读。

### 用一个例子试试

在 Glassbox 仓库里直接问“我刚刚明明翻到第三步，为什么下次打开又回到第二步了？”：

1. 从候选「保存探索」查起。找不到时可补充按钮文字或输入 `/保存探索`。线索来自当前项目的源码，还不能说明刚才那次保存是否成功。
2. 追问「存到哪里」「重开从哪里读回」，在 [studio/records.js](studio/records.js) 对照写入和读取。可以先预测只切换位置、不再次保存的结果，再做验证。
3. 点「保存进度」或输入 `w`，每次新增一条。打开「探索记录」或输入 `l` 按问题筛选。同一用户在同一台电脑打开同一个项目目录，四个入口共享历史。下次点「继续上次探索」、输入 `r` 或请助手打开记录。改版后旧结果单独标记，涉及的源码变化时需复验。

想核对预测，展开「验证预测」或输入 `v`，查看范围并确认后才运行。支持在原工程运行识别到的全部 `node:test` 测试，或用 GCC 在临时目录编译一个 C/C++ 入口源文件及其头文件，对比两组标准输入。临时目录不是安全沙箱，只运行可信项目。[验证示例和记录管理](docs/Glassbox-Plugins.md#验证预测)

### 自己改变一个条件

例如，刷新后页面还会显示刚才的选择吗？选中一个写入浏览器存储的按钮后，在 VS Code 选「实验方式」，在 CLI 输入 `x`，或请 Codex、DeepSeek Harness「根据这个问题设计一个对照实验」。先看 Glassbox 找到的写入位置和存储键，给出预测并确认后，才会在隔离页面里尝试保留或移除这个键，再刷新对比。结果无法复现时会说明原因。

在读入单个整数的 C/C++ 程序中，也能从简单的条件判断选择一对输入。两组值均可改动。运行后可追问「这次输出和退出码分别是多少？」；换到别的功能时，旧实测不会作为新功能的证据。[实验范围和限制](docs/Glassbox-Plugins.md#对照实验)

### 已发布的旧版

GitHub 上的 [v0.3.0 插件](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-Code.vsix)、[v0.3.0 CLI](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/glassbox-research-0.3.0.tgz) 和 [v0.3.0 体验包](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-0.3.0.zip) 可用于 C/C++ 静态阅读，不包含上述新版连续探索、验证和共享进度。

[插件使用说明](docs/Glassbox-Plugins.md) · [离线阅读页](docs/Glassbox-Defense.md) · [版本与下载](https://github.com/aobo-han/Glassbox/releases)

## 从操作回看代码

本地工作台提供了一些可以实际操作的示例。比如在「拾页」里记一次阅读进度，分别看页面显示和本地存储发生了什么变化，再重开页面，核对读回的值。

在仓库根目录用 Node.js 24 运行 `node server.mjs`，打开 [本机工作台](http://127.0.0.1:43191/)。Windows 也可双击 `Start.cmd` 或 `Open-Features.cmd`。工作台的运行回看和对照实验限于已接入的项目；导入源码不会自动生成运行记录。

## 从源码构建和验证

<details>
<summary>开发环境、打包和检查命令</summary>

在 Git 检出的仓库根目录运行。需要 Node.js 24 和 Python 3。打包时 Windows 使用 `python`，其他系统使用 `python3`。线程池示例需要 `python` 命令。

```sh
npm ci
npx playwright-core install chromium
npm ci --prefix integrations
npm ci --prefix plugins/vscode --ignore-scripts
npm run build:preview
npm run build:desktop
npm run verify:preview
npm run verify:cli
npm run verify:desktop
npm run verify:cross
npm run test:plugins
npm run build:defense
npm run verify:defense
npm run test:features
npm run test:self
npm run verify:features
npm test
```

安装包输出到 `dist/`。`build:preview` 构建 VSIX、CLI、体验包与 SHA256 清单，并检查内容。`build:desktop` 构建 Codex ZIP、Harness TGZ 和各自的校验摘要。单独构建 VS Code 插件可用 `npm run build:vscode`；原来的 `npm run build:plugins` 会构建 VS Code 和两款桌面助手。四端回归 `verify:cross` 需要 Chromium 和 g++。[插件安装验证](docs/Glassbox-Plugins.md#从源码验证)

直接阅读另一个工程可运行 `node cli.mjs explore ./项目目录`。在支持的前后端工程中按 `f`，或在 VS Code 功能目录点「连续观察…」，[从页面操作跟到请求、后端和 SQLite 或 MySQL](docs/Glassbox-Plugins.md#连续观察从页面到数据库)。用 `node cli.mjs features .` 列出当前工程的功能；省略路径会展示内置示例「拾页」。`node cli.mjs self contrast` 用 Glassbox 自身的记录做一次对照实验。工作台内的「问 Codex」需要已登录的 Codex CLI。

</details>

## 许可证

Glassbox 采用 [MIT](LICENSE)。第三方材料各自适用原许可证：[Acorn](studio/importer/acorn-LICENSE.txt)、[Vue Devtools](integrations/vue/DEVTOOLS-LICENSE.txt)、[跳跃游戏示例](lab/upstream/LICENSE)。

