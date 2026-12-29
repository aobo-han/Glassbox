// Tactile physical-tile card renderers with consistent 40px header chrome,
// 6-dot drag grip, focus-zoom action, clickable file:line pill, and progressive sprouting.

const TIER_LABEL = {
  observed: '已实测',
  static: '静态推导',
  experiment: '实验验证',
  unverified: '尚未确认',
};

const KIND_ICON = {
  trigger: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m13 5 7 7-7 7"/></svg>',
  handler: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
  network: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M12 3a13 13 0 0 0 0 18 13 13 0 0 0 0-18"/></svg>',
  state: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/></svg>',
  storage: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/></svg>',
  thread: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h10M4 18h14"/></svg>',
};

const EXPAND_META = {
  source: { label: '源码', icon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>' },
  diff: { label: '改动', icon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>' },
  callers: { label: '共用方', icon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>' },
  timeline: { label: '时序', icon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h9M9 12h11M6 17h10"/></svg>' },
  experiment: { label: '对照实验', icon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6A2 2 0 0 0 19 18l-5-9V3"/></svg>' },
};

const GRIP_SVG = '<svg width="12" height="14" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="3" r="1.2"/><circle cx="8.5" cy="3" r="1.2"/><circle cx="3.5" cy="8" r="1.2"/><circle cx="8.5" cy="8" r="1.2"/><circle cx="3.5" cy="13" r="1.2"/><circle cx="8.5" cy="13" r="1.2"/></svg>';
const FOCUS_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
const CLOSE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

const LOCK_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
const NOTE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const RESIZE_SVG = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M9 1 1 9M9 5 5 9"/></svg>';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function escapeHtml(s) {
  return s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

export function highlightCode(line) {
  const escaped = escapeHtml(line);
  const commentIdx = escaped.indexOf('//');
  const head = commentIdx >= 0 ? escaped.slice(0, commentIdx) : escaped;
  const tail = commentIdx >= 0 ? `<span class="syn-com">${escaped.slice(commentIdx)}</span>` : '';
  const colored = head
    .replace(/('(?:\\.|[^'])*'|"(?:\\.|[^"])*"|`(?:\\.|[^`])*`)/g, '<span class="syn-str">$1</span>')
    .replace(/\b(const|let|var|async|await|function|return|if|else|for|of|try|catch|import|export|from|new|throw|true|false|null)\b/g, '<span class="syn-kw">$1</span>')
    .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="syn-num">$1</span>')
    .replace(/\b([a-zA-Z_$][\w$]*)(?=\s*\()/g, '<span class="syn-fn">$1</span>');
  return colored + tail;
}

export function buildSpineCard(node, { selected, cited, expandedKinds, onSelect, onFocus, onToggleFold, onSprout, onDragStart, onJumpSource }) {
  const card = el(
    'article',
    'node-card'
      + (selected ? ' is-selected' : '')
      + (cited ? ' is-cited' : '')
      + (node.collapsed ? ' is-collapsed' : '')
      + (node.locked ? ' is-locked' : '')
      + (node.glowing ? ' is-reading-glow' : '')
  );
  card.dataset.nodeId = node.id;
  card.style.left = `${node.x}px`;
  card.style.top = `${node.y}px`;
  if (node.customW) card.style.width = `${node.customW}px`;

  if (node.lane > 0) card.append(el('span', 'port in'));
  card.append(el('span', 'port out'));

  // Consistent 40px header chrome with double-click fold + Focus button + 6-dot drag grip
  const chrome = el('header', 'card-chrome');
  chrome.title = '拖拽移动 · 双击折叠/展开';
  const left = el('div', 'chrome-left');
  const iconWrap = el('span', 'node-kind-icon');
  iconWrap.innerHTML = KIND_ICON[node.kind] || KIND_ICON.handler;
  const title = el('span', 'node-title', node.title);
  title.title = node.title;
  left.append(iconWrap, title);
  if (node.featureLabel) left.append(el('span', 'feature-origin-chip', node.featureLabel));

  const right = el('div', 'chrome-right');
  if (node.locked) {
    const lockMark = el('span', 'chrome-btn');
    lockMark.title = '位置已锁定';
    lockMark.innerHTML = LOCK_SVG;
    right.append(lockMark);
  }
  const focusBtn = el('button', 'chrome-btn');
  focusBtn.type = 'button';
  focusBtn.title = '聚焦此卡片';
  focusBtn.setAttribute('aria-label', '聚焦此卡片');
  focusBtn.innerHTML = FOCUS_SVG;
  focusBtn.addEventListener('click', e => {
    e.stopPropagation();
    onFocus(node.id);
  });
  const grip = el('span', 'drag-grip');
  grip.innerHTML = GRIP_SVG;
  right.append(focusBtn, grip);

  chrome.append(left, right);
  chrome.addEventListener('dblclick', e => {
    if (e.target.closest('button')) return;
    e.stopPropagation();
    onToggleFold(node.id);
  });
  chrome.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    onSelect(node.id, e.shiftKey);
    if (!node.locked) onDragStart(e, node.id);
  });
  card.append(chrome);

  // Body: clickable file:line pill + evidence tier pill + rich metrics / note / snapshot / diff
  const body = el('div', 'card-body');

  const locRow = el('div', 'loc-row');
  if (node.subtitle) {
    const locBtn = el('button', 'loc-pill', node.subtitle);
    locBtn.type = 'button';
    if (node.location?.file) {
      locBtn.dataset.openLoc = `${node.location.file}:${node.location.line || 1}`;
      locBtn.title = `在编辑器中分屏跳转或查看 ${node.location.file}:${node.location.line || 1}`;
    } else {
      locBtn.title = node.subtitle;
    }
    locBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (node.location) {
        onJumpSource(node.location, node.expandables?.includes('source') ? node.id : null);
      } else if (node.expandables?.includes('source')) {
        onSprout(node.id, 'source');
      }
    });
    locRow.append(locBtn);
  }
  const badge = el('span', 'tier-badge', TIER_LABEL[node.tier] || '静态推导');
  badge.dataset.tier = node.tier || 'static';
  if (node.tierNote) badge.title = node.tierNote;
  locRow.append(badge);
  body.append(locRow);

  if (node.diffStatus === 'modified' || node.diffStatus === 'added') {
    const diffBar = el('div', 'node-diff-note');
    diffBar.innerHTML = `<span class="dot-amber"></span><span>${node.diffStatus === 'added' ? '本次新增代码' : '最近 Git 改动涉及此节点'}</span>`;
    body.append(diffBar);
  }

  if (node.snapshot) {
    const snap = el('div', 'node-snap');
    if (node.snapshot.dataUrl) {
      const img = document.createElement('img');
      img.src = node.snapshot.dataUrl;
      img.alt = node.title;
      img.style.cssText = 'display:block;width:100%;height:74px;object-fit:cover';
      snap.append(img);
    } else if (node.snapshot.preview) {
      const box = el('div', 'node-snap-preview');
      const mini = el('div', 'snap-mini-ui');
      mini.append(
        el('span', 'snap-mini-text', node.snapshot.preview.context),
        el('span', 'snap-mini-btn', node.snapshot.preview.control)
      );
      box.append(mini);
      snap.append(box);
    }
    body.append(snap);
  }

  if (node.metrics?.length) {
    const list = el('div', 'node-metrics');
    for (const m of node.metrics) {
      const row = el('div', 'metric-row');
      row.append(el('span', 'metric-label', m.label));
      const val = el('span', 'metric-val', m.value);
      if (m.delta) val.dataset.delta = m.delta;
      row.append(val);
      list.append(row);
    }
    body.append(list);
  } else if (node.location?.symbol && node.location.symbol !== node.title) {
    body.append(el('p', 'node-note', `符号：${node.location.symbol}`));
  }

  card.append(body);

  // Progressive sprout action chips
  if (node.expandables?.length) {
    const actions = el('div', 'node-actions');
    for (const kind of node.expandables) {
      const meta = EXPAND_META[kind];
      if (!meta) continue;
      const chip = el('button', 'sprout-chip');
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(expandedKinds.has(kind)));
      chip.innerHTML = `${meta.icon}<span>${meta.label}</span>`;
      chip.addEventListener('click', e => {
        e.stopPropagation();
        onSprout(node.id, kind);
      });
      actions.append(chip);
    }
    card.append(actions);
  }

  card.addEventListener('pointerdown', e => onSelect(node.id, e.shiftKey));
  return card;
}

export function buildBranchCard(branch, { selected, cited, onSelect, onFocus, onToggleFold, onClose, onDragStart, onResizeStart, onJumpSource, onOpenFeature, onStackFeature, onRunExperiment }) {
  const wide = ['timeline', 'experiment', 'source', 'diff'].includes(branch.branchKind);
  const runningExp = branch.branchKind === 'experiment' && branch.expState?.running;
  const card = el(
    'article',
    'node-card '
      + (wide ? 'is-wide-branch' : 'is-branch')
      + (selected ? ' is-selected' : '')
      + (cited ? ' is-cited' : '')
      + (branch.collapsed ? ' is-collapsed' : '')
      + (branch.justCreated ? ' is-sprouting' : '')
      + (runningExp ? ' is-reading-glow' : '')
  );
  card.dataset.nodeId = branch.id;
  card.style.left = `${branch.x}px`;
  card.style.top = `${branch.y}px`;
  if (branch.customW) card.style.width = `${branch.customW}px`;

  // Same 40px structured header chrome (double-click to fold)
  const chrome = el('header', 'card-chrome');
  chrome.title = '拖拽移动 · 双击折叠/展开';
  const left = el('div', 'chrome-left');
  const meta = EXPAND_META[branch.branchKind];
  const iconWrap = el('span', 'node-kind-icon');
  iconWrap.innerHTML = meta?.icon || '';
  left.append(iconWrap, el('span', 'node-title', branch.title));
  if (branch.subtitle) left.append(el('span', 'branch-head-meta', branch.subtitle));

  const right = el('div', 'chrome-right');
  const focusBtn = el('button', 'chrome-btn');
  focusBtn.type = 'button';
  focusBtn.title = '聚焦此卡片';
  focusBtn.setAttribute('aria-label', '聚焦此卡片');
  focusBtn.innerHTML = FOCUS_SVG;
  focusBtn.addEventListener('click', e => {
    e.stopPropagation();
    onFocus(branch.id);
  });

  const closeBtn = el('button', 'chrome-btn');
  closeBtn.type = 'button';
  closeBtn.title = '收起此卡片';
  closeBtn.setAttribute('aria-label', '收起此卡片');
  closeBtn.innerHTML = CLOSE_SVG;
  closeBtn.addEventListener('click', e => {
    e.stopPropagation();
    onClose(branch.id);
  });

  const grip = el('span', 'drag-grip');
  grip.innerHTML = GRIP_SVG;
  right.append(focusBtn, closeBtn, grip);

  chrome.append(left, right);
  chrome.addEventListener('dblclick', e => {
    if (e.target.closest('button')) return;
    e.stopPropagation();
    onToggleFold(branch.id);
  });
  chrome.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    onSelect(branch.id, e.shiftKey);
    onDragStart(e, branch.id);
  });
  card.append(chrome);

  const payload = branch.payload;

  if ((branch.branchKind === 'source' || branch.branchKind === 'diff') && payload) {
    const well = el('div', 'code-well');
    for (const row of payload.lines || []) {
      const lineEl = el(
        'div',
        'code-line' + (row.focus ? ' is-focus' : '') + (row.diff === 'add' ? ' is-add' : '') + (row.diff === 'del' ? ' is-del' : '')
      );
      lineEl.append(
        el('span', 'code-ln', row.n ?? ''),
        el('span', 'code-mark', row.diff === 'add' ? '+' : row.diff === 'del' ? '-' : row.focus ? '›' : '')
      );
      const codeSpan = el('span', 'code-text');
      codeSpan.innerHTML = highlightCode(row.text);
      lineEl.append(codeSpan);
      well.append(lineEl);
    }
    card.append(well);
    queueMicrotask(() => {
      const focusEl = well.querySelector('.is-focus');
      if (focusEl) well.scrollTop = Math.max(0, focusEl.offsetTop - well.clientHeight / 2 + 14);
    });

    const foot = el('div', 'branch-foot');
    foot.append(el('span', '', payload.note || '源码切片'));
    const jump = el('button', 'link-btn', '在编辑器中打开 →');
    jump.type = 'button';
    jump.addEventListener('click', e => {
      e.stopPropagation();
      onJumpSource(payload.location);
    });
    foot.append(jump);
    card.append(foot);
  }

  if (branch.branchKind === 'callers' && payload) {
    const list = el('div', 'caller-list');
    for (const c of payload.sharedBy || []) {
      const row = el('div', 'caller-row');
      row.style.cursor = 'pointer';
      const main = el('div', 'caller-main');
      main.append(el('span', 'caller-name', c.featureName), el('span', 'caller-role', c.role));
      const rightSide = el('div', 'chrome-right');
      rightSide.append(el('span', 'caller-loc', `${c.callSite.file}:${c.callSite.line}`));
      if (c.featureId && onStackFeature) {
        const stackBtn = el('button', 'link-btn', '+叠放');
        stackBtn.type = 'button';
        stackBtn.title = '将此共用功能叠放到当前画布，对比共享节点';
        stackBtn.addEventListener('click', e => {
          e.stopPropagation();
          onStackFeature(c.featureId, branch.parentId);
        });
        rightSide.append(stackBtn);
      }
      row.append(main, rightSide);
      row.addEventListener('click', e => {
        e.stopPropagation();
        if (c.featureId) onOpenFeature(c.featureId);
        else onJumpSource(c.callSite);
      });
      list.append(row);
    }
    card.append(list);
    const foot = el('div', 'branch-foot');
    foot.append(el('span', '', `共 ${(payload.sharedBy || []).length} 条路径经过此位置`));
    card.append(foot);
  }

  if (branch.branchKind === 'timeline' && payload) {
    const body = el('div', 'timeline-body');
    const maxMs = Math.max(1, payload.totalMs || 100);
    for (const lane of payload.lanes || []) {
      const row = el('div', 'lane-row');
      row.append(el('span', 'lane-label', lane.name));
      const track = el('div', 'lane-track');
      for (const sp of lane.spans || []) {
        const leftPct = (sp.startMs / maxMs) * 100;
        const widthPct = Math.max(4, ((sp.endMs - sp.startMs) / maxMs) * 100);
        const bar = el('div', 'lane-span', sp.label);
        if (sp.status) bar.dataset.status = sp.status;
        bar.style.left = `${leftPct}%`;
        bar.style.width = `${Math.min(100 - leftPct, widthPct)}%`;
        bar.title = `${sp.label} (${sp.startMs}ms – ${sp.endMs}ms)`;
        track.append(bar);
      }
      row.append(track);
      body.append(row);
    }
    const axis = el('div', 'timeline-axis');
    axis.append(
      el('span', '', '0 ms'),
      el('span', '', `${Math.round(maxMs / 2)} ms`),
      el('span', '', `${maxMs} ms`)
    );
    body.append(axis);
    card.append(body);
  }

  if (branch.branchKind === 'experiment' && payload) {
    const body = el('div', 'exp-body');
    const state = branch.expState || (branch.expState = {
      optionId: payload.available?.[0]?.id || '',
      prediction: 'change',
      running: false,
      result: null,
    });

    const opts = el('div', 'exp-options');
    for (const opt of payload.available || []) {
      const btn = el('button', 'exp-option');
      btn.type = 'button';
      btn.setAttribute('aria-checked', String(state.optionId === opt.id));
      btn.append(
        el('span', 'exp-option-title', opt.label),
        el('span', 'exp-option-desc', `${opt.description} · 观察「${opt.metric}」`)
      );
      btn.addEventListener('click', e => {
        e.stopPropagation();
        state.optionId = opt.id;
        state.result = null;
        onRunExperiment(branch.id, null);
      });
      opts.append(btn);
    }
    body.append(opts);

    const predictRow = el('div', 'exp-predict-row');
    const pills = el('div', 'predict-pills');
    for (const [val, label] of [['same', '预测：不变'], ['change', '预测：会改变']]) {
      const p = el('button', 'predict-pill', label);
      p.type = 'button';
      p.setAttribute('aria-pressed', String(state.prediction === val));
      p.addEventListener('click', e => {
        e.stopPropagation();
        state.prediction = val;
        onRunExperiment(branch.id, null);
      });
      pills.append(p);
    }
    const runBtn = el('button', 'btn-primary', state.running ? '隔离运行中…' : '确认运行对照');
    runBtn.type = 'button';
    runBtn.disabled = state.running || !state.optionId;
    runBtn.addEventListener('click', e => {
      e.stopPropagation();
      onRunExperiment(branch.id, {
        nodeId: branch.parentId,
        optionId: state.optionId,
        prediction: state.prediction,
      });
    });
    predictRow.append(pills, runBtn);
    body.append(predictRow);

    if (state.result) {
      const res = state.result;
      const box = el('div', 'exp-result');
      const vRow = el('div', 'exp-verdict-row');
      const verdictText = { supported: '符合预测', conflict: '与预测冲突', inconclusive: '证据不足' }[res.verdict] || res.verdict;
      const vBadge = el('span', 'tier-badge', verdictText);
      vBadge.dataset.tier = res.verdict === 'supported' ? 'observed' : res.verdict === 'conflict' ? 'conflict' : 'unverified';
      vRow.append(el('span', 'metric-label', res.summary), vBadge);
      box.append(vRow);

      const table = el('table', 'exp-table');
      table.innerHTML = '<thead><tr><th>观察项</th><th>基准副本</th><th>改动副本</th></tr></thead>';
      const tbody = document.createElement('tbody');
      for (const r of res.rows || []) {
        const tr = el('tr', r.changed ? 'is-changed' : '');
        tr.append(el('td', '', r.name), el('td', '', r.baseline), el('td', '', r.variant));
        tbody.append(tr);
      }
      table.append(tbody);
      box.append(table);
      body.append(box);
    }
    card.append(body);
  }

  // Corner resize handle for branch cards
  const resizeGrip = el('div', 'resize-grip');
  resizeGrip.title = '拖拽调整卡片宽度';
  resizeGrip.innerHTML = RESIZE_SVG;
  resizeGrip.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.stopPropagation();
    onResizeStart?.(e, branch.id);
  });
  card.append(resizeGrip);

  card.addEventListener('pointerdown', e => onSelect(branch.id, e.shiftKey));
  return card;
}

