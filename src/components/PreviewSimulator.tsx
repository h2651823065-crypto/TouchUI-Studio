import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';
import {
  X, Play, Pause, StepForward, RotateCcw, Eraser, List, Braces, Layers, Terminal, MonitorPlay, Info, Workflow, Cable, Rotate3d,
} from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { Page, Project, RuntimeWidgetState, SimLog, UiVariable, Widget, WidgetType } from '../types';
import { screenDims, CONTROL_META } from '../core/defaults';
import {
  initRuntime, tickRuntime, effectiveWidget, applyWidgetInput, fireEvent, keypadPress,
  setVariable, variableDisplayValue, formatWithUnit, formatNumberValue, currentImuReading,
  activateMenuItem, menuNavigateBack,
  type RuntimeState,
} from '../core/runtime';
import { hasMenuChildren, menuEntryAction, menuEntryCount, resolveMenuLevel } from '../core/menu';
import { fontCssFamily } from '../core/assets';
import { computePageLayout } from '../core/layout';
import { resolveProjectColors, isTokenRef } from '../core/theme';
import { qrMatrixFor } from '../core/qr';
import { validateFlows, FLOW_NODE_META } from '../core/flows';
import { buildSimRequest } from '../core/comm';
import { tryParseExpr } from '../core/expr';
import ShapeSvg from './ShapeSvg';
import { IMU_CHANNELS, defaultImuSim, drawImuScene, sanitizeImuSim, type ImuAngles, type ImuSample } from '../core/imu';

/* ------------------------------ 样式辅助 ------------------------------ */
function normHex(hex: string): string {
  const s = (hex || '#000000').trim();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
  return '#000000';
}

function withAlpha(hex: string, pct: number): string {
  const h = normHex(hex);
  const r = parseInt(h.slice(1, 3), 16);
  const g = parseInt(h.slice(3, 5), 16);
  const b = parseInt(h.slice(5, 7), 16);
  const a = Math.max(0, Math.min(100, pct)) / 100;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function fontStack(family: string): string {
  if (family && family !== 'default') return `"${fontCssFamily(family)}", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif`;
  return '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif';
}

function frameOf(w: Widget): CSSProperties {
  return {
    left: w.x,
    top: w.y,
    width: w.w,
    height: w.h,
    opacity: Math.max(0, Math.min(1, w.opacity / 100)),
  };
}

function boxOf(w: Widget): CSSProperties {
  const s: CSSProperties = frameOf(w);
  if (w.bgOpacity > 0) s.background = withAlpha(w.bgColor, w.bgOpacity);
  if (w.borderWidth > 0) s.border = `${w.borderWidth}px solid ${w.borderColor}`;
  if (w.radius > 0) s.borderRadius = w.radius;
  if (w.shadowEnabled) s.boxShadow = `${w.shadowOffsetX}px ${w.shadowOffsetY}px ${w.shadowWidth}px ${withAlpha(w.shadowColor, 68)}`;
  return s;
}

const ALIGN_FLEX: Record<string, CSSProperties['justifyContent']> = {
  left: 'flex-start',
  center: 'center',
  right: 'flex-end',
};

function effectiveText(eff: Widget): string {
  if (eff.text !== undefined) return eff.text;
  return '';
}

function widgetStateSummary(eff: Widget, runtime?: RuntimeState): string {
  const parts: string[] = [];
  if (!eff.visible) parts.push('已隐藏');
  const t = eff.type as WidgetType;
  if (t === 'slider' || t === 'bar' || t === 'arc') parts.push(`value=${eff.value ?? 0}`);
  else if (t === 'switch' || t === 'checkbox') parts.push(`checked=${eff.checked ? 'true' : 'false'}`);
  else if (t === 'led') parts.push(`on=${eff.on ? 'true' : 'false'}`);
  else if (t === 'dropdown' || t === 'roller' || t === 'list') parts.push(`index=${eff.selectedIndex ?? 0}`);
  else if (t === 'table') parts.push(`表格 ${eff.rows ?? 0}×${eff.cols ?? 0}`);
  else if (t === 'calendar') parts.push(`日期 ${eff.selectedDate ?? '-'}`);
  else if (t === 'qrcode') parts.push(`"${(eff.text ?? '').slice(0, 24)}"`);
  else if (t === 'shape') parts.push(`图形 ${eff.shapeKind ?? 'star'}`);
  else if (t === 'chart') parts.push('实时曲线');
  else if (t === 'textarea') parts.push(`text="${(eff.text ?? '').slice(0, 24)}"`);
  else if (t === 'menu') {
    const level = resolveMenuLevel(eff.menuEntries ?? [], eff.menuTitle ?? '', runtime?.menuPaths[eff.id] ?? []);
    parts.push(`菜单「${level.title || '根'}」· 第 ${level.path.length + 1} 级 · 本层 ${level.items.length} 项 / 共 ${menuEntryCount(eff.menuEntries)} 项`);
  }
  else if (t === 'image' || t === 'panel' || t === 'keypad') parts.push(eff.name);
  else parts.push(`text="${(eff.text ?? '').replace(/\n/g, ' ').slice(0, 28)}"`);
  return parts.join(' · ') || '-';
}

const LOG_TAGS: Record<SimLog['kind'], string> = {
  event: '事件',
  action: '动作',
  variable: '变量',
  page: '页面',
  'user-call': '用户函数',
  error: '错误',
  system: '系统',
};

/* ------------------------------ 二维码画布 ------------------------------ */
function QrCanvas({ text, width, height, dark, light }: { text: string; width: number; height: number; dark: string; light: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const side = Math.max(21, Math.min(width, height));
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const qr = qrMatrixFor(text);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(side * dpr));
    canvas.height = Math.max(1, Math.round(side * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, side, side);
    if (qr.size === 0) return;
    const margin = 2;
    const total = qr.size + margin * 2;
    const cell = side / total;
    ctx.fillStyle = dark;
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (!qr.modules[r][c]) continue;
        ctx.fillRect(Math.floor((c + margin) * cell), Math.floor((r + margin) * cell), Math.ceil(cell), Math.ceil(cell));
      }
    }
  }, [text, side, dark, light]);
  return <canvas ref={ref} width={side} height={side} style={{ width: side, height: side, display: 'block' }} data-testid="pv-qrcode" />;
}

