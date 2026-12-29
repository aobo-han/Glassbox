# Glassbox V2 · 架构设计、接口契约与前后端分工

> **产品定位**：面向真实工程的「功能视角调试器 & 架构理解画布」。  
> **核心形态**：一套统一的「无界画布前端」+ 一套「本地引擎守护进程（Daemon + MCP）」，以 **VS Code 家族扩展（左侧功能树 + 主编辑区无界画布）** 为第一入口，同时支持纯 Agent（Codex / Claude Code / Harness）通过 MCP 一键唤起本地画布窗口。

---

## 1. 目录边界与并行开发分工（零文件冲突）

为了支持前端与后端完全并行开发，严格划分目录所有权：

| 归属 | 负责模块 | 目录 / 文件范围 |
|---|---|---|
| **前端 & 交互美学（Antigravity / Gemini）** | 60fps 无界画布引擎、渐进“抽芽”布局、Apple/Google 风格节点卡片、安静的功能/Diff 侧栏、命令面板、VS Code 主编辑区 Webview & 原生功能树 | `canvas/**`（全新目录）<br>`plugins/vscode/canvas-panel.js`（新增）<br>`plugins/vscode/feature-tree.js`（新增） |
| **后端引擎 & MCP（GPT）** | 本地 V2 HTTP/SSE 服务、真实工程索引增强、Git Diff 影响分析、无侵入运行时附着（CDP Attach）、通用对照实验执行、`.glassbox/` 画布持久化、标准 MCP Server | `core/v2/**`（全新目录）<br>`server.mjs`（仅挂载 `/api/v2/*` 与 `/canvas` 静态路由）<br>`cli.mjs`（新增 `glassbox daemon` / `glassbox mcp` 子命令） |
| **共同只读契约** | 前后端通信协议与数据结构 | `docs/Glassbox-V2-Contract.md`（本文件） |

---

## 2. 核心体验与界面美学规范（前端基准）

1. **视觉气质**：对标 Apple Freeform / Xcode Instruments 与 Google Material / Linear——中性深浅双色（自适应系统 / VS Code 主题）、极细 1px 边框、微弱点阵画布、高对比度等宽代码排版、克制语义色（绿=实测验证，蓝=静态推导，琥珀=Git 最近变动，红=反例/冲突）。**彻底摒弃“科普展馆/教学玩具”的插画与免责声明墙。**
2. **绝不喧宾夺主**：
   - 平时在侧边栏保持安静（仅在有 Git Diff 时于受影响功能旁亮起极轻的琥珀色小圆点，绝不主动弹窗抢焦点）；
   - 画布默认只展示选中功能的 **3–5 个主干节点**（`界面/入口 → 核心处理 → 状态/数据落点`）；
   - 点击节点按需在画布旁**“抽芽”生长**：源码切片卡（带一键跳 IDE 行号）、共用调用方分支、异步/线程时序条、或“基准 vs 改动”对照实验卡；
   - 证据等级（`observed / static / experiment / unverified`）以紧凑角标静默标注，悬停或展开才显示完整边界说明。
3. **操作手感**：
   - 60fps 平滑缩放（以鼠标指针为中心）、触控板双指平移/捏合、`Space + 拖拽` 平移、惯性阻尼、吸附对齐、`Cmd/Ctrl+0` 复位居中、`Cmd/Ctrl+K` 全局命令面板；
   - 键盘全可达，支持在画布节点间方向键游走、`Enter` 展开详情、`O` 直接跳回编辑器对应行。

---

## 3. 统一数据契约（JSON Schema）

所有 API 统一返回 UTF-8 JSON，错误统一返回 `{ "error": { "code": string, "message": string } }`。

### 3.1 证据等级与源码定位

```ts
type EvidenceTier = 'observed' | 'static' | 'experiment' | 'unverified';

interface SourceLocation {
  file: string;          // 相对工程根的 POSIX 路径，如 "src/auth/login.ts"
  line: number;          // 1-indexed
  column?: number;       // 0-indexed
  endLine?: number;
  symbol?: string;       // 函数或组件名
  snippet?: string;      // 可选：前后 5–15 行源码片段
}
```

### 3.2 功能树与 Git Diff 状态（`GET /api/v2/workspace`）

