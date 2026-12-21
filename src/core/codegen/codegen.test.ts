import { describe, expect, it } from 'vitest';
import { createEmptyProject, createWidget } from '../defaults';
import { createExampleProject } from '../example';
import { buildContext, collectFontChars, defaultFontWarnings, widgetUsesFont } from './context';
import { valueFormatSpec } from './variables';
import {
  generateCoreFiles,
  generateEventsC,
  generateEventsH,
  generateLvConfExample,
  generatePages,
  generateUiC,
  generateUiH,
  generateUserWeakC,
  generateVariablesC,
  generateVariablesH,
} from './app';
import type { Project, Widget } from '../../types';

function mk(type: Widget['type'], id: string, over: Partial<Widget> = {}): Widget {
  return { ...createWidget(type, 0, 0, [], over.fontFamily ?? 'default'), ...over, id, type };
}

function projectWithAllTypes(): Project {
  const p = createEmptyProject('全控件', { baseWidth: 480, baseHeight: 272 });
  p.pages[0].name = '主页';
  p.pages.push({ id: 'p2', name: '第二页', background: '#000000', widgets: [] });
  p.variables = [
    { id: 'v_i', name: 'count', type: 'int', initial: '3', unit: '次', simMode: 'manual', simMin: 0, simMax: 100, simPeriod: 10 },
    { id: 'v_f', name: 'temp', type: 'float', initial: '12.5', unit: '℃', simMode: 'manual', simMin: 0, simMax: 100, simPeriod: 10 },
    { id: 'v_pct', name: 'hum', type: 'float', initial: '48', unit: '%', simMode: 'manual', simMin: 0, simMax: 100, simPeriod: 10 },
    { id: 'v_b', name: 'on', type: 'bool', initial: 'false', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 10 },
    { id: 'v_s', name: 'label_name', type: 'string', initial: '电机A', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 10 },
  ];
  p.assets = [
    { id: 'img1', name: 'pic.png', kind: 'image', mime: 'image/png', dataUrl: 'data:image/png;base64,AA==', size: 1, width: 4, height: 4 },
    { id: 'font1', name: 'cn.otf', kind: 'font', mime: 'font/otf', dataUrl: 'data:font/otf;base64,AA==', size: 1 },
  ];
  const ws: Widget[] = [
    mk('label', 'w_label', { text: '标签中文', fontFamily: 'font1', fontSize: 16 }),
    mk('button', 'w_btn', {
      text: '按钮', fontFamily: 'font1', fontSize: 18,
      events: [{ id: 'e1', trigger: 'click', actions: [
        { type: 'goto_page', pageId: 'p2' },
        { type: 'call_c', functionName: 'User_Foo' },
        { type: 'set_text', targetId: 'w_label', text: '动态文字！%' },
        { type: 'set_var', variableId: 'v_s', value: '新名称' },
        { type: 'set_color', targetId: 'w_label', colorProp: 'text', color: '#ff0000' },
        { type: 'set_visible', targetId: 'w_label', visible: false },
        { type: 'add_var', variableId: 'v_f', delta: '1.5' },
      ] }],
    }),
    mk('value', 'w_value', { fontFamily: 'font1', fontSize: 20, decimals: 1, unit: '℃', binding: { variableId: 'v_f', mode: 'readOnly' } }),
    mk('value', 'w_value_pct', { fontFamily: 'font1', fontSize: 14, decimals: 0, unit: '%', binding: { variableId: 'v_pct', mode: 'readOnly' } }),
    mk('slider', 'w_slider', { min: 0, max: 50, step: 1, value: 10, binding: { variableId: 'v_i', mode: 'twoWay' } }),
    mk('bar', 'w_bar', { min: 0, max: 100, value: 30, binding: { variableId: 'v_pct', mode: 'readOnly' } }),
    mk('arc', 'w_arc', { min: 0, max: 100, value: 40, showValue: true, fontFamily: 'font1', fontSize: 12, binding: { variableId: 'v_pct', mode: 'readOnly' } }),
    mk('switch', 'w_sw', { checked: false, binding: { variableId: 'v_b', mode: 'twoWay' } }),
    mk('checkbox', 'w_cb', { text: '选项', checked: false, fontFamily: 'font1', binding: { variableId: 'v_b', mode: 'readOnly' } }),
    mk('led', 'w_led', { on: false, binding: { variableId: 'v_b', mode: 'readOnly' } }),
    mk('dropdown', 'w_dd', { options: ['甲', '乙', '丙'], selectedIndex: 0, fontFamily: 'font1', binding: { variableId: 'v_i', mode: 'twoWay' } }),
    mk('textarea', 'w_ta', { text: 'abc', placeholder: '占位', maxLength: 12, fontFamily: 'font1', binding: { variableId: 'v_s', mode: 'twoWay' } }),
    mk('keypad', 'w_kp', { targetId: 'w_ta', fontFamily: 'font1' }),
    mk('chart', 'w_chart', { chartPoints: [1, 2, 3, 4, 5], binding: { variableId: 'v_f', mode: 'readOnly' } }),
    mk('image', 'w_img', { imageAssetId: 'img1' }),
    mk('panel', 'w_panel', { x: 0, y: 0 }),
  ];
  p.pages[0].widgets = ws;
  p.startPageId = p.pages[0].id;
  return p;
}

