import type { Widget } from '../../types';
import { formatWithUnit } from '../runtime';
import type { GenContext, WidgetGen } from './context';
import { widgetFontSize } from './context';
import { bindingAttachSupported, bindingSupported } from './variables';
import { cInt, cString, hexToLvColor, percentToOpa } from './util';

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

function genWidget(cg: WidgetGen, ctx: GenContext): { staticLines: string[]; lines: string[] } {
  const w = cg.widget;
  const o = cg.cName;
  const staticLines: string[] = [];
  const L: string[] = [];
  const pos = `lv_obj_set_pos(o, ${Math.round(w.x)}, ${Math.round(w.y)});`;
  const size = `lv_obj_set_size(o, ${Math.max(1, Math.round(w.w))}, ${Math.max(1, Math.round(w.h))});`;

  switch (w.type) {
    case 'panel': {
      L.push(`${o} = lv_obj_create(scr);`);
      L.push(`{`);
      L.push(`    lv_obj_t * o = ${o};`);
      L.push(`    ${pos}`);
      L.push(`    ${size}`);
      L.push(`    lv_obj_clear_flag(o, LV_OBJ_FLAG_SCROLLABLE);`);
      L.push(`    lv_obj_set_style_pad_all(o, 0, 0);`);
      for (const s of boxStyleLines(w)) L.push('    ' + s);
      for (const s of commonOpacityLines(w)) L.push('    ' + s);
      for (const s of bindLines(cg, ctx, 'o')) L.push('    ' + s);
      L.push(`}`);
      break;
    }
    case 'label': {
      L.push(`${o} = lv_label_create(scr);`);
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
      L.push(`${o} = lv_btn_create(scr);`);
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
        L.push(`${o} = lv_img_create(scr);`);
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
        L.push(`${o} = lv_label_create(scr);`);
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
      L.push(`${o} = lv_switch_create(scr);`);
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
      L.push(`${o} = lv_slider_create(scr);`);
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
      L.push(`${o} = lv_bar_create(scr);`);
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
      L.push(`${o} = lv_arc_create(scr);`);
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
      L.push(`${o} = lv_obj_create(scr);`);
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
      L.push(`${o} = lv_label_create(scr);`);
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
      L.push(`${o} = lv_dropdown_create(scr);`);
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
      L.push(`${o} = lv_checkbox_create(scr);`);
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
      L.push(`${o} = lv_chart_create(scr);`);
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
      L.push(`${o} = lv_textarea_create(scr);`);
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
      L.push(`${o} = lv_obj_create(scr);`);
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
    default:
      L.push(`/* 未知控件类型: ${String((w as Widget).type)} */`);
  }
  return { staticLines, lines: L };
}

export function generatePages(ctx: GenContext): Map<string, string> {
  const result = new Map<string, string>();
  for (const pg of ctx.pages) {
    const wgs = ctx.widgets.filter((w) => w.page.page.id === pg.page.id);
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
