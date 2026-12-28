# Glassbox

从一次操作或一组输入出发，看懂自己的代码。找到决定结果的那几行，先猜改一个条件会发生什么，再用实际结果核对。

**[下载 C / C++ 答辩体验版](https://github.com/aobo-han/Glassbox/releases/download/v0.1.0/Glassbox-Defense.zip)** · [Release](https://github.com/aobo-han/Glassbox/releases/tag/v0.1.0) · [安装与练习说明](docs/Glassbox-Defense.md)

## 明天要答辩，今晚从哪开始？

解压 ZIP，双击 **Glassbox.html**，点「打开项目文件夹」。初始页面是成绩判断示例，选完自己的工程后会切换到实际源码。阅读页可离线使用，无需安装 Node.js，也不会上传或执行你的程序。

1. 在左侧点 `main`，拿一组输入顺着右边的判断、循环和调用往下看。
2. 选一个说不清楚的地方。点行号能从这一行开始练习，点同名候选可以查看定义。
3. 点「预览答辩练习」，检查并编辑要分享的材料，再复制到你用的助手里。

也可把包里的 `.agents/skills/glassbox` 复制到项目根目录下的同一路径，打开项目，新建对话：

| 工具 | 输入 |
| --- | --- |
| DeepSeek Harness | `/glassbox 从 main 开始，拿一组输入带我看懂。然后每次只问一道题，等我回答。` |
| Codex | `$glassbox 从 main 开始，拿一组输入带我看懂。然后每次只问一道题，等我回答。` |

比如在成绩判断示例里，输入 59 和 60，结果为什么不同？如果输入 101，程序会在哪一行返回？试着指着条件说明理由，再换一组输入验证。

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
npm run build:defense
npm run verify:defense
npm run test:features
npm run test:self
npm run verify:features
npm test
```

输出在 `dist/Glassbox-Defense.zip`。研究用的第三方工程检出、数据库、模型对话记录及本机缓存不随仓库分发。专项全栈测试依赖额外准备的工程与数据库。

## 许可证

Glassbox 采用 [MIT](LICENSE)。第三方材料各自适用原许可证：[Acorn](studio/importer/acorn-LICENSE.txt)、[Vue Devtools](integrations/vue/DEVTOOLS-LICENSE.txt)、[跳跃游戏示例](lab/upstream/LICENSE)。