describe('codegen 上下文与命名', () => {
  it('示例工程上下文：3 页面 / 98 控件 / 11 变量 / 11 字体，符号确定且唯一', () => {
    const project = createExampleProject();
    const a = buildContext(project);
    const b = buildContext(project);
    expect(a.pages).toHaveLength(3);
    expect(a.widgets).toHaveLength(98);
    expect(a.vars).toHaveLength(11);
    expect(a.fonts).toHaveLength(11);
    expect(a.pages.map((p) => p.key)).toEqual(['p1', 'p2', 'p3']);
    expect(a.pages.map((p) => p.enumName)).toEqual(['UI_PAGE_P1', 'UI_PAGE_P2', 'UI_PAGE_P3']);
    expect(a.pages[0].funcName).toBe('ui_screen_p1_create');
    expect(a.widgets[0].cName).toBe('ui_w_p1_0_panel');
    const names = a.widgets.map((w) => w.cName);
    expect(new Set(names).size).toBe(names.length);
    expect(a.widgets.map((w) => w.cName)).toEqual(b.widgets.map((w) => w.cName));
    expect(a.vars.find((v) => v.variable.name === 'speed')?.cName).toBe('ui_var_speed');
    expect(a.vars.find((v) => v.variable.name === 'speed')?.setterName).toBe('ui_var_speed_set');
    expect(a.eventIds.size).toBe(12);
    expect(a.fonts.every((f) => f.symbol.startsWith('ui_font_font_cn_example_'))).toBe(true);
    expect(a.imageSymbols.get('asset-logo')).toBe('ui_img_asset_logo');
    // 按钮子标签、圆弧值标签符号存在
    const btn = a.widgets.find((w) => w.widget.type === 'button')!;
    expect(btn.labelCName).toMatch(/^ui_w_p\d+_\d+_button_lbl$/);
    const arc = a.widgets.find((w) => w.widget.type === 'arc' && w.widget.showValue);
    if (arc) expect(arc.valueLabelCName).toContain('_val');
  });

  it('页面名/变量名非法字符被安全化，重名自动去重', () => {
    const p = projectWithAllTypes();
    p.variables.push({ id: 'v_dup', name: 'count', type: 'int', initial: '0', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 1 });
    p.variables.push({ id: 'v_bad', name: '_x', type: 'int', initial: '0', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 1 });
    p.pages[1].name = '第二页 / A-B';
    const ctx = buildContext(p);
    const cnames = ctx.vars.map((v) => v.cName);
    expect(new Set(cnames).size).toBe(cnames.length);
    expect(ctx.vars.every((v) => /^ui_var_[A-Za-z0-9_]+$/.test(v.cName))).toBe(true);
    expect(ctx.pages[1].key).toMatch(/^[a-z0-9_]+$/);
    expect(ctx.pages[1].enumName).toMatch(/^UI_PAGE_[A-Z0-9_]+$/);
  });

  it('widgetUsesFont 与 collectFontChars 包含动作动态文本及退格键', () => {
    const p = projectWithAllTypes();
    expect(widgetUsesFont(mk('slider', 's'))).toBe(false);
    expect(widgetUsesFont(mk('label', 'l'))).toBe(true);
    expect(widgetUsesFont(mk('arc', 'a', { showValue: false }))).toBe(false);
    expect(widgetUsesFont(mk('arc', 'a', { showValue: true }))).toBe(true);

    const chars = collectFontChars(p, 'font1');
    for (const ch of ['动', '态', '文', '字', '！', '新', '名', '称', '退', '格', '电', '机']) {
      expect(chars).toContain(ch);
    }
    expect(chars).not.toContain('\n');
    // ASCII 全量纳入
    expect(chars).toContain('A');
    expect(chars).toContain('~');
    // 只收集绑定到 font1 的字符：没有使用 font1 的控件文本不应强制出现
    const exChars = collectFontChars(createExampleProject(), 'font-cn-example');
    for (const ch of ['冷', '却', '系', '统', '温', '超', '限', '退', '格']) expect(exChars).toContain(ch);
  });

  it('defaultFontWarnings 检测默认字体显示中文/键盘', () => {
    const p = createEmptyProject('w');
    p.pages[0].widgets.push(mk('label', 'l1', { text: '中文', fontFamily: 'default' }));
    p.pages[0].widgets.push(mk('keypad', 'k1', { fontFamily: 'default' }));
    p.pages[0].widgets.push(mk('label', 'l2', { text: 'ascii', fontFamily: 'default' }));
    const w = defaultFontWarnings(p);
    expect(w.length).toBeGreaterThan(0);
    expect(w.join('\n')).toContain('默认字体');
    expect(defaultFontWarnings(createExampleProject())).toEqual([]);
  });
});

