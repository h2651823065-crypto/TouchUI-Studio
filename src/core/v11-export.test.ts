import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { Action, Flow, FlowEdge, Project, UiVariable, Widget, WidgetEvent } from '../types';
import { cloneDefaultThemes, createVariable, createWidget, defaultUserCode } from './defaults';
import { buildExport } from './exportProject';
import { validateProject } from './projectIO';
import { PROJECT_TEMPLATES } from './projectTemplates';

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

function ev(id: string, trigger: WidgetEvent['trigger'], actions: Action[]): WidgetEvent {
  return { id, trigger, actions };
}

function V(id: string, name: string, type: UiVariable['type'], initial: string, over: Partial<UiVariable> = {}): UiVariable {
  return { ...createVariable(name, type, initial), id, name, type, initial, ...over };
}

/**
 * 1.1 特性真实 LVGL 8.3.11 运行时验证工程（与 scripts/lvgl_harness_v11.c 中的断言一一对应）。
 * 页面 key 为 p_main / p_second；控件 cName 为 ui_w_<pageKey>_<index>_<type>，索引即下方数组顺序。
 */
export function createV11VerifyProject(): Project {
  const variables: UiVariable[] = [
    V('v_temp', 'temp', 'float', '25.0', { unit: 'C', comm: { connectionId: 'conn_rtu', register: 'input', address: 0, scale: 0.1, offset: 0 } }),
    V('v_level', 'level', 'int', '0', { simMode: 'csv', csv: { intervalMs: 100, loop: true, values: [10, 20, 30, 40] } }),
    V('v_running', 'running', 'bool', 'false'),
    V('v_alarm', 'alarm', 'bool', 'false', { comm: { connectionId: 'conn_rtu', register: 'coil', address: 7 } }),
    V('v_target', 'target', 'int', '30', { comm: { connectionId: 'conn_tcp', register: 'holding', address: 5 } }),
    V('v_mode', 'mode', 'int', '1'),
    V('v_wave', 'wave', 'float', '0', { simMode: 'expr', script: '40 + 10 * sin(t / 2)' }),
    V('v_counter', 'counter', 'int', '0'),
    V('v_label_txt', 'label_txt', 'string', 'READY'),
  ];

  const mainWidgets: Widget[] = [
    W('status_label', 'label', { name: '状态标签', x: 10, y: 10, w: 120, h: 24, text: 'READY', fontSize: 14, textColor: '@text', bgColor: '@panel', binding: { variableId: 'v_label_txt', mode: 'readOnly' } }),
    W('alarm_led', 'led', { name: '报警灯', x: 140, y: 10, w: 24, h: 24, on: false, color: '@danger', offColor: '#475569', binding: { variableId: 'v_alarm', mode: 'readOnly' } }),
    W('temp_value', 'value', { name: '温度', x: 10, y: 40, w: 120, h: 36, value: 25, decimals: 1, unit: 'C', fontSize: 18, textColor: '@primary', bgOpacity: 0, binding: { variableId: 'v_temp', mode: 'readOnly' } }),
    W('target_slider', 'slider', { name: '目标滑块', x: 140, y: 40, w: 160, h: 24, min: 0, max: 100, step: 1, value: 30, color: '@primary', trackColor: '@track', knobColor: '#f8fafc', binding: { variableId: 'v_target', mode: 'twoWay' } }),
    W('mode_roller', 'roller', { name: '模式', x: 10, y: 90, w: 120, h: 80, options: ['AUTO', 'MANUAL', 'JOG'], selectedIndex: 1, fontSize: 14, textColor: '@text', bgColor: '@surface', color: '@primary', radius: 8, textAlign: 'center', binding: { variableId: 'v_mode', mode: 'twoWay' } }),
    W('table1', 'table', {
      name: '表格', x: 140, y: 90, w: 200, h: 100, rows: 3, cols: 3, fontSize: 13, textColor: '@text', color: '@primary', bgColor: '@surface', borderWidth: 1, borderColor: '@border', radius: 6,
      tableData: [['A', 'B', 'C'], ['1', '2', '3'], ['4', '5', '6']],
    }),
    W('cal1', 'calendar', { name: '日历', x: 360, y: 10, w: 200, h: 160, selectedDate: '2026-12-21', fontSize: 12, textColor: '@text', bgColor: '@surface', color: '@primary', borderWidth: 1, borderColor: '@border', radius: 8 }),
    W('qr1', 'qrcode', { name: '二维码', x: 580, y: 10, w: 90, h: 90, text: 'https://touchui.studio', bgColor: '#ffffff', bgOpacity: 100, textColor: '#0f172a', radius: 0 }),
    W('list1', 'list', { name: '列表', x: 580, y: 110, w: 120, h: 120, options: ['ITEM1', 'ITEM2', 'ITEM3'], selectedIndex: 0, fontSize: 13, textColor: '@text', bgColor: '@surface', color: '@primary', borderWidth: 1, borderColor: '@border', radius: 8 }),
    W('btn_power', 'button', { name: '启动', x: 10, y: 190, w: 90, h: 40, text: 'POWER', fontSize: 14, bgColor: '@primary', textColor: '#ffffff', radius: 8, textAlign: 'center', events: [ev('ev_power', 'click', [{ type: 'call_c', functionName: 'UserHook' }])] }),
    W('btn_synth', 'button', { name: '触发按钮', x: 110, y: 190, w: 90, h: 40, text: 'SYNTH', fontSize: 14, bgColor: '@surface', textColor: '@text', radius: 8, textAlign: 'center' }),
    W('flex_panel', 'panel', {
      name: '弹性容器', x: 10, y: 250, w: 300, h: 80, bgColor: '@panel', borderWidth: 0, radius: 8,
      layout: { type: 'flex', direction: 'row', gap: 8, padding: 10, columns: 1, justify: 'start', align: 'center' },
    }),
    W('flex_lbl1', 'label', { name: 'F1', x: 20, y: 270, w: 60, h: 24, text: 'F1', fontSize: 14, textColor: '@text', bgOpacity: 0, parentId: 'flex_panel' }),
    W('flex_lbl2', 'label', { name: 'F2', x: 90, y: 270, w: 60, h: 24, text: 'F2', fontSize: 14, textColor: '@text', bgOpacity: 0, parentId: 'flex_panel' }),
    W('grid_panel', 'panel', {
      name: '网格容器', x: 320, y: 250, w: 300, h: 160, bgColor: '@panel', borderWidth: 0, radius: 8,
      layout: { type: 'grid', direction: 'row', gap: 10, padding: 10, columns: 2, justify: 'start', align: 'start' },
    }),
    W('grid_lbl1', 'label', { name: 'G1', x: 330, y: 260, w: 50, h: 20, text: 'G1', fontSize: 13, textColor: '@text', bgOpacity: 0, parentId: 'grid_panel' }),
    W('grid_lbl2', 'label', { name: 'G2', x: 480, y: 260, w: 50, h: 20, text: 'G2', fontSize: 13, textColor: '@text', bgOpacity: 0, parentId: 'grid_panel' }),
    W('grid_lbl3', 'label', { name: 'G3', x: 330, y: 340, w: 50, h: 20, text: 'G3', fontSize: 13, textColor: '@text', bgOpacity: 0, parentId: 'grid_panel' }),
    W('btn_extra', 'button', { name: '附加按钮', x: 630, y: 250, w: 90, h: 40, text: 'EXTRA', fontSize: 14, bgColor: '@surface', textColor: '@text', radius: 8, textAlign: 'center' }),
  ];

  const secondWidgets: Widget[] = [
    W('sec_label', 'label', { name: '第二页标签', x: 20, y: 20, w: 160, h: 30, text: 'SECOND', fontSize: 16, textColor: '@text', bgColor: '@panel' }),
    W('sec_back', 'button', { name: '返回', x: 20, y: 70, w: 100, h: 40, text: 'BACK', fontSize: 14, bgColor: '@primary', textColor: '#ffffff', radius: 8, textAlign: 'center', events: [ev('ev_back', 'click', [{ type: 'goto_page', pageId: 'pg_main' }])] }),
  ];

  const e = (flowKey: string, i: number, from: string, port: FlowEdge['port'], to: string): FlowEdge => ({ id: `ed_${flowKey}_${i}`, from, port, to });

  const flows: Flow[] = [
    {
      id: 'fl_alarm', name: 'alarm', enabled: true,
      nodes: [
        { id: 'an1', type: 'trigger', name: '触发', x: 20, y: 40, config: { widgetId: 'btn_power', trigger: 'click' } },
        { id: 'an2', type: 'condition', name: '温度 > 45', x: 200, y: 40, config: { variableId: 'v_temp', op: '>', value: '45' } },
        { id: 'an3', type: 'set_text', name: '超温', x: 400, y: 0, config: { targetWidgetId: 'status_label', text: 'OVERHEAT' } },
        { id: 'an4', type: 'set_var', name: '置报警', x: 600, y: 0, config: { variableId: 'v_alarm', op: '=', value: 'true' } },
        { id: 'an5', type: 'set_text', name: '正常', x: 400, y: 120, config: { targetWidgetId: 'status_label', text: 'NORMAL' } },
        { id: 'an6', type: 'set_var', name: '清报警', x: 600, y: 120, config: { variableId: 'v_alarm', op: '=', value: 'false' } },
      ],
      edges: [
        e('alarm', 1, 'an1', 'out', 'an2'),
        e('alarm', 2, 'an2', 'true', 'an3'),
        e('alarm', 3, 'an3', 'out', 'an4'),
        e('alarm', 4, 'an2', 'false', 'an5'),
        e('alarm', 5, 'an5', 'out', 'an6'),
      ],
    },
    {
      id: 'fl_ticker', name: 'ticker', enabled: true,
      nodes: [
        { id: 'tn1', type: 'timer', name: '定时器', x: 20, y: 40, config: { periodMs: 200 } },
        { id: 'tn2', type: 'set_var', name: '计数', x: 200, y: 40, config: { variableId: 'v_counter', op: '+=', value: '1' } },
        { id: 'tn3', type: 'condition', name: '计数 >= 3', x: 380, y: 40, config: { variableId: 'v_counter', op: '>=', value: '3' } },
        { id: 'tn4', type: 'set_text', name: '显示 COUNT3', x: 560, y: 40, config: { targetWidgetId: 'status_label', text: 'COUNT3' } },
      ],
      edges: [
        e('ticker', 1, 'tn1', 'out', 'tn2'),
        e('ticker', 2, 'tn2', 'out', 'tn3'),
        e('ticker', 3, 'tn3', 'true', 'tn4'),
      ],
    },
    {
      id: 'fl_delayed', name: 'delayed', enabled: true,
      nodes: [
        { id: 'dn1', type: 'trigger', name: '合成触发', x: 20, y: 40, config: { widgetId: 'btn_synth', trigger: 'click' } },
        { id: 'dn2', type: 'log', name: '日志', x: 200, y: 40, config: { message: 'start' } },
        { id: 'dn3', type: 'delay', name: '延时 150ms', x: 380, y: 40, config: { delayMs: 150 } },
        { id: 'dn4', type: 'set_var', name: '目标=77', x: 560, y: 40, config: { variableId: 'v_target', op: '=', value: '77' } },
        { id: 'dn5', type: 'goto_page', name: '跳转第二页', x: 740, y: 40, config: { pageId: 'pg_second' } },
        { id: 'dn6', type: 'call_c', name: '调用 FlowHook', x: 920, y: 40, config: { functionName: 'FlowHook' } },
      ],
      edges: [
        e('delayed', 1, 'dn1', 'out', 'dn2'),
        e('delayed', 2, 'dn2', 'out', 'dn3'),
        e('delayed', 3, 'dn3', 'out', 'dn4'),
        e('delayed', 4, 'dn4', 'out', 'dn5'),
        e('delayed', 5, 'dn5', 'out', 'dn6'),
      ],
    },
    {
      id: 'fl_extra', name: 'extra', enabled: true,
      nodes: [
        { id: 'en1', type: 'trigger', name: '附加触发', x: 20, y: 40, config: { widgetId: 'btn_extra', trigger: 'click' } },
        { id: 'en2', type: 'set_text', name: '改表格', x: 200, y: 40, config: { targetWidgetId: 'table1', text: 'A1' } },
        { id: 'en3', type: 'set_text', name: '改滚轮', x: 380, y: 40, config: { targetWidgetId: 'mode_roller', text: 'JOG' } },
      ],
      edges: [
        e('extra', 1, 'en1', 'out', 'en2'),
        e('extra', 2, 'en2', 'out', 'en3'),
      ],
    },
  ];

  return {
    schemaVersion: 1,
    id: 'proj_v11_verify',
    name: 'v11 verify',
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
    screen: { preset: '800x480', baseWidth: 800, baseHeight: 480, orientation: 'landscape', colorFormat: 'RGB565' },
    pages: [
      { id: 'pg_main', name: 'main', background: '@page', widgets: mainWidgets },
      { id: 'pg_second', name: 'second', background: '@page', widgets: secondWidgets },
    ],
    variables,
    assets: [],
    userCode: defaultUserCode('v11 verify'),
    startPageId: 'pg_main',
    themes: cloneDefaultThemes(),
    activeThemeId: 'dark-industrial',
    flows,
    comm: {
      connections: [
        { id: 'conn_rtu', name: 'RTU1', protocol: 'modbus_rtu', slaveId: 3, baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1 },
        { id: 'conn_tcp', name: 'TCP1', protocol: 'modbus_tcp', host: '10.0.0.5', port: 502, slaveId: 5 },
      ],
    },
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

describe('1.1 代码生成：新控件 / 自动布局 / 流程 / 回放 / 通信 / 主题', () => {
  const project = createV11VerifyProject();

  it('验证工程通过校验且无错误无警告', () => {
    const issues = validateProject(project);
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(issues.filter((i) => i.level === 'warning')).toEqual([]);
  });

  it('生成完整 1.1 文件清单并写出 exports/v11-export.zip（供真实 LVGL 编译运行验证）', async () => {
    const res = await writeZip(project, path.join(OUT_DIR, 'v11-export.zip'));
    const paths = res.files.map((f) => f.path);
    for (const required of [
      'TouchUI/ui.c', 'TouchUI/ui.h', 'TouchUI/ui_theme.h', 'TouchUI/ui_events.c', 'TouchUI/ui_events.h',
      'TouchUI/ui_variables.c', 'TouchUI/ui_variables.h', 'TouchUI/ui_flows.c', 'TouchUI/ui_flows.h',
      'TouchUI/ui_replay.c', 'TouchUI/ui_replay.h', 'TouchUI/ui_comm.c', 'TouchUI/ui_comm.h',
      'TouchUI/ui_user.c', 'TouchUI/ui_user.h', 'TouchUI/ui_user_weak.c',
      'TouchUI/screens/screen_p_main.c', 'TouchUI/screens/screen_p_second.c',
      'TouchUI/port/lv_conf.example.h', 'TouchUI/README.md',
    ]) {
      expect(paths, required).toContain(required);
    }
    expect(res.warnings).toEqual([]);
  });

  it('生成代码包含新控件、Flex/Grid、主题令牌解析与流程触发/合成事件绑定', async () => {
    const res = await buildExport(project);
    const text = (p: string) => String(res.files.find((f) => f.path === p)?.content ?? '');
    const uiH = text('TouchUI/ui.h');
    expect(uiH).toContain('#include "ui_theme.h"');
    expect(uiH).toContain('#include "ui_flows.h"');
    expect(uiH).toContain('#include "ui_replay.h"');
    expect(uiH).toContain('#include "ui_comm.h"');
    const themeH = text('TouchUI/ui_theme.h');
    expect(themeH).toContain('#define UI_COLOR_PRIMARY 0x3B82F6');
    expect(themeH).toContain('#define UI_COLOR_PANEL 0x111D2F');
    expect(themeH).toContain('#define UI_COLOR_DANGER 0xEF4444');
    expect(themeH).toContain('#define UI_THEME_NAME "深色工业"');

    const screens = text('TouchUI/screens/screen_p_main.c');
    expect(screens).toContain('lv_table_create');
    expect(screens).toContain('lv_table_set_cell_value(o, 1, 1, "2")');
    expect(screens).toContain('lv_calendar_create');
    expect(screens).toContain('lv_calendar_set_showed_date(o, 2026, 12)');
    expect(screens).toContain('lv_qrcode_create');
    expect(screens).toContain('lv_qrcode_update(o, "https://touchui.studio"');
    expect(screens).toContain('lv_roller_create');
    expect(screens).toContain('lv_list_create');
    expect(screens).toContain('lv_obj_set_flex_flow(o, LV_FLEX_FLOW_ROW)');
    expect(screens).toContain('lv_obj_set_grid_dsc_array(o, ui_grid_');
    expect(screens).toContain('lv_obj_set_grid_cell(o, LV_GRID_ALIGN_START, 1, 1, LV_GRID_ALIGN_START, 0, 1)');
    // 令牌 "@primary" 已解析为 #3B82F6
    expect(screens).toContain('lv_color_hex(0x3B82F6)');
    // 页面背景 "@page" -> #0B1322
    expect(screens).toContain('lv_color_hex(0x0B1322)');
    // 布局子控件创建在父容器下
    expect(screens).toContain('lv_label_create(ui_w_p_main_11_panel)');
    expect(screens).toContain('lv_label_create(ui_w_p_main_14_panel)');

    const events = text('TouchUI/ui_events.c');
    expect(events).toContain('UserHook();');
    expect(events).toContain('ui_flow_f_alarm_n1_trigger(); /* 触发逻辑流程 */');
    // btn_synth / btn_extra 没有显式事件，由流程触发补挂合成事件
    expect(events).toContain('逻辑流程触发');
    expect(events).toContain('ui_flow_f_delayed_n1_trigger();');
    expect(events).toContain('ui_flow_f_extra_n1_trigger();');

    const flowsC = text('TouchUI/ui_flows.c');
    expect(flowsC).toContain('void ui_flow_f_alarm_n2_condition(void)');
    expect(flowsC).toContain('if(((ui_var_temp) > 45.0f))');
    expect(flowsC).toContain('ui_var_alarm_set(true);');
    expect(flowsC).toContain('lv_timer_set_repeat_count(t, 1);');
    expect(flowsC).toContain('lv_timer_create(ui_flow_f_ticker_n1_timer_timer_cb, 200, NULL)');
    expect(flowsC).toContain('ui_nav_to_page(UI_PAGE_P_SECOND);');
    expect(flowsC).toContain('FlowHook();');
    expect(flowsC).toContain('lv_table_set_cell_value(ui_w_p_main_5_table, 0, 0, "A1")');
    expect(flowsC).toContain('lv_roller_set_selected(ui_w_p_main_4_roller, 2, LV_ANIM_OFF)');

    const replayC = text('TouchUI/ui_replay.c');
    expect(replayC).toContain('static const float ui_replay_csv_level[]');
    expect(replayC).toContain('lv_timer_create(ui_replay_csv_level_cb, 100, NULL)');
    expect(replayC).toContain('ui_replay_t += 0.01f;');
    expect(replayC).toContain('ui_var_wave_set((40.0f + (10.0f * sinf((ui_replay_t / 2.0f)))));');

    const commC = text('TouchUI/ui_comm.c');
    expect(commC).toContain('{ "temp", "RTU1", "modbus_rtu", 3, 4, 0, 0.1f, 0.0f } /* 0 */');
    expect(commC).toContain('{ "alarm", "RTU1", "modbus_rtu", 3, 1, 7, 1.0f, 0.0f } /* 1 */');
    expect(commC).toContain('{ "target", "TCP1", "modbus_tcp", 5, 3, 5, 1.0f, 0.0f } /* 2 */');
    expect(text('TouchUI/ui_comm.h')).toContain('extern const ui_comm_binding_t ui_comm_bindings[];');

    const readme = text('TouchUI/README.md');
    expect(readme).toContain('ui_flows.c');
    expect(readme).toContain('ui_comm.c');
    expect(readme).toContain('ui_theme.h');
    expect(text('TouchUI/port/lv_conf.example.h')).toContain('#define LV_USE_TABLE 1');
    expect(text('TouchUI/port/lv_conf.example.h')).toContain('#define LV_USE_QRCODE 1');
  });
});

describe('内置模板导出验证', () => {
  for (const tpl of PROJECT_TEMPLATES) {
    it(`模板「${tpl.name}」可导出完整工程且无警告（写出 exports/templates/${tpl.id}-export.zip）`, async () => {
      const p = tpl.build();
      const res = await writeZip(p, path.join(OUT_DIR, 'templates', `${tpl.id}-export.zip`));
      const paths = res.files.map((f) => f.path);
      for (const required of ['TouchUI/ui.c', 'TouchUI/ui_flows.c', 'TouchUI/ui_replay.c', 'TouchUI/ui_comm.c', 'TouchUI/ui_theme.h']) {
        expect(paths, required).toContain(required);
      }
      expect(res.warnings).toEqual([]);
      const all = res.files.map((f) => String(f.content)).join('\n');
      for (const common of ['lv_table_create', 'lv_qrcode_create', 'lv_roller_create', 'lv_obj_set_flex_flow', 'lv_obj_set_grid_dsc_array', 'lv_timer_create', 'ui_comm_build_request', 'ui_replay_t', 'lv_table_set_cell_value']) {
        expect(all, `${tpl.id} 缺少 ${common}`).toContain(common);
      }
      const extra: Record<string, string[]> = {
        oven: ['lv_calendar_create', 'lv_list_create', 'ui_replay_csv_profile', 'modbus_rtu', 'sinf('],
        vfd: ['lv_chart_create', 'lv_list_create', 'ui_replay_csv_current', 'modbus_tcp', 'ui_comm_crc16'],
        evse: ['lv_arc_create', 'lv_calendar_create', 'ui_replay_csv_soc', 'modbus_rtu', 'sinf('],
      };
      for (const sym of extra[tpl.id] ?? []) expect(all, `${tpl.id} 缺少 ${sym}`).toContain(sym);
    });
  }
});
