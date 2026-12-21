import type { CustomShape, ShapeKind, Widget } from '../types';

export type NormPoint = [number, number];

export const SHAPE_KINDS: ShapeKind[] = ['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'star', 'hexagon', 'arrow', 'line', 'polygon'];

export const SHAPE_KIND_LABELS: Record<ShapeKind, string> = {
  rect: '矩形',
  roundRect: '圆角矩形',
  ellipse: '椭圆 / 圆形',
  triangle: '三角形',
  diamond: '菱形',
  star: '星形',
  hexagon: '六边形',
  arrow: '箭头',
  line: '直线',
  polygon: '自定义多边形',
};

/** 支持旋转的图形（LVGL 8.3 不能旋转带样式的 lv_obj，因此矩形/圆角矩形不支持旋转） */
export const ROTATABLE_SHAPES: ShapeKind[] = ['ellipse', 'triangle', 'diamond', 'star', 'hexagon', 'arrow', 'line', 'polygon'];

export function shapeKindOf(w: Widget): ShapeKind {
  return w.shapeKind ?? 'star';
}

export function isRotatableShape(kind: ShapeKind): boolean {
  return ROTATABLE_SHAPES.includes(kind);
}

/** 圆角矩形生效的圆角半径（未填写时默认 12px；其他图形忽略 radius，由几何决定） */
export function shapeCornerRadius(w: Widget): number {
  const kind = shapeKindOf(w);
  if (kind !== 'roundRect') return 0;
  const r = Number.isFinite(w.radius) ? w.radius : 0;
  return Math.max(0, Math.round(r > 0 ? r : 12));
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/** 椭圆 / 圆形：采样为多边形（设计器、预览与 LVGL 使用同一组顶点；32 段兼顾平滑与嵌入式绘制开销） */
export function ellipsePoints(segments = 32): NormPoint[] {
  const pts: NormPoint[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push([round4(0.5 + 0.5 * Math.cos(a)), round4(0.5 + 0.5 * Math.sin(a))]);
  }
  return pts;
}

/** 星形：points 个外顶点 + 内顶点交替 */
export function starPoints(points = 5, innerRatio = 0.42): NormPoint[] {
  const pts: NormPoint[] = [];
  const n = Math.max(3, Math.round(points));
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? 0.5 : 0.5 * innerRatio;
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    pts.push([round4(0.5 + r * Math.cos(a)), round4(0.5 + r * Math.sin(a))]);
  }
  return pts;
}

export const DEFAULT_POLYGON_POINTS: NormPoint[] = [[0.5, 0.05], [0.95, 0.35], [0.78, 0.95], [0.22, 0.95], [0.05, 0.35]];

/** 内置图形的基础顶点（未旋转，归一化 0..1） */
export function builtinShapePoints(kind: ShapeKind): NormPoint[] {
  switch (kind) {
    case 'ellipse': return ellipsePoints();
    case 'triangle': return [[0.5, 0.04], [0.97, 0.96], [0.03, 0.96]];
    case 'diamond': return [[0.5, 0.03], [0.97, 0.5], [0.5, 0.97], [0.03, 0.5]];
    case 'star': return starPoints();
    case 'hexagon': return [[0.25, 0.04], [0.75, 0.04], [0.98, 0.5], [0.75, 0.96], [0.25, 0.96], [0.02, 0.5]];
    case 'arrow': return [[0.04, 0.5], [0.6, 0.5]];
    case 'line': return [[0.05, 0.5], [0.95, 0.5]];
    case 'polygon': return DEFAULT_POLYGON_POINTS.map((p) => [p[0], p[1]] as NormPoint);
    default: return [[0, 0], [1, 0], [1, 1], [0, 1]];
  }
}

/** 控件的基础顶点：polygon 使用自身 shapePoints（不足 3 点回退默认五边形）；line 可用 shapePoints 表示开放折线 */
export function baseShapePoints(w: Widget): NormPoint[] {
  const kind = shapeKindOf(w);
  if (kind === 'polygon' && Array.isArray(w.shapePoints) && w.shapePoints.length >= 3) {
    return w.shapePoints.slice(0, 96).map((p) => [clamp01(p[0]), clamp01(p[1])] as NormPoint);
  }
  if (kind === 'line' && Array.isArray(w.shapePoints) && w.shapePoints.length >= 2) {
    return w.shapePoints.map((p) => [clamp01(p[0]), clamp01(p[1])] as NormPoint);
  }
  return builtinShapePoints(kind);
}

export function rotatePoints(points: NormPoint[], deg: number, cx = 0.5, cy = 0.5): NormPoint[] {
  if (!deg) return points.map((p) => [p[0], p[1]] as NormPoint);
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return points.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    return [round4(cx + dx * c - dy * s), round4(cy + dx * s + dy * c)] as NormPoint;
  });
}

