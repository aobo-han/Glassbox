// Multi-Card Spatial Arrangement Engine (MIT)
// Supports: left, centerX, right, top, centerY, bottom, distributeX, distributeY, grid.

export function computeArrangement(cards, action) {
  if (!cards || cards.length < 2) return new Map();
  const out = new Map();

  const minX = Math.min(...cards.map(c => c.x));
  const maxX = Math.max(...cards.map(c => c.x + c.w));
  const minY = Math.min(...cards.map(c => c.y));
  const maxY = Math.max(...cards.map(c => c.y + c.h));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  if (action === 'left') {
    for (const c of cards) out.set(c.id, { x: minX, y: c.y });
  } else if (action === 'centerX') {
    for (const c of cards) out.set(c.id, { x: Math.round(midX - c.w / 2), y: c.y });
  } else if (action === 'right') {
    for (const c of cards) out.set(c.id, { x: maxX - c.w, y: c.y });
  } else if (action === 'top') {
    for (const c of cards) out.set(c.id, { x: c.x, y: minY });
  } else if (action === 'centerY') {
    for (const c of cards) out.set(c.id, { x: c.x, y: Math.round(midY - c.h / 2) });
  } else if (action === 'bottom') {
    for (const c of cards) out.set(c.id, { x: c.x, y: maxY - c.h });
  } else if (action === 'distributeX' && cards.length >= 3) {
    const sorted = [...cards].sort((a, b) => a.x - b.x);
    const first = sorted[0];
    const last = sorted.at(-1);
    const innerW = sorted.slice(1, -1).reduce((s, c) => s + c.w, 0);
    const totalSpan = last.x - (first.x + first.w);
    const gap = Math.max(24, (totalSpan - innerW) / (sorted.length - 1));
    let cursor = first.x + first.w + gap;
    out.set(first.id, { x: first.x, y: first.y });
    for (let i = 1; i < sorted.length - 1; i++) {
      out.set(sorted[i].id, { x: Math.round(cursor), y: sorted[i].y });
      cursor += sorted[i].w + gap;
    }
    out.set(last.id, { x: Math.round(cursor), y: last.y });
  } else if (action === 'distributeY' && cards.length >= 3) {
    const sorted = [...cards].sort((a, b) => a.y - b.y);
    const first = sorted[0];
    const last = sorted.at(-1);
    const innerH = sorted.slice(1, -1).reduce((s, c) => s + c.h, 0);
    const totalSpan = last.y - (first.y + first.h);
    const gap = Math.max(24, (totalSpan - innerH) / (sorted.length - 1));
    let cursor = first.y + first.h + gap;
    out.set(first.id, { x: first.x, y: first.y });
    for (let i = 1; i < sorted.length - 1; i++) {
      out.set(sorted[i].id, { x: sorted[i].x, y: Math.round(cursor) });
      cursor += sorted[i].h + gap;
    }
    out.set(last.id, { x: last.x, y: Math.round(cursor) });
  } else if (action === 'grid') {
    const sorted = [...cards].sort((a, b) => (Math.abs(a.y - b.y) > 60 ? a.y - b.y : a.x - b.x));
    const cols = Math.ceil(Math.sqrt(sorted.length));
    const colW = Math.max(...sorted.map(c => c.w)) + 48;
    const rowH = Math.max(...sorted.map(c => c.h)) + 44;
    sorted.forEach((c, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      out.set(c.id, { x: Math.round(minX + col * colW), y: Math.round(minY + row * rowH) });
    });
  }

  return out;
}