```ts
interface WorkspaceSnapshot {
  rootName: string;          // 工程名
  version: string;           // 当前源码内容指纹（用于判断历史画布是否过期）
  branch?: string;           // 当前 Git 分支名
  dirtyFiles: string[];      // 有未提交改动的相对路径
  features: FeatureSummary[];
  attachStatus: {
    connected: boolean;
    targetUrl?: string;      // 如 "http://localhost:3000"
    mode?: 'cdp' | 'browser' | 'process';
  };
}

interface FeatureSummary {
  id: string;                // 稳定 ID
  name: string;              // 业务可读名，如 "用户登录" / "保存探索"
  category: 'action' | 'route' | 'job' | 'module';
  entry: SourceLocation;
  fileCount: number;
  hasRuntimeEvidence: boolean;
  diff?: {
    status: 'modified' | 'added' | 'impacted';
    changedFiles: string[];
    hunkCount: number;
    summary?: string;        // 如 "修改了 2 处条件判断"
  };
}
```

### 3.3 画布主干图与按需“抽芽”（`GET /api/v2/features/:id/graph`）

默认返回 **3–6 个主干节点**，保持第一眼极简；更深细节通过节点上的 `expandables` 声明，点击后按需拉取。

```ts
type NodeKind =
  | 'trigger'      // 界面操作 / UI 入口（可附局部截图）
  | 'handler'      // 前端处理 / 控制器 / 核心逻辑
  | 'network'      // HTTP / RPC / IPC 请求
  | 'state'        // 内存状态 / Store / DOM 更新
  | 'storage'      // localStorage / SQLite / MySQL / 文件读写
  | 'thread'       // Worker / 异步任务 / 线程池阶段
  | 'experiment';  // 对照实验卡片

type ExpandableKind = 'source' | 'callers' | 'timeline' | 'experiment' | 'diff';

interface CanvasNode {
  id: string;
  kind: NodeKind;
  title: string;             // 简洁人类可读标题，如 "核对口令"
  subtitle?: string;         // 如 "server/login.js:10" 或 "POST /api/login · 200"
  tier: EvidenceTier;
  tierNote?: string;         // 极简边界说明（悬停/次级展示，不放主卡片正文）
  location?: SourceLocation;
  metrics?: Array<{ label: string; value: string; delta?: 'up' | 'down' | 'changed' | 'error' }>;
  snapshot?: {               // 仅 trigger/state 节点可选：真实页面局部截图
    dataUrl: string;
    highlightBox?: { x: number; y: number; w: number; h: number };
    viewport?: { w: number; h: number };
  };
  diffStatus?: 'modified' | 'added' | 'unchanged';
  expandables: ExpandableKind[];
  // 供前端自动布局参考的层级（0=入口, 1=处理, 2=请求/异步, 3=落点）
  lane?: number;
}

interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  label?: string;            // 如 "POST /api/tasks" / "写入 tide"
  tier: EvidenceTier;
  shared?: boolean;          // 是否属于多条功能共用的链路
}

interface FeatureGraphResponse {
  featureId: string;
  version: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  summary: string;           // 一句话主结论，如 "提交后先写本地存储，再更新页面页码"
}
```

### 3.4 节点按需展开接口（`GET /api/v2/nodes/:nodeId/expand?kind=...`）

前端点击节点的某个“抽芽”动作时调用，返回对应附加数据：

- `kind=source`: `{ location: SourceLocation, fullContext: string, diffHunks?: Array<{ start: number, added: string[], removed: string[] }> }`
- `kind=callers`: `{ sharedBy: Array<{ featureId: string, featureName: string, callSite: SourceLocation, role: string }>, nodes: CanvasNode[], edges: CanvasEdge[] }`（实现“怎么又经过这里？”在画布上长出其他功能连线）
- `kind=timeline`: `{ lanes: Array<{ name: string, kind: 'main' | 'worker' | 'network' | 'db', spans: Array<{ id: string, label: string, startMs: number, endMs: number, status?: 'ok' | 'wait' | 'lock' | 'error', location?: SourceLocation }> }> }`
- `kind=experiment`: `{ available: ExperimentOption[] }`（列出该节点可做的单变量对照实验）

### 3.5 无侵入运行时附着（Attach Mode）

不再要求用户配齐 5 个环境变量让 Glassbox 启动全栈工程，而是优先附着到用户**已经跑起来的本地服务**：

- `POST /api/v2/attach`
  - 请求：`{ "targetUrl": "http://localhost:3000", "mode": "cdp" | "launch-tab", "cdpPort"?: 9222 }`
  - 响应：`{ "connected": true, "sessionId": string, "targetUrl": string }`
- `POST /api/v2/attach/capture`（单次真实操作抓证：用户点一下“开始抓一次操作”后，回到自己浏览器正常点击）
  - 响应：`{ "traceId": string, "featureId"?: string, "graph": FeatureGraphResponse }`
- `DELETE /api/v2/attach`：断开附着，不关闭用户自己的页面与服务。

### 3.6 单变量对照实验（先预测、再确认运行）

