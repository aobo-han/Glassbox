// VS Code Main Editor Area Infinite Canvas Panel + Side-by-Side Source Jumping (MIT)
// Embeds the unified Glassbox V2 canvas inside ViewColumn.One, connects through
// the shared Local Hub (reused by Browser Canvas / MCP Agent / CLI), and jumps/highlights
// real workspace source files in ViewColumn.Beside on click.

import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { join, resolve, relative } from 'node:path';
import canvasHtml from './canvas-webview.html';
import canvasBrowserHtml from './canvas-browser.html';

export function createV2Client(extensionPath, root, onEvent) {
  const worker = new Worker(join(extensionPath, 'out', 'v2-worker.mjs'), {
    workerData: { root, bundledCanvasHtml: canvasBrowserHtml },
  });
  const pending = new Map();
  let nextSeq = 0;
  let closedError = null;

  const failAll = err => {
    closedError = err;
    for (const { reject } of pending.values()) reject(err);
    pending.clear();
  };

  worker.on('error', failAll);
  worker.on('exit', () => failAll(new Error('Glassbox 画布引擎已停止。')));
  worker.on('message', msg => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'event') {
      onEvent?.(msg.event, msg.data);
      return;
    }
    if (msg.type === 'res') {
      const entry = pending.get(msg.seq);
      if (!entry) return;
      pending.delete(msg.seq);
      if (msg.error) entry.reject(new Error(msg.error));
      else entry.resolve(msg.value);
    }
  });

  function call(method, params = {}) {
    return new Promise((resolveCall, rejectCall) => {
      if (closedError) return rejectCall(closedError);
      const seq = ++nextSeq;
      pending.set(seq, { resolve: resolveCall, reject: rejectCall });
      worker.postMessage({ seq, method, params });
    });
  }

  function dispose() {
    if (closedError) return;
    const done = call('close').catch(() => {});
    const timer = setTimeout(() => worker.terminate(), 2500).unref();
    done.finally(() => {
      clearTimeout(timer);
      worker.terminate();
    });
  }

  return { root, call, dispose };
}

