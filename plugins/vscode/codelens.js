// Whisper-quiet Native VS Code CodeLens Provider (MIT)
// Surfaces Glassbox directly inline above indexed feature entries & Git-impacted functions
// so developers jump to the Infinite Canvas or send evidence to AI Chat without leaving code.

import * as vscode from 'vscode';
import { relative } from 'node:path';

export function createGlassboxCodeLensProvider(canvasController, getRoot) {
  const emitter = vscode.EventEmitter
    ? new vscode.EventEmitter()
    : { event: () => ({ dispose() {} }), fire() {}, dispose() {} };

  function isEnabled() {
    try {
      const cfg = vscode.workspace.getConfiguration?.('glassbox');
      return cfg?.get?.('codeLens.enabled', true) !== false;
    } catch {
      return true;
    }
  }

  return {
    onDidChangeCodeLenses: emitter.event,
    refresh() {
      emitter.fire();
    },
    dispose() {
      emitter.dispose();
    },
    async provideCodeLenses(document) {
      if (!isEnabled() || document?.uri?.scheme !== 'file') return [];
      const root = getRoot();
      if (!root) return [];
      const rel = relative(root, document.fileName).replaceAll('\\', '/');
      if (!rel || rel.startsWith('..')) return [];

      let snapshot = canvasController.getCachedSnapshot();
      if (!snapshot) {
        try {
          snapshot = await canvasController.getWorkspaceSnapshot({ allowCached: true });
        } catch {
          return [];
        }
      }
      const features = (snapshot?.features || []).filter(f => f.entry?.file === rel);
      if (!features.length) return [];

      const lenses = [];
      const usedLines = new Set();
      for (const f of features) {
        const lineIdx = Math.max(0, Math.min((document.lineCount || 1) - 1, (Number(f.entry.line) || 1) - 1));
        if (usedLines.has(lineIdx)) continue;
        usedLines.add(lineIdx);
        const range = new vscode.Range(lineIdx, 0, lineIdx, 0);
        const title = f.diff
          ? `$(git-compare) Glassbox: 「${f.name}」受改动影响 · 在画布查看`
          : f.hasRuntimeEvidence
            ? `$(pass-filled) Glassbox: 「${f.name}」(已实测) · 在画布查看`
            : `$(type-hierarchy-sub) Glassbox: 「${f.name}」· 在画布查看`;
        lenses.push(new vscode.CodeLens(range, {
          title,
          tooltip: `在 Glassbox 无界画布中打开「${f.name}」(${rel}:${f.entry.line})`,
          command: 'glassbox.openFeatureOnCanvas',
          arguments: [f.id],
        }));
        if (f.diff || f.hasRuntimeEvidence) {
          lenses.push(new vscode.CodeLens(range, {
            title: '$(comment-discussion) 发给 AI 对话',
            tooltip: `将「${f.name}」的源码定位与变更证据直接发送到 AI 对话`,
            command: 'glassbox.sendToChat',
            arguments: [{
              summary: f.name,
              prompt: `[Glassbox 证据上下文]\n- 功能：${f.name}\n- 入口：${rel}:${f.entry.line}${f.diff ? `\n- Git 变动：${f.diff.summary || `${f.diff.hunkCount} 处修改`}` : ''}\n请基于这条真实调用链路帮我分析或修改。`,
            }],
          }));
        }
        if (usedLines.size >= 12) break;
      }
      return lenses;
    },
  };
}
