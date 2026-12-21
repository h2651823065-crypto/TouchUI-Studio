import type {
  Action, CommConnection, Flow, FlowEdge, FlowNode, FlowNodeConfig, FlowNodeType, Page, Project, UiVariable, Widget, WidgetEvent,
} from '../types';
import { createVariable, createWidget, defaultUserCode, newId } from './defaults';

/* ============================== 构建辅助 ============================== */

function W(id: string, type: Widget['type'], over: Partial<Widget>): Widget {
  const base = createWidget(type, over.x ?? 0, over.y ?? 0);
  return {
    ...base,
    ...over,
    id,
    type,
    fontFamily: over.fontFamily ?? 'default',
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

function fn(id: string, type: FlowNodeType, name: string, x: number, y: number, config: FlowNodeConfig): FlowNode {
  return { id, type, name, x, y, config };
}

function edge(flowKey: string, idx: number, from: string, port: FlowEdge['port'], to: string): FlowEdge {
  return { id: `e_${flowKey}_${idx}`, from, port, to };
}

function page(id: string, name: string, background: string, widgets: Widget[]): Page {
  return { id, name, background, widgets };
}

function buildProject(name: string, pages: Page[], variables: UiVariable[], flows: Flow[], comm: CommConnection[], activeThemeId = 'dark-industrial'): Project {
  const base: Project = {
    schemaVersion: 1,
    id: newId('proj'),
    name,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    screen: { preset: '800x480', baseWidth: 800, baseHeight: 480, orientation: 'landscape', colorFormat: 'RGB565' },
    pages,
    variables,
    assets: [],
    userCode: defaultUserCode(name),
    startPageId: pages[0].id,
    themes: [
      {
        id: 'dark-industrial', name: '深色工业',
        tokens: {
          page: '#0b1322', panel: '#111d2f', surface: '#162539', text: '#e6eef9', muted: '#8ea3bf', primary: '#3b82f6',
          success: '#22c55e', warning: '#f59e0b', danger: '#ef4444', border: '#263a54', track: '#22344d',
        },
      },
      {
        id: 'light-workshop', name: '浅色车间',
        tokens: {
          page: '#eef2f7', panel: '#ffffff', surface: '#f1f5f9', text: '#0f172a', muted: '#64748b', primary: '#2563eb',
          success: '#16a34a', warning: '#d97706', danger: '#dc2626', border: '#cbd5e1', track: '#e2e8f0',
        },
      },
      {
        id: 'high-contrast', name: '高对比度（强光环境）',
        tokens: {
          page: '#000000', panel: '#111111', surface: '#1c1c1c', text: '#ffffff', muted: '#facc15', primary: '#00e5ff',
          success: '#00ff66', warning: '#ffcc00', danger: '#ff2d55', border: '#ffffff', track: '#333333',
        },
      },
    ],
    activeThemeId,
    flows,
    comm: { connections: comm },
  };
  return base;
}

const FLEX_TOP = { type: 'flex' as const, direction: 'row' as const, gap: 10, padding: 12, columns: 1, justify: 'spaceBetween' as const, align: 'center' as const };

/* ============================== 模板 1：恒温箱控制面板 ============================== */

function ovenTemplate(): Project {
  const P = { main: 'tpl_oven_p_main', set: 'tpl_oven_p_set' };
  const vars: UiVariable[] = [
    V('tpl_oven_v_temp', 'temp', 'float', '25.0', { unit: '℃', description: '箱内温度（正弦模拟，也可映射 Modbus 保持寄存器 0，缩放 0.1）', simMode: 'sine', simMin: 22, simMax: 78, simPeriod: 20 }),
    V('tpl_oven_v_hum', 'humidity', 'float', '45', { unit: '%', description: '箱内湿度（正弦模拟）', simMode: 'sine', simMin: 35, simMax: 65, simPeriod: 26 }),
    V('tpl_oven_v_target', 'target', 'int', '60', { unit: '℃', description: '目标温度（滑块设置）', simMode: 'manual', simMin: 20, simMax: 100 }),
    V('tpl_oven_v_power', 'power', 'bool', 'false', { description: '加热开关', simMode: 'manual' }),
    V('tpl_oven_v_alarm', 'alarm', 'bool', 'false', { description: '超温报警（逻辑流程写入）', simMode: 'manual' }),
    V('tpl_oven_v_mode', 'mode', 'int', '0', { description: '运行模式 0=AUTO 1=MANUAL 2=JOG（滚轮绑定）', simMode: 'manual', simMin: 0, simMax: 2 }),
    V('tpl_oven_v_duty', 'duty', 'float', '0', { unit: '%', description: '加热占空比（表达式脚本 f(t)）', simMode: 'expr', script: '50 + 25 * sin(t / 4)' }),
    V('tpl_oven_v_profile', 'profile', 'int', '0', { unit: '℃', description: '升温曲线（CSV 回放数据）', simMode: 'csv', csv: { intervalMs: 800, loop: true, values: [25, 35, 50, 65, 75, 80, 70, 55, 40, 30] } }),
    V('tpl_oven_v_runtime', 'runtime', 'int', '0', { unit: 's', description: '累计运行秒数（定时器流程每秒 +1）', simMode: 'manual' }),
  ];

  const mainBg = '@page';
  const mainWidgets: Widget[] = [
    // 顶栏：Flex Row 自动布局
    W('tpl_oven_top', 'panel', {
      name: '顶栏', x: 0, y: 0, w: 800, h: 60, bgColor: '@panel', radius: 0, borderWidth: 0, layout: { ...FLEX_TOP },
    }),
    W('tpl_oven_title', 'label', {
      name: '标题', x: 12, y: 14, w: 300, h: 32, text: 'OVEN CONTROL', fontSize: 20, textColor: '@text', bgOpacity: 0, parentId: 'tpl_oven_top',
    }),
    W('tpl_oven_lbl_state', 'label', {
      name: '状态文字', x: 330, y: 15, w: 180, h: 30, text: 'NORMAL', fontSize: 15, textColor: '@success', textAlign: 'center', bgOpacity: 0, parentId: 'tpl_oven_top',
    }),
    W('tpl_oven_btn_set', 'button', {
      name: '设置按钮', x: 678, y: 13, w: 110, h: 34, text: 'SETTINGS', fontSize: 14, bgColor: '@primary', textColor: '#ffffff', radius: 8, textAlign: 'center',
      events: [ev('tpl_oven_ev_set', 'click', [{ type: 'goto_page', pageId: P.set }])], parentId: 'tpl_oven_top',
    }),

    // 数据卡片：Grid 3 列自动布局（2 行：标题 + 数值）
    W('tpl_oven_grid', 'panel', {
      name: '数据网格', x: 16, y: 72, w: 768, h: 180, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'grid', direction: 'row', gap: 10, padding: 10, columns: 3, justify: 'start', align: 'start' },
    }),
    W('tpl_oven_lbl_temp', 'label', { name: '温度标题', x: 27, y: 83, w: 200, h: 22, text: 'TEMPERATURE', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_oven_grid' }),
    W('tpl_oven_lbl_hum', 'label', { name: '湿度标题', x: 279, y: 83, w: 200, h: 22, text: 'HUMIDITY', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_oven_grid' }),
    W('tpl_oven_lbl_duty', 'label', { name: '占空比标题', x: 531, y: 83, w: 200, h: 22, text: 'HEATER DUTY', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_oven_grid' }),
    W('tpl_oven_val_temp', 'value', {
      name: '温度数值', x: 27, y: 167, w: 220, h: 50, value: 25, decimals: 1, unit: '℃', fontSize: 30, textColor: '@primary', bgOpacity: 0,
      binding: { variableId: 'tpl_oven_v_temp', mode: 'readOnly' }, parentId: 'tpl_oven_grid',
    }),
    W('tpl_oven_val_hum', 'value', {
      name: '湿度数值', x: 279, y: 167, w: 220, h: 50, value: 45, decimals: 0, unit: '%', fontSize: 30, textColor: '#22d3ee', bgOpacity: 0,
      binding: { variableId: 'tpl_oven_v_hum', mode: 'readOnly' }, parentId: 'tpl_oven_grid',
    }),
    W('tpl_oven_val_duty', 'value', {
      name: '占空比数值', x: 531, y: 167, w: 220, h: 50, value: 50, decimals: 0, unit: '%', fontSize: 30, textColor: '@warning', bgOpacity: 0,
      binding: { variableId: 'tpl_oven_v_duty', mode: 'readOnly' }, parentId: 'tpl_oven_grid',
    }),

    // 控制条：Flex Row
    W('tpl_oven_bar', 'panel', {
      name: '控制条', x: 16, y: 264, w: 768, h: 84, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'flex', direction: 'row', gap: 14, padding: 12, columns: 1, justify: 'start', align: 'center' },
    }),
    W('tpl_oven_lbl_heat', 'label', { name: '加热标签', x: 29, y: 294, w: 90, h: 24, text: 'HEAT', fontSize: 14, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_oven_bar' }),
    W('tpl_oven_sw_power', 'switch', {
      name: '加热开关', x: 133, y: 290, w: 62, h: 32, checked: false, color: '@success', trackColor: '@track', knobColor: '#f8fafc',
      binding: { variableId: 'tpl_oven_v_power', mode: 'twoWay' }, parentId: 'tpl_oven_bar',
    }),
    W('tpl_oven_led_alarm', 'led', {
      name: '报警灯', x: 209, y: 293, w: 26, h: 26, on: false, color: '@danger', offColor: '#475569',
      binding: { variableId: 'tpl_oven_v_alarm', mode: 'readOnly' }, parentId: 'tpl_oven_bar',
    }),
    W('tpl_oven_lbl_alarm', 'label', { name: '报警标签', x: 249, y: 294, w: 90, h: 24, text: 'ALARM', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_oven_bar' }),
    W('tpl_oven_sl_target', 'slider', {
      name: '目标温度滑块', x: 353, y: 290, w: 200, h: 32, min: 20, max: 100, step: 1, value: 60, color: '@primary', trackColor: '@track', knobColor: '#f8fafc',
      binding: { variableId: 'tpl_oven_v_target', mode: 'twoWay' }, parentId: 'tpl_oven_bar',
    }),
    W('tpl_oven_val_target', 'value', {
      name: '目标温度数值', x: 567, y: 287, w: 120, h: 36, value: 60, decimals: 0, unit: '℃', fontSize: 20, textColor: '@text', bgOpacity: 0,
      binding: { variableId: 'tpl_oven_v_target', mode: 'readOnly' }, parentId: 'tpl_oven_bar',
    }),

    // 底部：滚轮面板（Flex）+ 列表 + 二维码
    W('tpl_oven_rollerp', 'panel', {
      name: '模式滚轮面板', x: 16, y: 360, w: 176, h: 104, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'flex', direction: 'row', gap: 8, padding: 10, columns: 1, justify: 'center', align: 'center' },
    }),
    W('tpl_oven_roller_mode', 'roller', {
      name: '运行模式', x: 27, y: 371, w: 154, h: 82, options: ['AUTO', 'MANUAL', 'JOG'], selectedIndex: 0, fontSize: 15, textColor: '@text', bgColor: '@surface', color: '@primary',
      radius: 8, textAlign: 'center', binding: { variableId: 'tpl_oven_v_mode', mode: 'twoWay' }, parentId: 'tpl_oven_rollerp',
    }),
    W('tpl_oven_list', 'list', {
      name: '快捷列表', x: 204, y: 360, w: 150, h: 104, options: ['PROFILE RUN', 'ALARM LOG', 'MAINTENANCE'], selectedIndex: 0, fontSize: 13,
      textColor: '@text', bgColor: '@surface', color: '@primary', borderWidth: 1, borderColor: '@border', radius: 10,
    }),
    W('tpl_oven_qr', 'qrcode', {
      name: '说明书二维码', x: 368, y: 356, w: 112, h: 112, text: 'https://touchui.studio/oven/1', bgColor: '#ffffff', textColor: '#0f172a', radius: 0,
    }),
    W('tpl_oven_lbl_qr', 'label', {
      name: '二维码说明', x: 492, y: 400, w: 120, h: 40, text: 'SCAN FOR MANUAL', fontSize: 13, textColor: '@muted', bgOpacity: 0,
    }),
    W('tpl_oven_val_profile', 'value', {
      name: '曲线当前值', x: 628, y: 368, w: 156, h: 44, value: 25, decimals: 0, unit: '℃', fontSize: 26, textColor: '@warning', bgOpacity: 0,
      binding: { variableId: 'tpl_oven_v_profile', mode: 'readOnly' },
    }),
    W('tpl_oven_lbl_profile', 'label', {
      name: '曲线说明', x: 628, y: 414, w: 156, h: 22, text: 'CSV PROFILE', fontSize: 12, textColor: '@muted', textAlign: 'right', bgOpacity: 0,
    }),
  ];

  const setWidgets: Widget[] = [
    W('tpl_oven_set_top', 'panel', {
      name: '设置顶栏', x: 0, y: 0, w: 800, h: 60, bgColor: '@panel', radius: 0, borderWidth: 0, layout: { ...FLEX_TOP },
    }),
    W('tpl_oven_set_title', 'label', {
      name: '设置标题', x: 12, y: 14, w: 300, h: 32, text: 'SETTINGS', fontSize: 20, textColor: '@text', bgOpacity: 0, parentId: 'tpl_oven_set_top',
    }),
    W('tpl_oven_set_back', 'button', {
      name: '返回按钮', x: 678, y: 13, w: 110, h: 34, text: 'BACK', fontSize: 14, bgColor: '@surface', textColor: '@text', borderWidth: 1, borderColor: '@border', radius: 8, textAlign: 'center',
      events: [ev('tpl_oven_ev_back', 'click', [{ type: 'goto_page', pageId: P.main }])], parentId: 'tpl_oven_set_top',
    }),
    W('tpl_oven_set_cal', 'calendar', {
      name: '预约日期', x: 20, y: 78, w: 280, h: 232, selectedDate: '2026-12-21', fontSize: 14, textColor: '@text', bgColor: '@surface', borderWidth: 1, borderColor: '@border', radius: 10, color: '@primary',
    }),
    W('tpl_oven_set_lbl_table', 'label', { name: '曲线表标题', x: 316, y: 74, w: 220, h: 22, text: 'BAKE PROFILE', fontSize: 13, textColor: '@muted', bgOpacity: 0 }),
    W('tpl_oven_set_table', 'table', {
      name: '烘烤曲线表', x: 316, y: 100, w: 464, h: 154, rows: 4, cols: 3, fontSize: 13, textColor: '@text', color: '@primary', bgColor: '@surface', borderWidth: 1, borderColor: '@border', radius: 8,
      tableData: [['STEP', 'TEMP', 'TIME'], ['1', '50 C', '00:30'], ['2', '65 C', '01:00'], ['3', '75 C', '00:45']],
    }),
    W('tpl_oven_set_lbl_name', 'label', { name: '设备名标签', x: 316, y: 268, w: 200, h: 22, text: 'DEVICE NAME', fontSize: 13, textColor: '@muted', bgOpacity: 0 }),
    W('tpl_oven_set_name', 'textarea', {
      name: '设备名称输入', x: 316, y: 294, w: 240, h: 40, text: 'Oven-01', placeholder: 'Device name', maxLength: 24, fontSize: 15, textColor: '@text', bgColor: '@surface', borderWidth: 1, borderColor: '@border', radius: 8,
    }),
    W('tpl_oven_set_lbl_profile', 'label', { name: '曲线数值标签', x: 584, y: 268, w: 196, h: 22, text: 'CSV PROFILE TEMP', fontSize: 13, textColor: '@muted', bgOpacity: 0 }),
    W('tpl_oven_set_val_profile', 'value', {
      name: '曲线数值', x: 584, y: 294, w: 196, h: 44, value: 25, decimals: 0, unit: '℃', fontSize: 26, textColor: '@warning', bgOpacity: 0,
      binding: { variableId: 'tpl_oven_v_profile', mode: 'readOnly' },
    }),
    W('tpl_oven_set_list', 'list', {
      name: '维护菜单', x: 20, y: 326, w: 280, h: 134, options: ['AUTO TUNE', 'PID RESET', 'FACTORY RESET'], selectedIndex: 0, fontSize: 14,
      textColor: '@text', bgColor: '@surface', color: '@primary', borderWidth: 1, borderColor: '@border', radius: 10,
    }),
    W('tpl_oven_set_lbl_runtime', 'label', { name: '运行时间标签', x: 316, y: 350, w: 200, h: 22, text: 'RUNTIME (s)', fontSize: 13, textColor: '@muted', bgOpacity: 0 }),
    W('tpl_oven_set_val_runtime', 'value', {
      name: '运行时间', x: 316, y: 376, w: 200, h: 44, value: 0, decimals: 0, unit: 's', fontSize: 24, textColor: '@text', bgOpacity: 0,
      binding: { variableId: 'tpl_oven_v_runtime', mode: 'readOnly' },
    }),
  ];

  const flows: Flow[] = [
    {
      id: 'tpl_oven_flow_alarm', name: '超温联锁', enabled: true,
      nodes: [
        fn('tpl_oven_fn_trig', 'trigger', '加热开关变化', 30, 140, { widgetId: 'tpl_oven_sw_power', trigger: 'value_changed' }),
        fn('tpl_oven_fn_cond', 'condition', '温度 > 75', 240, 140, { variableId: 'tpl_oven_v_temp', op: '>', value: '75' }),
        fn('tpl_oven_fn_hi_text', 'set_text', '显示超温', 470, 60, { targetWidgetId: 'tpl_oven_lbl_state', text: 'OVERHEAT!' }),
        fn('tpl_oven_fn_hi_var', 'set_var', '置报警标志', 670, 60, { variableId: 'tpl_oven_v_alarm', op: '=', value: 'true' }),
        fn('tpl_oven_fn_ok_text', 'set_text', '显示正常', 470, 220, { targetWidgetId: 'tpl_oven_lbl_state', text: 'NORMAL' }),
        fn('tpl_oven_fn_ok_var', 'set_var', '清报警标志', 670, 220, { variableId: 'tpl_oven_v_alarm', op: '=', value: 'false' }),
      ],
      edges: [
        edge('oven_a', 1, 'tpl_oven_fn_trig', 'out', 'tpl_oven_fn_cond'),
        edge('oven_a', 2, 'tpl_oven_fn_cond', 'true', 'tpl_oven_fn_hi_text'),
        edge('oven_a', 3, 'tpl_oven_fn_hi_text', 'out', 'tpl_oven_fn_hi_var'),
        edge('oven_a', 4, 'tpl_oven_fn_cond', 'false', 'tpl_oven_fn_ok_text'),
        edge('oven_a', 5, 'tpl_oven_fn_ok_text', 'out', 'tpl_oven_fn_ok_var'),
      ],
    },
    {
      id: 'tpl_oven_flow_tick', name: '运行计时', enabled: true,
      nodes: [
        fn('tpl_oven_fn_timer', 'timer', '每 1000ms', 40, 120, { periodMs: 1000 }),
        fn('tpl_oven_fn_add', 'set_var', '运行秒数 +1', 280, 120, { variableId: 'tpl_oven_v_runtime', op: '+=', value: '1' }),
        fn('tpl_oven_fn_log', 'log', '记录日志', 500, 120, { message: 'oven runtime tick' }),
      ],
      edges: [
        edge('oven_b', 1, 'tpl_oven_fn_timer', 'out', 'tpl_oven_fn_add'),
        edge('oven_b', 2, 'tpl_oven_fn_add', 'out', 'tpl_oven_fn_log'),
      ],
    },
  ];

  const conn: CommConnection[] = [
    { id: 'tpl_oven_conn', name: '温控器 Modbus RTU', protocol: 'modbus_rtu', slaveId: 1, baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1 },
  ];
  const withComm = vars.map((v) => (v.id === 'tpl_oven_v_temp'
    ? { ...v, comm: { connectionId: 'tpl_oven_conn', register: 'holding' as const, address: 0, scale: 0.1, offset: 0 } }
    : v));

  return buildProject(
    '恒温箱控制面板（模板）',
    [
      page(P.main, '恒温箱监控', mainBg, mainWidgets),
      page(P.set, '运行设置', mainBg, setWidgets),
    ],
    withComm, flows, conn,
  );
}

/* ============================== 模板 2：变频器参数面板 ============================== */

function vfdTemplate(): Project {
  const P = { main: 'tpl_vfd_p_main', param: 'tpl_vfd_p_param' };
  const vars: UiVariable[] = [
    V('tpl_vfd_v_freq', 'freq_out', 'float', '0', { unit: 'Hz', description: '输出频率（表达式脚本 f(t)）', simMode: 'expr', script: '25 + 15 * sin(t / 3)' }),
    V('tpl_vfd_v_set', 'freq_set', 'float', '35', { unit: 'Hz', description: '频率设定（滑块绑定）', simMode: 'manual', simMin: 0, simMax: 50 }),
    V('tpl_vfd_v_current', 'current', 'float', '0', { unit: 'A', description: '输出电流（CSV 回放）', simMode: 'csv', csv: { intervalMs: 600, loop: true, values: [8.2, 9.1, 10.5, 12.4, 11.2, 9.8, 8.6, 7.9, 9.3, 11.8] } }),
    V('tpl_vfd_v_dcbus', 'dc_bus', 'float', '540', { unit: 'V', description: '直流母线电压（正弦模拟）', simMode: 'sine', simMin: 520, simMax: 560, simPeriod: 17 }),
    V('tpl_vfd_v_run', 'run', 'bool', 'false', { description: '运行命令', simMode: 'manual' }),
    V('tpl_vfd_v_fault', 'fault', 'bool', 'false', { description: '过流故障（流程写入）', simMode: 'manual' }),
    V('tpl_vfd_v_accel', 'accel_time', 'int', '3', { unit: 's', description: '加速时间', simMode: 'manual' }),
    V('tpl_vfd_v_mode', 'ctrl_mode', 'int', '0', { description: '控制模式 0=LOCAL 1=REMOTE 2=PID（滚轮绑定）', simMode: 'manual', simMin: 0, simMax: 2 }),
  ];

  const mainWidgets: Widget[] = [
    W('tpl_vfd_top', 'panel', {
      name: '顶栏', x: 0, y: 0, w: 800, h: 60, bgColor: '@panel', radius: 0, borderWidth: 0, layout: { ...FLEX_TOP },
    }),
    W('tpl_vfd_title', 'label', { name: '标题', x: 12, y: 14, w: 300, h: 32, text: 'VFD MONITOR', fontSize: 20, textColor: '@text', bgOpacity: 0, parentId: 'tpl_vfd_top' }),
    W('tpl_vfd_led_fault', 'led', {
      name: '故障灯', x: 480, y: 18, w: 24, h: 24, on: false, color: '@danger', offColor: '#475569',
      binding: { variableId: 'tpl_vfd_v_fault', mode: 'readOnly' }, parentId: 'tpl_vfd_top',
    }),
    W('tpl_vfd_lbl_fault', 'label', { name: '故障标签', x: 512, y: 18, w: 100, h: 24, text: 'FAULT', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_vfd_top' }),
    W('tpl_vfd_btn_param', 'button', {
      name: '参数按钮', x: 678, y: 13, w: 110, h: 34, text: 'PARAMS', fontSize: 14, bgColor: '@primary', textColor: '#ffffff', radius: 8, textAlign: 'center',
      events: [ev('tpl_vfd_ev_param', 'click', [{ type: 'goto_page', pageId: P.param }])], parentId: 'tpl_vfd_top',
    }),

    W('tpl_vfd_grid', 'panel', {
      name: '运行参数网格', x: 16, y: 72, w: 768, h: 196, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'grid', direction: 'row', gap: 12, padding: 12, columns: 2, justify: 'start', align: 'start' },
    }),
    W('tpl_vfd_val_freq', 'value', {
      name: '输出频率', x: 29, y: 85, w: 260, h: 60, value: 0, decimals: 1, unit: 'Hz', fontSize: 34, textColor: '@primary', bgOpacity: 0,
      binding: { variableId: 'tpl_vfd_v_freq', mode: 'readOnly' }, parentId: 'tpl_vfd_grid',
    }),
    W('tpl_vfd_val_current', 'value', {
      name: '输出电流', x: 406, y: 85, w: 260, h: 60, value: 0, decimals: 2, unit: 'A', fontSize: 34, textColor: '#22d3ee', bgOpacity: 0,
      binding: { variableId: 'tpl_vfd_v_current', mode: 'readOnly' }, parentId: 'tpl_vfd_grid',
    }),
    W('tpl_vfd_val_set', 'value', {
      name: '设定频率', x: 29, y: 176, w: 260, h: 60, value: 35, decimals: 1, unit: 'Hz', fontSize: 34, textColor: '@warning', bgOpacity: 0,
      binding: { variableId: 'tpl_vfd_v_set', mode: 'readOnly' }, parentId: 'tpl_vfd_grid',
    }),
    W('tpl_vfd_val_dcbus', 'value', {
      name: '母线电压', x: 406, y: 176, w: 260, h: 60, value: 540, decimals: 0, unit: 'V', fontSize: 34, textColor: '@success', bgOpacity: 0,
      binding: { variableId: 'tpl_vfd_v_dcbus', mode: 'readOnly' }, parentId: 'tpl_vfd_grid',
    }),

    W('tpl_vfd_chart', 'chart', {
      name: '输出频率趋势', x: 16, y: 284, w: 480, h: 180, chartPoints: [20, 28, 35, 42, 38, 30, 25, 33, 45, 52, 48, 40],
      chartMin: 0, chartMax: 50, color: '#38bdf8', gridColor: '#24364d', bgColor: '@surface', borderWidth: 1, borderColor: '@border', radius: 10,
      binding: { variableId: 'tpl_vfd_v_set', mode: 'readOnly' },
    }),

    W('tpl_vfd_ctrl', 'panel', {
      name: '控制面板', x: 512, y: 284, w: 272, h: 180, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'flex', direction: 'column', gap: 8, padding: 10, columns: 1, justify: 'start', align: 'start' },
    }),
    W('tpl_vfd_slider', 'slider', {
      name: '频率设定滑块', x: 523, y: 295, w: 240, h: 32, min: 0, max: 50, step: 1, value: 35, color: '@primary', trackColor: '@track', knobColor: '#f8fafc',
      binding: { variableId: 'tpl_vfd_v_set', mode: 'twoWay' }, parentId: 'tpl_vfd_ctrl',
    }),
    W('tpl_vfd_sw_run', 'switch', {
      name: '运行开关', x: 523, y: 335, w: 62, h: 32, checked: false, color: '@success', trackColor: '@track', knobColor: '#f8fafc',
      binding: { variableId: 'tpl_vfd_v_run', mode: 'twoWay' }, parentId: 'tpl_vfd_ctrl',
    }),
    W('tpl_vfd_lbl_state', 'label', {
      name: '运行状态', x: 523, y: 375, w: 220, h: 28, text: 'STOPPED', fontSize: 16, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_vfd_ctrl',
    }),
    W('tpl_vfd_btn_reset', 'button', {
      name: '故障复位', x: 523, y: 411, w: 120, h: 38, text: 'RESET', fontSize: 15, bgColor: '#b91c1c', textColor: '#ffffff', radius: 8, textAlign: 'center',
      events: [ev('tpl_vfd_ev_reset', 'click', [{ type: 'set_var', variableId: 'tpl_vfd_v_fault', value: 'false' }])], parentId: 'tpl_vfd_ctrl',
    }),
  ];

  const paramWidgets: Widget[] = [
    W('tpl_vfd_param_top', 'panel', {
      name: '参数顶栏', x: 0, y: 0, w: 800, h: 60, bgColor: '@panel', radius: 0, borderWidth: 0, layout: { ...FLEX_TOP },
    }),
    W('tpl_vfd_param_title', 'label', { name: '参数标题', x: 12, y: 14, w: 320, h: 32, text: 'PARAMETERS', fontSize: 20, textColor: '@text', bgOpacity: 0, parentId: 'tpl_vfd_param_top' }),
    W('tpl_vfd_param_back', 'button', {
      name: '返回按钮', x: 678, y: 13, w: 110, h: 34, text: 'BACK', fontSize: 14, bgColor: '@surface', textColor: '@text', borderWidth: 1, borderColor: '@border', radius: 8, textAlign: 'center',
      events: [ev('tpl_vfd_ev_back', 'click', [{ type: 'goto_page', pageId: P.main }])], parentId: 'tpl_vfd_param_top',
    }),
    W('tpl_vfd_table', 'table', {
      name: '参数表', x: 16, y: 78, w: 456, h: 160, rows: 5, cols: 3, fontSize: 13, textColor: '@text', color: '@primary', bgColor: '@surface', borderWidth: 1, borderColor: '@border', radius: 8,
      tableData: [['PARAM', 'VALUE', 'UNIT'], ['ACCEL', '3.0', 's'], ['DECEL', '3.0', 's'], ['MAX FREQ', '50.0', 'Hz'], ['CARRIER', '4.0', 'kHz']],
    }),
    W('tpl_vfd_rollerp', 'panel', {
      name: '模式面板', x: 492, y: 78, w: 150, h: 160, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'flex', direction: 'row', gap: 8, padding: 10, columns: 1, justify: 'center', align: 'center' },
    }),
    W('tpl_vfd_roller', 'roller', {
      name: '控制模式', x: 503, y: 89, w: 128, h: 138, options: ['LOCAL', 'REMOTE', 'PID'], selectedIndex: 0, fontSize: 15, textColor: '@text', bgColor: '@surface', color: '@primary',
      radius: 8, textAlign: 'center', binding: { variableId: 'tpl_vfd_v_mode', mode: 'twoWay' }, parentId: 'tpl_vfd_rollerp',
    }),
    W('tpl_vfd_qr', 'qrcode', {
      name: '手册二维码', x: 664, y: 78, w: 120, h: 120, text: 'https://touchui.studio/vfd', bgColor: '#ffffff', textColor: '#0f172a', radius: 0,
    }),
    W('tpl_vfd_lbl_qr', 'label', { name: '二维码说明', x: 660, y: 204, w: 130, h: 26, text: 'SCAN MANUAL', fontSize: 13, textColor: '@muted', textAlign: 'center', bgOpacity: 0 }),
    W('tpl_vfd_list', 'list', {
      name: '功能列表', x: 16, y: 254, w: 200, h: 206, options: ['START', 'STOP', 'JOG', 'RESET'], selectedIndex: 0, fontSize: 14,
      textColor: '@text', bgColor: '@surface', color: '@primary', borderWidth: 1, borderColor: '@border', radius: 10,
    }),
    W('tpl_vfd_lbl_tip', 'label', {
      name: '提示文字', x: 240, y: 270, w: 520, h: 120,
      text: 'Modbus TCP 192.168.1.10:502  slave 1\nHolding 1: freq_set (x0.01)  Input 2: current (x0.1)\nFlow: timer 500ms checks current > 12A -> fault\nCSV replay: current samples every 600ms',
      fontSize: 14, textColor: '@muted', bgOpacity: 0,
    }),
  ];

  const flows: Flow[] = [
    {
      id: 'tpl_vfd_flow_run', name: '启停状态显示', enabled: true,
      nodes: [
        fn('tpl_vfd_fn_trig', 'trigger', '运行开关变化', 30, 140, { widgetId: 'tpl_vfd_sw_run', trigger: 'value_changed' }),
        fn('tpl_vfd_fn_cond', 'condition', 'run == true', 240, 140, { variableId: 'tpl_vfd_v_run', op: '==', value: 'true' }),
        fn('tpl_vfd_fn_run', 'set_text', '显示 RUNNING', 470, 60, { targetWidgetId: 'tpl_vfd_lbl_state', text: 'RUNNING' }),
        fn('tpl_vfd_fn_stop', 'set_text', '显示 STOPPED', 470, 220, { targetWidgetId: 'tpl_vfd_lbl_state', text: 'STOPPED' }),
      ],
      edges: [
        edge('vfd_a', 1, 'tpl_vfd_fn_trig', 'out', 'tpl_vfd_fn_cond'),
        edge('vfd_a', 2, 'tpl_vfd_fn_cond', 'true', 'tpl_vfd_fn_run'),
        edge('vfd_a', 3, 'tpl_vfd_fn_cond', 'false', 'tpl_vfd_fn_stop'),
      ],
    },
    {
      id: 'tpl_vfd_flow_fault', name: '过流检测', enabled: true,
      nodes: [
        fn('tpl_vfd_fn_timer', 'timer', '每 500ms', 40, 120, { periodMs: 500 }),
        fn('tpl_vfd_fn_oc', 'condition', 'current > 12', 280, 120, { variableId: 'tpl_vfd_v_current', op: '>', value: '12' }),
        fn('tpl_vfd_fn_oc_t', 'set_var', '置故障', 520, 50, { variableId: 'tpl_vfd_v_fault', op: '=', value: 'true' }),
        fn('tpl_vfd_fn_oc_f', 'set_var', '清故障', 520, 200, { variableId: 'tpl_vfd_v_fault', op: '=', value: 'false' }),
      ],
      edges: [
        edge('vfd_b', 1, 'tpl_vfd_fn_timer', 'out', 'tpl_vfd_fn_oc'),
        edge('vfd_b', 2, 'tpl_vfd_fn_oc', 'true', 'tpl_vfd_fn_oc_t'),
        edge('vfd_b', 3, 'tpl_vfd_fn_oc', 'false', 'tpl_vfd_fn_oc_f'),
      ],
    },
  ];

  const conn: CommConnection[] = [
    { id: 'tpl_vfd_conn', name: '变频器 Modbus TCP', protocol: 'modbus_tcp', host: '192.168.1.10', port: 502, slaveId: 1 },
  ];
  const withComm = vars.map((v) => {
    if (v.id === 'tpl_vfd_v_set') return { ...v, comm: { connectionId: 'tpl_vfd_conn', register: 'holding' as const, address: 1, scale: 0.01, offset: 0 } };
    if (v.id === 'tpl_vfd_v_current') return { ...v, comm: { connectionId: 'tpl_vfd_conn', register: 'input' as const, address: 2, scale: 0.1, offset: 0 } };
    return v;
  });

  return buildProject(
    '变频器参数面板（模板）',
    [
      page(P.main, '运行监控', '@page', mainWidgets),
      page(P.param, '参数配置', '@page', paramWidgets),
    ],
    withComm, flows, conn,
  );
}

/* ============================== 模板 3：充电桩监控面板 ============================== */

function evseTemplate(): Project {
  const P = { main: 'tpl_evse_p_main', rec: 'tpl_evse_p_rec' };
  const vars: UiVariable[] = [
    V('tpl_evse_v_voltage', 'voltage', 'float', '230', { unit: 'V', description: '充电电压（正弦模拟）', simMode: 'sine', simMin: 220, simMax: 240, simPeriod: 14 }),
    V('tpl_evse_v_current', 'current', 'float', '0', { unit: 'A', description: '充电电流（表达式脚本 f(t)）', simMode: 'expr', script: '16 * (0.5 + 0.5 * sin(t / 2))' }),
    V('tpl_evse_v_power', 'power', 'float', '0', { unit: 'kW', description: '充电功率（表达式脚本 f(t)）', simMode: 'expr', script: '(230 * 16 * (0.5 + 0.5 * sin(t / 2))) / 1000' }),
    V('tpl_evse_v_soc', 'soc', 'float', '18', { unit: '%', description: '电池 SOC（CSV 回放数据）', simMode: 'csv', csv: { intervalMs: 700, loop: true, values: [18, 26, 35, 44, 52, 61, 69, 76, 83, 89, 94, 98] } }),
    V('tpl_evse_v_charging', 'charging', 'bool', 'true', { description: '充电中标志', simMode: 'manual' }),
    V('tpl_evse_v_fee', 'fee', 'float', '0', { unit: 'CNY', description: '累计费用（表达式脚本 f(t)）', simMode: 'expr', script: 't * 0.12' }),
    V('tpl_evse_v_gun', 'gun', 'int', '0', { description: '充电枪 0=GUN A 1=GUN B（滚轮绑定）', simMode: 'manual', simMin: 0, simMax: 1 }),
  ];

  const mainWidgets: Widget[] = [
    W('tpl_evse_top', 'panel', {
      name: '顶栏', x: 0, y: 0, w: 800, h: 60, bgColor: '@panel', radius: 0, borderWidth: 0, layout: { ...FLEX_TOP },
    }),
    W('tpl_evse_title', 'label', { name: '标题', x: 12, y: 14, w: 300, h: 32, text: 'EV CHARGER', fontSize: 20, textColor: '@text', bgOpacity: 0, parentId: 'tpl_evse_top' }),
    W('tpl_evse_lbl_status', 'label', {
      name: '状态文字', x: 330, y: 15, w: 180, h: 30, text: 'CHARGING', fontSize: 15, textColor: '@success', textAlign: 'center', bgOpacity: 0, parentId: 'tpl_evse_top',
    }),
    W('tpl_evse_btn_rec', 'button', {
      name: '记录按钮', x: 678, y: 13, w: 110, h: 34, text: 'RECORDS', fontSize: 14, bgColor: '@primary', textColor: '#ffffff', radius: 8, textAlign: 'center',
      events: [ev('tpl_evse_ev_rec', 'click', [{ type: 'goto_page', pageId: P.rec }])], parentId: 'tpl_evse_top',
    }),

    W('tpl_evse_grid', 'panel', {
      name: '电气参数网格', x: 16, y: 72, w: 768, h: 186, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'grid', direction: 'row', gap: 10, padding: 10, columns: 3, justify: 'start', align: 'start' },
    }),
    W('tpl_evse_lbl_v', 'label', { name: '电压标题', x: 27, y: 83, w: 200, h: 22, text: 'VOLTAGE', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_evse_grid' }),
    W('tpl_evse_lbl_c', 'label', { name: '电流标题', x: 279, y: 83, w: 200, h: 22, text: 'CURRENT', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_evse_grid' }),
    W('tpl_evse_lbl_p', 'label', { name: '功率标题', x: 531, y: 83, w: 200, h: 22, text: 'POWER', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_evse_grid' }),
    W('tpl_evse_val_v', 'value', {
      name: '电压数值', x: 27, y: 170, w: 220, h: 50, value: 230, decimals: 1, unit: 'V', fontSize: 30, textColor: '@primary', bgOpacity: 0,
      binding: { variableId: 'tpl_evse_v_voltage', mode: 'readOnly' }, parentId: 'tpl_evse_grid',
    }),
    W('tpl_evse_val_c', 'value', {
      name: '电流数值', x: 279, y: 170, w: 220, h: 50, value: 0, decimals: 1, unit: 'A', fontSize: 30, textColor: '#22d3ee', bgOpacity: 0,
      binding: { variableId: 'tpl_evse_v_current', mode: 'readOnly' }, parentId: 'tpl_evse_grid',
    }),
    W('tpl_evse_val_p', 'value', {
      name: '功率数值', x: 531, y: 170, w: 220, h: 50, value: 0, decimals: 2, unit: 'kW', fontSize: 30, textColor: '@warning', bgOpacity: 0,
      binding: { variableId: 'tpl_evse_v_power', mode: 'readOnly' }, parentId: 'tpl_evse_grid',
    }),

    W('tpl_evse_socpanel', 'panel', {
      name: 'SOC 面板', x: 16, y: 270, w: 300, h: 194, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'flex', direction: 'row', gap: 12, padding: 12, columns: 1, justify: 'center', align: 'center' },
    }),
    W('tpl_evse_arc_soc', 'arc', {
      name: 'SOC 仪表', x: 29, y: 292, w: 150, h: 150, min: 0, max: 100, step: 1, value: 18, thickness: 14, color: '@success', trackColor: '@track', showValue: false,
      binding: { variableId: 'tpl_evse_v_soc', mode: 'readOnly' }, parentId: 'tpl_evse_socpanel',
    }),
    W('tpl_evse_val_soc', 'value', {
      name: 'SOC 数值', x: 191, y: 345, w: 110, h: 44, value: 18, decimals: 0, unit: '%', fontSize: 28, textColor: '@text', textAlign: 'center', bgOpacity: 0,
      binding: { variableId: 'tpl_evse_v_soc', mode: 'readOnly' }, parentId: 'tpl_evse_socpanel',
    }),

    W('tpl_evse_ctrl', 'panel', {
      name: '充电控制', x: 328, y: 270, w: 204, h: 194, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'flex', direction: 'column', gap: 8, padding: 8, columns: 1, justify: 'start', align: 'start' },
    }),
    W('tpl_evse_sw_charge', 'switch', {
      name: '充电开关', x: 337, y: 279, w: 62, h: 32, checked: true, color: '@success', trackColor: '@track', knobColor: '#f8fafc',
      binding: { variableId: 'tpl_evse_v_charging', mode: 'twoWay' }, parentId: 'tpl_evse_ctrl',
    }),
    W('tpl_evse_val_fee', 'value', {
      name: '累计费用', x: 337, y: 319, w: 186, h: 36, value: 0, decimals: 2, unit: 'CNY', fontSize: 20, textColor: '@text', bgOpacity: 0,
      binding: { variableId: 'tpl_evse_v_fee', mode: 'readOnly' }, parentId: 'tpl_evse_ctrl',
    }),
    W('tpl_evse_roller_gun', 'roller', {
      name: '充电枪选择', x: 337, y: 363, w: 156, h: 88, options: ['GUN A', 'GUN B'], selectedIndex: 0, fontSize: 15, textColor: '@text', bgColor: '@surface', color: '@primary',
      radius: 8, textAlign: 'center', binding: { variableId: 'tpl_evse_v_gun', mode: 'twoWay' }, parentId: 'tpl_evse_ctrl',
    }),

    W('tpl_evse_qr', 'qrcode', {
      name: '支付二维码', x: 548, y: 280, w: 124, h: 124, text: 'https://touchui.studio/evse/A', bgColor: '#ffffff', textColor: '#0f172a', radius: 0,
    }),
    W('tpl_evse_lbl_qr', 'label', {
      name: '二维码说明', x: 544, y: 412, w: 160, h: 26, text: 'SCAN TO PAY', fontSize: 13, textColor: '@muted', textAlign: 'center', bgOpacity: 0,
    }),
  ];

  const recWidgets: Widget[] = [
    W('tpl_evse_rec_top', 'panel', {
      name: '记录顶栏', x: 0, y: 0, w: 800, h: 60, bgColor: '@panel', radius: 0, borderWidth: 0, layout: { ...FLEX_TOP },
    }),
    W('tpl_evse_rec_title', 'label', { name: '记录标题', x: 12, y: 14, w: 360, h: 32, text: 'CHARGING RECORDS', fontSize: 20, textColor: '@text', bgOpacity: 0, parentId: 'tpl_evse_rec_top' }),
    W('tpl_evse_rec_back', 'button', {
      name: '返回按钮', x: 678, y: 13, w: 110, h: 34, text: 'BACK', fontSize: 14, bgColor: '@surface', textColor: '@text', borderWidth: 1, borderColor: '@border', radius: 8, textAlign: 'center',
      events: [ev('tpl_evse_ev_back', 'click', [{ type: 'goto_page', pageId: P.main }])], parentId: 'tpl_evse_rec_top',
    }),
    W('tpl_evse_table', 'table', {
      name: '充电记录表', x: 16, y: 78, w: 468, h: 190, rows: 5, cols: 4, fontSize: 13, textColor: '@text', color: '@primary', bgColor: '@surface', borderWidth: 1, borderColor: '@border', radius: 8,
      tableData: [['TIME', 'KWH', 'FEE', 'GUN'], ['10:12', '3.2', '5.76', 'A'], ['11:05', '12.8', '23.04', 'B'], ['13:40', '8.5', '15.30', 'A'], ['15:22', '5.1', '9.18', 'B']],
    }),
    W('tpl_evse_cal', 'calendar', {
      name: '记录日期', x: 500, y: 78, w: 284, h: 236, selectedDate: '2026-12-21', fontSize: 14, textColor: '@text', bgColor: '@surface', borderWidth: 1, borderColor: '@border', radius: 10, color: '@primary',
    }),
    W('tpl_evse_tips', 'panel', {
      name: '说明面板', x: 16, y: 284, w: 468, h: 150, bgColor: '@panel', borderWidth: 1, borderColor: '@border', radius: 12,
      layout: { type: 'flex', direction: 'column', gap: 8, padding: 12, columns: 1, justify: 'start', align: 'start' },
    }),
    W('tpl_evse_tips_title', 'label', { name: '说明标题', x: 29, y: 297, w: 300, h: 24, text: 'SESSION SUMMARY', fontSize: 15, textColor: '@text', bgOpacity: 0, parentId: 'tpl_evse_tips' }),
    W('tpl_evse_tips_1', 'label', { name: '说明1', x: 29, y: 329, w: 420, h: 22, text: 'CSV replay: SOC profile every 700 ms', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_evse_tips' }),
    W('tpl_evse_tips_2', 'label', { name: '说明2', x: 29, y: 359, w: 420, h: 22, text: 'Modbus RTU slave 2, 115200 8N1', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_evse_tips' }),
    W('tpl_evse_tips_3', 'label', { name: '说明3', x: 29, y: 389, w: 420, h: 22, text: 'Flow: auto stop charging at SOC >= 95%', fontSize: 13, textColor: '@muted', bgOpacity: 0, parentId: 'tpl_evse_tips' }),
  ];

  const flows: Flow[] = [
    {
      id: 'tpl_evse_flow_auto', name: '充满自动停止', enabled: true,
      nodes: [
        fn('tpl_evse_fn_timer', 'timer', '每 1000ms', 40, 140, { periodMs: 1000 }),
        fn('tpl_evse_fn_soc', 'condition', 'soc >= 95', 280, 140, { variableId: 'tpl_evse_v_soc', op: '>=', value: '95' }),
        fn('tpl_evse_fn_stop', 'set_var', '停止充电', 530, 60, { variableId: 'tpl_evse_v_charging', op: '=', value: 'false' }),
        fn('tpl_evse_fn_full', 'set_text', '显示 FULL', 700, 60, { targetWidgetId: 'tpl_evse_lbl_status', text: 'FULL' }),
        fn('tpl_evse_fn_log', 'log', '记录 SOC', 530, 220, { message: 'soc below 95, keep charging' }),
      ],
      edges: [
        edge('evse_a', 1, 'tpl_evse_fn_timer', 'out', 'tpl_evse_fn_soc'),
        edge('evse_a', 2, 'tpl_evse_fn_soc', 'true', 'tpl_evse_fn_stop'),
        edge('evse_a', 3, 'tpl_evse_fn_stop', 'out', 'tpl_evse_fn_full'),
        edge('evse_a', 4, 'tpl_evse_fn_soc', 'false', 'tpl_evse_fn_log'),
      ],
    },
    {
      id: 'tpl_evse_flow_sw', name: '充电开关状态', enabled: true,
      nodes: [
        fn('tpl_evse_fn_trig', 'trigger', '充电开关变化', 30, 140, { widgetId: 'tpl_evse_sw_charge', trigger: 'value_changed' }),
        fn('tpl_evse_fn_chg', 'condition', 'charging == true', 240, 140, { variableId: 'tpl_evse_v_charging', op: '==', value: 'true' }),
        fn('tpl_evse_fn_on', 'set_text', '显示 CHARGING', 480, 60, { targetWidgetId: 'tpl_evse_lbl_status', text: 'CHARGING' }),
        fn('tpl_evse_fn_off', 'set_text', '显示 STANDBY', 480, 220, { targetWidgetId: 'tpl_evse_lbl_status', text: 'STANDBY' }),
      ],
      edges: [
        edge('evse_b', 1, 'tpl_evse_fn_trig', 'out', 'tpl_evse_fn_chg'),
        edge('evse_b', 2, 'tpl_evse_fn_chg', 'true', 'tpl_evse_fn_on'),
        edge('evse_b', 3, 'tpl_evse_fn_chg', 'false', 'tpl_evse_fn_off'),
      ],
    },
  ];

  const conn: CommConnection[] = [
    { id: 'tpl_evse_conn', name: '充电桩 Modbus RTU', protocol: 'modbus_rtu', slaveId: 2, baudRate: 115200, dataBits: 8, parity: 'none', stopBits: 1 },
  ];
  const withComm = vars.map((v) => {
    if (v.id === 'tpl_evse_v_voltage') return { ...v, comm: { connectionId: 'tpl_evse_conn', register: 'input' as const, address: 0, scale: 0.1, offset: 0 } };
    if (v.id === 'tpl_evse_v_soc') return { ...v, comm: { connectionId: 'tpl_evse_conn', register: 'holding' as const, address: 10, scale: 0.1, offset: 0 } };
    return v;
  });

  return buildProject(
    '充电桩监控面板（模板）',
    [
      page(P.main, '充电监控', '@page', mainWidgets),
      page(P.rec, '充电记录', '@page', recWidgets),
    ],
    withComm, flows, conn,
  );
}

/* ============================== 模板注册 ============================== */

export interface ProjectTemplate {
  id: string;
  name: string;
  desc: string;
  tags: string[];
  build: () => Project;
}

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    id: 'oven',
    name: '恒温箱控制面板',
    desc: '2 页 · Flex/Grid 自动布局 · 表格/日历/二维码/滚轮/列表 · 超温联锁 + 运行计时流程 · 表达式与 CSV 回放 · Modbus RTU 温度映射',
    tags: ['自动布局', '流程', '表格', '日历', '二维码', '滚轮', '列表', 'CSV', 'Modbus RTU'],
    build: ovenTemplate,
  },
  {
    id: 'vfd',
    name: '变频器参数面板',
    desc: '2 页 · 运行监控与控制 · 折线图/参数表/滚轮/列表/二维码 · 启停状态与过流检测流程 · Modbus TCP 映射 · 滑块双向绑定',
    tags: ['自动布局', '流程', '图表', '表格', '滚轮', '列表', '表达式', 'CSV', 'Modbus TCP'],
    build: vfdTemplate,
  },
  {
    id: 'evse',
    name: '充电桩监控面板',
    desc: '2 页 · 充电参数与记录 · 圆形 SOC 仪表/表格/日历/二维码/滚轮 · 充满自动停止流程 · Modbus RTU 映射 · 多表达式变量',
    tags: ['自动布局', '流程', '仪表', '表格', '日历', '二维码', '滚轮', '表达式', 'CSV', 'Modbus RTU'],
    build: evseTemplate,
  },
];

export function createTemplateProject(id: string): Project | null {
  const tpl = PROJECT_TEMPLATES.find((t) => t.id === id);
  return tpl ? tpl.build() : null;
}
