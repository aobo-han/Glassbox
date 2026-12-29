// Smooth outward-normal cubic Bézier SVG edge renderer
// Curvature reach scales organically with endpoint distance so multi-branch
// sprouts and fan-out spines never kink or tangle.

const NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  }
  return el;
}

function cubicMidpoint(x1, y1, c1x, c1y, c2x, c2y, x2, y2) {
  return {
    x: 0.125 * (x1 + 3 * c1x + 3 * c2x + x2),
    y: 0.125 * (y1 + 3 * c1y + 3 * c2y + y2),
  };
}

export function renderEdges(edgesGroup, edges, nodeMap, selectedId) {
  edgesGroup.replaceChildren();

  for (const edge of edges) {
    const a = nodeMap.get(edge.from);
    const b = nodeMap.get(edge.to);
    if (!a || !b) continue;

    const isBranch = Boolean(edge.branch);
    let x1, y1, c1x, c1y, c2x, c2y, x2, y2;

    if (isBranch) {
      // Connect top/bottom centers with outward vertical normals
      const above = b.y + b.h / 2 < a.y + a.h / 2;
      x1 = a.x + a.w / 2;
      y1 = above ? a.y : a.y + a.h;
      x2 = b.x + b.w / 2;
      y2 = above ? b.y + b.h : b.y;
      const dist = Math.hypot(x2 - x1, y2 - y1);
      const reach = Math.max(28, Math.min(110, dist * 0.42));
      c1x = x1;
      c1y = above ? y1 - reach : y1 + reach;
      c2x = x2;
      c2y = above ? y2 + reach : y2 - reach;
    } else {
      // Horizontal execution spine with distance-adaptive outward reach
      const leftToRight = a.x + a.w / 2 <= b.x + b.w / 2;
      x1 = leftToRight ? a.x + a.w : a.x;
      y1 = a.y + a.h / 2;
      x2 = leftToRight ? b.x : b.x + b.w;
      y2 = b.y + b.h / 2;
      const dist = Math.hypot(x2 - x1, y2 - y1);
      const reach = Math.max(36, Math.min(130, dist * 0.42));
      c1x = leftToRight ? x1 + reach : x1 - reach;
      c1y = y1;
      c2x = leftToRight ? x2 - reach : x2 + reach;
      c2y = y2;
    }

    const d = `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`;
    const mid = cubicMidpoint(x1, y1, c1x, c1y, c2x, c2y, x2, y2);

    const related = !selectedId || edge.from === selectedId || edge.to === selectedId;
    const marker = edge.shared
      ? 'url(#arrow-shared)'
      : edge.tier === 'observed'
        ? 'url(#arrow-observed)'
        : 'url(#arrow-static)';

    const path = svgEl('path', {
      d,
      class: 'edge-path' + (selectedId ? (related ? ' is-highlight' : ' is-dim') : ''),
      'data-tier': edge.tier || 'static',
      'data-shared': edge.shared ? 'true' : undefined,
      'data-branch': isBranch ? 'true' : undefined,
      'marker-end': isBranch ? undefined : marker,
    });
    edgesGroup.append(path);

    if (!isBranch && edge.tier === 'observed' && related) {
      edgesGroup.append(svgEl('path', { d, class: 'edge-flow' }));
    }

    if (edge.label) {
      const textLen = Math.min(26, edge.label.length);
      const pillW = Math.max(46, textLen * 7.2 + 16);
      const pillH = 20;
      const g = svgEl('g', { opacity: selectedId && !related ? '0.32' : '1' });
      g.append(
        svgEl('rect', {
          x: mid.x - pillW / 2,
          y: mid.y - pillH / 2,
          width: pillW,
          height: pillH,
          rx: 6,
          class: 'edge-label-bg',
        }),
        Object.assign(svgEl('text', { x: mid.x, y: mid.y, class: 'edge-label-text' }), {
          textContent: edge.label,
        })
      );
      edgesGroup.append(g);
    }
  }
}