export function shapeRotationOf(w: Widget): number {
  if (!isRotatableShape(shapeKindOf(w))) return 0;
  const r = Number.isFinite(w.shapeRotation ?? 0) ? (w.shapeRotation ?? 0) : 0;
  return ((Math.round(r) % 360) + 360) % 360;
}

export interface ShapeGeometry {
  kind: 'rect' | 'polygon' | 'line' | 'arrow';
  /** 归一化顶点（已应用旋转） */
  points: NormPoint[];
  /** 箭头头部填充多边形（仅 arrow） */
  head?: NormPoint[];
  closed: boolean;
}

/** 统一的图形几何输出：设计器（Konva）、预览（SVG）、LVGL 生成器共用 */
export function shapeGeometry(w: Widget): ShapeGeometry {
  const kind = shapeKindOf(w);
  if (kind === 'rect' || kind === 'roundRect') {
    return { kind: 'rect', points: [[0, 0], [1, 0], [1, 1], [0, 1]], closed: true };
  }
  const rot = shapeRotationOf(w);
  if (kind === 'arrow') {
    return {
      kind: 'arrow',
      points: rotatePoints([[0.04, 0.5], [0.58, 0.5]], rot),
      head: rotatePoints([[0.56, 0.26], [0.97, 0.5], [0.56, 0.74]], rot),
      closed: false,
    };
  }
  if (kind === 'line') {
    return { kind: 'line', points: rotatePoints(baseShapePoints(w), rot), closed: false };
  }
  return { kind: 'polygon', points: rotatePoints(baseShapePoints(w), rot), closed: true };
}

/** 可编辑顶点的条件：polygon 图形，或使用自定义折线顶点的 line 图形 */
export function hasEditableVertices(w: Widget): boolean {
  const kind = shapeKindOf(w);
  if (kind === 'polygon') return true;
  return kind === 'line' && Array.isArray(w.shapePoints) && w.shapePoints.length >= 2;
}

/** 将归一化顶点转为 SVG points 字符串（配合 viewBox="0 0 1 1" preserveAspectRatio="none"） */
export function svgPoints(points: NormPoint[], w: number, h: number): string {
  return points.map(([x, y]) => `${(x * w).toFixed(2)},${(y * h).toFixed(2)}`).join(' ');
}

/** 生成心形归一化顶点（用于扩展图形预设） */
export function heartPoints(samples = 28): NormPoint[] {
  const raw: Array<[number, number]> = [];
  for (let i = 0; i < samples; i++) {
    const t = (i / samples) * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    raw.push([x, y]);
  }
  const xs = raw.map((p) => p[0]);
  const ys = raw.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  return raw.map(([x, y]) => [round4((x - minX) / (maxX - minX)), round4((y - minY) / (maxY - minY))] as NormPoint);
}

/** 扩展面板内置的图形预设（保存到工程 customShapes 后可反复使用） */
export const CUSTOM_SHAPE_PRESETS: Array<{ name: string; closed: boolean; points: NormPoint[] }> = [
  { name: '对勾', closed: false, points: [[0.08, 0.52], [0.38, 0.84], [0.93, 0.16]] },
  { name: '闪电', closed: true, points: [[0.64, 0.02], [0.2, 0.56], [0.47, 0.56], [0.34, 0.98], [0.82, 0.4], [0.54, 0.4]] },
  { name: '心形', closed: true, points: heartPoints() },
  { name: '标注框', closed: true, points: [[0.04, 0.08], [0.96, 0.08], [0.96, 0.72], [0.42, 0.72], [0.22, 0.96], [0.26, 0.72], [0.04, 0.72]] },
  { name: '齿轮', closed: true, points: gearPoints(8) },
];

function gearPoints(teeth: number): NormPoint[] {
  const pts: NormPoint[] = [];
  const n = Math.max(3, teeth);
  for (let i = 0; i < n * 4; i++) {
    const outer = i % 4 === 0 || i % 4 === 1;
    const r = outer ? 0.49 : 0.36;
    const a = (i / (n * 4)) * Math.PI * 2;
    pts.push([round4(0.5 + r * Math.cos(a)), round4(0.5 + r * Math.sin(a))]);
  }
  return pts;
}

/** 清洗自定义图形库（迁移/校验用）：过滤非法点并限制数量 */
export function sanitizeCustomShape(raw: Partial<CustomShape> & { id: string }): CustomShape {
  const pts: NormPoint[] = [];
  if (Array.isArray(raw.points)) {
    for (const p of raw.points) {
      if (Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]))) {
        pts.push([clamp01(Number(p[0])), clamp01(Number(p[1]))]);
      }
      if (pts.length >= 96) break;
    }
  }
  return {
    id: raw.id,
    name: String(raw.name ?? '').trim() || '自定义图形',
    points: pts,
    closed: raw.closed !== false,
  };
}

