import type { Action } from '../../types';
import type { GenContext, WidgetGen } from './context';
import { flattenMenuEntries, menuEntryAction } from '../menu';
import { cBool, cFloat, cInt, cString, hexToLvColor } from './util';

function targetExpr(ctx: GenContext, targetId: string): { ptr: string; wg?: WidgetGen } {
  const wg = ctx.widgetById.get(targetId);
  return { ptr: wg?.cName ?? 'NULL', wg };
}

function targetTextObject(wg: WidgetGen, local: string): string {
  if (wg.widget.type === 'button' && wg.labelCName) return `${wg.labelCName}`;
  return local;
}

/** 生成“把指定控件文字设为 text”的 C 语句（供事件动作与流程 set_text 节点共用） */
export function genSetTextForWidget(ctx: GenContext, targetId: string, text: string): string[] {
  const { ptr, wg } = targetExpr(ctx, targetId);
  if (!wg) return [`/* 目标控件不存在，跳过 set_text */`];
  const t = wg.widget.type;
  if (t === 'button' && wg.labelCName) {
    return [`if(${wg.labelCName} != NULL) { lv_label_set_text(${wg.labelCName}, ${cString(text)}); }`];
  }
  if (t === 'label' || t === 'value') return [`if(${ptr} != NULL) { lv_label_set_text(${ptr}, ${cString(text)}); }`];
  if (t === 'checkbox') return [`if(${ptr} != NULL) { lv_checkbox_set_text(${ptr}, ${cString(text)}); }`];
  if (t === 'textarea') return [`if(${ptr} != NULL) { lv_textarea_set_text(${ptr}, ${cString(text)}); }`];
  if (t === 'table') return [`if(${ptr} != NULL) { lv_table_set_cell_value(${ptr}, 0, 0, ${cString(text)}); }`];
  if (t === 'calendar') {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim());
    if (m) {
      const y = Number(m[1]);
      const mo = Math.max(1, Math.min(12, Number(m[2])));
      const d = Math.max(1, Math.min(31, Number(m[3])));
      return [`if(${ptr} != NULL) { lv_calendar_set_showed_date(${ptr}, ${y}, ${mo}); lv_calendar_set_today_date(${ptr}, ${y}, ${mo}, ${d}); }`];
    }
    return [`/* set_text 目标为日历，但文字 "${text.replace(/\n/g, ' ')}" 不是 YYYY-MM-DD 日期，已跳过 */`];
  }
  if (t === 'roller') {
    const opts = wg.widget.options ?? [];
    const n = Number(text.trim());
    const matchIdx = opts.findIndex((o) => o === text);
    const idx = Number.isFinite(n) && text.trim() !== '' ? Math.round(n) : matchIdx;
    if (idx >= 0 && opts.length > 0) {
      const clamped = Math.max(0, Math.min(opts.length - 1, idx));
      return [`if(${ptr} != NULL) { lv_roller_set_selected(${ptr}, ${clamped}, LV_ANIM_OFF); }`];
    }
    return [`/* set_text 目标为滚轮：文字既不是序号也不是选项文本，已跳过 */`];
  }
  if (t === 'list') {
    const items = wg.widget.options ?? [];
    const matchIdx = items.findIndex((o) => o === text);
    if (matchIdx >= 0) {
      return [
        `if(${ptr} != NULL) { lv_obj_t * b = lv_obj_get_child(${ptr}, ${matchIdx}); if(b != NULL) { lv_obj_send_event(b, LV_EVENT_CLICKED, NULL); } }`,
      ];
    }
    return [`/* set_text 目标为列表：未找到文本匹配的列表项，已跳过 */`];
  }
  return [`/* set_text 不支持目标类型 ${t}，已跳过 */`];
}

function genSetText(a: Extract<Action, { type: 'set_text' }>, ctx: GenContext): string[] {
  return genSetTextForWidget(ctx, a.targetId, a.text);
}

