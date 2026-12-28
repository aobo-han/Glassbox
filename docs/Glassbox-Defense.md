# 离线阅读自己的 C/C++ 项目

解压 [Glassbox-Defense.zip](https://github.com/aobo-han/Glassbox/releases/download/v0.2.0/Glassbox-Defense.zip)，双击 `Glassbox.html` 即可在本机看代码。也可以把包里的技能放进项目，在桌面助手中追问。

## 先看代码

1. 用 Chrome 或 Edge 打开 `Glassbox.html`。首页是示例，点「打开项目文件夹」换成自己的工程。也能用「选择文件」一起选中源文件和头文件。
2. 从 `main` 开始，点右侧的输入、判断或调用，核对高亮行。点「查看」打开同名候选函数，点「完整文件」查看上下文。
3. 想问助手时，点行号选定位置，在下方写下问题。打开预览，检查内容并删去不想分享的部分，再复制到助手的对话框。

阅读页不联网、不保存源码、不运行目标程序。只在重新选择文件后读取新版本。自动过滤会跳过部分敏感行、注释和过长的行，不能识别所有隐私内容。复制的是预览框里的文字。

## 在桌面助手中查看同一份代码

把包里的 `.agents/skills/glassbox` 复制到**项目根目录**下的同一路径。已有 `.agents` 时只合并这一项。根目录一般是含 `.git` 的目录；无 Git 时直接在放置 `.agents` 的目录开启会话。不要把整个解压目录当成自己的代码项目。

| 客户端 | 可直接发送 |
|---|---|
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/tool-skill/README.zh.md) | `/glassbox 从 main 开始，选一组输入，带我看关键变量怎样变化。请标出文件和行号。` |
| [Codex](https://learn.chatgpt.com/docs/build-skills) | `$glassbox 这个函数的返回值在哪里被用到？带我回到调用处，看看它影响了哪个判断。` |

没显示时，检查项目中是否存在 `.agents/skills/glassbox/SKILL.md`，在项目根重开会话。也可以直接让助手读取该文件。[Harness 的项目目录约定](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.zh.md)与 Codex 都支持这一路径。删除这次复制的 `glassbox` 文件夹即可卸载。

助手沿用当前客户端的模型与访问权限。装有 Node.js 18+ 时，Skill 可以在当前目录运行以下只读工具。没有 Node.js 时，它会改用宿主的文件阅读能力。

```sh
node .agents/skills/glassbox/scripts/read.mjs
node .agents/skills/glassbox/scripts/read.mjs main
```

看懂一组输入后，可以换一个条件核对自己的理解。比如第一次输入就无效，哪个变量不会更新？先做个判断，再找出代码里的依据。

## 能定位到哪里

读取 C/C++ 源文件、常见头文件和内联实现，优先 UTF-8，无法解码时尝试 GB18030。跳过隐藏目录、依赖及常见构建目录；上限 1,500 个源码文件、12 MiB，单文件须小于 3 MiB。大型工程可先选一个子目录。

索引从源码找函数、直接调用、常见输入输出和判断位置，不解析完整的编译配置、模板实例化、宏展开、重载决议、函数指针或动态分派。候选可能遗漏或不属于当前构建。重名时按 ID 查；没有识别出函数时按文件看。预览最多取 192 行，缺上下文时先缩小范围。实际运行结果需要自己验证。

## 从源码打包

在仓库根目录用 Node.js 24 和 Python 3 执行。打包使用 integrations 已锁定版本的 esbuild。Python 在 Windows 上使用 `python`，其他平台用 `python3`。

```sh
npm ci --prefix integrations
npm run build:defense
```

输出 `dist/Glassbox-Defense.zip` 和可直接打开的 `dist/Glassbox/Glassbox.html`。打包器只收录离线页、START.txt、SKILL.md 和独立的 read.mjs。发布附件只需 ZIP。

- `npm run test:features` 检查索引、引用和提问范围；`npm run verify:features` 检查原工作台。
- `npm run verify:defense` 从 ZIP 解压到临时目录，检查只读脚本和断网浏览器交互。浏览器检查沿用仓库的 Playwright 与 Chromium 环境，可用 `PLAYWRIGHT_MODULE` 和 `BROWSER_EXE` 指定本机安装路径。
- 本轮在 Windows 使用 DeepSeek Harness 0.4.0-rc.1 的官方 Skill 注册和文件发现组件核对了加载内容，使用 Codex CLI 0.180.0-alpha.5.1 的 `skills/list` 确认项目技能已启用。未在两个客户端分别调用在线模型。
