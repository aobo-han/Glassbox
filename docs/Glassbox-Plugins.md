# 在自己的项目里读代码

选一个你想弄明白的功能，带着一个具体问题打开工程。比如：“这个函数返回了 0，为什么调用它的地方反而走到了失败分支？”

## VS Code

1. 下载 [Glassbox-Code.vsix](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-Code.vsix)，不用解压。在 VS Code 左侧打开「扩展」，点顶部 **⋯ → 从 VSIX 安装…**，选择下载的文件。英文界面是 [Install from VSIX…](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace#_install-from-a-vsix)。
2. 用「文件 → 打开文件夹」打开自己的工程。打开 C/C++ 文件，把光标放进函数或选中几行，右键 **用 Glassbox 讲解**。
3. 点侧栏里的步骤定位到源码。点「查看」打开候选定义，核对参数和返回值，再点「← 返回」回到原来的调用行或选区。想知道改动可能影响谁，展开「谁可能用到它」。

勾选「跟随光标」后，光标停稳就会更新本机讲解。写问题或切到练习时会暂停跟随。同一份源码下可返回最近十次跳转的位置。源码改变后，点「读取光标位置」重新开始。

[查看侧栏截图](panel-explain.png) · [用体验包里的 C++ 示例试读](../README.md#用一个例子试试)

### 想继续追问时

展开「问助手或复制代码材料」，先看「查看将分享的代码」。选区按整行计算，长段落和部分敏感行可能省略。确认后可以复制到其他助手，或选用 [VS Code 提供的聊天模型](https://code.visualstudio.com/api/extension-guides/ai/language-model)。发送时会附上预览中的文件名、代码和问题；继续追问会带上最近四轮问答。跟随光标不会自动发送代码。

受限工作区只看当前文件，禁用模型发送。没有右键入口时，检查右下角的语言是否为 C 或 C++。插件适用于 VS Code 桌面版 1.96 及以上的本地文件。

## 命令行

用 Node.js 24 安装 [CLI 包](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/glassbox-research-0.3.0.tgz)。在下载目录执行一次：

```sh
npm install -g ./glassbox-research-0.3.0.tgz
```

例如，在[体验包](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-0.3.0.zip)的 `example` 目录里，下面三条命令分别从入口、指定行和函数名开始：

```sh
glassbox explain
glassbox explain grade.hpp:3
glassbox explain . grade
```

换到自己的工程目录后，可以直接把输出中的 `文件:行号` 传给下一条命令。同名函数会列出候选位置。加 `--json` 可获取结构化步骤。

VS Code 和 CLI 都根据源码推断调用关系。遇到重载、宏、指针或动态调用，要对照实参、定义和实际运行结果核实。

## 在桌面助手里读代码

以下说明对应 [v0.2.0 已发布的桌面插件](https://github.com/aobo-han/Glassbox/releases/tag/v0.2.0)。打开自己的项目后，可以直接问：“从这个功能的入口开始，沿着一次输入找到决定结果的判断。给出文件和行号，我想自己核对。”

### DeepSeek Harness

在「插件 → 添加插件」粘贴 [Harness 插件](https://github.com/aobo-han/Glassbox/releases/download/v0.2.0/dsh-plugin-glassbox-0.2.0.tgz) 的下载链接或本地完整路径，点「安装 → 立即启用」。打开项目会话，预览本地 C/C++ 文件，在顶部点「讲解」。检查草稿后发送。要缩小范围，在草稿里补上行号，插件无法获取编辑器选区。[详细说明](../plugins/harness/README.md)

### Codex

完整解压 [Codex 插件](https://github.com/aobo-han/Glassbox/releases/download/v0.2.0/Glassbox-Codex.zip)，保留解压目录。双击「安装 Codex 插件.html」，点「在 Codex 中查看插件」，在应用内安装。没有跳转时按安装页的本地市场说明操作，保留隐藏的 `.agents` 文件夹。

回到自己的项目，新建本地对话，输入 `@` 并搜索 **Glassbox**。要看指定文件，可以附上文件或说明相对路径与行号。

[Codex 插件目录](https://developers.openai.com/plugins/build/plugins) · [本地插件链接](https://learn.chatgpt.com/docs/app/commands) · [离线阅读与单项目技能](Glassbox-Defense.md)

## 从源码验证

按 [README](../README.md#从源码构建和验证) 安装依赖并构建。两个桌面助手的技能由 `integrations/defense/glassbox/SKILL.md` 生成，运行 `npm run build:plugins` 同步。

- `npm run test:plugins`：检查本机讲解、Harness 菜单、离线侧栏和模拟模型交互。
- `npm run verify:cli`：在临时目录安装 CLI 包，检查跨文件定位和边界条件。
- `node checks/plugins/vscode.mjs`：在 Windows 临时环境安装 VSIX。VS Code 1.151+ 还会在隐藏的扩展宿主中核对选区和命令。
- `node checks/plugins/codex.mjs`：在隔离配置中用本机 Codex 安装、读取示例、卸载。可传入 ZIP 解压目录核对发布包。
