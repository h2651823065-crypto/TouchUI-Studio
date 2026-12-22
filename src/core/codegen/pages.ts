import type { MenuEntry, Widget } from '../../types';
import { formatWithUnit } from '../runtime';
import type { GenContext, WidgetGen } from './context';
import { widgetFontSize } from './context';
import { bindingAttachSupported, bindingSupported } from './variables';
import { cInt, cString, hexToLvColor, percentToOpa } from './util';
import { isConvexPolygon, shapeGeometry, shapeKindOf, triangulatePolygon, type NormPoint } from '../shapes';
import { hasMenuChildren } from '../menu';

const KEY_ROWS = [
  ['7', '8', '9'],
  ['4', '5', '6'],
  ['1', '2', '3'],
  ['.', '0', '⌫'],
];

function alignMacro(a: Widget['textAlign']): string {
  return a === 'center' ? 'LV_TEXT_ALIGN_CENTER' : a === 'right' ? 'LV_TEXT_ALIGN_RIGHT' : 'LV_TEXT_ALIGN_LEFT';
}

function lvAlignMacro(a: Widget['textAlign']): string {
  return a === 'center' ? 'LV_ALIGN_CENTER' : a === 'right' ? 'LV_ALIGN_RIGHT_MID' : 'LV_ALIGN_LEFT_MID';
}

function eventCode(t: string): string {
  switch (t) {
    case 'longpress': return 'LV_EVENT_LONG_PRESSED';
    case 'press': return 'LV_EVENT_PRESSED';
    case 'release': return 'LV_EVENT_RELEASED';
    case 'value_changed': return 'LV_EVENT_VALUE_CHANGED';
    default: return 'LV_EVENT_CLICKED';
  }
}

function gridDescBase(cg: WidgetGen): string {
  return `ui_grid_${cg.uid}`;
}

/** 容器 Flex / Grid 布局语句（LVGL 8.3 真实布局引擎） */
function layoutLines(cg: WidgetGen): string[] {
  const cfg = cg.widget.layout;
  if (!cfg || cfg.type === 'none') return [];
  const pad = Math.max(0, Math.round(cfg.padding || 0));
  const gap = Math.max(0, Math.round(cfg.gap || 0));
  const L: string[] = [];
  if (cfg.type === 'flex') {
    L.push(`lv_obj_set_flex_flow(o, ${cfg.direction === 'column' ? 'LV_FLEX_FLOW_COLUMN' : 'LV_FLEX_FLOW_ROW'});`);
    L.push(`lv_obj_set_style_pad_all(o, ${pad}, 0);`);
    L.push(`lv_obj_set_style_pad_row(o, ${gap}, 0);`);
    L.push(`lv_obj_set_style_pad_column(o, ${gap}, 0);`);
    const main = cfg.justify === 'center' ? 'LV_FLEX_ALIGN_CENTER' : cfg.justify === 'end' ? 'LV_FLEX_ALIGN_END' : cfg.justify === 'spaceBetween' ? 'LV_FLEX_ALIGN_SPACE_BETWEEN' : 'LV_FLEX_ALIGN_START';
    const cross = cfg.align === 'center' ? 'LV_FLEX_ALIGN_CENTER' : cfg.align === 'end' ? 'LV_FLEX_ALIGN_END' : 'LV_FLEX_ALIGN_START';
    // LVGL 8.3 中 flex_align 的第 2 个参数只决定子项在“轨道”内的对齐（单行时轨道高=子项高，几乎无效果），
    // 第 3 个参数 track_cross_place 才决定轨道在容器交叉轴上的位置，因此把设计器的 align 传给第 3 个参数。
    L.push(`lv_obj_set_flex_align(o, ${main}, LV_FLEX_ALIGN_START, ${cross});`);
  } else {
    L.push(`lv_obj_set_grid_dsc_array(o, ${gridDescBase(cg)}_col_dsc, ${gridDescBase(cg)}_row_dsc);`);
    L.push(`lv_obj_set_style_pad_all(o, ${pad}, 0);`);
    L.push(`lv_obj_set_style_pad_row(o, ${gap}, 0);`);
    L.push(`lv_obj_set_style_pad_column(o, ${gap}, 0);`);
  }
  return L;
}

function gridDscLines(cg: WidgetGen, ctx: GenContext): string[] {
  const cfg = cg.widget.layout;
  if (!cfg || cfg.type !== 'grid') return [];
  const children = ctx.widgets.filter((w) => {
    const lp = ctx.layoutParent.get(w.widget.id);
    return lp && lp.parent.widget.id === cg.widget.id;
  });
  const cols = Math.max(1, Math.round(cfg.columns || 1));
  const rows = Math.max(1, Math.ceil(children.length / cols));
  const fr = (n: number) => Array.from({ length: n }, () => 'LV_GRID_FR(1)').join(', ') + ', LV_GRID_TEMPLATE_LAST';
  return [
    `static const lv_coord_t ${gridDescBase(cg)}_col_dsc[] = { ${fr(cols)} };`,
    `static const lv_coord_t ${gridDescBase(cg)}_row_dsc[] = { ${fr(rows)} };`,
  ];
}

function fontStyleLines(cg: WidgetGen, ctx: GenContext, target: string): string[] {
  const w = cg.widget;
  if (w.fontFamily === 'default') return [];
  const use = ctx.fontByKey.get(`${w.fontFamily}:${widgetFontSize(w)}`);
  if (!use) return [];
  return [`lv_obj_set_style_text_font(${target}, &${use.symbol}, 0);`];
}