/** 创建默认自定义图形库（新建工程时为空；模板可预置） */
export function defaultCustomShapes(): CustomShape[] {
  return [];
}

/* ------------------------------------------------------------------ *
 * 凹多边形三角剖分（耳切法）
 * LVGL 8.3 的 lv_draw_polygon 只支持凸多边形填充（见 lv_draw_sw_polygon.c 注释
 * "Only convex polygons are supported"），因此星形 / 自定义凹多边形在生成代码时
 * 先剖分为若干凸三角形逐个绘制；凸多边形保持单次绘制。
 * ------------------------------------------------------------------ */

function cross2(o: NormPoint, a: NormPoint, b: NormPoint): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** 有向面积（>0 为数学坐标系逆时针；屏幕坐标系 y 向下时视觉上为顺时针） */
export function polygonSignedArea(points: NormPoint[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** 是否为凸多边形（所有相邻边的叉积同号；共线顶点不破坏凸性） */
export function isConvexPolygon(points: NormPoint[]): boolean {
  const n = points.length;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const c = cross2(points[i], points[(i + 1) % n], points[(i + 2) % n]);
    if (Math.abs(c) < 1e-10) continue;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return sign !== 0;
}

function pointInTriangle(p: NormPoint, a: NormPoint, b: NormPoint, c: NormPoint): boolean {
  // 闭合三角形（含边界）：CCW 三角形三条边左侧或边界上。
  // 必须包含边界：若有其它顶点恰好落在待裁剪耳的对角线上（如标注框的尾巴与矩形底边共线），
  // 该耳会切出与多边形重叠的三角形，面积不再守恒，因此按“被阻挡”处理。
  const eps = 1e-10;
  return cross2(a, b, p) >= -eps && cross2(b, c, p) >= -eps && cross2(c, a, p) >= -eps;
}

/**
 * 耳切法三角剖分：返回若干三元组（每个三角形为 3 个归一化顶点）。
 * 输入可以是凸或简单凹多边形；自交 / 退化（面积≈0、点数<3）时返回空数组。
 * 三角形面积之和等于原多边形面积。
 */
export function triangulatePolygon(points: NormPoint[]): Array<[NormPoint, NormPoint, NormPoint]> {
  const out: Array<[NormPoint, NormPoint, NormPoint]> = [];
  const cleaned: NormPoint[] = [];
  for (const p of points) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.abs(prev[0] - p[0]) > 1e-9 || Math.abs(prev[1] - p[1]) > 1e-9) cleaned.push([p[0], p[1]]);
  }
  if (cleaned.length > 1) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) cleaned.pop();
  }
  if (cleaned.length < 3) return out;
  const area = polygonSignedArea(cleaned);
  if (Math.abs(area) < 1e-9) return out;
  const work: NormPoint[] = area > 0 ? cleaned : cleaned.slice().reverse();
  let guard = work.length * work.length + 8;
  let i = 0;
  let skipped = 0;
  while (work.length > 3 && guard-- > 0) {
    if (i >= work.length) i = 0;
    const n = work.length;
    const prev = work[(i + n - 1) % n];
    const cur = work[i];
    const next = work[(i + 1) % n];
    const c = cross2(prev, cur, next);
    if (c <= 1e-12) {
      // 凹顶点或共线顶点：不能作为耳
      if (Math.abs(c) <= 1e-12) {
        // 共线顶点可直接去掉（不改变形状）
        work.splice(i, 1);
        skipped = 0;
        continue;
      }
      i++;
      skipped++;
      if (skipped >= n) {
        // 找不到耳（通常为自交多边形）：退回扇形剖分
        break;
      }
      continue;
    }
    let contains = false;
    for (let j = 0; j < n; j++) {
      if (j === i || j === (i + n - 1) % n || j === (i + 1) % n) continue;
      if (pointInTriangle(work[j], prev, cur, next)) {
        contains = true;
        break;
      }
    }
    if (contains) {
      i++;
      skipped++;
      if (skipped >= n) break;
      continue;
    }
    out.push([prev, cur, next]);
    work.splice(i, 1);
    skipped = 0;
    if (i >= work.length) i = 0;
  }
  if (work.length === 3) {
    if (Math.abs(polygonSignedArea(work)) > 1e-9) out.push([work[0], work[1], work[2]]);
  } else if (work.length > 3) {
    // 自交等异常情况的兜底：以第 0 点为扇心剖分（跳过零面积三角形）
    for (let k = 1; k + 1 < work.length; k++) {
      const t: [NormPoint, NormPoint, NormPoint] = [work[0], work[k], work[k + 1]];
      if (Math.abs(polygonSignedArea(t)) > 1e-9) out.push(t);
    }
  }
  return out;
}
