# Glassbox

**面向 AI 时代开发者的证据优先空间调试台（Evidence-First Spatial Debugger）。**

当代码由自己、团队或 AI Coding Agent（Claude Code / Codex / Cursor 等）快速产出时，最耗时的往往不是“写”，而是**搞清楚改动实际影响了哪条功能链路、某段逻辑到底有没有执行、以及状态从哪里写入又从哪里读回**。

Glassbox 直接嵌入你的 **VS Code 主编辑区**（或独立本机守护服务 + MCP Server），把工程按**功能入口与最近 Git 变动**铺展在无界画布上：点击卡片直接中右分屏跳到真实源码，按需展开共用调用方、附着本机页面抓真实运行链路、跑单变量对照实验，并将你的画布工程批注共享给 AI Agent。

![Glassbox V2 无界画布](docs/glassbox-v2-canvas.png)

## Glassbox 是什么，以及它不是什么

为了避免误解，先说清楚边界：

| 常见误判 | Glassbox 的真实定位 |
| --- | --- |
| “又一个 AI 套壳读代码 Prompt？” | **不是。** 核心索引、Git 改动映射、CDP 实测抓包与隔离对照实验全部在本机确定性运行，默认不调用任何大模型，也不靠 LLM 编造调用链。 |
| “教学玩具 / 仅限内置 Demo 的展品？” | **不是。** 直接指向你正在开发的真实本地工程（VS Code 打开即用，或 `node cli.mjs daemon <你的目录>`），不需要改写项目代码或引入侵入式 SDK。 |
| “把全仓库画成一团乱麻的静态依赖图？” | **不是。** 采用**渐进式展开（Progressive Sprouting）**：初始只呈现当前功能的 3–5 步主干卡片，需要时再向下/向上长出源码切片、Git 改动、共用方、时序或对照实验卡片。 |
| “把静态猜想包装成运行事实？” | **绝不。** 每张节点与每条结论严格标注证据等级——`静态推导`、`已实测`、`实验验证` 或 `证据不足`；源码变更后自动将旧证据标为过期，不做无依据推断。 |

## 核心工作流

1. **按功能与 Git 变动切入，而不是在目录树里大海捞针**
   - VS Code 左侧活动栏提供原生「功能树 · 无界画布」视图，自动分为**最近变动**与**全部功能**。
   - 刚让 AI Agent 改完一批文件，或刚接手一个陌生模块，直接从「最近变动」看清哪些功能链路被波及。
2. **主编辑区无界画布 + 中右分屏直达源码**
   - 单击功能在 VS Code 主编辑区打开无界画布；悬停点击行内 `+` 可将多个功能**叠放到同一画布**，自动标出跨功能共用函数/接口/存储键的汇合连线。
   - 点击任意卡片上的 `file:line` 标签，直接在中右分屏打开对应真实文件与行号并附带高亮；画布本身常驻不被覆盖。
   - 支持框选多卡编排、撤销/重做、折叠/调整卡宽、视角历史回退（`Alt+←/→`）、命令面板（`⌘K / Ctrl+K`）与深色/浅色/跟随系统主题切换。
3. **非侵入式附着抓包 + 单变量对照实验**
   - **附着抓一次操作**：输入你本机已跑起来的地址，Glassbox 通过 CDP 附着单标签页，只抓取你下一次真实点击经过的前端处理函数、请求与状态变化，不接管项目启动，也不修改你自己的开发服务器。
   - **单变量对照实验**：对确认可测的节点，在隔离临时副本中仅改变一个变量（例如还原单个 Git hunk、切换 `localStorage` 键、模拟首条接口返回 `422`、切换时区或对比 C/C++ 输入边界），用实测差异验证你的假设，而不是口头猜测。
4. **把人类与实测的上下文共享给 AI Agent（MCP）**
   - 运行 `node cli.mjs mcp <项目目录>` 即可作为标准 MCP Server 接入 Claude Code / Codex / Cursor 等客户端（提供功能列表、调用图、节点展开、实测链路及画布批注读写）。
   - 在画布上双击空白或按 `N` 写下的**工程批注**自动落盘到项目根目录 `.glassbox/canvas.json`，你标注的疑点与约束可被 AI Agent 直接读取。

## 快速开始（30 秒一键打通）

需要 **Node.js 24+**。当前 `0.5.0` 为本地开发预览版，可在源码仓库直接运行或打包安装：

### 一键自动接入（推荐：自动配置 Codex / Claude Code / Cursor / VS Code）

```sh
node cli.mjs setup . --install-vscode
```

会自动探测本机已安装的 AI 客户端与 VS Code，并在首次修改配置文件前自动生成同目录 `.glassbox.bak` 备份（先看预览可加 `--dry-run`）。

- **多项目切换说明**：全局 MCP 配置（`~/.claude.json`、`~/.codex/config.toml`、`~/.cursor/mcp.json`）始终指向**最后一次执行 `setup` 的工程目录**；切换工程时命令行会明确提示原指向路径。如需按项目隔离，请加 `--project` 写入项目级 `.mcp.json`。
- **随时可撤回**：运行 `node cli.mjs setup --uninstall` 可仅移除 Glassbox MCP 条目（保留你后续对配置的其他修改）；运行 `node cli.mjs setup --restore` 可直接从 `.glassbox.bak` 恢复至接入前原状。

