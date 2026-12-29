// Unified V2 Transport Bridge
// Priority: 1) VS Code Webview postMessage RPC  2) Live /api/v2/* HTTP+SSE daemon  3) Local fallback dataset

import { FALLBACK_WORKSPACE, FALLBACK_GRAPHS, FALLBACK_EXPAND } from './data/fallback.js';

const STORAGE_KEY = 'glassbox.v2.canvas.state';

async function fetchJson(url, options) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

function normalizeSourcePayload(data) {
  if (!data) return null;
  if (Array.isArray(data.lines)) return data;
  const loc = data.location || {};
  const raw = String(data.fullContext || '').split('\n');
  const startLine = Math.max(1, (loc.line || 1) - 10);
  const hunks = Array.isArray(data.diffHunks) ? data.diffHunks : [];
  const addedSet = new Set();
  const removedBefore = new Map();
  for (const h of hunks) {
    const start = Number(h.start) || 0;
    const added = Array.isArray(h.added) ? h.added : [];
    const removed = Array.isArray(h.removed) ? h.removed : [];
    added.forEach((_, idx) => addedSet.add(start + idx));
    if (removed.length) removedBefore.set(start, [...(removedBefore.get(start) || []), ...removed]);
  }
  const lines = [];
  raw.forEach((text, idx) => {
    const n = startLine + idx;
    const removed = removedBefore.get(n);
    if (removed) {
      for (const delText of removed) lines.push({ n: '', text: delText, diff: 'del' });
    }
    lines.push({
      n,
      text,
      focus: n === loc.line,
      diff: addedSet.has(n) ? 'add' : undefined,
    });
  });
  const note = hunks.length ? `含最近 Git 改动（${hunks.length} 处）` : (loc.symbol || '当前工程源码');
  return { location: loc, note, lines };
}

function normalizeTimelinePayload(data) {
  if (!data) return null;
  const lanes = Array.isArray(data.lanes) ? data.lanes : [];
  const maxMs = Math.max(
    1,
    data.totalMs || 0,
    ...lanes.flatMap(l => (l.spans || []).map(s => Number(s.endMs) || 0))
  );
  return { lanes, totalMs: Math.ceil(maxMs) };
}

