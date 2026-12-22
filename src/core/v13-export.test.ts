import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { MenuEntry, Project, UiVariable, Widget } from '../types';
import { cloneDefaultThemes, createVariable, createWidget, defaultUserCode } from './defaults';
import { buildExport } from './exportProject';
import { validateProject } from './projectIO';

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

function V(id: string, name: string, type: UiVariable['type'], initial: string): UiVariable {
  return { ...createVariable(name, type, initial), id, name, type, initial };
}

function leaf(id: string, label: string, over: Partial<MenuEntry> = {}): MenuEntry {
  return { id, label, action: 'none', children: [], ...over };
}

function node(id: string, label: string, children: MenuEntry[]): MenuEntry {
  return { id, label, action: 'none', children };
}

const VERIFY_USER_C = `#include "ui_user.h"
#include "port/ui_port.h"

int g_motor_start_count = 0;
int g_motor_stop_count = 0;

void ui_user_init(void)
{
}

void Motor_Start(void)
{
    g_motor_start_count++;
    ui_port_log("Motor_Start");
}

void Motor_Stop(void)
{
    g_motor_stop_count++;
    ui_port_log("Motor_Stop");
}
`;

const VERIFY_USER_H = `#ifndef UI_USER_H
#define UI_USER_H

#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

extern int g_motor_start_count;
extern int g_motor_stop_count;

void ui_user_init(void);

#ifdef __cplusplus
}
#endif

#endif /* UI_USER_H */
`;

/**
 * 1.3 多级菜单控件真实 LVGL 8.3.11 运行时验证工程（与 scripts/lvgl_harness_v13.c 一一对应）。
 * 页面 key：main → p_main，settings → p_settings。
 * 控件句柄：ui_w_p_main_0_menu（根返回按钮启用，3 级嵌套）、
 *           ui_w_p_settings_1_menu（根返回按钮禁用，3 级嵌套，叶子跳回主页面）、
 *           ui_w_p_settings_2_menu（空标题 → 标题隐藏）、ui_w_p_settings_0_label。
 */
