import type { Action, Asset, Project, UiVariable, Widget, WidgetEvent } from '../types';
import { cloneDefaultThemes, createWidget, DEFAULT_THEMES, defaultUserCode, PALETTE } from './defaults';
import { EXAMPLE_FONT_DATA_URL, EXAMPLE_FONT_SIZE_BYTES } from '../generated/exampleFontData';

const FONT = 'font-cn-example';

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs>
<rect x="4" y="4" width="56" height="56" rx="14" fill="url(#g)"/>
<circle cx="32" cy="32" r="15" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-dasharray="60 10" stroke-linecap="round" transform="rotate(-62 32 32)"/>
<rect x="28" y="9" width="8" height="14" rx="3" fill="#ffffff"/>
<rect x="28" y="41" width="8" height="14" rx="3" fill="#ffffff"/>
<rect x="9" y="28" width="14" height="8" rx="3" fill="#ffffff"/>
<rect x="41" y="28" width="14" height="8" rx="3" fill="#ffffff"/>
<circle cx="32" cy="32" r="10.5" fill="#0f2a5c"/>
<path d="M24 32h4l3-7 4 14 3-7h5" fill="none" stroke="#7dd3fc" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function ev(id: string, trigger: WidgetEvent['trigger'], actions: Action[]): WidgetEvent {
  return { id, trigger, actions };
}

function W(id: string, type: Widget['type'], over: Partial<Widget>): Widget {
  const base = createWidget(type, over.x ?? 0, over.y ?? 0, [], FONT);
  return {
    ...base,
    ...over,
    id,
    type,
    fontFamily: over.fontFamily ?? FONT,
    events: over.events ?? [],
    binding: over.binding ?? null,
  };
}

function nav(id: string, x: number, label: string, targetPage: string, active: boolean): Widget {
  return W(id, 'button', {
    name: `导航-${label}`,
    x,
    y: 14,
    w: 68,
    h: 32,
    text: label,
    bgColor: active ? '#1d4ed8' : '#162539',
    textColor: active ? '#ffffff' : '#b6c6dc',
    radius: 8,
    fontSize: 14,
    shadowEnabled: false,
    borderWidth: active ? 0 : 1,
    borderColor: '#263a54',
    events: active ? [] : [ev(`evt_${id}`, 'click', [{ type: 'goto_page', pageId: targetPage }])],
  });
}

function topbar(prefix: string, title: string, active: 'main' | 'param' | 'status', mainId: string, paramId: string, statusId: string): Widget[] {
  return [
    W(`${prefix}_topbar`, 'panel', {
      name: '顶栏背景', x: 0, y: 0, w: 800, h: 60, bgColor: '#0f1b2e', radius: 0, borderWidth: 0,
      shadowEnabled: true, shadowColor: '#020617', shadowWidth: 16, shadowOffsetY: 4,
    }),
    W(`${prefix}_brand`, 'image', {
      name: '品牌图标', x: 22, y: 14, w: 32, h: 32, imageAssetId: 'asset-logo', fit: 'contain', bgOpacity: 0,
    }),
    W(`${prefix}_title`, 'label', {
      name: '页面标题', x: 64, y: 12, w: 320, h: 36, text: title, fontSize: 22, textColor: '#f1f5f9', bgOpacity: 0,
    }),
    nav(`${prefix}_nav_main`, 564, '总览', mainId, active === 'main'),
    nav(`${prefix}_nav_param`, 640, '参数', paramId, active === 'param'),
    nav(`${prefix}_nav_status`, 716, '状态', statusId, active === 'status'),
  ];
}

function card(id: string, name: string, x: number, y: number, w: number, h: number, over: Partial<Widget> = {}): Widget {
  return W(id, 'panel', {
    name, x, y, w, h, bgColor: PALETTE.card, radius: 12, borderWidth: 1, borderColor: PALETTE.border,
    shadowEnabled: true, shadowColor: '#020617', shadowWidth: 12, shadowOffsetY: 4, ...over,
  });
}

