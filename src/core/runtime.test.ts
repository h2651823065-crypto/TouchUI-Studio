import { describe, expect, it } from 'vitest';
import type { Action, Page, Project, UiVariable, Widget, WidgetEvent } from '../types';
import {
  applyBindingToWidget,
  applyWidgetInput,
  autoVariableValue,
  effectiveWidget,
  executeAction,
  findWidget,
  fireEvent,
  formatNumberValue,
  formatWithUnit,
  getRuntimeSummary,
  initRuntime,
  keypadPress,
  parseVarInitial,
  parseVarRaw,
  resetRuntime,
  setVariable,
  syncAllBindings,
  tickRuntime,
  variableDisplayValue,
} from './runtime';
import { createWidget } from './defaults';

function varDef(partial: Partial<UiVariable> & Pick<UiVariable, 'id' | 'name' | 'type'>): UiVariable {
  return {
    initial: partial.type === 'bool' ? 'false' : partial.type === 'string' ? '' : '0',
    simMode: 'manual',
    simMin: 0,
    simMax: 100,
    simPeriod: 10,
    ...partial,
  };
}

function mk(type: Widget['type'], id: string, over: Partial<Widget> = {}): Widget {
  return { ...createWidget(type, over.x ?? 0, over.y ?? 0, [], over.fontFamily ?? 'default'), ...over, id, type };
}

function ev(id: string, trigger: WidgetEvent['trigger'], actions: Action[]): WidgetEvent {
  return { id, trigger, actions };
}