export function createCanvasController(context, getRoot, onDiffUpdated, onStatusChange, onSendToChat) {
  let panel = null;
  let client = null;
  let ready = false;
  let followEditor = false;
  let lastEditorLocateKey = '';
  let lastSurfaces = null;
  let lastDiffCount = 0;
  let cachedSnapshot = null;
  const queuedCommands = [];
  let flashDecoration = null;
  let flashTimer = null;

  function emitStatus() {
    onStatusChange?.({
      open: Boolean(panel),
      followEditor,
      diffCount: lastDiffCount,
      surfaces: lastSurfaces,
    });
  }

  function ensureClient() {
    const root = getRoot();
    if (!root) throw new Error('请先在 VS Code 中打开受信任的本地工程文件夹。');
    if (client && client.root === root) return client;
    client?.dispose();
    client = createV2Client(context.extensionPath, root, (eventName, data) => {
      if (eventName === 'editor.open' && data?.file) {
        void jumpToSource(data);
        return;
      }
      if (eventName === 'surfaces.changed' && data) {
        lastSurfaces = data;
        emitStatus();
      }
      if (eventName === 'hub.ready' && data?.surfaces) {
        lastSurfaces = data.surfaces;
        emitStatus();
      }
      panel?.webview.postMessage({ type: 'event', name: eventName, payload: data });
      if (eventName === 'diff.updated') {
        cachedSnapshot = null;
        lastDiffCount = Array.isArray(data?.affectedFeatureIds) ? data.affectedFeatureIds.length : lastDiffCount;
        emitStatus();
        onDiffUpdated?.(data);
      }
      if (eventName === 'focus.updated' && data?.source === 'cli' && data?.featureId && !panel) {
        open(data.featureId, data.nodeId);
      }
    });
    return client;
  }

  async function jumpToSource(location) {
    const root = getRoot();
    if (!root || !location?.file) return;
    const abs = resolve(root, location.file);
    const rel = relative(root, abs);
    if (rel.startsWith('..') || resolve(root, rel) !== abs) return;

    const uri = vscode.Uri.file(abs);
    const doc = await vscode.workspace.openTextDocument(uri);
    const lineIndex = Math.max(0, Math.min(doc.lineCount - 1, (Number(location.line) || 1) - 1));
    const colIndex = Math.max(0, Number(location.column) || 0);
    const pos = new vscode.Position(lineIndex, colIndex);
    const range = new vscode.Range(pos, pos);

    // Open real source side-by-side in ViewColumn.Beside without stealing the canvas tab
    const editor = await vscode.window.showTextDocument(doc, {
      viewColumn: panel ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
      preserveFocus: false,
      selection: range,
    });
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);

    // Brief surgical emerald highlight on the jumped line
    clearTimeout(flashTimer);
    flashDecoration?.dispose();
    flashDecoration = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: 'rgba(56, 189, 152, 0.16)',
      border: '1px solid rgba(56, 189, 152, 0.45)',
    });
    editor.setDecorations(flashDecoration, [new vscode.Range(lineIndex, 0, lineIndex, 0)]);
    flashTimer = setTimeout(() => {
      flashDecoration?.dispose();
      flashDecoration = null;
    }, 1800);
  }

  function postCommand(name, payload) {
    if (panel && ready) {
      panel.webview.postMessage({ type: 'command', name, payload });
    } else {
      queuedCommands.push({ name, payload });
    }
  }

  function open(initialFeatureId, initialNodeId) {
    let engineClient;
    try {
      engineClient = ensureClient();
    } catch (err) {
      vscode.window.showWarningMessage(err.message);
      return;
    }

    if (panel) {
      panel.reveal(vscode.ViewColumn.One, false);
      if (initialFeatureId) postCommand('openFeature', { featureId: initialFeatureId, nodeId: initialNodeId });
      return;
    }

    ready = false;
    panel = vscode.window.createWebviewPanel(
      'glassbox.canvas',
      'Glassbox · 无界画布',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [],
      }
    );

    const nonce = randomBytes(18).toString('hex');
    const bootPayload = {
      featureId: initialFeatureId || null,
      nodeId: initialNodeId || null,
    };
    const bootScript = `<script nonce="${nonce}">window.__GLASSBOX_INITIAL_FEATURE__=${JSON.stringify(bootPayload.featureId)};window.__GLASSBOX_INITIAL_NODE__=${JSON.stringify(bootPayload.nodeId)};</script>`;
    panel.webview.html = canvasHtml
      .replaceAll('NONCE', nonce)
      .replace('<!-- GLASSBOX_BOOT -->', bootScript);

    panel.webview.onDidReceiveMessage(async msg => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'canvas.ready') {
        ready = true;
        panel?.webview.postMessage({ type: 'command', name: 'followEditorState', payload: { enabled: followEditor } });
        while (queuedCommands.length) {
          const cmd = queuedCommands.shift();
          panel?.webview.postMessage({ type: 'command', name: cmd.name, payload: cmd.payload });
        }
        emitStatus();
        return;
      }
      if (msg.type === 'toggleFollowEditor') {
        setFollowEditor(!followEditor);
        return;
      }
      if (msg.type === 'openLocation') {
        try {
          await jumpToSource(msg.payload);
        } catch (err) {
          vscode.window.showWarningMessage('无法打开源码位置：' + (err?.message || err));
        }
        return;
      }
      if (msg.type === 'surfaceMenu') {
        await vscode.commands.executeCommand('glassbox.surfaceMenu');
        return;
      }
      if (msg.type === 'sendToAgent') {
        await onSendToChat?.(msg.payload);
        return;
      }
      if (msg.type === 'rpc.req') {
        try {
          const active = ensureClient();
          const value = await active.call(msg.method, msg.params);
          panel?.webview.postMessage({ type: 'rpc.res', id: msg.id, value });
        } catch (err) {
          panel?.webview.postMessage({
            type: 'rpc.res',
            id: msg.id,
            error: err?.message || String(err),
          });
        }
      }
    });

    panel.onDidDispose(() => {
      panel = null;
      ready = false;
      queuedCommands.length = 0;
      emitStatus();
    });

    void engineClient;
    emitStatus();
  }

  function setFollowEditor(enabled) {
    followEditor = Boolean(enabled);
    lastEditorLocateKey = '';
    if (panel && ready) {
      postCommand('followEditorState', { enabled: followEditor });
    }
    emitStatus();
    return followEditor;
  }

  async function syncFromEditor(file, line) {
    if (!panel || !ready || !followEditor || !file) return;
    const key = `${file}:${Math.floor(line / 3)}`;
    if (key === lastEditorLocateKey) return;
    lastEditorLocateKey = key;
    try {
      const active = ensureClient();
      const match = await active.call('locate', { file, line });
      if (!match?.featureId || !panel || !ready) return;
      postCommand('editorSync', {
        featureId: match.featureId,
        nodeId: match.nodeId,
        label: match.featureName,
      });
    } catch {}
  }

  function stackFeature(featureId) {
    if (!panel) {
      open(featureId);
      return;
    }
    panel.reveal(vscode.ViewColumn.One, false);
    postCommand('stackFeature', { featureId });
  }

  async function locateInCanvas(file, line) {
    const active = ensureClient();
    const match = await active.call('locate', { file, line });
    if (!match?.featureId) {
      vscode.window.showInformationMessage(`未在功能树中匹配到 ${file}:${line}，已为你打开无界画布。`);
      open();
      return null;
    }
    await active.call('focus.set', {
      featureId: match.featureId,
      nodeId: match.nodeId,
      location: { file, line },
      label: match.featureName,
      source: 'vscode',
    }).catch(() => {});
    open(match.featureId, match.nodeId);
    return match;
  }

  async function getWorkspaceSnapshot({ allowCached = false } = {}) {
    const active = ensureClient();
    const snap = await active.call(allowCached ? 'workspace.cached' : 'workspace');
    cachedSnapshot = snap;
    lastDiffCount = (snap?.features || []).filter(f => Boolean(f.diff)).length;
    if (snap?.surfaces) lastSurfaces = snap.surfaces;
    emitStatus();
    return snap;
  }

  function prewarm() {
    try {
      if (!getRoot()) return;
      void getWorkspaceSnapshot({ allowCached: true }).catch(() => {});
    } catch {}
  }

  async function getHubInfo() {
    const active = ensureClient();
    return active.call('hub.info');
  }

  function refresh() {
    cachedSnapshot = null;
    if (panel && ready) postCommand('refreshWorkspace', {});
  }

  function dispose() {
    clearTimeout(flashTimer);
    flashDecoration?.dispose();
    panel?.dispose();
    client?.dispose();
    client = null;
    cachedSnapshot = null;
  }

  return {
    open,
    stackFeature,
    locateInCanvas,
    syncFromEditor,
    setFollowEditor,
    prewarm,
    getCachedSnapshot: () => cachedSnapshot,
    isOpen: () => Boolean(panel),
    isFollowingEditor: () => followEditor,
    getWorkspaceSnapshot,
    getHubInfo,
    refresh,
    dispose,
  };
}