```ts
interface ExperimentOption {
  id: string;
  label: string;             // 如 "跳过写入 localStorage['tide']" 或 "模拟接口返回 422"
  kind: 'storage' | 'network-mock' | 'input-boundary' | 'node-test';
  description: string;
  metric: string;            // 观察指标名，如 "刷新后显示的页码"
  location?: SourceLocation;
}

interface ExperimentResult {
  id: string;
  optionId: string;
  prediction: 'same' | 'change' | string;
  verdict: 'supported' | 'conflict' | 'inconclusive';
  summary: string;
  rows: Array<{ name: string; baseline: string; variant: string; changed: boolean }>;
  tier: 'experiment';
  version: string;
}
```

- `POST /api/v2/experiments/run`
  - 请求：`{ "featureId": string, "nodeId": string, "optionId": string, "prediction": "same" | "change" | string, "confirmed": true, "params"?: Record<string, unknown> }`
  - 约束：**`confirmed !== true` 必须拒绝执行**；严格在隔离副本/独立页面中执行，不污染用户现场。

### 3.7 画布持久化（项目内 `.glassbox/canvas.json`）

- `GET /api/v2/canvas?id=default` → 读取当前项目的画布布局、已钉选节点、用户笔记与版本指纹；如源码已变更，后端在响应中附带 `staleNodeIds: string[]`。
- `PUT /api/v2/canvas?id=default` → 保存节点坐标、视口缩放位置、展开的子分支与用户批注。

### 3.8 实时事件流（`GET /api/v2/events` · SSE）

后端通过 Server-Sent Events 向前端静默推送事件（前端仅更新角标或画布状态，绝不弹窗打扰）：

- `event: diff.updated` → `{ dirtyFiles: string[], affectedFeatureIds: string[], timestamp: number }`
- `event: trace.captured` → `{ traceId: string, featureId?: string, graph: FeatureGraphResponse }`
- `event: attach.changed` → `{ connected: boolean, targetUrl?: string }`

---

## 4. MCP Server 契约（供 Codex / Claude Code / Harness / Cursor 调用）

入口命令：`node cli.mjs mcp`（stdio JSON-RPC 2.0，零额外外部依赖或复用现有 Node 24 能力）。

| Tool Name | 作用 | 返回内容 |
|---|---|---|
| `glassbox_list_features` | 列出当前工程功能树及当前 Git Diff 影响的功能 | `WorkspaceSnapshot` 精简 JSON |
| `glassbox_get_feature_graph` | 获取指定功能的静态/已观测主干图与源码依据 | `FeatureGraphResponse` |
| `glassbox_diff_impact` | 分析当前未提交 Git Diff 影响了哪些功能与共享模块 | 受影响功能、共享调用点、建议验证的对照项 |
| `glassbox_plan_experiment` | 只预览可执行的单变量对照实验（不执行） | `ExperimentOption[]` |
| `glassbox_run_experiment` | 在用户明确确认后运行单变量对照 | `ExperimentResult` |
| `glassbox_open_canvas` | 确保本地 Daemon 已启动，返回一键直达的无界画布 URL（如 `http://127.0.0.1:43195/canvas?feature=...`）及画布摘要 | `{ url, featureId, version }` |
| `glassbox_read_canvas_notes` | 读取用户在画布上钉选的证据与批注，供 Agent 按约束修改代码 | 画布上的确认结论、保留行为与源码位置 |

---

## 5. 开发与联调里程碑

1. **阶段 A（并行启动）**：
   - 前端（Antigravity）：在 `canvas/` 完成 60fps 无界画布引擎、Apple/Google 风格节点卡片、渐进抽芽动画、安静功能/Diff 侧栏、命令面板与 VS Code 主编辑区 Webview 壳，先通过 Adapter 接入现有 `core/explorer.mjs` 与内置示例数据做到**当天即可交互试玩调手感**。
   - 后端（GPT）：在 `core/v2/` 实现 `daemon.mjs`（`/api/v2/workspace`、`/features/:id/graph`、`/nodes/:id/expand`、`/canvas`、`SSE /events`）+ Git Diff 影响映射，直接复用 `core/explorer.mjs` 与 `studio/features/indexer*.js` 底座。
2. **阶段 B（真项目联调）**：
   - GPT 补齐 `/api/v2/attach`（CDP 附着抓真实操作 + 局部截图 + SourceMap）与 `core/v2/mcp-server.mjs`。
   - 前端将 Adapter 切换至真实 `/api/v2/*` 与 SSE，并完成 VS Code 扩展主编辑区跳转与分屏源码联动。
3. **阶段 C（自用打磨）**：
   - 直接用 Glassbox V2 打开 Glassbox 自己以及你的真实项目日常调试，按真实卡点打磨细节。
