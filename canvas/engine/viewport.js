// Selective First-Principles Camera Physics & Spatial Viewport Engine (MIT)
// Features:
// 1. Unified-clock critically-damped spring flight in (worldX, worldY, log(zoom)) space
//    with momentum handoff and zero overshoot.
// 2. Quantized mouse wheel vs 1:1 Precision Touchpad separation.
// 3. 32-stop Camera Navigation History (Alt+Left / Alt+Right).
// 4. Retina DPR-aware multi-LOD surface (dots / fine grid / clean) + snap guides & gap ticks.
// 5. Edge auto-scrolling while dragging cards near viewport borders.

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.6;
const GRID_STEP = 24;
const SNAP_STEP = 16;

const prefersReducedMotion = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Detect discrete mouse-wheel notches (Windows/Linux/macOS standard deltas)
// vs fractional continuous trackpad events.
function discreteWheelSteps(e) {
  if (e.deltaMode !== 0) return Math.max(-5, Math.min(5, e.deltaY));
  if (e.deltaX !== 0 || !Number.isFinite(e.deltaY) || e.deltaY === 0) return 0;
  for (const unit of [120, 100, 60, 48]) {
    if (Math.abs(e.deltaY) % unit === 0) {
      return Math.max(-5, Math.min(5, e.deltaY / unit));
    }
  }
  return 0;
}

// Critically-damped harmonic spring on a single time axis:
// f(t) = target + (d0 + (v0 + w * d0) * t) * exp(-w * t)
// Guaranteed monotonic no-overshoot when |v0| <= |d0| * w and same sign.
class SpringFlight {
  constructor({ startTime, x0, y0, z0, x1, y1, z1, anchorScreen, vx = 0, vy = 0, vLogZ = 0, omega = 22 }) {
    this.startTime = startTime;
    this.omega = omega;
    this.anchorScreen = anchorScreen || null; // when zooming around cursor

    this.x0 = x0; this.y0 = y0;
    this.x1 = x1; this.y1 = y1;
    this.lz0 = Math.log(z0);
    this.lz1 = Math.log(z1);

    const clampVel = (v, delta) =>
      v * delta <= 0 ? 0 : Math.sign(delta) * Math.min(Math.abs(v), Math.abs(delta) * omega);

    this.vx = clampVel(vx, x1 - x0);
    this.vy = clampVel(vy, y1 - y0);
    this.vlz = clampVel(vLogZ, this.lz1 - this.lz0);
  }

  sample(now) {
    const t = Math.max(0, (now - this.startTime) / 1000);
    const w = this.omega;
    const e = Math.exp(-w * t);

    const dx0 = this.x0 - this.x1;
    const dy0 = this.y0 - this.y1;
    const dlz0 = this.lz0 - this.lz1;

    const sx = dx0 * w + this.vx;
    const sy = dy0 * w + this.vy;
    const slz = dlz0 * w + this.vlz;

    const x = this.x1 + (dx0 + sx * t) * e;
    const y = this.y1 + (dy0 + sy * t) * e;
    const lz = this.lz1 + (dlz0 + slz * t) * e;
    const zoom = Math.exp(lz);

    const vx = (this.vx - sx * w * t) * e;
    const vy = (this.vy - sy * w * t) * e;
    const vLogZ = (this.vlz - slz * w * t) * e;

    const posDone = Math.hypot(x - this.x1, y - this.y1) * zoom < 0.15;
    const zoomDone = Math.abs(lz - this.lz1) < 0.0003;
    return { x, y, zoom, vx, vy, vLogZ, done: posDone && zoomDone };
  }
}

// 32-stop debounced camera trail for Alt+Left / Alt+Right navigation
class CameraTrail {
  constructor(limit = 32) {
    this.limit = limit;
    this.back = [];
    this.forward = [];
    this.lastContinuousAt = 0;
  }

  same(a, b) {
    if (!a || !b) return false;
    return Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2 && Math.abs(a.zoom - b.zoom) < 0.005;
  }

  push(stack, view) {
    if (this.same(stack.at(-1), view)) return;
    if (stack.length >= this.limit) stack.shift();
    stack.push({ x: view.x, y: view.y, zoom: view.zoom });
  }

  remember(view, { continuous = false } = {}) {
    const now = performance.now();
    if (continuous) {
      const recent = now - this.lastContinuousAt < 340;
      this.lastContinuousAt = now;
      if (recent) return;
    } else {
      this.lastContinuousAt = 0;
    }
    if (this.same(this.back.at(-1), view)) return;
    this.push(this.back, view);
    this.forward.length = 0;
  }

