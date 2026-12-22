import type { Asset, Page, Project, ScreenConfig, ThemeDef, UserCode, Widget, WidgetType, UiVariable, WidgetEvent, Action } from '../types';
import { defaultMenuEntries } from './menu';

export const PALETTE = {
  pageBg: '#0b1322',
  panel: '#111d2f',
  card: '#162539',
  cardAlt: '#0f1a2b',
  border: '#263a54',
  accent: '#3b82f6',
  accentSoft: '#1d4ed8',
  green: '#22c55e',
  red: '#ef4444',
  amber: '#f59e0b',
  cyan: '#22d3ee',
  text: '#e6eef9',
  muted: '#8ea3bf',
  track: '#22344d',
  white: '#ffffff',
};

export const SCREEN_PRESETS = [
  { id: '480x272', label: '480 × 272（4.3 寸常见 WVGA 级）', width: 480, height: 272 },
  { id: '800x480', label: '800 × 480（4.3 寸常见高分辨率）', width: 800, height: 480 },
  { id: 'custom', label: '自定义分辨率', width: 800, height: 480 },
] as const;

export function screenDims(screen: ScreenConfig): { width: number; height: number } {
  return screen.orientation === 'landscape'
    ? { width: screen.baseWidth, height: screen.baseHeight }
    : { width: screen.baseHeight, height: screen.baseWidth };
}

export function newId(prefix = 'id'): string {
  const raw = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
    : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${raw}`;
}

export const CONTROL_META: Record<WidgetType, { label: string; group: '基础' | '输入' | '显示' | '容器' | '高级' | '图形'; desc: string }> = {
  label: { label: '文本 Label', group: '基础', desc: '静态或绑定变量的文字' },
  button: { label: '按钮 Button', group: '基础', desc: '可点击的触摸按钮' },
  image: { label: '图片 Image', group: '基础', desc: 'PNG/JPG/SVG 图片资源' },
  panel: { label: '容器 Panel', group: '容器', desc: '分组背景、卡片，可启用 Flex / Grid 自动布局' },
  switch: { label: '开关 Switch', group: '输入', desc: '布尔状态切换开关' },
  slider: { label: '滑动条 Slider', group: '输入', desc: '数值拖动调节' },
  checkbox: { label: '复选框 Checkbox', group: '输入', desc: '布尔勾选' },
  dropdown: { label: '下拉框 Dropdown', group: '输入', desc: '选项列表选择' },
  textarea: { label: '输入框 Textarea', group: '输入', desc: '单行文本输入' },
  keypad: { label: '数字键盘 Keypad', group: '输入', desc: '向输入框输入数字' },
  bar: { label: '进度条 Bar', group: '显示', desc: '水平进度/百分比' },
  arc: { label: '圆形仪表 Arc', group: '显示', desc: '环形数值仪表' },
  led: { label: 'LED 指示灯', group: '显示', desc: '状态指示与脉冲' },
  value: { label: '数值显示 Value', group: '显示', desc: '带小数位与单位的数字' },
  chart: { label: '折线图 Chart', group: '显示', desc: '实时数据趋势曲线' },
  table: { label: '表格 Table', group: '高级', desc: 'LVGL lv_table 行列数据表' },
  calendar: { label: '日历 Calendar', group: '高级', desc: 'LVGL lv_calendar 日期选择' },
  qrcode: { label: '二维码 QRCode', group: '高级', desc: 'LVGL lv_qrcode 真实二维码' },
  roller: { label: '滚轮选择 Roller', group: '高级', desc: 'LVGL lv_roller 滚轮选项' },
  list: { label: '列表 List', group: '高级', desc: 'LVGL lv_list 可滚动按钮列表' },
  shape: { label: '图形 Shape', group: '图形', desc: '矢量图形：矩形/圆角/椭圆/三角/菱形/星形/六边形/箭头/直线/自定义多边形' },
  menu: { label: '菜单 Menu', group: '高级', desc: 'LVGL lv_menu 多级菜单树：标题栏、返回按钮、N 级子菜单与条目动作' },
};

export const DEFAULT_THEMES: ThemeDef[] = [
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
];

export function cloneDefaultThemes(): ThemeDef[] {
  return DEFAULT_THEMES.map((t) => ({ id: t.id, name: t.name, tokens: { ...t.tokens } }));
}

export const EVENT_LABELS: Record<string, string> = {
  click: '点击',
  longpress: '长按',
  press: '按下',
  release: '松开',
  value_changed: '数值改变',
};

export const ACTION_LABELS: Record<string, string> = {
  goto_page: '跳转页面',
  go_back: '返回上一页',
  set_text: '修改文字',
  set_color: '修改颜色',
  set_visible: '显示 / 隐藏控件',
  set_var: '设置变量',
  add_var: '变量数值加减',
  call_c: '调用 C 函数',
};

export function defaultUserCode(projectName = 'TouchUI_Project'): UserCode {
  return {
    h: `#ifndef UI_USER_H
#define UI_USER_H

#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/* 在此声明用户自定义硬件函数，例如：
 * void Motor_Start(void);
 * void Motor_Stop(void);
 */

void ui_user_init(void);

#ifdef __cplusplus
}
#endif

