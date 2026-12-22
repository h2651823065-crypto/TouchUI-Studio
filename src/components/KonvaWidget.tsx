import { memo, useEffect, useState } from 'react';
import { Group, Rect, Text, Circle, Line, Image as KImage, Shape } from 'react-konva';
import type { Asset, Widget } from '../types';
import type Konva from 'konva';
import { formatWithUnit, KEYPAD_KEYS } from '../core/runtime';
import { fontCssFamily } from '../core/assets';
import { qrMatrixFor } from '../core/qr';
import { shapeCornerRadius, shapeGeometry, shapeKindOf } from '../core/shapes';

const DEFAULT_FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif';

function fontFor(w: Widget): string {
  if (!w.fontFamily || w.fontFamily === 'default') return DEFAULT_FONT;
  return `"${fontCssFamily(w.fontFamily)}", "Microsoft YaHei", "PingFang SC", sans-serif`;
}

function useHtmlImage(src?: string): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) { setImg(null); return; }
    let alive = true;
    const el = new window.Image();
    el.onload = () => { if (alive) setImg(el); };
    el.onerror = () => { if (alive) setImg(null); };
    el.src = src;
    return () => { alive = false; el.onload = null; el.onerror = null; };
  }, [src]);
  return img;
}

function shadowProps(w: Widget): Record<string, unknown> {
  if (!w.shadowEnabled) return {};
  return {
    shadowColor: w.shadowColor, shadowBlur: w.shadowWidth, shadowOffsetX: w.shadowOffsetX, shadowOffsetY: w.shadowOffsetY, shadowOpacity: 0.55, shadowEnabled: true,
  };
}

function boxProps(w: Widget): Record<string, unknown> {
  return {
    fill: w.bgColor,
    fillEnabled: w.bgOpacity > 0,
    opacity: w.bgOpacity / 100,
    cornerRadius: w.radius,
    stroke: w.borderWidth > 0 ? w.borderColor : undefined,
    strokeWidth: w.borderWidth > 0 ? w.borderWidth : 0,
    strokeEnabled: w.borderWidth > 0,
    ...shadowProps(w),
  };
}

function clamp(v: number, a: number, b: number) { return Math.max(a, Math.min(b, v)); }

function ChartShape({ w, points }: { w: Widget; points: number[] }) {
  const min = w.chartMin ?? 0;
  const max = w.chartMax ?? 100;
  const pad = 8;
  const iw = Math.max(1, w.w - pad * 2);
  const ih = Math.max(1, w.h - pad * 2);
  const grid = w.gridColor || '#24364d';
  const vals = points.length >= 2 ? points : [min, min];
  const denom = Math.max(1, vals.length - 1);
  const xy = vals.map((v, i) => {
    const x = pad + (i / denom) * iw;
    const y = pad + ih - ((clamp(v, min, max) - min) / Math.max(1, max - min)) * ih;
    return [x, y] as [number, number];
  });
  const flat = xy.flat();
  const area = [pad, pad + ih, ...flat, pad + iw, pad + ih];
  const gridLines: number[] = [];
  for (let i = 0; i <= 4; i++) {
    const y = pad + (ih * i) / 4;
    gridLines.push(pad, y, pad + iw, y);
  }
  for (let i = 0; i <= 5; i++) {
    const x = pad + (iw * i) / 5;
    gridLines.push(x, pad, x, pad + ih);
  }
  return (
    <>
      {gridLines.length > 0 && <Line points={gridLines} stroke={grid} strokeWidth={1} opacity={0.65} />}
      <Line points={area} closed fill={w.color || '#38bdf8'} opacity={0.12} />
      <Line points={flat} stroke={w.color || '#38bdf8'} strokeWidth={2} lineCap="round" lineJoin="round" tension={0.18} />
      {w.showPoints && xy.map(([x, y], i) => <Circle key={i} x={x} y={y} radius={2.6} fill={w.color || '#38bdf8'} />)}
    </>
  );
}