  step(current, direction) {
    const from = direction > 0 ? this.forward : this.back;
    const to = direction > 0 ? this.back : this.forward;
    this.lastContinuousAt = 0;
    while (from.length) {
      const next = from.pop();
      if (this.same(next, current)) continue;
      this.push(to, current);
      return next;
    }
    return null;
  }

  clear() {
    this.back.length = 0;
    this.forward.length = 0;
  }

  get canBack() { return this.back.length > 0; }
  get canForward() { return this.forward.length > 0; }
}

export function createViewport({ stage, world, gridCanvas, minimapCanvas, onTransform, onHistoryChange, getNodes }) {
  const state = {
    x: 0,
    y: 0,
    zoom: 1,
    vx: 0,
    vy: 0,
    tool: 'select',
    spaceDown: false,
    panning: false,
    panOrigin: null,
    lastX: 0,
    lastY: 0,
    lastTime: 0,
    flight: null,
    flightTarget: null,
    guides: [],          // Array<{ axis: 'x'|'y', at: number, from: number, to: number }>
    gapMarks: [],        // Array<{ x1, y1, x2, y2, label }>
    gridStyle: 'dots',   // 'dots' | 'lines' | 'none'
    edgeScroll: null,    // { activeFn, reprojectFn, clientX, clientY, lastTime }
  };

  const trail = new CameraTrail(32);
  const gridCtx = gridCanvas.getContext('2d');
  const miniCtx = minimapCanvas?.getContext('2d') || null;
  let rafId = 0;
  let dirty = true;

  function notifyHistory() {
    onHistoryChange?.({ canBack: trail.canBack, canForward: trail.canForward });
  }

  function schedule() {
    dirty = true;
    if (!rafId) rafId = requestAnimationFrame(tick);
  }

  function resizeGrid() {
    const dpr = window.devicePixelRatio || 1;
    const rect = stage.getBoundingClientRect();
    gridCanvas.width = Math.max(1, Math.round(rect.width * dpr));
    gridCanvas.height = Math.max(1, Math.round(rect.height * dpr));
    gridCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (minimapCanvas) {
      minimapCanvas.width = Math.round(168 * dpr);
      minimapCanvas.height = Math.round(106 * dpr);
      miniCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    schedule();
  }

  function screenToWorld(clientX, clientY) {
    const rect = stage.getBoundingClientRect();
    return {
      x: (clientX - rect.left - state.x) / state.zoom,
      y: (clientY - rect.top - state.y) / state.zoom,
    };
  }

  function applyTransform() {
    world.style.transform = `translate3d(${state.x.toFixed(2)}px, ${state.y.toFixed(2)}px, 0) scale(${state.zoom.toFixed(4)})`;
    drawGrid();
    drawMinimap();
    onTransform?.(state);
  }

  function drawGrid() {
    const rect = stage.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    gridCtx.clearRect(0, 0, w, h);

    const style = getComputedStyle(document.documentElement);
    const minorColor = style.getPropertyValue('--grid-minor').trim() || 'rgba(255,255,255,0.07)';
    const majorColor = style.getPropertyValue('--grid-major').trim() || 'rgba(255,255,255,0.16)';
    const lineColor = style.getPropertyValue('--grid-line').trim() || 'rgba(255,255,255,0.05)';
    const guideColor = style.getPropertyValue('--guide-line').trim() || 'rgba(60,200,160,0.7)';
    const accentBg = style.getPropertyValue('--bg-surface-elevated').trim() || '#22262d';

    const step = GRID_STEP * state.zoom;
    const majorStep = step * 5;

    if (state.gridStyle === 'lines' && step >= 14) {
      const s2 = step * 2;
      const startY = ((state.y % s2) + s2) % s2;
      const startX = ((state.x % s2) + s2) % s2;
      gridCtx.strokeStyle = lineColor;
      gridCtx.lineWidth = 1;
      gridCtx.beginPath();
      for (let gy = startY; gy < h; gy += s2) {
        const y = Math.round(gy) + 0.5;
        gridCtx.moveTo(0, y);
        gridCtx.lineTo(w, y);
      }
      for (let gx = startX; gx < w; gx += s2) {
        const x = Math.round(gx) + 0.5;
        gridCtx.moveTo(x, 0);
        gridCtx.lineTo(x, h);
      }
      gridCtx.stroke();
    } else if (state.gridStyle === 'dots') {
      if (step >= 12) {
        const startX = ((state.x % step) + step) % step;
        const startY = ((state.y % step) + step) % step;
        const dotR = state.zoom > 1.2 ? 1.15 : 0.95;
        gridCtx.fillStyle = minorColor;
        gridCtx.beginPath();
        for (let gx = startX; gx < w; gx += step) {
          for (let gy = startY; gy < h; gy += step) {
            gridCtx.rect(gx - dotR * 0.5, gy - dotR * 0.5, dotR * 1.4, dotR * 1.4);
          }
        }
        gridCtx.fill();
      }
      if (majorStep >= 28) {
        const startX = ((state.x % majorStep) + majorStep) % majorStep;
        const startY = ((state.y % majorStep) + majorStep) % majorStep;
        gridCtx.fillStyle = majorColor;
        gridCtx.beginPath();
        for (let gx = startX; gx < w; gx += majorStep) {
          for (let gy = startY; gy < h; gy += majorStep) {
            gridCtx.moveTo(gx + 1.35, gy);
            gridCtx.arc(gx, gy, 1.35, 0, Math.PI * 2);
          }
        }
        gridCtx.fill();
      }
    }

    // Precision alignment snap guides (span-bounded between matching cards)
    if (state.guides.length) {
      gridCtx.save();
      gridCtx.strokeStyle = guideColor;
      gridCtx.lineWidth = 1;
      gridCtx.setLineDash([4, 3]);
      for (const g of state.guides) {
        gridCtx.beginPath();
        if (g.axis === 'x') {
          const sx = Math.round(g.at * state.zoom + state.x) + 0.5;
          const sy1 = g.from * state.zoom + state.y;
          const sy2 = g.to * state.zoom + state.y;
          gridCtx.moveTo(sx, sy1);
          gridCtx.lineTo(sx, sy2);
        } else {
          const sy = Math.round(g.at * state.zoom + state.y) + 0.5;
          const sx1 = g.from * state.zoom + state.x;
          const sx2 = g.to * state.zoom + state.x;
          gridCtx.moveTo(sx1, sy);
          gridCtx.lineTo(sx2, sy);
        }
        gridCtx.stroke();
      }
      gridCtx.restore();
    }

    // Equal-spacing midpoint gap indicators (Figma-style crisp ticks + px pill)
    if (state.gapMarks.length) {
      gridCtx.save();
      gridCtx.strokeStyle = guideColor;
      gridCtx.fillStyle = guideColor;
      gridCtx.lineWidth = 1.25;
      gridCtx.font = '500 10px "SF Mono", Consolas, monospace';
      gridCtx.textAlign = 'center';
      gridCtx.textBaseline = 'middle';
      for (const m of state.gapMarks) {
        const sx1 = m.x1 * state.zoom + state.x;
        const sy1 = m.y1 * state.zoom + state.y;
        const sx2 = m.x2 * state.zoom + state.x;
        const sy2 = m.y2 * state.zoom + state.y;
        gridCtx.beginPath();
        gridCtx.moveTo(sx1, sy1);
        gridCtx.lineTo(sx2, sy2);
        // End caps
        const horiz = Math.abs(sy2 - sy1) < 1;
        if (horiz) {
          gridCtx.moveTo(sx1, sy1 - 4); gridCtx.lineTo(sx1, sy1 + 4);
          gridCtx.moveTo(sx2, sy2 - 4); gridCtx.lineTo(sx2, sy2 + 4);
        } else {
          gridCtx.moveTo(sx1 - 4, sy1); gridCtx.lineTo(sx1 + 4, sy1);
          gridCtx.moveTo(sx2 - 4, sy2); gridCtx.lineTo(sx2 + 4, sy2);
        }
        gridCtx.stroke();
        if (m.label && Math.hypot(sx2 - sx1, sy2 - sy1) > 34) {
          const mx = (sx1 + sx2) / 2;
          const my = (sy1 + sy2) / 2;
          const tw = gridCtx.measureText(m.label).width + 8;
          gridCtx.fillStyle = accentBg;
          gridCtx.fillRect(mx - tw / 2, my - 8, tw, 16);
          gridCtx.fillStyle = guideColor;
          gridCtx.fillText(m.label, mx, my);
        }
      }
      gridCtx.restore();
    }
  }

  function getContentBounds() {
    const nodes = getNodes?.() || [];
    if (!nodes.length) return { minX: -400, minY: -260, maxX: 800, maxY: 420 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.w);
      maxY = Math.max(maxY, n.y + n.h);
    }
    return { minX: minX - 100, minY: minY - 100, maxX: maxX + 100, maxY: maxY + 100 };
  }

  function drawMinimap() {
    if (!miniCtx || minimapCanvas.closest('[hidden]')) return;
    const W = 168, H = 106;
    const style = getComputedStyle(document.documentElement);
    miniCtx.clearRect(0, 0, W, H);
    miniCtx.fillStyle = style.getPropertyValue('--bg-surface-recessed').trim();
    miniCtx.fillRect(0, 0, W, H);

    const nodes = getNodes?.() || [];
    const rect = stage.getBoundingClientRect();
    const viewMinX = -state.x / state.zoom;
    const viewMinY = -state.y / state.zoom;
    const viewMaxX = (rect.width - state.x) / state.zoom;
    const viewMaxY = (rect.height - state.y) / state.zoom;

    const bounds = getContentBounds();
    const minX = Math.min(bounds.minX, viewMinX - 80);
    const minY = Math.min(bounds.minY, viewMinY - 80);
    const maxX = Math.max(bounds.maxX, viewMaxX + 80);
    const maxY = Math.max(bounds.maxY, viewMaxY + 80);
    const scale = Math.min((W - 14) / Math.max(1, maxX - minX), (H - 14) / Math.max(1, maxY - minY));
    const ox = (W - (maxX - minX) * scale) / 2 - minX * scale;
    const oy = (H - (maxY - minY) * scale) / 2 - minY * scale;

    for (const n of nodes) {
      miniCtx.fillStyle = n.selected
        ? style.getPropertyValue('--accent').trim()
        : n.isBranch
          ? style.getPropertyValue('--border-strong').trim()
          : style.getPropertyValue('--ink-muted').trim();
      miniCtx.fillRect(n.x * scale + ox, n.y * scale + oy, Math.max(4, n.w * scale), Math.max(3, n.h * scale));
    }

    miniCtx.strokeStyle = style.getPropertyValue('--accent').trim();
    miniCtx.lineWidth = 1.25;
    miniCtx.fillStyle = style.getPropertyValue('--accent-soft').trim();
    const vx = viewMinX * scale + ox;
    const vy = viewMinY * scale + oy;
    const vw = (viewMaxX - viewMinX) * scale;
    const vh = (viewMaxY - viewMinY) * scale;
    miniCtx.fillRect(vx, vy, vw, vh);
    miniCtx.strokeRect(vx, vy, vw, vh);

    minimapCanvas._map = { ox, oy, scale };
  }

  function edgeScrollVelocity(clientX, clientY) {
    const rect = stage.getBoundingClientRect();
    const margin = 52;
    const maxSpeed = 620; // px/sec
    const axisSpeed = (pos, min, max) => {
      if (pos < min + margin) return ((min + margin - pos) / margin) ** 1.6 * maxSpeed;
      if (pos > max - margin) return -(((pos - (max - margin)) / margin) ** 1.6) * maxSpeed;
      return 0;
    };
    return {
      dx: axisSpeed(clientX, rect.left, rect.right),
      dy: axisSpeed(clientY, rect.top, rect.bottom),
    };
  }

  function tick(now) {
    rafId = 0;
    let keepGoing = false;

    if (state.flight) {
      const s = state.flight.sample(now);
      if (state.flight.anchorScreen) {
        // Keep world anchor pixel-locked under cursor throughout the entire spring zoom
        const { sx, sy, wx, wy } = state.flight.anchorScreen;
        state.zoom = s.zoom;
        state.x = sx - wx * s.zoom;
        state.y = sy - wy * s.zoom;
      } else {
        // Interpolate world center smoothly in log-zoom space so panning & zooming feel unified
        const rect = stage.getBoundingClientRect();
        state.zoom = s.zoom;
        state.x = rect.width / 2 - s.x * s.zoom;
        state.y = rect.height / 2 - s.y * s.zoom;
      }
      dirty = true;
      if (s.done) {
        if (state.flightTarget) {
          state.x = state.flightTarget.x;
          state.y = state.flightTarget.y;
          state.zoom = state.flightTarget.zoom;
        }
        state.flight = null;
        state.flightTarget = null;
      } else {
        keepGoing = true;
      }
    } else if (!state.panning && (Math.abs(state.vx) > 0.08 || Math.abs(state.vy) > 0.08)) {
      state.x += state.vx;
      state.y += state.vy;
      state.vx *= 0.87;
      state.vy *= 0.87;
      dirty = true;
      keepGoing = true;
    } else {
      state.vx = 0;
      state.vy = 0;
    }

    if (state.edgeScroll) {
      const es = state.edgeScroll;
      if (!es.activeFn()) {
        state.edgeScroll = null;
      } else {
        const dt = es.lastTime ? Math.min(0.032, (now - es.lastTime) / 1000) : 0;
        es.lastTime = now;
        const v = edgeScrollVelocity(es.clientX, es.clientY);
        if (Math.abs(v.dx) > 1 || Math.abs(v.dy) > 1) {
          if (dt > 0) {
            state.x += v.dx * dt;
            state.y += v.dy * dt;
            es.reprojectFn(es.clientX, es.clientY);
            dirty = true;
          }
          keepGoing = true;
        } else {
          state.edgeScroll = null;
        }
      }
    }

    if (dirty) {
      dirty = false;
      applyTransform();
    }
    if (keepGoing) rafId = requestAnimationFrame(tick);
  }

  // Launch a critically-damped unified-clock flight to target camera (x, y, zoom)
  function flyTo(x, y, zoom, { instant = false, record = true, omega = 21, anchorScreen = null } = {}) {
    const clampedZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    if (record) {
      const origin = state.flightTarget || { x: state.x, y: state.y, zoom: state.zoom };
      trail.remember(origin);
      notifyHistory();
    }
    state.vx = 0;
    state.vy = 0;
    if (prefersReducedMotion() || instant) {
      state.flight = null;
      state.flightTarget = null;
      state.x = x;
      state.y = y;
      state.zoom = clampedZoom;
      schedule();
      return;
    }

    const now = performance.now();
    const rect = stage.getBoundingClientRect();
    // Preserve current analytical spring velocity if interrupting an active flight
    let vx = 0, vy = 0, vLogZ = 0;
    if (state.flight) {
      const cur = state.flight.sample(now);
      vx = cur.vx;
      vy = cur.vy;
      vLogZ = cur.vLogZ;
    }

    const curWorldCenterX = (rect.width / 2 - state.x) / state.zoom;
    const curWorldCenterY = (rect.height / 2 - state.y) / state.zoom;
    const dstWorldCenterX = (rect.width / 2 - x) / clampedZoom;
    const dstWorldCenterY = (rect.height / 2 - y) / clampedZoom;

    state.flightTarget = { x, y, zoom: clampedZoom };
    state.flight = new SpringFlight({
      startTime: now,
      x0: curWorldCenterX,
      y0: curWorldCenterY,
      z0: state.zoom,
      x1: dstWorldCenterX,
      y1: dstWorldCenterY,
      z1: clampedZoom,
      anchorScreen,
      vx,
      vy,
      vLogZ,
      omega,
    });
    schedule();
  }

  function zoomAroundInstant(factor, clientX, clientY) {
    state.flight = null;
    state.flightTarget = null;
    const rect = stage.getBoundingClientRect();
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, state.zoom * factor));
    const ratio = nextZoom / state.zoom;
    state.x = cx - (cx - state.x) * ratio;
    state.y = cy - (cy - state.y) * ratio;
    state.zoom = nextZoom;
    schedule();
  }

  function zoomAroundSpring(steps, clientX, clientY) {
    const rect = stage.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const baseZoom = state.flightTarget ? state.flightTarget.zoom : state.zoom;
    const baseX = state.flightTarget ? state.flightTarget.x : state.x;
    const baseY = state.flightTarget ? state.flightTarget.y : state.y;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, baseZoom * Math.pow(1.14, -steps)));
    const wx = (sx - baseX) / baseZoom;
    const wy = (sy - baseY) / baseZoom;
    const targetX = sx - wx * nextZoom;
    const targetY = sy - wy * nextZoom;

    trail.remember({ x: state.x, y: state.y, zoom: state.zoom }, { continuous: true });
    notifyHistory();

    flyTo(targetX, targetY, nextZoom, {
      record: false,
      omega: 28,
      anchorScreen: { sx, sy, wx, wy },
    });
  }

  function zoomByStep(dir) {
    const rect = stage.getBoundingClientRect();
    const baseZoom = state.flightTarget ? state.flightTarget.zoom : state.zoom;
    const baseX = state.flightTarget ? state.flightTarget.x : state.x;
    const baseY = state.flightTarget ? state.flightTarget.y : state.y;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, baseZoom * (dir > 0 ? 1.22 : 1 / 1.22)));
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const ratio = nextZoom / baseZoom;
    flyTo(cx - (cx - baseX) * ratio, cy - (cy - baseY) * ratio, nextZoom, { omega: 24 });
  }

  function fitView(padding = { left: 64, right: 64, top: 84, bottom: 92 }, instant = false, record = false) {
    const nodes = getNodes?.() || [];
    const rect = stage.getBoundingClientRect();
    if (!nodes.length) {
      flyTo(rect.width / 2, rect.height / 2, 1, { instant, record });
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.w);
      maxY = Math.max(maxY, n.y + n.h);
    }
    const availW = Math.max(240, rect.width - padding.left - padding.right);
    const availH = Math.max(200, rect.height - padding.top - padding.bottom);
    const contentW = Math.max(1, maxX - minX);
    const contentH = Math.max(1, maxY - minY);
    const zoom = Math.min(1.06, Math.max(MIN_ZOOM, Math.min(availW / contentW, availH / contentH)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const targetX = padding.left + availW / 2 - centerX * zoom;
    const targetY = padding.top + availH / 2 - centerY * zoom;
    flyTo(targetX, targetY, zoom, { instant, record, omega: 18 });
  }

  function focusBox(box, leftInset = 0) {
    const rect = stage.getBoundingClientRect();
    const availW = Math.max(260, rect.width - leftInset - 120);
    const availH = Math.max(220, rect.height - 190);
    const fitZoom = Math.min(availW / Math.max(1, box.w), availH / Math.max(1, box.h));
    const zoom = Math.min(1.15, Math.max(0.75, Math.min(Math.max(state.zoom, 0.92), fitZoom)));
    const cx = leftInset + (rect.width - leftInset) / 2;
    const cy = rect.height / 2;
    flyTo(cx - (box.x + box.w / 2) * zoom, cy - (box.y + box.h / 2) * zoom, zoom, { record: true, omega: 19 });
  }

  function navigateHistory(direction) {
    const current = state.flightTarget || { x: state.x, y: state.y, zoom: state.zoom };
    const next = trail.step(current, direction);
    notifyHistory();
    if (!next) return false;
    flyTo(next.x, next.y, next.zoom, { record: false, omega: 20 });
    return true;
  }

  function updateCursor() {
    if (state.panning) stage.dataset.cursor = 'grabbing';
    else if (state.spaceDown || state.tool === 'hand') stage.dataset.cursor = 'grab';
    else if (state.tool === 'marquee') stage.dataset.cursor = 'crosshair';
    else delete stage.dataset.cursor;
  }

  // Wheel & Precision Touchpad input routing
  stage.addEventListener('wheel', e => {
    if (e.target.closest('.code-well, .caller-list, .exp-body') && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      // Pinch-to-zoom (1:1 continuous)
      trail.remember({ x: state.x, y: state.y, zoom: state.zoom }, { continuous: true });
      notifyHistory();
      const factor = Math.exp(-e.deltaY * 0.0085);
      zoomAroundInstant(factor, e.clientX, e.clientY);
      return;
    }
    const steps = discreteWheelSteps(e);
    if (steps !== 0) {
      // Discrete mouse wheel notch → critically-damped cursor-anchored spring zoom
      zoomAroundSpring(steps, e.clientX, e.clientY);
    } else {
      // Continuous 2-finger trackpad pan → 1:1 immediate zero-lag
      state.flight = null;
      state.flightTarget = null;
      trail.remember({ x: state.x, y: state.y, zoom: state.zoom }, { continuous: true });
      notifyHistory();
      state.x -= e.deltaX;
      state.y -= e.deltaY;
      schedule();
    }
  }, { passive: false });

  // Pointer pan on empty canvas, middle button, Hand tool, or Space+drag
  stage.addEventListener('pointerdown', e => {
    const onCard = Boolean(e.target.closest('.node-card'));
    const marqueeIntent = !onCard && e.button === 0 && !state.spaceDown && (state.tool === 'marquee' || e.shiftKey);
    if (marqueeIntent) return;
    const shouldPan = e.button === 1 || state.tool === 'hand' || state.spaceDown || (!onCard && e.button === 0);
    if (!shouldPan) return;
    state.panning = true;
    state.panOrigin = { x: state.x, y: state.y, zoom: state.zoom };
    state.flight = null;
    state.flightTarget = null;
    state.vx = 0;
    state.vy = 0;
    state.lastX = e.clientX;
    state.lastY = e.clientY;
    state.lastTime = performance.now();
    stage.setPointerCapture(e.pointerId);
    updateCursor();
  });

  stage.addEventListener('pointermove', e => {
    if (!state.panning) return;
    const now = performance.now();
    const dx = e.clientX - state.lastX;
    const dy = e.clientY - state.lastY;
    const dt = Math.max(1, now - state.lastTime);
    state.x += dx;
    state.y += dy;
    state.vx = (dx / dt) * 13;
    state.vy = (dy / dt) * 13;
    state.lastX = e.clientX;
    state.lastY = e.clientY;
    state.lastTime = now;
    schedule();
  });

  function stopPan(e) {
    if (!state.panning) return;
    state.panning = false;
    if (state.panOrigin && Math.hypot(state.x - state.panOrigin.x, state.y - state.panOrigin.y) > 24) {
      trail.remember(state.panOrigin);
      notifyHistory();
    }
    state.panOrigin = null;
    if (prefersReducedMotion()) { state.vx = 0; state.vy = 0; }
    if (stage.hasPointerCapture?.(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    updateCursor();
    schedule();
  }

  stage.addEventListener('pointerup', stopPan);
  stage.addEventListener('pointercancel', stopPan);

  // Interactive minimap click & drag
  if (minimapCanvas) {
    let miniDragging = false;
    const jumpMini = e => {
      const map = minimapCanvas._map;
      if (!map) return;
      const r = minimapCanvas.getBoundingClientRect();
      const wx = (e.clientX - r.left - map.ox) / map.scale;
      const wy = (e.clientY - r.top - map.oy) / map.scale;
      const sr = stage.getBoundingClientRect();
      state.x = sr.width / 2 - wx * state.zoom;
      state.y = sr.height / 2 - wy * state.zoom;
      state.flight = null;
      state.flightTarget = null;
      schedule();
    };
    minimapCanvas.addEventListener('pointerdown', e => {
      miniDragging = true;
      trail.remember({ x: state.x, y: state.y, zoom: state.zoom });
      notifyHistory();
      minimapCanvas.setPointerCapture(e.pointerId);
      jumpMini(e);
    });
    minimapCanvas.addEventListener('pointermove', e => { if (miniDragging) jumpMini(e); });
    minimapCanvas.addEventListener('pointerup', e => {
      miniDragging = false;
      if (minimapCanvas.hasPointerCapture?.(e.pointerId)) minimapCanvas.releasePointerCapture(e.pointerId);
    });
  }

  window.addEventListener('resize', resizeGrid);
  resizeGrid();

  return {
    state,
    screenToWorld,
    schedule,
    animateTo(x, y, zoom, duration) {
      flyTo(x, y, zoom, { instant: duration === 0 });
    },
    flyTo,
    zoomByStep,
    fitView,
    focusBox,
    navigateHistory,
    clearHistory() {
      trail.clear();
      notifyHistory();
    },
    trackEdgeScroll(clientX, clientY, activeFn, reprojectFn) {
      const v = edgeScrollVelocity(clientX, clientY);
      if (Math.abs(v.dx) < 1 && Math.abs(v.dy) < 1) {
        state.edgeScroll = null;
        return;
      }
      if (!state.edgeScroll) {
        state.edgeScroll = { clientX, clientY, activeFn, reprojectFn, lastTime: performance.now() };
      } else {
        state.edgeScroll.clientX = clientX;
        state.edgeScroll.clientY = clientY;
      }
      schedule();
    },
    stopEdgeScroll() {
      state.edgeScroll = null;
    },
    setTool(tool) {
      state.tool = tool;
      updateCursor();
    },
    setSpace(down) {
      state.spaceDown = down;
      updateCursor();
    },
    setGuides(guides = [], gapMarks = []) {
      state.guides = guides;
      state.gapMarks = gapMarks;
      schedule();
    },
    setGridStyle(next) {
      state.gridStyle = next;
      schedule();
    },
    snap(value) {
      return Math.round(value / SNAP_STEP) * SNAP_STEP;
    },
  };
}