function genSetColor(a: Extract<Action, { type: 'set_color' }>, ctx: GenContext): string[] {
  const { ptr, wg } = targetExpr(ctx, a.targetId);
  if (!wg) return [`/* 目标控件不存在，跳过 set_color */`];
  const t = wg.widget.type;
  const c = hexToLvColor(a.color);
  const L: string[] = [];
  if (a.colorProp === 'bg') {
    L.push(`if(${ptr} != NULL) { lv_obj_set_style_bg_color(${ptr}, lv_color_hex(${c}), 0); lv_obj_set_style_bg_opa(${ptr}, LV_OPA_COVER, 0); }`);
    if (t === 'led') L.push(`if(${ptr} != NULL) { lv_obj_set_style_shadow_color(${ptr}, lv_color_hex(${c}), 0); lv_obj_set_style_shadow_width(${ptr}, 14, 0); lv_obj_set_style_shadow_opa(${ptr}, (lv_opa_t)150, 0); }`);
  } else if (a.colorProp === 'text') {
    if (t === 'button' && wg.labelCName) L.push(`if(${wg.labelCName} != NULL) { lv_obj_set_style_text_color(${wg.labelCName}, lv_color_hex(${c}), 0); }`);
    else L.push(`if(${ptr} != NULL) { lv_obj_set_style_text_color(${ptr}, lv_color_hex(${c}), 0); }`);
  } else if (a.colorProp === 'border') {
    L.push(`if(${ptr} != NULL) { lv_obj_set_style_border_color(${ptr}, lv_color_hex(${c}), 0); lv_obj_set_style_border_width(${ptr}, 1, 0); }`);
  } else {
    switch (t) {
      case 'slider':
      case 'bar':
        L.push(`if(${ptr} != NULL) { lv_obj_set_style_bg_color(${ptr}, lv_color_hex(${c}), LV_PART_INDICATOR); }`);
        break;
      case 'arc':
        L.push(`if(${ptr} != NULL) { lv_obj_set_style_arc_color(${ptr}, lv_color_hex(${c}), LV_PART_INDICATOR); }`);
        break;
      case 'switch':
      case 'checkbox':
        L.push(`if(${ptr} != NULL) { lv_obj_set_style_bg_color(${ptr}, lv_color_hex(${c}), LV_PART_INDICATOR | LV_STATE_CHECKED); }`);
        break;
      case 'chart':
        L.push(`if(${ptr} != NULL) { lv_chart_series_t * ser = lv_chart_get_series_next(${ptr}, NULL); if(ser != NULL) { lv_chart_set_series_color(${ptr}, ser, lv_color_hex(${c})); lv_chart_refresh(${ptr}); } }`);
        break;
      case 'led':
        L.push(`if(${ptr} != NULL) { lv_obj_set_style_bg_color(${ptr}, lv_color_hex(${c}), 0); lv_obj_set_style_shadow_color(${ptr}, lv_color_hex(${c}), 0); lv_obj_set_style_shadow_width(${ptr}, 14, 0); lv_obj_set_style_shadow_opa(${ptr}, (lv_opa_t)150, 0); }`);
        break;
      case 'button':
        L.push(`if(${ptr} != NULL) { lv_obj_set_style_bg_color(${ptr}, lv_color_hex(${c}), 0); }`);
        break;
      default:
        L.push(`if(${ptr} != NULL) { lv_obj_set_style_bg_color(${ptr}, lv_color_hex(${c}), 0); }`);
    }
  }
  return L;
}

function genSetVar(a: Extract<Action, { type: 'set_var' }>, ctx: GenContext): string[] {
  const vg = ctx.varById.get(a.variableId);
  if (!vg) return [`/* 变量不存在，跳过 set_var */`];
  const t = vg.variable.type;
  let arg: string;
  if (t === 'int') arg = cInt(Number(a.value) || 0);
  else if (t === 'float') arg = cFloat(Number(a.value) || 0);
  else if (t === 'bool') arg = cBool(a.value);
  else arg = cString(a.value);
  return [`${vg.setterName}(${arg});`];
}