### 方式 1：从源码构建 VS Code 扩展

在仓库根目录构建并安装 VSIX（需要 VS Code 1.96+）：

```sh
npm ci
npm ci --prefix integrations
npm ci --prefix plugins/vscode --ignore-scripts
npm run build:vscode
```

在 VS Code 左侧「扩展」面板右上角点击 `⋯` → **从 VSIX 安装…** → 选择 `dist/Glassbox-Code.vsix`。重载后点击左侧活动栏的 **Glassbox** 图标即可在主编辑区打开无界画布。

### 方式 2：一键打开共享无界画布（任意浏览器可用，自动与 VS Code / Agent 共用同一引擎）

```sh
node cli.mjs open .
```

将 `.` 换成你的任意本地项目路径。如果 VS Code 或其他终端已经托管了当前工程的 Glassbox Hub，会自动复用同一运行态（无需担心端口冲突）；否则自动启动本机 Hub（默认优先 `http://127.0.0.1:43195/canvas`，被占用时自动分配端口）并在浏览器打开。

### 方式 3：作为 MCP Server 接入你的 AI Coding Agent

```sh
node cli.mjs mcp /path/to/your-project
```

接入后自动复用同一工程的本机 Hub：Agent 查看功能图或调用 `open_canvas` 时会实时同步焦点到 VS Code / 浏览器画布，也能直接读到你在画布上写下的工程批注与实测轨迹。运行 `node cli.mjs status .` 可随时查看本机 Hub 状态与可直接粘贴的 MCP 配置。

### 方式 4：终端连续探索（零浏览器依赖，一键切回画布或 VS Code）

```sh
node cli.mjs explore /path/to/your-project
```

输入 `/关键词` 搜索功能，输入编号查看位置，直接输入问题追问读写线索，`s` 查看共用结构，`x` 运行对照实验，`g` 一键把当前焦点推到无界画布，`c` 在 VS Code 打开当前源码行，`b` 返回，`q` 退出。

## 技术边界与安全设计

- **严格本机回环**：Daemon 仅绑定 `127.0.0.1`，所有文件读取均做 `realpath` 与工作区边界校验，拒绝路径穿越与符号链接越界。
- **工作区内 `.glassbox/` 状态说明**：运行本机 Hub 或保存画布批注时，会在目标工程根目录生成 `.glassbox/`：
  - `.glassbox/runtime.json` 为本机临时运行态（含 PID 与回环端口），**建议在你的项目 `.gitignore` 中忽略 `.glassbox/runtime.json`（或整个 `.glassbox/`）**，避免误提交；
  - `.glassbox/canvas.json` 保存画布坐标与工程批注，可按团队习惯选择保持本地忽略或随仓库共享。
- **不替你“隐式执行”**：任何测试运行、浏览器附着或对照实验都必须先向你展示具体范围并经明确确认；隔离副本不是操作系统级安全沙箱，请仅在信任的本地项目上运行。
- **多栈覆盖现状**：静态入口与读写追踪覆盖 JavaScript / TypeScript / React JSX / Vue / C / C++ 及常见前后端路由（Express / FastAPI / Spring Boot / NestJS 等）；动态元编程、复杂宏或运行时反射无法静态穷举时，Glassbox 会诚实标为 `静态推导` 或 `证据不足`。
- **前后端契约与架构说明**：详见 [docs/Glassbox-V2-Contract.md](docs/Glassbox-V2-Contract.md) 与 [docs/Glassbox-Plugins.md](docs/Glassbox-Plugins.md)。

## 从源码构建与测试

<details>
<summary>展开查看完整构建、打包与回归验证命令</summary>

在仓库根目录运行（需要 Node.js 24；打包与部分多语言测试需要 Python 3 / Chromium / GCC）：

```sh
# 1. 安装依赖
npm ci
npx playwright-core install chromium
npm ci --prefix integrations
npm ci --prefix plugins/vscode --ignore-scripts

# 2. 构建 VS Code 扩展 / CLI / 完整预览包
npm run build:vscode
npm run build:cli
npm run build:preview

# 3. 运行核心与 V2 引擎测试
node --test core/v2/*.test.mjs
npm run test:plugins
npm run test:features
npm run test:self
npm test
```

构建产物输出至 `dist/`（已被本仓库 `.gitignore` 忽略，不混入构建源码）。更多 CLI 与桌面助手集成细节见 [docs/Glassbox-Plugins.md](docs/Glassbox-Plugins.md)，版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。

</details>

## 历史版本

详见 [CHANGELOG.md](CHANGELOG.md)。早期只覆盖 C/C++ 静态阅读的 [v0.3.0 已发布旧版](https://github.com/aobo-han/Glassbox/releases/tag/v0.3.0) 仅作归档参考，不包含上述 0.5.0 的 V2 无界画布、Git 变动映射、MCP 服务及跨栈实测能力。

## 许可证

Glassbox 主体采用 [MIT](LICENSE) 许可证。第三方组件各自遵循其原始许可证：[Acorn](studio/importer/acorn-LICENSE.txt)、[Vue Devtools](integrations/vue/DEVTOOLS-LICENSE.txt)、[跳跃游戏测试夹具](lab/upstream/LICENSE)。
