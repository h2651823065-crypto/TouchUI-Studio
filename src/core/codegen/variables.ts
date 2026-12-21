import type { Widget } from '../../types';
import type { GenContext, VarGen, WidgetGen } from './context';
import { cBool, cFloat, cInt, cString, cString as cstr, hexToLvColor, percentToOpa } from './util';

export function bindingSupported(w: Widget): boolean {
  return ['label', 'button', 'value', 'slider', 'bar', 'arc', 'switch', 'checkbox', 'led', 'dropdown', 'roller', 'textarea', 'chart'].includes(w.type);
}

export function bindingAttachSupported(w: Widget, vg: VarGen | undefined): boolean {
  if (!w.binding || w.binding.mode !== 'twoWay' || !vg) return false;
  if (w.type === 'slider' || w.type === 'bar' || w.type === 'arc' || w.type === 'switch' || w.type === 'checkbox' || w.type === 'dropdown' || w.type === 'roller') return true;
  if (w.type === 'textarea') return vg.variable.type === 'string';
  return false;
}

function textTarget(wg: WidgetGen): string {
  if (wg.widget.type === 'button' && wg.labelCName) return wg.labelCName;
  return wg.cName;
}

export function valueFormatSpec(vg: VarGen, decimals: number, unit?: string): { fmt: string; arg: string } {
  const d = Math.max(0, Math.min(6, decimals));
  const t = vg.variable.type;
  const suffix = (unit ? (/^[A-Za-z]/.test(unit) ? ` ${unit}` : unit) : '').replace(/%/g, '%%');
  if (t === 'int' || t === 'bool') {
    if (d > 0) return { fmt: `%.${d}f${suffix}`, arg: `(double)(${vg.cName})` };
    return { fmt: `%d${suffix}`, arg: `(int)(${vg.cName})` };
  }
  if (t === 'float') return { fmt: `%.${d}f${suffix}`, arg: `(double)(${vg.cName})` };
  return { fmt: `%s`, arg: vg.cName };
}

