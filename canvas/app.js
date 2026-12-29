// Glassbox V2 · Deep Spatial Infinite Canvas Controller (MIT)
// 100% open canvas + critically-damped camera + multi-select marquee & group drag +
// Undo/Redo command stack + contextual selection bar + card fold/resize +
// Engineering Notes synced to .glassbox/canvas.json (MCP readable) + multi-feature stacking.

import { createViewport } from './engine/viewport.js';
import { renderEdges } from './engine/edges.js';
import { createSnapSession } from './engine/snap.js';
import { createHistoryStack } from './engine/history.js';
import { computeArrangement } from './engine/arrange.js';
import { buildSpineCard, buildBranchCard, buildNoteCard } from './components/renderers.js';
import { createBridge } from './bridge.js';

const $ = id => document.getElementById(id);

const THEME_KEY = 'glassbox.v2.theme';
const ACCENT_KEY = 'glassbox.v2.accent';
const GRID_KEY = 'glassbox.v2.grid';
const SPINE_W = 296;
const SPINE_H = 132;
const SPINE_GAP_X = 84;
const BRANCH_GAP_Y = 52;

const GRID_STYLES = [
  { id: 'dots', label: '点阵' },
  { id: 'lines', label: '细格' },
  { id: 'none', label: '极简' },
];

const app = {
  workspace: null,
  filter: 'all',
  search: '',
  featureId: null,
  loadedFeatures: new Set(),
  graph: null,
  nodes: new Map(),           // id -> spine | branch | note
  edges: [],
  selectedIds: new Set(),
  citedId: null,
  returnPoint: null,          // { featureId, x, y, zoom, label }
  drawerOpen: false,
  drawerPinned: false,
  minimapOpen: false,
  gridIndex: 0,
  attachedUrl: null,
  hubInfo: null,
  surfaces: null,
  paletteIndex: 0,
  paletteItems: [],
};

let viewport;
let bridge;
let history;
let toastTimer = 0;
let citeTimer = 0;
let loadSeq = 0;

function toast(text, ms = 2200) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

function fitPadding() {
  return {
    left: app.drawerOpen && app.drawerPinned ? 320 : 64,
    right: 64,
    top: 84,
    bottom: 92,
  };
}

function primarySelectedId() {
  return app.selectedIds.size === 1 ? [...app.selectedIds][0] : null;
}

/* ==================== THEME (RIPPLE) & DYNAMIC ACCENT SEEDS ==================== */

const systemMedia = window.matchMedia('(prefers-color-scheme: light)');

function resolveTheme(choice) {
  if (choice === 'system') {
    if (document.body.classList.contains('vscode-light') || document.body.classList.contains('vscode-high-contrast-light')) {
      return 'light';
    }
    if (document.body.classList.contains('vscode-dark') || document.body.classList.contains('vscode-high-contrast')) {
      return 'dark';
    }
    return systemMedia.matches ? 'light' : 'dark';
  }
  return choice === 'light' ? 'light' : 'dark';
}

