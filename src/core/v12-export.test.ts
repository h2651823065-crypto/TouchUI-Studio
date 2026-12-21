import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { Project, UiVariable, Widget } from '../types';
import { cloneDefaultThemes, createVariable, createWidget, defaultUserCode } from './defaults';
import { buildExport } from './exportProject';
import { validateProject } from './projectIO';
import type { NormPoint } from './shapes';

const OUT_DIR = path.resolve(process.cwd(), 'exports');

function W(id: string, type: Widget['type'], over: Partial<Widget>): Widget {
  const base = createWidget(type, over.x ?? 0, over.y ?? 0);
  return {
    ...base,
    ...over,
    id,
    type,
    fontFamily: 'default',
    events: over.events ?? [],
    binding: over.binding ?? null,
    parentId: over.parentId ?? null,
  };
}

function V(id: string, name: string, type: UiVariable['type'], initial: string): UiVariable {
  return { ...createVariable(name, type, initial), id, name, type, initial };
}

/** 凹多边形（闪电），用于验证生成器对凹多边形的三角剖分 */
const LIGHTNING: NormPoint[] = [[0.64, 0.02], [0.2, 0.56], [0.47, 0.56], [0.34, 0.98], [0.82, 0.4], [0.54, 0.4]];

/**
 * 1.2 矢量图形 / 自定义图形真实 LVGL 8.3.11 运行时验证工程（与 scripts/lvgl_harness_v12.c 一一对应）。
 * 控件 cName 为 ui_w_p_main_<index>_shape，绘制回调为 ui_shape_p_main_<index>_shape_draw_cb。
 */
export function createV12VerifyProject(): Project {
  const variables: UiVariable[] = [
    V('v_imu_roll', 'imu_roll', 'float', '0'),
    V('v_imu_yaw', 'imu_yaw', 'float', '0'),
  ];

  const widgets: Widget[] = [
    // 0 矩形：LVGL 对象原生样式（背景 + 边框）
    W('s_rect', 'shape', { name: '矩形', x: 10, y: 10, w: 100, h: 60, shapeKind: 'rect', bgColor: '#3B82F6', bgOpacity: 100, borderWidth: 2, borderColor: '#FFFFFF', radius: 0 }),
    // 1 圆角矩形：原生样式 + 圆角 16
    W('s_round', 'shape', { name: '圆角矩形', x: 130, y: 10, w: 100, h: 60, shapeKind: 'roundRect', radius: 16, bgColor: '#10B981', bgOpacity: 100, borderWidth: 0 }),
    // 2 三角形：凸多边形，单次 lv_draw_polygon 填充 + 逐边描边
    W('s_tri', 'shape', { name: '三角形', x: 250, y: 10, w: 80, h: 70, shapeKind: 'triangle', bgColor: '#EF4444', bgOpacity: 100, borderWidth: 2, borderColor: '#FFFFFF' }),
    // 3 星形：凹多边形，耳切剖分为 8 个三角形填充
    W('s_star', 'shape', { name: '星形', x: 350, y: 10, w: 90, h: 90, shapeKind: 'star', bgColor: '#F59E0B', bgOpacity: 100, borderWidth: 0 }),
    // 4 六边形：凸多边形
    W('s_hex', 'shape', { name: '六边形', x: 460, y: 10, w: 90, h: 70, shapeKind: 'hexagon', bgColor: '#8B5CF6', bgOpacity: 100, borderWidth: 2, borderColor: '#FFFFFF' }),
    // 5 箭头：箭杆线段 + 三角箭头填充
    W('s_arrow', 'shape', { name: '箭头', x: 10, y: 120, w: 120, h: 40, shapeKind: 'arrow', bgColor: '#22D3EE', bgOpacity: 100, borderWidth: 2, borderColor: '#FFFFFF' }),
    // 6 直线：开放线段（描边 3px）
    W('s_line', 'shape', { name: '直线', x: 150, y: 120, w: 120, h: 20, shapeKind: 'line', bgColor: '#FFFFFF', bgOpacity: 0, borderWidth: 3, borderColor: '#FFFFFF' }),
    // 7 自定义凹多边形（闪电）：三角剖分填充，无描边
    W('s_bolt', 'shape', { name: '闪电', x: 300, y: 110, w: 90, h: 100, shapeKind: 'polygon', shapePoints: LIGHTNING, bgColor: '#FACC15', bgOpacity: 100, borderWidth: 0 }),
    // 8 旋转 30° 的星形：顶点绕中心旋转后剖分
    W('s_star_rot', 'shape', { name: '旋转星形', x: 420, y: 110, w: 90, h: 90, shapeKind: 'star', shapeRotation: 30, bgColor: '#EC4899', bgOpacity: 100, borderWidth: 0 }),
    // 9 隐藏的椭圆：不绘制（HIDDEN 标志）
    W('s_ell_hidden', 'shape', { name: '隐藏椭圆', x: 560, y: 110, w: 80, h: 60, shapeKind: 'ellipse', visible: false, bgColor: '#14B8A6', bgOpacity: 100, borderWidth: 0 }),
    // 10 椭圆：32 段凸多边形填充
    W('s_ell', 'shape', { name: '椭圆', x: 660, y: 110, w: 80, h: 60, shapeKind: 'ellipse', bgColor: '#14B8A6', bgOpacity: 100, borderWidth: 0 }),
    // 11 自定义折线（开放 3 点）：逐段 lv_draw_line
    W('s_polyline', 'shape', { name: '折线', x: 10, y: 210, w: 120, h: 50, shapeKind: 'line', shapePoints: [[0.05, 0.8], [0.5, 0.15], [0.95, 0.8]], bgOpacity: 0, borderWidth: 2, borderColor: '#F8FAFC' }),
    // 12 菱形：旋转 45° 后仍是凸多边形
    W('s_diamond', 'shape', { name: '菱形', x: 150, y: 210, w: 60, h: 60, shapeKind: 'diamond', shapeRotation: 45, bgColor: '#FB7185', bgOpacity: 100, borderWidth: 0 }),
  ];

  return {
    schemaVersion: 1,
    id: 'proj_v12_verify',
    name: 'v12 verify',
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
    screen: { preset: '800x480', baseWidth: 800, baseHeight: 480, orientation: 'landscape', colorFormat: 'RGB565' },
    pages: [{ id: 'pg_main', name: 'main', background: '#0B1322', widgets }],
    variables,
    assets: [],
    userCode: defaultUserCode('v12 verify'),
    startPageId: 'pg_main',
    themes: cloneDefaultThemes(),
    activeThemeId: 'dark-industrial',
    flows: [],
    comm: { connections: [] },
    customShapes: [],
    imuSim: { mode: 'wobble', amplitude: 30, periodMs: 4000, rollVarId: 'v_imu_roll', yawVarId: 'v_imu_yaw' },
  };
}