function boxStyleLines(w: Widget, includeShadow = true, forceBgOpa = false): string[] {
  const L: string[] = [];
  L.push(`lv_obj_set_style_radius(o, ${Math.max(0, Math.round(w.radius || 0))}, 0);`);
  if (w.bgOpacity > 0 || forceBgOpa) {
    L.push(`lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(w.bgColor)}), 0);`);
    L.push(`lv_obj_set_style_bg_opa(o, (lv_opa_t)${percentToOpa(w.bgOpacity)}, 0);`);
  } else {
    L.push(`lv_obj_set_style_bg_opa(o, LV_OPA_TRANSP, 0);`);
  }
  if (w.borderWidth > 0) {
    L.push(`lv_obj_set_style_border_width(o, ${Math.round(w.borderWidth)}, 0);`);
    L.push(`lv_obj_set_style_border_color(o, lv_color_hex(${hexToLvColor(w.borderColor)}), 0);`);
    L.push(`lv_obj_set_style_border_opa(o, LV_OPA_COVER, 0);`);
  } else {
    L.push(`lv_obj_set_style_border_width(o, 0, 0);`);
  }
  if (includeShadow && w.shadowEnabled) {
    L.push(`lv_obj_set_style_shadow_width(o, ${Math.round(w.shadowWidth)}, 0);`);
    L.push(`lv_obj_set_style_shadow_color(o, lv_color_hex(${hexToLvColor(w.shadowColor)}), 0);`);
    L.push(`lv_obj_set_style_shadow_opa(o, (lv_opa_t)150, 0);`);
    L.push(`lv_obj_set_style_shadow_ofs_x(o, ${Math.round(w.shadowOffsetX)}, 0);`);
    L.push(`lv_obj_set_style_shadow_ofs_y(o, ${Math.round(w.shadowOffsetY)}, 0);`);
  }
  return L;
}

function commonOpacityLines(w: Widget): string[] {
  const L: string[] = [];
  if (w.opacity < 100) L.push(`lv_obj_set_style_opa(o, (lv_opa_t)${percentToOpa(w.opacity)}, 0);`);
  if (!w.visible) L.push(`lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN);`);
  return L;
}

function bindLines(cg: WidgetGen, ctx: GenContext, target: string): string[] {
  const L: string[] = [];
  const w = cg.widget;
  if (w.binding && bindingSupported(w)) {
    const vg = ctx.varById.get(w.binding.variableId);
    if (vg && bindingAttachSupported(w, vg)) L.push(`ui_bind_attach_${cg.uid}(${target});`);
  }
  for (const ev of w.events) {
    const id = ctx.eventIds.get(`${w.id}:${ev.id}`);
    if (id) L.push(`ui_events_bind(${target}, ${eventCode(ev.trigger)}, ${id});`);
  }
  // 仅被逻辑流程触发（控件本身没有该类型事件）时补挂的回调
  for (const fe of ctx.flowEventBindings.get(w.id) ?? []) {
    L.push(`ui_events_bind(${target}, ${eventCode(fe.trigger)}, ${fe.id});`);
  }
  return L;
}

function keypadCallback(cg: WidgetGen, ctx: GenContext): string {
  const kp = cg.widget;
  const targetWg = kp.targetId ? ctx.widgetById.get(kp.targetId) : undefined;
  const targetPtr = targetWg && targetWg.widget.type === 'textarea' ? targetWg.cName : 'NULL';
  return `static void ui_kp_${cg.uid}_cb(lv_event_t * e)
{
    const char * key = (const char *)lv_event_get_user_data(e);
    ui_keypad_apply(${targetPtr}, key);
}`;
}

function fmtShapeCoord(n: number): string {
  return n.toFixed(4);
}

/**
 * 生成矢量图形的 LVGL 绘制回调（LV_EVENT_DRAW_MAIN）。
 * - polygon：先用 lv_draw_polygon 填充（LVGL 8.3 的多边形接口本质是“用多边形裁剪 lv_draw_rect”，
 *   不产生沿多边形边缘的描边），再用 lv_draw_line 逐边绘制描边；
 * - line：逐段 lv_draw_line（支持开放折线与任意旋转）；
 * - arrow：箭杆逐段画线 + 箭头多边形填充。
 * 顶点在设计器内已按旋转角旋转并归一化到 0..1，运行时乘以对象实际宽高。
 *
 * LVGL 8.3 的两个硬限制决定填充策略：
 * 1) lv_draw_sw_polygon 注释明确 “Only convex polygons are supported”；
 * 2) 它同时向掩码列表添加每条边的线段掩码，而 lv_draw_mask 的静态槽位 _LV_MASK_MAX_NUM 仅 16 个
 *    （列表靠首个空槽结束，16 个槽全满会导致 lv_draw_mask_apply 越界读取崩溃）。
 * 因此：顶点数 ≤ 8 的凸多边形直接单次 lv_draw_polygon；其余情况（凹多边形或顶点较多的凸多边形，
 * 如 32 段椭圆）一律用耳切法剖分为三角形（每个三角形仅 3 条边掩码）逐个填充。
 */
