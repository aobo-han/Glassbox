# Glassbox · DeepSeek Harness 桌面插件

打开自己的 C/C++ 项目，用一个具体输入把程序讲明白，再练习老师可能追问的地方。

## 用鼠标安装

1. 下载 `.tgz` 插件包，保留原文件。Windows 下，右键它并选「复制文件地址」或「复制为路径」。
2. 打开 **DeepSeek Harness → 插件 → 添加插件**，将完整路径粘贴进输入框，去掉两端的双引号。也可直接粘贴以 `.tgz` 结尾的下载直链，或本地含本插件 `package.json` 的完整目录路径。
3. 点 **安装 → 立即启用**。按应用提示重启或新建对话，选择自己的项目文件夹。

## 开始练习

- **从整个项目开始**：在输入框工具栏点 **答辩**，选「讲解这段代码」「模拟答辩」或「一分钟复习」。
- **针对一个文件**：从文件树打开本地 C/C++ 源码或头文件，在预览顶部点 **讲解 → 讲解这个文件**。如果文件里有多个函数，可以等它列出功能，再回一个编号。
- **已有问题**：直接说「讲解这个函数」「老师会怎么问这里的循环」「我这样讲对吗」。想缩小范围，可以在对话里补个行号。

菜单会把练习请求放入当前对话草稿，文件菜单会带上文件路径。看过草稿后点 **发送**。插件不会自动提交，也不会获取编辑器选区；实际读源码和讲解由当前会话的助手完成，使用 Harness 已配置的模型和文件权限。

插件面向 DeepSeek Harness 0.4.0-rc.1 的桌面界面。看不到菜单时，先在「插件」里确认 `dsh-plugin-glassbox` 已启用，并打开项目会话。文件菜单只在支持的本地源码预览中显示。升级时，在「插件」中卸载旧版，再安装新版。

[官方插件安装说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-plugin-manager/README.zh.md) · [安装包和本地路径格式](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/plugin-manager/src/install-spec.ts)
