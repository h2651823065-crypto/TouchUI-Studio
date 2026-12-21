import { useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  Puzzle, Plus, Trash2, Save, Check, PenTool, Shapes, Grid3x3, RefreshCw, Layers, MousePointer2,
} from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { CustomShape } from '../types';
import { CUSTOM_SHAPE_PRESETS, clamp01, sanitizeCustomShape, type NormPoint } from '../core/shapes';
import ModalShell from './ModalShell';

type Pt = [number, number];

const SNAP_STEP = 0.05;
const MAX_POINTS = 96;
const DEFAULT_NEW_PRESET = 3; // 标注框

function snapRect(n: number, on: boolean): number {
  const v = on ? Math.round(n / SNAP_STEP) * SNAP_STEP : n;
  return Math.round(clamp01(v) * 1000) / 1000;
}

function ptsEqual(a: Pt[], b: Pt[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i][0] - b[i][0]) > 1e-6 || Math.abs(a[i][1] - b[i][1]) > 1e-6) return false;
  }
  return true;
}

function shapeToPathD(points: Pt[], closed: boolean): string {
  if (!points.length) return '';
  const d = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${(x * 100).toFixed(2)} ${(y * 100).toFixed(2)}`).join(' ');
  return closed ? `${d} Z` : d;
}

/** 图形库中的缩略预览（viewBox 0 0 100 100） */
function ShapeThumb({ points, closed, size = 30 }: { points: Pt[]; closed: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="ext-thumb" aria-hidden="true">
      <path d={shapeToPathD(points, closed)} fill={closed ? 'var(--accent-soft)' : 'none'} stroke="currentColor" strokeWidth={closed ? 3 : 5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function ExtensionsModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const activePageId = useEditor((s) => s.activePageId);
  const selectedIds = useEditor((s) => s.selectedIds);
  const addCustomShape = useEditor((s) => s.addCustomShape);
  const updateCustomShape = useEditor((s) => s.updateCustomShape);
  const removeCustomShape = useEditor((s) => s.removeCustomShape);
  const addShapeWidget = useEditor((s) => s.addShapeWidget);
  const updateWidget = useEditor((s) => s.updateWidget);
  const toast = useEditor((s) => s.toast);

  const library = project.customShapes ?? [];
  const page = project.pages.find((p) => p.id === activePageId);
  const selectedShapeWidget = selectedIds.length === 1 && page
    ? page.widgets.find((w) => w.id === selectedIds[0] && w.type === 'shape')
    : undefined;
  const shapeWidgetCount = project.pages.reduce((n, p) => n + p.widgets.filter((w) => w.type === 'shape').length, 0);

  const first = library[0];
  const preset0 = CUSTOM_SHAPE_PRESETS[DEFAULT_NEW_PRESET];
  const [editingId, setEditingId] = useState<string | null>(first ? first.id : null);
  const [name, setName] = useState(first?.name ?? preset0.name);
  const [points, setPoints] = useState<Pt[]>(() => (first ? first.points.map(([x, y]) => [x, y] as Pt) : preset0.points.map(([x, y]) => [x, y] as Pt)));
  const [closed, setClosed] = useState(first ? first.closed : preset0.closed);
  const [snapOn, setSnapOn] = useState(true);
  const [drawMode, setDrawMode] = useState<'move' | 'add'>('move');
  const [selectedVertex, setSelectedVertex] = useState<number | null>(null);

  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<number | null>(null);

  const editing = editingId ? library.find((s) => s.id === editingId) : undefined;
  const dirty = !editing
    || editing.name !== name.trim()
    || editing.closed !== closed
    || !ptsEqual(editing.points as Pt[], points);
  const minPoints = closed ? 3 : 2;
  const valid = points.length >= minPoints;
  const selPt = selectedVertex !== null ? points[selectedVertex] : undefined;

  const stats = useMemo(() => ({
    closedCount: library.filter((s) => s.closed).length,
    openCount: library.filter((s) => !s.closed).length,
  }), [library]);

  const loadShape = (s: CustomShape) => {
    setEditingId(s.id);
    setName(s.name);
    setPoints(s.points.map(([x, y]) => [x, y] as Pt));
    setClosed(s.closed);
    setSelectedVertex(null);
    setDrawMode('move');
  };

  const newCanvas = () => {
    setEditingId(null);
    setName(`自定义图形 ${library.length + 1}`);
    setPoints(preset0.points.map(([x, y]) => [x, y] as Pt));
    setClosed(true);
    setSelectedVertex(null);
    setDrawMode('move');
  };

  const addPreset = (idx: number) => {
    const preset = CUSTOM_SHAPE_PRESETS[idx];
    if (!preset) return;
    const pts = preset.points.map(([x, y]) => [x, y] as Pt);
    const id = addCustomShape(preset.name, pts, preset.closed);
    setEditingId(id);
    setName(preset.name);
    setPoints(pts);
    setClosed(preset.closed);
    setSelectedVertex(null);
    setDrawMode('move');
    toast(`已从预设添加图形「${preset.name}」到图形库，可继续编辑顶点`, 'success');
  };

  const saveLibrary = (silent = false): string | null => {
    const finalName = name.trim() || '自定义图形';
    const clean = points.map(([x, y]) => [clamp01(x), clamp01(y)] as Pt);
    if (editing) {
      updateCustomShape(editing.id, { name: finalName, points: clean, closed });
      if (!silent) toast(`已保存图形「${finalName}」到图形库（${clean.length} 个顶点）`, 'success');
      return editing.id;
    }
    const id = addCustomShape(finalName, clean, closed);
    setEditingId(id);
    if (!silent) toast(`已保存图形「${finalName}」到图形库（${clean.length} 个顶点）`, 'success');
    return id;
  };

  const removeFromLibrary = (id: string) => {
    const target = library.find((s) => s.id === id);
    removeCustomShape(id);
    if (editingId === id) {
      const rest = library.find((s) => s.id !== id);
      if (rest) loadShape(sanitizeCustomShape(rest));
      else {
        setEditingId(null);
        setName(`自定义图形 ${Math.max(1, library.length)}`);
        setPoints(preset0.points.map(([x, y]) => [x, y] as Pt));
        setClosed(preset0.closed);
        setSelectedVertex(null);
      }
    }
    toast(`已删除图形「${target?.name ?? ''}」`, 'info');
  };

  const normFromEvent = (e: { clientX: number; clientY: number }): Pt => {
    const svg = svgRef.current;
    if (!svg) return [0.5, 0.5];
    const rect = svg.getBoundingClientRect();
    const x = (e.clientX - rect.left) / Math.max(1, rect.width);
    const y = (e.clientY - rect.top) / Math.max(1, rect.height);
    return [snapRect(x, snapOn), snapRect(y, snapOn)];
  };

  const onSvgPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current !== null) return;
    if (drawMode === 'add') {
      if (points.length >= MAX_POINTS) { toast(`顶点数量已达上限 ${MAX_POINTS}`, 'warn'); return; }
      const p = normFromEvent(e);
      const next = [...points, p];
      setPoints(next);
      setSelectedVertex(next.length - 1);
      e.preventDefault();
      return;
    }
    setSelectedVertex(null);
  };

  const onVertexPointerDown = (e: ReactPointerEvent<SVGCircleElement>, index: number) => {
    e.stopPropagation();
    e.preventDefault();
    setSelectedVertex(index);
    dragRef.current = index;
    svgRef.current?.setPointerCapture?.(e.pointerId);
  };

  const onSvgPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const idx = dragRef.current;
    if (idx === null) return;
    const p = normFromEvent(e);
    setPoints((prev) => prev.map((pt, i) => (i === idx ? p : pt)));
  };

  const endDrag = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    try { svgRef.current?.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
  };

  const addVertex = () => {
    if (points.length >= MAX_POINTS) { toast(`顶点数量已达上限 ${MAX_POINTS}`, 'warn'); return; }
    let p: Pt = [0.5, 0.5];
    const last = points[points.length - 1];
    if (last) {
      const prev = points[points.length - 2] ?? [0.5, 0.5];
      p = [snapRect(clamp01(last[0] + (last[0] - prev[0]) + 0.05), snapOn), snapRect(clamp01(last[1] + (last[1] - prev[1]) + 0.05), snapOn)];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.04) p = [snapRect(clamp01(last[0] - 0.12), snapOn), snapRect(clamp01(last[1] + 0.12), snapOn)];
    }
    const next = [...points, p];
    setPoints(next);
    setSelectedVertex(next.length - 1);
  };

  const removeVertex = () => {
    if (selectedVertex === null) return;
    if (points.length <= minPoints) { toast(`${closed ? '闭合多边形' : '折线'}至少需要 ${minPoints} 个顶点`, 'warn'); return; }
    const next = points.filter((_, i) => i !== selectedVertex);
    setPoints(next);
    setSelectedVertex(Math.min(selectedVertex, next.length - 1));
  };

  const clearCanvas = () => {
    setPoints([]);
    setSelectedVertex(null);
    setDrawMode('add');
  };

  const setVertexCoord = (axis: 0 | 1, value: number) => {
    if (selectedVertex === null) return;
    const v = Math.round(clamp01(value) * 1000) / 1000;
    setPoints((prev) => prev.map((pt, i) => (i === selectedVertex ? (axis === 0 ? [v, pt[1]] : [pt[0], v]) : pt)));
  };

  const insertToCanvas = () => {
    if (!valid) { toast(`${closed ? '闭合多边形至少需要 3 个顶点' : '折线至少需要 2 个顶点'}`, 'warn'); return; }
    saveLibrary(true);
    const finalName = name.trim() || '自定义图形';
    const id = addShapeWidget(points, finalName, closed);
    if (!id) { toast('插入失败：当前页面不可用', 'error'); return; }
    toast(`已插入图形「${finalName}」到画布，可在画布上拖拽顶点继续微调`, 'success');
    onClose();
  };

  const applyToWidget = () => {
    if (!selectedShapeWidget) { toast('请先在画布或图层中选中一个图形控件', 'warn'); return; }
    if (!valid) { toast(`${closed ? '闭合多边形至少需要 3 个顶点' : '折线至少需要 2 个顶点'}`, 'warn'); return; }
    saveLibrary(true);
    const patch: Record<string, unknown> = {
      shapeKind: closed ? 'polygon' : 'line',
      shapePoints: points,
      shapeRotation: 0,
    };
    if (!closed) {
      patch.bgOpacity = 0;
      patch.borderWidth = Math.max(3, selectedShapeWidget.borderWidth);
    } else if (selectedShapeWidget.bgOpacity === 0) {
      patch.bgOpacity = 100;
    }
    updateWidget(selectedShapeWidget.id, patch);
    toast(`已将图形「${name.trim() || '自定义图形'}」应用到控件 ${selectedShapeWidget.name}`, 'success');
    onClose();
  };

  return (
    <ModalShell
      kind="extensions"
      title="扩展中心 · 自定义图形"
      sub="绘制、保存并管理自定义矢量图形（归一化顶点 0~1）；插入画布后可继续拖拽顶点编辑，并导出为 LVGL 8.3 绘制回调"
      icon={<Puzzle size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">图形库 {library.length} 个（闭合 {stats.closedCount} / 开放 {stats.openCount}） · 工程内图形控件 {shapeWidgetCount} 个</div>
          <button className="btn" onClick={onClose}>关闭</button>
          <button className="btn primary" onClick={insertToCanvas} disabled={!valid} data-testid="ext-insert"><Plus size={14} /> 插入到画布</button>
        </>
      )}
    >
      <div className="ext-layout">
        {/* 左列：图形库 + 预设 */}
        <aside className="ext-side">
          <div className="ext-side-head">
            <span><Layers size={13} /> 我的图形库</span>
            <span className="badge">{library.length}</span>
          </div>
          <div className="ext-lib-list" data-testid="ext-shape-list">
            {library.length === 0 && <div className="ext-empty">图形库为空，点击下方预设或「新建画布」开始绘制。</div>}
            {library.map((s) => (
              <div
                key={s.id}
                className={`ext-lib-item ${editingId === s.id ? 'active' : ''}`}
                data-testid={`ext-shape-${s.id}`}
                onClick={() => loadShape(s)}
              >
                <ShapeThumb points={s.points as Pt[]} closed={s.closed} />
                <div className="ext-lib-meta">
                  <div className="ext-lib-name" title={s.name}>{s.name}</div>
                  <div className="ext-lib-sub">{s.points.length} 点 · {s.closed ? '闭合' : '开放'}</div>
                </div>
                <button
                  className="mini-btn danger"
                  title="从图形库删除"
                  data-testid={`ext-delete-${s.id}`}
                  onClick={(e) => { e.stopPropagation(); removeFromLibrary(s.id); }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
          <div className="ext-side-actions">
            <button className="btn sm block" onClick={newCanvas} data-testid="ext-new"><RefreshCw size={12} /> 新建画布</button>
          </div>

          <div className="ext-side-head" style={{ marginTop: 14 }}>
            <span><Shapes size={13} /> 预设图形</span>
            <span className="hint">点击加入图形库</span>
          </div>
          <div className="ext-preset-grid">
            {CUSTOM_SHAPE_PRESETS.map((p, i) => (
              <button key={p.name} className="ext-preset" onClick={() => addPreset(i)} title={`添加预设「${p.name}」到图形库`} data-testid={`ext-preset-${i}`}>
                <ShapeThumb points={p.points as Pt[]} closed={p.closed} size={26} />
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        </aside>

        {/* 中列：矢量编辑器 */}
        <section className="ext-stage">
          <div className="ext-toolbar">
            <div className="seg" style={{ width: 190 }}>
              <button className={drawMode === 'move' ? 'active' : ''} onClick={() => setDrawMode('move')} data-testid="ext-mode-move"><MousePointer2 size={12} /> 移动顶点</button>
              <button className={drawMode === 'add' ? 'active' : ''} onClick={() => setDrawMode('add')} data-testid="ext-mode-add"><PenTool size={12} /> 添加顶点</button>
            </div>
            <div style={{ flex: 1 }} />
            <button className={`btn sm ${snapOn ? 'primary' : ''}`} onClick={() => setSnapOn((v) => !v)} title="网格吸附（步长 0.05）" data-testid="ext-snap"><Grid3x3 size={12} /> 吸附</button>
            <button className="btn sm" onClick={addVertex} data-testid="ext-add-vertex" title="在末尾追加一个顶点"><Plus size={12} /> 加点</button>
            <button className="btn sm" onClick={removeVertex} disabled={selectedVertex === null} data-testid="ext-remove-vertex" title="删除当前选中的顶点"><Trash2 size={12} /> 删点</button>
            <button className="btn sm" onClick={clearCanvas} data-testid="ext-clear" title="清空后进入添加顶点模式"><RefreshCw size={12} /> 清空</button>
          </div>
          <div className="ext-canvas-wrap">
            <svg
              ref={svgRef}
              className={`ext-canvas ${drawMode === 'add' ? 'drawing' : ''}`}
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              data-testid="ext-editor"
              onPointerDown={onSvgPointerDown}
              onPointerMove={onSvgPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <defs>
                <pattern id="ext-grid-small" width="5" height="5" patternUnits="userSpaceOnUse">
                  <path d="M 5 0 L 0 0 0 5" fill="none" stroke="var(--border)" strokeWidth="0.25" opacity="0.55" />
                </pattern>
                <pattern id="ext-grid" width="25" height="25" patternUnits="userSpaceOnUse">
                  <rect width="25" height="25" fill="url(#ext-grid-small)" />
                  <path d="M 25 0 L 0 0 0 25" fill="none" stroke="var(--border-strong)" strokeWidth="0.4" opacity="0.7" />
                </pattern>
              </defs>
              <rect x="0" y="0" width="100" height="100" fill="var(--bg-panel-2)" />
              <rect x="0" y="0" width="100" height="100" fill="url(#ext-grid)" />
              <line x1="50" y1="0" x2="50" y2="100" stroke="var(--accent)" strokeWidth="0.3" opacity="0.35" />
              <line x1="0" y1="50" x2="100" y2="50" stroke="var(--accent)" strokeWidth="0.3" opacity="0.35" />
              <path
                d={shapeToPathD(points, closed)}
                fill={closed ? 'var(--accent)' : 'none'}
                fillOpacity={0.28}
                stroke="var(--accent-2)"
                strokeWidth={1.4}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                data-testid="ext-path"
              />
              {points.map(([x, y], i) => (
                <circle
                  key={i}
                  cx={x * 100}
                  cy={y * 100}
                  r={selectedVertex === i ? 2.6 : 2.0}
                  fill={selectedVertex === i ? '#f59e0b' : '#ffffff'}
                  stroke="#2563eb"
                  strokeWidth={0.7}
                  vectorEffect="non-scaling-stroke"
                  className="ext-vertex"
                  data-testid={`ext-vertex-${i}`}
                  onPointerDown={(e) => onVertexPointerDown(e, i)}
                />
              ))}
            </svg>
            <div className="ext-canvas-badge">
              {points.length} 个顶点 · {closed ? '闭合多边形' : '开放折线'}
              {selectedVertex !== null && selPt ? ` · 当前顶点 #${selectedVertex + 1} (${selPt[0].toFixed(3)}, ${selPt[1].toFixed(3)})` : ' · 点击顶点选中，拖拽移动'}
            </div>
          </div>
          <div className="ext-stage-foot">
            <span className="hint">
              {drawMode === 'add' ? '添加顶点模式：在画布空白处点击即可追加顶点；拖拽已有顶点仍可调整位置。' : '移动顶点模式：按住白色顶点圆点拖动；点击空白取消选中。坐标已归一化到 0 ~ 1，并自动吸附到 0.05 网格。'}
            </span>
          </div>
        </section>

        {/* 右列：属性与动作 */}
        <aside className="ext-props">
          <div className="ext-side-head"><span>图形属性</span>{dirty ? <span className="badge amber">未保存</span> : <span className="badge green">已保存</span>}</div>
          <div className="form-field">
            <label>图形名称</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：品牌 Logo / 箭头标注" data-testid="ext-name" />
          </div>
          <div className="form-field">
            <label>路径类型</label>
            <div className="seg">
              <button className={closed ? 'active' : ''} onClick={() => setClosed(true)} data-testid="ext-closed-true">闭合多边形</button>
              <button className={!closed ? 'active' : ''} onClick={() => setClosed(false)} data-testid="ext-closed-false">开放折线</button>
            </div>
            <div className="hint">闭合 = 填充 + 描边（LVGL 多边形 + 逐边描边）；开放 = 仅描边折线，适合对勾、曲线、连接线。</div>
          </div>
          {selPt && (
            <div className="form-field">
              <label>选中顶点 #{selectedVertex! + 1}（归一化坐标）</label>
              <div className="grid-2">
                <div className="num-field"><span className="unit">X</span><input className="input" type="number" step={0.01} min={0} max={1} value={selPt[0]} onChange={(e) => setVertexCoord(0, Number(e.target.value))} data-testid="ext-vx" /></div>
                <div className="num-field"><span className="unit">Y</span><input className="input" type="number" step={0.01} min={0} max={1} value={selPt[1]} onChange={(e) => setVertexCoord(1, Number(e.target.value))} data-testid="ext-vy" /></div>
              </div>
            </div>
          )}
          {!valid && <div className="warn-text">{closed ? '闭合多边形至少需要 3 个顶点' : '开放折线至少需要 2 个顶点'}，当前 {points.length} 个。</div>}
          <div className="ext-props-actions">
            <button className="btn sm block" onClick={() => saveLibrary()} data-testid="ext-save"><Save size={12} /> 保存到图形库</button>
            <button className="btn sm block" onClick={applyToWidget} disabled={!selectedShapeWidget || !valid} data-testid="ext-apply-widget" title={selectedShapeWidget ? `把当前图形顶点套用到控件「${selectedShapeWidget.name}」` : '请先在画布选中一个图形控件'}><Check size={12} /> 应用到选中图形控件</button>
            {editing && (
              <button className="btn sm block danger" onClick={() => removeFromLibrary(editing.id)} data-testid="ext-remove"><Trash2 size={12} /> 从图形库删除</button>
            )}
          </div>
          <div className="ext-note">
            <div><b>使用方式</b></div>
            <div>1. 在画布绘制顶点，保存到图形库；</div>
            <div>2. 点击「插入到画布」生成图形控件（可再在画布拖拽顶点手柄 / 在属性面板编辑）；</div>
            <div>3. 导出时生成 <code>LV_EVENT_DRAW_MAIN</code> 回调，使用 <code>lv_draw_polygon</code> 与逐边 <code>lv_draw_line</code> 绘制，无需额外 RAM。</div>
          </div>
          {!selectedShapeWidget && <div className="hint">提示：先在画布中选中一个「图形」控件，才能使用「应用到选中图形控件」。</div>}
        </aside>
      </div>
    </ModalShell>
  );
}