function buildProject(): Project {
  const vars: UiVariable[] = [
    varDef({ id: 'v_speed', name: 'speed', type: 'int', initial: '1200', unit: 'RPM', simMax: 3000 }),
    varDef({ id: 'v_temp', name: 'temp', type: 'float', initial: '32.0', unit: '℃', simMode: 'sine', simMin: 24, simMax: 42, simPeriod: 18 }),
    varDef({ id: 'v_run', name: 'running', type: 'bool', initial: 'false' }),
    varDef({ id: 'v_name', name: 'device_name', type: 'string', initial: '1# 主电机' }),
    varDef({ id: 'v_hum', name: 'humidity', type: 'float', initial: '48', unit: '%' }),
    varDef({ id: 'v_ramp', name: 'ramp', type: 'int', initial: '0', simMode: 'ramp', simMin: 0, simMax: 100, simPeriod: 50 }),
    varDef({ id: 'v_rand', name: 'randv', type: 'int', initial: '0', simMode: 'random', simMin: 10, simMax: 20, simPeriod: 8 }),
    varDef({ id: 'v_boolsim', name: 'boolsim', type: 'bool', initial: 'false', simMode: 'sine', simMin: 0, simMax: 1, simPeriod: 4 }),
  ];

  const btnStart = mk('button', 'btn_start', {
    name: '启动按钮', text: '启动',
    events: [ev('e_start', 'click', [
      { type: 'call_c', functionName: 'Motor_Start' },
      { type: 'set_var', variableId: 'v_run', value: 'true' },
      { type: 'set_var', variableId: 'v_speed', value: '1200' },
      { type: 'add_var', variableId: 'v_speed', delta: '300' },
      { type: 'set_text', targetId: 'lbl_status', text: '运行中' },
      { type: 'set_color', targetId: 'lbl_status', colorProp: 'text', color: '#22c55e' },
    ])],
  });
  const btnNav = mk('button', 'btn_nav', {
    name: '导航按钮', text: '参数',
    events: [ev('e_nav', 'click', [{ type: 'goto_page', pageId: 'page2' }])],
  });
  const lblStatus = mk('label', 'lbl_status', { name: '状态文字', text: '已停止' });
  const lblVal = mk('label', 'lbl_val', { name: '温度标签', text: '', binding: { variableId: 'v_temp', mode: 'readOnly' } });
  const valHum = mk('value', 'val_hum', { name: '湿度值', decimals: 0, unit: '%', binding: { variableId: 'v_hum', mode: 'readOnly' } });
  const valSpeed = mk('value', 'val_speed', { name: '转速值', decimals: 0, unit: 'RPM', binding: { variableId: 'v_speed', mode: 'readOnly' } });
  const slider = mk('slider', 'sld_speed', {
    name: '转速滑块', min: 0, max: 3000, step: 10, value: 1200,
    binding: { variableId: 'v_speed', mode: 'twoWay' },
    events: [ev('e_slider', 'value_changed', [{ type: 'add_var', variableId: 'v_speed', delta: '0' }])],
  });
  const sw = mk('switch', 'sw_run', { name: '运行开关', checked: false, binding: { variableId: 'v_run', mode: 'twoWay' } });
  const led = mk('led', 'led_run', { name: '运行灯', on: false, color: '#22c55e', binding: { variableId: 'v_run', mode: 'readOnly' } });
  const chart = mk('chart', 'chart_speed', {
    name: '趋势图', chartPoints: [1, 2, 3, 4], binding: { variableId: 'v_speed', mode: 'readOnly' },
  });
  const hidden = mk('label', 'lbl_hidden', { name: '可隐藏标签', text: '显示' });
  const btnMisc = mk('button', 'btn_misc', {
    name: '杂项按钮', text: '杂项',
    events: [
      ev('e_misc1', 'click', [
        { type: 'set_visible', targetId: 'lbl_hidden', visible: false },
        { type: 'set_color', targetId: 'led_run', colorProp: 'color', color: '#ef4444' },
        { type: 'call_c', functionName: 'bad name!' },
        { type: 'goto_page', pageId: 'missing_page' },
      ]),
      ev('e_misc2', 'longpress', [{ type: 'set_text', targetId: 'missing_widget', text: 'x' }]),
    ],
  });
  const lblRO = mk('label', 'lbl_ro', { name: '只读文字', text: 'RO', binding: { variableId: 'v_name', mode: 'readOnly' } });

  const page1: Page = {
    id: 'page1', name: '主页', background: '#0b1220',
    widgets: [btnStart, btnNav, lblStatus, lblVal, valHum, valSpeed, slider, sw, led, chart, hidden, btnMisc, lblRO],
  };

  const ta = mk('textarea', 'ta_name', { name: '名称输入', text: '1# 主电机', maxLength: 8, binding: { variableId: 'v_name', mode: 'twoWay' } });
  const keypad = mk('keypad', 'kp', { name: '数字键盘', targetId: 'ta_name' });
  const btnBack = mk('button', 'btn_back', { name: '返回按钮', text: '返回', events: [ev('e_back', 'click', [{ type: 'go_back' }])] });
  const dd = mk('dropdown', 'dd', { name: '下拉框', options: ['A', 'B', 'C'], selectedIndex: 0, binding: { variableId: 'v_speed', mode: 'twoWay' } });
  const page2: Page = { id: 'page2', name: '参数页', background: '#0b1220', widgets: [ta, keypad, btnBack, dd] };

  return {
    schemaVersion: 1, id: 'p', name: 'runtime-test', createdAt: '', updatedAt: '',
    screen: { preset: '800x480', baseWidth: 800, baseHeight: 480, orientation: 'landscape', colorFormat: 'RGB565' },
    pages: [page1, page2], variables: vars, assets: [], userCode: { c: '// test', h: '' }, startPageId: 'page1',
    themes: [], activeThemeId: '', flows: [], comm: { connections: [] },
  };
}

describe('runtime 数值格式与解析', () => {
  it('parseVarInitial / parseVarRaw 处理 4 种类型', () => {
    expect(parseVarInitial(varDef({ id: 'a', name: 'a', type: 'int', initial: ' 42 ' }))).toBe(42);
    expect(parseVarInitial(varDef({ id: 'a', name: 'a', type: 'int', initial: 'abc' }))).toBe(0);
    expect(parseVarInitial(varDef({ id: 'a', name: 'a', type: 'float', initial: '3.5' }))).toBe(3.5);
    expect(parseVarInitial(varDef({ id: 'a', name: 'a', type: 'bool', initial: 'true' }))).toBe(true);
    expect(parseVarInitial(varDef({ id: 'a', name: 'a', type: 'bool', initial: '1' }))).toBe(true);
    expect(parseVarInitial(varDef({ id: 'a', name: 'a', type: 'bool', initial: 'false' }))).toBe(false);
    expect(parseVarInitial(varDef({ id: 'a', name: 'a', type: 'string', initial: '电机' }))).toBe('电机');

    const iv = varDef({ id: 'i', name: 'i', type: 'int' });
    expect(parseVarRaw(iv, '12.9')).toBe(12);
    expect(parseVarRaw(iv, -3.9)).toBe(-3);
    expect(parseVarRaw(iv, 'oops')).toBe(0);
    const fv = varDef({ id: 'f', name: 'f', type: 'float' });
    expect(parseVarRaw(fv, ' 1.25 ')).toBe(1.25);
    const bv = varDef({ id: 'b', name: 'b', type: 'bool' });
    expect(parseVarRaw(bv, 'on')).toBe(true);
    expect(parseVarRaw(bv, 'yes')).toBe(true);
    expect(parseVarRaw(bv, 0)).toBe(false);
    expect(parseVarRaw(bv, true)).toBe(true);
    expect(parseVarRaw(bv, '0')).toBe(false);
    expect(parseVarRaw(varDef({ id: 's', name: 's', type: 'string' }), 123)).toBe('123');
  });

  it('formatNumberValue / formatWithUnit 与 C 端格式约定一致', () => {
    expect(formatNumberValue(32, 1)).toBe('32.0');
    expect(formatNumberValue(48, 0)).toBe('48');
    expect(formatNumberValue(NaN, 2)).toBe('0');
    expect(formatNumberValue(1.2345, 9)).toBe('1.234500'); // 小数位钳制到 6
    expect(formatWithUnit(48, 0, '%')).toBe('48%');
    expect(formatWithUnit(32, 1, '℃')).toBe('32.0℃');
    expect(formatWithUnit(24, 1, 'V')).toBe('24.0 V');
    expect(formatWithUnit(1200, 0, 'RPM')).toBe('1200 RPM');
    expect(formatWithUnit(1200, 0)).toBe('1200');
  });
});