function KonvaWidget({ widget: w, image }: { widget: Widget; image?: HTMLImageElement | null }) {
  const op = clamp(w.opacity / 100, 0, 1);
  const common = { opacity: op };

  switch (w.type) {
    case 'label': {
      return (
        <Group {...common}>
          {(w.bgOpacity > 0 || w.borderWidth > 0 || w.shadowEnabled) && (
            <Rect width={w.w} height={w.h} fill={w.bgColor} fillEnabled={w.bgOpacity > 0} opacity={w.bgOpacity / 100} cornerRadius={w.radius}
              stroke={w.borderWidth > 0 ? w.borderColor : undefined} strokeWidth={w.borderWidth} {...shadowProps(w)} />
          )}
          <Text text={w.text || ''} width={w.w} height={w.h} fill={w.textColor} fontSize={w.fontSize} fontFamily={fontFor(w)} align={w.textAlign}
            verticalAlign="middle" wrap="char" lineHeight={1.25} />
        </Group>
      );
    }
    case 'button': {
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} fill={w.bgColor} fillOpacity={w.bgOpacity / 100} cornerRadius={w.radius}
            stroke={w.borderWidth > 0 ? w.borderColor : undefined} strokeWidth={w.borderWidth} {...shadowProps(w)} />
          <Text text={w.text || ''} x={6} y={0} width={Math.max(1, w.w - 12)} height={w.h} fill={w.textColor} fontSize={w.fontSize} fontFamily={fontFor(w)}
            align={w.textAlign} verticalAlign="middle" wrap="none" ellipsis />
        </Group>
      );
    }
    case 'panel':
      return <Group {...common}><Rect width={w.w} height={w.h} fill={w.bgColor} fillOpacity={w.bgOpacity / 100} cornerRadius={w.radius}
        stroke={w.borderWidth > 0 ? w.borderColor : undefined} strokeWidth={w.borderWidth} {...shadowProps(w)} /></Group>;
    case 'image': {
      if (!image) {
        return (
          <Group {...common}>
            <Rect width={w.w} height={w.h} fill={w.bgOpacity > 0 ? w.bgColor : '#101a2a'} fillOpacity={w.bgOpacity > 0 ? w.bgOpacity / 100 : 1}
              stroke="#3b4a5e" strokeWidth={1} dash={[6, 4]} cornerRadius={Math.min(w.radius, 8)} />
            <Text text="未选择图片" width={w.w} height={w.h} align="center" verticalAlign="middle" fill="#64748b" fontSize={12} fontFamily={DEFAULT_FONT} />
          </Group>
        );
      }
      const fit = w.fit || 'contain';
      let dx = 0, dy = 0, dw = w.w, dh = w.h;
      if (fit === 'contain') {
        const s = Math.min(w.w / image.width, w.h / image.height);
        dw = image.width * s; dh = image.height * s; dx = (w.w - dw) / 2; dy = (w.h - dh) / 2;
      } else if (fit === 'cover') {
        const s = Math.max(w.w / image.width, w.h / image.height);
        dw = image.width * s; dh = image.height * s; dx = (w.w - dw) / 2; dy = (w.h - dh) / 2;
      }
      return (
        <Group {...common} clipX={0} clipY={0} clipWidth={w.w} clipHeight={w.h}>
          {(w.bgOpacity > 0 || w.borderWidth > 0) && <Rect width={w.w} height={w.h} fill={w.bgColor} fillOpacity={w.bgOpacity / 100} cornerRadius={w.radius} />}
          <KImage image={image} x={dx} y={dy} width={dw} height={dh} />
        </Group>
      );
    }
    case 'switch': {
      const knob = w.knobColor || '#f8fafc';
      const d = Math.max(8, w.h - 6);
      const kx = w.checked ? w.w - 3 - d / 2 : 3 + d / 2;
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} cornerRadius={w.h / 2} fill={w.checked ? (w.color || '#3b82f6') : (w.trackColor || '#22344d')} />
          <Circle x={kx} y={w.h / 2} radius={d / 2} fill={knob} shadowColor="#000000" shadowBlur={4} shadowOpacity={0.35} shadowOffsetY={1} />
        </Group>
      );
    }
    case 'slider': {
      const min = w.min ?? 0, max = Math.max(min + 1, w.max ?? 100);
      const pct = clamp(((w.value ?? 0) - min) / (max - min), 0, 1);
      const d = Math.max(10, Math.min(w.h, 22));
      const kx = clamp(pct * w.w, d / 2, Math.max(d / 2, w.w - d / 2));
      const th = 6;
      return (
        <Group {...common}>
          <Rect x={0} y={w.h / 2 - th / 2} width={w.w} height={th} cornerRadius={th / 2} fill={w.trackColor || '#22344d'} />
          <Rect x={0} y={w.h / 2 - th / 2} width={Math.max(0, kx)} height={th} cornerRadius={th / 2} fill={w.color || '#3b82f6'} />
          <Circle x={kx} y={w.h / 2} radius={d / 2} fill={w.knobColor || '#f8fafc'} stroke={w.color || '#3b82f6'} strokeWidth={2}
            shadowColor="#000000" shadowBlur={5} shadowOpacity={0.4} shadowOffsetY={1} />
        </Group>
      );
    }
    case 'bar': {
      const min = w.min ?? 0, max = Math.max(min + 1, w.max ?? 100);
      const pct = clamp(((w.value ?? 0) - min) / (max - min), 0, 1);
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} cornerRadius={w.radius || w.h / 2} fill={w.trackColor || '#22344d'} />
          {pct > 0 && <Rect width={Math.max(w.h, pct * w.w)} height={w.h} cornerRadius={w.radius || w.h / 2} fill={w.color || '#3b82f6'} />}
        </Group>
      );
    }
    case 'arc': {
      const min = w.min ?? 0, max = Math.max(min + 1, w.max ?? 100);
      const pct = clamp(((w.value ?? 0) - min) / (max - min), 0, 1);
      const thickness = Math.max(2, w.thickness || 12);
      const r = Math.max(2, Math.min(w.w, w.h) / 2 - thickness / 2 - 1);
      const cx = w.w / 2, cy = w.h / 2;
      const accent = w.color || '#3b82f6';
      const track = w.trackColor || '#22344d';
      return (
        <Group {...common}>
          <Shape
            width={w.w}
            height={w.h}
            sceneFunc={(ctx: Konva.Context) => {
              const start = (135 * Math.PI) / 180;
              const sweep = (270 * Math.PI) / 180;
              ctx.beginPath();
              ctx.arc(cx, cy, r, start, start + sweep, false);
              ctx.setAttr('strokeStyle', track);
              ctx.setAttr('lineWidth', thickness);
              ctx.setAttr('lineCap', 'round');
              ctx.stroke();
              if (pct > 0) {
                ctx.beginPath();
                ctx.arc(cx, cy, r, start, start + sweep * Math.max(pct, 0.006), false);
                ctx.setAttr('strokeStyle', accent);
                ctx.setAttr('lineWidth', thickness);
                ctx.setAttr('lineCap', 'round');
                ctx.stroke();
              }
            }}
          />
          {w.showValue && (
            <Text text={String(Math.round(w.value ?? 0))} width={w.w} height={w.h} align="center" verticalAlign="middle" fill={w.textColor}
              fontSize={w.fontSize} fontFamily={fontFor(w)} />
          )}
        </Group>
      );
    }
    case 'led': {
      const on = w.on !== false;
      const d = Math.min(w.w, w.h);
      const color = on ? (w.color || '#22c55e') : (w.offColor || '#475569');
      return (
        <Group {...common}>
          <Circle x={w.w / 2} y={w.h / 2} radius={d / 2} fill={color}
            shadowColor={color} shadowBlur={on ? 14 : 0} shadowOpacity={on ? 0.6 : 0} shadowEnabled={on} />
          <Circle x={w.w / 2 - d * 0.16} y={w.h / 2 - d * 0.18} radius={d * 0.16} fill="#ffffff" opacity={on ? 0.3 : 0.08} />
        </Group>
      );
    }
    case 'value': {
      const text = formatWithUnit(Number(w.value ?? 0), w.decimals ?? 0, w.unit);
      return (
        <Group {...common}>
          {(w.bgOpacity > 0 || w.borderWidth > 0) && <Rect width={w.w} height={w.h} {...boxProps(w)} />}
          <Text text={text} width={w.w} height={w.h} fill={w.textColor} fontSize={w.fontSize} fontFamily={fontFor(w)} align={w.textAlign}
            verticalAlign="middle" wrap="none" ellipsis />
        </Group>
      );
    }
    case 'dropdown': {
      const opts = w.options && w.options.length ? w.options : ['选项 1'];
      const idx = clamp(w.selectedIndex ?? 0, 0, opts.length - 1);
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} {...boxProps(w)} />
          <Text text={opts[idx]} x={10} width={Math.max(1, w.w - 34)} height={w.h} fill={w.textColor} fontSize={w.fontSize} fontFamily={fontFor(w)} verticalAlign="middle" wrap="none" ellipsis />
          <Line points={[w.w - 24, w.h / 2 - 3, w.w - 18, w.h / 2 + 3, w.w - 12, w.h / 2 - 3]} stroke={w.textColor} strokeWidth={2} lineCap="round" lineJoin="round" />
        </Group>
      );
    }
    case 'checkbox': {
      const box = Math.min(20, Math.max(12, w.h - 6));
      const bx = 0, by = (w.h - box) / 2;
      const accent = w.color || '#3b82f6';
      return (
        <Group {...common}>
          <Rect x={bx} y={by} width={box} height={box} cornerRadius={4} fill={w.checked ? accent : '#0f1a2b'} stroke={w.checked ? accent : '#3b4a5e'} strokeWidth={1.2} />
          {w.checked && <Line points={[bx + box * 0.22, by + box * 0.52, bx + box * 0.43, by + box * 0.72, bx + box * 0.8, by + box * 0.28]} stroke="#ffffff" strokeWidth={2} lineCap="round" lineJoin="round" />}
          <Text text={w.text || ''} x={box + 8} width={Math.max(1, w.w - box - 8)} height={w.h} fill={w.textColor} fontSize={w.fontSize} fontFamily={fontFor(w)} verticalAlign="middle" wrap="none" ellipsis />
        </Group>
      );
    }
    case 'chart': {
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} {...boxProps(w)} />
          <ChartShape w={w} points={w.chartPoints ?? []} />
        </Group>
      );
    }
    case 'textarea': {
      const txt = w.text || w.placeholder || '';
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} {...boxProps(w)} />
          <Text text={txt} x={10} width={Math.max(1, w.w - 20)} height={w.h} fill={w.text ? w.textColor : '#64748b'} fontSize={w.fontSize} fontFamily={fontFor(w)}
            verticalAlign="middle" wrap="none" ellipsis />
        </Group>
      );
    }
    case 'keypad': {
      const pad = 6, gap = 6;
      const cw = Math.max(8, Math.floor((w.w - pad * 2 - gap * 2) / 3));
      const ch = Math.max(8, Math.floor((w.h - pad * 2 - gap * 3) / 4));
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} {...boxProps(w)} />
          {KEYPAD_KEYS.map((key, i) => {
            const col = i % 3, row = Math.floor(i / 3);
            const x = pad + col * (cw + gap), y = pad + row * (ch + gap);
            const isDel = key === '⌫';
            return (
              <Group key={key} x={x} y={y}>
                <Rect width={cw} height={ch} cornerRadius={8} fill={isDel ? (w.color || '#3b82f6') : (w.keyColor || '#22344d')} />
                <Text text={isDel ? '退格' : key} width={cw} height={ch} align="center" verticalAlign="middle" fill={w.textColor} fontSize={w.fontSize} fontFamily={fontFor(w)} />
              </Group>
            );
          })}
        </Group>
      );
    }
    case 'table': {
      const rows = clamp(Math.round(w.rows ?? w.tableData?.length ?? 2), 1, 64);
      const cols = clamp(Math.round(w.cols ?? w.tableData?.[0]?.length ?? 2), 1, 16);
      const cw = w.w / cols;
      const ch = w.h / rows;
      const lines: number[] = [];
      for (let c = 1; c < cols; c++) lines.push(c * cw, 0, c * cw, w.h);
      for (let r = 1; r < rows; r++) lines.push(0, r * ch, w.w, r * ch);
      const fs = Math.max(8, Math.min(w.fontSize, ch - 4, 16));
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} {...boxProps(w)} />
          {rows > 1 && <Rect x={1} y={1} width={Math.max(0, w.w - 2)} height={Math.max(4, ch - 1)} fill={w.color || '#3b82f6'} opacity={0.14} cornerRadius={Math.min(4, w.radius)} />}
          {lines.length > 0 && <Line points={lines} stroke={w.borderColor || '#334155'} strokeWidth={1} opacity={0.8} />}
          {Array.from({ length: rows }).flatMap((_, r) =>
            Array.from({ length: cols }).map((__, c) => {
              const txt = w.tableData?.[r]?.[c] ?? '';
              if (!txt) return null;
              return (
                <Text key={`${r}-${c}`} text={txt} x={c * cw + 3} y={r * ch + 1} width={Math.max(1, cw - 6)} height={Math.max(1, ch - 2)}
                  fill={w.textColor} fontSize={fs} fontFamily={fontFor(w)} verticalAlign="middle" wrap="none" ellipsis />
              );
            }),
          )}
        </Group>
      );
    }
    case 'calendar': {
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(w.selectedDate || '');
      const year = m ? Number(m[1]) : 2026;
      const month = m ? Math.max(1, Math.min(12, Number(m[2]))) : 1;
      const selDay = m ? Number(m[3]) : 1;
      const accent = w.color || '#3b82f6';
      const firstDow = new Date(year, month - 1, 1).getDay();
      const daysInMonth = new Date(year, month, 0).getDate();
      const headerH = Math.max(24, w.h * 0.16);
      const weekH = Math.max(16, w.h * 0.11);
      const gridTop = headerH + weekH;
      const cellW = w.w / 7;
      const cellH = Math.max(10, (w.h - gridTop) / 6);
      const fs = Math.max(8, Math.min(w.fontSize, weekH - 4, 16));
      const weeks = ['日', '一', '二', '三', '四', '五', '六'];
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} {...boxProps(w)} />
          <Text text={`‹   ${year}年${month}月   ›`} width={w.w} height={headerH} align="center" verticalAlign="middle" fill={w.textColor} fontSize={Math.max(10, fs + 1)} fontFamily={fontFor(w)} />
          {weeks.map((d, i) => (
            <Text key={d} text={d} x={i * cellW} y={headerH} width={cellW} height={weekH} align="center" verticalAlign="middle" fill={w.textColor} opacity={0.7} fontSize={Math.max(8, fs - 1)} fontFamily={fontFor(w)} />
          ))}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const day = i + 1;
            const idx = firstDow + i;
            const col = idx % 7;
            const row = Math.floor(idx / 7);
            if (row > 5) return null;
            const cx = col * cellW + cellW / 2;
            const cy = gridTop + row * cellH + cellH / 2;
            const r = Math.max(4, Math.min(cellW, cellH) * 0.38);
            return (
              <Group key={day}>
                {day === selDay && <Circle x={cx} y={cy} radius={r} fill={accent} />}
                <Text text={String(day)} x={col * cellW} y={cy - cellH / 2} width={cellW} height={cellH} align="center" verticalAlign="middle"
                  fill={day === selDay ? '#ffffff' : w.textColor} fontSize={Math.max(8, Math.min(fs, cellH - 2))} fontFamily={fontFor(w)} />
              </Group>
            );
          })}
        </Group>
      );
    }
    case 'qrcode': {
      const side = Math.max(21, Math.min(w.w, w.h));
      const qr = qrMatrixFor(w.text || '');
      const light = w.bgOpacity > 0 ? w.bgColor : '#ffffff';
      const dark = w.textColor || '#0f172a';
      const margin = 2;
      const total = qr.size + margin * 2;
      const cell = qr.size > 0 ? side / total : 0;
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} fill={light} fillEnabled={w.bgOpacity > 0 || true} cornerRadius={w.radius}
            stroke={w.borderWidth > 0 ? w.borderColor : undefined} strokeWidth={w.borderWidth} {...shadowProps(w)} />
          {qr.size > 0 && (
            <Shape
              x={(w.w - side) / 2}
              y={(w.h - side) / 2}
              width={side}
              height={side}
              sceneFunc={(ctx: Konva.Context) => {
                ctx.setAttr('fillStyle', dark);
                for (let r = 0; r < qr.size; r++) {
                  for (let c = 0; c < qr.size; c++) {
                    if (!qr.modules[r][c]) continue;
                    ctx.fillRect(Math.floor((c + margin) * cell), Math.floor((r + margin) * cell), Math.ceil(cell), Math.ceil(cell));
                  }
                }
              }}
            />
          )}
          {qr.size === 0 && <Text text="二维码" width={w.w} height={w.h} align="center" verticalAlign="middle" fill="#64748b" fontSize={12} fontFamily={DEFAULT_FONT} />}
        </Group>
      );
    }
    case 'roller': {
      const opts = w.options && w.options.length ? w.options : ['选项 1'];
      const idx = clamp(w.selectedIndex ?? 0, 0, opts.length - 1);
      const rowH = Math.max(14, w.fontSize + 10);
      const visible = clamp(Math.round(w.h / rowH), 1, 6);
      const selH = Math.min(w.h, rowH + 6);
      const accent = w.color || '#3b82f6';
      const start = idx - Math.floor(visible / 2);
      const rows: Array<{ opt: string; offset: number }> = [];
      for (let k = 0; k < visible; k++) {
        const oi = start + k;
        if (oi >= 0 && oi < opts.length) rows.push({ opt: opts[oi], offset: k - Math.floor(visible / 2) });
      }
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} {...boxProps(w)} />
          <Rect x={4} y={w.h / 2 - selH / 2} width={Math.max(0, w.w - 8)} height={selH} cornerRadius={4} fill={accent} />
          {rows.map(({ opt, offset }) => (
            <Text key={offset} text={opt} x={8} y={w.h / 2 + offset * rowH - rowH / 2} width={Math.max(1, w.w - 16)} height={rowH}
              align="center" verticalAlign="middle" wrap="none" ellipsis fill={offset === 0 ? '#ffffff' : w.textColor} fontSize={w.fontSize} fontFamily={fontFor(w)} />
          ))}
        </Group>
      );
    }
    case 'list': {
      const items = w.options && w.options.length ? w.options : ['项目 1'];
      const sel = clamp(w.selectedIndex ?? 0, 0, items.length - 1);
      const accent = w.color || '#3b82f6';
      const pad = 6;
      const gap = 4;
      const rowH = Math.max(14, (w.h - pad * 2 - gap * Math.max(0, items.length - 1)) / items.length);
      return (
        <Group {...common}>
          <Rect width={w.w} height={w.h} {...boxProps(w)} />
          {items.map((item, i) => {
            const y = pad + i * (rowH + gap);
            if (y + rowH > w.h + 1) return null;
            return (
              <Group key={i} y={y}>
                <Rect x={pad} width={Math.max(0, w.w - pad * 2)} height={rowH} cornerRadius={4} fill={i === sel ? accent : w.bgColor} fillOpacity={i === sel ? 1 : 0} />
                <Text text={item} x={pad + 8} width={Math.max(1, w.w - pad * 2 - 16)} height={rowH} fill={i === sel ? '#ffffff' : w.textColor}
                  fontSize={w.fontSize} fontFamily={fontFor(w)} verticalAlign="middle" wrap="none" ellipsis />
              </Group>
            );
          })}
        </Group>
      );
    }
    case 'shape': {
      const kind = shapeKindOf(w);
      const g = shapeGeometry(w);
      const flat = (pts: Array<[number, number]>) => pts.flatMap(([x, y]) => [x * w.w, y * w.h]);
      const stroke = w.borderWidth > 0 ? w.borderColor : undefined;
      const sw = Math.max(0, w.borderWidth);
      if (kind === 'rect' || kind === 'roundRect') {
        return (
          <Group {...common}>
            <Rect
              width={w.w}
              height={w.h}
              fill={w.bgColor}
              fillEnabled={w.bgOpacity > 0}
              fillOpacity={w.bgOpacity / 100}
              cornerRadius={shapeCornerRadius(w)}
              stroke={stroke}
              strokeWidth={sw}
              {...shadowProps(w)}
            />
          </Group>
        );
      }
      if (g.kind === 'polygon') {
        return (
          <Group {...common}>
            <Line
              points={flat(g.points)}
              closed
              fill={w.bgColor}
              fillEnabled={w.bgOpacity > 0}
              fillOpacity={w.bgOpacity / 100}
              stroke={stroke}
              strokeWidth={sw}
              lineJoin="round"
            />
          </Group>
        );
      }
      if (g.kind === 'line') {
        return (
          <Group {...common}>
            <Line
              points={flat(g.points)}
              closed={false}
              fillEnabled={false}
              stroke={w.borderColor}
              strokeWidth={Math.max(1, sw)}
              lineCap="round"
              lineJoin="round"
            />
          </Group>
        );
      }
      // arrow
      return (
        <Group {...common}>
          <Line
            points={flat(g.points)}
            closed={false}
            fillEnabled={false}
            stroke={w.borderColor}
            strokeWidth={Math.max(1, sw)}
            lineCap="round"
            lineJoin="round"
          />
          {g.head && (
            <Line
              points={flat(g.head)}
              closed
              fill={w.bgColor}
              fillEnabled={w.bgOpacity > 0}
              fillOpacity={w.bgOpacity / 100}
              strokeEnabled={false}
            />
          )}
        </Group>
      );
    }
    case 'menu': {
      const entries = w.menuEntries ?? [];
      const headerH = Math.max(34, Math.round(w.fontSize * 2.3));
      const padX = 8;
      const rowH = Math.max(28, Math.round(w.fontSize * 2.1));
      const rows = entries.slice(0, Math.max(0, Math.floor((w.h - headerH - 4) / rowH)));
      return (
        <Group {...common} clipX={0} clipY={0} clipWidth={w.w} clipHeight={w.h}>
          <Rect width={w.w} height={w.h} {...boxProps(w)} />
          <Rect width={w.w} height={headerH} fill={w.borderColor} opacity={0.22} cornerRadius={Math.min(w.radius, 8)} />
          <Line points={[0, headerH, w.w, headerH]} stroke={w.borderColor} strokeWidth={1} opacity={0.8} />
          {w.menuRootBack && (
            <Text text="<" x={padX} y={0} width={18} height={headerH} align="center" verticalAlign="middle" fill={w.textColor}
              fontSize={w.fontSize + 4} fontFamily={fontFor(w)} opacity={0.85} />
          )}
          {!!w.menuTitle && (
            <Text text={w.menuTitle} x={w.menuRootBack ? padX + 20 : padX} y={0} width={Math.max(1, w.w - padX * 2 - (w.menuRootBack ? 20 : 0))}
              height={headerH} fill={w.textColor} fontSize={w.fontSize} fontStyle="bold" fontFamily={fontFor(w)} verticalAlign="middle" wrap="none" ellipsis />
          )}
          {entries.length === 0 && (
            <Text text="菜单为空" x={0} y={headerH} width={w.w} height={Math.max(1, w.h - headerH)} align="center" verticalAlign="middle"
              fill={w.textColor} opacity={0.45} fontSize={Math.max(10, w.fontSize - 2)} fontFamily={fontFor(w)} />
          )}
          {rows.map((entry, i) => {
            const y = headerH + 4 + i * rowH;
            const hasChildren = (entry.children?.length ?? 0) > 0;
            return (
              <Group key={entry.id} y={y}>
                <Text text={entry.label || '（未命名）'} x={padX} y={0} width={Math.max(1, w.w - padX * 2 - (hasChildren ? 18 : 0))} height={rowH}
                  fill={w.textColor} fontSize={w.fontSize} fontFamily={fontFor(w)} verticalAlign="middle" wrap="none" ellipsis />
                {hasChildren && (
                  <Text text=">" x={w.w - padX - 12} y={0} width={12} height={rowH} align="right" verticalAlign="middle"
                    fill={w.textColor} opacity={0.7} fontSize={w.fontSize} fontFamily={fontFor(w)} />
                )}
                {i < rows.length - 1 && (
                  <Line points={[padX, rowH, w.w - padX, rowH]} stroke={w.borderColor} strokeWidth={1} opacity={0.45} />
                )}
              </Group>
            );
          })}
          {entries.length > rows.length && (
            <Text text={`+${entries.length - rows.length}`} x={w.w - padX - 24} y={w.h - 16} width={24} height={14} align="right"
              fill={w.textColor} opacity={0.55} fontSize={10} fontFamily={DEFAULT_FONT} />
          )}
        </Group>
      );
    }
    default:
      return null;
  }
}

function WidgetNode({ widget, assets }: { widget: Widget; assets: Asset[] }) {
  const asset = widget.type === 'image' ? assets.find((a) => a.id === widget.imageAssetId && a.kind === 'image') : undefined;
  const image = useHtmlImage(asset?.dataUrl);
  return <KonvaWidget widget={widget} image={image} />;
}

export default memo(WidgetNode);
