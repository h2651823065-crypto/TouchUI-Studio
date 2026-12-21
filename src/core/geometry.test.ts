import { describe, expect, it } from 'vitest';
import { clampRectToScreen, rectsBounds, resizeRect, snapMove, snapValue } from './geometry';

describe('geometry 基础运算', () => {
  it('snapValue 按网格四舍五入', () => {
    expect(snapValue(0, 8)).toBe(0);
    expect(snapValue(3, 8)).toBe(0);
    expect(snapValue(4, 8)).toBe(8);
    expect(snapValue(13, 8)).toBe(16);
    expect(snapValue(123, 10)).toBe(120);
    expect(snapValue(125, 10)).toBe(130);
  });

  it('rectsBounds 合并包围盒', () => {
    expect(rectsBounds([{ x: 10, y: 20, w: 30, h: 40 }, { x: 100, y: 0, w: 50, h: 10 }])).toEqual({ x: 10, y: 0, w: 140, h: 60 });
    expect(rectsBounds([{ x: 5, y: 5, w: 10, h: 10 }])).toEqual({ x: 5, y: 5, w: 10, h: 10 });
    expect(rectsBounds([{ x: -15, y: -5, w: 10, h: 10 }, { x: 0, y: 0, w: 20, h: 30 }])).toEqual({ x: -15, y: -5, w: 35, h: 35 });
  });
});

describe('geometry snapMove 吸附与参考线', () => {
  const rect = { x: 100, y: 100, w: 50, h: 30 };

  it('关闭参考线和网格时原样返回位移', () => {
    const r = snapMove(rect, 13, -7, [{ x: 102, y: 0, w: 40, h: 40 }], 800, 480, 6, false, 8, false);
    expect(r.dx).toBe(13);
    expect(r.dy).toBe(-7);
    expect(r.guides).toEqual([]);
  });

  it('优先吸附到其他控件的边（阈值内），并生成对齐参考线', () => {
    const other = { x: 200, y: 50, w: 60, h: 80 };
    // 期望右边缘 100+50+dx 吸附到 other 左边缘 200 → dx=50（阈值 6 内）
    const r = snapMove(rect, 48, 0, [other], 800, 480, 6, false, 8, true);
    expect(r.dx).toBe(50);
    const gx = r.guides.find((g) => g.axis === 'x');
    expect(gx).toBeTruthy();
    expect(gx!.position).toBe(200);
    expect(gx!.start).toBeLessThanOrEqual(50);
  });

  it('中心线也参与吸附到屏幕中线', () => {
    // rect 中心 x = 100+25+dx，屏幕中线 400 → dx=275
    const r = snapMove(rect, 272, 0, [], 800, 480, 6, false, 8, true);
    expect(r.dx).toBe(275);
    expect(r.guides.some((g) => g.axis === 'x' && g.position === 400)).toBe(true);
  });

  it('无参考线命中时按网格吸附，网格关闭则不吸附', () => {
    const r = snapMove(rect, 12, 9, [], 800, 480, 2, true, 8, true);
    // x: 112 → 112 已是 8 的倍数；y: 109 → 112
    expect(r.dx).toBe(12);
    expect(r.dy).toBe(12);
    expect(r.guides).toEqual([]);
    const r2 = snapMove(rect, 12, 9, [], 800, 480, 2, false, 8, true);
    expect(r2.dx).toBe(12);
    expect(r2.dy).toBe(9);
  });

  it('选择最近的目标线与阈值边界', () => {
    const other = { x: 112, y: 0, w: 6, h: 20 }; // 左边缘 112、中心 115、右边缘 118
    const r = snapMove(rect, 4, 0, [other], 800, 480, 4, false, 8, true);
    expect(r.dx).toBe(4); // 选择线 104/129/154 均距目标线超过阈值 4，不吸附
    const r2 = snapMove(rect, 10, 0, [other], 800, 480, 4, false, 8, true);
    expect(r2.dx).toBe(12); // 选择线 110 距 112 为 2 → 吸附
    expect(r2.guides.some((g) => g.axis === 'x' && g.position === 112)).toBe(true);
  });

  it('同时处理 x/y 两个方向的参考线', () => {
    const other = { x: 250, y: 300, w: 40, h: 40 };
    const r = snapMove(rect, 101, 170, [other], 800, 480, 2, false, 8, true);
    // x: 右边 100+50+100=250 → dx=100；y: 底边 100+30+170=300 → dy=170
    expect(r.dx).toBe(100);
    expect(r.dy).toBe(170);
    expect(r.guides.map((g) => g.axis).sort()).toEqual(['x', 'y']);
  });
});