describe('runtime 初始化与绑定', () => {
  it('initRuntime 初始化变量、页面、图表与只读绑定', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    expect(rt.pageId).toBe('page1');
    expect(rt.vars.v_speed).toBe(1200);
    expect(rt.vars.v_temp).toBe(32);
    expect(rt.vars.v_run).toBe(false);
    expect(rt.vars.v_name).toBe('1# 主电机');
    expect(rt.charts.chart_speed).toEqual([1, 2, 3, 4]);
    expect(rt.overrides.lbl_val.text).toBe('32'); // label 未设 decimals，默认 0 位小数
    expect(rt.overrides.val_hum.text).toBe('48%');
    expect(rt.overrides.val_speed.text).toBe('1200 RPM');
    expect(rt.overrides.sld_speed.value).toBe(1200);
    expect(rt.overrides.sw_run.checked).toBe(false);
    expect(rt.overrides.led_run.on).toBe(false);
    expect(rt.overrides.lbl_ro.text).toBe('1# 主电机');
    expect(rt.logs[0].kind).toBe('system');
    expect(rt.logs.some((l) => l.message.includes('仿真启动'))).toBe(true);
    expect(getRuntimeSummary(project, rt).pageName).toBe('主页');
    expect(getRuntimeSummary(project, rt).widgetCount).toBe(13);
  });

  it('setVariable 返回值、日志与跨页同步绑定', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    expect(setVariable(project, rt, 'v_speed', 1500)).toBe(true);
    expect(rt.vars.v_speed).toBe(1500);
    expect(rt.overrides.val_speed.text).toBe('1500 RPM');
    expect(rt.overrides.sld_speed.value).toBe(1500);
    expect(rt.charts.chart_speed).toEqual([2, 3, 4, 1500]);
    expect(rt.logs.some((l) => l.kind === 'variable' && l.message.includes('speed = 1500 RPM'))).toBe(true);
    // 相同值不重复写日志
    const logLen = rt.logs.length;
    expect(setVariable(project, rt, 'v_speed', 1500)).toBe(false);
    expect(rt.logs.length).toBe(logLen);
    // 浮点数 2 位显示、字符串变量、不存在的变量
    setVariable(project, rt, 'v_name', '2# 电机');
    expect(rt.overrides.lbl_ro.text).toBe('2# 电机');
    expect(setVariable(project, rt, 'nope', 1)).toBe(false);
    expect(rt.logs[rt.logs.length - 1].kind).toBe('error');
    // 带单位的湿度绑定（% 不产生空格）
    setVariable(project, rt, 'v_hum', 55);
    expect(rt.overrides.val_hum.text).toBe('55%');
    // 滑块/条形图钳制到 min/max
    setVariable(project, rt, 'v_speed', 999999);
    expect(rt.overrides.sld_speed.value).toBe(3000);
    setVariable(project, rt, 'v_speed', -50);
    expect(rt.overrides.sld_speed.value).toBe(0);
  });

  it('bool 变量通过绑定驱动 LED / 开关；syncAllBindings 重建覆盖状态', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    setVariable(project, rt, 'v_run', true);
    expect(rt.overrides.led_run.on).toBe(true);
    expect(rt.overrides.sw_run.checked).toBe(true);
    rt.overrides = {};
    syncAllBindings(project, rt);
    expect(rt.overrides.led_run.on).toBe(true);
    expect(rt.overrides.val_speed.text).toBe('1200 RPM');
    expect(effectiveWidget(findWidget(project, 'val_speed')!.widget, rt).text).toBe('1200 RPM');
  });

  it('applyBindingToWidget 忽略不匹配变量，chart 超出点数丢弃最旧值', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    const chart = findWidget(project, 'chart_speed')!.widget;
    rt.charts.chart_speed = [1, 2, 3, 4];
    applyBindingToWidget(rt, project.variables.find((v) => v.id === 'v_hum')!, chart);
    expect(rt.charts.chart_speed).toEqual([1, 2, 3, 4]);
    rt.vars.v_speed = 1500;
    applyBindingToWidget(rt, project.variables.find((v) => v.id === 'v_speed')!, chart);
    expect(rt.charts.chart_speed).toEqual([2, 3, 4, 1500]);
  });
});

