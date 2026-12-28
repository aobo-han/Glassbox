# Glassbox

**AI 帮助你创造，Glassbox 帮助你理解自己的创造。**

Glassbox 帮你看懂自己和团队写出来的代码，包括由 AI 实现的部分。你可以从熟悉的功能开始，不必先知道它写在哪个文件里。

比如，点「保存」后页面上的数字变了。这个数字存到哪里了？关掉再打开，程序从哪里把它读回来？沿着这两次操作回到源码，你就能分清哪段代码更新了界面，哪段代码负责保存和读取。

## 日常读代码

目前可以用 VS Code 或命令行阅读本地 C/C++ 项目。两者都能定位函数、判断和可能的调用关系，不需要配置模型，也不会编译或运行你的程序。

- **[VS Code 插件](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-Code.vsix)**：在「扩展 → ⋯ → 从 VSIX 安装」中选择下载的文件。打开工程，把光标放进函数，右键「用 Glassbox 讲解」。点「查看」读被调用的函数，再点「← 返回」看调用处怎样使用结果。
- **[命令行工具](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/glassbox-research-0.3.0.tgz)**：安装 Node.js 24 后，在下载目录运行 `npm install -g ./glassbox-research-0.3.0.tgz`。进入项目目录，运行 `glassbox explain` 从入口开始，或用 `glassbox explain 文件名:行号` 定位到具体代码。

### 用一个例子试试

解压 [v0.3.0 体验包](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-0.3.0.zip)，打开 `example` 文件夹。把 `main.cpp` 里的分数从 59 改成 60，`main` 的返回值会怎么变？

1. 从 `main.cpp:5` 的 `grade(score)` 进入 `grade.hpp`，找出决定是否及格的那一行。
2. 回到 `main.cpp:6`，看调用者怎样使用 `grade` 的返回值。两个函数返回的数字分别代表什么？
3. 如果分数是 `-1` 呢？先沿着这两处代码推一遍，再用自己的运行结果核对。

在终端里也可以从 `example` 目录运行 `glassbox explain grade.hpp:3`。源码分析给出的是推断，实际执行了哪条路径需要运行验证。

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

安装包输出到 `dist/`。只构建 VS Code 插件可以用 `npm run build:vscode`。[插件安装验证](docs/Glassbox-Plugins.md#从源码验证)

也可以直接运行 `node cli.mjs explain ./项目目录`。用 `node cli.mjs features ./项目目录` 查看功能目录，或用 `node cli.mjs self contrast` 查看 Glassbox 自身的一次对照实验。工作台内的「问 Codex」需要已登录的 Codex CLI。

</details>

## 许可证

Glassbox 采用 [MIT](LICENSE)。第三方材料各自适用原许可证：[Acorn](studio/importer/acorn-LICENSE.txt)、[Vue Devtools](integrations/vue/DEVTOOLS-LICENSE.txt)、[跳跃游戏示例](lab/upstream/LICENSE)。

