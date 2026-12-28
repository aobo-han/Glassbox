# 用自己的代码练答辩

在 VS Code 看代码，下载 [v0.3.0](https://github.com/aobo-han/Glassbox/releases/tag/v0.3.0)。在 DeepSeek Harness 或 Codex 里练习，下载 [v0.2.0 桌面插件](https://github.com/aobo-han/Glassbox/releases/tag/v0.2.0)。**只装其中一份即可**，不用命令行，也不用往作业项目里复制文件。

## VS Code：选中几行就能练

1. 在电脑上下载 [Glassbox-Code.vsix](https://github.com/aobo-han/Glassbox/releases/download/v0.3.0/Glassbox-Code.vsix)，不用解压。打开 VS Code 左侧「扩展」，点顶部 **⋯ → 从 VSIX 安装…**，选刚才的文件。英文界面是 [Install from VSIX…](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace#_install-from-a-vsix)。
2. 用「文件 → 打开文件夹」打开自己的工程。打开 `.c` 或 `.cpp`，把光标放在函数里，右键 **用 Glassbox 讲解**。想看其中一个判断，就选中那几行再右键。也可以点编辑器右上角的书本图标。
3. 在侧栏点步骤回到源码。点「查看」跳到其他文件里的候选定义；打开「谁可能用到它」找调用处。修改源码或移动光标后，点「读取光标位置」开始新一轮。
4. 点 **模拟答辩**，先写下自己的回答，卡住再看提示。点 **一分钟复习**，按用途、例子、追问练一次口述。

**0.3.0 新增**（[构建说明](../README.md#日常读代码)）：勾选「跟随光标」，停稳后自动更新本机讲解，不会自动发送给模型。切到答辩或写下问题时会暂停跟随。点「← 返回」回到刚才的调用行或选区，恢复原问题和草稿。只在同一个项目快照中保留最近十次跳转，源码改变后需重新读取。

同一个成绩判断函数，先对照 59 和 60 的结果，再练「负数和 0 有什么区别」。下图来自 0.3.0 插件侧栏的离线测试，配色随 VS Code 主题而变。

| 讲解 | 模拟答辩 |
| --- | --- |
| ![对照分数和返回值](panel-explain.png) | ![一道边界判断题和提示](panel-practice.png) |

三种模式都可在本机使用。需要点评时，勾选「附上回答请助手点评」，展开「问助手或复制代码材料」和「查看将分享的代码」，再选择 [VS Code 提供的聊天模型](https://code.visualstudio.com/api/extension-guides/ai/language-model)。选择后会发送预览中的文件名、源码、练习要求和问题；同一次练习继续追问时会带上最近四轮对话。没配模型也可以点「复制材料」，粘贴到 Codex 或 DeepSeek Harness。

选区按**整行**计算，长段落或部分敏感行可能省略，发送前以预览为准。插件不会使用其他客户端的登录信息。受限工作区只看当前文件，禁用模型发送。没有右键入口时，检查编辑器右下角的语言是否为 C 或 C++。适用 VS Code 桌面版 1.96 及以上的本地文件。

## DeepSeek Harness：从文件预览或对话开始

1. 复制 [插件下载链接](https://github.com/aobo-han/Glassbox/releases/download/v0.2.0/dsh-plugin-glassbox-0.2.0.tgz) 的地址。在 **插件 → 添加插件** 粘贴，点 **安装 → 立即启用**。如果网络不便，也可先下载，直接粘贴本机 `.tgz` 文件的完整路径，去掉两端引号，无需解压。
2. 打开项目会话。在输入框旁点 **答辩**，或者预览一个本地 C/C++ 文件，在顶部点 **讲解**。选一个练习后，检查草稿，点击发送。
3. 文件菜单会提供文件路径。要讲某几行，可以在草稿里加「只看第 20 到 32 行」。菜单拿不到编辑器选区。

使用 Harness 已配置的助手和项目权限。插件按 0.4.0-rc.1 的接口验证，旧版界面可能缺少入口。[插件使用说明](../plugins/harness/README.md) · [Harness 安装界面](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-plugin-manager/README.zh.md)

## Codex：在项目对话中选 Glassbox

1. 下载并完整解压 [Glassbox-Codex.zip](https://github.com/aobo-han/Glassbox/releases/download/v0.2.0/Glassbox-Codex.zip)，保留解压目录。双击 **安装 Codex 插件.html**，点「在 Codex 中查看插件」，在桌面应用中点「安装」。
2. 如果浏览器没有打开应用，在安装页展开「从本地市场安装」，按提示把解压目录作为项目打开，重启 Codex，从插件目录选择 Glassbox 安装。请保留隐藏的 `.agents` 文件夹。
3. 回到**自己的代码项目**，新建本地对话，输入 `@` 选择 **Glassbox · 代码答辩**。试试「拿一个输入，从 main 带我讲一遍，最后只问我一道题」。要讲指定文件，附上文件或说明路径与行号。

[Codex 插件目录说明](https://developers.openai.com/plugins/build/plugins) · [打开插件详情的链接](https://learn.chatgpt.com/docs/app/commands)

## 赶时间或没有插件入口

下载 [离线体验版](https://github.com/aobo-han/Glassbox/releases/download/v0.2.0/Glassbox-Defense.zip)，解压双击 **Glassbox.html**，选择自己的工程。也能使用[单项目技能](Glassbox-Defense.md)。如果之前已手动装过同名技能，可以移走当时复制的 `.agents/skills/glassbox`，避免重复出现。

看源码只能推测执行过程。遇到同名函数、宏、指针、模板或动态调用，回到定义和实参核对。练习时把「我预计会怎样」和「我运行后看到了什么」分开讲。

## 从源码验证

开发者按 [README](../README.md#从源码构建和验证) 安装依赖并构建。三个插件共用同一套练习方式；两个桌面助手的技能由 `integrations/defense/glassbox/SKILL.md` 生成，运行 `npm run build:plugins` 同步。普通使用者跳过这一步。

- `npm run test:plugins`：本地讲解、Harness 菜单以及断网 Chromium 中的侧栏与模拟模型交互。
- `node checks/plugins/vscode.mjs`：Windows 临时环境安装 VSIX。VS Code 1.151+ 还会在隐藏的扩展宿主中核对选区和命令。
- `node checks/plugins/codex.mjs`：在隔离配置中用本机 Codex 安装、读取示例、卸载。可在命令后传入 ZIP 解压目录以核对发布包。