function pushLines(wg: WidgetGen, vg: VarGen, indent = '    '): string[] {
  const w = wg.widget;
  const o = wg.cName;
  const v = vg.cName;
  const t = vg.variable.type;
  switch (w.type) {
    case 'label':
    case 'button': {
      const target = textTarget(wg);
      if (t === 'string') return [`lv_label_set_text(${target}, ${v});`];
      const spec = valueFormatSpec(vg, w.decimals ?? 0, undefined);
      return [`lv_label_set_text_fmt(${target}, ${cString(spec.fmt)}, ${spec.arg});`];
    }
    case 'value': {
      const spec = valueFormatSpec(vg, w.decimals ?? 0, w.unit);
      return [`lv_label_set_text_fmt(${o}, ${cString(spec.fmt)}, ${spec.arg});`];
    }
    case 'slider': {
      const val = t === 'float' ? `UI_ROUND_INT(${v})` : t === 'bool' ? `(${v} ? 1 : 0)` : t === 'int' ? v : '0';
      return [`lv_slider_set_value(${o}, (int32_t)(${val}), LV_ANIM_OFF);`];
    }
    case 'bar': {
      const val = t === 'float' ? `UI_ROUND_INT(${v})` : t === 'bool' ? `(${v} ? 1 : 0)` : v;
      return [`lv_bar_set_value(${o}, (int32_t)(${val}), LV_ANIM_OFF);`];
    }
    case 'arc': {
      const val = t === 'float' ? `UI_ROUND_INT(${v})` : t === 'bool' ? `(${v} ? 1 : 0)` : v;
      const lines = [`lv_arc_set_value(${o}, (int32_t)(${val}));`];
      if (wg.widget.showValue && wg.valueLabelCName) {
        lines.push(`lv_label_set_text_fmt(${wg.valueLabelCName}, "%d", (int)(${val}));`);
      }
      return lines;
    }
    case 'switch':
    case 'checkbox': {
      const cond = truthyExpr(vg);
      return [`if(${cond}) { lv_obj_add_state(${o}, LV_STATE_CHECKED); } else { lv_obj_clear_state(${o}, LV_STATE_CHECKED); }`];
    }
    case 'led': {
      const cond = truthyExpr(vg);
      const on = hexToLvColor(w.color || '#22c55e');
      const off = hexToLvColor(w.offColor || '#475569');
      return [
        `if(${cond}) {`,
        `    lv_obj_set_style_bg_color(${o}, lv_color_hex(${on}), 0);`,
        `    lv_obj_set_style_shadow_width(${o}, 14, 0);`,
        `    lv_obj_set_style_shadow_color(${o}, lv_color_hex(${on}), 0);`,
        `    lv_obj_set_style_shadow_opa(${o}, (lv_opa_t)150, 0);`,
        `} else {`,
        `    lv_obj_set_style_bg_color(${o}, lv_color_hex(${off}), 0);`,
        `    lv_obj_set_style_shadow_width(${o}, 0, 0);`,
        `}`,
      ];
    }
    case 'dropdown': {
      const maxIdx = Math.max(0, (w.options?.length ?? 1) - 1);
      const raw = t === 'float' ? `(int32_t)(${v})` : t === 'bool' ? `(${v} ? 1 : 0)` : t === 'int' ? v : '0';
      return [`{ int32_t idx = (int32_t)(${raw}); if(idx < 0) idx = 0; if(idx > ${maxIdx}) idx = ${maxIdx}; lv_dropdown_set_selected(${o}, (uint16_t)idx); }`];
    }
    case 'roller': {
      const maxIdx = Math.max(0, (w.options?.length ?? 1) - 1);
      const raw = t === 'float' ? `(int32_t)(${v})` : t === 'bool' ? `(${v} ? 1 : 0)` : t === 'int' ? v : '0';
      return [`{ int32_t idx = (int32_t)(${raw}); if(idx < 0) idx = 0; if(idx > ${maxIdx}) idx = ${maxIdx}; lv_roller_set_selected(${o}, (uint16_t)idx, LV_ANIM_OFF); }`];
    }
    case 'textarea': {
      if (t === 'string') return [`if(strcmp(lv_textarea_get_text(${o}), ${v}) != 0) { lv_textarea_set_text(${o}, ${v}); }`];
      const spec = valueFormatSpec(vg, w.decimals ?? 0, undefined);
      return [
        `{ char buf[40]; lv_snprintf(buf, sizeof(buf), ${cString(spec.fmt)}, ${spec.arg}); if(strcmp(lv_textarea_get_text(${o}), buf) != 0) { lv_textarea_set_text(${o}, buf); } }`,
      ];
    }
    default:
      return [];
  }
}

function truthyExpr(vg: VarGen): string {
  const v = vg.cName;
  const t = vg.variable.type;
  if (t === 'bool') return v;
  if (t === 'int') return `((${v}) != 0)`;
  if (t === 'float') return `((${v}) != 0.0f)`;
  return `((${v})[0] != '\\0' && strcmp((${v}), "false") != 0 && strcmp((${v}), "0") != 0)`;
}

function readWidgetExpr(wg: WidgetGen, vg: VarGen): string {
  const w = wg.widget;
  const t = vg.variable.type;
  switch (w.type) {
    case 'slider':
      return `(int32_t)lv_slider_get_value(obj)`;
    case 'bar':
      return `(int32_t)lv_bar_get_value(obj)`;
    case 'arc':
      return `(int32_t)lv_arc_get_value(obj)`;
    case 'switch':
    case 'checkbox':
      return `(lv_obj_has_state(obj, LV_STATE_CHECKED) ? 1 : 0)`;
    case 'dropdown':
      return t === 'float' ? `(float)lv_dropdown_get_selected(obj)` : `(int32_t)lv_dropdown_get_selected(obj)`;
    case 'roller':
      return t === 'float' ? `(float)lv_roller_get_selected(obj)` : `(int32_t)lv_roller_get_selected(obj)`;
    case 'textarea':
      return `lv_textarea_get_text(obj)`;
    default:
      return '0';
  }
}

function toArg(expr: string, vg: VarGen): string {
  const t = vg.variable.type;
  const isBoolExpr = expr.includes('? 1 : 0');
  if (t === 'bool') return isBoolExpr ? `(${expr} != 0)` : (expr.includes('get_text') ? `(${expr}[0] != '\\0')` : `((${expr}) != 0)`);
  if (t === 'int') return `(int32_t)(${expr})`;
  if (t === 'float') return `(float)(${expr})`;
  return expr;
}

