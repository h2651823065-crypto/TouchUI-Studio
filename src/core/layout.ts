import type { LayoutConfig, Page, Widget } from '../types';

export interface LayoutRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GridCell {
  col: number;
  row: number;
}

export interface LayoutResult {
  /** 被自动布局管理的控件 id -> 屏幕绝对坐标 */
  rects: Map<string, LayoutRect>;
  /** Grid 子控件所在单元格（Flex 容器为空） */
  cells: Map<string, GridCell>;
  /** 控件 id -> 所属布局容器 id */
  parentOf: Map<string, string>;
  /** 容器 id -> 按顺序排列的子控件 id */
  childrenOf: Map<string, string[]>;
}

export function isLayoutPanel(w: Widget): w is Widget & { layout: LayoutConfig } {
  return w.type === 'panel' && !!w.layout && w.layout.type !== 'none';
}

export function layoutChildren(page: Page, panelId: string): Widget[] {
  return page.widgets.filter((w) => w.parentId === panelId);
}

function clampGap(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

/**
 * 自动布局引擎（与 LVGL 8.3 Flex / Grid 行为对齐）：
 * - Flex Row / Column：子控件保持自身宽高，按页面顺序排列；justify 控制主轴分布，align 控制交叉轴对齐。
 * - Grid：列数可配置，等分列宽与行高（LV_GRID_FR(1)），子控件放在单元格左上角（LV_GRID_ALIGN_START）。
 * - 容器内容区 = 容器矩形内缩 padding（Panel 无边框；代码生成时 Panel 边框宽度应设为 0 或与 padding 一致）。
 * 非布局容器的子控件（parentId 指向普通 Panel）不参与自动布局，保留自身坐标。
 */
export function computePageLayout(page: Page): LayoutResult {
  const rects = new Map<string, LayoutRect>();
  const cells = new Map<string, GridCell>();
  const parentOf = new Map<string, string>();
  const childrenOf = new Map<string, string[]>();

  for (const panel of page.widgets) {
    if (!isLayoutPanel(panel)) continue;
    const cfg = panel.layout;
    const pad = Math.max(0, Math.round(cfg.padding || 0));
    const gap = clampGap(cfg.gap);
    const children = layoutChildren(page, panel.id);
    if (!children.length) {
      childrenOf.set(panel.id, []);
      continue;
    }
    const bw = Math.max(0, Math.round(panel.borderWidth || 0));
    const off = bw + pad;
    const innerX = panel.x + off;
    const innerY = panel.y + off;
    const innerW = Math.max(0, panel.w - off * 2);
    const innerH = Math.max(0, panel.h - off * 2);

    if (cfg.type === 'flex') {
      const row = cfg.direction !== 'column';
      const mainSize = (w: Widget) => (row ? w.w : w.h);
      const crossSize = (w: Widget) => (row ? w.h : w.w);
      const mainInner = row ? innerW : innerH;
      const crossInner = row ? innerH : innerW;
      const total = children.reduce((n, w) => n + mainSize(w), 0) + gap * (children.length - 1);
      const free = mainInner - total;
      let start = 0;
      let extraGap = 0;
      if (cfg.justify === 'center') start = free / 2;
      else if (cfg.justify === 'end') start = free;
      else if (cfg.justify === 'spaceBetween' && children.length > 1) extraGap = free / (children.length - 1);
      let cursor = start;
      for (const w of children) {
        const crossPos = cfg.align === 'center' ? (crossInner - crossSize(w)) / 2 : cfg.align === 'end' ? crossInner - crossSize(w) : 0;
        const mainPos = cursor;
        const rect: LayoutRect = row
          ? { x: Math.round(innerX + mainPos), y: Math.round(innerY + crossPos), w: w.w, h: w.h }
          : { x: Math.round(innerX + crossPos), y: Math.round(innerY + mainPos), w: w.w, h: w.h };
        rects.set(w.id, rect);
        parentOf.set(w.id, panel.id);
        cursor += mainSize(w) + gap + extraGap;
      }
    } else {
      const cols = Math.max(1, Math.round(cfg.columns || 1));
      const rows = Math.ceil(children.length / cols);
      const cellW = (innerW - gap * (cols - 1)) / cols;
      const cellH = (innerH - gap * (rows - 1)) / rows;
      children.forEach((w, i) => {
        const col = i % cols;
        const r = Math.floor(i / cols);
        rects.set(w.id, {
          x: Math.round(innerX + col * (cellW + gap)),
          y: Math.round(innerY + r * (cellH + gap)),
          w: w.w,
          h: w.h,
        });
        cells.set(w.id, { col, row: r });
        parentOf.set(w.id, panel.id);
      });
    }
    childrenOf.set(panel.id, children.map((w) => w.id));
  }
  return { rects, cells, parentOf, childrenOf };
}

/** 返回页面中每个控件的有效矩形（自动布局子控件取计算值，其余取自身 x/y/w/h） */
export function effectiveRects(page: Page): Map<string, LayoutRect> {
  const layout = computePageLayout(page);
  const m = new Map<string, LayoutRect>();
  for (const w of page.widgets) {
    const r = layout.rects.get(w.id);
    m.set(w.id, r ? { ...r } : { x: w.x, y: w.y, w: w.w, h: w.h });
  }
  return m;
}

/** 把控件 w 的矩形按布局结果替换后的副本 */
export function applyLayoutToWidgets(page: Page): Widget[] {
  const layout = computePageLayout(page);
  return page.widgets.map((w) => {
    const r = layout.rects.get(w.id);
    return r ? { ...w, x: r.x, y: r.y } : w;
  });
}