function genAddVar(a: Extract<Action, { type: 'add_var' }>, ctx: GenContext): string[] {
  const vg = ctx.varById.get(a.variableId);
  if (!vg) return [`/* 变量不存在，跳过 add_var */`];
  const t = vg.variable.type;
  if (t === 'bool') return [`/* 布尔变量不支持数值加减 */`];
  if (t === 'string') return [`{ char ui_tmp[UI_VAR_STR_MAX * 2]; lv_snprintf(ui_tmp, sizeof(ui_tmp), "%s%s", ${vg.cName}, ${cString(a.delta)}); ${vg.setterName}(ui_tmp); }`];
  const delta = Number(a.delta) || 0;
  if (t === 'int') return [`${vg.setterName}((${vg.argType})(${vg.cName} + ${cInt(delta)}));`];
  return [`${vg.setterName}(${vg.cName} + ${cFloat(delta)});`];
}

function genAction(a: Action, ctx: GenContext): string[] {
  switch (a.type) {
    case 'goto_page': {
      const pg = ctx.pageById.get(a.pageId);
      return pg ? [`ui_nav_to_page(${pg.enumName});`] : [`/* 目标页面不存在，跳过 goto_page */`];
    }
    case 'go_back':
      return [`ui_nav_back();`];
    case 'set_text':
      return genSetText(a, ctx);
    case 'set_color':
      return genSetColor(a, ctx);
    case 'set_visible': {
      const { ptr } = targetExpr(ctx, a.targetId);
      return [`if(${ptr} != NULL) { ${a.visible ? 'lv_obj_clear_flag(' + ptr + ', LV_OBJ_FLAG_HIDDEN)' : 'lv_obj_add_flag(' + ptr + ', LV_OBJ_FLAG_HIDDEN)'}; }`];
    }
    case 'set_var':
      return genSetVar(a, ctx);
    case 'add_var':
      return genAddVar(a, ctx);
    case 'call_c':
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(a.functionName)) return [`/* 非法 C 函数名，已跳过 */`];
      return [`${a.functionName}();`];
    default:
      return [`/* 未知动作 */`];
  }
}

export function collectCalledFunctions(ctx: GenContext): string[] {
  const set = new Set<string>();
  for (const page of ctx.project.pages) for (const w of page.widgets) {
    for (const ev of w.events) for (const a of ev.actions) {
      if (a.type === 'call_c' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(a.functionName)) set.add(a.functionName);
    }
    // 多级菜单条目动作中引用的用户 C 函数（与事件 / 流程一致：弱符号空桩按需生成）
    if (w.type === 'menu') {
      for (const fe of flattenMenuEntries(w.menuEntries ?? [])) {
        const a = menuEntryAction(fe.entry);
        if (a && a.type === 'call_c' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(a.functionName)) set.add(a.functionName);
      }
    }
  }
  // 逻辑流程中的「调用 C 函数」节点同样需要用户实现（或弱符号空桩）
  for (const fg of ctx.flows) {
    if (!fg.flow.enabled) continue;
    for (const node of fg.flow.nodes) {
      if (node.type !== 'call_c') continue;
      const fn = node.config.functionName ?? '';
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(fn)) set.add(fn);
    }
  }
  return Array.from(set).sort();
}

export function generateEventsH(): string {
  return `/**
 * @file ui_events.h
 * @brief 控件事件绑定与键盘辅助函数（由 TouchUI Studio 自动生成）
 */
#ifndef UI_EVENTS_H
#define UI_EVENTS_H

#include "lvgl.h"
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

void ui_events_init(void);
void ui_events_bind(lv_obj_t * obj, lv_event_code_t code, uint32_t event_id);
void ui_keypad_apply(lv_obj_t * target, const char * key);

#ifdef __cplusplus
}
#endif

#endif /* UI_EVENTS_H */
`;
}

