# Glassbox · DeepSeek Harness 桌面插件

在 DeepSeek Harness 里打开自己的 C/C++ 项目。从一个输入出发，沿着文件和行号看数据怎样变化、哪个条件决定了结果。

## 用鼠标安装

1. 下载 `.tgz` 插件包，保留原文件。Windows 下，右键它并选「复制文件地址」或「复制为路径」。
2. 打开 **DeepSeek Harness → 插件 → 添加插件**，将完整路径粘贴进输入框，去掉两端的双引号。也可直接粘贴以 `.tgz` 结尾的下载直链，或本地含本插件 `package.json` 的完整目录路径。
3. 点 **安装 → 立即启用**。按应用提示重启或新建对话，选择自己的项目文件夹。

## 从自己的问题开始

- **从整个项目开始**：在项目对话里输入「从 main 开始，用一组输入带我找到决定输出的代码」。
- **针对一个文件**：从文件树打开本地 C/C++ 源码或头文件，在预览顶部点 **讲解 → 讲解这个文件**。如果文件里有多个函数，可以等它列出功能，再回一个编号。
- **核对自己的判断**：例如「如果第一次输入无效，这个循环还会继续吗？请指出能核对的那几行。」想缩小范围，可以在对话里补上行号。

菜单会把问题放入当前对话草稿，文件菜单会带上文件路径。看过草稿后点 **发送**。插件不会自动提交，也不会获取编辑器选区；实际读源码和讲解由当前会话的助手完成，使用 Harness 已配置的模型和文件权限。

插件面向 DeepSeek Harness 0.4.0-rc.1 的桌面界面。看不到菜单时，先在「插件」里确认 `dsh-plugin-glassbox` 已启用，并打开项目会话。文件菜单只在支持的本地源码预览中显示。升级时，在「插件」中卸载旧版，再安装新版。

[官方插件安装说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-plugin-manager/README.zh.md) · [安装包和本地路径格式](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/plugin-manager/src/install-spec.ts)