async function writeZip(project: Project, outFile: string) {
  const res = await buildExport(project);
  const zip = new JSZip();
  for (const f of res.files) zip.file(f.path, f.content);
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, buf);
  return res;
}

describe('1.2 代码生成：矢量图形 / 自定义多边形 / 凹多边形三角剖分', () => {
  const project = createV12VerifyProject();

  it('验证工程通过校验且无错误无警告', () => {
    const issues = validateProject(project);
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(issues.filter((i) => i.level === 'warning')).toEqual([]);
  });

  it('生成完整文件清单并写出 exports/v12-export.zip（供真实 LVGL 编译运行验证）', async () => {
    const res = await writeZip(project, path.join(OUT_DIR, 'v12-export.zip'));
    const paths = res.files.map((f) => f.path);
    for (const required of ['TouchUI/ui.c', 'TouchUI/ui.h', 'TouchUI/screens/screen_p_main.c', 'TouchUI/port/lv_conf.example.h', 'TouchUI/README.md']) {
      expect(paths, required).toContain(required);
    }
    expect(res.warnings).toEqual([]);
  });

  it('图形控件生成绘制回调：原生矩形样式 / 凸多边形单次填充 / 凹多边形三角剖分 / 直线箭头', async () => {
    const res = await buildExport(project);
    const screens = String(res.files.find((f) => f.path === 'TouchUI/screens/screen_p_main.c')?.content ?? '');
    const readme = String(res.files.find((f) => f.path === 'TouchUI/README.md')?.content ?? '');

    // 矩形 / 圆角矩形：原生对象样式，不注册绘制回调
    expect(screens).toContain('ui_w_p_main_0_shape = lv_obj_create(scr);');
    expect(screens).not.toContain('ui_shape_p_main_0_shape_draw_cb');
    expect(screens).toContain('lv_obj_set_style_radius(o, 16, 0);');
    expect(screens).toContain('lv_obj_set_style_border_color(o, lv_color_hex(0xFFFFFF), 0);');
    // 圆角矩形无边框
    expect(screens).not.toContain('ui_shape_p_main_1_shape_draw_cb');

    // 三角形（凸）：单次 lv_draw_polygon + 逐边描边
    expect(screens).toContain('static void ui_shape_p_main_2_shape_draw_cb(lv_event_t * e)');
    expect(screens).toContain('lv_obj_add_event_cb(o, ui_shape_p_main_2_shape_draw_cb, LV_EVENT_DRAW_MAIN, NULL);');
    expect(screens).toContain('lv_point_t pts[3] = {');
    expect(screens).toContain('lv_draw_polygon(draw_ctx, &fill, pts, 3);');
    expect(screens).toContain('lv_draw_line_dsc_t stroke;');
    expect(screens).toContain('stroke.round_start = 1;');
    expect(screens).toContain('stroke.round_end = 1;');
    expect(screens).toContain('lv_draw_line(draw_ctx, &stroke, &pts[i], &pts[i + 1]);');
    expect(screens).toContain('lv_draw_line(draw_ctx, &stroke, &pts[2], &pts[0]);');
    // 透明对象 + 绘制回调（背景由回调绘制，不用对象样式）
    expect(screens).toContain('lv_obj_set_style_bg_opa(o, LV_OPA_TRANSP, 0);');

    // 凹多边形（星形 / 闪电 / 旋转星形）与高顶点凸多边形（32 段椭圆）→ 三角剖分
    const triComments = screens.match(/三角剖分：\d+ 个三角形/g) ?? [];
    expect(triComments.length).toBe(5); // 星形 / 闪电 / 旋转星形 / 隐藏椭圆 / 可见椭圆
    expect(triComments).toContain('三角剖分：8 个三角形'); // 星形（10 顶点 -> 8 三角形）
    expect(triComments).toContain('三角剖分：4 个三角形'); // 闪电（6 顶点 -> 4 三角形）
    expect(triComments).toContain('三角剖分：30 个三角形'); // 椭圆（32 顶点 -> 30 三角形，规避掩码 16 槽上限）
    expect(screens).toContain('lv_point_t tris[');
    expect(screens).toContain('lv_draw_polygon(draw_ctx, &fill, &tris[ti], 3);');
    // 旋转 30° 的星形顶点已应用旋转（不再是 (0.5, 0) 顶部顶点，坐标带旋转分量）
    {
      const m = screens.match(/static void ui_shape_p_main_8_shape_draw_cb\(lv_event_t \* e\)([\s\S]*?)\n}/);
      expect(m).not.toBeNull();
      expect(m![1]).toContain('三角剖分：8 个三角形');
      // 顶部顶点 (0.5, 0) 绕中心旋转 30° 后变为 (0.75, 0.067)
      expect(m![1]).toContain('w * 0.7500f');
      expect(m![1]).toContain('h * 0.0670f');
      // 无描边（borderWidth 为 0）
      expect(m![1]).not.toContain('lv_draw_line');
    }

    // 六边形（6 顶点凸，≤ 8）：单次填充，不剖分
    expect(screens).toContain('lv_point_t pts[6] = {');
    expect(screens).toContain('lv_draw_polygon(draw_ctx, &fill, pts, 6);');
    // 椭圆（32 段）：剖分为 30 个三角形（不是 pts[32] 单次填充）
    expect(screens).not.toContain('lv_draw_polygon(draw_ctx, &fill, pts, 32);');
    {
      const m = screens.match(/static void ui_shape_p_main_10_shape_draw_cb\(lv_event_t \* e\)([\s\S]*?)\n}/);
      expect(m).not.toBeNull();
      expect(m![1]).toContain('三角剖分：30 个三角形');
      expect(m![1]).toContain('for(uint16_t ti = 0; ti + 2 < 90; ti += 3)');
    }

    // 箭头：箭杆线段 + 箭头三角填充
    {
      const m = screens.match(/static void ui_shape_p_main_5_shape_draw_cb\(lv_event_t \* e\)([\s\S]*?)\n}/);
      expect(m).not.toBeNull();
      expect(m![1]).toContain('lv_point_t shaft[2] = {');
      expect(m![1]).toContain('lv_draw_line(draw_ctx, &stroke, &shaft[0], &shaft[1]);');
      expect(m![1]).toContain('lv_point_t hpts[3] = {');
      expect(m![1]).toContain('lv_draw_polygon(draw_ctx, &head, hpts, 3);');
    }

    // 直线：仅描边，width = 3
    {
      const m = screens.match(/static void ui_shape_p_main_6_shape_draw_cb\(lv_event_t \* e\)([\s\S]*?)\n}/);
      expect(m).not.toBeNull();
      expect(m![1]).toContain('stroke.width = 3;');
      expect(m![1]).toContain('lv_draw_line(draw_ctx, &stroke, &pts[i], &pts[i + 1]);');
      expect(m![1]).not.toContain('&pts[1], &pts[0]');
      expect(m![1]).not.toContain('lv_draw_polygon');
    }

    // 折线：3 点 2 段，不闭合
    {
      const m = screens.match(/static void ui_shape_p_main_11_shape_draw_cb\(lv_event_t \* e\)([\s\S]*?)\n}/);
      expect(m).not.toBeNull();
      expect(m![1]).toContain('lv_point_t pts[3] = {');
      expect(m![1]).not.toContain('&pts[2], &pts[0]');
      expect(m![1]).not.toContain('lv_draw_polygon');
    }

    // 隐藏图形：HIDDEN 标志
    {
      const idx = screens.indexOf('ui_w_p_main_9_shape = lv_obj_create(scr);');
      expect(idx).toBeGreaterThanOrEqual(0);
      const block = screens.slice(idx, idx + 900);
      expect(block).toContain('lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN);');
    }

    // 菱形旋转 45° 后仍是凸多边形（4 点单次填充，不剖分）
    {
      const m = screens.match(/static void ui_shape_p_main_12_shape_draw_cb\(lv_event_t \* e\)([\s\S]*?)\n}/);
      expect(m).not.toBeNull();
      expect(m![1]).not.toContain('三角剖分');
      expect(m![1]).not.toContain('tris[');
      expect(m![1]).toContain('lv_draw_polygon(draw_ctx, &fill, pts, 4);');
    }

    // 生成工程 README 说明图形绘制方式
    expect(readme).toContain('lv_draw_polygon');
    expect(readme).toContain('三角剖分');
    expect(readme).toContain('LV_EVENT_DRAW_MAIN');
  });
});