export function generateEventsC(ctx: GenContext): string {
  const cases: string[] = [];
  for (const wg of ctx.widgets) {
    for (const ev of wg.widget.events) {
      const id = ctx.eventIds.get(`${wg.widget.id}:${ev.id}`);
      if (!id) continue;
      const lines: string[] = [];
      for (const a of ev.actions) lines.push(...genAction(a, ctx));
      const flowFns = ctx.flowStartByTrigger.get(`${wg.widget.id}:${ev.trigger}`) ?? [];
      for (const fn of flowFns) lines.push(`${fn}(); /* 触发逻辑流程 */`);
      cases.push(`    case ${id}: /* ${wg.widget.name} · ${ev.trigger} */
${lines.map((l) => '        ' + l).join('\n')}
        break;`);
    }
  }
  // 仅由逻辑流程触发的事件（控件没有显式配置该事件）
  for (const [wid, list] of ctx.flowEventBindings) {
    const wg = ctx.widgetById.get(wid);
    if (!wg) continue;
    for (const fe of list) {
      const flowFns = ctx.flowStartByTrigger.get(`${wid}:${fe.trigger}`) ?? [];
      cases.push(`    case ${fe.id}: /* ${wg.widget.name} · ${fe.trigger}（逻辑流程触发） */
${flowFns.map((fn) => `        ${fn}();`).join('\n')}
        break;`);
    }
  }
  // 菜单叶子条目的点击动作（复用同一套事件分发与动作生成）
  for (const [key, id] of ctx.menuEventIds) {
    const sep = key.indexOf(':');
    const wid = key.slice(0, sep);
    const entryId = key.slice(sep + 1);
    const wg = ctx.widgetById.get(wid);
    if (!wg) continue;
    const fe = flattenMenuEntries(wg.widget.menuEntries ?? []).find((x) => x.entry.id === entryId);
    if (!fe) continue;
    const action = menuEntryAction(fe.entry);
    if (!action) continue;
    const lines = genAction(action, ctx);
    cases.push(`    case ${id}: /* ${wg.widget.name} · 菜单项「${fe.entry.label}」 */
${lines.map((l) => '        ' + l).join('\n')}
        break;`);
  }
  const called = collectCalledFunctions(ctx);
  const decls = called.length ? called.map((f) => `void ${f}(void);`).join('\n') : '/* 没有调用自定义 C 函数 */';

  return `/**
 * @file ui_events.c
 * @brief 触摸事件分发、动作执行、用户函数调用与数字键盘输入（由 TouchUI Studio 自动生成）
 *        用户逻辑请写在 ui_user.c / ui_user.h 中。
 */
#include "ui.h"
#include "ui_user.h"
#include <string.h>

/* 事件动作中引用的用户 C 函数原型（签名统一为 void func(void)） */
${decls}

static void ui_events_execute(uint32_t event_id, lv_event_t * e);

static void ui_event_cb(lv_event_t * e)
{
    uint32_t event_id = (uint32_t)(uintptr_t)lv_event_get_user_data(e);
    ui_events_execute(event_id, e);
}

void ui_events_bind(lv_obj_t * obj, lv_event_code_t code, uint32_t event_id)
{
    if(obj == NULL) return;
    lv_obj_add_event_cb(obj, ui_event_cb, code, (void *)(uintptr_t)event_id);
}

void ui_events_init(void)
{
    /* 事件通过 ui_events_bind() 在页面创建时注册，此处保留初始化钩子 */
}

static void ui_events_execute(uint32_t event_id, lv_event_t * e)
{
    LV_UNUSED(e);
    switch(event_id) {
${cases.length ? cases.join('\n') + '\n    default:\n        break;' : '    default: break;'}
    }
}

void ui_keypad_apply(lv_obj_t * target, const char * key)
{
    if(target == NULL || key == NULL) return;
    if(!lv_obj_check_type(target, &lv_textarea_class)) return;

    char buf[160];
    const char * cur = lv_textarea_get_text(target);
    size_t len = cur ? strlen(cur) : 0;

    if(strcmp(key, "⌫") == 0) {
        if(len == 0) return;
        /* 按 UTF-8 字符边界退格 */
        len--;
        while(len > 0 && (((unsigned char)cur[len]) & 0xC0) == 0x80) len--;
        if(len >= sizeof(buf)) len = sizeof(buf) - 1;
        memcpy(buf, cur, len);
        buf[len] = '\\0';
    } else {
        uint32_t maxlen = lv_textarea_get_max_length(target);
        size_t add = strlen(key);
        if(maxlen > 0 && len + add > maxlen) return;
        if(len + add >= sizeof(buf)) return;
        memcpy(buf, cur, len);
        memcpy(buf + len, key, add + 1);
    }
    lv_textarea_set_text(target, buf);
    lv_event_send(target, LV_EVENT_VALUE_CHANGED, NULL);
}
`;
}