/* ------------------------------ 单个运行时控件 ------------------------------ */
function RuntimeWidget({ project, runtime, widget, onChanged }: {
  project: Project;
  runtime: RuntimeState;
  widget: Widget;
  onChanged: () => void;
}) {
  const eff = effectiveWidget(widget, runtime);
  const [pressed, setPressed] = useState(false);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const pressRef = useRef<{ x: number; y: number; long: boolean; moved: boolean; timer: number | null }>({
    x: 0, y: 0, long: false, moved: false, timer: null,
  });
  const dragRef = useRef<{ active: boolean; moved: boolean }>({ active: false, moved: false });

  useEffect(() => () => {
    if (pressRef.current.timer !== null) window.clearTimeout(pressRef.current.timer);
  }, []);

  if (!eff.visible) return null;

  const locked = widget.binding?.mode === 'readOnly';
  const isButton = eff.type === 'button';
  const hasPress = widget.events.some((e) => e.trigger === 'press');
  const hasRelease = widget.events.some((e) => e.trigger === 'release');
  const hasClick = widget.events.some((e) => e.trigger === 'click');
  const hasLong = widget.events.some((e) => e.trigger === 'longpress');
  const nativePress = isButton || eff.type === 'switch' || eff.type === 'checkbox' || eff.type === 'dropdown';
  const pointerInteractive = nativePress || hasPress || hasRelease || hasClick || hasLong;

  const clearPressTimer = () => {
    if (pressRef.current.timer !== null) {
      window.clearTimeout(pressRef.current.timer);
      pressRef.current.timer = null;
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = pressRef.current;
    clearPressTimer();
    p.x = e.clientX;
    p.y = e.clientY;
    p.long = false;
    p.moved = false;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
    setPressed(true);
    if (hasPress) fireEvent(project, runtime, widget.id, 'press');
    if (hasLong) {
      p.timer = window.setTimeout(() => {
        p.timer = null;
        p.long = true;
        fireEvent(project, runtime, widget.id, 'longpress');
        onChanged();
      }, 550);
    }
    onChanged();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pressRef.current;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) p.moved = true;
  };

  const onPointerUp = () => {
    const p = pressRef.current;
    clearPressTimer();
    setPressed(false);
    if (hasRelease) fireEvent(project, runtime, widget.id, 'release');
    const isClick = !p.long && !p.moved;
    if (isClick && !locked) {
      if (eff.type === 'switch' || eff.type === 'checkbox') {
        applyWidgetInput(project, runtime, widget.id, { checked: !eff.checked });
      } else if (eff.type === 'dropdown') {
        setOpen((o) => !o);
      }
    }
    if (isClick && hasClick) fireEvent(project, runtime, widget.id, 'click');
    onChanged();
  };

  const onPointerCancel = () => {
    clearPressTimer();
    setPressed(false);
    onChanged();
  };

  const pressHandlers = pointerInteractive ? {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
  } : {};

  const interactiveStyle: CSSProperties = pointerInteractive
    ? { pointerEvents: 'auto', cursor: isButton || hasClick || nativePress ? 'pointer' : 'default' }
    : {};

  const frame = frameOf(eff);
  const textFont: CSSProperties = {
    fontFamily: fontStack(eff.fontFamily),
    fontSize: eff.fontSize,
    color: eff.textColor,
  };
  const common = {
    'data-widget-id': widget.id,
    'data-widget-type': eff.type,
    'data-widget-name': eff.name,
    'data-testid': `sim-widget-${widget.id}`,
  } as const;

  /* ---------- 文本 / 数值显示 ---------- */
  if (eff.type === 'label') {
    return (
      <div
        {...common}
        className={`pv-widget pv-label ${pointerInteractive ? 'interactive' : ''}`}
        style={{ ...boxOf(eff), ...textFont, justifyContent: ALIGN_FLEX[eff.textAlign] ?? 'flex-start', ...interactiveStyle }}
        {...pressHandlers}
      >
        {effectiveText(eff)}
      </div>
    );
  }

  if (eff.type === 'value') {
    const text = eff.text ?? formatWithUnit(Number(eff.value ?? 0), eff.decimals ?? 0, eff.unit);
    return (
      <div
        {...common}
        className={`pv-widget pv-value ${pointerInteractive ? 'interactive' : ''}`}
        style={{ ...boxOf(eff), ...textFont, justifyContent: ALIGN_FLEX[eff.textAlign] ?? 'flex-start', ...interactiveStyle }}
        {...pressHandlers}
      >
        {text}
      </div>
    );
  }

  /* ---------- 按钮 ---------- */
  if (eff.type === 'button') {
    return (
      <div
        {...common}
        className={`pv-widget pv-btn interactive ${pressed ? 'pressed' : ''}`}
        style={{
          ...boxOf(eff),
          ...textFont,
          color: eff.textColor,
          justifyContent: ALIGN_FLEX[eff.textAlign] ?? 'center',
          ...interactiveStyle,
        }}
        {...pressHandlers}
      >
        {effectiveText(eff)}
      </div>
    );
  }

  /* ---------- 图片 ---------- */
  if (eff.type === 'image') {
    const asset = eff.imageAssetId ? project.assets.find((a) => a.id === eff.imageAssetId && a.kind === 'image') : undefined;
    if (!asset) {
      return (
        <div
          {...common}
          className={`pv-widget ${pointerInteractive ? 'interactive' : ''}`}
          style={{
            ...frame, borderRadius: Math.max(6, eff.radius), background: '#1e293b', display: 'flex', alignItems: 'center',
            justifyContent: 'center', color: '#64748b', fontSize: 12, overflow: 'hidden',
            ...(pointerInteractive ? { pointerEvents: 'auto', cursor: hasClick ? 'pointer' : 'default' } : {}),
          }}
          {...pressHandlers}
        >
          未选择图片
        </div>
      );
    }
    const fit = eff.fit === 'cover' ? 'cover' : eff.fit === 'stretch' ? 'fill' : 'contain';
    return (
      <div
        {...common}
        className={`pv-widget ${pointerInteractive ? 'interactive' : ''}`}
        style={{ ...frame, overflow: 'hidden', borderRadius: eff.radius, ...(pointerInteractive ? { pointerEvents: 'auto', cursor: hasClick ? 'pointer' : 'default' } : {}) }}
        {...pressHandlers}
      >
        <img className="pv-image" src={asset.dataUrl} alt={asset.name} draggable={false} style={{ width: '100%', height: '100%', objectFit: fit, display: 'block' }} />
      </div>
    );
  }

  /* ---------- 面板容器 ---------- */
  if (eff.type === 'panel') {
    return (
      <div
        {...common}
        className={`pv-widget pv-panel ${pointerInteractive ? 'interactive' : ''}`}
        style={{ ...boxOf(eff), ...(pointerInteractive ? { pointerEvents: 'auto', cursor: hasClick ? 'pointer' : 'default' } : {}) }}
        {...pressHandlers}
      />
    );
  }

  /* ---------- 开关 ---------- */
  if (eff.type === 'switch') {
    const on = !!eff.checked;
    const knob = Math.max(8, eff.h - 6);
    const st: CSSProperties = {
      ...frame,
      background: on ? (eff.color || '#3b82f6') : (eff.trackColor || '#22344d'),
      borderRadius: 999,
      pointerEvents: 'auto',
      cursor: locked ? 'default' : 'pointer',
    };
    return (
      <div {...common} className={`pv-widget pv-switch ${pressed ? 'pressed' : ''} ${locked ? 'disabled' : ''}`} style={st} {...pressHandlers}>
        <span
          className="knob"
          style={{
            width: knob, height: knob, top: (eff.h - knob) / 2,
            left: on ? eff.w - knob - 3 : 3,
            background: eff.knobColor || '#f8fafc',
          }}
        />
      </div>
    );
  }

  /* ---------- 滑动条 ---------- */
  if (eff.type === 'slider') {
    const min = eff.min ?? 0;
    const max = eff.max ?? 100;
    const step = Math.max(0.0001, eff.step ?? 1);
    const clampVal = (v: number) => Math.max(min, Math.min(max, v));
    const val = clampVal(eff.value ?? min);
    const ratio = max > min ? (val - min) / (max - min) : 0;
    const trackH = Math.max(4, Math.min(eff.h, Math.round(eff.h * 0.3)));
    const knobD = Math.max(12, Math.min(eff.h, 24));

    const setFromClientX = (clientX: number) => {
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const r = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      let v = min + r * (max - min);
      v = min + Math.round((v - min) / step) * step;
      v = Math.max(min, Math.min(max, Number(v.toFixed(6))));
      applyWidgetInput(project, runtime, widget.id, { value: v });
      onChanged();
    };

    const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (locked) return;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      dragRef.current = { active: true, moved: false };
      if (hasPress) fireEvent(project, runtime, widget.id, 'press');
      setFromClientX(e.clientX);
    };
    const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRef.current.active) return;
      dragRef.current.moved = true;
      setFromClientX(e.clientX);
    };
    const onUp = () => {
      if (!dragRef.current.active) return;
      dragRef.current.active = false;
      if (hasRelease) fireEvent(project, runtime, widget.id, 'release');
      if (!dragRef.current.moved && hasClick) fireEvent(project, runtime, widget.id, 'click');
      onChanged();
    };

    return (
      <div
        {...common}
        ref={rootRef}
        className={`pv-widget pv-slider ${locked ? 'disabled' : ''}`}
        style={{ ...frame, pointerEvents: 'auto', cursor: locked ? 'default' : 'pointer' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => { dragRef.current.active = false; }}
        data-value={val}
      >
        <div className="rail" style={{ height: trackH, background: eff.trackColor || '#22344d' }} />
        <div className="fill" style={{ height: trackH, width: `${ratio * 100}%`, background: eff.color || '#3b82f6' }} />
        <div className="knob" style={{ left: `${ratio * 100}%`, width: knobD, height: knobD, background: eff.knobColor || '#f8fafc' }} />
      </div>
    );
  }

  /* ---------- 进度条 ---------- */
  if (eff.type === 'bar') {
    const min = eff.min ?? 0;
    const max = eff.max ?? 100;
    const val = Math.max(min, Math.min(max, eff.value ?? min));
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    return (
      <div
        {...common}
        className={`pv-widget pv-bar ${pointerInteractive ? 'interactive' : ''}`}
        style={{
          ...frame, background: eff.trackColor || '#22344d', borderRadius: eff.radius, overflow: 'hidden',
          ...(pointerInteractive ? { pointerEvents: 'auto', cursor: hasClick ? 'pointer' : 'default' } : {}),
        }}
        {...pressHandlers}
      >
        <div className="fill" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: eff.color || '#3b82f6', borderRadius: eff.radius }} />
      </div>
    );
  }

  /* ---------- 圆形仪表 ---------- */
  if (eff.type === 'arc') {
    const min = eff.min ?? 0;
    const max = eff.max ?? 100;
    const val = Math.max(min, Math.min(max, eff.value ?? min));
    const ratio = max > min ? (val - min) / (max - min) : 0;
    const size = Math.min(eff.w, eff.h);
    const thickness = Math.max(2, Math.min(eff.thickness ?? 12, Math.max(2, size / 2 - 2)));
    const r = Math.max(1, (size - thickness) / 2 - 1);
    const cx = eff.w / 2;
    const cy = eff.h / 2;
    const polar = (deg: number) => {
      const a = (deg * Math.PI) / 180;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
    };
    const arcPath = (startDeg: number, sweepDeg: number) => {
      const [x1, y1] = polar(startDeg);
      const [x2, y2] = polar(startDeg + sweepDeg);
      const large = sweepDeg > 180 ? 1 : 0;
      return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
    };
    const sweep = 270 * ratio;
    return (
      <div
        {...common}
        className={`pv-widget pv-arc ${pointerInteractive ? 'interactive' : ''}`}
        style={{ ...frame, ...(pointerInteractive ? { pointerEvents: 'auto', cursor: hasClick ? 'pointer' : 'default' } : {}) }}
        {...pressHandlers}
      >
        <svg width={eff.w} height={eff.h} viewBox={`0 0 ${eff.w} ${eff.h}`} style={{ display: 'block', overflow: 'visible' }}>
          <path d={arcPath(135, 270)} fill="none" stroke={eff.trackColor || '#22344d'} strokeWidth={thickness} strokeLinecap="round" />
          {sweep > 0.05 && (
            <path d={arcPath(135, sweep)} fill="none" stroke={eff.color || '#3b82f6'} strokeWidth={thickness} strokeLinecap="round" />
          )}
          {eff.showValue && (
            <text
              x={cx} y={cy} textAnchor="middle" dominantBaseline="central"
              fill={eff.textColor} fontSize={eff.fontSize} fontFamily={fontStack(eff.fontFamily)} fontWeight={600}
            >
              {String(Math.round(val))}
            </text>
          )}
        </svg>
      </div>
    );
  }

  /* ---------- LED 指示灯 ---------- */
  if (eff.type === 'led') {
    const on = !!eff.on;
    const color = eff.color || '#22c55e';
    const st: CSSProperties = {
      ...frame,
      borderRadius: '50%',
      background: on ? color : (eff.offColor || '#475569'),
      ...(pointerInteractive ? { pointerEvents: 'auto', cursor: hasClick ? 'pointer' : 'default' } : {}),
    };
    if (on && !eff.pulse) st.boxShadow = `0 0 10px 1px ${withAlpha(color, 75)}`;
    return (
      <div
        {...common}
        className={`pv-widget pv-led ${on ? 'on' : ''} ${on && eff.pulse ? 'pulse' : ''} ${pointerInteractive ? 'interactive' : ''}`}
        style={{ ...st, ['--led-glow' as never]: withAlpha(color, 80) } as CSSProperties}
        {...pressHandlers}
      />
    );
  }

  /* ---------- 下拉选择框 ---------- */
  if (eff.type === 'dropdown') {
    const options = eff.options && eff.options.length ? eff.options : ['选项 1'];
    const idx = Math.max(0, Math.min(options.length - 1, eff.selectedIndex ?? 0));
    const stop = (e: React.SyntheticEvent) => e.stopPropagation();
    return (
      <div
        {...common}
        className={`pv-widget pv-dropdown ${open ? 'open' : ''} ${pressed ? 'pressed' : ''}`}
        style={{ ...boxOf(eff), ...textFont, cursor: locked ? 'default' : 'pointer' }}
        {...pressHandlers}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{options[idx]}</span>
        <svg className="arrow" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="6 9 12 15 18 9" />
        </svg>
        {open && !locked && (
          <div className="pv-dropdown-menu" onPointerDown={stop} onPointerUp={stop} onClick={stop}>
            {options.map((opt, i) => (
              <button
                key={i}
                className={i === idx ? 'sel' : ''}
                style={{ fontFamily: fontStack(eff.fontFamily), fontSize: Math.max(11, Math.min(eff.fontSize, 16)) }}
                onClick={(e) => {
                  e.stopPropagation();
                  applyWidgetInput(project, runtime, widget.id, { selectedIndex: i });
                  setOpen(false);
                  onChanged();
                }}
                data-testid={`sim-option-${i}`}
              >
                {opt}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  /* ---------- 复选框 ---------- */
  if (eff.type === 'checkbox') {
    const checked = !!eff.checked;
    const accent = eff.color || '#3b82f6';
    const boxSize = Math.max(12, Math.min(20, eff.fontSize + 2));
    return (
      <div
        {...common}
        className={`pv-widget pv-checkbox ${pressed ? 'pressed' : ''} ${locked ? 'disabled' : ''}`}
        style={{
          ...frame, fontFamily: fontStack(eff.fontFamily), fontSize: eff.fontSize, color: eff.textColor,
          cursor: locked ? 'default' : 'pointer',
        }}
        {...pressHandlers}
      >
        <span
          className="box"
          style={{
            width: boxSize, height: boxSize,
            background: checked ? accent : '#0f1a2b',
            border: `1px solid ${checked ? accent : '#334155'}`,
          }}
        >
          {checked && (
            <svg width={boxSize * 0.72} height={boxSize * 0.72} viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          )}
        </span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{eff.text || ''}</span>
      </div>
    );
  }

  /* ---------- 折线图 ---------- */
  if (eff.type === 'chart') {
    const vals = runtime.charts[widget.id] ?? eff.chartPoints ?? [];
    const min = eff.chartMin ?? 0;
    const max = eff.chartMax ?? 100;
    const color = eff.color || '#38bdf8';
    const grid = eff.gridColor || '#24364d';
    const pad = 6;
    const innerW = Math.max(2, eff.w - pad * 2);
    const innerH = Math.max(2, eff.h - pad * 2);
    const pts = vals.map((v, i) => {
      const x = vals.length > 1 ? (i * innerW) / (vals.length - 1) : innerW / 2;
      const r = max > min ? Math.max(0, Math.min(1, (Number(v) - min) / (max - min))) : 0;
      return { x, y: innerH - r * innerH };
    });
    const linePoints = pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
    const area = pts.length >= 2
      ? `M ${pts[0].x.toFixed(2)} ${innerH} L ${pts.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' L ')} L ${pts[pts.length - 1].x.toFixed(2)} ${innerH} Z`
      : '';
    return (
      <div
        {...common}
        className={`pv-widget pv-chart ${pointerInteractive ? 'interactive' : ''}`}
        style={{ ...boxOf(eff), padding: pad, ...(pointerInteractive ? { pointerEvents: 'auto', cursor: hasClick ? 'pointer' : 'default' } : {}) }}
        {...pressHandlers}
      >
        <svg viewBox={`0 0 ${innerW} ${innerH}`} preserveAspectRatio="none">
          {[0, 1, 2, 3].map((i) => (
            <line key={`h${i}`} x1={0} x2={innerW} y1={(innerH * i) / 3} y2={(innerH * i) / 3} stroke={grid} strokeWidth={1} opacity={0.65} />
          ))}
          {[0, 1, 2, 3, 4].map((i) => (
            <line key={`v${i}`} x1={(innerW * i) / 4} x2={(innerW * i) / 4} y1={0} y2={innerH} stroke={grid} strokeWidth={1} opacity={0.65} />
          ))}
          {area && <path d={area} fill={color} opacity={0.16} />}
          {pts.length >= 2 && <polyline points={linePoints} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          {eff.showPoints && pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={2.4} fill={color} />)}
        </svg>
      </div>
    );
  }

  /* ---------- 输入框 ---------- */
  if (eff.type === 'textarea') {
    const padV = Math.max(0, (eff.h - eff.fontSize * 1.35) / 2);
    const st: CSSProperties = {
      ...boxOf(eff),
      ...textFont,
      color: eff.textColor,
      paddingTop: padV,
      paddingBottom: padV,
      paddingLeft: 10,
      paddingRight: 10,
      textAlign: eff.textAlign,
      cursor: locked ? 'default' : 'text',
    };
    return (
      <textarea
        {...common}
        className="pv-widget pv-textarea"
        style={st}
        rows={1}
        spellCheck={false}
        disabled={locked}
        placeholder={eff.placeholder || ''}
        maxLength={Math.max(1, eff.maxLength ?? 32)}
        value={eff.text ?? ''}
        onChange={(e) => {
          applyWidgetInput(project, runtime, widget.id, { text: e.target.value });
          onChanged();
        }}
      />
    );
  }

  /* ---------- 数字键盘 ---------- */
  if (eff.type === 'keypad') {
    const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '⌫'];
    return (
      <div
        {...common}
        className="pv-widget pv-keypad"
        style={{
          ...boxOf(eff),
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gridTemplateRows: 'repeat(4, minmax(0, 1fr))',
          gap: 6,
          padding: 6,
        }}
      >
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            className="pv-key"
            data-key={k}
            style={{
              background: eff.keyColor || '#22344d',
              color: eff.textColor,
              fontFamily: fontStack(eff.fontFamily),
              fontSize: eff.fontSize,
              borderRadius: 8,
            }}
            onClick={() => {
              keypadPress(project, runtime, widget.id, k);
              onChanged();
            }}
          >
            {k}
          </button>
        ))}
      </div>
    );
  }

  /* ---------- 表格 ---------- */
  if (eff.type === 'table') {
    const rows = Math.max(1, Math.min(64, Math.round(eff.rows ?? eff.tableData?.length ?? 2)));
    const cols = Math.max(1, Math.min(16, Math.round(eff.cols ?? eff.tableData?.[0]?.length ?? 2)));
    const data = eff.tableData ?? [];
    const cellFs = Math.max(8, Math.min(eff.fontSize, 16));
    return (
      <div
        {...common}
        className={`pv-widget pv-table ${pointerInteractive ? 'interactive' : ''}`}
        style={{
          ...boxOf(eff),
          display: 'grid',
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
          padding: 4,
          ...interactiveStyle,
        }}
        {...pressHandlers}
      >
        {Array.from({ length: rows }).flatMap((_, r) =>
          Array.from({ length: cols }).map((__, c) => {
            let cell = data[r]?.[c] ?? '';
            if (r === 0 && c === 0 && eff.text !== undefined) cell = eff.text;
            return (
              <div
                key={`${r}-${c}`}
                data-testid={`pv-table-${r}-${c}`}
                style={{
                  display: 'flex', alignItems: 'center', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
                  padding: '0 4px', fontFamily: fontStack(eff.fontFamily), fontSize: cellFs,
                  color: eff.textColor, background: r === 0 ? withAlpha(eff.color || '#3b82f6', 18) : 'transparent',
                  borderRight: c < cols - 1 ? `1px solid ${withAlpha(eff.borderColor || '#334155', 80)}` : 'none',
                  borderBottom: r < rows - 1 ? `1px solid ${withAlpha(eff.borderColor || '#334155', 80)}` : 'none',
                }}
              >
                {cell}
              </div>
            );
          }),
        )}
      </div>
    );
  }

  /* ---------- 日历 ---------- */
  if (eff.type === 'calendar') {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(eff.selectedDate || '');
    const year = m ? Number(m[1]) : 2026;
    const month = m ? Math.max(1, Math.min(12, Number(m[2]))) : 1;
    const selDay = m ? Number(m[3]) : -1;
    const firstDow = new Date(year, month - 1, 1).getDay();
    const daysInMonth = new Date(year, month, 0).getDate();
    const accent = eff.color || '#3b82f6';
    const headerH = Math.max(24, eff.h * 0.16);
    const weekH = Math.max(16, eff.h * 0.11);
    const gridTop = headerH + weekH;
    const cellW = eff.w / 7;
    const cellH = Math.max(10, (eff.h - gridTop) / 6);
    const fs = Math.max(8, Math.min(eff.fontSize, weekH - 4, 16));
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const setDate = (y: number, mo: number, d: number) => {
      if (locked) return;
      const o = new Date(y, mo - 1, 1);
      const nextMonth = o.getMonth() + 1;
      const nextYear = o.getFullYear();
      applyWidgetInput(project, runtime, widget.id, { selectedDate: `${nextYear}-${pad2(nextMonth)}-${pad2(d)}` });
      onChanged();
    };
    return (
      <div {...common} className={`pv-widget pv-calendar ${pointerInteractive ? 'interactive' : ''}`} style={{ ...boxOf(eff), ...interactiveStyle }} {...pressHandlers}>
        <div style={{ height: headerH, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 8px', fontFamily: fontStack(eff.fontFamily), fontSize: Math.max(10, fs + 1), color: eff.textColor }}>
          <button type="button" className="pv-cal-nav" data-testid="pv-cal-prev" disabled={locked} onClick={(e) => { e.stopPropagation(); setDate(year, month - 1, 1); }}>‹</button>
          <span>{year}年{month}月</span>
          <button type="button" className="pv-cal-nav" data-testid="pv-cal-next" disabled={locked} onClick={(e) => { e.stopPropagation(); setDate(year, month + 1, 1); }}>›</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0,1fr))', height: weekH }}>
          {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
            <div key={d} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: Math.max(8, fs - 1), color: eff.textColor, opacity: 0.7, fontFamily: fontStack(eff.fontFamily) }}>{d}</div>
          ))}
        </div>
        <div style={{ position: 'relative', height: Math.max(0, eff.h - gridTop), display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0,1fr))', gridAutoRows: cellH }}>
          {Array.from({ length: firstDow }).map((_, i) => <div key={`b${i}`} />)}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const day = i + 1;
            const row = Math.floor((firstDow + i) / 7);
            if (row > 5) return null;
            const selected = day === selDay;
            return (
              <button
                key={day}
                type="button"
                className={`pv-cal-day ${selected ? 'sel' : ''}`}
                data-testid={`pv-cal-day-${day}`}
                disabled={locked}
                onClick={(e) => { e.stopPropagation(); setDate(year, month, day); }}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: Math.max(8, Math.min(fs, cellH - 2)),
                  fontFamily: fontStack(eff.fontFamily), color: selected ? '#ffffff' : eff.textColor, background: 'transparent', border: 'none', padding: 0,
                }}
              >
                <span style={{ width: Math.max(14, Math.min(cellW, cellH) - 4), height: Math.max(14, Math.min(cellW, cellH) - 4), borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: selected ? accent : 'transparent' }}>
                  {day}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  /* ---------- 二维码 ---------- */
  if (eff.type === 'qrcode') {
    const lightHex = eff.bgOpacity > 0 ? eff.bgColor : '#ffffff';
    const light = withAlpha(lightHex, eff.bgOpacity > 0 ? eff.bgOpacity : 100);
    return (
      <div
        {...common}
        className={`pv-widget pv-qrcode ${pointerInteractive ? 'interactive' : ''}`}
        style={{
          ...frame, display: 'flex', alignItems: 'center', justifyContent: 'center', background: light, borderRadius: eff.radius,
          border: eff.borderWidth > 0 ? `${eff.borderWidth}px solid ${eff.borderColor}` : undefined,
          ...(pointerInteractive ? { pointerEvents: 'auto', cursor: hasClick ? 'pointer' : 'default' } : {}),
        }}
        {...pressHandlers}
      >
        <QrCanvas text={eff.text || ''} width={eff.w} height={eff.h} dark={eff.textColor || '#0f172a'} light={light} />
      </div>
    );
  }

  /* ---------- 滚轮选择 ---------- */
  if (eff.type === 'roller') {
    const options = eff.options && eff.options.length ? eff.options : ['选项 1'];
    const idx = Math.max(0, Math.min(options.length - 1, eff.selectedIndex ?? 0));
    const rowH = Math.max(18, eff.fontSize + 12);
    const visible = Math.max(1, Math.min(6, Math.round(eff.h / rowH)));
    const half = Math.floor(visible / 2);
    const rows: Array<{ oi: number; offset: number }> = [];
    for (let k = 0; k < visible; k++) {
      const oi = idx - half + k;
      if (oi >= 0 && oi < options.length) rows.push({ oi, offset: k - half });
    }
    const select = (oi: number) => {
      if (locked) return;
      applyWidgetInput(project, runtime, widget.id, { selectedIndex: oi });
      if (hasClick) fireEvent(project, runtime, widget.id, 'click');
      onChanged();
    };
    return (
      <div
        {...common}
        className="pv-widget pv-roller"
        style={{ ...boxOf(eff), overflow: 'hidden', pointerEvents: 'auto', cursor: locked ? 'default' : 'pointer' }}
      >
        <div style={{ position: 'absolute', left: 4, right: 4, top: eff.h / 2 - rowH / 2, height: rowH, borderRadius: 4, background: eff.color || '#3b82f6' }} />
        {rows.map(({ oi, offset }) => (
          <div
            key={oi}
            data-testid={`pv-roller-opt-${oi}`}
            onClick={() => select(oi)}
            style={{
              position: 'absolute', left: 0, right: 0, top: eff.h / 2 + offset * rowH - rowH / 2, height: rowH,
              display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
              color: offset === 0 ? '#ffffff' : eff.textColor, fontSize: eff.fontSize, fontFamily: fontStack(eff.fontFamily),
              fontWeight: offset === 0 ? 600 : 400,
            }}
          >
            {options[oi]}
          </div>
        ))}
      </div>
    );
  }

  /* ---------- 列表 ---------- */
  if (eff.type === 'list') {
    const items = eff.options && eff.options.length ? eff.options : ['项目 1'];
    const sel = Math.max(0, Math.min(items.length - 1, eff.selectedIndex ?? 0));
    const pad = 6;
    const gap = 4;
    const rowH = Math.max(18, (eff.h - pad * 2 - gap * Math.max(0, items.length - 1)) / items.length);
    const select = (i: number) => {
      if (locked) return;
      applyWidgetInput(project, runtime, widget.id, { selectedIndex: i });
      if (hasClick) fireEvent(project, runtime, widget.id, 'click');
      onChanged();
    };
    return (
      <div
        {...common}
        className="pv-widget pv-list"
        style={{ ...boxOf(eff), padding: pad, display: 'flex', flexDirection: 'column', gap, overflow: 'hidden', pointerEvents: 'auto', cursor: locked ? 'default' : 'pointer' }}
      >
        {items.map((item, i) => (
          <button
            key={i}
            type="button"
            className={`pv-list-item ${i === sel ? 'sel' : ''}`}
            data-testid={`pv-list-item-${i}`}
            onClick={() => select(i)}
            style={{
              flex: '0 0 auto', height: rowH, border: 'none', borderRadius: 4, padding: '0 8px', textAlign: 'left', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
              background: i === sel ? (eff.color || '#3b82f6') : 'transparent', color: i === sel ? '#ffffff' : eff.textColor,
              fontFamily: fontStack(eff.fontFamily), fontSize: eff.fontSize, cursor: locked ? 'default' : 'pointer',
            }}
          >
            {item}
          </button>
        ))}
      </div>
    );
  }

  /* ---------- 矢量图形 ---------- */
  if (eff.type === 'shape') {
    return (
      <div
        {...common}
        className={`pv-widget pv-shape ${pointerInteractive ? 'interactive' : ''}`}
        style={{ ...frame, ...interactiveStyle }}
        {...pressHandlers}
      >
        <ShapeSvg widget={eff} testId={`pv-shape-${widget.id}`} />
      </div>
    );
  }

  /* ---------- 多级菜单 ---------- */
  if (eff.type === 'menu') {
    const level = resolveMenuLevel(eff.menuEntries ?? [], eff.menuTitle ?? '', runtime.menuPaths[widget.id] ?? []);
    const showBack = level.ancestors.length > 0 || !!eff.menuRootBack;
    const headerH = Math.max(34, Math.round(eff.fontSize * 2.3));
    const rowH = Math.max(28, Math.round(eff.fontSize * 2.1));
    const onBack = (e: ReactMouseEvent) => {
      e.stopPropagation();
      if (locked) return;
      menuNavigateBack(project, runtime, widget.id);
      onChanged();
    };
    const onItem = (i: number) => {
      if (locked) return;
      activateMenuItem(project, runtime, widget.id, i);
      onChanged();
    };
    return (
      <div
        {...common}
        className={`pv-widget pv-menu ${locked ? 'disabled' : ''}`}
        style={{ ...boxOf(eff), ...textFont, overflow: 'hidden', display: 'flex', flexDirection: 'column', pointerEvents: 'auto' }}
      >
        <div className="pv-menu-header" data-testid="pv-menu-header" style={{ height: headerH, minHeight: headerH, borderBottom: `1px solid ${withAlpha(eff.borderColor, 60)}` }}>
          {showBack && (
            <button
              type="button"
              className="pv-menu-back"
              data-testid="pv-menu-back"
              onClick={onBack}
              title={level.ancestors.length > 0 ? '返回上一级' : '已在根页面（LVGL 根返回按钮不弹出页面）'}
              style={{ width: headerH, height: headerH, color: eff.textColor, fontSize: Math.round(eff.fontSize * 1.35) }}
            >
              &lt;
            </button>
          )}
          <span className="pv-menu-title" data-testid="pv-menu-title" style={{ fontSize: eff.fontSize, color: eff.textColor }}>
            {level.title}
          </span>
        </div>
        <div className="pv-menu-list" data-testid="pv-menu-list">
          {level.items.length === 0 && (
            <div className="pv-menu-empty" data-testid="pv-menu-empty" style={{ color: withAlpha(eff.textColor, 55), fontSize: eff.fontSize }}>
              菜单为空
            </div>
          )}
          {level.items.map((entry, i) => {
            const children = hasMenuChildren(entry);
            const clickable = children || !!menuEntryAction(entry);
            return (
              <button
                key={entry.id}
                type="button"
                className={`pv-menu-item ${children ? 'has-children' : ''} ${clickable ? '' : 'passive'}`}
                data-testid={`pv-menu-item-${i}`}
                data-entry-id={entry.id}
                data-menu-depth={level.path.length + 1}
                onClick={(e) => { e.stopPropagation(); onItem(i); }}
                style={{
                  height: rowH, minHeight: rowH, fontSize: eff.fontSize, color: eff.textColor,
                  borderBottom: `1px solid ${withAlpha(eff.borderColor, 35)}`,
                  cursor: locked ? 'default' : 'pointer',
                }}
              >
                <span className="pv-menu-item-label">{entry.label || '（空）'}</span>
                {children && <span className="pv-menu-arrow" aria-hidden="true">&gt;</span>}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return null;
}
function LogPanel({ runtime }: { runtime: RuntimeState }) {
  const listRef = useRef<HTMLDivElement>(null);
  const count = runtime.logs.length;
  useEffect(() => {
    const el = listRef.current;
    if (el && el.parentElement) el.parentElement.scrollTop = el.parentElement.scrollHeight;
  }, [count]);
  return (
    <div className="log-list" ref={listRef} data-testid="sim-log">
      {count === 0 && <div className="empty-state">暂无日志</div>}
      {runtime.logs.map((l) => (
        <div key={l.id} className={`log-row ${l.kind}`}>
          <span className="t">{(l.time / 1000).toFixed(2)}s</span>
          <span className="tag">{LOG_TAGS[l.kind] ?? l.kind}</span>
          <span className="msg">{l.message}</span>
        </div>
      ))}
    </div>
  );
}

const SIM_MODE_LABEL: Record<UiVariable['simMode'], string> = {
  manual: '手动',
  sine: '正弦波',
  ramp: '斜坡',
  random: '随机',
  csv: 'CSV 回放',
  expr: '表达式脚本',
};

function ManualVarInput({ project, runtime, variable, onChanged }: {
  project: Project;
  runtime: RuntimeState;
  variable: UiVariable;
  onChanged: () => void;
}) {
  const cur = runtime.vars[variable.id];
  const [text, setText] = useState(() => (variable.type === 'float' ? formatNumberValue(Number(cur ?? 0), 2) : String(cur ?? '')));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (focused) return;
    setText(variable.type === 'float' ? formatNumberValue(Number(runtime.vars[variable.id] ?? 0), 2) : String(runtime.vars[variable.id] ?? ''));
  }, [cur, focused, runtime, variable.id, variable.type]);

  if (variable.type === 'bool') {
    return (
      <select
        className="vval"
        value={cur ? 'true' : 'false'}
        onChange={(e) => {
          setVariable(project, runtime, variable.id, e.target.value);
          onChanged();
        }}
        data-testid={`sim-var-${variable.name}`}
      >
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    );
  }

  const commit = (raw: string) => {
    setVariable(project, runtime, variable.id, raw);
    const next = runtime.vars[variable.id];
    setText(variable.type === 'float' ? formatNumberValue(Number(next ?? 0), 2) : String(next ?? ''));
    onChanged();
  };

  return (
    <input
      className="vval"
      value={text}
      spellCheck={false}
      inputMode={variable.type === 'string' ? 'text' : 'decimal'}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const v = e.target.value;
        setText(v);
        if (variable.type === 'string') {
          setVariable(project, runtime, variable.id, v);
          onChanged();
        } else if (v.trim() !== '' && v.trim() !== '-' && v.trim() !== '.' && Number.isFinite(Number(v))) {
          setVariable(project, runtime, variable.id, v);
          onChanged();
        }
      }}
      onBlur={() => { setFocused(false); commit(text); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      data-testid={`sim-var-${variable.name}`}
    />
  );
}

function VarsPanel({ project, runtime, onChanged }: { project: Project; runtime: RuntimeState; onChanged: () => void }) {
  const page = project.pages.find((p) => p.id === runtime.pageId);
  return (
    <div data-testid="sim-vars">
      <div className="pv-mini-stat">
        <span>当前页 {page?.name ?? '-'}</span>
        <span>仿真时钟 {runtime.clock.toFixed(1)}s</span>
        <span>刷新 {runtime.tickCount} 次</span>
        <span>{runtime.paused ? '已暂停' : '运行中'}</span>
      </div>
      <div className="pv-section-title">全局变量监控 <span>{project.variables.length} 个</span></div>
      {project.variables.length === 0 && <div className="empty-state">当前工程没有全局变量。可在左侧「变量」标签中新建并绑定到控件。</div>}
      <div className="var-monitor">
        {project.variables.map((v) => (
          <div className="var-row" key={v.id} data-testid={`sim-var-row-${v.name}`}>
            <span className="vname" title={`${v.name}（${v.description || v.type}）`}>{v.name}</span>
            <span className="vtype">{v.type}</span>
            {v.simMode === 'manual' ? (
              <ManualVarInput project={project} runtime={runtime} variable={v} onChanged={onChanged} />
            ) : (
              <span className="vval" style={{ color: '#86efac', fontVariantNumeric: 'tabular-nums', fontSize: 11.5 }} data-testid={`sim-var-${v.name}`}>
                {variableDisplayValue(v, runtime.vars[v.id])}
              </span>
            )}
            {v.unit && <span className="vunit">{v.unit}</span>}
            <span className={`badge ${v.simMode === 'manual' ? '' : 'green'}`} title={v.simMode === 'manual' ? '手动 / 事件驱动' : `模拟数据：${SIM_MODE_LABEL[v.simMode]}`}>
              {SIM_MODE_LABEL[v.simMode]}
            </span>
          </div>
        ))}
      </div>
      {(project.variables.some((v) => v.simMode === 'expr' || v.simMode === 'csv')) && (
        <div className="hint" style={{ marginTop: 8, lineHeight: 1.65, color: '#7c93b5', fontSize: 11 }}>
          {project.variables.filter((v) => v.simMode === 'expr').map((v) => {
            const parsed = tryParseExpr(v.script ?? '');
            return (
              <div key={v.id} data-testid={`sim-expr-${v.name}`}>
                表达式 <b>{v.name}</b>：<code>{v.script || '(空)'}</code>
                {parsed.error ? <span style={{ color: '#fbbf24' }}> ⚠ {parsed.error}</span> : null}
              </div>
            );
          })}
          {project.variables.filter((v) => v.simMode === 'csv').map((v) => (
            <div key={v.id} data-testid={`sim-csv-${v.name}`}>
              CSV <b>{v.name}</b>：{v.csv?.values?.length ?? 0} 个采样点 / {v.csv?.intervalMs ?? 1000} ms / {v.csv?.loop === false ? '单次' : '循环'}
            </div>
          ))}
        </div>
      )}
      <div className="hint" style={{ marginTop: 8, lineHeight: 1.65, color: '#5b6c84' }}>
        手动变量可直接在输入框中修改并触发绑定控件刷新（记录到日志）；带模拟数据的变量由仿真时钟自动驱动，不能手动改值。
      </div>
    </div>
  );
}

function WidgetsPanel({ project, runtime }: { project: Project; runtime: RuntimeState }) {
  const page = project.pages.find((p) => p.id === runtime.pageId);
  return (
    <div data-testid="sim-widgets">
      <div className="pv-mini-stat">
        <span>{page?.name ?? '-'}</span>
        <span>{page?.widgets.length ?? 0} 个控件</span>
      </div>
      {(page?.widgets.length ?? 0) === 0 && <div className="empty-state">当前页面没有控件</div>}
      <div className="var-monitor">
        {(page?.widgets ?? []).map((w) => {
          const eff = effectiveWidget(w, runtime);
          const boundVar = w.binding ? project.variables.find((v) => v.id === w.binding!.variableId) : undefined;
          return (
            <div className="var-row" key={w.id} data-testid={`sim-widget-row-${w.id}`}>
              <span className="vname" style={{ width: 76 }} title={`${w.name}（${CONTROL_META[w.type].label}）`}>{w.name}</span>
              <span className="vtype" style={{ width: 52 }}>{w.type}</span>
              <span className="vval" style={{ fontSize: 10.5, color: '#94a3b8', fontFamily: 'Consolas, monospace' }}>
                {widgetStateSummary(eff, runtime)}
                {boundVar ? ` · ↔ ${boundVar.name}` : ''}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CallsPanel({ runtime }: { runtime: RuntimeState }) {
  const entries = Object.entries(runtime.callCounts);
  const logs = runtime.logs.filter((l) => l.kind === 'user-call');
  return (
    <div data-testid="sim-calls">
      <div className="pv-section-title">用户 C 函数调用统计 <span>{entries.length} 个函数 / {logs.length} 次</span></div>
      {entries.length === 0 && (
        <div className="empty-state">
          尚未调用任何 C 函数。<br />在控件的触摸事件中添加「调用 C 函数」动作（例如示例工程中的 Motor_Start）后，点击对应控件即可在此看到调用记录。
        </div>
      )}
      {entries.length > 0 && (
        <div className="var-monitor" style={{ marginBottom: 12 }}>
          {entries.map(([name, count]) => (
            <div className="var-row" key={name}>
              <span className="vname" style={{ flex: 1, width: 'auto' }}>{name}()</span>
              <span className="badge pink" style={{ background: 'rgba(236,72,153,0.2)', color: '#f9a8d4', borderColor: 'rgba(236,72,153,0.35)' }}>{count} 次</span>
            </div>
          ))}
        </div>
      )}
      <div className="pv-section-title">调用记录</div>
      <div className="log-list">
        {logs.map((l) => (
          <div key={l.id} className="log-row user-call">
            <span className="t">{(l.time / 1000).toFixed(2)}s</span>
            <span className="tag">调用</span>
            <span className="msg">{l.message}</span>
          </div>
        ))}
      </div>
      <div className="warn-list" style={{ marginTop: 10 }}>
        <div className="warn-item info" style={{ color: '#8296b1', background: '#0a1220', borderColor: '#1f2c3f' }}>
          <Info size={13} style={{ flex: '0 0 auto', marginTop: 1 }} />
          <span>仿真器只记录「调用了哪个 C 函数」以及调用次数，不会执行真实硬件代码。请在导出的 ui_user.c 中实现这些函数，并在实机上验证外设行为。</span>
        </div>
      </div>
    </div>
  );
}

function FlowsPanel({ project, runtime }: { project: Project; runtime: RuntimeState }) {
  const flows = project.flows ?? [];
  const issues = validateFlows(project);
  return (
    <div data-testid="sim-flows">
      <div className="pv-section-title">逻辑流程 <span>{flows.length} 个</span></div>
      {flows.length === 0 && <div className="empty-state">当前工程还没有逻辑流程。可在顶部「工具 → 逻辑流程」中用节点画布配置触发、条件、变量运算、页面跳转等。</div>}
      <div className="var-monitor">
        {flows.map((f) => (
          <div className="var-row" key={f.id} data-testid={`sim-flow-${f.id}`}>
            <span className="vname" style={{ flex: 1, width: 'auto' }} title={f.name}>{f.name}</span>
            <span className="badge" style={{ background: f.enabled ? 'rgba(34,197,94,0.18)' : 'rgba(148,163,184,0.16)', color: f.enabled ? '#86efac' : '#94a3b8', borderColor: f.enabled ? 'rgba(34,197,94,0.4)' : 'rgba(148,163,184,0.35)' }}>
              {f.enabled ? '启用' : '停用'}
            </span>
            <span className="vval" style={{ fontSize: 10.5, color: '#94a3b8', fontFamily: 'Consolas, monospace' }}>
              {f.nodes.length} 节点 · 执行 {runtime.flowRuns[f.id] ?? 0} 次
            </span>
          </div>
        ))}
      </div>
      {issues.length > 0 && (
        <div className="warn-list" style={{ marginTop: 10 }}>
          {issues.map((msg, i) => (
            <div className="warn-item" key={i} style={{ color: '#fbbf24', background: 'rgba(245,158,11,0.08)', borderColor: 'rgba(245,158,11,0.3)' }}>
              <Info size={13} style={{ flex: '0 0 auto', marginTop: 1 }} />
              <span>{msg}</span>
            </div>
          ))}
        </div>
      )}
      {flows.length > 0 && (
        <div className="hint" style={{ marginTop: 8, lineHeight: 1.65, color: '#5b6c84' }}>
          流程在仿真与导出代码中行为一致：节点按连线执行，条件节点走「是 / 否」分支，延时节点在 LVGL 端用一次性 lv_timer 实现。节点类型：{Object.values(FLOW_NODE_META).map((m) => m.label).join(' / ')}。
        </div>
      )}
    </div>
  );
}

function CommPanel({ project }: { project: Project }) {
  const conns = project.comm?.connections ?? [];
  const mapped = project.variables.filter((v) => !!v.comm);
  return (
    <div data-testid="sim-comm">
      <div className="pv-section-title">通信连接 <span>{conns.length} 个</span></div>
      {conns.length === 0 && <div className="empty-state">还没有通信连接。可在顶部「工具 → 通信配置」中添加 Modbus RTU/TCP、UART 或 CAN 连接，并为变量配置寄存器映射。</div>}
      <div className="var-monitor">
        {conns.map((c) => (
          <div className="var-row" key={c.id}>
            <span className="vname" style={{ flex: 1, width: 'auto' }}>{c.name}</span>
            <span className="vtype">{c.protocol}</span>
            <span className="vval" style={{ fontSize: 10.5, color: '#94a3b8' }}>
              {c.protocol === 'modbus_rtu' ? `从站 ${c.slaveId ?? 1} · ${c.baudRate ?? 9600} bps`
                : c.protocol === 'modbus_tcp' ? `${c.host ?? '-'}:${c.port ?? 502} · Unit ${c.slaveId ?? 1}`
                  : c.protocol === 'can' ? `${c.canBitrate ?? 500000} bps` : `${c.baudRate ?? 115200} bps`}
            </span>
          </div>
        ))}
      </div>
      <div className="pv-section-title" style={{ marginTop: 12 }}>变量寄存器映射与请求帧预览 <span>{mapped.length} 个变量</span></div>
      {mapped.length === 0 && <div className="empty-state">尚无变量配置通信映射。在左侧「变量」中编辑变量，选择连接与寄存器地址后即可在此看到请求帧。</div>}
      <div className="var-monitor">
        {mapped.map((v) => {
          const conn = conns.find((c) => c.id === v.comm?.connectionId);
          const frame = v.comm ? buildSimRequest(conn, v.comm, v) : null;
          const regLabel = ({ holding: '保持寄存器', input: '输入寄存器', coil: '线圈', discrete: '离散输入' } as Record<string, string>)[v.comm?.register ?? 'holding'];
          return (
            <div className="var-row" key={v.id} style={{ flexWrap: 'wrap' }}>
              <span className="vname" style={{ flex: 1, width: 'auto' }}>{v.name}</span>
              <span className="vtype">{regLabel} {v.comm?.address}</span>
              <span className="vval" style={{ fontSize: 10.5, color: frame?.hex ? '#86efac' : '#94a3b8', fontFamily: 'Consolas, monospace', width: '100%', whiteSpace: 'normal', wordBreak: 'break-all' }}>
                {frame ? `${frame.label}${frame.hex ? ' · ' + frame.hex : ''}` : '连接不存在'}
              </span>
            </div>
          );
        })}
      </div>
      <div className="hint" style={{ marginTop: 8, lineHeight: 1.65, color: '#5b6c84' }}>
        仿真器只预览 Modbus 请求帧，不实际打开串口 / 网口或发送数据；可在顶部「工具 → 串口调试」用内置回环从站联调请求 / 响应与解码。导出工程的 <code>ui_comm.c</code> 提供相同的帧构造、CRC16 与响应解析，串口 / 网口 / CAN 收发需在你的 BSP 中实现。
      </div>
    </div>
  );
}


const IMU_FMT = (key: string, v: number): string => {
  if (key === 'ax' || key === 'ay' || key === 'az') return v.toFixed(3);
  if (key === 'gx' || key === 'gy' || key === 'gz') return v.toFixed(1);
  return v.toFixed(1);
};

function ImuPanel({ project, runtime }: { project: Project; runtime: RuntimeState }) {
  const cfg = project.imuSim ? sanitizeImuSim(project.imuSim) : defaultImuSim();
  const reading = currentImuReading(project, runtime);
  const angles: ImuAngles = reading.angles;
  const sample: ImuSample = reading.sample;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const W = 340;
  const H = 216;

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawImuScene(ctx, W, H, angles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [angles.roll, angles.pitch, angles.yaw]);

  const mapped = IMU_CHANNELS.filter((ch) => typeof cfg[ch.configField] === 'string' && !!cfg[ch.configField]).length;
  const val = (key: string): number => {
    if (key === 'roll' || key === 'pitch' || key === 'yaw') return angles[key];
    return sample[key as keyof ImuSample];
  };
  return (
    <div data-testid="sim-imu">
      <div className="pv-mini-stat">
        <span>模式：{cfg.mode === 'manual' ? '手动' : cfg.mode === 'wobble' ? '正弦摆动' : '匀速旋转'}</span>
        <span>时钟 {runtime.clock.toFixed(1)}s</span>
        <span>映射 {mapped} / 9</span>
      </div>
      <canvas ref={canvasRef} data-testid="sim-imu-canvas" style={{ width: '100%', aspectRatio: `${W} / ${H}`, borderRadius: 8, border: '1px solid #1f2c3f', display: 'block', marginBottom: 8 }} />
      <div className="pv-section-title">九通道实时读数 <span>{mapped} 个通道已映射变量</span></div>
      <div className="var-monitor">
        {IMU_CHANNELS.map((ch) => {
          const vid = cfg[ch.configField];
          const v = typeof vid === 'string' && vid ? project.variables.find((x) => x.id === vid) : undefined;
          return (
            <div className="var-row" key={ch.key} data-testid={`sim-imu-${ch.key}`}>
              <span className="vname" style={{ width: 78 }} title={ch.hint}>{ch.label}</span>
              <span className="vval" style={{ color: '#86efac', fontVariantNumeric: 'tabular-nums', fontSize: 11.5 }}>{IMU_FMT(ch.key, val(ch.key))}</span>
              <span className="vunit">{ch.unit}</span>
              <span className={`badge ${v ? 'green' : ''}`}>{v ? `→ ${v.name}` : '未映射'}</span>
            </div>
          );
        })}
      </div>
      <div className="hint" style={{ marginTop: 8, lineHeight: 1.65, color: '#5b6c84' }}>
        {cfg.mode === 'manual'
          ? '当前为手动姿态模式，不会自动改写变量。可在顶部「工具 → 3D 姿态 / 陀螺仪模拟」中切换为正弦摆动或匀速旋转并设置变量映射。'
          : '仿真时钟每帧按模式推进姿态，把已映射的通道写入工程变量（只覆盖 int / float / bool 变量），绑定这些变量的控件会同步刷新。'}
      </div>
    </div>
  );
}

/* ------------------------------ 预览主体 ------------------------------ */
export default function PreviewSimulator() {
  const project = useEditor((s) => s.project);
  const setMode = useEditor((s) => s.setMode);
  const runtimeRef = useRef<RuntimeState | null>(null);
  if (!runtimeRef.current) runtimeRef.current = initRuntime(project);
  const runtime = runtimeRef.current;

  const [, setFrame] = useState(0);
  const force = useCallback(() => setFrame((f) => (f + 1) % 1000000), []);
  const [debugTab, setDebugTab] = useState<'log' | 'vars' | 'widgets' | 'calls' | 'flows' | 'comm' | 'imu'>('log');

  // 设计令牌解析为静态颜色后的工程副本（仅用于显示；运行时事件仍使用同一批控件 ID）
  const resolvedProject = useMemo(() => resolveProjectColors(project), [project]);

  const colRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 900, h: 560 });

  useEffect(() => {
    const el = colRef.current;
    if (!el) return;
    const update = () => setAvail({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 仿真时钟：requestAnimationFrame 驱动，约 20fps 刷新界面
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
      last = now;
      if (!runtimeRef.current!.paused) tickRuntime(project, runtimeRef.current!, dt);
      acc += dt;
      if (acc >= 0.05) { acc = 0; force(); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [project, force]);

  const exit = useCallback(() => setMode('design'), [setMode]);

  const togglePause = () => {
    runtime.paused = !runtime.paused;
    force();
  };

  const step = () => {
    const wasPaused = runtime.paused;
    runtime.paused = false;
    tickRuntime(project, runtime, 0.1);
    runtime.paused = wasPaused;
    force();
  };

  const reset = () => {
    runtimeRef.current = initRuntime(project);
    force();
  };

  const clearLogs = () => {
    runtime.logs = [];
    force();
  };

  const dims = screenDims(project.screen);
  const page: Page | undefined = resolvedProject.pages.find((p) => p.id === runtime.pageId) ?? resolvedProject.pages[0];
  // 自动布局：容器先渲染，子控件按 Flex / Grid 计算后的屏幕坐标渲染
  const renderWidgets = useMemo(() => {
    if (!page) return [];
    const layout = computePageLayout(page);
    const isContainer = (w: Widget) => w.type === 'panel' && !!w.layout && w.layout.type !== 'none';
    const ordered = [...page.widgets.filter(isContainer), ...page.widgets.filter((w) => !isContainer(w))];
    return ordered.map((w) => {
      const r = layout.rects.get(w.id);
      return r ? { ...w, x: r.x, y: r.y } : w;
    });
  }, [page]);
  const scale = Math.max(0.25, Math.min(1.6, Math.min((avail.w - 72) / dims.width, (avail.h - 110) / dims.height)));
  const tabCounts = {
    log: runtime.logs.length,
    vars: project.variables.length,
    widgets: page?.widgets.length ?? 0,
    calls: Object.keys(runtime.callCounts).length,
    flows: project.flows?.length ?? 0,
    comm: project.variables.filter((v) => !!v.comm).length,
    imu: project.imuSim ? IMU_CHANNELS.filter((ch) => typeof project.imuSim![ch.configField] === 'string' && !!project.imuSim![ch.configField]).length : 0,
  };

  return (
    <div className="preview-overlay" data-testid="preview-overlay">
      <div className="preview-topbar">
        <div className="pv-title">
          <MonitorPlay size={17} style={{ color: '#60a5fa' }} />
          运行预览
          <span className="badge" style={{ background: runtime.paused ? 'rgba(245,158,11,0.18)' : 'rgba(34,197,94,0.18)', color: runtime.paused ? '#fcd34d' : '#86efac', borderColor: runtime.paused ? 'rgba(245,158,11,0.4)' : 'rgba(34,197,94,0.4)' }} data-testid="preview-state">
            {runtime.paused ? '已暂停' : '仿真运行中'}
          </span>
        </div>
        <div className="pv-meta" data-testid="preview-meta">
          {page?.name ?? '-'} · {dims.width}×{dims.height} RGB565 · 时钟 {runtime.clock.toFixed(1)}s · 历史页 {runtime.history.length}
        </div>
        <div className="spacer" />
        <button className="pv-btn" onClick={togglePause} data-testid="sim-pause" title="暂停 / 继续仿真时钟">
          {runtime.paused ? <Play size={13} /> : <Pause size={13} />} {runtime.paused ? '继续' : '暂停'}
        </button>
        <button className="pv-btn" onClick={step} data-testid="sim-step" title="单步推进 0.1 秒仿真时钟"><StepForward size={13} /> 单步</button>
        <button className="pv-btn" onClick={reset} data-testid="sim-reset" title="重置仿真：变量恢复初值、返回启动页面、清空日志"><RotateCcw size={13} /> 重置仿真</button>
        <button className="pv-btn" onClick={clearLogs} data-testid="sim-clear-log" title="清空事件日志"><Eraser size={13} /> 清空日志</button>
        <button className="pv-btn exit" onClick={exit} data-testid="sim-exit" title="退出预览，返回设计模式（Esc）"><X size={13} /> 退出预览</button>
      </div>

      <div className="preview-main">
        <div className="preview-stage-col" ref={colRef}>
          <div className="preview-stage-wrap" style={{ width: dims.width * scale, height: dims.height * scale }}>
            <div
              className="preview-stage"
              data-testid="preview-stage"
              data-page-id={page?.id ?? ''}
              data-page-name={page?.name ?? ''}
              style={{ width: dims.width, height: dims.height, transform: `scale(${scale})`, background: page?.background ?? '#000000' }}
              onContextMenu={(e) => e.preventDefault()}
            >
              {renderWidgets.map((w) => (
                <RuntimeWidget key={w.id} project={resolvedProject} runtime={runtime} widget={w} onChanged={force} />
              ))}
            </div>
          </div>
          <div className="preview-hint">
            <span>缩放 {Math.round(scale * 100)}%</span>
            <span>·</span>
            <span>鼠标 / 触摸模拟：点击、长按（≥0.55s）、拖拽滑块、输入文本、数字键盘</span>
            <span>·</span>
            <span>按 Esc 退出预览</span>
          </div>
        </div>

        <div className="preview-debug">
          <div className="debug-tabs">
            <button className={`debug-tab ${debugTab === 'log' ? 'active' : ''}`} onClick={() => setDebugTab('log')} data-testid="debug-tab-log">
              <List size={13} /> 事件日志 <span style={{ opacity: 0.65 }}>{tabCounts.log}</span>
            </button>
            <button className={`debug-tab ${debugTab === 'vars' ? 'active' : ''}`} onClick={() => setDebugTab('vars')} data-testid="debug-tab-vars">
              <Braces size={13} /> 变量监控 <span style={{ opacity: 0.65 }}>{tabCounts.vars}</span>
            </button>
            <button className={`debug-tab ${debugTab === 'widgets' ? 'active' : ''}`} onClick={() => setDebugTab('widgets')} data-testid="debug-tab-widgets">
              <Layers size={13} /> 控件状态 <span style={{ opacity: 0.65 }}>{tabCounts.widgets}</span>
            </button>
            <button className={`debug-tab ${debugTab === 'calls' ? 'active' : ''}`} onClick={() => setDebugTab('calls')} data-testid="debug-tab-calls">
              <Terminal size={13} /> 调用统计 <span style={{ opacity: 0.65 }}>{tabCounts.calls}</span>
            </button>
            <button className={`debug-tab ${debugTab === 'flows' ? 'active' : ''}`} onClick={() => setDebugTab('flows')} data-testid="debug-tab-flows">
              <Workflow size={13} /> 流程 <span style={{ opacity: 0.65 }}>{tabCounts.flows}</span>
            </button>
            <button className={`debug-tab ${debugTab === 'comm' ? 'active' : ''}`} onClick={() => setDebugTab('comm')} data-testid="debug-tab-comm">
              <Cable size={13} /> 通信 <span style={{ opacity: 0.65 }}>{tabCounts.comm}</span>
            </button>
            <button className={`debug-tab ${debugTab === 'imu' ? 'active' : ''}`} onClick={() => setDebugTab('imu')} data-testid="debug-tab-imu">
              <Rotate3d size={13} /> 姿态 <span style={{ opacity: 0.65 }}>{tabCounts.imu}</span>
            </button>
          </div>
          <div className="debug-body">
            {debugTab === 'log' && <LogPanel runtime={runtime} />}
            {debugTab === 'vars' && <VarsPanel project={resolvedProject} runtime={runtime} onChanged={force} />}
            {debugTab === 'widgets' && <WidgetsPanel project={resolvedProject} runtime={runtime} />}
            {debugTab === 'calls' && <CallsPanel runtime={runtime} />}
            {debugTab === 'flows' && <FlowsPanel project={project} runtime={runtime} />}
            {debugTab === 'comm' && <CommPanel project={project} />}
            {debugTab === 'imu' && <ImuPanel project={project} runtime={runtime} />}
          </div>
        </div>
      </div>
    </div>
  );
}