function shapeDrawCallback(cg: WidgetGen, cb: string): string {
  const w = cg.widget;
  const g = shapeGeometry(w);
  const op = Math.max(0, Math.min(100, w.opacity)) / 100;
  const fillOpa = Math.round((Math.max(0, Math.min(100, w.bgOpacity)) / 100) * op * 255);
  const strokeOpa = Math.round(op * 255);
  const strokeW = Math.max(1, Math.round(w.borderWidth || 0));
  const L: string[] = [];
  const ptExpr = (p: NormPoint) => `{ (lv_coord_t)(c.x1 + w * ${fmtShapeCoord(p[0])}f), (lv_coord_t)(c.y1 + h * ${fmtShapeCoord(p[1])}f) }`;
  const pushPoints = (name: string, pts: NormPoint[], indent: string) => {
    L.push(`${indent}lv_point_t ${name}[${pts.length}] = {`);
    for (const p of pts) L.push(`${indent}    ${ptExpr(p)},`);
    L.push(`${indent}};`);
  };
  const pushStrokeDsc = () => {
    L.push(`    lv_draw_line_dsc_t stroke;`);
    L.push(`    lv_draw_line_dsc_init(&stroke);`);
    L.push(`    stroke.color = lv_color_hex(${hexToLvColor(w.borderColor)});`);
    L.push(`    stroke.width = ${strokeW};`);
    L.push(`    stroke.opa = (lv_opa_t)${strokeOpa};`);
    L.push(`    stroke.round_start = 1;`);
    L.push(`    stroke.round_end = 1;`);
  };
  const pushSegments = (pts: NormPoint[], closed: boolean) => {
    pushPoints('pts', pts, '    ');
    L.push(`    for(uint16_t i = 0; i + 1 < ${pts.length}; i++) {`);
    L.push(`        lv_draw_line(draw_ctx, &stroke, &pts[i], &pts[i + 1]);`);
    L.push(`    }`);
    if (closed) L.push(`    lv_draw_line(draw_ctx, &stroke, &pts[${pts.length - 1}], &pts[0]);`);
  };

  L.push(`static void ${cb}(lv_event_t * e)`);
  L.push(`{`);
  L.push(`    lv_obj_t * obj = lv_event_get_target(e);`);
  L.push(`    lv_draw_ctx_t * draw_ctx = lv_event_get_draw_ctx(e);`);
  L.push(`    lv_area_t c = obj->coords;`);
  L.push(`    lv_coord_t w = lv_area_get_width(&c);`);
  L.push(`    lv_coord_t h = lv_area_get_height(&c);`);
  L.push(`    (void)obj; (void)w; (void)h;`);

  if (g.kind === 'polygon') {
    if (w.bgOpacity > 0 && fillOpa > 0) {
      L.push(`    {`);
      L.push(`        lv_draw_rect_dsc_t fill;`);
      L.push(`        lv_draw_rect_dsc_init(&fill);`);
      L.push(`        fill.bg_color = lv_color_hex(${hexToLvColor(w.bgColor)});`);
      L.push(`        fill.bg_opa = (lv_opa_t)${fillOpa};`);
      if (g.points.length <= 8 && isConvexPolygon(g.points)) {
        // 低顶点凸多边形：单次 lv_draw_polygon（同时激活的边掩码 ≤ 8 个，远低于 LVGL 的 16 槽上限）
        pushPoints('pts', g.points, '        ');
        L.push(`        lv_draw_polygon(draw_ctx, &fill, pts, ${g.points.length});`);
      } else {
        // 凹多边形或顶点较多的凸多边形（如 32 段椭圆）：耳切法剖分为三角形后逐个填充
        const tris = triangulatePolygon(g.points);
        if (tris.length > 0) {
          const flat: NormPoint[] = [];
          for (const t of tris) flat.push(t[0], t[1], t[2]);
          pushPoints('tris', flat, '        ');
          L.push(`        /* 三角剖分：${tris.length} 个三角形（lv_draw_polygon 仅支持凸多边形，且同时激活的掩码上限为 15） */`);
          L.push(`        for(uint16_t ti = 0; ti + 2 < ${flat.length}; ti += 3) {`);
          L.push(`            lv_draw_polygon(draw_ctx, &fill, &tris[ti], 3);`);
          L.push(`        }`);
        } else {
          // 退化 / 自交到无法剖分：不填充，仅保留描边，避免错误填充
          pushPoints('pts', g.points, '        ');
          L.push(`        (void)pts;`);
        }
      }
      L.push(`    }`);
    }
    if (w.borderWidth > 0 && strokeOpa > 0) {
      pushStrokeDsc();
      L.push(`    {`);
      pushSegments(g.points, true);
      L.push(`    }`);
    }
  } else if (g.kind === 'line') {
    if (w.borderWidth > 0 && strokeOpa > 0) {
      pushStrokeDsc();
      L.push(`    {`);
      pushSegments(g.points, false);
      L.push(`    }`);
    }
  } else if (g.kind === 'arrow') {
    if (w.borderWidth > 0 && strokeOpa > 0) {
      pushStrokeDsc();
      L.push(`    {`);
      pushPoints('shaft', g.points, '        ');
      L.push(`        lv_draw_line(draw_ctx, &stroke, &shaft[0], &shaft[1]);`);
      L.push(`    }`);
    }
    if (g.head && w.bgOpacity > 0 && fillOpa > 0) {
      L.push(`    {`);
      L.push(`        lv_draw_rect_dsc_t head;`);
      L.push(`        lv_draw_rect_dsc_init(&head);`);
      L.push(`        head.bg_color = lv_color_hex(${hexToLvColor(w.bgColor)});`);
      L.push(`        head.bg_opa = (lv_opa_t)${fillOpa};`);
      pushPoints('hpts', g.head, '        ');
      L.push(`        lv_draw_polygon(draw_ctx, &head, hpts, ${g.head.length});`);
      L.push(`    }`);
    }
  }
  L.push(`}`);
  return L.join('\n');
}