describe('runtime 事件与动作', () => {
  it('executeAction 覆盖 8 种动作并记录错误', () => {
    const project = buildProject();
    const rt = initRuntime(project);

    executeAction(project, rt, { type: 'set_text', targetId: 'lbl_status', text: '运行中\n第二行' });
    expect(rt.overrides.lbl_status.text).toBe('运行中\n第二行');
    expect(rt.logs[rt.logs.length - 1].message).toContain(' / ');

    executeAction(project, rt, { type: 'set_color', targetId: 'lbl_status', colorProp: 'text', color: '#22c55e' });
    expect(rt.overrides.lbl_status.textColor).toBe('#22c55e');

    executeAction(project, rt, { type: 'set_color', targetId: 'led_run', colorProp: 'color', color: '#ef4444' });
    expect(rt.overrides.led_run.on).toBe(true);
    expect(rt.overrides.led_run.color).toBe('#ef4444');

    executeAction(project, rt, { type: 'set_color', targetId: 'lbl_status', colorProp: 'border', color: '#ffffff' });
    expect(rt.overrides.lbl_status.borderColor).toBe('#ffffff');
    executeAction(project, rt, { type: 'set_color', targetId: 'lbl_status', colorProp: 'bg', color: '#111111' });
    expect(rt.overrides.lbl_status.bgColor).toBe('#111111');

    executeAction(project, rt, { type: 'set_visible', targetId: 'lbl_hidden', visible: false });
    expect(rt.overrides.lbl_hidden.visible).toBe(false);

    executeAction(project, rt, { type: 'set_var', variableId: 'v_speed', value: '800' });
    expect(rt.vars.v_speed).toBe(800);
    executeAction(project, rt, { type: 'add_var', variableId: 'v_speed', delta: '50' });
    expect(rt.vars.v_speed).toBe(850);
    executeAction(project, rt, { type: 'add_var', variableId: 'v_speed', delta: '-100' });
    expect(rt.vars.v_speed).toBe(750);
    executeAction(project, rt, { type: 'add_var', variableId: 'v_name', delta: '-A' });
    expect(rt.vars.v_name).toBe('1# 主电机-A');
    executeAction(project, rt, { type: 'add_var', variableId: 'v_run', delta: '1' });
    expect(rt.logs[rt.logs.length - 1].kind).toBe('error');

    executeAction(project, rt, { type: 'call_c', functionName: 'Motor_Start' });
    expect(rt.callCounts.Motor_Start).toBe(1);
    const errCount = rt.logs.length;
    executeAction(project, rt, { type: 'call_c', functionName: '1bad fn' });
    expect(rt.logs.length).toBe(errCount + 1);
    expect(rt.logs[rt.logs.length - 1].kind).toBe('error');
    expect(rt.callCounts['1bad fn']).toBeUndefined();

    executeAction(project, rt, { type: 'goto_page', pageId: 'page2' });
    expect(rt.pageId).toBe('page2');
    expect(rt.history).toEqual(['page1']);
    executeAction(project, rt, { type: 'goto_page', pageId: 'page2' });
    expect(rt.history).toEqual(['page1']); // 已在目标页不重复入栈
    executeAction(project, rt, { type: 'goto_page', pageId: 'missing' });
    expect(rt.logs[rt.logs.length - 1].kind).toBe('error');
    executeAction(project, rt, { type: 'go_back' });
    expect(rt.pageId).toBe('page1');
    executeAction(project, rt, { type: 'go_back' });
    expect(rt.pageId).toBe('page1');
    expect(rt.logs[rt.logs.length - 1].message).toContain('没有历史页面');

    executeAction(project, rt, { type: 'set_text', targetId: 'ghost', text: 'x' });
    expect(rt.logs[rt.logs.length - 1].kind).toBe('error');
    executeAction(project, rt, { type: 'add_var', variableId: 'ghost', delta: '1' });
    expect(rt.logs[rt.logs.length - 1].kind).toBe('error');
  });

  it('fireEvent 按触发器匹配并返回动作数量；未知控件返回 0', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    expect(fireEvent(project, rt, 'btn_start', 'longpress')).toBe(0);
    expect(fireEvent(project, rt, 'ghost', 'click')).toBe(0);
    const executed = fireEvent(project, rt, 'btn_start', 'click');
    expect(executed).toBe(6);
    expect(rt.vars.v_run).toBe(true);
    expect(rt.vars.v_speed).toBe(1500); // set 1200 + add 300
    expect(rt.overrides.lbl_status.text).toBe('运行中');
    expect(rt.overrides.lbl_status.textColor).toBe('#22c55e');
    expect(rt.callCounts.Motor_Start).toBe(1);
    expect(fireEvent(project, rt, 'btn_misc', 'click')).toBe(4);
    expect(rt.overrides.lbl_hidden.visible).toBe(false);
    expect(rt.callCounts['bad name!']).toBeUndefined();
    expect(fireEvent(project, rt, 'btn_nav', 'click')).toBe(1);
    expect(rt.pageId).toBe('page2');
    expect(fireEvent(project, rt, 'btn_back', 'click')).toBe(1);
    expect(rt.pageId).toBe('page1');
  });
});