describe('geometry resizeRect 调整大小', () => {
  const start = { x: 100, y: 100, w: 80, h: 60 };

  it('东/南方向扩展与网格吸附', () => {
    expect(resizeRect(start, 'e', 10, 0, false, 8)).toEqual({ x: 100, y: 100, w: 90, h: 60 });
    expect(resizeRect(start, 'e', 9, 0, true, 8)).toEqual({ x: 100, y: 100, w: 92, h: 60 }); // right 189 → 192
    expect(resizeRect(start, 's', 0, 13, true, 8)).toEqual({ x: 100, y: 100, w: 80, h: 76 }); // bottom 173 → 176
    expect(resizeRect(start, 'se', 20, 20, false, 8)).toEqual({ x: 100, y: 100, w: 100, h: 80 });
  });

  it('西/北方向移动起点并保持右下角固定', () => {
    expect(resizeRect(start, 'w', -10, 0, false, 8)).toEqual({ x: 90, y: 100, w: 90, h: 60 });
    expect(resizeRect(start, 'w', -11, 0, true, 8)).toEqual({ x: 88, y: 100, w: 92, h: 60 }); // left 89 → 88
    expect(resizeRect(start, 'n', 0, -7, false, 8)).toEqual({ x: 100, y: 93, w: 80, h: 67 });
    expect(resizeRect(start, 'nw', -10, -10, false, 8)).toEqual({ x: 90, y: 90, w: 90, h: 70 });
  });

  it('最小尺寸限制与负尺寸保护', () => {
    expect(resizeRect(start, 'e', -500, 0, false, 8, 8)).toEqual({ x: 100, y: 100, w: 8, h: 60 });
    expect(resizeRect(start, 's', 0, -500, false, 8, 8)).toEqual({ x: 100, y: 100, w: 80, h: 8 });
    expect(resizeRect(start, 'w', 500, 0, false, 8, 8)).toEqual({ x: 172, y: 100, w: 8, h: 60 });
    expect(resizeRect(start, 'n', 0, 500, false, 8, 8)).toEqual({ x: 100, y: 152, w: 80, h: 8 });
    // 西侧扩展越过右下角时，起点不越过 right-minSize
    expect(resizeRect(start, 'w', 80, 0, true, 8, 8)).toEqual({ x: 172, y: 100, w: 8, h: 60 }); // left 180 → 吸附 184，不越过 right-8
  });

  it('结果为整数像素', () => {
    const r = resizeRect({ x: 10.4, y: 20.6, w: 30.2, h: 40.8 }, 'e', 5.5, 3.3, false, 8);
    expect(Number.isInteger(r.x) && Number.isInteger(r.y) && Number.isInteger(r.w) && Number.isInteger(r.h)).toBe(true);
  });
});

describe('geometry clampRectToScreen 限制到屏幕内', () => {
  it('越界平移被拉回屏幕', () => {
    expect(clampRectToScreen({ x: -20, y: -10, w: 100, h: 50 }, 480, 272)).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    expect(clampRectToScreen({ x: 500, y: 300, w: 100, h: 50 }, 480, 272)).toEqual({ x: 380, y: 222, w: 100, h: 50 });
    expect(clampRectToScreen({ x: 30, y: 40, w: 100, h: 50 }, 480, 272)).toEqual({ x: 30, y: 40, w: 100, h: 50 });
  });

  it('超过屏幕尺寸的控件被缩小到屏幕尺寸', () => {
    expect(clampRectToScreen({ x: 10, y: 10, w: 900, h: 600 }, 480, 272)).toEqual({ x: 0, y: 0, w: 480, h: 272 });
  });

  it('小数坐标取整', () => {
    expect(clampRectToScreen({ x: 10.4, y: 20.6, w: 100.2, h: 50.5 }, 480, 272)).toEqual({ x: 10, y: 21, w: 100, h: 51 });
  });
});