#endif /* UI_USER_H */
`,
    c: `/**
 * @file ui_user.c
 * @brief 用户硬件逻辑扩展文件 —— TouchUI Studio 重新导出时保留本文件内容。
 *
 * 生成器只负责调用 ui_user_init() 以及你在事件动作中填写的 C 函数名，
 * 不会虚构电机、蜂鸣器等硬件驱动。
 */
#include "ui_user.h"
#include "port/ui_port.h"

void ui_user_init(void)
{
    /* 项目: ${projectName}
     * 可在此初始化外设。示例：
     *   Motor_Init();
     *   HAL_GPIO_WritePin(...);
     * 模拟器不会执行本文件，只记录动作日志。
     */
}
`,
  };
}

const BASE_STYLE = {
  visible: true,
  locked: false,
  opacity: 100,
  bgColor: '#1e293b',
  bgOpacity: 100,
  borderColor: '#334155',
  borderWidth: 0,
  radius: 0,
  shadowEnabled: false,
  shadowColor: '#000000',
  shadowWidth: 12,
  shadowOffsetX: 0,
  shadowOffsetY: 4,
  textColor: '#e6eef9',
  fontSize: 16,
  fontFamily: 'default',
  textAlign: 'left' as const,
  text: '',
  color: '#3b82f6',
};

export function createWidget(type: WidgetType, x: number, y: number, existing: Widget[] = [], fontFamily = 'default'): Widget {
  const counts = existing.filter((w) => w.type === type).length;
  const id = newId('w');
  const base: Widget = {
    id,
    type,
    name: `${CONTROL_META[type].label.split(' ')[0]} ${counts + 1}`,
    x: Math.round(x),
    y: Math.round(y),
    w: 120,
    h: 40,
    ...BASE_STYLE,
    fontFamily,
    events: [],
    binding: null,
    parentId: null,
  };
  switch (type) {
    case 'label':
      return { ...base, w: 128, h: 30, text: '文本标签', bgOpacity: 0, textAlign: 'left' };
    case 'button':
      return { ...base, w: 124, h: 46, text: '按钮', bgColor: '#2563eb', radius: 8, textColor: '#ffffff', textAlign: 'center', shadowEnabled: true, shadowColor: '#0f172a', shadowWidth: 10, shadowOffsetY: 3 };
    case 'image':
      return { ...base, w: 96, h: 96, bgOpacity: 0, fit: 'contain' };
    case 'panel':
      return { ...base, w: 240, h: 150, bgColor: PALETTE.panel, radius: 12, borderWidth: 1, borderColor: PALETTE.border };
    case 'switch':
      return { ...base, w: 58, h: 30, checked: false, trackColor: PALETTE.track, color: PALETTE.accent, knobColor: '#f8fafc' };
    case 'slider':
      return { ...base, w: 180, h: 32, min: 0, max: 100, step: 1, value: 50, trackColor: PALETTE.track, color: PALETTE.accent, knobColor: '#f8fafc' };
    case 'bar':
      return { ...base, w: 180, h: 16, min: 0, max: 100, step: 1, value: 60, trackColor: PALETTE.track, color: PALETTE.accent, radius: 8 };
    case 'arc':
      return { ...base, w: 140, h: 140, min: 0, max: 100, step: 1, value: 65, thickness: 12, color: PALETTE.accent, trackColor: PALETTE.track, showValue: true, textAlign: 'center' };
    case 'led':
      return { ...base, w: 28, h: 28, on: false, color: PALETTE.green, offColor: '#475569', pulse: false };
    case 'value':
      return { ...base, w: 130, h: 44, value: 25.4, decimals: 1, unit: '℃', fontSize: 30, bgOpacity: 0, textAlign: 'left', textColor: PALETTE.text };
    case 'dropdown':
      return { ...base, w: 164, h: 40, options: ['选项 1', '选项 2', '选项 3'], selectedIndex: 0, bgColor: '#162539', borderWidth: 1, borderColor: PALETTE.border, radius: 8, fontSize: 15 };
    case 'checkbox':
      return { ...base, w: 148, h: 30, text: '复选选项', checked: false, bgOpacity: 0, color: PALETTE.accent, fontSize: 15 };
    case 'chart':
      return { ...base, w: 280, h: 150, chartPoints: [18, 32, 26, 44, 38, 56, 48, 66, 58, 74], chartMin: 0, chartMax: 100, color: '#38bdf8', gridColor: '#24364d', bgColor: '#0d1828', borderWidth: 1, borderColor: '#203149', radius: 8, showPoints: false };
    case 'textarea':
      return { ...base, w: 190, h: 40, text: '', placeholder: '请输入内容', maxLength: 32, bgColor: '#0f1a2b', borderWidth: 1, borderColor: PALETTE.border, radius: 8, fontSize: 15 };
    case 'keypad':
      return { ...base, w: 210, h: 260, bgColor: '#0f1a2b', keyColor: '#22344d', color: '#3b82f6', textColor: '#e6eef9', borderWidth: 1, borderColor: PALETTE.border, radius: 10, targetId: '', fontSize: 18 };
    case 'table':
      return {
        ...base, w: 280, h: 140, rows: 4, cols: 4, bgColor: '#0f1a2b', borderWidth: 1, borderColor: PALETTE.border, radius: 6, fontSize: 13,
        textColor: '#e2e8f0', color: PALETTE.accent,
        tableData: [['参数', '设定值', '实际值', '单位'], ['目标温度', '65', '64', '℃'], ['转速', '1200', '1198', 'RPM'], ['电压', '24.0', '24.1', 'V']],
      };
    case 'calendar':
      return { ...base, w: 236, h: 220, bgColor: '#0f1a2b', borderWidth: 1, borderColor: PALETTE.border, radius: 8, textColor: '#e6eef9', color: PALETTE.accent, selectedDate: '2026-12-21', fontSize: 14 };
    case 'qrcode':
      return { ...base, w: 120, h: 120, text: 'https://touchui.studio', bgColor: '#ffffff', bgOpacity: 100, textColor: '#0f172a', radius: 0, fontSize: 12 };
    case 'roller':
      return { ...base, w: 140, h: 112, options: ['自动', '手动', '点动', '远程'], selectedIndex: 1, bgColor: '#0f1a2b', borderWidth: 1, borderColor: PALETTE.border, radius: 8, fontSize: 15, textColor: '#e6eef9', color: PALETTE.accent, textAlign: 'center' };
    case 'list':
      return { ...base, w: 180, h: 168, options: ['设备总览', '参数设置', '报警记录', '系统信息'], selectedIndex: 0, bgColor: '#0f1a2b', borderWidth: 1, borderColor: PALETTE.border, radius: 8, fontSize: 14, textColor: '#e6eef9', color: PALETTE.accent };
    case 'shape':
      return {
        ...base, name: `图形 ${counts + 1}`, w: 120, h: 120,
        shapeKind: 'star', shapeRotation: 0,
        bgColor: PALETTE.accent, bgOpacity: 100, borderColor: '#ffffff', borderWidth: 2, radius: 0,
      };
    case 'menu':
      return {
        ...base, name: `菜单 ${counts + 1}`, w: 260, h: 300,
        bgColor: '#0f1a2b', borderWidth: 1, borderColor: PALETTE.border, radius: 10, textColor: PALETTE.text, fontSize: 15,
        menuTitle: '主菜单', menuRootBack: false, menuEntries: defaultMenuEntries(),
      };
    default:
      return base;
  }
}

export function defaultLayout(type: 'flex' | 'grid' = 'flex'): NonNullable<Widget['layout']> {
  return { type, direction: 'row', gap: 8, padding: 8, columns: 2, justify: 'start', align: 'start' };
}

export function createBlankPage(name = '主页面', background = PALETTE.pageBg): Page {
  return { id: newId('page'), name, background, widgets: [] };
}

export function createEmptyProject(name = '未命名工程', screen?: Partial<ScreenConfig>): Project {
  const page = createBlankPage('主页面');
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: newId('proj'),
    name,
    createdAt: now,
    updatedAt: now,
    screen: {
      preset: '800x480',
      baseWidth: 800,
      baseHeight: 480,
      orientation: 'landscape',
      colorFormat: 'RGB565',
      ...screen,
    },
    pages: [page],
    variables: [],
    assets: [],
    userCode: defaultUserCode(name),
    startPageId: page.id,
    themes: cloneDefaultThemes(),
    activeThemeId: DEFAULT_THEMES[0].id,
    flows: [],
    comm: { connections: [] },
    customShapes: [],
    imuSim: { mode: 'manual', amplitude: 35, periodMs: 3000 },
  };
}

export function createEvent(trigger: WidgetEvent['trigger'] = 'click', actions: Action[] = []): WidgetEvent {
  return { id: newId('evt'), trigger, actions };
}

export function createVariable(name: string, type: UiVariable['type'] = 'int', initial = '0'): UiVariable {
  return {
    id: newId('var'),
    name,
    type,
    initial,
    simMode: 'manual',
    simMin: 0,
    simMax: 100,
    simPeriod: 10,
  };
}

export function cloneWidget(w: Widget, offsetX = 12, offsetY = 12): Widget {
  const id = newId('w');
  return {
    ...structuredCloneSafe(w),
    id,
    name: `${w.name} 副本`,
    x: w.x + offsetX,
    y: w.y + offsetY,
    binding: w.binding ? { ...w.binding } : null,
    events: (w.events || []).map((ev) => ({
      ...ev,
      id: newId('evt'),
      actions: ev.actions.map((a) => ({ ...a })),
    })),
  };
}

export function structuredCloneSafe<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

export function blankAsset(): Asset {
  return { id: newId('asset'), name: '', kind: 'image', mime: '', dataUrl: '', size: 0 };
}
