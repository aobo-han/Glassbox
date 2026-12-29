// Native VS Code Activity Bar Feature & Git-Diff TreeView (MIT)
// Quiet, zero-bloat project organization by Feature instead of folders.
// Clicking a feature opens it in the Main Editor Infinite Canvas Tab;
// clicking the inline "+" button stacks it onto the open canvas to compare shared paths.

import * as vscode from 'vscode';

function makeGroupItem(id, label, count, features, expanded) {
  const state = expanded
    ? vscode.TreeItemCollapsibleState.Expanded
    : vscode.TreeItemCollapsibleState.Collapsed;
  const item = new vscode.TreeItem(`${label} (${count})`, state);
  item.id = `group:${id}`;
  item.groupId = id;
  item.features = features;
  item.contextValue = 'glassbox.group';
  item.iconPath = new vscode.ThemeIcon(
    id === 'diff' ? 'git-compare' : 'symbol-structure',
    id === 'diff' ? new vscode.ThemeColor('charts.yellow') : undefined
  );
  return item;
}

function makeFeatureItem(feature) {
  const item = new vscode.TreeItem(feature.name, vscode.TreeItemCollapsibleState.None);
  item.id = `feature:${feature.id}`;
  item.feature = feature;
  item.contextValue = 'glassbox.feature';
  item.description = feature.entry ? `${feature.entry.file}:${feature.entry.line}` : '';

  const parts = [feature.name];
  if (feature.entry) parts.push(`入口：${feature.entry.file}:${feature.entry.line}`);
  if (feature.diff) {
    parts.push(`最近变动：${feature.diff.summary || `${feature.diff.hunkCount} 处修改`}`);
  }
  item.tooltip = parts.join('\n');

  if (feature.diff) {
    item.iconPath = new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('charts.yellow'));
  } else if (feature.hasRuntimeEvidence) {
    item.iconPath = new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('charts.green'));
  } else {
    const iconName = feature.category === 'route'
      ? 'globe'
      : feature.category === 'job'
        ? 'pulse'
        : 'symbol-event';
    item.iconPath = new vscode.ThemeIcon(iconName);
  }

  item.command = {
    command: 'glassbox.openFeatureOnCanvas',
    title: '在无界画布中打开',
    arguments: [feature.id],
  };
  return item;
}

export function createFeatureTreeProvider(canvasController, getRoot) {
  const emitter = vscode.EventEmitter
    ? new vscode.EventEmitter()
    : { event: () => ({ dispose() {} }), fire() {}, dispose() {} };
  let snapshot = null;
  let loading = false;
  let lastError = null;

  async function reload() {
    if (!getRoot()) {
      snapshot = null;
      lastError = null;
      emitter.fire();
      return;
    }
    loading = true;
    lastError = null;
    emitter.fire();
    try {
      snapshot = await canvasController.getWorkspaceSnapshot();
    } catch (err) {
      lastError = err?.message || String(err);
    } finally {
      loading = false;
      emitter.fire();
    }
  }

  return {
    onDidChangeTreeData: emitter.event,
    reload,
    dispose() {
      emitter.dispose();
    },
    getTreeItem(element) {
      return element;
    },
    async getChildren(element) {
      if (!getRoot()) {
        const item = new vscode.TreeItem('请先打开受信任的本地工程目录');
        item.iconPath = new vscode.ThemeIcon('folder-opened');
        return [item];
      }
      if (element && Array.isArray(element.features)) {
        return element.features.slice(0, 120).map(f => makeFeatureItem(f));
      }
      if (!snapshot && !loading && !lastError) {
        await reload();
      }
      if (loading && !snapshot) {
        const item = new vscode.TreeItem('正在索引工程功能树…');
        item.iconPath = new vscode.ThemeIcon('loading~spin');
        return [item];
      }
      if (lastError) {
        const item = new vscode.TreeItem(`读取失败：${lastError}`);
        item.iconPath = new vscode.ThemeIcon('warning');
        return [item];
      }
      const features = snapshot?.features || [];
      if (!features.length) {
        const item = new vscode.TreeItem('暂未识别到功能入口，点右上角打开画布');
        item.iconPath = new vscode.ThemeIcon('info');
        return [item];
      }

      const diffList = features.filter(f => Boolean(f.diff));
      const groups = [];
      if (diffList.length) {
        groups.push(makeGroupItem('diff', '最近变动', diffList.length, diffList, true));
      }
      groups.push(makeGroupItem('all', '全部功能', features.length, features, !diffList.length));
      return groups;
    },
  };
}
