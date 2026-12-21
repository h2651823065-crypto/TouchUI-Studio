import { memo, useEffect, useState } from 'react';
import { Group, Rect, Text, Circle, Line, Image as KImage, Shape } from 'react-konva';
import type { Asset, Widget } from '../types';
import type Konva from 'konva';
import { formatWithUnit, KEYPAD_KEYS } from '../core/runtime';
import { fontCssFamily } from '../core/assets';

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