export function createBridge(onEvent) {
  const vscodeApi = typeof window.acquireVsCodeApi === 'function' ? window.acquireVsCodeApi() : null;
  let mode = vscodeApi ? 'vscode' : 'http';
  let eventSource = null;
  let workspaceVersion = 'v2-preview-local';
  let serverPositions = null;
  let serverNotes = [];
  let persistTimer = 0;

  // Pending VS Code RPC calls
  let rpcSeq = 0;
  const pendingRpc = new Map();

  function rpc(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++rpcSeq;
      pendingRpc.set(id, { resolve, reject });
      vscodeApi.postMessage({ type: 'rpc.req', id, method, params });
    });
  }

  if (vscodeApi) {
    window.addEventListener('message', ev => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'rpc.res') {
        const entry = pendingRpc.get(msg.id);
        if (!entry) return;
        pendingRpc.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error));
        else entry.resolve(msg.value);
        return;
      }
      if (msg.type === 'event' && msg.name) {
        onEvent?.(msg.name, msg.payload);
      } else if (msg.type === 'command' && msg.name) {
        onEvent?.(`command.${msg.name}`, msg.payload);
      }
    });
  }

  function loadLocalCanvas() {
    if (vscodeApi) {
      try { return vscodeApi.getState()?.canvas || {}; } catch { return {}; }
    }
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { return {}; }
  }

  function saveLocalCanvas(data) {
    if (vscodeApi) {
      try { vscodeApi.setState({ ...(vscodeApi.getState() || {}), canvas: data }); } catch {}
      return;
    }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch {}
  }

  function flushServerCanvas() {
    if (mode !== 'http' && mode !== 'vscode') return;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      const body = {
        version: workspaceVersion,
        positions: serverPositions || {},
        notes: serverNotes,
      };
      if (mode === 'vscode') {
        rpc('canvas.write', { data: body }).catch(() => {});
      } else {
        fetchJson('/api/v2/canvas?id=default', {
          method: 'PUT',
          body: JSON.stringify(body),
        }).catch(() => {});
      }
    }, 320);
  }

  function subscribeSSE() {
    if (mode !== 'http' || eventSource || typeof EventSource === 'undefined') return;
    try {
      eventSource = new EventSource('/api/v2/events?client=canvas');
      for (const name of ['diff.updated', 'trace.captured', 'attach.changed', 'focus.updated', 'surfaces.changed']) {
        eventSource.addEventListener(name, ev => {
          try {
            onEvent?.(name, JSON.parse(ev.data));
          } catch {}
        });
      }
      eventSource.onerror = () => {
        eventSource?.close();
        eventSource = null;
      };
    } catch {}
  }

  return {
    getMode: () => mode,

    async getWorkspace({ preferCached = false } = {}) {
      if (mode === 'vscode') {
        const ws = await rpc(preferCached ? 'workspace.cached' : 'workspace');
        workspaceVersion = ws.version || workspaceVersion;
        try {
          const saved = await rpc('canvas.read');
          if (saved?.positions && typeof saved.positions === 'object') serverPositions = saved.positions;
          if (Array.isArray(saved?.notes)) serverNotes = saved.notes;
        } catch {}
        return ws;
      }
      if (mode === 'http') {
        try {
          const ws = await fetchJson('/api/v2/workspace');
          workspaceVersion = ws.version || workspaceVersion;
          try {
            const saved = await fetchJson('/api/v2/canvas?id=default');
            if (saved?.positions && typeof saved.positions === 'object') serverPositions = saved.positions;
            if (Array.isArray(saved?.notes)) serverNotes = saved.notes;
          } catch {}
          subscribeSSE();
          return ws;
        } catch {
          mode = 'fallback';
        }
      }
      return structuredClone(FALLBACK_WORKSPACE);
    },

    async getFeatureGraph(featureId) {
      if (mode === 'vscode') {
        return rpc('graph', { featureId });
      }
      if (mode === 'http') {
        try {
          return await fetchJson(`/api/v2/features/${encodeURIComponent(featureId)}/graph`);
        } catch {
          mode = 'fallback';
        }
      }
      const g = FALLBACK_GRAPHS[featureId] || Object.values(FALLBACK_GRAPHS)[0];
      return structuredClone(g);
    },

    async expandNode(nodeId, kind) {
      if (mode === 'vscode') {
        const data = await rpc('expand', { nodeId, kind });
        if (kind === 'source' || kind === 'diff') return normalizeSourcePayload(data);
        if (kind === 'timeline') return normalizeTimelinePayload(data);
        return data;
      }
      if (mode === 'http') {
        try {
          const data = await fetchJson(`/api/v2/nodes/${encodeURIComponent(nodeId)}/expand?kind=${encodeURIComponent(kind)}`);
          if (kind === 'source' || kind === 'diff') return normalizeSourcePayload(data);
          if (kind === 'timeline') return normalizeTimelinePayload(data);
          return data;
        } catch {
          mode = 'fallback';
        }
      }
      const bucket = FALLBACK_EXPAND[kind === 'diff' ? 'source' : kind] || {};
      const data = bucket[nodeId];
      if (data) return structuredClone(data);
      if (kind === 'source' || kind === 'diff') {
        return {
          location: { file: 'studio/app.js', line: 1 },
          note: '该节点暂无附带源码切片',
          lines: [{ n: 1, text: '// 等待 /api/v2/nodes/:id/expand 提供实时源码上下文', focus: true }],
        };
      }
      return null;
    },

    async runExperiment({ featureId, nodeId, optionId, prediction }) {
      const payload = { featureId, nodeId, optionId, prediction, confirmed: true };
      if (mode === 'vscode') {
        return rpc('experiment.run', payload);
      }
      if (mode === 'http') {
        try {
          return await fetchJson('/api/v2/experiments/run', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
        } catch {
          mode = 'fallback';
        }
      }
      await new Promise(r => setTimeout(r, 260));
      const spec = FALLBACK_EXPAND.experiment[nodeId]?.results?.[optionId];
      if (!spec) {
        return {
          id: 'exp-fallback',
          optionId,
          prediction,
          verdict: 'inconclusive',
          summary: '本地演示数据中未配置该实验结果，接入 /api/v2 后将运行真实副本。',
          rows: [],
          tier: 'experiment',
        };
      }
      const matched = (prediction === 'change') === Boolean(spec.changed);
      return {
        id: `exp-${Date.now()}`,
        optionId,
        prediction,
        verdict: matched ? 'supported' : 'conflict',
        summary: spec.summary,
        rows: spec.rows,
        tier: 'experiment',
      };
    },

    async attach(targetUrl) {
      if (mode === 'vscode') return rpc('attach.connect', { targetUrl, mode: 'launch-tab' });
      if (mode === 'http') {
        return fetchJson('/api/v2/attach', {
          method: 'POST',
          body: JSON.stringify({ targetUrl, mode: 'launch-tab' }),
        });
      }
      return { connected: true, sessionId: 'preview-local', targetUrl, simulated: true };
    },

    async disconnectAttach() {
      if (mode === 'vscode') return rpc('attach.disconnect');
      if (mode === 'http') return fetchJson('/api/v2/attach', { method: 'DELETE' });
      return { connected: false };
    },

    async captureAction() {
      if (mode === 'vscode') return rpc('attach.capture');
      if (mode === 'http') return fetchJson('/api/v2/attach/capture', { method: 'POST', body: '{}' });
      return null;
    },

    loadLayout(featureId) {
      if ((mode === 'http' || mode === 'vscode') && serverPositions) {
        const subset = {};
        for (const [k, v] of Object.entries(serverPositions)) {
          if (v && typeof v.x === 'number' && typeof v.y === 'number') subset[k] = v;
        }
        return Object.keys(subset).length ? subset : null;
      }
      return loadLocalCanvas()[featureId] || null;
    },

    saveLayout(featureId, positions) {
      const all = loadLocalCanvas();
      all[featureId] = positions;
      saveLocalCanvas(all);
      if (mode === 'http' || mode === 'vscode') {
        serverPositions = { ...(serverPositions || {}), ...positions };
        flushServerCanvas();
      }
    },

    loadNotes() {
      if ((mode === 'http' || mode === 'vscode') && Array.isArray(serverNotes)) {
        return structuredClone(serverNotes);
      }
      const local = loadLocalCanvas().__notes;
      return Array.isArray(local) ? local : [];
    },

    saveNotes(notes) {
      const clean = notes.map(n => ({
        id: n.id,
        nodeId: n.parentId || undefined,
        featureId: n.featureId || undefined,
        title: n.title || '工程批注',
        targetLabel: n.targetLabel || undefined,
        text: n.text || '',
        x: Math.round(n.x),
        y: Math.round(n.y),
        customW: n.customW || undefined,
        version: workspaceVersion,
      }));
      const all = loadLocalCanvas();
      all.__notes = clean;
      saveLocalCanvas(all);
      if (mode === 'http' || mode === 'vscode') {
        serverNotes = clean;
        flushServerCanvas();
      }
    },

    async getHubInfo() {
      if (mode === 'vscode') {
        try { return await rpc('hub.info'); } catch { return null; }
      }
      if (mode === 'http') {
        try { return await fetchJson('/api/v2/health'); } catch { return null; }
      }
      return null;
    },

    async setFocus(patch) {
      const payload = { ...patch, source: mode === 'vscode' ? 'vscode' : 'canvas' };
      if (mode === 'vscode') {
        rpc('focus.set', payload).catch(() => {});
        return;
      }
      if (mode === 'http') {
        fetchJson('/api/v2/focus', {
          method: 'POST',
          body: JSON.stringify(payload),
        }).catch(() => {});
      }
    },

    openSurfaceMenu() {
      if (vscodeApi) {
        vscodeApi.postMessage({ type: 'surfaceMenu' });
        return true;
      }
      return false;
    },

    async listDevServers() {
      if (mode === 'vscode') {
        try { return (await rpc('devServers'))?.servers || []; } catch { return []; }
      }
      if (mode === 'http') {
        try { return (await fetchJson('/api/v2/dev-servers'))?.servers || []; } catch { return []; }
      }
      return [];
    },

    sendToAgent(prompt, summary) {
      if (vscodeApi) {
        vscodeApi.postMessage({ type: 'sendToAgent', payload: { prompt, summary } });
        return true;
      }
      return false;
    },

    toggleFollowEditor() {
      if (vscodeApi) {
        vscodeApi.postMessage({ type: 'toggleFollowEditor' });
        return true;
      }
      return false;
    },

    async openInEditor(location) {
      if (!location?.file) return { handled: false };
      if (vscodeApi) {
        vscodeApi.postMessage({ type: 'openLocation', payload: location });
        return { handled: true, via: 'vscode' };
      }
      if (mode === 'http') {
        try {
          const res = await fetchJson('/api/v2/open-editor', {
            method: 'POST',
            body: JSON.stringify(location),
          });
          if (res?.handled) return { handled: true, via: 'hub-vscode' };
          if (res?.vscodeUri) {
            const a = document.createElement('a');
            a.href = res.vscodeUri;
            a.style.display = 'none';
            document.body.append(a);
            a.click();
            a.remove();
            return { handled: true, via: 'vscode-uri', vscodeUri: res.vscodeUri };
          }
        } catch {}
      }
      return { handled: false };
    },

    notifyReady() {
      vscodeApi?.postMessage({ type: 'canvas.ready' });
    },
  };
}