describe('runtime 控件输入', () => {
  it('applyWidgetInput 滑块拖动写回变量并触发 value_changed 事件', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    applyWidgetInput(project, rt, 'sld_speed', { value: 2000 });
    expect(rt.vars.v_speed).toBe(2000);
    expect(rt.overrides.val_speed.text).toBe('2000 RPM');
    expect(rt.overrides.chart_speed).toBeUndefined();
    expect(rt.charts.chart_speed).toEqual([2, 3, 4, 2000]);
    // 触发了 evt_slider(value_changed)：add_var 0 计 1 次动作
    expect(rt.logs.some((l) => l.message.includes('数值改变'))).toBe(true);
  });

  it('applyWidgetInput 开关/复选框/下拉框/输入框写回，只读绑定拒绝输入', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    applyWidgetInput(project, rt, 'sw_run', { checked: true });
    expect(rt.vars.v_run).toBe(true);
    expect(rt.overrides.led_run.on).toBe(true);
    applyWidgetInput(project, rt, 'ta_name', { text: '9# 电机' });
    expect(rt.vars.v_name).toBe('9# 电机');
    applyWidgetInput(project, rt, 'dd', { selectedIndex: 2 });
    expect(rt.vars.v_speed).toBe(2); // 下拉框写入索引
    applyWidgetInput(project, rt, 'lbl_ro', { text: '黑' });
    expect(rt.vars.v_name).toBe('9# 电机'); // readOnly 绑定拒绝
    applyWidgetInput(project, rt, 'ghost', { value: 1 });
  });

  it('keypadPress 追加数字、尊重 maxLength、退格与错误目标', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    keypadPress(project, rt, 'kp', '7');
    expect(rt.vars.v_name).toBe('1# 主电机7');
    expect(rt.overrides.ta_name.text).toBe('1# 主电机7');
    keypadPress(project, rt, 'kp', '8');
    keypadPress(project, rt, 'kp', '9');
    // "1# 主电机" 长度为 6 个字符（1 # 空格 主 电 机），maxLength=8 最多再追加 2 个
    expect(rt.vars.v_name).toBe('1# 主电机78');
    keypadPress(project, rt, 'kp', '⌫');
    expect(rt.vars.v_name).toBe('1# 主电机7');
    expect(rt.logs.some((l) => l.message.includes('键盘输入'))).toBe(true);
    // 键盘目标缺失/不是 textarea
    const broken = buildProject();
    broken.pages[1].widgets = broken.pages[1].widgets.map((w) => (w.id === 'kp' ? { ...w, targetId: '' } : w));
    const rt2 = initRuntime(broken);
    keypadPress(broken, rt2, 'kp', '1');
    expect(rt2.logs[rt2.logs.length - 1].kind).toBe('error');
  });
});

