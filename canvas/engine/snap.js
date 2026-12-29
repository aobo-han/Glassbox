// Velocity-Aware Hysteresis Magnetic Snapping Engine (MIT, First-Principles)
// Supports:
// - Speed-adaptive snap radius (never snags during fast drags, crisp during fine alignment)
// - Snap hysteresis (10px screen breakout threshold once locked)
// - Shift axis locking (horizontal or vertical)
// - Edge/center alignment guides bounded to the actual matching cards
// - Equal-spacing midpoint snapping with pixel gap marks

export function createSnapSession(originRect) {
  let lockedAxis = null; // 'x' | 'y' | null
  let lockX = null;      // { pos, guide }
  let lockY = null;
  let lastClientX = null;
  let lastClientY = null;
  let lastTime = 0;
  let smoothedSpeed = 0; // px/ms

  function updateSpeed(clientX, clientY, now) {
    if (lastClientX !== null && now > lastTime) {
      const dist = Math.hypot(clientX - lastClientX, clientY - lastClientY);
      const v = dist / Math.max(1, now - lastTime);
      smoothedSpeed = smoothedSpeed * 0.65 + v * 0.35;
    }
    lastClientX = clientX;
    lastClientY = clientY;
    lastTime = now;
    // Fast drag (>1.2 px/ms) shrinks snap radius to 2.5px; careful drag widens to 8.5px
    const t = Math.min(1, smoothedSpeed / 1.2);
    return 8.5 - t * 6;
  }

  function solveAxis({ rawPos, size, crossStart, crossEnd, others, zoom, radius, prevLock, axis }) {
    const isX = axis === 'x';
    const startOf = r => (isX ? r.x : r.y);
    const endOf = r => (isX ? r.x + r.w : r.y + r.h);
    const centerOf = r => (isX ? r.x + r.w / 2 : r.y + r.h / 2);
    const cStartOf = r => (isX ? r.y : r.x);
    const cEndOf = r => (isX ? r.y + r.h : r.x + r.w);

    const movedStart = rawPos;
    const movedCenter = rawPos + size / 2;
    const movedEnd = rawPos + size;

    let best = null;
    let bestScore = radius;

    function consider(targetPos, guideAt, spanFrom, spanTo) {
      const screenDist = Math.abs(targetPos - rawPos) * zoom;
      const isHeld = prevLock !== null && Math.abs(targetPos - prevLock.pos) * zoom < 0.5;
      const threshold = isHeld ? 10 : bestScore;
      if (screenDist > threshold) return;
      if (!isHeld && best && screenDist >= bestScore) return;
      bestScore = isHeld ? -1 : screenDist;
      best = { pos: targetPos, guide: { axis, at: guideAt, from: spanFrom, to: spanTo }, gapMarks: [] };
    }

    let before = null;
    let after = null;

    for (const r of others) {
      const rCrossStart = cStartOf(r);
      const rCrossEnd = cEndOf(r);
      const crossGap = Math.max(rCrossStart - crossEnd, crossStart - rCrossEnd);
      if (crossGap * zoom > 280) continue;

      const spanFrom = Math.min(crossStart, rCrossStart) - 12;
      const spanTo = Math.max(crossEnd, rCrossEnd) + 12;
      const rStart = startOf(r);
      const rCenter = centerOf(r);
      const rEnd = endOf(r);

      consider(rStart, rStart, spanFrom, spanTo);
      consider(rEnd - size, rEnd, spanFrom, spanTo);
      consider(rCenter - size / 2, rCenter, spanFrom, spanTo);
      consider(rEnd, rEnd, spanFrom, spanTo);
      consider(rStart - size, rStart, spanFrom, spanTo);

      // Track nearest overlapping-cross neighbors for equal-spacing midpoint snap
      if (crossGap <= 0) {
        if (rEnd < movedStart && (!before || rEnd > endOf(before))) before = r;
        if (rStart > movedEnd && (!after || rStart < startOf(after))) after = r;
      }
    }

    if (before && after) {
      const bEnd = endOf(before);
      const aStart = startOf(after);
      const gap = (aStart - bEnd - size) / 2;
      if (gap >= 8) {
        const midPos = bEnd + gap;
        const midLine = midPos + size / 2;
        const crossMid = (crossStart + crossEnd) / 2;
        const prevBest = best;
        consider(midPos, midLine, crossStart - 10, crossEnd + 10);
        if (best && best !== prevBest && Math.abs(best.pos - midPos) < 0.1) {
          const label = `${Math.round(gap)}px`;
          best.gapMarks = isX
            ? [
                { x1: bEnd, y1: crossMid, x2: midPos, y2: crossMid, label },
                { x1: midPos + size, y1: crossMid, x2: aStart, y2: crossMid, label },
              ]
            : [
                { x1: crossMid, y1: bEnd, x2: crossMid, y2: midPos, label },
                { x1: crossMid, y1: midPos + size, x2: crossMid, y2: aStart, label },
              ];
        }
      }
    }

    return best;
  }

  return {
    update({ rawDx, rawDy, clientX, clientY, zoom, others, shift, alt }) {
      const now = performance.now();
      const radius = updateSpeed(clientX, clientY, now);

      if (!shift) lockedAxis = null;
      else if (!lockedAxis && Math.hypot(rawDx, rawDy) > 4) {
        lockedAxis = Math.abs(rawDx) >= Math.abs(rawDy) ? 'x' : 'y';
      }

      const dx = lockedAxis === 'y' ? 0 : rawDx;
      const dy = lockedAxis === 'x' ? 0 : rawDy;
      const rawX = originRect.x + dx;
      const rawY = originRect.y + dy;

      if (alt) {
        lockX = null;
        lockY = null;
        return { x: rawX, y: rawY, guides: [], gapMarks: [] };
      }

      lockX = lockedAxis === 'y'
        ? null
        : solveAxis({
            rawPos: rawX,
            size: originRect.w,
            crossStart: rawY,
            crossEnd: rawY + originRect.h,
            others,
            zoom,
            radius,
            prevLock: lockX,
            axis: 'x',
          });

      lockY = lockedAxis === 'x'
        ? null
        : solveAxis({
            rawPos: rawY,
            size: originRect.h,
            crossStart: lockX ? lockX.pos : rawX,
            crossEnd: (lockX ? lockX.pos : rawX) + originRect.w,
            others,
            zoom,
            radius,
            prevLock: lockY,
            axis: 'y',
          });

      const guides = [];
      const gapMarks = [];
      if (lockX) { guides.push(lockX.guide); gapMarks.push(...lockX.gapMarks); }
      if (lockY) { guides.push(lockY.guide); gapMarks.push(...lockY.gapMarks); }

      return {
        x: lockX ? lockX.pos : rawX,
        y: lockY ? lockY.pos : rawY,
        snappedX: Boolean(lockX),
        snappedY: Boolean(lockY),
        guides,
        gapMarks,
      };
    },
  };
}