export function createExampleProject(): Project {
  const PAGES = { main: 'page_main', param: 'page_param', status: 'page_status' };

  const variables: UiVariable[] = [
    { id: 'var_temp', name: 'temp', type: 'float', initial: '32.0', unit: '℃', description: '电机绕组温度（正弦模拟）', simMode: 'sine', simMin: 24, simMax: 42, simPeriod: 18 },
    { id: 'var_humidity', name: 'humidity', type: 'float', initial: '48', unit: '%', description: '环境湿度（正弦模拟）', simMode: 'sine', simMin: 38, simMax: 62, simPeriod: 23 },
    { id: 'var_voltage', name: 'voltage', type: 'float', initial: '24.0', unit: 'V', description: '母线电压（正弦模拟）', simMode: 'sine', simMin: 23.4, simMax: 24.8, simPeriod: 15 },
    { id: 'var_speed', name: 'speed', type: 'int', initial: '1200', unit: 'RPM', description: '电机转速（可绑定滑块）', simMode: 'manual', simMin: 0, simMax: 3000, simPeriod: 10 },
    { id: 'var_running', name: 'running', type: 'bool', initial: 'false', description: '运行标志：启动/停止按钮写入', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 10 },
    { id: 'var_alarm', name: 'alarm', type: 'bool', initial: 'false', description: '报警标志', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 10 },
    { id: 'var_run_seconds', name: 'run_seconds', type: 'int', initial: '0', unit: 's', description: '累计运行时间（斜坡模拟）', simMode: 'ramp', simMin: 0, simMax: 9999, simPeriod: 120 },
    { id: 'var_target_temp', name: 'target_temp', type: 'int', initial: '65', unit: '℃', description: '目标温度', simMode: 'manual', simMin: 0, simMax: 100, simPeriod: 10 },
    { id: 'var_temp_limit', name: 'temp_limit', type: 'int', initial: '80', unit: '℃', description: '报警阈值', simMode: 'manual', simMin: 40, simMax: 120, simPeriod: 10 },
    { id: 'var_accel', name: 'accel', type: 'int', initial: '1200', unit: 'RPM/s', description: '电机加速度', simMode: 'manual', simMin: 100, simMax: 3000, simPeriod: 10 },
    { id: 'var_device_name', name: 'device_name', type: 'string', initial: '1# 主电机', description: '设备名称（输入框与键盘绑定）', simMode: 'manual', simMin: 0, simMax: 100, simPeriod: 10 },
  ];

  const mainWidgets: Widget[] = [
    ...topbar('main', '电机控制中心', 'main', PAGES.main, PAGES.param, PAGES.status),

    card('main_card_temp', '温度卡片', 16, 76, 148, 118),
    W('main_lbl_temp', 'label', { name: '温度标题', x: 30, y: 88, w: 90, h: 22, text: '温度', fontSize: 13, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('main_val_temp', 'value', {
      name: '温度数值', x: 26, y: 120, w: 130, h: 48, value: 32, decimals: 1, unit: '℃', fontSize: 30, textColor: '#38bdf8', textAlign: 'left',
      binding: { variableId: 'var_temp', mode: 'readOnly' },
    }),

    card('main_card_hum', '湿度卡片', 176, 76, 148, 118),
    W('main_lbl_hum', 'label', { name: '湿度标题', x: 190, y: 88, w: 90, h: 22, text: '湿度', fontSize: 13, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('main_val_hum', 'value', {
      name: '湿度数值', x: 186, y: 120, w: 130, h: 48, value: 48, decimals: 0, unit: '%', fontSize: 30, textColor: '#22d3ee', textAlign: 'left',
      binding: { variableId: 'var_humidity', mode: 'readOnly' },
    }),

    card('main_card_volt', '电压卡片', 336, 76, 148, 118),
    W('main_lbl_volt', 'label', { name: '电压标题', x: 350, y: 88, w: 110, h: 22, text: '母线电压', fontSize: 13, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('main_val_volt', 'value', {
      name: '电压数值', x: 346, y: 120, w: 132, h: 48, value: 24, decimals: 1, unit: 'V', fontSize: 30, textColor: '#fbbf24', textAlign: 'left',
      binding: { variableId: 'var_voltage', mode: 'readOnly' },
    }),

    card('main_card_gauge', '转速仪表卡片', 496, 76, 288, 206),
    W('main_lbl_speed', 'label', { name: '转速标题', x: 518, y: 90, w: 150, h: 24, text: '电机转速', fontSize: 15, textColor: '#cbd5e1', bgOpacity: 0 }),
    W('main_lbl_speed_unit', 'label', { name: '转速副标题', x: 676, y: 92, w: 92, h: 22, text: '实时转速', fontSize: 12, textColor: PALETTE.muted, textAlign: 'right', bgOpacity: 0 }),
    W('main_arc_speed', 'arc', {
      name: '转速仪表', x: 572, y: 112, w: 136, h: 136, min: 0, max: 3000, step: 10, value: 1200, thickness: 12,
      color: '#3b82f6', trackColor: '#1c2d45', showValue: false,
      binding: { variableId: 'var_speed', mode: 'readOnly' },
    }),
    W('main_val_speed', 'value', {
      name: '转速中心数值', x: 562, y: 160, w: 156, h: 42, value: 1200, decimals: 0, unit: 'RPM', fontSize: 25, textColor: '#f8fafc', textAlign: 'center', bgOpacity: 0,
      binding: { variableId: 'var_speed', mode: 'readOnly' },
    }),

    card('main_card_chart', '趋势图卡片', 16, 206, 468, 166),
    W('main_lbl_chart', 'label', { name: '趋势图标题', x: 32, y: 218, w: 220, h: 24, text: '实时转速趋势', fontSize: 15, textColor: '#cbd5e1', bgOpacity: 0 }),
    W('main_lbl_chart_leg', 'label', { name: '趋势图图例', x: 356, y: 220, w: 112, h: 20, text: 'RPM / 实时', fontSize: 12, textColor: '#38bdf8', textAlign: 'right', bgOpacity: 0 }),
    W('main_chart_speed', 'chart', {
      name: '转速趋势图', x: 32, y: 248, w: 436, h: 108, chartPoints: [1050, 1120, 1180, 1150, 1220, 1260, 1210, 1280, 1320, 1250, 1300, 1200],
      chartMin: 0, chartMax: 3000, color: '#38bdf8', gridColor: '#1d3049', bgColor: '#0d1828', borderWidth: 1, borderColor: '#1e324b', radius: 8,
      binding: { variableId: 'var_speed', mode: 'readOnly' },
    }),

    card('main_card_ctrl', '控制区卡片', 16, 384, 468, 80, { shadowWidth: 10 }),
    W('main_led_run', 'led', {
      name: '运行指示灯', x: 36, y: 414, w: 22, h: 22, on: false, color: '#22c55e', offColor: '#475569', pulse: true,
      binding: { variableId: 'var_running', mode: 'readOnly' },
    }),
    W('main_lbl_run', 'label', { name: '运行指示说明', x: 66, y: 414, w: 62, h: 22, text: '运行指示', fontSize: 12, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('main_status_text', 'label', {
      name: '运行状态文字', x: 142, y: 409, w: 110, h: 32, text: '已停止', fontSize: 18, textColor: '#94a3b8', textAlign: 'center', bgOpacity: 0,
    }),
    W('main_btn_start', 'button', {
      name: '启动按钮', x: 276, y: 398, w: 90, h: 52, text: '启动', bgColor: '#2563eb', textColor: '#ffffff', fontSize: 17, radius: 10, textAlign: 'center',
      shadowEnabled: true, shadowColor: '#1d4ed8', shadowWidth: 12, shadowOffsetY: 4,
      events: [ev('evt_start', 'click', [
        { type: 'call_c', functionName: 'Motor_Start' },
        { type: 'set_var', variableId: 'var_running', value: 'true' },
        { type: 'set_var', variableId: 'var_speed', value: '1200' },
        { type: 'set_text', targetId: 'main_status_text', text: '运行中' },
        { type: 'set_color', targetId: 'main_status_text', colorProp: 'text', color: '#22c55e' },
      ])],
    }),
    W('main_btn_stop', 'button', {
      name: '停止按钮', x: 376, y: 398, w: 90, h: 52, text: '停止', bgColor: '#b91c1c', textColor: '#ffffff', fontSize: 17, radius: 10, textAlign: 'center',
      shadowEnabled: true, shadowColor: '#7f1d1d', shadowWidth: 10, shadowOffsetY: 3,
      events: [ev('evt_stop', 'click', [
        { type: 'call_c', functionName: 'Motor_Stop' },
        { type: 'set_var', variableId: 'var_running', value: 'false' },
        { type: 'set_var', variableId: 'var_speed', value: '0' },
        { type: 'set_text', targetId: 'main_status_text', text: '已停止' },
        { type: 'set_color', targetId: 'main_status_text', colorProp: 'text', color: '#94a3b8' },
      ])],
    }),

    card('main_card_slider', '转速设定卡片', 496, 294, 288, 170),
    W('main_lbl_slider', 'label', { name: '调速标题', x: 516, y: 308, w: 160, h: 24, text: '速度调节', fontSize: 15, textColor: '#cbd5e1', bgOpacity: 0 }),
    W('main_lbl_slider_val', 'label', { name: '调速提示', x: 650, y: 309, w: 114, h: 22, text: '0 ~ 3000 RPM', fontSize: 12, textColor: PALETTE.muted, textAlign: 'right', bgOpacity: 0 }),
    W('main_slider_speed', 'slider', {
      name: '速度调节滑块', x: 514, y: 352, w: 252, h: 34, min: 0, max: 3000, step: 10, value: 1200,
      color: '#3b82f6', trackColor: '#1c2d45', knobColor: '#f8fafc',
      binding: { variableId: 'var_speed', mode: 'twoWay' },
      events: [ev('evt_slider_speed', 'value_changed', [])],
    }),
    W('main_val_slider', 'value', {
      name: '当前设定数值', x: 514, y: 408, w: 160, h: 32, value: 1200, decimals: 0, unit: 'RPM', fontSize: 17, textColor: '#93c5fd', textAlign: 'left', bgOpacity: 0,
      binding: { variableId: 'var_speed', mode: 'readOnly' },
    }),
    W('main_lbl_slider_tip', 'label', { name: '调速提示文字', x: 606, y: 417, w: 160, h: 20, text: '拖动滑块实时调速', fontSize: 12, textColor: PALETTE.muted, textAlign: 'right', bgOpacity: 0 }),
  ];

  const paramWidgets: Widget[] = [
    ...topbar('param', '参数设置', 'param', PAGES.main, PAGES.param, PAGES.status),
    card('param_card_left', '参数卡片', 16, 76, 468, 392),
    W('param_lbl_title', 'label', { name: '参数区标题', x: 40, y: 92, w: 200, h: 24, text: '运行参数', fontSize: 16, textColor: '#f1f5f9', bgOpacity: 0 }),

    W('param_lbl_ttemp', 'label', { name: '目标温度标签', x: 40, y: 128, w: 160, h: 24, text: '目标温度', fontSize: 14, textColor: '#b8c7db', bgOpacity: 0 }),
    W('param_val_ttemp', 'value', { name: '目标温度数值', x: 268, y: 124, w: 192, h: 30, value: 65, decimals: 0, unit: '℃', fontSize: 18, textColor: '#f8fafc', textAlign: 'right', bgOpacity: 0, binding: { variableId: 'var_target_temp', mode: 'readOnly' } }),
    W('param_slider_ttemp', 'slider', { name: '目标温度滑块', x: 40, y: 156, w: 420, h: 30, min: 0, max: 100, step: 1, value: 65, color: '#3b82f6', trackColor: '#1c2d45', knobColor: '#f8fafc', binding: { variableId: 'var_target_temp', mode: 'twoWay' } }),

    W('param_lbl_limit', 'label', { name: '报警阈值标签', x: 40, y: 192, w: 160, h: 24, text: '报警阈值', fontSize: 14, textColor: '#b8c7db', bgOpacity: 0 }),
    W('param_val_limit', 'value', { name: '报警阈值数值', x: 268, y: 188, w: 192, h: 30, value: 80, decimals: 0, unit: '℃', fontSize: 18, textColor: '#f8fafc', textAlign: 'right', bgOpacity: 0, binding: { variableId: 'var_temp_limit', mode: 'readOnly' } }),
    W('param_slider_limit', 'slider', { name: '报警阈值滑块', x: 40, y: 220, w: 420, h: 30, min: 40, max: 120, step: 1, value: 80, color: '#f59e0b', trackColor: '#1c2d45', knobColor: '#f8fafc', binding: { variableId: 'var_temp_limit', mode: 'twoWay' } }),

    W('param_lbl_speed', 'label', { name: '目标转速标签', x: 40, y: 256, w: 160, h: 24, text: '目标转速', fontSize: 14, textColor: '#b8c7db', bgOpacity: 0 }),
    W('param_val_speed', 'value', { name: '目标转速数值', x: 248, y: 252, w: 212, h: 30, value: 1200, decimals: 0, unit: 'RPM', fontSize: 18, textColor: '#f8fafc', textAlign: 'right', bgOpacity: 0, binding: { variableId: 'var_speed', mode: 'readOnly' } }),
    W('param_slider_speed', 'slider', { name: '目标转速滑块', x: 40, y: 284, w: 420, h: 30, min: 0, max: 3000, step: 10, value: 1200, color: '#3b82f6', trackColor: '#1c2d45', knobColor: '#f8fafc', binding: { variableId: 'var_speed', mode: 'twoWay' } }),

    W('param_lbl_accel', 'label', { name: '加速度标签', x: 40, y: 320, w: 160, h: 24, text: '电机加速度', fontSize: 14, textColor: '#b8c7db', bgOpacity: 0 }),
    W('param_val_accel', 'value', { name: '加速度数值', x: 228, y: 316, w: 232, h: 30, value: 1200, decimals: 0, unit: 'RPM/s', fontSize: 18, textColor: '#f8fafc', textAlign: 'right', bgOpacity: 0, binding: { variableId: 'var_accel', mode: 'readOnly' } }),
    W('param_slider_accel', 'slider', { name: '加速度滑块', x: 40, y: 348, w: 420, h: 30, min: 100, max: 3000, step: 50, value: 1200, color: '#22c55e', trackColor: '#1c2d45', knobColor: '#f8fafc', binding: { variableId: 'var_accel', mode: 'twoWay' } }),

    W('param_hint', 'label', { name: '保存提示', x: 40, y: 384, w: 360, h: 24, text: '', fontSize: 13, textColor: '#4ade80', bgOpacity: 0 }),
    W('param_btn_save', 'button', {
      name: '保存参数按钮', x: 40, y: 414, w: 196, h: 42, text: '保存参数', bgColor: '#2563eb', textColor: '#ffffff', fontSize: 15, radius: 8, textAlign: 'center',
      events: [ev('evt_param_save', 'click', [
        { type: 'call_c', functionName: 'Params_Save' },
        { type: 'set_text', targetId: 'param_hint', text: '参数已保存' },
        { type: 'set_color', targetId: 'param_hint', colorProp: 'text', color: '#4ade80' },
      ])],
    }),
    W('param_btn_reset', 'button', {
      name: '恢复默认按钮', x: 252, y: 414, w: 196, h: 42, text: '恢复默认', bgColor: '#22344d', textColor: '#dbe7f5', fontSize: 15, radius: 8, textAlign: 'center',
      events: [ev('evt_param_reset', 'click', [
        { type: 'call_c', functionName: 'Params_Reset' },
        { type: 'set_var', variableId: 'var_target_temp', value: '65' },
        { type: 'set_var', variableId: 'var_temp_limit', value: '80' },
        { type: 'set_var', variableId: 'var_speed', value: '1200' },
        { type: 'set_var', variableId: 'var_accel', value: '1200' },
        { type: 'set_text', targetId: 'param_hint', text: '已恢复默认参数' },
        { type: 'set_color', targetId: 'param_hint', colorProp: 'text', color: '#fbbf24' },
      ])],
    }),

    card('param_card_right', '设备标识卡片', 496, 76, 288, 392),
    W('param_lbl_id_title', 'label', { name: '设备标识标题', x: 516, y: 92, w: 200, h: 24, text: '设备标识', fontSize: 16, textColor: '#f1f5f9', bgOpacity: 0 }),
    W('param_lbl_dev', 'label', { name: '设备名称标签', x: 516, y: 128, w: 240, h: 22, text: '设备名称（使用数字键盘编辑）', fontSize: 12, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('param_ta_device', 'textarea', {
      name: '设备名称输入框', x: 516, y: 156, w: 248, h: 42, text: '1# 主电机', placeholder: '输入设备名称', maxLength: 24, fontSize: 16,
      bgColor: '#0d1828', borderColor: '#2b415e', borderWidth: 1, radius: 8, textColor: '#f1f5f9',
      binding: { variableId: 'var_device_name', mode: 'twoWay' },
    }),
    W('param_keypad', 'keypad', {
      name: '数字键盘', x: 536, y: 212, w: 208, h: 240, targetId: 'param_ta_device',
      bgColor: '#0b1524', keyColor: '#1c2e47', color: '#2563eb', textColor: '#f1f5f9', borderWidth: 1, borderColor: '#22344d', radius: 12, fontSize: 20,
    }),
  ];

  const statusWidgets: Widget[] = [
    ...topbar('status', '设备状态', 'status', PAGES.main, PAGES.param, PAGES.status),
    card('st_card_info', '设备信息卡片', 16, 76, 376, 392),
    W('st_lbl_title', 'label', { name: '设备信息标题', x: 36, y: 92, w: 200, h: 24, text: '设备信息', fontSize: 16, textColor: '#f1f5f9', bgOpacity: 0 }),
    W('st_lbl_name', 'label', { name: '设备名称标签', x: 36, y: 130, w: 130, h: 28, text: '设备名称', fontSize: 14, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('st_val_name', 'label', { name: '设备名称值', x: 176, y: 130, w: 196, h: 28, text: '1# 主电机', fontSize: 16, textColor: '#f8fafc', bgOpacity: 0, binding: { variableId: 'var_device_name', mode: 'readOnly' } }),

    W('st_lbl_runled', 'label', { name: '运行指示标签', x: 36, y: 174, w: 120, h: 28, text: '运行指示', fontSize: 14, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('st_led_run', 'led', { name: '运行指示灯', x: 176, y: 178, w: 20, h: 20, on: false, color: '#22c55e', offColor: '#475569', pulse: true, binding: { variableId: 'var_running', mode: 'readOnly' } }),
    W('st_lbl_runnote', 'label', { name: '运行说明', x: 206, y: 176, w: 160, h: 24, text: '由运行变量驱动', fontSize: 12, textColor: PALETTE.muted, bgOpacity: 0 }),

    W('st_lbl_alarmled', 'label', { name: '报警指示标签', x: 36, y: 216, w: 120, h: 28, text: '报警指示', fontSize: 14, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('st_led_alarm', 'led', { name: '报警指示灯', x: 176, y: 220, w: 20, h: 20, on: false, color: '#ef4444', offColor: '#475569', pulse: true, binding: { variableId: 'var_alarm', mode: 'readOnly' } }),
    W('st_lbl_alarmnote', 'label', { name: '报警说明', x: 206, y: 218, w: 160, h: 24, text: '由报警变量驱动', fontSize: 12, textColor: PALETTE.muted, bgOpacity: 0 }),

    W('st_lbl_speed', 'label', { name: '转速标签', x: 36, y: 262, w: 130, h: 28, text: '电机转速', fontSize: 14, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('st_val_speed', 'value', { name: '转速值', x: 170, y: 258, w: 204, h: 34, value: 1200, decimals: 0, unit: 'RPM', fontSize: 20, textColor: '#f8fafc', textAlign: 'left', bgOpacity: 0, binding: { variableId: 'var_speed', mode: 'readOnly' } }),

    W('st_lbl_secs', 'label', { name: '累计运行标签', x: 36, y: 304, w: 130, h: 28, text: '累计运行', fontSize: 14, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('st_val_secs', 'value', { name: '累计运行值', x: 170, y: 300, w: 204, h: 34, value: 0, decimals: 0, unit: 's', fontSize: 20, textColor: '#f8fafc', textAlign: 'left', bgOpacity: 0, binding: { variableId: 'var_run_seconds', mode: 'readOnly' } }),

    W('st_lbl_comm', 'label', { name: '通信接口标签', x: 36, y: 346, w: 130, h: 28, text: '通信接口', fontSize: 14, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('st_val_comm', 'label', { name: '通信接口值', x: 170, y: 346, w: 204, h: 28, text: '离线（模拟串口）', fontSize: 14, textColor: '#cbd5e1', bgOpacity: 0 }),

    W('st_lbl_ver', 'label', { name: '固件版本标签', x: 36, y: 388, w: 130, h: 28, text: '固件版本', fontSize: 14, textColor: PALETTE.muted, bgOpacity: 0 }),
    W('st_val_ver', 'label', { name: '固件版本值', x: 170, y: 388, w: 204, h: 28, text: 'TouchUI 1.0 / LVGL 8.3', fontSize: 13, textColor: '#94a3b8', bgOpacity: 0 }),

    card('st_card_alarm', '报警测试卡片', 404, 76, 380, 392),
    W('st_lbl_alarm_title', 'label', { name: '报警测试标题', x: 424, y: 92, w: 200, h: 24, text: '报警测试', fontSize: 16, textColor: '#f1f5f9', bgOpacity: 0 }),
    W('st_led_alarm_big', 'led', { name: '报警大指示灯', x: 424, y: 140, w: 34, h: 34, on: false, color: '#ef4444', offColor: '#3f4c60', pulse: true, binding: { variableId: 'var_alarm', mode: 'readOnly' } }),
    W('st_alarm_text', 'label', { name: '报警状态文字', x: 472, y: 140, w: 292, h: 34, text: '系统正常', fontSize: 20, textColor: '#4ade80', bgOpacity: 0 }),
    W('st_alarm_desc', 'label', { name: '报警说明文字', x: 472, y: 176, w: 292, h: 22, text: '报警变量：alarm', fontSize: 12, textColor: PALETTE.muted, bgOpacity: 0 }),

    W('st_btn_alarm_on', 'button', {
      name: '模拟温度报警按钮', x: 424, y: 214, w: 164, h: 44, text: '模拟温度报警', bgColor: '#b91c1c', textColor: '#ffffff', fontSize: 15, radius: 8, textAlign: 'center',
      events: [ev('evt_alarm_on', 'click', [
        { type: 'call_c', functionName: 'Alarm_Trigger' },
        { type: 'set_var', variableId: 'var_alarm', value: 'true' },
        { type: 'set_text', targetId: 'st_alarm_text', text: '温度超限！请检查电机' },
        { type: 'set_color', targetId: 'st_alarm_text', colorProp: 'text', color: '#f87171' },
        { type: 'set_text', targetId: 'st_alarm_log', text: '• 温度超限报警已触发\n• 请检查冷却系统\n• 已记录报警事件' },
        { type: 'set_color', targetId: 'st_alarm_log', colorProp: 'text', color: '#fca5a5' },
      ])],
    }),
    W('st_btn_alarm_clear', 'button', {
      name: '清除报警按钮', x: 600, y: 214, w: 164, h: 44, text: '清除报警', bgColor: '#22344d', textColor: '#dbe7f5', fontSize: 15, radius: 8, textAlign: 'center',
      events: [ev('evt_alarm_clear', 'click', [
        { type: 'call_c', functionName: 'Alarm_Clear' },
        { type: 'set_var', variableId: 'var_alarm', value: 'false' },
        { type: 'set_text', targetId: 'st_alarm_text', text: '系统正常' },
        { type: 'set_color', targetId: 'st_alarm_text', colorProp: 'text', color: '#4ade80' },
        { type: 'set_text', targetId: 'st_alarm_log', text: '• 报警已清除\n• 系统恢复正常\n• 等待下一次操作' },
        { type: 'set_color', targetId: 'st_alarm_log', colorProp: 'text', color: '#94a3b8' },
      ])],
    }),

    W('st_lbl_log', 'label', { name: '事件记录标题', x: 424, y: 284, w: 220, h: 24, text: '事件记录', fontSize: 15, textColor: '#cbd5e1', bgOpacity: 0 }),
    W('st_panel_log', 'panel', { name: '日志面板', x: 424, y: 316, w: 340, h: 130, bgColor: '#0d1828', borderColor: '#1e324b', borderWidth: 1, radius: 8 }),
    W('st_alarm_log', 'label', {
      name: '事件记录内容', x: 440, y: 332, w: 312, h: 100, text: '• 系统自检通过\n• 传感器模拟已启用\n• 等待操作...', fontSize: 13, textColor: '#94a3b8', bgOpacity: 0,
    }),
  ];

  const assets: Asset[] = [
    {
      id: 'asset-logo', name: 'touchui-logo.svg', kind: 'image', mime: 'image/svg+xml', dataUrl: svgDataUrl(LOGO_SVG), width: 64, height: 64, size: LOGO_SVG.length,
    },
    {
      id: 'font-cn-example', name: 'TouchUI-Example-CN.otf', kind: 'font', mime: 'font/otf', dataUrl: EXAMPLE_FONT_DATA_URL, size: EXAMPLE_FONT_SIZE_BYTES,
    },
  ];

  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: 'proj-example-motor',
    name: '工业电机控制面板示例',
    createdAt: now,
    updatedAt: now,
    screen: { preset: '800x480', baseWidth: 800, baseHeight: 480, orientation: 'landscape', colorFormat: 'RGB565' },
    pages: [
      { id: PAGES.main, name: '设备总览', background: PALETTE.pageBg, widgets: mainWidgets },
      { id: PAGES.param, name: '参数设置', background: PALETTE.pageBg, widgets: paramWidgets },
      { id: PAGES.status, name: '设备状态', background: PALETTE.pageBg, widgets: statusWidgets },
    ],
    variables,
    assets,
    userCode: defaultUserCode('工业电机控制面板示例'),
    startPageId: PAGES.main,
    themes: cloneDefaultThemes(),
    activeThemeId: DEFAULT_THEMES[0].id,
    flows: [],
    comm: { connections: [] },
  };
}