function callbackCondition(wg: WidgetGen, vg: VarGen): string {
  const w = wg.widget;
  const v = vg.cName;
  const t = vg.variable.type;
  switch (w.type) {
    case 'slider':
      return t === 'float' ? `((float)lv_slider_get_value(obj) != ${v})` : `((int32_t)lv_slider_get_value(obj) != (int32_t)(${v}))`;
    case 'bar':
      return t === 'float' ? `((float)lv_bar_get_value(obj) != ${v})` : `((int32_t)lv_bar_get_value(obj) != (int32_t)(${v}))`;
    case 'arc':
      return t === 'float' ? `((float)lv_arc_get_value(obj) != ${v})` : `((int32_t)lv_arc_get_value(obj) != (int32_t)(${v}))`;
    case 'switch':
    case 'checkbox':
      return `((lv_obj_has_state(obj, LV_STATE_CHECKED) ? 1 : 0) != ${truthyExpr(vg)})`;
    case 'dropdown':
      return `((int32_t)lv_dropdown_get_selected(obj) != (int32_t)(${v}))`;
    case 'roller':
      return `((int32_t)lv_roller_get_selected(obj) != (int32_t)(${v}))`;
    case 'textarea':
      return `(strcmp(lv_textarea_get_text(obj), ${v}) != 0)`;
    default:
      return 'false';
  }
}

export function generateVariablesH(ctx: GenContext): string {
  const globals: string[] = [];
  const setters: string[] = [];
  for (const vg of ctx.vars) {
    const v = vg.variable;
    if (v.type === 'string') {
      globals.push(`extern ${vg.cType} ${vg.cName}[UI_VAR_STR_MAX];`);
      setters.push(`void ${vg.setterName}(${vg.argType}value);`);
    } else {
      globals.push(`extern ${vg.cType} ${vg.cName};`);
      setters.push(`void ${vg.setterName}(${vg.argType} value);`);
    }
  }
  return `/**
 * @file ui_variables.h
 * @brief 全局变量与变量绑定接口（由 TouchUI Studio 自动生成）
 */
#ifndef UI_VARIABLES_H
#define UI_VARIABLES_H

#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

#define UI_VAR_STR_MAX 48

${globals.join('\n')}

void ui_variables_init(void);

/* 变量写入接口：更新变量并同步所有绑定控件 */
${setters.join('\n')}

/* 将所有变量当前值推送到已创建的绑定控件（页面创建后调用） */
void ui_bindings_sync(void);

#ifdef __cplusplus
}
#endif

#endif /* UI_VARIABLES_H */
`;
}

