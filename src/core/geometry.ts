import type { Guide } from '../types';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function rectsBounds(rects: Rect[]): Rect {
  const x1 = Math.min(...rects.map((r) => r.x));
  const y1 = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w));
  const y2 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function snapValue(v: number, grid: number): number {
  return Math.round(v / grid) * grid;
}

interface LineTarget {
  pos: number;
  start: number;
  end: number;
  isScreen?: boolean;
}

function axisTargets(rects: Rect[], screen: number, axis: 'x' | 'y'): LineTarget[] {
  const out: LineTarget[] = [];
  for (const r of rects) {
    const p = axis === 'x' ? r.x : r.y;
    const s = axis === 'x' ? r.w : r.h;
    const oStart = axis === 'x' ? r.y : r.x;
    const oEnd = axis === 'x' ? r.y + r.h : r.x + r.w;
    out.push({ pos: p, start: oStart, end: oEnd });
    out.push({ pos: p + s / 2, start: oStart, end: oEnd });
    out.push({ pos: p + s, start: oStart, end: oEnd });
  }
  out.push({ pos: 0, start: 0, end: screen, isScreen: true });
  out.push({ pos: screen / 2, start: 0, end: screen, isScreen: true });
  out.push({ pos: screen, start: 0, end: screen, isScreen: true });
  return out;
}

/** 计算移动时的吸附偏移与参考线；返回合并后的 dx/dy 与参考线 */
export function snapMove(
  rect: Rect,
  dx: number,
  dy: number,
  others: Rect[],
  screenW: number,
  screenH: number,
  threshold: number,
  gridEnabled: boolean,
  gridSize: number,
  guidesEnabled = true,
): { dx: number; dy: number; guides: Guide[] } {
  const guides: Guide[] = [];
  let finalDx = dx;
  let finalDy = dy;

  const snapAxis = (axis: 'x' | 'y', delta: number): { delta: number; guide?: Guide } => {
    const basePos = axis === 'x' ? rect.x : rect.y;
    const size = axis === 'x' ? rect.w : rect.h;
    const screen = axis === 'x' ? screenW : screenH;
    const selLines = [
      { rel: 0, pos: basePos + delta },
      { rel: size / 2, pos: basePos + delta + size / 2 },
      { rel: size, pos: basePos + delta + size },
    ];
    let best: { diff: number; target: LineTarget; linePos: number } | null = null;
    if (guidesEnabled) {
      const targets = axisTargets(others, screen, axis);
      for (const sl of selLines) {
        for (const t of targets) {
          const diff = t.pos - sl.pos;
          if (Math.abs(diff) <= threshold && (!best || Math.abs(diff) < Math.abs(best.diff))) {
            best = { diff, target: t, linePos: t.pos };
          }
        }
      }
    }
    if (best) {
      const selStart = (axis === 'x' ? rect.y + delta : rect.x + delta);
      const selEnd = (axis === 'x' ? rect.y + delta + rect.h : rect.x + delta + rect.w);
      const guide: Guide = {
        axis,
        position: best.linePos,
        start: Math.min(best.target.start, selStart),
        end: Math.max(best.target.end, selEnd),
      };
      return { delta: delta + best.diff, guide };
    }
    if (gridEnabled) {
      const snapped = snapValue(basePos + delta, gridSize) - basePos;
      return { delta: snapped };
    }
    return { delta };
  };

  const rx = snapAxis('x', dx);
  finalDx = rx.delta;
  if (rx.guide) guides.push(rx.guide);
  const ry = snapAxis('y', dy);
  finalDy = ry.delta;
  if (ry.guide) guides.push(ry.guide);

  return { dx: finalDx, dy: finalDy, guides };
}

export type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** 调整大小并吸附网格；dx/dy 为设计坐标位移 */
export function resizeRect(
  start: Rect,
  dir: ResizeDir,
  dx: number,
  dy: number,
  gridEnabled: boolean,
  gridSize: number,
  minSize = 8,
): Rect {
  let { x, y, w, h } = start;
  if (dir.includes('e')) {
    let right = start.x + start.w + dx;
    if (gridEnabled) right = snapValue(right, gridSize);
    w = Math.max(minSize, right - x);
  }
  if (dir.includes('s')) {
    let bottom = start.y + start.h + dy;
    if (gridEnabled) bottom = snapValue(bottom, gridSize);
    h = Math.max(minSize, bottom - y);
  }
  if (dir.includes('w')) {
    let left = start.x + dx;
    if (gridEnabled) left = snapValue(left, gridSize);
    const right = start.x + start.w;
    left = Math.min(left, right - minSize);
    x = left;
    w = right - left;
  }
  if (dir.includes('n')) {
    let top = start.y + dy;
    if (gridEnabled) top = snapValue(top, gridSize);
    const bottom = start.y + start.h;
    top = Math.min(top, bottom - minSize);
    y = top;
    h = bottom - top;
  }
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

export function clampRectToScreen(r: Rect, screenW: number, screenH: number): Rect {
  const w = Math.min(r.w, screenW);
  const h = Math.min(r.h, screenH);
  return {
    x: Math.round(Math.max(0, Math.min(screenW - w, r.x))),
    y: Math.round(Math.max(0, Math.min(screenH - h, r.y))),
    w: Math.round(w),
    h: Math.round(h),
  };
}
