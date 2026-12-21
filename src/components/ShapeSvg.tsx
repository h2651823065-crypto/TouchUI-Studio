import type { Widget } from '../types';
import { shapeCornerRadius, shapeGeometry, shapeKindOf, svgPoints } from '../core/shapes';

/**
 * 矢量图形 SVG 渲染（预览与扩展面板共用）。
 * 与设计画布（Konva）、LVGL 生成代码使用同一套归一化顶点几何。
 */
export default function ShapeSvg({ widget: w, testId }: { widget: Widget; testId?: string }) {
  const kind = shapeKindOf(w);
  const g = shapeGeometry(w);
  const fill = w.bgColor;
  const fillOpacity = Math.max(0, Math.min(100, w.bgOpacity)) / 100;
  const stroke = w.borderWidth > 0 ? w.borderColor : 'none';
  const sw = Math.max(0, w.borderWidth);
  const width = Math.max(1, w.w);
  const height = Math.max(1, w.h);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height="100%"
      preserveAspectRatio="none"
      style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none', display: 'block' }}
      data-testid={testId}
      data-shape-kind={kind}
      aria-hidden="true"
    >
      {(kind === 'rect' || kind === 'roundRect') && (
        <rect
          x={sw / 2}
          y={sw / 2}
          width={Math.max(0, width - sw)}
          height={Math.max(0, height - sw)}
          rx={shapeCornerRadius(w)}
          ry={shapeCornerRadius(w)}
          fill={w.bgOpacity > 0 ? fill : 'none'}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeWidth={sw}
        />
      )}
      {g.kind === 'polygon' && (
        <polygon
          points={svgPoints(g.points, width, height)}
          fill={w.bgOpacity > 0 ? fill : 'none'}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
      )}
      {g.kind === 'line' && (
        <polyline
          points={svgPoints(g.points, width, height)}
          fill="none"
          stroke={w.borderColor}
          strokeWidth={Math.max(1, sw)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {g.kind === 'arrow' && (
        <>
          <polyline
            points={svgPoints(g.points, width, height)}
            fill="none"
            stroke={w.borderColor}
            strokeWidth={Math.max(1, sw)}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {g.head && (
            <polygon
              points={svgPoints(g.head, width, height)}
              fill={fill}
              fillOpacity={fillOpacity}
              stroke="none"
            />
          )}
        </>
      )}
    </svg>
  );
}