export function generateVariablesC(ctx: GenContext): string {
  const hasStringVar = ctx.vars.some((v) => v.variable.type === 'string');
  const globals: string[] = [];
  const initLines: string[] = [];
  const syncForwardDecls: string[] = [];
  const bindingDefs: string[] = [];
  const attachDefs: string[] = [];
  const syncAllLines: string[] = [];
  const setterDefs: string[] = [];

  for (const vg of ctx.vars) {
    const v = vg.variable;
    if (v.type === 'string') {
      globals.push(`${vg.cType} ${vg.cName}[UI_VAR_STR_MAX] = ${cString(v.initial ?? '')};`);
      initLines.push(`    strncpy(${vg.cName}, ${cString(v.initial ?? '')}, UI_VAR_STR_MAX - 1); ${vg.cName}[UI_VAR_STR_MAX - 1] = '\\0';`);
    } else if (v.type === 'float') {
      globals.push(`${vg.cType} ${vg.cName} = ${cFloat(Number(v.initial) || 0)};`);
      initLines.push(`    ${vg.cName} = ${cFloat(Number(v.initial) || 0)};`);
    } else if (v.type === 'int') {
      globals.push(`${vg.cType} ${vg.cName} = ${cInt(Number(v.initial) || 0)};`);
      initLines.push(`    ${vg.cName} = ${cInt(Number(v.initial) || 0)};`);
    } else {
      globals.push(`${vg.cType} ${vg.cName} = ${cBool(v.initial)};`);
      initLines.push(`    ${vg.cName} = ${cBool(v.initial)};`);
    }
  }

  // 每个绑定的控件：sync 函数、可选的 attach 回调；把控件挂到对应变量
  const widgetsByVar = new Map<string, WidgetGen[]>();
  for (const wg of ctx.widgets) {
    const w = wg.widget;
    if (!w.binding || !bindingSupported(w)) continue;
    const vg = ctx.varById.get(w.binding.variableId);
    if (!vg) continue;
    const list = widgetsByVar.get(vg.variable.id) ?? [];
    list.push(wg);
    widgetsByVar.set(vg.variable.id, list);

    const syncFn = `ui_bind_sync_${wg.uid}`;
    syncForwardDecls.push(`static void ${syncFn}(void);`);
    const body = pushLines(wg, vg);
    bindingDefs.push(`static void ${syncFn}(void)
{
    if(${wg.cName} == NULL) return;
    ${body.join('\n    ')}
}`);
    syncAllLines.push(`    ${syncFn}();`);

    if (bindingAttachSupported(w, vg)) {
      const cbName = `ui_bind_cb_${wg.uid}`;
      const callArg = toArg(readWidgetExpr(wg, vg), vg);
      const setterCall = vg.variable.type === 'string'
        ? `${vg.setterName}(${callArg});`
        : `${vg.setterName}(${callArg});`;
      attachDefs.push(`static void ${cbName}(lv_event_t * e)
{
    lv_obj_t * obj = lv_event_get_target(e);
    if(obj == NULL) return;
    if(${callbackCondition(wg, vg)}) {
        ${setterCall}
    }
}

void ui_bind_attach_${wg.uid}(lv_obj_t * obj)
{
    if(obj == NULL) return;
    lv_obj_add_event_cb(obj, ${cbName}, LV_EVENT_VALUE_CHANGED, NULL);
}`);
    }
  }

  for (const vg of ctx.vars) {
    const v = vg.variable;
    const list = widgetsByVar.get(v.id) ?? [];
    const t = v.type;
    let body: string[] = [];
    if (t === 'string') {
      body = [
        `    if(value == NULL) value = "";`,
        `    strncpy(${vg.cName}, value, UI_VAR_STR_MAX - 1);`,
        `    ${vg.cName}[UI_VAR_STR_MAX - 1] = '\\0';`,
      ];
    } else {
      body = [`    ${vg.cName} = value;`];
    }
    for (const wg of list) {
      const w = wg.widget;
      if (w.type === 'chart') {
        const val = t === 'float' ? `(lv_coord_t)UI_ROUND_INT(${vg.cName})` : t === 'bool' ? `(lv_coord_t)(${vg.cName} ? 1 : 0)` : `(lv_coord_t)(${vg.cName})`;
        body.push(`    if(${wg.cName} != NULL) { lv_chart_series_t * ser = lv_chart_get_series_next(${wg.cName}, NULL); if(ser != NULL) { lv_chart_set_next_value(${wg.cName}, ser, ${val}); } }`);
      } else {
        body.push(`    ui_bind_sync_${wg.uid}();`);
      }
    }
    setterDefs.push(`void ${vg.setterName}(${vg.argType} value)
{
${body.join('\n')}
}`);
  }

  return `/**
 * @file ui_variables.c
 * @brief 全局变量、双向绑定与变量推送（由 TouchUI Studio 自动生成）
 */
#include "ui.h"
#include <string.h>
#include <stdlib.h>

/* ------------------------- 变量定义 ------------------------- */
${globals.join('\n')}

static void ui_bindings_sync_internal(void);

/* ------------------------- 绑定同步声明 ------------------------- */
${syncForwardDecls.length ? syncForwardDecls.join('\n') : '/* 当前工程没有控件绑定 */'}

/* ------------------------- 绑定同步实现 ------------------------- */
${bindingDefs.length ? bindingDefs.join('\n\n') : '/* 当前工程没有控件绑定 */'}

/* ------------------------- 双向绑定回调 ------------------------- */
${attachDefs.length ? attachDefs.join('\n\n') : '/* 当前工程没有双向绑定 */'}

/* ------------------------- 变量 setter ------------------------- */
${setterDefs.length ? setterDefs.join('\n\n') : '/* 当前工程没有变量 */'}

void ui_variables_init(void)
{
${initLines.length ? initLines.join('\n') : '    /* 无变量 */'}
}

void ui_bindings_sync(void)
{
    ui_bindings_sync_internal();
}

static void ui_bindings_sync_internal(void)
{
${syncAllLines.length ? syncAllLines.join('\n') : '    /* 无绑定 */'}
}
`;
}

export { cstr, percentToOpa };