function commitTheme(choice) {
  document.documentElement.dataset.theme = resolveTheme(choice);
  try { localStorage.setItem(THEME_KEY, choice); } catch {}
  for (const btn of document.querySelectorAll('[data-theme-choice]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.themeChoice === choice));
  }
  viewport?.schedule();
}

function applyTheme(choice, sourceEvent) {
  const next = resolveTheme(choice);
  const current = document.documentElement.dataset.theme;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!sourceEvent || next === current || reduced || typeof document.startViewTransition !== 'function') {
    commitTheme(choice);
    return;
  }
  const rect = sourceEvent.currentTarget?.getBoundingClientRect();
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 60;
  const y = rect ? rect.top + rect.height / 2 : 34;
  const maxR = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const vt = document.startViewTransition(() => commitTheme(choice));
  vt.ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${maxR}px at ${x}px ${y}px)`] },
      { duration: 380, easing: 'cubic-bezier(0.2, 0, 0, 1)', pseudoElement: '::view-transition-new(root)' }
    );
  }).catch(() => {});
}

function applyAccent(name) {
  if (!name || name === 'emerald') delete document.documentElement.dataset.accent;
  else document.documentElement.dataset.accent = name;
  try { localStorage.setItem(ACCENT_KEY, name || 'emerald'); } catch {}
  for (const btn of document.querySelectorAll('[data-accent-choice]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.accentChoice === (name || 'emerald')));
  }
  viewport?.schedule();
}

function initTheme() {
  const isVsCodeHost = typeof window.acquireVsCodeApi === 'function';
  let saved = isVsCodeHost ? 'system' : 'dark';
  let savedAccent = 'emerald';
  try {
    saved = isVsCodeHost ? 'system' : (localStorage.getItem(THEME_KEY) || 'dark');
    savedAccent = localStorage.getItem(ACCENT_KEY) || 'emerald';
  } catch {}
  commitTheme(saved);
  applyAccent(savedAccent);

  if (isVsCodeHost && typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(() => commitTheme('system'));
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  systemMedia.addEventListener('change', () => {
    let current = isVsCodeHost ? 'system' : 'dark';
    try { current = isVsCodeHost ? 'system' : (localStorage.getItem(THEME_KEY) || 'dark'); } catch {}
    if (current === 'system') commitTheme('system');
  });
  for (const btn of document.querySelectorAll('[data-theme-choice]')) {
    btn.addEventListener('click', e => applyTheme(btn.dataset.themeChoice, e));
  }
  for (const btn of document.querySelectorAll('[data-accent-choice]')) {
    btn.addEventListener('click', () => {
      applyAccent(btn.dataset.accentChoice);
      $('accentPopover').hidden = true;
      $('accentBtn').setAttribute('aria-expanded', 'false');
    });
  }
  $('accentBtn').addEventListener('click', e => {
    e.stopPropagation();
    const pop = $('accentPopover');
    pop.hidden = !pop.hidden;
    $('accentBtn').setAttribute('aria-expanded', String(!pop.hidden));
  });
  document.addEventListener('click', e => {
    if (!$('accentPopover').hidden && !e.target.closest('#accentPopover, #accentBtn')) {
      $('accentPopover').hidden = true;
      $('accentBtn').setAttribute('aria-expanded', 'false');
    }
  });
}

/* ==================== SLIDE-OUT GLASS FEATURE DRAWER (WITH + STACK) ==================== */

function setDrawerOpen(open, filter) {
  if (filter) {
    app.filter = filter;
    for (const t of document.querySelectorAll('.filter-tab')) {
      t.setAttribute('aria-selected', String(t.dataset.filter === filter));
    }
  }
  app.drawerOpen = open;
  $('sidebar').classList.toggle('is-collapsed', !open);
  $('toggleDrawer').setAttribute('aria-expanded', String(open));
  renderSidebar();
}

function renderSidebar() {
  const ws = app.workspace;
  if (!ws) return;
  $('projectName').textContent = ws.rootName || 'Glassbox';
  const dirtyCount = ws.dirtyFiles?.length || 0;
  $('projectMeta').textContent = `${ws.branch || 'local'}${dirtyCount ? ` · ${dirtyCount} 文件变动` : ''}`;

  const diffFeatures = ws.features.filter(f => Boolean(f.diff));
  $('countAll').textContent = String(ws.features.length);
  $('countDiff').textContent = String(diffFeatures.length);
  $('topCountAll').textContent = String(ws.features.length);
  $('topCountDiff').textContent = String(diffFeatures.length);

  const q = app.search.trim().toLowerCase();
  const visible = ws.features.filter(f => {
    if (app.filter === 'diff' && !f.diff) return false;
    if (!q) return true;
    return `${f.name} ${f.entry?.file || ''} ${f.diff?.summary || ''}`.toLowerCase().includes(q);
  });

  const list = $('featureList');
  list.replaceChildren();
  if (!visible.length) {
    const empty = document.createElement('li');
    empty.style.cssText = 'padding:20px 10px;text-align:center;color:var(--ink-muted);font-size:12px';
    empty.textContent = app.filter === 'diff' ? '当前没有 Git 改动影响到的功能' : '没有匹配的功能';
    list.append(empty);
  } else {
    for (const f of visible) {
      const li = document.createElement('li');
      li.className = 'feature-li';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'feature-item';
      btn.setAttribute('aria-selected', String(app.loadedFeatures.has(f.id)));

      const top = document.createElement('div');
      top.className = 'feature-row-top';
      const name = document.createElement('span');
      name.className = 'feature-name';
      name.textContent = f.name;
      const badges = document.createElement('span');
      badges.className = 'feature-badges';
      if (f.hasRuntimeEvidence) {
        const dot = document.createElement('span');
        dot.className = 'tiny-dot observed';
        dot.title = '含实测运行证据';
        badges.append(dot);
      }
      if (f.diff) {
        const dot = document.createElement('span');
        dot.className = 'tiny-dot diff';
        dot.title = f.diff.summary || '最近 Git 改动涉及此功能';
        badges.append(dot);
      }
      top.append(name, badges);

      const meta = document.createElement('div');
      meta.className = 'feature-meta';
      const entry = document.createElement('span');
      entry.className = 'feature-entry';
      entry.textContent = f.entry ? `${f.entry.file}:${f.entry.line}` : '';
      meta.append(entry);
      if (f.diff) {
        const tag = document.createElement('span');
        tag.className = 'feature-diff-tag';
        tag.textContent = f.diff.status === 'impacted' ? '受影响' : `${f.diff.hunkCount} 处改动`;
        meta.append(tag);
      }
      btn.append(top, meta);
      btn.addEventListener('click', () => {
        loadFeature(f.id);
        if (!app.drawerPinned) setDrawerOpen(false);
      });

      const stackBtn = document.createElement('button');
      stackBtn.type = 'button';
      stackBtn.className = 'feature-stack-btn';
      stackBtn.title = '叠放到当前画布，对比多个功能的共用链路';
      stackBtn.setAttribute('aria-label', `将「${f.name}」叠放到当前画布`);
      stackBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
      stackBtn.addEventListener('click', e => {
        e.stopPropagation();
        stackFeature(f.id);
        if (!app.drawerPinned) setDrawerOpen(false);
      });

      li.append(btn, stackBtn);
      list.append(li);
    }
  }

  const dot = $('attachDot');
  const label = $('attachLabel');
  if (app.attachedUrl) {
    dot.classList.add('connected');
    label.textContent = app.attachedUrl.replace(/^https?:\/\//, '');
  } else {
    dot.classList.remove('connected');
    label.textContent = '附着页面';
  }
  $('dataSourceBadge').textContent = bridge.getMode() === 'fallback'
    ? '本地演示数据'
    : bridge.getMode() === 'vscode'
      ? 'VS Code 原生工作区'
      : '已连接本机 V2 引擎';
  renderHubStatus();
}

function renderHubStatus() {
  const dot = $('hubDot');
  const label = $('hubLabel');
  const statusEl = $('hubPopStatus');
  if (!dot || !label) return;
  const mode = bridge?.getMode();
  const s = app.surfaces || app.workspace?.surfaces || app.hubInfo?.surfaces || null;
  if (mode === 'fallback') {
    dot.classList.remove('connected');
    label.textContent = '演示模式';
    if (statusEl) statusEl.textContent = '本地演示数据';
    return;
  }
  dot.classList.add('connected');
  const active = [];
  if (s?.vscode) active.push('VS Code');
  if (s?.canvas) active.push('浏览器');
  if (s?.mcp) active.push('Agent');
  if (s?.cli) active.push('CLI');
  label.textContent = active.length > 1 ? `Hub · ${active.length} 端同步` : '联动';
  if (statusEl) {
    statusEl.textContent = active.length ? active.join(' · ') : (app.hubInfo?.origin?.replace(/^http:\/\//, '') || 'Hub 运行中');
  }
}

/* ==================== PERSISTENCE HELPERS ==================== */

function persistPositions() {
  if (!app.featureId) return;
  const positions = {};
  for (const n of app.nodes.values()) {
    if (!n.isBranch && !n.isNote) positions[n.id] = { x: Math.round(n.x), y: Math.round(n.y) };
  }
  bridge.saveLayout(app.featureId, positions);
}

function persistNotes() {
  const notes = [...app.nodes.values()].filter(n => n.isNote);
  bridge.saveNotes(notes);
}

/* ==================== CONTEXTUAL FLOATING SELECTION TOOLBAR ==================== */

function updateSelectionBar() {
  const bar = $('selectionBar');
  const selected = [...app.selectedIds].map(id => app.nodes.get(id)).filter(Boolean);
  if (!selected.length) {
    bar.hidden = true;
    return;
  }

  bar.replaceChildren();
  const s = viewport.state;

  if (selected.length === 1) {
    const node = selected[0];
    if (!node.isNote) {
      const noteBtn = document.createElement('button');
      noteBtn.type = 'button';
      noteBtn.className = 'is-accent';
      noteBtn.textContent = '+ 记批注';
      noteBtn.title = '在此节点旁添加工程批注（MCP 可读）';
      noteBtn.addEventListener('click', () => addNoteCard(node));
      bar.append(noteBtn);
    }

    const foldBtn = document.createElement('button');
    foldBtn.type = 'button';
    foldBtn.textContent = node.collapsed ? '展开' : '折叠';
    foldBtn.addEventListener('click', () => toggleFold(node.id));
    bar.append(foldBtn);

    if (!node.isBranch && !node.isNote) {
      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.textContent = node.locked ? '解锁' : '锁定位置';
      lockBtn.addEventListener('click', () => {
        node.locked = !node.locked;
        renderCanvas();
      });
      bar.append(lockBtn);
    }

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = bridge.getMode() === 'vscode' ? '发给 AI 对话' : '复制给 Agent';
    copyBtn.title = bridge.getMode() === 'vscode'
      ? '直接把该节点证据与行号发送到 IDE AI 对话'
      : '复制该节点位置与证据摘要，直接发给 AI 助手';
    copyBtn.addEventListener('click', () => copyEvidenceForAgent(selected));
    bar.append(copyBtn);
  } else {
    const count = document.createElement('span');
    count.className = 'sel-count';
    count.textContent = `已选 ${selected.length} 项`;
    bar.append(count);

    const actions = [
      ['left', '左对齐'],
      ['top', '顶对齐'],
      ...(selected.length >= 3 ? [['distributeX', '水平等距'], ['distributeY', '垂直等距']] : []),
      ['grid', '网格'],
    ];
    for (const [act, label] of actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', () => arrangeSelected(act, label));
      bar.append(b);
    }

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'is-accent';
    copyBtn.textContent = bridge.getMode() === 'vscode' ? '发给 AI 对话' : '复制证据给 Agent';
    copyBtn.addEventListener('click', () => copyEvidenceForAgent(selected));
    bar.append(copyBtn);
  }

  bar.hidden = false;

  // Obstacle-avoiding placement centered above selection bounds (or below if near top HUD)
  const minX = Math.min(...selected.map(n => n.x)) * s.zoom + s.x;
  const maxX = Math.max(...selected.map(n => n.x + n.w)) * s.zoom + s.x;
  const minY = Math.min(...selected.map(n => n.y)) * s.zoom + s.y;
  const maxY = Math.max(...selected.map(n => n.y + n.h)) * s.zoom + s.y;

  const bw = bar.offsetWidth || 260;
  const bh = 40;
  const left = Math.max(16, Math.min(window.innerWidth - bw - 16, (minX + maxX) / 2 - bw / 2));
  let top = minY - bh - 12;
  if (top < 66) top = maxY + 12;
  if (top > window.innerHeight - 116) top = 66;

  bar.style.left = `${Math.round(left)}px`;
  bar.style.top = `${Math.round(top)}px`;
}

function copyEvidenceForAgent(nodes) {
  const lines = ['[Glassbox 画布证据上下文]'];
  for (const n of nodes) {
    if (n.isNote) {
      lines.push(`- 批注（${n.targetLabel || '画布'}）：${n.text || '（空）'}`);
    } else {
      const loc = n.location ? `${n.location.file}:${n.location.line}` : (n.subtitle || '');
      lines.push(`- ${n.title} [${n.tier || 'static'}] ${loc}`);
    }
  }
  const text = lines.join('\n');
  if (bridge.sendToAgent(text, nodes[0]?.title || '画布证据')) {
    toast(`已将 ${nodes.length} 张卡片证据发往 IDE AI 对话`);
    return;
  }
  navigator.clipboard?.writeText(text).catch(() => {});
  toast(`已复制 ${nodes.length} 张卡片证据，可直接粘贴给 Agent`);
}

function arrangeSelected(action, label) {
  const cards = [...app.selectedIds].map(id => app.nodes.get(id)).filter(n => n && !n.locked);
  const nextPos = computeArrangement(cards, action);
  if (!nextPos.size) return;

  const before = new Map(cards.map(c => [c.id, { x: c.x, y: c.y }]));
  const apply = map => {
    for (const [id, pos] of map) {
      const n = app.nodes.get(id);
      if (n) { n.x = pos.x; n.y = pos.y; }
    }
    renderCanvas();
    persistPositions();
    persistNotes();
  };

  history.push({
    label: `排列：${label}`,
    undo: () => apply(before),
    redo: () => apply(nextPos),
  });
  apply(nextPos);
  toast(`已应用「${label}」`);
}

/* ==================== SPATIAL LAYOUT, MULTI-FEATURE STACKING & SPROUTING ==================== */

function layoutSpine(graph, savedPositions, { offsetY = 0, featureLabel = null } = {}) {
  const byLane = new Map();
  for (const n of graph.nodes || []) {
    const lane = n.lane ?? 0;
    if (!byLane.has(lane)) byLane.set(lane, []);
    byLane.get(lane).push(n);
  }
  const lanes = [...byLane.keys()].sort((a, b) => a - b);
  lanes.forEach((lane, colIdx) => {
    const items = byLane.get(lane);
    const totalH = items.length * SPINE_H + (items.length - 1) * 40;
    items.forEach((n, rowIdx) => {
      const saved = savedPositions?.[n.id];
      const x = saved?.x ?? colIdx * (SPINE_W + SPINE_GAP_X);
      const y = saved?.y ?? (offsetY + rowIdx * (SPINE_H + 40) - totalH / 2);
      app.nodes.set(n.id, {
        ...n,
        featureId: graph.featureId,
        featureLabel,
        x,
        y,
        w: SPINE_W,
        h: SPINE_H,
        isBranch: false,
      });
    });
  });
}

function getExpandedKinds(parentId) {
  const set = new Set();
  for (const n of app.nodes.values()) {
    if (n.isBranch && n.parentId === parentId) set.add(n.branchKind);
  }
  return set;
}

function measureNodeHeights() {
  for (const el of $('nodeLayer').children) {
    const n = app.nodes.get(el.dataset.nodeId);
    if (!n) continue;
    n.w = el.offsetWidth || n.w;
    n.h = el.offsetHeight || n.h;
  }
}

function pulseCite(nodeId) {
  app.citedId = nodeId;
  clearTimeout(citeTimer);
  citeTimer = setTimeout(() => {
    app.citedId = null;
    for (const el of $('nodeLayer').children) el.classList.remove('is-cited');
  }, 1150);
}

function setReturnPoint(label) {
  app.returnPoint = {
    featureId: app.featureId,
    x: viewport.state.x,
    y: viewport.state.y,
    zoom: viewport.state.zoom,
    label,
  };
  $('returnPillText').textContent = `返回「${label}」`;
  $('returnPill').hidden = false;
}

function focusNodeById(id, { cite = false } = {}) {
  const node = app.nodes.get(id);
  if (!node) return;
  app.selectedIds = new Set([id]);
  if (cite) pulseCite(id);
  renderCanvas();
  viewport.focusBox(node, app.drawerOpen && app.drawerPinned ? 300 : 0);
}

function toggleFold(nodeId) {
  const node = app.nodes.get(nodeId);
  if (!node) return;
  const prev = Boolean(node.collapsed);
  const setFold = val => {
    const n = app.nodes.get(nodeId);
    if (!n) return;
    n.collapsed = val;
    renderCanvas();
  };
  history.push({
    label: prev ? '展开卡片' : '折叠卡片',
    undo: () => setFold(prev),
    redo: () => setFold(!prev),
  });
  setFold(!prev);
}

function renderCanvas() {
  const layer = $('nodeLayer');
  layer.replaceChildren();

  for (const node of app.nodes.values()) {
    const selected = app.selectedIds.has(node.id);
    const cited = app.citedId === node.id;
    let card;
    if (node.isNote) {
      card = buildNoteCard(node, {
        selected,
        onSelect: selectNode,
        onFocus: focusNodeById,
        onToggleFold: toggleFold,
        onClose: deleteNoteCard,
        onDragStart: startNodeDrag,
        onResizeStart: startNodeResize,
        onNoteChange: () => persistNotes(),
      });
    } else if (node.isBranch) {
      card = buildBranchCard(node, {
        selected,
        cited,
        onSelect: selectNode,
        onFocus: focusNodeById,
        onToggleFold: toggleFold,
        onClose: closeBranch,
        onDragStart: startNodeDrag,
        onResizeStart: startNodeResize,
        onJumpSource: jumpToSource,
        onOpenFeature: id => {
          const curName = app.workspace?.features.find(f => f.id === app.featureId)?.name || '原功能';
          setReturnPoint(curName);
          loadFeature(id);
        },
        onStackFeature: (id, sharedNodeId) => stackFeature(id, sharedNodeId),
        onRunExperiment: handleExperimentAction,
      });
    } else {
      card = buildSpineCard(node, {
        selected,
        cited,
        expandedKinds: getExpandedKinds(node.id),
        onSelect: selectNode,
        onFocus: focusNodeById,
        onToggleFold: toggleFold,
        onSprout: toggleSprout,
        onDragStart: startNodeDrag,
        onJumpSource: jumpToSource,
      });
    }
    node.justCreated = false;
    layer.append(card);
  }

  measureNodeHeights();
  renderEdges($('edgesGroup'), app.edges, app.nodes, primarySelectedId());

  const hasBranches = [...app.nodes.values()].some(n => n.isBranch);
  $('resetBranchBtn').hidden = !hasBranches;
  updateSelectionBar();
  viewport.schedule();
}

function selectNode(id, additive = false) {
  if (!id) {
    if (!app.selectedIds.size) return;
    app.selectedIds.clear();
  } else if (additive) {
    if (app.selectedIds.has(id)) app.selectedIds.delete(id);
    else app.selectedIds.add(id);
  } else if (!app.selectedIds.has(id) || app.selectedIds.size > 1) {
    app.selectedIds = new Set([id]);
  }
  for (const el of $('nodeLayer').children) {
    el.classList.toggle('is-selected', app.selectedIds.has(el.dataset.nodeId));
  }
  renderEdges($('edgesGroup'), app.edges, app.nodes, primarySelectedId());
  updateSelectionBar();
  viewport.schedule();
}

function closeBranch(branchId) {
  const removedNode = app.nodes.get(branchId);
  if (!removedNode) return;
  const removedEdges = app.edges.filter(e => e.to === branchId || e.from === branchId);

  const remove = () => {
    app.nodes.delete(branchId);
    app.edges = app.edges.filter(e => e.to !== branchId && e.from !== branchId);
    app.selectedIds.delete(branchId);
    renderCanvas();
  };
  const restore = () => {
    app.nodes.set(branchId, removedNode);
    app.edges.push(...removedEdges);
    app.selectedIds = new Set([branchId]);
    renderCanvas();
  };

  history.push({ label: '收起子卡片', undo: restore, redo: remove });
  remove();
}

/* ==================== ENGINEERING NOTE CARDS (MCP-READABLE) ==================== */

function addNoteCard(anchorNode = null, worldPoint = null) {
  const id = `note:${Date.now()}`;
  const note = {
    id,
    isNote: true,
    justCreated: true,
    parentId: anchorNode?.id || null,
    featureId: app.featureId,
    title: '工程批注',
    targetLabel: anchorNode?.title || undefined,
    text: '',
    x: 0,
    y: 0,
    w: 300,
    h: 176,
  };
  if (anchorNode) {
    // Prefer open space ABOVE the anchor card (avoiding right-hand spine siblings), then BELOW
    const candidates = [
      { x: viewport.snap(anchorNode.x), y: viewport.snap(anchorNode.y - 216) },
      { x: viewport.snap(anchorNode.x), y: viewport.snap(anchorNode.y + anchorNode.h + 52) },
      { x: viewport.snap(anchorNode.x + anchorNode.w + 48), y: viewport.snap(anchorNode.y) },
    ];
    const overlaps = c => [...app.nodes.values()].some(
      n => c.x < n.x + n.w + 16 && c.x + 300 > n.x - 16 && c.y < n.y + n.h + 16 && c.y + 176 > n.y - 16
    );
    const pick = candidates.find(c => !overlaps(c)) || candidates[0];
    note.x = pick.x;
    note.y = pick.y;
  } else if (worldPoint) {
    note.x = viewport.snap(worldPoint.x - 150);
    note.y = viewport.snap(worldPoint.y - 60);
  } else {
    const rect = $('stage').getBoundingClientRect();
    const center = viewport.screenToWorld(rect.width / 2, rect.height / 2);
    note.x = viewport.snap(center.x - 150);
    note.y = viewport.snap(center.y - 60);
  }
  const linkEdge = anchorNode
    ? { id: `edge:${id}`, from: anchorNode.id, to: id, branch: true, shared: true, tier: 'static' }
    : null;

  const insert = () => {
    app.nodes.set(id, note);
    if (linkEdge) app.edges.push(linkEdge);
    app.selectedIds = new Set([id]);
    renderCanvas();
    persistNotes();
    const input = $('nodeLayer').querySelector(`[data-node-id="${CSS.escape(id)}"] textarea`);
    input?.focus();
  };
  const remove = () => {
    app.nodes.delete(id);
    if (linkEdge) app.edges = app.edges.filter(e => e.id !== linkEdge.id);
    app.selectedIds.delete(id);
    renderCanvas();
    persistNotes();
  };

  history.push({ label: '新建工程批注', undo: remove, redo: insert });
  insert();
}

function deleteNoteCard(noteId) {
  const note = app.nodes.get(noteId);
  if (!note) return;
  const linked = app.edges.filter(e => e.to === noteId || e.from === noteId);
  const remove = () => {
    app.nodes.delete(noteId);
    app.edges = app.edges.filter(e => e.to !== noteId && e.from !== noteId);
    app.selectedIds.delete(noteId);
    renderCanvas();
    persistNotes();
  };
  const restore = () => {
    app.nodes.set(noteId, note);
    app.edges.push(...linked);
    app.selectedIds = new Set([noteId]);
    renderCanvas();
    persistNotes();
  };
  history.push({ label: '删除工程批注', undo: restore, redo: remove });
  remove();
}

/* ==================== PROGRESSIVE SPROUTING ==================== */

async function toggleSprout(parentId, kind) {
  const branchId = `branch:${parentId}:${kind}`;
  if (app.nodes.has(branchId)) {
    closeBranch(branchId);
    return;
  }

  const parent = app.nodes.get(parentId);
  if (!parent) return;

  const payload = await bridge.expandNode(parentId, kind);
  if (!payload) {
    toast('当前节点暂无可展开的对应证据');
    return;
  }

  const isWide = ['timeline', 'experiment', 'source', 'diff'].includes(kind);
  const w = isWide ? 444 : 364;
  const h = kind === 'timeline' ? 200 : kind === 'experiment' ? 290 : 240;

  const above = kind === 'callers';
  const existingSiblings = [...app.nodes.values()].filter(
    n => n.isBranch && n.parentId === parentId && (n.branchKind === 'callers') === above
  );

  const x = viewport.snap(parent.x + (parent.w - w) / 2 + existingSiblings.length * (w + 24));
  const y = viewport.snap(above ? parent.y - h - BRANCH_GAP_Y : parent.y + parent.h + BRANCH_GAP_Y);

  const titleMap = {
    source: '源码切片',
    diff: 'Git 变动切片',
    callers: '共用此位置的功能',
    timeline: '执行时序与线程',
    experiment: '单变量对照实验',
  };

  const subtitle = (kind === 'source' || kind === 'diff') && payload.location
    ? `${payload.location.file}:${payload.location.line}`
    : parent.title;

  const branchNode = {
    id: branchId,
    parentId,
    branchKind: kind,
    isBranch: true,
    justCreated: true,
    title: titleMap[kind] || kind,
    subtitle,
    x,
    y,
    w,
    h,
    payload,
  };
  const branchEdge = {
    id: `edge:${branchId}`,
    from: parentId,
    to: branchId,
    tier: parent.tier,
    branch: true,
    shared: kind === 'callers',
  };

  app.nodes.set(branchId, branchNode);
  app.edges.push(branchEdge);
  app.selectedIds = new Set([branchId]);
  renderCanvas();

  const node = app.nodes.get(branchId);
  if (node) {
    const exactY = viewport.snap(above ? parent.y - node.h - BRANCH_GAP_Y : parent.y + parent.h + BRANCH_GAP_Y);
    if (exactY !== node.y) {
      node.y = exactY;
      const cardEl = $('nodeLayer').querySelector(`[data-node-id="${CSS.escape(branchId)}"]`);
      if (cardEl) cardEl.style.top = `${exactY}px`;
      renderEdges($('edgesGroup'), app.edges, app.nodes, primarySelectedId());
      updateSelectionBar();
      viewport.schedule();
    }
    viewport.focusBox(
      {
        x: Math.min(parent.x, node.x),
        y: Math.min(parent.y, node.y),
        w: Math.max(parent.x + parent.w, node.x + node.w) - Math.min(parent.x, node.x),
        h: Math.max(parent.y + parent.h, node.y + node.h) - Math.min(parent.y, node.y),
      },
      app.drawerOpen && app.drawerPinned ? 300 : 0
    );
  }
}

async function handleExperimentAction(branchId, runSpec) {
  const branch = app.nodes.get(branchId);
  if (!branch) return;
  if (!runSpec) {
    renderCanvas();
    return;
  }
  branch.expState.running = true;
  renderCanvas();
  try {
    const result = await bridge.runExperiment({
      featureId: app.featureId,
      nodeId: runSpec.nodeId,
      optionId: runSpec.optionId,
      prediction: runSpec.prediction,
    });
    branch.expState.result = result;
  } catch (err) {
    toast(`对照实验未完成：${err.message}`);
  } finally {
    branch.expState.running = false;
    renderCanvas();
  }
}

async function jumpToSource(location, fallbackSproutNodeId = null) {
  if (!location) return;
  const res = await bridge.openInEditor(location);
  if (res?.handled) {
    if (res.via === 'hub-vscode') {
      toast(`已在连接的 VS Code 中定位 ${location.file}:${location.line}`);
    } else if (res.via === 'vscode-uri') {
      toast(`正在用 VS Code 打开 ${location.file}:${location.line}`);
    }
    return;
  }
  if (fallbackSproutNodeId) {
    void toggleSprout(fallbackSproutNodeId, 'source');
    return;
  }
  const loc = `${location.file}:${location.line}`;
  navigator.clipboard?.writeText(loc).catch(() => {});
  toast(`已复制定位 ${loc}`);
}

/* ==================== MULTI-CARD GROUP DRAG, RESIZE & MARQUEE SELECTION ==================== */

function startNodeDrag(e, anchorId) {
  if (viewport.state.tool === 'hand' || viewport.state.spaceDown) return;
  const anchor = app.nodes.get(anchorId);
  if (!anchor || anchor.locked) return;
  e.stopPropagation();

  const draggingIds = app.selectedIds.has(anchorId)
    ? [...app.selectedIds].filter(id => { const n = app.nodes.get(id); return n && !n.locked; })
    : [anchorId];
  const draggingNodes = draggingIds.map(id => app.nodes.get(id)).filter(Boolean);
  if (!draggingNodes.length) return;

  const startWorld = viewport.screenToWorld(e.clientX, e.clientY);
  const origPositions = new Map(draggingNodes.map(n => [n.id, { x: n.x, y: n.y }]));
  const groupMinX = Math.min(...draggingNodes.map(n => n.x));
  const groupMinY = Math.min(...draggingNodes.map(n => n.y));
  const groupMaxX = Math.max(...draggingNodes.map(n => n.x + n.w));
  const groupMaxY = Math.max(...draggingNodes.map(n => n.y + n.h));
  const groupOrigin = { x: groupMinX, y: groupMinY, w: groupMaxX - groupMinX, h: groupMaxY - groupMinY };

  const snapSession = createSnapSession(groupOrigin);
  const draggingSet = new Set(draggingIds);
  const cardEls = new Map(
    draggingIds.map(id => [id, $('nodeLayer').querySelector(`[data-node-id="${CSS.escape(id)}"]`)])
  );
  const others = () => [...app.nodes.values()].filter(n => !draggingSet.has(n.id));

  let moved = false;
  let active = true;
  let shiftKey = e.shiftKey;
  let altKey = e.altKey;

  function projectAt(clientX, clientY) {
    const cur = viewport.screenToWorld(clientX, clientY);
    const rawDx = cur.x - startWorld.x;
    const rawDy = cur.y - startWorld.y;
    if (!moved && Math.hypot(rawDx, rawDy) < 3) return;
    moved = true;
    $('selectionBar').hidden = true;
    for (const el of cardEls.values()) el?.classList.add('is-dragging');

    const res = snapSession.update({
      rawDx,
      rawDy,
      clientX,
      clientY,
      zoom: viewport.state.zoom,
      others: others(),
      shift: shiftKey,
      alt: altKey,
    });

    const targetGroupX = res.snappedX || altKey ? res.x : viewport.snap(res.x);
    const targetGroupY = res.snappedY || altKey ? res.y : viewport.snap(res.y);
    const deltaX = targetGroupX - groupOrigin.x;
    const deltaY = targetGroupY - groupOrigin.y;

    for (const n of draggingNodes) {
      const orig = origPositions.get(n.id);
      n.x = orig.x + deltaX;
      n.y = orig.y + deltaY;
      const el = cardEls.get(n.id);
      if (el) {
        el.style.left = `${n.x}px`;
        el.style.top = `${n.y}px`;
      }
    }

    viewport.setGuides(res.guides, res.gapMarks);
    renderEdges($('edgesGroup'), app.edges, app.nodes, primarySelectedId());
    viewport.schedule();
  }

  const onMove = ev => {
    shiftKey = ev.shiftKey;
    altKey = ev.altKey;
    projectAt(ev.clientX, ev.clientY);
    if (moved) {
      viewport.trackEdgeScroll(ev.clientX, ev.clientY, () => active, projectAt);
    }
  };

  const onUp = () => {
    active = false;
    viewport.stopEdgeScroll();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    for (const el of cardEls.values()) el?.classList.remove('is-dragging');
    viewport.setGuides([], []);
    if (moved) {
      const afterPositions = new Map(draggingNodes.map(n => [n.id, { x: n.x, y: n.y }]));
      const apply = map => {
        for (const [id, p] of map) {
          const n = app.nodes.get(id);
          if (n) { n.x = p.x; n.y = p.y; }
        }
        renderCanvas();
        persistPositions();
        persistNotes();
      };
      history.push({
        label: draggingNodes.length > 1 ? `移动 ${draggingNodes.length} 张卡片` : '移动卡片',
        undo: () => apply(origPositions),
        redo: () => apply(afterPositions),
      });
      persistPositions();
      persistNotes();
    }
    updateSelectionBar();
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

function startNodeResize(e, nodeId) {
  const node = app.nodes.get(nodeId);
  if (!node) return;
  const cardEl = $('nodeLayer').querySelector(`[data-node-id="${CSS.escape(nodeId)}"]`);
  if (!cardEl) return;

  const startX = e.clientX;
  const origW = node.w || cardEl.offsetWidth;
  let nextW = origW;

  const onMove = ev => {
    const dw = (ev.clientX - startX) / viewport.state.zoom;
    nextW = Math.round(Math.max(280, Math.min(760, origW + dw)));
    node.customW = nextW;
    node.w = nextW;
    cardEl.style.width = `${nextW}px`;
    renderEdges($('edgesGroup'), app.edges, app.nodes, primarySelectedId());
    updateSelectionBar();
    viewport.schedule();
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    if (nextW !== origW) {
      const finalW = nextW;
      const applyW = w => {
        const n = app.nodes.get(nodeId);
        if (!n) return;
        n.customW = w;
        n.w = w;
        renderCanvas();
        if (n.isNote) persistNotes();
      };
      history.push({ label: '调整卡片宽度', undo: () => applyW(origW), redo: () => applyW(finalW) });
      if (node.isNote) persistNotes();
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

function bindMarqueeSelection() {
  const stage = $('stage');
  const boxEl = $('marqueeBox');

  stage.addEventListener('pointerdown', e => {
    const onCard = Boolean(e.target.closest('.node-card'));
    const marqueeIntent = !onCard && e.button === 0 && !viewport.state.spaceDown && (viewport.state.tool === 'marquee' || e.shiftKey);
    if (!marqueeIntent) return;

    const x0 = e.clientX;
    const y0 = e.clientY;
    const baseSelection = e.shiftKey ? new Set(app.selectedIds) : new Set();

    const onMove = ev => {
      const left = Math.min(x0, ev.clientX);
      const top = Math.min(y0, ev.clientY);
      const width = Math.abs(ev.clientX - x0);
      const height = Math.abs(ev.clientY - y0);
      boxEl.hidden = width < 4 && height < 4;
      boxEl.style.left = `${left}px`;
      boxEl.style.top = `${top}px`;
      boxEl.style.width = `${width}px`;
      boxEl.style.height = `${height}px`;

      const w1 = viewport.screenToWorld(left, top);
      const w2 = viewport.screenToWorld(left + width, top + height);
      const next = new Set(baseSelection);
      for (const n of app.nodes.values()) {
        const intersects = n.x < w2.x && n.x + n.w > w1.x && n.y < w2.y && n.y + n.h > w1.y;
        if (intersects) next.add(n.id);
      }
      app.selectedIds = next;
      for (const el of $('nodeLayer').children) {
        el.classList.toggle('is-selected', app.selectedIds.has(el.dataset.nodeId));
      }
      viewport.schedule();
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      boxEl.hidden = true;
      app.suppressNextStageClick = true;
      setTimeout(() => { app.suppressNextStageClick = false; }, 0);
      renderEdges($('edgesGroup'), app.edges, app.nodes, primarySelectedId());
      updateSelectionBar();
      if (viewport.state.tool === 'marquee') setTool('select');
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });
}

/* ==================== LOAD FEATURE & MULTI-FEATURE STACKING ==================== */

function restoreSavedNotes(featureId) {
  for (const saved of bridge.loadNotes()) {
    if (saved.featureId && saved.featureId !== featureId) continue;
    if (app.nodes.has(saved.id)) continue;
    app.nodes.set(saved.id, {
      ...saved,
      isNote: true,
      w: saved.customW || 300,
      h: 170,
    });
    if (saved.nodeId && app.nodes.has(saved.nodeId)) {
      app.edges.push({
        id: `edge:${saved.id}`,
        from: saved.nodeId,
        to: saved.id,
        branch: true,
        shared: true,
        tier: 'static',
      });
    }
  }
}

async function loadFeature(featureId, { instant = false, focusNodeId = null, broadcast = true } = {}) {
  const seq = ++loadSeq;
  const line = $('loadingLine');
  const layer = $('nodeLayer');
  const hadNodes = app.nodes.size > 0;
  if (hadNodes) {
    line?.classList.add('is-active');
    layer?.classList.add('is-loading');
  }

  let graph;
  try {
    graph = await bridge.getFeatureGraph(featureId);
  } finally {
    if (seq === loadSeq) {
      line?.classList.remove('is-active');
      layer?.classList.remove('is-loading');
    }
  }
  if (seq !== loadSeq) return;

  app.featureId = featureId;
  app.loadedFeatures = new Set([featureId]);
  app.selectedIds.clear();
  app.nodes.clear();
  history.clear();

  app.graph = graph;
  app.edges = [...(graph.edges || [])];

  const saved = bridge.loadLayout(featureId);
  layoutSpine(graph, saved);
  restoreSavedNotes(featureId);
  renderSidebar();
  renderCanvas();

  // Gentle staggered entrance on fresh spine cards (instant if reduced motion or initial boot)
  if (!instant && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    let idx = 0;
    for (const el of $('nodeLayer').children) {
      const n = app.nodes.get(el.dataset.nodeId);
      if (n && !n.isBranch && !n.isNote) {
        el.style.animationDelay = `${Math.min(idx * 24, 120)}ms`;
        el.classList.add('is-arriving');
        idx++;
      }
    }
  }

  const meta = app.workspace?.features.find(f => f.id === featureId);
  $('summaryFeature').textContent = meta?.name || featureId;
  $('summaryText').textContent = graph.summary || '';
  $('summaryBar').hidden = false;

  if (focusNodeId && app.nodes.has(focusNodeId)) {
    focusNodeById(focusNodeId, { cite: true });
  } else {
    viewport.fitView(fitPadding(), instant, false);
  }

  if (broadcast) {
    const primary = (focusNodeId && app.nodes.get(focusNodeId)) || graph.nodes?.[0];
    void bridge.setFocus({
      featureId,
      nodeId: primary?.id,
      location: primary?.location || meta?.entry,
      label: meta?.name || primary?.title,
    });
  }
}

// Overlay a second feature onto the SAME infinite canvas & auto-link shared code sites
async function stackFeature(featureId, hintSharedNodeId = null) {
  if (app.loadedFeatures.has(featureId)) {
    const first = [...app.nodes.values()].find(n => n.featureId === featureId && !n.isBranch);
    if (first) focusNodeById(first.id, { cite: true });
    return;
  }
  const graph = await bridge.getFeatureGraph(featureId);
  const meta = app.workspace?.features.find(f => f.id === featureId);
  const label = meta?.name || featureId;

  const existingMaxY = app.nodes.size
    ? Math.max(...[...app.nodes.values()].map(n => n.y + n.h))
    : 0;
  const offsetY = viewport.snap(existingMaxY + 128);

  layoutSpine(graph, null, { offsetY, featureLabel: label });
  app.edges.push(...(graph.edges || []));
  app.loadedFeatures.add(featureId);

  // Auto-detect shared file:line across stacked features and draw golden convergence edges
  const existingByLoc = new Map();
  for (const n of app.nodes.values()) {
    if (n.featureId === featureId || n.isBranch || n.isNote || !n.location) continue;
    existingByLoc.set(`${n.location.file}:${n.location.line}`, n);
  }
  let sharedCount = 0;
  for (const n of graph.nodes || []) {
    const key = n.location ? `${n.location.file}:${n.location.line}` : null;
    const match = (key && existingByLoc.get(key)) || (hintSharedNodeId && n.kind === 'handler' ? app.nodes.get(hintSharedNodeId) : null);
    if (match && match.id !== n.id) {
      app.edges.push({
        id: `shared:${n.id}:${match.id}`,
        from: n.id,
        to: match.id,
        label: '共用位置',
        tier: 'static',
        shared: true,
        branch: true,
      });
      sharedCount++;
    }
  }

  renderSidebar();
  renderCanvas();
  viewport.fitView(fitPadding(), false, true);
  toast(sharedCount
    ? `已叠放「${label}」，发现 ${sharedCount} 处共用位置`
    : `已将「${label}」叠放到当前画布`);
}

function tidyLayout() {
  if (!app.graph) return;
  const before = new Map([...app.nodes.values()].map(n => [n.id, { x: n.x, y: n.y }]));
  const spineNodes = [...app.nodes.values()].filter(n => !n.isBranch && !n.isNote && n.featureId === app.featureId);
  layoutSpine(app.graph, null);
  const after = new Map(spineNodes.map(n => {
    const updated = app.nodes.get(n.id);
    return [n.id, { x: updated.x, y: updated.y }];
  }));
  history.push({
    label: '整理画布布局',
    undo: () => {
      for (const [id, p] of before) { const n = app.nodes.get(id); if (n) { n.x = p.x; n.y = p.y; } }
      renderCanvas(); persistPositions();
    },
    redo: () => {
      for (const [id, p] of after) { const n = app.nodes.get(id); if (n) { n.x = p.x; n.y = p.y; } }
      renderCanvas(); persistPositions();
    },
  });
  bridge.saveLayout(app.featureId, {});
  renderCanvas();
  viewport.fitView(fitPadding(), false, true);
  toast('已整理画布布局');
}

function cycleGridStyle() {
  app.gridIndex = (app.gridIndex + 1) % GRID_STYLES.length;
  const style = GRID_STYLES[app.gridIndex];
  viewport.setGridStyle(style.id);
  $('gridStyleLabel').textContent = style.label;
  try { localStorage.setItem(GRID_KEY, style.id); } catch {}
}

function setMinimapOpen(open) {
  app.minimapOpen = open;
  $('minimapWrap').hidden = !open;
  const btn = $('toggleMinimap');
  if (btn) {
    btn.setAttribute('aria-pressed', String(open));
    btn.textContent = open ? '开启' : '关闭';
  }
  if (open) viewport.schedule();
}

/* ==================== COMMAND PALETTE (CMD/CTRL + K) ==================== */

function buildPaletteEntries(query) {
  const q = query.trim().toLowerCase();
  const matches = (title, meta) => !q || `${title} ${meta}`.toLowerCase().includes(q);
  const groups = [];

  const features = [];
  for (const f of app.workspace?.features || []) {
    const meta = f.diff ? `最近变动 · ${f.entry?.file || ''}` : (f.entry?.file || '');
    if (matches(f.name, meta)) {
      features.push({
        group: '功能入口',
        title: f.name,
        meta,
        run: () => loadFeature(f.id),
        stack: () => stackFeature(f.id),
      });
    }
  }
  if (features.length) groups.push({ label: '功能入口（Shift+Enter 叠放对比）', items: features });

  const nodes = [];
  for (const n of app.nodes.values()) {
    if (n.isBranch) continue;
    const title = n.title;
    const meta = n.subtitle || '';
    if (matches(title, meta)) {
      nodes.push({
        group: '当前画布节点',
        title,
        meta,
        run: () => focusNodeById(n.id, { cite: true }),
      });
    }
  }
  if (nodes.length) groups.push({ label: '当前画布节点', items: nodes });

  const actions = [
    { title: '在 VS Code 中打开当前位置', meta: 'O', run: () => openActiveLocationInVSCode() },
    { title: '复制当前焦点与批注给 Agent', meta: 'C', run: () => copyActiveContextForAgent() },
    { title: '复制 Agent (MCP) 接入配置', meta: 'MCP', run: () => copyMcpSetupSnippet() },
    { title: '新建工程批注（MCP 可读）', meta: 'N', run: () => addNoteCard(app.nodes.get(primarySelectedId())) },
    { title: '居中适配画布', meta: '0', run: () => viewport.fitView(fitPadding(), false, true) },
    { title: '整理节点布局', meta: 'L', run: tidyLayout },
    { title: '键盘快捷键速查', meta: '?', run: () => toggleShortcutsSheet(true) },
    ...(bridge.getMode() === 'vscode'
      ? [{ title: '切换画布跟随代码光标', meta: 'IDE', run: () => bridge.toggleFollowEditor() }]
      : [{ title: '切换功能目录抽屉', meta: 'B', run: () => setDrawerOpen(!app.drawerOpen) }]),
    { title: '切换画布底纹（点阵 / 细格 / 极简）', meta: 'Grid', run: cycleGridStyle },
    { title: '显示 / 隐藏缩略图', meta: 'M', run: () => setMinimapOpen(!app.minimapOpen) },
    { title: '附着到本地运行页面', meta: 'Attach', run: () => openAttachDialog() },
    ...(bridge.getMode() !== 'vscode'
      ? [
        { title: '切换深色外观', meta: 'Dark', run: () => applyTheme('dark') },
        { title: '切换浅色外观', meta: 'Light', run: () => applyTheme('light') },
      ]
      : []),
  ].filter(it => matches(it.title, it.meta));
  if (actions.length) groups.push({ label: '操作与跨端联动', items: actions });

  return groups;
}

function renderPalette() {
  const groups = buildPaletteEntries($('paletteInput').value);
  const flat = groups.flatMap(g => g.items);
  app.paletteItems = flat;
  app.paletteIndex = Math.min(app.paletteIndex, Math.max(0, flat.length - 1));
  const ul = $('paletteList');
  ul.replaceChildren();
  let flatIdx = 0;
  for (const g of groups) {
    const head = document.createElement('li');
    head.className = 'palette-group';
    head.setAttribute('role', 'presentation');
    head.textContent = g.label;
    ul.append(head);
    for (const it of g.items) {
      const idx = flatIdx++;
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-item';
      btn.setAttribute('aria-selected', String(idx === app.paletteIndex));
      btn.innerHTML = `<span class="palette-item-title"></span><span class="palette-item-meta"></span>`;
      btn.firstChild.textContent = it.title;
      btn.lastChild.textContent = it.meta;
      btn.addEventListener('click', e => {
        $('paletteDialog').close();
        if (e.shiftKey && it.stack) it.stack();
        else it.run();
      });
      li.append(btn);
      ul.append(li);
      if (idx === app.paletteIndex) {
        queueMicrotask(() => btn.scrollIntoView({ block: 'nearest' }));
      }
    }
  }
  if (!flat.length) {
    const empty = document.createElement('li');
    empty.className = 'palette-group';
    empty.style.padding = '18px 12px';
    empty.textContent = '没有匹配的功能、节点或操作';
    ul.append(empty);
  }
}

function toggleShortcutsSheet(force) {
  const sheet = $('shortcutsSheet');
  if (!sheet) return;
  const next = typeof force === 'boolean' ? force : sheet.hidden;
  sheet.hidden = !next;
}

/* ==================== SPATIAL KEYBOARD NAVIGATION (DEVELOPER FLOW) ==================== */

function ensureNodeInView(node) {
  if (!node) return;
  const s = viewport.state;
  const rect = $('stage').getBoundingClientRect();
  const sx1 = node.x * s.zoom + s.x;
  const sy1 = node.y * s.zoom + s.y;
  const sx2 = (node.x + node.w) * s.zoom + s.x;
  const sy2 = (node.y + node.h) * s.zoom + s.y;
  const padX = 76, padTop = 82, padBottom = 96;
  const comfortable = sx1 >= padX && sx2 <= rect.width - padX && sy1 >= padTop && sy2 <= rect.height - padBottom;
  if (!comfortable) {
    viewport.focusBox(node, app.drawerOpen && app.drawerPinned ? 300 : 0);
  }
}

function navigateSpatial(dx, dy) {
  const all = [...app.nodes.values()];
  if (!all.length) return;
  const cur = app.nodes.get(primarySelectedId());
  if (!cur) {
    const first = all.find(n => !n.isBranch && !n.isNote) || all[0];
    selectNode(first.id);
    ensureNodeInView(first);
    return;
  }
  const cx = cur.x + cur.w / 2;
  const cy = cur.y + cur.h / 2;
  let best = null;
  let bestScore = Infinity;
  for (const n of all) {
    if (n.id === cur.id) continue;
    const vx = (n.x + n.w / 2) - cx;
    const vy = (n.y + n.h / 2) - cy;
    const proj = vx * dx + vy * dy;
    if (proj <= 12) continue;
    const perp = Math.abs(vx * dy - vy * dx);
    // Favor cards clearly aligned along the travel axis
    if (perp > proj * 2.2 + 120) continue;
    const score = proj + perp * 2.4;
    if (score < bestScore) {
      bestScore = score;
      best = n;
    }
  }
  if (best) {
    selectNode(best.id);
    ensureNodeInView(best);
  }
}

function cycleSpineSelection(dir) {
  const spine = [...app.nodes.values()]
    .filter(n => !n.isBranch && !n.isNote)
    .sort((a, b) => (a.x - b.x) || (a.y - b.y));
  if (!spine.length) return;
  const curId = primarySelectedId();
  const idx = spine.findIndex(n => n.id === curId);
  const next = spine[(idx + dir + spine.length) % spine.length];
  selectNode(next.id);
  ensureNodeInView(next);
}

function openPalette() {
  const dlg = $('paletteDialog');
  $('paletteInput').value = '';
  app.paletteIndex = 0;
  renderPalette();
  dlg.showModal();
  $('paletteInput').focus();
}

async function connectToUrl(url) {
  if (!url) return;
  try {
    const res = await bridge.attach(url);
    app.attachedUrl = res.targetUrl || url;
    $('attachDialog').close();
    renderSidebar();
    toast(res.simulated ? `已就绪（演示模式）：${app.attachedUrl}` : `已附着到 ${app.attachedUrl}`);
  } catch (err) {
    toast(`连接失败：${err.message}`);
  }
}

function openAttachDialog() {
  $('attachDisconnect').hidden = !app.attachedUrl;
  if (app.attachedUrl) $('attachUrl').value = app.attachedUrl;
  const wrap = $('detectedServersWrap');
  const list = $('detectedServersList');
  if (wrap && list) {
    wrap.hidden = true;
    list.replaceChildren();
    bridge.listDevServers().then(servers => {
      if (!servers.length || !$('attachDialog').open) return;
      list.replaceChildren();
      for (const s of servers) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'server-chip';
        chip.title = `点击直接附着到 ${s.url}`;
        chip.innerHTML = '<span class="dot-live" aria-hidden="true"></span><span></span>';
        chip.lastChild.textContent = s.label || s.url;
        chip.addEventListener('click', () => {
          $('attachUrl').value = s.url;
          void connectToUrl(s.url);
        });
        list.append(chip);
      }
      wrap.hidden = false;
    }).catch(() => {});
  }
  $('attachDialog').showModal();
  $('attachUrl').focus();
}

function closeHubPopover() {
  const pop = $('hubPopover');
  if (pop) pop.hidden = true;
  $('hubBtn')?.setAttribute('aria-expanded', 'false');
}

async function openActiveLocationInVSCode() {
  closeHubPopover();
  const sel = app.nodes.get(primarySelectedId());
  const firstSpine = [...app.nodes.values()].find(n => !n.isBranch && !n.isNote && n.location);
  const meta = app.workspace?.features.find(f => f.id === app.featureId);
  const loc = sel?.location || firstSpine?.location || meta?.entry;
  if (!loc) {
    toast('当前画布暂无可跳转的源码位置');
    return;
  }
  await jumpToSource(loc);
}

function copyActiveContextForAgent() {
  closeHubPopover();
  const selected = [...app.selectedIds].map(id => app.nodes.get(id)).filter(Boolean);
  const notes = [...app.nodes.values()].filter(n => n.isNote);
  const list = selected.length ? [...selected, ...notes.filter(n => !selected.includes(n))] : [...app.nodes.values()].filter(n => !n.isBranch);
  if (!list.length) {
    toast('当前画布没有可复制的证据卡片');
    return;
  }
  copyEvidenceForAgent(list);
}

async function copyMcpSetupSnippet() {
  closeHubPopover();
  const info = app.hubInfo || await bridge.getHubInfo();
  const rootPath = info?.root || '.';
  const snippet = JSON.stringify({
    mcpServers: {
      glassbox: {
        command: 'glassbox',
        args: ['mcp', rootPath],
      },
    },
  }, null, 2);
  await navigator.clipboard?.writeText(snippet).catch(() => {});
  toast('已复制 Agent (MCP) 配置，接入后将共享当前 Hub 与批注');
}

async function copyCliCommand() {
  closeHubPopover();
  const info = app.hubInfo || await bridge.getHubInfo();
  const rootPath = info?.root ? `"${info.root}"` : '.';
  const cmd = `glassbox explore ${rootPath}`;
  await navigator.clipboard?.writeText(cmd).catch(() => {});
  toast('已复制 CLI 探索命令（终端按 g 可随时同步回画布）');
}

/* ==================== TOOLS & KEYBOARD SHORTCUTS ==================== */

function setTool(tool) {
  viewport.setTool(tool);
  $('toolSelect').setAttribute('aria-pressed', String(tool === 'select'));
  $('toolMarquee').setAttribute('aria-pressed', String(tool === 'marquee'));
  $('toolHand').setAttribute('aria-pressed', String(tool === 'hand'));
}

function bindEvents() {
  $('toggleDrawer').addEventListener('click', () => {
    if (app.drawerOpen && app.filter === 'all') setDrawerOpen(false);
    else setDrawerOpen(true, 'all');
  });
  $('toggleDiffDrawer').addEventListener('click', () => {
    if (app.drawerOpen && app.filter === 'diff') setDrawerOpen(false);
    else setDrawerOpen(true, 'diff');
  });
  $('hubBtn')?.addEventListener('click', async e => {
    e.stopPropagation();
    if (bridge.openSurfaceMenu()) return;
    const pop = $('hubPopover');
    if (!pop) return;
    const nextOpen = pop.hidden;
    pop.hidden = !nextOpen;
    $('hubBtn').setAttribute('aria-expanded', String(nextOpen));
    if (nextOpen) {
      app.hubInfo = await bridge.getHubInfo();
      if (app.hubInfo?.surfaces) app.surfaces = app.hubInfo.surfaces;
      renderHubStatus();
    }
  });
  $('hubOpenVSCode')?.addEventListener('click', () => { void openActiveLocationInVSCode(); });
  $('hubCopyAgent')?.addEventListener('click', () => copyActiveContextForAgent());
  $('hubCopyMcp')?.addEventListener('click', () => { void copyMcpSetupSnippet(); });
  $('hubCopyCli')?.addEventListener('click', () => { void copyCliCommand(); });
  $('followEditorBtn')?.addEventListener('click', () => { bridge.toggleFollowEditor(); });
  $('shortcutsBtn')?.addEventListener('click', e => {
    e.stopPropagation();
    toggleShortcutsSheet();
  });
  $('shortcutsClose')?.addEventListener('click', () => toggleShortcutsSheet(false));
  document.addEventListener('click', e => {
    if ($('hubPopover') && !$('hubPopover').hidden && !e.target.closest('#hubPopover, #hubBtn')) {
      closeHubPopover();
    }
    if ($('shortcutsSheet') && !$('shortcutsSheet').hidden && !e.target.closest('#shortcutsSheet, #shortcutsBtn')) {
      toggleShortcutsSheet(false);
    }
  });
  $('collapseSidebar').addEventListener('click', () => setDrawerOpen(false));
  $('pinDrawer').addEventListener('change', e => { app.drawerPinned = e.target.checked; });

  $('featureSearch').addEventListener('input', e => {
    app.search = e.target.value;
    renderSidebar();
  });

  for (const tab of document.querySelectorAll('.filter-tab')) {
    tab.addEventListener('click', () => {
      app.filter = tab.dataset.filter;
      for (const t of document.querySelectorAll('.filter-tab')) {
        t.setAttribute('aria-selected', String(t === tab));
      }
      renderSidebar();
    });
  }

  $('resetBranchBtn').addEventListener('click', () => {
    for (const n of [...app.nodes.values()]) {
      if (n.isBranch) app.nodes.delete(n.id);
    }
    app.edges = app.edges.filter(e => !e.branch || app.nodes.get(e.to)?.isNote);
    renderCanvas();
  });

  $('returnPill').addEventListener('click', async () => {
    const rp = app.returnPoint;
    if (!rp) return;
    $('returnPill').hidden = true;
    app.returnPoint = null;
    if (rp.featureId && rp.featureId !== app.featureId) {
      await loadFeature(rp.featureId, { instant: true });
    }
    viewport.flyTo(rp.x, rp.y, rp.zoom, { record: false });
  });

  $('undoBtn').addEventListener('click', () => {
    const label = history.undo();
    if (label) toast(`已撤销：${label}`);
  });
  $('redoBtn').addEventListener('click', () => {
    const label = history.redo();
    if (label) toast(`已重做：${label}`);
  });

  $('toolSelect').addEventListener('click', () => setTool('select'));
  $('toolMarquee').addEventListener('click', () => setTool('marquee'));
  $('toolHand').addEventListener('click', () => setTool('hand'));
  $('addNoteBtn').addEventListener('click', () => addNoteCard(app.nodes.get(primarySelectedId())));
  $('viewBack').addEventListener('click', () => viewport.navigateHistory(-1));
  $('viewForward').addEventListener('click', () => viewport.navigateHistory(1));
  $('zoomIn').addEventListener('click', () => viewport.zoomByStep(1));
  $('zoomOut').addEventListener('click', () => viewport.zoomByStep(-1));
  $('zoomReset').addEventListener('click', () => {
    const rect = $('stage').getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const ratio = 1 / viewport.state.zoom;
    viewport.flyTo(cx - (cx - viewport.state.x) * ratio, cy - (cy - viewport.state.y) * ratio, 1);
  });
  $('fitView').addEventListener('click', () => viewport.fitView(fitPadding(), false, true));
  $('tidyLayout').addEventListener('click', tidyLayout);
  $('gridStyleBtn').addEventListener('click', cycleGridStyle);
  $('toggleMinimap').addEventListener('click', () => setMinimapOpen(!app.minimapOpen));
  $('openPalette').addEventListener('click', openPalette);

  $('stage').addEventListener('click', e => {
    if (app.suppressNextStageClick) return;
    if (!e.target.closest('.node-card')) {
      selectNode(null);
      if (app.drawerOpen && !app.drawerPinned) setDrawerOpen(false);
    }
  });

  $('stage').addEventListener('dblclick', e => {
    if (e.target.closest('.node-card')) return;
    addNoteCard(null, viewport.screenToWorld(e.clientX, e.clientY));
  });

  bindMarqueeSelection();

  // Palette controls
  $('paletteInput').addEventListener('input', () => { app.paletteIndex = 0; renderPalette(); });
  $('paletteInput').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      app.paletteIndex = (app.paletteIndex + 1) % Math.max(1, app.paletteItems.length);
      renderPalette();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      app.paletteIndex = (app.paletteIndex - 1 + Math.max(1, app.paletteItems.length)) % Math.max(1, app.paletteItems.length);
      renderPalette();
    } else if (e.key === 'Enter' && app.paletteItems[app.paletteIndex]) {
      e.preventDefault();
      const item = app.paletteItems[app.paletteIndex];
      $('paletteDialog').close();
      if (e.shiftKey && item.stack) item.stack();
      else item.run();
    }
  });
  $('paletteDialog').addEventListener('click', e => {
    if (e.target === $('paletteDialog')) $('paletteDialog').close();
  });

  // Attach dialog
  $('attachBtn').addEventListener('click', openAttachDialog);
  $('attachClose').addEventListener('click', () => $('attachDialog').close());
  $('attachDialog').addEventListener('click', e => {
    if (e.target === $('attachDialog')) $('attachDialog').close();
  });
  $('attachForm').addEventListener('submit', async e => {
    e.preventDefault();
    const url = $('attachUrl').value.trim();
    if (!url) return;
    await connectToUrl(url);
  });
  $('attachDisconnect').addEventListener('click', async () => {
    await bridge.disconnectAttach().catch(() => {});
    app.attachedUrl = null;
    $('attachDialog').close();
    renderSidebar();
    toast('已断开本地页面附着');
  });

  $('captureBtn').addEventListener('click', async () => {
    if (!app.attachedUrl) {
      openAttachDialog();
      return;
    }
    $('captureBtn').classList.add('is-reading-glow');
    toast('监听中：请在你的浏览器中执行一次点击…', 5000);
    try {
      const res = await bridge.captureAction();
      if (res?.graph) {
        app.graph = res.graph;
        app.nodes.clear();
        app.edges = [...(res.graph.edges || [])];
        layoutSpine(res.graph, null);
        renderCanvas();
        viewport.fitView(fitPadding(), false, true);
        toast('已捕获真实操作轨迹');
      } else {
        toast('未检测到新的点击操作');
      }
    } catch (err) {
      toast(`抓取失败：${err.message}`);
    } finally {
      $('captureBtn').classList.remove('is-reading-glow');
    }
  });

  // Global keyboard shortcuts
  window.addEventListener('keydown', e => {
    const typing = e.target.closest('input, textarea, select');
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if ($('paletteDialog').open) $('paletteDialog').close();
      else openPalette();
      return;
    }
    if (typing) return;

    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      const label = e.shiftKey ? history.redo() : history.undo();
      if (label) toast((e.shiftKey ? '已重做：' : '已撤销：') + label);
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      const label = history.redo();
      if (label) toast(`已重做：${label}`);
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      viewport.setSpace(true);
      return;
    }
    if (e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      viewport.navigateHistory(-1);
      return;
    }
    if (e.altKey && e.key === 'ArrowRight') {
      e.preventDefault();
      viewport.navigateHistory(1);
      return;
    }

    if (e.key === '?') {
      e.preventDefault();
      toggleShortcutsSheet();
      return;
    }
    if (e.key === 'Tab' && !$('paletteDialog').open && !$('attachDialog').open) {
      e.preventDefault();
      cycleSpineSelection(e.shiftKey ? -1 : 1);
      return;
    }
    if (!e.altKey && !mod && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const vec = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      navigateSpatial(vec[0], vec[1]);
      return;
    }
    if (e.key === 'Enter' && !$('paletteDialog').open && !$('attachDialog').open) {
      const sel = app.nodes.get(primarySelectedId());
      if (sel) {
        e.preventDefault();
        if (sel.isNote) {
          $('nodeLayer').querySelector(`[data-node-id="${CSS.escape(sel.id)}"] textarea`)?.focus();
        } else if (!sel.isBranch && sel.expandables?.length) {
          const kind = sel.expandables.includes('diff') ? 'diff' : (sel.expandables.includes('source') ? 'source' : sel.expandables[0]);
          void toggleSprout(sel.id, kind);
        }
      }
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !mod) {
      const sel = app.nodes.get(primarySelectedId());
      if (sel?.isBranch) {
        e.preventDefault();
        closeBranch(sel.id);
        return;
      }
      if (sel?.isNote) {
        e.preventDefault();
        deleteNoteCard(sel.id);
        return;
      }
    }

    const k = e.key.toLowerCase();
    if (k === 'v') setTool('select');
    else if (k === 'r') setTool('marquee');
    else if (k === 'h') setTool('hand');
    else if (k === 'n') addNoteCard(app.nodes.get(primarySelectedId()));
    else if (k === 'o') void openActiveLocationInVSCode();
    else if (k === 'c' && !mod) copyActiveContextForAgent();
    else if (k === 'f') {
      const id = primarySelectedId();
      if (id) focusNodeById(id, { cite: true });
    }
    else if (k === 'b' && bridge.getMode() !== 'vscode') setDrawerOpen(!app.drawerOpen);
    else if (k === 'm') setMinimapOpen(!app.minimapOpen);
    else if (k === 'l') tidyLayout();
    else if (k === '0') viewport.fitView(fitPadding(), false, true);
    else if (k === '1') $('zoomReset').click();
    else if (e.key === '=' || e.key === '+') viewport.zoomByStep(1);
    else if (e.key === '-') viewport.zoomByStep(-1);
    else if (k === 'escape') {
      if ($('shortcutsSheet') && !$('shortcutsSheet').hidden) toggleShortcutsSheet(false);
      else if ($('accentPopover') && !$('accentPopover').hidden) {
        $('accentPopover').hidden = true;
        $('accentBtn')?.setAttribute('aria-expanded', 'false');
      }
      else if ($('hubPopover') && !$('hubPopover').hidden) closeHubPopover();
      else if (app.drawerOpen && !app.drawerPinned) setDrawerOpen(false);
      else selectNode(null);
    }
  });

  window.addEventListener('keyup', e => {
    if (e.code === 'Space') viewport.setSpace(false);
  });
}

/* ==================== BOOTSTRAP ==================== */

async function init() {
  initTheme();

  history = createHistoryStack(64, ({ canUndo, canRedo }) => {
    $('undoBtn').disabled = !canUndo;
    $('redoBtn').disabled = !canRedo;
  });

  viewport = createViewport({
    stage: $('stage'),
    world: $('world'),
    gridCanvas: $('gridCanvas'),
    minimapCanvas: $('minimap'),
    onTransform(s) {
      $('zoomReset').textContent = `${Math.round(s.zoom * 100)}%`;
      if (app.selectedIds.size) updateSelectionBar();
    },
    onHistoryChange({ canBack, canForward }) {
      $('viewBack').disabled = !canBack;
      $('viewForward').disabled = !canForward;
    },
    getNodes() {
      return [...app.nodes.values()].map(n => ({
        x: n.x, y: n.y, w: n.w, h: n.h,
        selected: app.selectedIds.has(n.id),
        isBranch: n.isBranch || n.isNote,
      }));
    },
  });

  try {
    const savedGrid = localStorage.getItem(GRID_KEY);
    const idx = GRID_STYLES.findIndex(g => g.id === savedGrid);
    if (idx >= 0) {
      app.gridIndex = idx;
      viewport.setGridStyle(GRID_STYLES[idx].id);
      $('gridStyleLabel').textContent = GRID_STYLES[idx].label;
    }
  } catch {}

  bridge = createBridge((eventName, payload) => {
    if (eventName === 'diff.updated' && app.workspace) {
      app.workspace.dirtyFiles = payload.dirtyFiles || [];
      bridge.getWorkspace().then(ws => {
        app.workspace = ws;
        renderSidebar();
      });
    } else if (eventName === 'trace.captured' && payload?.graph) {
      app.graph = payload.graph;
      app.nodes.clear();
      app.edges = [...(payload.graph.edges || [])];
      layoutSpine(payload.graph, null);
      renderCanvas();
      viewport.fitView(fitPadding(), false, true);
      toast('已接收到新抓取的运行链路');
    } else if (eventName === 'attach.changed') {
      app.attachedUrl = payload.connected ? payload.targetUrl : null;
      renderSidebar();
    } else if (eventName === 'surfaces.changed' && payload) {
      app.surfaces = payload;
      renderHubStatus();
    } else if (eventName === 'hub.ready' && payload) {
      app.hubInfo = payload;
      if (payload.surfaces) app.surfaces = payload.surfaces;
      renderHubStatus();
    } else if (eventName === 'focus.updated' && payload?.featureId) {
      const selfSource = bridge.getMode() === 'vscode' ? 'vscode' : 'canvas';
      if (payload.source === selfSource) return;
      const sourceLabel = { mcp: 'Agent', cli: 'CLI', vscode: 'VS Code', canvas: '画布' }[payload.source] || payload.source;
      if (app.featureId && app.featureId !== payload.featureId) {
        const curName = app.workspace?.features.find(f => f.id === app.featureId)?.name || '原功能';
        setReturnPoint(curName);
      }
      if (payload.featureId !== app.featureId) {
        void loadFeature(payload.featureId, { focusNodeId: payload.nodeId || null, broadcast: false });
      } else if (payload.nodeId && app.nodes.has(payload.nodeId)) {
        focusNodeById(payload.nodeId, { cite: true });
      }
      toast(`已同步来自 ${sourceLabel} 的焦点：${payload.label || payload.featureId}`);
    } else if (eventName === 'command.openFeature' && payload?.featureId) {
      void loadFeature(payload.featureId, { focusNodeId: payload.nodeId || null });
    } else if (eventName === 'command.followEditorState') {
      const enabled = Boolean(payload?.enabled);
      $('followEditorBtn')?.setAttribute('aria-pressed', String(enabled));
    } else if (eventName === 'command.editorSync' && payload?.featureId) {
      if (payload.featureId === app.featureId) {
        if (payload.nodeId && app.nodes.has(payload.nodeId)) {
          selectNode(payload.nodeId);
          pulseCite(payload.nodeId);
          ensureNodeInView(app.nodes.get(payload.nodeId));
        }
      } else {
        void loadFeature(payload.featureId, { focusNodeId: payload.nodeId || null, broadcast: false });
      }
    } else if (eventName === 'command.stackFeature' && payload?.featureId) {
      stackFeature(payload.featureId);
    } else if (eventName === 'command.refreshWorkspace') {
      bridge.getWorkspace().then(ws => {
        app.workspace = ws;
        renderSidebar();
      });
    }
  });

  document.documentElement.dataset.host = bridge.getMode();
  bindEvents();
  bridge.notifyReady();

  app.workspace = await bridge.getWorkspace({ preferCached: true });
  app.attachedUrl = app.workspace.attachStatus?.connected ? app.workspace.attachStatus.targetUrl : null;
  if (app.workspace.surfaces) app.surfaces = app.workspace.surfaces;
  renderSidebar();
  bridge.getHubInfo().then(info => {
    if (!info) return;
    app.hubInfo = info;
    if (info.surfaces) app.surfaces = info.surfaces;
    renderHubStatus();
  }).catch(() => {});

  const urlFeature = new URLSearchParams(location.search).get('feature')
    || window.__GLASSBOX_INITIAL_FEATURE__
    || app.workspace.focus?.featureId;
  const initialNode = window.__GLASSBOX_INITIAL_NODE__ || (urlFeature === app.workspace.focus?.featureId ? app.workspace.focus?.nodeId : null);
  const first = app.workspace.features.find(f => f.id === urlFeature)
    || app.workspace.features.find(f => Boolean(f.diff))
    || app.workspace.features[0];
  if (first) await loadFeature(first.id, { instant: true, focusNodeId: initialNode, broadcast: false });
}

init();