function genWidget(cg: WidgetGen, ctx: GenContext): { staticLines: string[]; lines: string[] } {
  const w = cg.widget;
  const o = cg.cName;
  const staticLines: string[] = [];
  const L: string[] = [];
  // 自动布局子控件：父对象改为布局容器，位置交给 LVGL Flex / Grid
  const lp = ctx.layoutParent.get(w.id);
  const parent = lp ? lp.parent.cName : 'scr';
  const pos = !lp
    ? `lv_obj_set_pos(o, ${Math.round(w.x)}, ${Math.round(w.y)});`
    : lp.mode === 'grid'
      ? `lv_obj_set_grid_cell(o, LV_GRID_ALIGN_START, ${lp.col}, 1, LV_GRID_ALIGN_START, ${lp.row}, 1);`
      : `/* 位置由父容器 ${lp.parent.widget.name} 的 Flex 布局管理 */`;
  const size = `lv_obj_set_size(o, ${Math.max(1, Math.round(w.w))}, ${Math.max(1, Math.round(w.h))});`;

  switch (w.type) {
    case 'panel': {
      L.push(`${o} = lv_obj_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_obj_clear_flag(o, LV_OBJ_FLAG_SCROLLABLE);`);
      L.push(`    lv_obj_set_style_pad_all(o, 0, 0);`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      if (w.layout && w.layout.type !== 'none') {
        if (w.layout.type === 'grid') staticLines.push(...gridDscLines(cg, ctx));
        for (const s of layoutLines(cg)) L.push('    ' + s);
      }
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'label': {
      L.push(`${o} = lv_label_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_label_set_long_mode(o, LV_LABEL_LONG_WRAP);`);
      L.push(`    lv_label_set_text(o, ${cString(w.text || '')});`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      L.push(`    lv_obj_set_style_text_align(o, ${alignMacro(w.textAlign)}, 0);`);
      for (const s of fontStyleLines(cg, ctx, 'o')) L.push('    ' + s);
      if (w.bgOpacity > 0 || w.borderWidth > 0 || w.shadowEnabled) {
        L.push(`    lv_obj_set_style_radius(o, ${Math.round(w.radius)}, 0);`);
        if (w.bgOpacity > 0) {
          L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(w.bgColor)}), 0);`);
          L.push(`    lv_obj_set_style_bg_opa(o, (lv_opa_t)${percentToOpa(w.bgOpacity)}, 0);`);
        }
        if (w.borderWidth > 0) {
          L.push(`    lv_obj_set_style_border_width(o, ${Math.round(w.borderWidth)}, 0);`);
          L.push(`    lv_obj_set_style_border_color(o, lv_color_hex(${hexToLvColor(w.borderColor)}), 0);`);
        }
      }
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'button': {
      L.push(`${o} = lv_btn_create(${parent});`);
      L.push(`${cg.labelCName} = lv_label_create(${o});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    lv_obj_t * lbl = ${cg.labelCName};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_obj_set_style_pad_all(o, 0, 0);`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(w.bgColor)}), LV_STATE_PRESSED);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_STATE_PRESSED);`);
      L.push(`    lv_label_set_long_mode(lbl, LV_LABEL_LONG_CLIP);`);
      L.push(`    lv_label_set_text(lbl, ${cString(w.text || '')});`);
      L.push(`    lv_obj_set_width(lbl, ${Math.max(8, Math.round(w.w) - 12)});`);
      L.push(`    lv_obj_set_style_text_color(lbl, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      L.push(`    lv_obj_set_style_text_align(lbl, ${alignMacro(w.textAlign)}, 0);`);
      for (const s of fontStyleLines(cg, ctx, 'lbl')) L.push('    ' + s);
      L.push(`    lv_obj_align(lbl, LV_ALIGN_CENTER, 0, 0);`);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'image': {
      const sym = w.imageAssetId ? ctx.imageSymbols.get(w.imageAssetId) : undefined;
      const asset = ctx.project.assets.find((a) => a.id === w.imageAssetId);
      if (sym && asset) {
        const aw = Math.max(1, asset.width || 64);
        const ah = Math.max(1, asset.height || 64);
        const zoomW = Math.round((w.w / aw) * 256);
        const zoomH = Math.round((w.h / ah) * 256);
        const zoom = Math.max(1, Math.min(65535, Math.abs(zoomW - zoomH) > 8 ? Math.round((zoomW + zoomH) / 2) : zoomW));
        L.push(`${o} = lv_img_create(${parent});`);
        L.push(`{`);
        L.push(`    lv_obj_t * o = ${o};`);
        L.push(`    lv_img_set_src(o, &${sym});`);
        L.push(`    ${pos}`);
        if (zoom !== 256) {
          L.push(`    lv_img_set_size_mode(o, LV_IMG_SIZE_MODE_VIRTUAL);`);
          L.push(`    lv_img_set_pivot(o, 0, 0);`);
          L.push(`    lv_img_set_zoom(o, ${zoom});`);
        }
        L.push(`    ${size}`);
        if (w.radius > 0) L.push(`    lv_obj_set_style_radius(o, ${Math.round(w.radius)}, 0);`);
        for (const s of commonOpacityLines(w)) L.push('    ' + s);
        for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
        L.push(`}`);
      } else {
        L.push(`${o} = lv_label_create(${parent});`);
        L.push(`{`);
        L.push(`    lv_obj_t * o = ${o};`);
        L.push(`    ${pos}`);
        L.push(`    ${size}`);
        L.push(`    lv_label_set_text(o, "未选择图片");`);
        L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(0x64748B), 0);`);
        L.push(`    lv_obj_set_style_text_align(o, LV_TEXT_ALIGN_CENTER, 0);`);
        L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(0x1E293B), 0);`);
        L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);`);
        L.push(`    lv_obj_set_style_radius(o, 6, 0);`);
        for (const s of commonOpacityLines(w)) L.push('    ' + s);
        L.push(`}`);
      }
      break;
    }
    case 'switch': {
      const track = w.trackColor || '#22344D';
      const accent = w.color || '#3B82F6';
      const knob = w.knobColor || '#F8FAFC';
      L.push(`${o} = lv_switch_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(track)}), LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(track)}), LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(accent)}), LV_PART_INDICATOR | LV_STATE_CHECKED);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(knob)}), LV_PART_KNOB);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_PART_KNOB);`);
      if (w.checked) L.push(`    lv_obj_add_state(o, LV_STATE_CHECKED);`);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'slider': {
      const track = w.trackColor || '#22344D';
      const accent = w.color || '#3B82F6';
      const knob = w.knobColor || '#F8FAFC';
      L.push(`${o} = lv_slider_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_slider_set_range(o, ${cInt(w.min ?? 0)}, ${cInt(w.max ?? 100)});`);
      L.push(`    lv_slider_set_value(o, ${cInt(w.value ?? 0)}, LV_ANIM_OFF);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(track)}), LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(accent)}), LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(knob)}), LV_PART_KNOB);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_PART_KNOB);`);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'bar': {
      const track = w.trackColor || '#22344D';
      const accent = w.color || '#3B82F6';
      L.push(`${o} = lv_bar_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_bar_set_range(o, ${cInt(w.min ?? 0)}, ${cInt(w.max ?? 100)});`);
      L.push(`    lv_bar_set_value(o, ${cInt(w.value ?? 0)}, LV_ANIM_OFF);`);
      L.push(`    lv_obj_set_style_radius(o, ${Math.round(w.radius)}, LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_radius(o, ${Math.round(w.radius)}, LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(track)}), LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(accent)}), LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_PART_INDICATOR);`);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'arc': {
      const track = w.trackColor || '#22344D';
      const accent = w.color || '#3B82F6';
      L.push(`${o} = lv_arc_create(${parent});`);
      if (w.showValue && cg.valueLabelCName) L.push(`${cg.valueLabelCName} = lv_label_create(${o});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_obj_clear_flag(o, LV_OBJ_FLAG_CLICKABLE);`);
      L.push(`    lv_arc_set_range(o, ${cInt(w.min ?? 0)}, ${cInt(w.max ?? 100)});`);
      L.push(`    lv_arc_set_value(o, ${cInt(w.value ?? 0)});`);
      L.push(`    lv_obj_set_style_arc_width(o, ${Math.max(1, Math.round(w.thickness || 12))}, LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_arc_width(o, ${Math.max(1, Math.round(w.thickness || 12))}, LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_arc_color(o, lv_color_hex(${hexToLvColor(track)}), LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_arc_color(o, lv_color_hex(${hexToLvColor(accent)}), LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_arc_rounded(o, true, LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_arc_rounded(o, true, LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_TRANSP, LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_border_width(o, 0, LV_PART_MAIN);`);
      if (w.showValue && cg.valueLabelCName) {
        L.push(`    lv_obj_t * val = ${cg.valueLabelCName};`);
        L.push(`    lv_label_set_text_fmt(val, "%d", (int)${cInt(w.value ?? 0)});`);
        L.push(`    lv_obj_set_style_text_color(val, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
        L.push(`    lv_obj_set_style_text_align(val, LV_TEXT_ALIGN_CENTER, 0);`);
        for (const s of fontStyleLines(cg, ctx, 'val')) L.push('    ' + s);
        L.push(`    lv_obj_center(val);`);
      }
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'led': {
      const on = w.on !== false;
      const color = on ? (w.color || '#22C55E') : (w.offColor || '#475569');
      L.push(`${o} = lv_obj_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_obj_clear_flag(o, LV_OBJ_FLAG_SCROLLABLE | LV_OBJ_FLAG_CLICKABLE);`);
      L.push(`    lv_obj_set_style_radius(o, LV_RADIUS_CIRCLE, 0);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(color)}), 0);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);`);
      L.push(`    lv_obj_set_style_border_width(o, 0, 0);`);
      if (on) {
        L.push(`    lv_obj_set_style_shadow_width(o, 14, 0);`);
        L.push(`    lv_obj_set_style_shadow_color(o, lv_color_hex(${hexToLvColor(color)}), 0);`);
        L.push(`    lv_obj_set_style_shadow_opa(o, (lv_opa_t)150, 0);`);
      }
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'value': {
      const initial = formatWithUnit(Number(w.value ?? 0), w.decimals ?? 0, w.unit);
      L.push(`${o} = lv_label_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_label_set_long_mode(o, LV_LABEL_LONG_CLIP);`);
      L.push(`    lv_label_set_text(o, ${cString(initial)});`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      L.push(`    lv_obj_set_style_text_align(o, ${alignMacro(w.textAlign)}, 0);`);
      for (const s of fontStyleLines(cg, ctx, 'o')) L.push('    ' + s);
      if (w.bgOpacity > 0) {
        L.push(`    lv_obj_set_style_radius(o, ${Math.round(w.radius)}, 0);`);
        L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(w.bgColor)}), 0);`);
        L.push(`    lv_obj_set_style_bg_opa(o, (lv_opa_t)${percentToOpa(w.bgOpacity)}, 0);`);
      }
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'dropdown': {
      const opts = (w.options && w.options.length ? w.options : ['选项 1']).join('\n');
      L.push(`${o} = lv_dropdown_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_dropdown_set_options(o, ${cString(opts)});`);
      L.push(`    lv_dropdown_set_selected(o, ${Math.max(0, Math.min((w.options?.length ?? 1) - 1, w.selectedIndex ?? 0))});`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_pad_left(o, 10, 0);`);
      L.push(`    lv_obj_set_style_pad_right(o, 10, 0);`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      for (const s of fontStyleLines(cg, ctx, 'o')) L.push('    ' + s);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'checkbox': {
      const accent = w.color || '#3B82F6';
      L.push(`${o} = lv_checkbox_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_checkbox_set_text(o, ${cString(w.text || '')});`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      for (const s of fontStyleLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(0x0F1A2B), LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_border_color(o, lv_color_hex(0x334155), LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_border_width(o, 1, LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_radius(o, 4, LV_PART_INDICATOR);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(accent)}), LV_PART_INDICATOR | LV_STATE_CHECKED);`);
      if (w.checked) L.push(`    lv_obj_add_state(o, LV_STATE_CHECKED);`);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'chart': {
      const rawPoints = w.chartPoints && w.chartPoints.length ? w.chartPoints : [0, 0];
      const count = Math.max(2, rawPoints.length);
      const points = [...rawPoints];
      while (points.length < count) points.push(points[points.length - 1] ?? 0);
      const accent = w.color || '#38BDF8';
      L.push(`${o} = lv_chart_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_chart_set_type(o, LV_CHART_TYPE_LINE);`);
      L.push(`    lv_chart_set_point_count(o, ${count});`);
      L.push(`    lv_chart_set_range(o, LV_CHART_AXIS_PRIMARY_Y, ${cInt(w.chartMin ?? 0)}, ${cInt(w.chartMax ?? 100)});`);
      L.push(`    lv_chart_set_div_line_count(o, 4, 5);`);
      L.push(`    lv_chart_set_update_mode(o, LV_CHART_UPDATE_MODE_SHIFT);`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_pad_all(o, 6, 0);`);
      L.push(`    lv_obj_set_style_line_color(o, lv_color_hex(${hexToLvColor(w.gridColor || '#24364D')}), LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_line_opa(o, LV_OPA_50, LV_PART_MAIN);`);
      L.push(`    lv_obj_set_style_line_width(o, 1, LV_PART_MAIN);`);
      L.push(`    lv_chart_series_t * ser = lv_chart_add_series(o, lv_color_hex(${hexToLvColor(accent)}), LV_CHART_AXIS_PRIMARY_Y);`);
      L.push(`    lv_obj_set_style_line_width(o, 2, LV_PART_ITEMS);`);
      L.push(`    lv_obj_set_style_size(o, ${w.showPoints ? 4 : 0}, LV_PART_ITEMS);`);
      for (const p of points) L.push(`    lv_chart_set_next_value(o, ser, (lv_coord_t)${cInt(p)});`);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'textarea': {
      L.push(`${o} = lv_textarea_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_textarea_set_one_line(o, true);`);
      L.push(`    lv_textarea_set_placeholder_text(o, ${cString(w.placeholder || '')});`);
      L.push(`    lv_textarea_set_max_length(o, ${Math.max(1, w.maxLength ?? 32)});`);
      L.push(`    lv_textarea_set_text(o, ${cString(w.text || '')});`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_pad_left(o, 10, 0);`);
      L.push(`    lv_obj_set_style_pad_right(o, 10, 0);`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(0x64748B), LV_PART_TEXTAREA_PLACEHOLDER);`);
      L.push(`    lv_obj_set_style_text_align(o, ${alignMacro(w.textAlign)}, 0);`);
      for (const s of fontStyleLines(cg, ctx, 'o')) L.push('    ' + s);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'keypad': {
      const targetWg = w.targetId ? ctx.widgetById.get(w.targetId) : undefined;
      const targetPtr = targetWg && targetWg.widget.type === 'textarea' ? targetWg.cName : 'NULL';
      staticLines.push(keypadCallback(cg, ctx));
      L.push(`${o} = lv_obj_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_obj_clear_flag(o, LV_OBJ_FLAG_SCROLLABLE);`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_pad_all(o, 6, 0);`);
      const pad = 6, gap = 6;
      const cellW = Math.max(8, Math.floor((w.w - pad * 2 - gap * 2) / 3));
      const cellH = Math.max(8, Math.floor((w.h - pad * 2 - gap * 3) / 4));
      const keyColor = w.keyColor || '#22344D';
      const accent = w.color || '#3B82F6';
      const labelFontSize = widgetFontSize(w);
      void labelFontSize;
      KEY_ROWS.forEach((row, r) => {
        row.forEach((key, c) => {
          const px = pad + c * (cellW + gap);
          const py = pad + r * (cellH + gap);
          const isDel = key === '⌫';
          L.push(`    {`);
          L.push(`        lv_obj_t * k = lv_btn_create(o);`);
          L.push(`        lv_obj_set_pos(k, ${px}, ${py});`);
          L.push(`        lv_obj_set_size(k, ${cellW}, ${cellH});`);
          L.push(`        lv_obj_set_style_radius(k, 8, 0);`);
          L.push(`        lv_obj_set_style_bg_color(k, lv_color_hex(${hexToLvColor(isDel ? accent : keyColor)}), 0);`);
          L.push(`        lv_obj_set_style_bg_opa(k, LV_OPA_COVER, 0);`);
          L.push(`        lv_obj_set_style_border_width(k, 0, 0);`);
          L.push(`        lv_obj_set_style_shadow_width(k, 0, 0);`);
          L.push(`        lv_obj_set_style_pad_all(k, 0, 0);`);
          L.push(`        lv_obj_t * kl = lv_label_create(k);`);
          L.push(`        lv_label_set_text(kl, ${cString(isDel ? '退格' : key)});`);
          L.push(`        lv_obj_set_style_text_color(kl, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
          for (const s of fontStyleLines(cg, ctx, 'kl')) L.push('        ' + s);
          L.push(`        lv_obj_center(kl);`);
          L.push(`        lv_obj_add_event_cb(k, ui_kp_${cg.uid}_cb, LV_EVENT_CLICKED, (void *)${cString(isDel ? '⌫' : key)});`);
          L.push(`    }`);
        });
      });
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'table': {
      const rows = Math.max(1, Math.min(64, Math.round(w.rows ?? w.tableData?.length ?? 2)));
      const cols = Math.max(1, Math.min(16, Math.round(w.cols ?? w.tableData?.[0]?.length ?? 2)));
      const data = w.tableData ?? [];
      L.push(`${o} = lv_table_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_table_set_col_cnt(o, ${cols});`);
      L.push(`    lv_table_set_row_cnt(o, ${rows});`);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const cell = data[r]?.[c];
          if (cell !== undefined && cell !== '') L.push(`    lv_table_set_cell_value(o, ${r}, ${c}, ${cString(cell)});`);
        }
      }
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_pad_all(o, 4, 0);`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), LV_PART_ITEMS);`);
      if (w.fontFamily !== 'default') {
        const use = ctx.fontByKey.get(`${w.fontFamily}:${widgetFontSize(w)}`);
        if (use) L.push(`    lv_obj_set_style_text_font(o, &${use.symbol}, LV_PART_ITEMS);`);
      }
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'calendar': {
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(w.selectedDate || '');
      const year = m ? Number(m[1]) : 2026;
      const month = m ? Math.max(1, Math.min(12, Number(m[2]))) : 1;
      const day = m ? Math.max(1, Math.min(31, Number(m[3]))) : 1;
      L.push(`${o} = lv_calendar_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_calendar_set_today_date(o, ${year}, ${month}, ${day});`);
      L.push(`    lv_calendar_set_showed_date(o, ${year}, ${month});`);
      L.push(`    lv_calendar_header_arrow_create(o);`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_pad_all(o, 4, 0);`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      for (const s of fontStyleLines(cg, ctx, 'o')) L.push('    ' + s);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'qrcode': {
      const side = Math.max(21, Math.min(320, Math.round(Math.min(w.w, w.h))));
      const text = w.text || '';
      const byteLen = new TextEncoder().encode(text).length;
      const dark = hexToLvColor(w.textColor || '#0f172a');
      const light = hexToLvColor(w.bgOpacity > 0 ? (w.bgColor || '#ffffff') : '#ffffff');
      L.push(`${o} = lv_qrcode_create(${parent}, ${side}, lv_color_hex(${dark}), lv_color_hex(${light}));`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    lv_obj_set_size(o, ${side}, ${side});`);
      if (text) L.push(`    lv_qrcode_update(o, ${cString(text)}, ${byteLen});`);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'roller': {
      const opts = (w.options && w.options.length ? w.options : ['选项 1']).join('\n');
      const idx = Math.max(0, Math.min((w.options?.length ?? 1) - 1, w.selectedIndex ?? 0));
      const rowH = Math.max(14, widgetFontSize(w) + 10);
      const visibleRows = Math.max(1, Math.min(6, Math.round(w.h / rowH)));
      const accent = w.color || '#3B82F6';
      L.push(`${o} = lv_roller_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_roller_set_options(o, ${cString(opts)}, LV_ROLLER_MODE_NORMAL);`);
      L.push(`    lv_roller_set_visible_row_count(o, ${visibleRows});`);
      L.push(`    lv_roller_set_selected(o, ${idx}, LV_ANIM_OFF);`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      L.push(`    lv_obj_set_style_text_align(o, LV_TEXT_ALIGN_CENTER, 0);`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(0xFFFFFF), LV_PART_SELECTED);`);
      L.push(`    lv_obj_set_style_bg_color(o, lv_color_hex(${hexToLvColor(accent)}), LV_PART_SELECTED);`);
      L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, LV_PART_SELECTED);`);
      L.push(`    lv_obj_set_style_border_width(o, 0, LV_PART_SELECTED);`);
      for (const s of fontStyleLines(cg, ctx, 'o')) L.push('    ' + s);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'list': {
      const items = w.options && w.options.length ? w.options : ['项目 1'];
      const sel = Math.max(0, Math.min(items.length - 1, w.selectedIndex ?? 0));
      const accent = w.color || '#3B82F6';
      L.push(`${o} = lv_list_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_pad_all(o, 6, 0);`);
      L.push(`    lv_obj_set_style_pad_row(o, 4, 0);`);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      for (const s of fontStyleLines(cg, ctx, 'o')) L.push('    ' + s);
      items.forEach((item, i) => {
        if (i === sel) {
          L.push(`    { lv_obj_t * b = lv_list_add_btn(o, NULL, ${cString(item)}); lv_obj_set_style_bg_color(b, lv_color_hex(${hexToLvColor(accent)}), 0); lv_obj_set_style_bg_opa(b, LV_OPA_COVER, 0); }`);
        } else {
          L.push(`    { lv_obj_t * b = lv_list_add_btn(o, NULL, ${cString(item)}); lv_obj_set_style_bg_opa(b, LV_OPA_TRANSP, 0); }`);
        }
      });
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'shape': {
      const kind = shapeKindOf(w);
      L.push(`${o} = lv_obj_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_obj_clear_flag(o, LV_OBJ_FLAG_SCROLLABLE);`);
      if (kind === 'rect' || kind === 'roundRect') {
        // 矩形 / 圆角矩形：直接使用 LVGL 对象样式（支持圆角与阴影）
        const radius = kind === 'roundRect' ? Math.max(0, Math.round(w.radius || 12)) : 0;
        for (const s of boxStyleLines({ ...w, radius })) L.push('    ' + s);
        for (const s of commonOpacityLines(w)) L.push('    ' + s);
        for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      } else {
        // 其余图形：透明对象 + LV_EVENT_DRAW_MAIN 矢量绘制回调（不占绘制缓冲）
        const cb = `ui_shape_${cg.uid}_draw_cb`;
        staticLines.push(shapeDrawCallback(cg, cb));
        L.push(`    lv_obj_set_style_bg_opa(o, LV_OPA_TRANSP, 0);`);
        L.push(`    lv_obj_set_style_border_width(o, 0, 0);`);
        L.push(`    lv_obj_set_style_pad_all(o, 0, 0);`);
        L.push(`    lv_obj_set_style_radius(o, 0, 0);`);
        L.push(`    lv_obj_add_event_cb(o, ${cb}, LV_EVENT_DRAW_MAIN, NULL);`);
        // 透明度已写入绘制样式（不再设置对象 opa，避免重复叠加）
        if (!w.visible) L.push(`    lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN);`);
        for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      }
      L.push(`}`);
      break;
    }
    case 'menu': {
      // 多级菜单：每个层级对应一个 lv_menu_page（title 显示在主区域顶部标题栏）：
      // 有子项的条目 → lv_menu_set_load_page_event 点击加载子页面；叶子条目 → ui_events_bind 执行动作。
      const emitPage = (entries: MenuEntry[], title: string, varName: string): void => {
        L.push(`    lv_obj_t * ${varName} = lv_menu_page_create(o, ${title ? cString(title) : 'NULL'});`);
        entries.forEach((entry, idx) => {
          L.push(`    {`);
          L.push(`        lv_obj_t * cont = lv_menu_cont_create(${varName});`);
          L.push(`        lv_obj_set_width(cont, LV_PCT(100));`);
          L.push(`        lv_obj_clear_flag(cont, LV_OBJ_FLAG_SCROLLABLE);`);
          L.push(`        lv_obj_t * lbl = lv_label_create(cont);`);
          L.push(`        lv_label_set_text(lbl, ${cString(entry.label || '')});`);
          L.push(`        lv_obj_set_flex_grow(lbl, 1);`);
          if (hasMenuChildren(entry)) {
            // 右侧箭头使用 ASCII '>'（随控件字体渲染；内置 Montserrat 与导出自定义字体均包含 ASCII）
            L.push(`        lv_obj_t * arrow = lv_label_create(cont);`);
            L.push(`        lv_label_set_text(arrow, ">");`);
            const childVar = `${varName}_${idx}`;
            emitPage(entry.children ?? [], entry.label, childVar);
            L.push(`        lv_menu_set_load_page_event(o, cont, ${childVar});`);
          } else {
            L.push(`        lv_obj_add_flag(cont, LV_OBJ_FLAG_CLICKABLE);`);
            const evId = ctx.menuEventIds.get(`${w.id}:${entry.id}`);
            if (evId !== undefined) L.push(`        ui_events_bind(cont, LV_EVENT_CLICKED, ${evId});`);
          }
          L.push(`    }`);
        });
      };
      const rootVar = `ui_menu_pg_${cg.uid}`;
      L.push(`${o} = lv_menu_create(${parent});`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_obj_set_style_pad_all(o, 0, 0);`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      L.push(`    lv_obj_set_style_text_color(o, lv_color_hex(${hexToLvColor(w.textColor)}), 0);`);
      for (const s of fontStyleLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`    lv_menu_set_mode_header(o, LV_MENU_HEADER_TOP_FIXED);`);
      L.push(`    lv_menu_set_mode_root_back_btn(o, ${w.menuRootBack ? 'LV_MENU_ROOT_BACK_BTN_ENABLED' : 'LV_MENU_ROOT_BACK_BTN_DISABLED'});`);
      emitPage(w.menuEntries ?? [], w.menuTitle ?? '', rootVar);
      L.push(`    lv_menu_set_page(o, ${rootVar});`);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    default:
      L.push(`/* 未知控件类型: ${String((w as Widget).type)} */`);
  }
  return { staticLines, lines: L };
}

export function generatePages(ctx: GenContext): Map<string, string> {
  const result = new Map<string, string>();
  for (const pg of ctx.pages) {
    // 启用自动布局的容器必须先创建（作为子控件的父对象），其余控件保持原有叠放顺序
    const rawWgs = ctx.widgets.filter((w) => w.page.page.id === pg.page.id);
    const isLayoutContainer = (wg: WidgetGen) => wg.widget.type === 'panel' && !!wg.widget.layout && wg.widget.layout.type !== 'none';
    const wgs = [...rawWgs.filter(isLayoutContainer), ...rawWgs.filter((wg) => !isLayoutContainer(wg))];
    const statics: string[] = [];
    const body: string[] = [];
    for (const cg of wgs) {
      const { staticLines, lines } = genWidget(cg, ctx);
      statics.push(...staticLines);
      body.push(...lines);
    }
    // 生成该页面控件的全局指针定义
    const globals: string[] = [];
    for (const cg of wgs) {
      globals.push(`lv_obj_t * ${cg.cName} = NULL;`);
      if (cg.labelCName) globals.push(`lv_obj_t * ${cg.labelCName} = NULL;`);
      if (cg.valueLabelCName) globals.push(`lv_obj_t * ${cg.valueLabelCName} = NULL;`);
    }
    const content = `/**
 * @file ${pg.fileName.split('/').pop()}
 * @brief 页面「${pg.page.name}」—— 由 TouchUI Studio 自动生成，请勿手动修改本文件。
 */
#include "../ui.h"

${globals.join('\n')}

${statics.length ? statics.join('\n\n') + '\n\n' : ''}lv_obj_t * ${pg.funcName}(void)
{
    lv_obj_t * scr = lv_obj_create(NULL);
    lv_obj_clear_flag(scr, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_bg_color(scr, lv_color_hex(${hexToLvColor(pg.page.background)}), 0);
    lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);
    lv_obj_set_style_pad_all(scr, 0, 0);
    lv_obj_set_style_border_width(scr, 0, 0);

${body.join('\n')}

    return scr;
}
`;
    result.set(pg.fileName, content);
  }
  return result;
}