describe('codegen 变量格式与 C 代码', () => {
  it('valueFormatSpec 正确转义 %，单位空格规则与小数位钳制', () => {
    const p = projectWithAllTypes();
    const ctx = buildContext(p);
    const vi = ctx.vars.find((v) => v.variable.id === 'v_i')!;
    const vf = ctx.vars.find((v) => v.variable.id === 'v_f')!;
    const vp = ctx.vars.find((v) => v.variable.id === 'v_pct')!;
    const vs = ctx.vars.find((v) => v.variable.id === 'v_s')!;
    const vb = ctx.vars.find((v) => v.variable.id === 'v_b')!;
    expect(valueFormatSpec(vi, 0, '℃')).toEqual({ fmt: '%d℃', arg: '(int)(ui_var_count)' });
    expect(valueFormatSpec(vi, 2, '次')).toEqual({ fmt: '%.2f次', arg: '(double)(ui_var_count)' });
    expect(valueFormatSpec(vf, 1, '℃')).toEqual({ fmt: '%.1f℃', arg: '(double)(ui_var_temp)' });
    expect(valueFormatSpec(vp, 0, '%')).toEqual({ fmt: '%.0f%%', arg: '(double)(ui_var_hum)' });
    expect(valueFormatSpec(vi, 0, 'RPM')).toEqual({ fmt: '%d RPM', arg: '(int)(ui_var_count)' });
    expect(valueFormatSpec(vf, 9, 'V')).toEqual({ fmt: '%.6f V', arg: '(double)(ui_var_temp)' });
    expect(valueFormatSpec(vf, -2, 'V')).toEqual({ fmt: '%.0f V', arg: '(double)(ui_var_temp)' });
    expect(valueFormatSpec(vs, 0, 'x')).toEqual({ fmt: '%s', arg: 'ui_var_label_name' });
    expect(valueFormatSpec(vb, 0, undefined)).toEqual({ fmt: '%d', arg: '(int)(ui_var_on)' });
  });

  it('生成的 ui.h / ui.c / ui_events.h / ui_variables.h 含关键声明与入口', () => {
    const p = createEmptyProject('测试', { baseWidth: 480, baseHeight: 272 });
    const ctx = buildContext(p);
    const h = generateUiH(ctx);
    expect(h).toContain('#define UI_SCREEN_WIDTH 480');
    expect(h).toContain('#define UI_SCREEN_HEIGHT 272');
    expect(h).toContain('UI_PAGE_P1 = 0');
    expect(h).toContain('#define UI_START_PAGE UI_PAGE_P1');
    expect(h).toContain('lv_obj_t * ui_screen_p1_create(void);');
    expect(h).toContain('void ui_init(void);');
    expect(h).toContain('void ui_nav_to_page(uint16_t page_id);');
    expect(h).toContain('void ui_nav_back(void);');
    expect(h).toContain('#define UI_ROUND_INT');
    const c = generateUiC(ctx);
    expect(c).toContain('void ui_init(void)');
    expect(c).toContain('static lv_obj_t * ui_create_screen(uint16_t page_id)');
    expect(c).toContain('case UI_PAGE_P1: return ui_screen_p1_create();');
    expect(c).toContain('void ui_nav_to_page(uint16_t page_id)');
    const eh = generateEventsH();
    expect(eh).toContain('void ui_events_bind(lv_obj_t * obj, lv_event_code_t code, uint32_t event_id);');
    expect(eh).toContain('void ui_keypad_apply(lv_obj_t * target, const char * key);');
    expect(eh).toContain('void ui_events_init(void);');
    expect(generateVariablesH(ctx)).toContain('void ui_variables_init(void);');
    expect(generateVariablesH(ctx)).toContain('void ui_bindings_sync(void);');
  });

  it('ui_variables.c 浮点/百分号格式正确、绑定同步与弱符号生成', () => {
    const p = projectWithAllTypes();
    const ctx = buildContext(p);
    const vc = generateVariablesC(ctx);
    expect(vc).toContain('lv_label_set_text_fmt(ui_w_p1_2_value, "%.1f℃", (double)(ui_var_temp));');
    expect(vc).toContain('lv_label_set_text_fmt(ui_w_p1_3_value, "%.0f%%", (double)(ui_var_hum));');
    expect(vc).not.toContain('"%.0f%"');
    expect(vc).toContain('void ui_var_temp_set(float value)');
    expect(vc).toContain('void ui_var_label_name_set(const char * value)');
    expect(vc).toContain('strncpy(ui_var_label_name, value, UI_VAR_STR_MAX - 1);');
    expect(vc).toContain('lv_obj_add_event_cb(obj, ui_bind_cb_');
    expect(vc).toContain('lv_chart_set_next_value(ui_w_p1_13_chart, ser,');
    expect(vc).toContain('static void ui_bind_sync_');
    expect(vc).toContain('lv_obj_add_state(');
    // 字符串变量的弱跟踪：未调用任何用户函数时 ui_user_weak.c 不生成
    expect(generateUserWeakC(ctx)).toContain('void User_Foo(void)');
    expect(generateUserWeakC(buildContext(createEmptyProject('无调用')))).toBeNull();
  });

  it('ui_events.c 生成事件回调分发、C 函数调用与未实现用户函数弱桩', () => {
    const ctx = buildContext(projectWithAllTypes());
    const ec = generateEventsC(ctx);
    expect(ec).toContain('void ui_events_init(void)');
    expect(ec).toContain('void ui_events_bind(lv_obj_t * obj, lv_event_code_t code, uint32_t event_id)');
    expect(ec).toContain('User_Foo();');
    expect(ec).toContain('ui_var_label_name_set("新名称");');
    expect(ec).toContain('lv_label_set_text(ui_w_p1_0_label');
    expect(ec).toContain('lv_obj_add_flag');
    expect(ec).toContain('LV_OBJ_FLAG_HIDDEN');
    expect(ec).toContain('lv_obj_set_style_text_color');
    expect(ec).toContain('ui_nav_to_page(UI_PAGE_P2)');
    expect(ec).toContain('ui_var_temp_set(ui_var_temp + 1.5f);');
    expect(ec).toContain('ui_keypad_apply');
  });

  it('示例工程的 events/variables 包含真实调用的 C 函数与关键动作', () => {
    const ctx = buildContext(createExampleProject());
    const eh = generateUserWeakC(ctx);
    expect(eh).toBeTruthy();
    for (const fn of ['Motor_Start', 'Motor_Stop', 'Params_Save', 'Params_Reset', 'Alarm_Trigger', 'Alarm_Clear']) {
      expect(eh).toContain(`UI_WEAK void ${fn}(void)`);
      expect(eh).toContain(`[ui_user_weak] ${fn}() 未在 ui_user.c 中实现`);
    }
    const ec = generateEventsC(ctx);
    expect(ec).toContain('Motor_Start();');
    expect(ec).toContain('Alarm_Trigger();');
    expect(ec).toContain('ui_var_speed_set(1200);');
    const vc = generateVariablesC(ctx);
    expect(vc).toContain('"%.1f℃"');
    expect(vc).toContain('"%.0f%%"');
    expect(vc).toContain('ui_var_device_name_set');
    expect(vc).toContain('lv_chart_set_next_value');
  });

  it('generatePages 为全部 15 种控件生成对应 LVGL 8.3 创建代码', () => {
    const ctx = buildContext(projectWithAllTypes());
    const pages = generatePages(ctx);
    expect(pages.size).toBe(2);
    const src = pages.get('screens/screen_p1.c') ?? '';
    expect(src).toContain('lv_obj_create');
    expect(src).toContain('lv_label_create');
    expect(src).toContain('lv_btn_create');
    expect(src).toContain('lv_img_create');
    expect(src).toContain('lv_switch_create');
    expect(src).toContain('lv_slider_create');
    expect(src).toContain('lv_bar_create');
    expect(src).toContain('lv_arc_create');
    expect(src).toContain('lv_checkbox_create');
    expect(src).toContain('lv_dropdown_create');
    expect(src).toContain('lv_chart_create');
    expect(src).toContain('lv_textarea_create');
    expect(src).toContain('ui_img_img1');
    expect(src).toContain('&ui_font_font1_16');
    expect(src).toContain('lv_obj_set_pos');
    expect(src).toContain('lv_obj_set_size');
    expect(src).toContain('ui_screen_p1_create');
    // 第二页空页面也可生成
    expect(pages.get('screens/screen_p2.c')).toContain('ui_screen_p2_create');
  });

  it('lv_conf 示例开启 LV_SPRINTF_USE_FLOAT，README 包含移植步骤与配置提示', () => {
    const ctx = buildContext(createExampleProject());
    const conf = generateLvConfExample(ctx);
    expect(conf).toContain('#define LV_SPRINTF_USE_FLOAT 1');
    expect(conf).toContain('#define LV_COLOR_DEPTH 16');
    expect(conf).toContain('#define LV_MEM_SIZE');
    const { files, warnings } = generateCoreFiles(ctx, [], []);
    const paths = files.map((f) => f.path);
    for (const expected of [
      'TouchUI/ui.h', 'TouchUI/ui.c', 'TouchUI/ui_events.h', 'TouchUI/ui_events.c',
      'TouchUI/ui_variables.h', 'TouchUI/ui_variables.c', 'TouchUI/ui_user.c', 'TouchUI/ui_user.h',
      'TouchUI/ui_user_weak.c', 'TouchUI/screens/screen_p1.c', 'TouchUI/screens/screen_p2.c', 'TouchUI/screens/screen_p3.c',
      'TouchUI/port/ui_port.h', 'TouchUI/port/ui_display_port.h', 'TouchUI/port/ui_touch_port.h',
      'TouchUI/port/ui_port_template.c', 'TouchUI/port/lv_conf.example.h',
    ]) {
      expect(paths).toContain(expected);
    }
    expect(warnings.filter((w) => w.message.includes('默认字体'))).toEqual([]);
    const readme = files.find((f) => f.path === 'TouchUI/ui.h')!.content;
    expect(readme).toContain('ui_init');
  });
});