export function buildNoteCard(note, { selected, onSelect, onFocus, onToggleFold, onClose, onDragStart, onResizeStart, onNoteChange }) {
  const card = el(
    'article',
    'node-card is-note'
      + (selected ? ' is-selected' : '')
      + (note.collapsed ? ' is-collapsed' : '')
      + (note.justCreated ? ' is-sprouting' : '')
  );
  card.dataset.nodeId = note.id;
  card.style.left = `${note.x}px`;
  card.style.top = `${note.y}px`;
  if (note.customW) card.style.width = `${note.customW}px`;

  const chrome = el('header', 'card-chrome');
  chrome.title = '工程批注（同步至 .glassbox/canvas.json，供 Agent 通过 MCP 读取）';
  const left = el('div', 'chrome-left');
  const iconWrap = el('span', 'node-kind-icon');
  iconWrap.style.color = 'var(--tier-diff)';
  iconWrap.innerHTML = NOTE_SVG;
  left.append(iconWrap, el('span', 'node-title', note.title || '工程批注'));
  if (note.targetLabel) left.append(el('span', 'branch-head-meta', note.targetLabel));

  const right = el('div', 'chrome-right');
  const focusBtn = el('button', 'chrome-btn');
  focusBtn.type = 'button';
  focusBtn.title = '聚焦此批注';
  focusBtn.innerHTML = FOCUS_SVG;
  focusBtn.addEventListener('click', e => { e.stopPropagation(); onFocus(note.id); });

  const closeBtn = el('button', 'chrome-btn');
  closeBtn.type = 'button';
  closeBtn.title = '删除批注';
  closeBtn.innerHTML = CLOSE_SVG;
  closeBtn.addEventListener('click', e => { e.stopPropagation(); onClose(note.id); });

  const grip = el('span', 'drag-grip');
  grip.innerHTML = GRIP_SVG;
  right.append(focusBtn, closeBtn, grip);
  chrome.append(left, right);

  chrome.addEventListener('dblclick', e => {
    if (e.target.closest('button')) return;
    e.stopPropagation();
    onToggleFold(note.id);
  });
  chrome.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    onSelect(note.id, e.shiftKey);
    onDragStart(e, note.id);
  });
  card.append(chrome);

  const body = el('div', 'note-body');
  const area = document.createElement('textarea');
  area.className = 'note-input';
  area.placeholder = '记下排查结论或给 Agent 的修改约束，例如：「保留 422 校验，失败时不再触发 GET /api/tasks」…';
  area.value = note.text || '';
  area.addEventListener('pointerdown', e => e.stopPropagation());
  area.addEventListener('input', () => {
    note.text = area.value;
    onNoteChange(note);
  });
  body.append(area);
  card.append(body);

  const foot = el('div', 'branch-foot');
  foot.append(el('span', '', '同步至 .glassbox/canvas.json · MCP 可读'));
  card.append(foot);

  const resizeGrip = el('div', 'resize-grip');
  resizeGrip.title = '拖拽调整卡片宽度';
  resizeGrip.innerHTML = RESIZE_SVG;
  resizeGrip.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.stopPropagation();
    onResizeStart?.(e, note.id);
  });
  card.append(resizeGrip);

  card.addEventListener('pointerdown', e => onSelect(note.id, e.shiftKey));
  return card;
}