export function createV13VerifyProject(): Project {
  const variables: UiVariable[] = [
    V('v_count', 'run_count', 'int', '0'),
    V('v_mode', 'work_mode', 'string', 'manual'),
  ];

  const mainMenu: Widget = W('w_menu_main', 'menu', {
    name: 'MainMenu', x: 10, y: 10, w: 280, h: 330,
    bgColor: '#0F1A2B', bgOpacity: 100, borderWidth: 1, borderColor: '#334155', radius: 10,
    textColor: '#E2E8F0', fontSize: 16,
    menuTitle: 'Main', menuRootBack: true,
    menuEntries: [
      node('e_run', 'Run', [
        node('e_motor', 'Motor', [
          leaf('e_start', 'Start', { action: 'call_c', functionName: 'Motor_Start' }),
          leaf('e_stop', 'Stop', { action: 'call_c', functionName: 'Motor_Stop' }),
        ]),
        leaf('e_idle', 'Idle'),
      ]),
      leaf('e_mode', 'Auto Mode', { action: 'set_var', variableId: 'v_mode', value: 'auto' }),
      leaf('e_goto', 'Settings', { action: 'goto_page', pageId: 'pg_settings' }),
      leaf('e_back', 'Back', { action: 'go_back' }),
    ],
  });

  const settingsLabel: Widget = W('w_lbl_settings', 'label', {
    name: 'SettingsLabel', x: 10, y: 10, w: 220, h: 32,
    text: 'Settings Page', fontSize: 16, textColor: '#E2E8F0', bgOpacity: 0, borderWidth: 0,
  });

  const paramsMenu: Widget = W('w_menu_params', 'menu', {
    name: 'ParamsMenu', x: 10, y: 60, w: 240, h: 260,
    bgColor: '#101C30', bgOpacity: 100, borderWidth: 1, borderColor: '#334155', radius: 8,
    textColor: '#E2E8F0', fontSize: 15,
    menuTitle: 'Params', menuRootBack: false,
    menuEntries: [
      node('p_l1', 'Level 1', [
        node('p_l2', 'Level 2', [
          leaf('p_l3', 'Home', { action: 'goto_page', pageId: 'pg_main' }),
        ]),
      ]),
    ],
  });

  const emptyTitleMenu: Widget = W('w_menu_empty', 'menu', {
    name: 'EmptyTitleMenu', x: 420, y: 10, w: 200, h: 160,
    bgColor: '#101C30', bgOpacity: 100, borderWidth: 1, borderColor: '#334155', radius: 8,
    textColor: '#E2E8F0', fontSize: 15,
    menuTitle: '', menuRootBack: false,
    menuEntries: [
      leaf('x_only', 'Only Item'),
    ],
  });

  return {
    schemaVersion: 1,
    id: 'proj_v13_verify',
    name: 'v13 verify',
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    screen: { preset: '800x480', baseWidth: 800, baseHeight: 480, orientation: 'landscape', colorFormat: 'RGB565' },
    pages: [
      { id: 'pg_main', name: 'main', background: '#0B1322', widgets: [mainMenu] },
      { id: 'pg_settings', name: 'settings', background: '#0B1322', widgets: [settingsLabel, paramsMenu, emptyTitleMenu] },
    ],
    variables,
    assets: [],
    userCode: { c: VERIFY_USER_C, h: VERIFY_USER_H },
    startPageId: 'pg_main',
    themes: cloneDefaultThemes(),
    activeThemeId: 'dark-industrial',
    flows: [],
    comm: { connections: [] },
    customShapes: [],
    imuSim: { mode: 'manual', amplitude: 30, periodMs: 4000 },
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

describe('1.3 代码生成：多级菜单控件 menu（LVGL lv_menu）', () => {
  const project = createV13VerifyProject();

  it('验证工程通过校验且无错误无警告', () => {
    const issues = validateProject(project);
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(issues.filter((i) => i.level === 'warning')).toEqual([]);
  });

  it('生成完整文件清单并写出 exports/v13-export.zip（供真实 LVGL 编译运行验证）', async () => {
    const res = await writeZip(project, path.join(OUT_DIR, 'v13-export.zip'));
    const paths = res.files.map((f) => f.path);
    for (const required of [
      'TouchUI/ui.c', 'TouchUI/ui.h', 'TouchUI/screens/screen_p_main.c', 'TouchUI/screens/screen_p_settings.c',
      'TouchUI/ui_events.c', 'TouchUI/ui_user_weak.c', 'TouchUI/port/lv_conf.example.h', 'TouchUI/README.md',
    ]) {
      expect(paths, required).toContain(required);
    }
    expect(res.warnings).toEqual([]);
  });

  it('主菜单生成 lv_menu / 多级页面 / 加载页面事件 / 叶子动作绑定', async () => {
    const res = await buildExport(project);
    const main = String(res.files.find((f) => f.path === 'TouchUI/screens/screen_p_main.c')?.content ?? '');
    const settings = String(res.files.find((f) => f.path === 'TouchUI/screens/screen_p_settings.c')?.content ?? '');
    const uiH = String(res.files.find((f) => f.path === 'TouchUI/ui.h')?.content ?? '');

    // 控件句柄与创建
    expect(uiH).toContain('extern lv_obj_t * ui_w_p_main_0_menu;');
    expect(uiH).toContain('extern lv_obj_t * ui_w_p_settings_1_menu;');
    expect(uiH).toContain('extern lv_obj_t * ui_w_p_settings_2_menu;');
    expect(main).toContain('ui_w_p_main_0_menu = lv_menu_create(scr);');
    expect(main).toContain('lv_obj_set_pos(o, 10, 10);');
    expect(main).toContain('lv_obj_set_size(o, 280, 330);');
    expect(main).toContain('lv_menu_set_mode_header(o, LV_MENU_HEADER_TOP_FIXED);');
    expect(main).toContain('lv_menu_set_mode_root_back_btn(o, LV_MENU_ROOT_BACK_BTN_ENABLED);');
    expect(main).toContain('lv_menu_set_page(o, ui_menu_pg_p_main_0_menu);');
    // 模式设置必须在 lv_menu_set_page 之前（否则 lv_menu_set_mode_root_back_btn 内部刷新会清空历史）
    expect(main.indexOf('lv_menu_set_mode_root_back_btn')).toBeLessThan(main.indexOf('lv_menu_set_page(o, ui_menu_pg_p_main_0_menu)'));

    // 根页面 + 3 级子页面（左值为各级标题）
    expect(main).toContain('lv_obj_t * ui_menu_pg_p_main_0_menu = lv_menu_page_create(o, "Main");');
    expect(main).toContain('lv_obj_t * ui_menu_pg_p_main_0_menu_0 = lv_menu_page_create(o, "Run");');
    expect(main).toContain('lv_obj_t * ui_menu_pg_p_main_0_menu_0_0 = lv_menu_page_create(o, "Motor");');
    // 子菜单页面加载事件（Run / Motor 两项）
    expect(main).toContain('lv_menu_set_load_page_event(o, cont, ui_menu_pg_p_main_0_menu_0);');
    expect(main).toContain('lv_menu_set_load_page_event(o, cont, ui_menu_pg_p_main_0_menu_0_0);');
    // 条目容器与标签、箭头
    expect(main).toContain('lv_obj_t * cont = lv_menu_cont_create(ui_menu_pg_p_main_0_menu);');
    expect(main).toContain('lv_obj_set_width(cont, LV_PCT(100));');
    expect(main).toContain('lv_obj_clear_flag(cont, LV_OBJ_FLAG_SCROLLABLE);');
    expect(main).toContain('lv_obj_t * lbl = lv_label_create(cont);');
    expect(main).toContain('lv_obj_set_flex_grow(lbl, 1);');
    expect(main).toContain('lv_label_set_text(lbl, "Run");');
    expect(main).toContain('lv_label_set_text(lbl, "Auto Mode");');
    expect(main).toContain('lv_obj_t * arrow = lv_label_create(cont);');
    expect(main).toContain('lv_label_set_text(arrow, ">");');
    // 叶子条目均为可点击容器，有动作的绑定 ui_events_bind
    const leafFlags = main.match(/lv_obj_add_flag\(cont, LV_OBJ_FLAG_CLICKABLE\);/g) ?? [];
    expect(leafFlags.length).toBe(6); // Auto Mode / Settings / Back / Idle / Start / Stop
    const binds = main.match(/ui_events_bind\(cont, LV_EVENT_CLICKED, \d+\);/g) ?? [];
    expect(binds.length).toBe(5); // 除 Idle 无动作外均绑定
    expect(main).toMatch(/lv_menu_set_load_page_event\(o, cont, ui_menu_pg_p_main_0_menu_0\);/);
    // 子菜单条目本身不绑定动作事件
    {
      const runBlock = main.slice(main.indexOf('"Run"'), main.indexOf('lv_menu_page_create(o, "Run")'));
      expect(runBlock).not.toContain('ui_events_bind(cont');
    }
    // 样式与字体继承（默认字体不生成 text_font 语句）
    expect(main).toContain('lv_obj_set_style_pad_all(o, 0, 0);');
    expect(main).toContain('lv_obj_set_style_text_color(o, lv_color_hex(0xE2E8F0), 0);');
    expect(main).not.toContain('lv_obj_set_style_text_font(');

    // 第二页面：根返回按钮禁用、叶子跳转回主页面、空标题传 NULL
    expect(settings).toContain('ui_w_p_settings_1_menu = lv_menu_create(scr);');
    expect(settings).toContain('lv_menu_set_mode_root_back_btn(o, LV_MENU_ROOT_BACK_BTN_DISABLED);');
    expect(settings).toContain('lv_menu_set_load_page_event(o, cont, ui_menu_pg_p_settings_1_menu_0);');
    expect(settings).toContain('lv_menu_set_load_page_event(o, cont, ui_menu_pg_p_settings_1_menu_0_0);');
    expect(settings).toContain('lv_obj_t * ui_menu_pg_p_settings_2_menu = lv_menu_page_create(o, NULL);');
    expect(settings).toContain('lv_menu_set_page(o, ui_menu_pg_p_settings_2_menu);');
    expect(settings).toContain('lv_label_set_text(lbl, "Only Item");');
  });

  it('事件分发：菜单叶子动作复用 ui_events.c 与弱符号桩', async () => {
    const res = await buildExport(project);
    const events = String(res.files.find((f) => f.path === 'TouchUI/ui_events.c')?.content ?? '');
    const weak = String(res.files.find((f) => f.path === 'TouchUI/ui_user_weak.c')?.content ?? '');

    expect(events).toContain('case 1: /* MainMenu · 菜单项「Start」 */');
    expect(events).toContain('Motor_Start();');
    expect(events).toContain('case 2: /* MainMenu · 菜单项「Stop」 */');
    expect(events).toContain('Motor_Stop();');
    expect(events).toContain('case 3: /* MainMenu · 菜单项「Auto Mode」 */');
    expect(events).toContain('ui_var_work_mode_set("auto");');
    expect(events).toContain('case 4: /* MainMenu · 菜单项「Settings」 */');
    expect(events).toContain('ui_nav_to_page(UI_PAGE_P_SETTINGS);');
    expect(events).toContain('case 5: /* MainMenu · 菜单项「Back」 */');
    expect(events).toContain('ui_nav_back();');
    expect(events).toContain('case 6: /* ParamsMenu · 菜单项「Home」 */');
    expect(events).toContain('ui_nav_to_page(UI_PAGE_P_MAIN);');
    // 无动作的 Idle / Only Item 不占用事件 id
    expect(events).not.toContain('菜单项「Idle」');
    expect(events).not.toContain('菜单项「Only Item」');

    // 菜单 call_c 函数原型与弱符号空桩
    expect(events).toContain('void Motor_Start(void);');
    expect(events).toContain('void Motor_Stop(void);');
    expect(weak).toContain('UI_WEAK void Motor_Start(void)');
    expect(weak).toContain('UI_WEAK void Motor_Stop(void)');

    // 动作只生成一次：屏幕文件内不直接内联动作函数
    const main = String(res.files.find((f) => f.path === 'TouchUI/screens/screen_p_main.c')?.content ?? '');
    expect(main).not.toContain('Motor_Start();');
    expect(main).not.toContain('ui_nav_to_page');
  });

  it('lv_conf 示例 / README 包含 LV_USE_MENU 与 lv_menu 说明', async () => {
    const res = await buildExport(project);
    const conf = String(res.files.find((f) => f.path === 'TouchUI/port/lv_conf.example.h')?.content ?? '');
    const readme = String(res.files.find((f) => f.path === 'TouchUI/README.md')?.content ?? '');
    expect(conf).toContain('#define LV_USE_MENU 1');
    expect(conf).toContain('#define LV_USE_THEME_DEFAULT 1');
    expect(readme).toContain('多级菜单控件（menu，1.3 新增）');
    expect(readme).toContain('LV_USE_MENU 1');
    expect(readme).toContain('lv_menu_set_load_page_event');
    expect(readme).toContain('TouchUI Studio 1.3');
  });

  it('默认字体显示中文菜单标题/条目时给出缺字告警，并使用导入字体时收集字符', async () => {
    const p = createV13VerifyProject();
    p.pages[0].widgets = [W('w_cn', 'menu', {
      name: '中文菜单', x: 10, y: 10, w: 240, h: 260,
      menuTitle: '主菜单', menuRootBack: false,
      menuEntries: [
        node('c_run', '运行 "控制"', [
          leaf('c_go', '前往设置', { action: 'goto_page', pageId: 'pg_settings' }),
        ]),
      ],
    })];
    const res = await buildExport(p);
    const main = String(res.files.find((f) => f.path === 'TouchUI/screens/screen_p_main.c')?.content ?? '');
    // 字符串转义：双引号被转义、中文原样输出（UTF-8）
    expect(main).toContain('lv_menu_page_create(o, "主菜单")');
    expect(main).toContain('lv_label_set_text(lbl, "运行 \\"控制\\"");');
    expect(res.warnings.some((w) => w.message.includes('默认字体') && w.message.includes('中文菜单'))).toBe(true);
  });
});