describe('runtime 自动仿真与时间推进', () => {
  it('autoVariableValue 覆盖 manual/sine/ramp/random/bool/string', () => {
    const project = buildProject();
    const vTemp = project.variables.find((v) => v.id === 'v_temp')!;
    const vRamp = project.variables.find((v) => v.id === 'v_ramp')!;
    const vRand = project.variables.find((v) => v.id === 'v_rand')!;
    const vSpeed = project.variables.find((v) => v.id === 'v_speed')!;
    const vBool = project.variables.find((v) => v.id === 'v_boolsim')!;

    expect(autoVariableValue(vSpeed, 5, 0)).toBe(1200);
    // sine 在 t=period/4 附近从 min 向 max 走
    const st = autoVariableValue(vTemp, 4.5, 0) as number;
    expect(st).toBeGreaterThan(24);
    expect(st).toBeLessThanOrEqual(42);
    expect(Number.isInteger(st * 100)).toBe(true);
    // ramp: t=25 为周期一半 → 约 50；t=50 → 回到 0
    expect(autoVariableValue(vRamp, 25, 0)).toBe(50);
    expect(autoVariableValue(vRamp, 50, 0)).toBe(0);
    // random 在 [10,20] 内且可复现
    const r1 = autoVariableValue(vRand, 1.2, 0);
    const r2 = autoVariableValue(vRand, 1.2, 0);
    expect(r1).toBe(r2);
    expect(r1 as number).toBeGreaterThanOrEqual(10);
    expect(r1 as number).toBeLessThanOrEqual(20);
    // bool 经由中点阈值判断
    expect(typeof autoVariableValue(vBool, 1, 0)).toBe('boolean');
    // string 类型走 else 分支（非 manual 时保持/格式化）
    const vs = varDef({ id: 's', name: 's', type: 'string', initial: 'x', simMode: 'sine', simMin: 0, simMax: 10, simPeriod: 5 });
    // 5 + 5*sin(2π/5 - π/2) ≈ 3.4549 → 格式化为 1 位小数
    expect(autoVariableValue(vs, 1, 0)).toBe('3.5');
  });

  it('tickRuntime 更新非 manual 变量、尊重 paused 并钳制 dt', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    const speedBefore = rt.vars.v_speed;
    tickRuntime(project, rt, 0.5);
    expect(rt.clock).toBeCloseTo(0.5, 6);
    expect(rt.elapsedMs).toBeCloseTo(500, 6);
    expect(rt.vars.v_speed).toBe(speedBefore); // manual 不变
    expect(rt.vars.v_ramp).toBe(1); // 0.5/50 * 100 = 1
    expect(rt.vars.v_temp).not.toBe(32);
    expect(rt.tickCount).toBe(1);
    const t1 = rt.clock;
    rt.paused = true;
    tickRuntime(project, rt, 0.5);
    expect(rt.clock).toBe(t1);
    expect(rt.tickCount).toBe(1);
    rt.paused = false;
    tickRuntime(project, rt, 99); // dt 钳制到 1 秒
    expect(rt.clock).toBeCloseTo(t1 + 1, 6);
    expect(rt.tickCount).toBe(2);
    tickRuntime(project, rt, -3); // 负 dt 钳制到 0
    expect(rt.clock).toBeCloseTo(t1 + 1, 6);
  });

  it('resetRuntime / variableDisplayValue / effectiveWidget', () => {
    const project = buildProject();
    const rt = initRuntime(project);
    setVariable(project, rt, 'v_speed', 999);
    const fresh = resetRuntime(project);
    expect(fresh.vars.v_speed).toBe(1200);
    expect(rt.vars.v_speed).toBe(999);
    expect(variableDisplayValue(project.variables[0], 1200.9)).toBe('1200');
    expect(variableDisplayValue(project.variables[1], 32.126)).toBe('32.13');
    expect(variableDisplayValue(project.variables[2], true)).toBe('true');
    expect(variableDisplayValue(project.variables[2], false)).toBe('false');
    expect(variableDisplayValue(project.variables[3], '电机')).toBe('电机');
    expect(effectiveWidget(findWidget(project, 'lbl_status')!.widget, rt).text).toBe('已停止');
    expect(findWidget(project, 'nope')).toBeNull();
  });
});
