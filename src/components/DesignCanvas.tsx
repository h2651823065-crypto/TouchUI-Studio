import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Stage, Layer, Rect as KRect, Line, Group, Circle } from 'react-konva';
import { MousePointer2, Hand, Grid3X3, Magnet, Scan, ZoomIn, ZoomOut, Maximize } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { Asset, Guide, Widget, WidgetType } from '../types';
import { screenDims } from '../core/defaults';
import { rectsBounds, resizeRect, snapMove, clampRectToScreen, type Rect, type ResizeDir } from '../core/geometry';
import { computePageLayout } from '../core/layout';
import { getActiveTheme, resolvePageColors } from '../core/theme';
import WidgetNode from './KonvaWidget';
import { baseShapePoints, clamp01, hasEditableVertices, rotatePoints, shapeGeometry, shapeKindOf, shapeRotationOf, type NormPoint } from '../core/shapes';

type DragCtx =
  | { kind: 'move'; startX: number; startY: number; startRects: Record<string, Rect>; clickedId: string; wasSelected: boolean; moved: boolean; dx: number; dy: number }
  | { kind: 'resize'; id: string; dir: ResizeDir; startRect: Rect; startX: number; startY: number; moved: boolean; rect: Rect }
  | { kind: 'pan'; startClientX: number; startClientY: number; startPan: { x: number; y: number } }
  | { kind: 'marquee'; startX: number; startY: number; baseIds: string[]; moved: boolean }
  | { kind: 'vertex'; id: string; index: number; rect: Rect; rotation: number; basePoints: NormPoint[]; startPoints: NormPoint[]; moved: boolean };

const HANDLE_DIRS: ResizeDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CURSORS: Record<ResizeDir, string> = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };

function handlePoint(r: Rect, dir: ResizeDir): { x: number; y: number } {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  switch (dir) {
    case 'nw': return { x: r.x, y: r.y };
    case 'n': return { x: cx, y: r.y };
    case 'ne': return { x: r.x + r.w, y: r.y };
    case 'e': return { x: r.x + r.w, y: cy };
    case 'se': return { x: r.x + r.w, y: r.y + r.h };
    case 's': return { x: cx, y: r.y + r.h };
    case 'sw': return { x: r.x, y: r.y + r.h };
    case 'w': return { x: r.x, y: cy };
  }
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * 控件图层：props（widgets/assets/draft）不变时不重渲染。
 * 平移画布只改变 Stage 的 x/y，因此 1000 控件工程平移不会重复协调 1000 个 React 元素；
 * 每个控件的 WidgetNode 也做了 memo，拖动单个控件时只有被拖动控件重建图形。
 */
const SceneLayer = memo(function SceneLayer({ widgets, assets, draft }: { widgets: Widget[]; assets: Asset[]; draft: Record<string, Rect> }) {
  return (
    <Layer listening={false}>
      {widgets.map((w) => {
        const r = draft[w.id];
        const dw = r ? { ...w, ...r } : w;
        if (!dw.visible) return null;
        return (
          <Group key={w.id} x={dw.x} y={dw.y} name="canvas-widget" data-id={w.id}>
            <WidgetNode widget={dw} assets={assets} />
          </Group>
        );
      })}
    </Layer>
  );
});

export default function DesignCanvas() {
  const project = useEditor((s) => s.project);
  const activePageId = useEditor((s) => s.activePageId);
  const selectedIds = useEditor((s) => s.selectedIds);
  const zoom = useEditor((s) => s.zoom);
  const pan = useEditor((s) => s.pan);
  const viewportW = useEditor((s) => s.viewportW);
  const viewportH = useEditor((s) => s.viewportH);
  const showGrid = useEditor((s) => s.showGrid);
  const snapEnabled = useEditor((s) => s.snapEnabled);
  const gridSize = useEditor((s) => s.gridSize);
  const zoomMode = useEditor((s) => s.zoomMode);

  const containerRef = useRef<HTMLDivElement>(null);
  const ctxRef = useRef<DragCtx | null>(null);
  const draftRef = useRef<Record<string, Rect>>({});
  const [draft, setDraftState] = useState<Record<string, Rect>>({});
  const [guides, setGuides] = useState<Guide[]>([]);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [mouse, setMouse] = useState<{ x: number; y: number } | null>(null);
  const [tool, setTool] = useState<'select' | 'pan'>('select');
  const [spaceDown, setSpaceDown] = useState(false);
  const [cursor, setCursor] = useState('default');
  const [dragging, setDragging] = useState(false);
  const [activeVertex, setActiveVertex] = useState<number | null>(null);

  const page = project.pages.find((p) => p.id === activePageId) ?? project.pages[0];
  const { width: W, height: H } = screenDims(project.screen);
  const draftSet = useCallback((next: Record<string, Rect>) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);

  const displayMap = useMemo(() => {
    const m = new Map<string, Widget>();
    for (const w of page.widgets) {
      const r = draft[w.id];
      m.set(w.id, r ? { ...w, ...r } : w);
    }
    return m;
  }, [page.widgets, draft]);

  // 设计令牌解析后的页面颜色（仅用于画布显示，不修改工程数据）
  const resolvedPage = useMemo(() => resolvePageColors(page, getActiveTheme(project).tokens), [page, project.themes, project.activeThemeId]);

  // 自动布局：容器先绘制，子控件按 Flex / Grid 计算位置
  const orderedWidgets = useMemo(() => {
    const isContainer = (w: Widget) => w.type === 'panel' && !!w.layout && w.layout.type !== 'none';
    return [...page.widgets.filter(isContainer), ...page.widgets.filter((w) => !isContainer(w))];
  }, [page.widgets]);

  const layoutInfo = useMemo(() => {
    const widgetsWithDraft = page.widgets.map((w) => (draft[w.id] ? { ...w, ...draft[w.id] } : w));
    return computePageLayout({ ...page, widgets: widgetsWithDraft });
  }, [page, draft]);

  const effRects = useMemo(() => {
    const m = new Map<string, Rect>();
    for (const w of page.widgets) {
      const r = layoutInfo.rects.get(w.id) ?? draft[w.id] ?? { x: w.x, y: w.y, w: w.w, h: w.h };
      m.set(w.id, r);
    }
    return m;
  }, [page.widgets, layoutInfo, draft]);

  const renderWidgets = useMemo(() => {
    const resolvedById = new Map(resolvedPage.widgets.map((w) => [w.id, w]));
    return orderedWidgets.map((w) => {
      const rw = resolvedById.get(w.id) ?? w;
      const r = effRects.get(w.id);
      return r ? { ...rw, x: r.x, y: r.y, w: r.w, h: r.h } : rw;
    });
  }, [orderedWidgets, resolvedPage.widgets, effRects]);

  const singleSelected = selectedIds.length === 1 ? page.widgets.find((w) => w.id === selectedIds[0]) : undefined;
  const singleRect = singleSelected ? (effRects.get(singleSelected.id) ?? { x: singleSelected.x, y: singleSelected.y, w: singleSelected.w, h: singleSelected.h }) : null;
  useEffect(() => { setActiveVertex(null); }, [singleSelected?.id]);

  // 图形顶点编辑：仅选中单个可编辑顶点的图形控件（多边形 / 自定义折线）且未锁定时显示手柄
  const editableShape = singleSelected && singleSelected.type === 'shape' && hasEditableVertices(singleSelected) && !singleSelected.locked ? singleSelected : undefined;
  const editableBasePoints: NormPoint[] = editableShape
    ? ((editableShape.shapePoints && editableShape.shapePoints.length >= (shapeKindOf(editableShape) === 'polygon' ? 3 : 2))
      ? editableShape.shapePoints.map(([x, y]) => [clamp01(x), clamp01(y)] as NormPoint)
      : baseShapePoints(editableShape))
    : [];
  const editableVertexPoints: NormPoint[] = editableShape ? shapeGeometry(editableShape).points : [];

  const toDesign = useCallback((clientX: number, clientY: number) => {
    const rect = containerRef.current!.getBoundingClientRect();
    const st = useEditor.getState();
    return { x: (clientX - rect.left - st.pan.x) / st.zoom, y: (clientY - rect.top - st.pan.y) / st.zoom };
  }, []);

  // 容器尺寸监听
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      useEditor.getState().setViewport(el.clientWidth, el.clientHeight);
    });
    ro.observe(el);
    useEditor.getState().setViewport(el.clientWidth, el.clientHeight);
    return () => ro.disconnect();
  }, []);

  // 滚轮缩放 / 平移
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const st = useEditor.getState();
      const rect = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * unit * 0.0015);
        st.zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top);
      } else {
        st.setPan({ x: st.pan.x - e.deltaX * unit, y: st.pan.y - e.deltaY * unit });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 空格键进入临时平移
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e.target) && useEditor.getState().mode === 'design') {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') setSpaceDown(false); };
    const blur = () => setSpaceDown(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, []);

  const hitWidget = useCallback((p: { x: number; y: number }): Widget | null => {
    for (let i = orderedWidgets.length - 1; i >= 0; i--) {
      const w = orderedWidgets[i];
      if (!w.visible || w.locked) continue;
      const r = effRects.get(w.id) ?? w;
      if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return w;
    }
    return null;
  }, [orderedWidgets, effRects]);

  const hitHandle = useCallback((p: { x: number; y: number }): ResizeDir | null => {
    const st = useEditor.getState();
    if (st.selectedIds.length !== 1 || !singleSelected || !singleRect || singleSelected.locked) return null;
    const tol = 8 / st.zoom;
    for (const dir of HANDLE_DIRS) {
      const hp = handlePoint(singleRect, dir);
      if (Math.abs(p.x - hp.x) <= tol && Math.abs(p.y - hp.y) <= tol) return dir;
    }
    return null;
  }, [singleSelected, singleRect]);

  const hitVertex = useCallback((p: { x: number; y: number }): number | null => {
    if (!editableShape || !singleRect) return null;
    const st = useEditor.getState();
    const tol = 9 / st.zoom;
    let best: number | null = null;
    let bestDist = Infinity;
    editableVertexPoints.forEach(([nx, ny], i) => {
      const vx = singleRect.x + nx * singleRect.w;
      const vy = singleRect.y + ny * singleRect.h;
      const d = Math.hypot(p.x - vx, p.y - vy);
      if (d <= tol && d < bestDist) { best = i; bestDist = d; }
    });
    return best;
  }, [editableShape, singleRect, editableVertexPoints]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    const st = useEditor.getState();
    const p = toDesign(e.clientX, e.clientY);
    const startPan = st.pan;
    if (e.button === 1 || tool === 'pan' || spaceDown) {
      ctxRef.current = { kind: 'pan', startClientX: e.clientX, startClientY: e.clientY, startPan };
      setCursor('grabbing');
      setDragging(true);
      containerRef.current?.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    // 0) 图形顶点手柄（优先于缩放手柄）
    const vIdx = hitVertex(p);
    if (vIdx !== null && editableShape && singleRect) {
      const startPoints = editableBasePoints.map(([x, y]) => [x, y] as NormPoint);
      ctxRef.current = {
        kind: 'vertex', id: editableShape.id, index: vIdx, rect: { ...singleRect },
        rotation: shapeRotationOf(editableShape), basePoints: startPoints, startPoints, moved: false,
      };
      setActiveVertex(vIdx);
      setDragging(true);
      setCursor('grabbing');
      containerRef.current?.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    // 1) 缩放手柄
    const dir = hitHandle(p);
    if (dir && singleSelected && singleRect) {
      ctxRef.current = { kind: 'resize', id: singleSelected.id, dir, startRect: { ...singleRect }, startX: p.x, startY: p.y, moved: false, rect: singleRect };
      setDragging(true);
      setCursor(CURSORS[dir]);
      containerRef.current?.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    // 2) 命中控件
    const hit = hitWidget(p);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (hit) {
      if (additive) {
        st.select(hit.id, true);
        return;
      }
      const already = st.selectedIds.includes(hit.id);
      if (!already) st.setSelection([hit.id]);
      // 自动布局容器内的子控件由 LVGL Flex / Grid 定位，不能在画布上自由拖动（选中后在右侧修改尺寸/属性）
      const layoutNow = computePageLayout(page);
      if (layoutNow.parentOf.has(hit.id)) {
        setCursor('default');
        return;
      }
      const ids = already ? st.selectedIds : [hit.id];
      const pageWidgets = page.widgets;
      const startRects: Record<string, Rect> = {};
      for (const id of ids) {
        if (id === hit.id) {
          const r = effRects.get(id) ?? { x: hit.x, y: hit.y, w: hit.w, h: hit.h };
          startRects[id] = { x: r.x, y: r.y, w: r.w, h: r.h };
        } else {
          if (layoutNow.parentOf.has(id)) continue;
          const w = pageWidgets.find((x) => x.id === id);
          if (w && !w.locked) {
            const r = effRects.get(id) ?? { x: w.x, y: w.y, w: w.w, h: w.h };
            startRects[id] = { x: r.x, y: r.y, w: r.w, h: r.h };
          }
        }
      }
      if (!startRects[hit.id]) {
        setCursor('default');
        return;
      }
      ctxRef.current = { kind: 'move', startX: p.x, startY: p.y, startRects, clickedId: hit.id, wasSelected: already, moved: false, dx: 0, dy: 0 };
      setDragging(true);
      setCursor('move');
      containerRef.current?.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    // 3) 空白处：框选
    if (!additive) st.setSelection([]);
    ctxRef.current = { kind: 'marquee', startX: p.x, startY: p.y, baseIds: additive ? st.selectedIds : [], moved: false };
    setDragging(true);
    containerRef.current?.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = useEditor.getState();
    const p = toDesign(e.clientX, e.clientY);
    setMouse({ x: Math.round(p.x), y: Math.round(p.y) });
    const ctx = ctxRef.current;
    if (!ctx) {
      if (tool === 'pan' || spaceDown) { setCursor('grab'); return; }
      if (hitVertex(p) !== null) { setCursor('crosshair'); return; }
      const hd = hitHandle(p);
      if (hd) { setCursor(CURSORS[hd]); return; }
      const hit = hitWidget(p);
      setCursor(hit ? 'move' : 'default');
      return;
    }
    if (ctx.kind === 'pan') {
      st.setPan({ x: ctx.startPan.x + (e.clientX - ctx.startClientX), y: ctx.startPan.y + (e.clientY - ctx.startClientY) });
      return;
    }
    if (ctx.kind === 'move') {
      const dx0 = p.x - ctx.startX, dy0 = p.y - ctx.startY;
      if (Math.abs(dx0) > 0.6 || Math.abs(dy0) > 0.6) ctx.moved = true;
      const bounds = rectsBounds(Object.values(ctx.startRects));
      const others: Rect[] = page.widgets
        .filter((w) => w.visible && !(w.id in ctx.startRects) && !w.parentId)
        .map((w) => ({ x: w.x, y: w.y, w: w.w, h: w.h }));
      const snapped = snapMove(bounds, dx0, dy0, others, W, H, 6 / st.zoom, snapEnabled, gridSize, st.showGuides);
      let dx = snapped.dx, dy = snapped.dy;
      const clampedDx = Math.max(-bounds.x, Math.min(W - bounds.x - bounds.w, dx));
      const clampedDy = Math.max(-bounds.y, Math.min(H - bounds.y - bounds.h, dy));
      if (clampedDx !== dx || clampedDy !== dy) { setGuides([]); } else { setGuides(snapped.guides); }
      dx = clampedDx; dy = clampedDy;
      ctx.dx = dx; ctx.dy = dy;
      const next: Record<string, Rect> = {};
      for (const [id, r] of Object.entries(ctx.startRects)) next[id] = { x: Math.round(r.x + dx), y: Math.round(r.y + dy), w: r.w, h: r.h };
      draftSet(next);
      return;
    }
    if (ctx.kind === 'resize') {
      const dx0 = p.x - ctx.startX, dy0 = p.y - ctx.startY;
      if (Math.abs(dx0) > 0.5 || Math.abs(dy0) > 0.5) ctx.moved = true;
      let rect = resizeRect(ctx.startRect, ctx.dir, dx0, dy0, snapEnabled, gridSize, 8);
      rect = clampRectToScreen(rect, W, H);
      ctx.rect = rect;
      draftSet({ [ctx.id]: rect });
      return;
    }
    if (ctx.kind === 'vertex') {
      ctx.moved = true;
      let nx = clamp01((p.x - ctx.rect.x) / Math.max(1, ctx.rect.w));
      let ny = clamp01((p.y - ctx.rect.y) / Math.max(1, ctx.rect.h));
      if (ctx.rotation) {
        const inv = rotatePoints([[nx, ny]], -ctx.rotation, 0.5, 0.5)[0];
        nx = clamp01(inv[0]);
        ny = clamp01(inv[1]);
      }
      const rounded: NormPoint = [Math.round(nx * 1000) / 1000, Math.round(ny * 1000) / 1000];
      const next = ctx.startPoints.map((pt, i) => (i === ctx.index ? rounded : pt));
      const target = page.widgets.find((w) => w.id === ctx.id);
      if (target) {
        // 拖动过程中不写入撤销历史（history=false），一次撤销即可回到拖动前
        st.updateWidget(ctx.id, { shapeKind: shapeKindOf(target), shapePoints: next.map(([x, y]) => [x, y] as [number, number]) }, false);
      }
      return;
    }
    if (ctx.kind === 'marquee') {
      const x = Math.min(ctx.startX, p.x), y = Math.min(ctx.startY, p.y);
      const w = Math.abs(p.x - ctx.startX), h = Math.abs(p.y - ctx.startY);
      if (w > 2 || h > 2) ctx.moved = true;
      const mr: Rect = { x, y, w, h };
      setMarquee(mr);
      const ids = new Set(ctx.baseIds);
      for (const wd of page.widgets) {
        if (!wd.visible || wd.locked) continue;
        const wr = effRects.get(wd.id) ?? wd;
        if (!wd.parentId && intersects(mr, { x: wr.x, y: wr.y, w: wr.w, h: wr.h })) ids.add(wd.id);
      }
      st.setSelection(Array.from(ids));
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const ctx = ctxRef.current;
    ctxRef.current = null;
    setDragging(false);
    setGuides([]);
    setMarquee(null);
    try { containerRef.current?.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (!ctx) { setCursor('default'); return; }
    if (ctx.kind === 'move') {
      if (ctx.moved) {
        const patches: Record<string, Partial<Widget>> = {};
        for (const [id, r] of Object.entries(ctx.startRects)) patches[id] = { x: Math.round(r.x + ctx.dx), y: Math.round(r.y + ctx.dy) };
        useEditor.getState().updateWidgets(patches);
      } else if (ctx.wasSelected) {
        useEditor.getState().select(ctx.clickedId);
      }
      draftSet({});
    } else if (ctx.kind === 'resize') {
      if (ctx.moved && ctx.rect) useEditor.getState().updateWidget(ctx.id, { x: ctx.rect.x, y: ctx.rect.y, w: ctx.rect.w, h: ctx.rect.h });
      draftSet({});
    } else if (ctx.kind === 'vertex') {
      draftSet({});
    }
    setCursor(useEditor.getState().mode === 'design' && tool === 'pan' ? 'grab' : 'default');
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const type = e.dataTransfer.getData('application/x-touchui-widget') as WidgetType;
    if (!type) return;
    const p = toDesign(e.clientX, e.clientY);
    useEditor.getState().addWidget(type, Math.round(p.x - 45), Math.round(p.y - 20));
  };

  const gridStep = useMemo(() => {
    let step = Math.max(1, gridSize);
    while (W / step > 220 || H / step > 220) step *= 2;
    return step;
  }, [gridSize, W, H]);

  const gridLines = useMemo(() => {
    if (!showGrid) return null;
    const elems: Array<{ pts: number[]; key: string }> = [];
    for (let x = gridStep; x < W; x += gridStep) elems.push({ pts: [x, 0, x, H], key: `x${x}` });
    for (let y = gridStep; y < H; y += gridStep) elems.push({ pts: [0, y, W, y], key: `y${y}` });
    return elems;
  }, [showGrid, gridStep, W, H]);

  const handleSize = 8 / zoom;
  const selStroke = 1.6 / zoom;
  const activeHandles = singleSelected && singleRect && !singleSelected.locked ? HANDLE_DIRS : [];
  const multiple = selectedIds.length > 1;
  const multiBounds = multiple ? rectsBounds(selectedIds.map((id) => {
    const w = page.widgets.find((x) => x.id === id);
    if (!w) return { x: 0, y: 0, w: 0, h: 0 };
    return draft[id] ?? { x: w.x, y: w.y, w: w.w, h: w.h };
  })) : null;

  const coordsText = (() => {
    const p = mouse ? `X ${mouse.x}  Y ${mouse.y}` : 'X -  Y -';
    if (singleRect) return `${p}   |   选中 ${singleRect.x}, ${singleRect.y} · ${singleRect.w} × ${singleRect.h}`;
    if (selectedIds.length > 1) return `${p}   |   已选 ${selectedIds.length} 个控件`;
    return `${p}   |   缩放 ${Math.round(zoom * 100)}%`;
  })();

  return (
    <div
      className={`canvas-area ${showGrid ? 'dotted' : ''}`}
      ref={containerRef}
      data-testid="canvas"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
      onDrop={onDrop}
    >
      <Stage width={viewportW} height={viewportH} x={pan.x} y={pan.y} scaleX={zoom} scaleY={zoom}>
        <Layer listening={false}>
          <Group>
            <KRect x={0} y={0} width={W} height={H} fill={resolvedPage.background} shadowColor="#000000" shadowBlur={32} shadowOpacity={0.55} shadowOffsetY={10} />
            {gridLines && gridLines.map((l) => (
              <Line key={l.key} points={l.pts} stroke="#7c93b5" strokeWidth={1 / zoom} opacity={0.13} />
            ))}
            <KRect x={0} y={0} width={W} height={H} stroke="#3b4d69" strokeWidth={1 / zoom} opacity={0.8} />
          </Group>
        </Layer>
        <SceneLayer widgets={renderWidgets} assets={project.assets} draft={draft} />
        <Layer listening={false}>
          {guides.map((g, i) => g.axis === 'x'
            ? <Line key={i} points={[g.position, g.start ?? 0, g.position, g.end ?? H]} stroke="#f472b6" strokeWidth={1 / zoom} dash={[5 / zoom, 4 / zoom]} />
            : <Line key={i} points={[g.start ?? 0, g.position, g.end ?? W, g.position]} stroke="#f472b6" strokeWidth={1 / zoom} dash={[5 / zoom, 4 / zoom]} />)}
          {selectedIds.map((id) => {
            const w = displayMap.get(id);
            if (!w) return null;
            return <KRect key={id} x={w.x} y={w.y} width={w.w} height={w.h} stroke="#3b82f6" strokeWidth={selStroke} listening={false} />;
          })}
          {multiBounds && selectedIds.length > 1 && (
            <KRect x={multiBounds.x - 4 / zoom} y={multiBounds.y - 4 / zoom} width={multiBounds.w + 8 / zoom} height={multiBounds.h + 8 / zoom} stroke="#60a5fa" strokeWidth={1 / zoom} dash={[6 / zoom, 4 / zoom]} listening={false} />
          )}
          {singleRect && activeHandles.map((dir) => {
            const hp = handlePoint(singleRect, dir);
            return (
              <KRect key={dir} x={hp.x - handleSize / 2} y={hp.y - handleSize / 2} width={handleSize} height={handleSize} fill="#ffffff" stroke="#2563eb" strokeWidth={1.2 / zoom} cornerRadius={1.5 / zoom} listening={false} />
            );
          })}
          {editableShape && singleRect && editableVertexPoints.map(([nx, ny], i) => {
            const vx = singleRect.x + nx * singleRect.w;
            const vy = singleRect.y + ny * singleRect.h;
            const r = (activeVertex === i ? 5.5 : 4.5) / zoom;
            return (
              <Circle
                key={`vertex-${i}`}
                x={vx}
                y={vy}
                radius={r}
                fill={activeVertex === i ? '#f59e0b' : '#ffffff'}
                stroke="#2563eb"
                strokeWidth={1.4 / zoom}
                listening={false}
              />
            );
          })}
          {marquee && <KRect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} fill="rgba(59,130,246,0.12)" stroke="#60a5fa" strokeWidth={1 / zoom} dash={[4 / zoom, 3 / zoom]} />}
        </Layer>
      </Stage>

      <div className="canvas-toolbar" onPointerDown={(e) => e.stopPropagation()}>
        <button className={`canvas-tool ${tool === 'select' ? 'active' : ''}`} onClick={() => setTool('select')} title="选择工具（V）"><MousePointer2 size={14} /> 选择</button>
        <button className={`canvas-tool ${tool === 'pan' ? 'active' : ''}`} onClick={() => setTool('pan')} title="平移画布（按住空格或鼠标中键也可平移）"><Hand size={14} /> 平移</button>
        <div style={{ width: 1, height: 18, background: 'var(--border)', margin: '0 2px' }} />
        <button className={`canvas-tool ${showGrid ? 'active' : ''}`} onClick={() => useEditor.getState().toggleGrid()} title="显示 / 隐藏网格"><Grid3X3 size={14} /> 网格</button>
        <button className={`canvas-tool ${snapEnabled ? 'active' : ''}`} onClick={() => useEditor.getState().toggleSnap()} title="网格吸附与智能参考线"><Magnet size={14} /> 吸附</button>
      </div>

      <div className="canvas-badge" onPointerDown={(e) => e.stopPropagation()}>
        <span className="pill">{W} × {H} · RGB565</span>
        <span className="pill">{page.name}</span>
        <span className="pill">缩放 {Math.round(zoom * 100)}%</span>
      </div>
      <div className="canvas-coords" onPointerDown={(e) => e.stopPropagation()}>{coordsText}</div>
      {page.widgets.length === 0 && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', zIndex: 8 }}>
          <div style={{ textAlign: 'center', color: 'var(--muted)', background: 'color-mix(in srgb, var(--bg-panel) 78%, transparent)', padding: '16px 22px', borderRadius: 12, border: '1px dashed var(--border-strong)', maxWidth: 320 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>空白画布</div>
            <div style={{ fontSize: 12, lineHeight: 1.7 }}>从左侧拖拽控件到画布，或点击控件库中的控件快速添加。<br />选中控件后可在右侧配置属性、变量绑定与触摸事件。</div>
          </div>
        </div>
      )}

      <div className="zoom-controls" onPointerDown={(e) => e.stopPropagation()}>
        <button className="mini-btn" title="缩小 (Ctrl+-)" onClick={() => useEditor.getState().zoomBy(1 / 1.2)}><ZoomOut size={14} /></button>
        <button className="zoom-label" title="实际像素 (Ctrl+1)" onClick={() => useEditor.getState().zoom100()}>{Math.round(zoom * 100)}%</button>
        <button className="mini-btn" title="放大 (Ctrl+=)" onClick={() => useEditor.getState().zoomBy(1.2)}><ZoomIn size={14} /></button>
        <button className="mini-btn" title="适应画布 (Ctrl+0)" onClick={() => useEditor.getState().fitView()}><Maximize size={14} /></button>
      </div>
      <div className="canvas-hint">
        <span>空格 + 拖拽平移</span><span>·</span><span>Ctrl + 滚轮缩放</span><span>·</span><span>拖拽空白处框选</span><span>·</span><span>{zoomMode === 'fit' ? '自适应' : '手动缩放'}</span>
      </div>
    </div>
  );
}
