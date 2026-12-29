# Changelog

本文件记录 Glassbox 各主要版本的能力演进与重要修复。

## 0.5.0 (2026-12-29)

### 新特性
- **Glassbox V2 统一本机 Hub 与无界画布**：VS Code 主编辑区 Webview、独立浏览器无界画布、AI Agent（MCP）与 CLI 共享同一本机运行态（`.glassbox/runtime.json`），实时同步焦点、实测轨迹与源码跳转。
- **渐进式功能画布 & Git Diff 影响映射**：按功能入口与最近 Git 变动展示主干节点，按需展开源码切片、共用调用方、时序与单变量对照实验；支持工程批注持久化至 `.glassbox/canvas.json`。
- **标准 MCP Server (`glassbox mcp`)**：暴露功能列表、功能主干图、Git 变动影响、实验预览/确认运行、打开画布与读取画布批注。
- **一键自动接入与安全撤回 (`glassbox setup`)**：
  - 自动探测本机 Codex / Claude Code / Cursor / VS Code，首次修改配置文件前生成 `.glassbox.bak` 备份；
  - 支持 `--dry-run`、`--project`（写入项目级 `.mcp.json`）、`--install-vscode`、`--uninstall`（仅移除 Glassbox 条目）与 `--restore`（从 `.glassbox.bak` 恢复原配置）；
  - 切换全局 MCP 工程目录时明确提示旧指向；安全修改 Codex `config.toml`（校验 TOML 语法、保留注释/自定义字段与原文件 CRLF/LF 换行符）。
- **命令行快捷入口**：新增 `glassbox open`、`glassbox status`、`glassbox stop`（均支持 `--json`），以及 `glassbox explore` 中按 `g` / `c` 一键联动画布与 VS Code。
- **跨端连续探索与全栈验证**：支持前端无侵入 CDP 附着抓包、单变量对照实验（刷新对照、接口模拟、整数边界、Node 测试），以及 FastAPI / NestJS / Spring Boot 连续观察。

### 健壮性与 CI 修复
- `ensureDetachedHub` 启动超时或异常退出时主动回收子进程，避免遗留孤儿进程；支持通过环境变量调整探测与启动超时。
- `canonicalRoot` 与 Hub 启动错误统一包装为 `V2Error`，SSE 心跳写入增加单连接异常保护。
- 修复 Windows 管理员环境下（如 GitHub Actions `windows-2025`）PostgreSQL 集成测试通过 `pg_ctl.exe` 降权启动的问题。

## 0.3.0（历史归档）
- 发布早期 VS Code VSIX、CLI 与体验包，仅覆盖 C/C++ 静态阅读与函数讲解。

## 0.2.0（历史归档）
- 发布早期桌面助手插件原型，不包含 0.4/0.5 探索与 V2 引擎。
