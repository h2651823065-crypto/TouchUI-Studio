import { describe, expect, it } from 'vitest';
import type { MenuEntry, Project, UiVariable, Widget } from '../types';
import { createEmptyProject, createVariable, createWidget, CONTROL_META } from './defaults';
import {
  MAX_MENU_DEPTH, MAX_MENU_ENTRIES, MAX_MENU_LABEL, MENU_ACTIONS, MENU_ACTION_LABELS,
  addMenuEntry, clearMenuPageRefs, clearMenuVarRefs, defaultMenuEntries, flattenMenuEntries, hasMenuChildren,
  menuEntryAction, menuEntryCount, menuEntryDepth, menuMaxDepth, moveMenuEntry, newMenuEntryId, removeMenuEntry,
  resolveMenuLevel, sanitizeMenuEntries, updateMenuEntry,
} from './menu';
import { normalizeProject, validateProject } from './projectIO';
import { collectFontChars, defaultFontWarnings } from './codegen/context';
import { activateMenuItem, initRuntime, menuNavigateBack, tickRuntime } from './runtime';
import { useEditor } from '../store/editorStore';

function leaf(id: string, label: string, over: Partial<MenuEntry> = {}): MenuEntry {
  return { id, label, action: 'none', children: [], ...over };
}

function node(id: string, label: string, children: MenuEntry[], over: Partial<MenuEntry> = {}): MenuEntry {
  return { id, label, action: 'none', children, ...over };
}

function menuWidget(over: Partial<Widget> = {}): Widget {
  const base = createWidget('menu', 20, 20);
  return {
    ...base,
    id: 'w_menu',
    type: 'menu',
    name: '菜单',
    menuTitle: '主菜单',
    menuEntries: [
      node('m_run', '运行控制', [
        node('m_motor', '电机控制', [
          leaf('m_start', '启动电机', { action: 'call_c', functionName: 'Motor_Start' }),
          leaf('m_stop', '停止电机', { action: 'call_c', functionName: 'Motor_Stop' }),
        ]),
        leaf('m_mode', '工作模式'),
      ]),
      leaf('m_goto', '打开设置', { action: 'goto_page', pageId: 'pg_set' }),
      leaf('m_set', '切换自动', { action: 'set_var', variableId: 'v_mode', value: 'auto' }),
      leaf('m_back', '返回上一页', { action: 'go_back' }),
    ],
    ...over,
  };
}

function menuProject(over: Partial<Project> = {}, widgetOver: Partial<Widget> = {}): Project {
  const project = createEmptyProject('v13 menu test');
  const vars: UiVariable[] = [
    { ...createVariable('run_count', 'int', '0'), id: 'v_count' },
    { ...createVariable('work_mode', 'string', 'manual'), id: 'v_mode' },
  ];
  const main = project.pages[0];
  const settings = { ...project.pages[0], id: 'pg_set', name: 'settings', widgets: [] as Widget[] };
  main.widgets = [menuWidget(widgetOver)];
  return { ...project, pages: [main, settings], startPageId: main.id, variables: vars, ...over };
}

describe('多级菜单核心 menu.ts', () => {
  it('默认示例菜单树：3 级嵌套、8 个条目、默认动作完整', () => {
    const entries = defaultMenuEntries();
    expect(menuEntryCount(entries)).toBe(8);
    expect(menuMaxDepth(entries)).toBe(3);
    expect(menuEntryDepth(entries, 'mi_run')).toBe(1);
    expect(menuEntryDepth(entries, 'mi_run_motor')).toBe(2);
    expect(menuEntryDepth(entries, 'mi_motor_start')).toBe(3);
    expect(menuEntryDepth(entries, 'nope')).toBe(0);
    const flat = flattenMenuEntries(entries);
    expect(flat.map((f) => f.entry.id)).toEqual([
      'mi_run', 'mi_run_motor', 'mi_motor_start', 'mi_motor_stop', 'mi_run_mode', 'mi_param', 'mi_param_temp', 'mi_back',
    ]);
    // 路径索引与父子关系
    expect(flat.find((f) => f.entry.id === 'mi_motor_stop')?.path).toEqual([0, 0, 1]);
    expect(flat.find((f) => f.entry.id === 'mi_back')?.parentId).toBeNull();
    expect(hasMenuChildren(flat.find((f) => f.entry.id === 'mi_run')!.entry)).toBe(true);
    expect(hasMenuChildren(flat.find((f) => f.entry.id === 'mi_run_mode')!.entry)).toBe(false);

    // 动作映射
    expect(menuEntryAction(flat.find((f) => f.entry.id === 'mi_motor_start')!.entry)).toEqual({ type: 'call_c', functionName: 'Motor_Start' });
    expect(menuEntryAction(flat.find((f) => f.entry.id === 'mi_motor_stop')!.entry)).toEqual({ type: 'call_c', functionName: 'Motor_Stop' });
    expect(menuEntryAction(flat.find((f) => f.entry.id === 'mi_back')!.entry)).toEqual({ type: 'go_back' });
    // 子菜单条目与无动作叶子返回 null
    expect(menuEntryAction(flat.find((f) => f.entry.id === 'mi_run')!.entry)).toBeNull();
    expect(menuEntryAction(flat.find((f) => f.entry.id === 'mi_param_temp')!.entry)).toBeNull();
    expect(menuEntryAction(null)).toBeNull();
    expect(MENU_ACTIONS).toEqual(['none', 'goto_page', 'go_back', 'set_var', 'call_c']);
    expect(MENU_ACTION_LABELS.goto_page).toBe('跳转页面');
  });

  it('newMenuEntryId 生成的 id 唯一', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newMenuEntryId()));
    expect(ids.size).toBe(50);
  });

  it('sanitizeMenuEntries：清洗非法输入、截断 label、修正动作、限制深度与总数', () => {
    const raw: unknown[] = [
      null,
      'bad',
      { id: 'a', label: 'A', action: 'call_c', functionName: 'F1' },
      { id: 'a', label: '重复 id', action: 'goto_page', pageId: 'p1' },
      { label: '超长'.repeat(40), action: 'bogus' },
      { id: 'with_child', label: '父', action: 'call_c', functionName: 'IGNORED', children: [{ id: 'c1', label: '子', action: 'go_back' }] },
      { id: 'empty_kids', label: '空子项', action: 'go_back', children: [] },
    ];
    const out = sanitizeMenuEntries(raw);
    expect(out).toHaveLength(5);
    expect(out[0].id).toBe('a');
    expect(out[1].id).not.toBe('a');
    expect(out[1].pageId).toBe('p1');
    expect(Array.from(out[2].label)).toHaveLength(MAX_MENU_LABEL);
    expect(out[2].action).toBe('none');
    // 含子项的条目强制 action = none 且丢弃动作字段
    expect(out[3].action).toBe('none');
    expect(out[3].functionName).toBeUndefined();
    expect(out[3].children?.[0].action).toBe('go_back');
    // 空 children 视为叶子，保留动作
    expect(out[4].action).toBe('go_back');
    expect(out[4].children).toEqual([]);

    // 深度限制：maxDepth=2 时第 3 层被丢弃
    const deep = sanitizeMenuEntries([
      node('l1', '1', [node('l2', '2', [leaf('l3', '3')])]),
    ], 2);
    expect(menuMaxDepth(deep)).toBe(2);
    expect(menuEntryCount(deep)).toBe(2);

    // 总数限制：maxTotal=3 只保留前 3 项（深度优先）
    const wide = sanitizeMenuEntries([
      node('w1', 'W1', [leaf('w1a', 'a'), leaf('w1b', 'b')]),
      leaf('w2', 'W2'),
      leaf('w3', 'W3'),
    ], MAX_MENU_DEPTH, 3);
    expect(menuEntryCount(wide)).toBe(3);
    expect(flattenMenuEntries(wide).map((f) => f.entry.id)).toEqual(['w1', 'w1a', 'w1b']);

    expect(sanitizeMenuEntries(undefined)).toEqual([]);
    expect(sanitizeMenuEntries('nope')).toEqual([]);
  });

  it('menuEntryAction：各动作类型映射与缺失字段处理', () => {
    expect(menuEntryAction(leaf('x', 'x', { action: 'goto_page', pageId: 'pg1' }))).toEqual({ type: 'goto_page', pageId: 'pg1' });
    expect(menuEntryAction(leaf('x', 'x', { action: 'goto_page' }))).toBeNull();
    expect(menuEntryAction(leaf('x', 'x', { action: 'set_var', variableId: 'v1', value: '42' }))).toEqual({ type: 'set_var', variableId: 'v1', value: '42' });
    expect(menuEntryAction(leaf('x', 'x', { action: 'set_var', variableId: 'v1' }))).toEqual({ type: 'set_var', variableId: 'v1', value: '' });
    expect(menuEntryAction(leaf('x', 'x', { action: 'set_var' }))).toBeNull();
    expect(menuEntryAction(leaf('x', 'x', { action: 'call_c', functionName: 'Foo' }))).toEqual({ type: 'call_c', functionName: 'Foo' });
    expect(menuEntryAction(leaf('x', 'x', { action: 'call_c' }))).toBeNull();
    expect(menuEntryAction(leaf('x', 'x', { action: 'go_back' }))).toEqual({ type: 'go_back' });
    expect(menuEntryAction(node('n', 'n', [leaf('k', 'k')], { action: 'go_back' }))).toBeNull();
  });

  it('resolveMenuLevel：按路径解析当前层级、标题，非法路径回退到最近有效层级', () => {
    const entries = [
      node('a', 'A', [node('a1', 'A1', [leaf('a1x', 'AX')]), leaf('a2', 'A2')]),
      leaf('b', 'B'),
    ];
    const root = resolveMenuLevel(entries, '主菜单', []);
    expect(root.title).toBe('主菜单');
    expect(root.path).toEqual([]);
    expect(root.items.map((e) => e.id)).toEqual(['a', 'b']);

    const l2 = resolveMenuLevel(entries, '主菜单', [0]);
    expect(l2.title).toBe('A');
    expect(l2.path).toEqual([0]);
    expect(l2.ancestors.map((e) => e.id)).toEqual(['a']);
    expect(l2.items.map((e) => e.id)).toEqual(['a1', 'a2']);

    const l3 = resolveMenuLevel(entries, '主菜单', [0, 0]);
    expect(l3.title).toBe('A1');
    expect(l3.path).toEqual([0, 0]);
    expect(l3.ancestors.map((e) => e.id)).toEqual(['a', 'a1']);
    expect(l3.items.map((e) => e.id)).toEqual(['a1x']);

    // 越界索引丢弃
    expect(resolveMenuLevel(entries, '主菜单', [5]).title).toBe('主菜单');
    expect(resolveMenuLevel(entries, '主菜单', [0, 9]).path).toEqual([0]);
    expect(resolveMenuLevel(entries, '主菜单', [0, 0, 0]).path).toEqual([0, 0]);
    // 指向叶子的路径段丢弃
    const leafPath = resolveMenuLevel(entries, '主菜单', [0, 1, 0]);
    expect(leafPath.path).toEqual([0]);
    expect(leafPath.title).toBe('A');
    // 负数 / 非整数 / undefined
    expect(resolveMenuLevel(entries, '主菜单', [-1, 1.5]).path).toEqual([]);
    expect(resolveMenuLevel(undefined, '', undefined)).toEqual({ items: [], ancestors: [], path: [], title: '' });
  });

  it('addMenuEntry：可新增根项、子项、同级项，并遵守深度 / 总数上限', () => {
    const base = [node('a', 'A', [leaf('a1', 'A1')]), leaf('b', 'B')];

    // 追加根项
    const r1 = addMenuEntry(base, leaf('c', 'C'));
    expect(r1.error).toBeUndefined();
    expect(r1.entries.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    // 原树不可变
    expect(base.map((e) => e.id)).toEqual(['a', 'b']);

    // 追加子项：父项变为子菜单并清除原动作字段
    const withAction = [leaf('p', 'P', { action: 'call_c', functionName: 'Old', pageId: 'pg' })];
    const r2 = addMenuEntry(withAction, leaf('k', 'K'), { parentId: 'p' });
    expect(r2.error).toBeUndefined();
    const parent = r2.entries[0];
    expect(parent.action).toBe('none');
    expect(parent.functionName).toBeUndefined();
    expect(parent.pageId).toBeUndefined();
    expect(parent.children?.map((e) => e.id)).toEqual(['k']);

    // 同级插入
    const r3 = addMenuEntry(base, leaf('a2', 'A2'), { afterId: 'a' });
    expect(r3.error).toBeUndefined();
    expect(r3.entries.map((e) => e.id)).toEqual(['a', 'a2', 'b']);
    const r4 = addMenuEntry(base, leaf('x', 'X'), { afterId: 'a1' });
    expect(r4.entries[0].children?.map((e) => e.id)).toEqual(['a1', 'x']);

    // 不存在父项 / 同级项
    expect(addMenuEntry(base, leaf('z', 'Z'), { parentId: 'missing' }).error).toBe('父菜单项不存在');
    expect(addMenuEntry(base, leaf('z', 'Z'), { afterId: 'missing' }).error).toBe('同级菜单项不存在');

    // 深度上限：逐级嵌套到 MAX_MENU_DEPTH 后不能再加子项
    let tree: MenuEntry[] = [leaf('d1', 'D1')];
    let prevId = 'd1';
    for (let depth = 2; depth <= MAX_MENU_DEPTH; depth++) {
      const res = addMenuEntry(tree, leaf(`d${depth}`, `D${depth}`), { parentId: prevId });
      expect(res.error).toBeUndefined();
      tree = res.entries;
      prevId = `d${depth}`;
    }
    expect(menuMaxDepth(tree)).toBe(MAX_MENU_DEPTH);
    const tooDeep = addMenuEntry(tree, leaf('d7', 'D7'), { parentId: prevId });
    expect(tooDeep.error).toBe(`菜单最多支持 ${MAX_MENU_DEPTH} 级嵌套`);
    expect(tooDeep.entries).toBe(tree);

    // 总数上限
    const full = Array.from({ length: MAX_MENU_ENTRIES }, (_, i) => leaf(`t${i}`, `T${i}`));
    const overflow = addMenuEntry(full, leaf('t_extra', 'extra'));
    expect(overflow.error).toBe(`菜单项总数不能超过 ${MAX_MENU_ENTRIES} 个`);
    expect(overflow.entries).toBe(full);
  });

  it('moveMenuEntry / updateMenuEntry / removeMenuEntry 不可变更新', () => {
    const base = [leaf('a', 'A'), leaf('b', 'B'), leaf('c', 'C')];
    const down = moveMenuEntry(base, 'a', 1);
    expect(down.map((e) => e.id)).toEqual(['b', 'a', 'c']);
    expect(moveMenuEntry(base, 'a', -1)).toBe(base);
    expect(moveMenuEntry(base, 'c', 1)).toBe(base);
    expect(moveMenuEntry(base, 'missing', 1)).toBe(base);

    const upd = updateMenuEntry(base, 'b', { label: 'B2', action: 'go_back' });
    expect(upd[1]).toMatchObject({ id: 'b', label: 'B2', action: 'go_back' });
    expect(upd[0]).toBe(base[0]);
    expect(updateMenuEntry(base, 'missing', { label: 'x' })).toBe(base);

    const removed = removeMenuEntry(base, 'b');
    expect(removed.map((e) => e.id)).toEqual(['a', 'c']);
    expect(removeMenuEntry(base, 'missing')).toBe(base);

    // 嵌套子项的移动与删除
    const nested = [node('p', 'P', [leaf('c1', 'C1'), leaf('c2', 'C2')])];
    expect(moveMenuEntry(nested, 'c1', 1)[0].children?.map((e) => e.id)).toEqual(['c2', 'c1']);
    expect(removeMenuEntry(nested, 'c1')[0].children?.map((e) => e.id)).toEqual(['c2']);
    expect(updateMenuEntry(nested, 'c2', { label: '子2' })[0].children?.[1].label).toBe('子2');
  });

  it('clearMenuPageRefs / clearMenuVarRefs：清理页面与变量引用并保留其余字段', () => {
    const entries = [
      node('g', 'G', [
        leaf('g1', '到 A', { action: 'goto_page', pageId: 'pg_a' }),
        leaf('g2', '到 B', { action: 'goto_page', pageId: 'pg_b' }),
      ]),
      leaf('v1', '设置', { action: 'set_var', variableId: 'v_a', value: 'x' }),
      leaf('v2', '设置2', { action: 'set_var', variableId: 'v_b', value: 'y' }),
    ];
    const cleared = clearMenuPageRefs(entries, 'pg_a');
    expect(cleared[0].children?.[0]).toMatchObject({ action: 'none' });
    expect(cleared[0].children?.[0].pageId).toBeUndefined();
    expect(cleared[0].children?.[1]).toEqual(entries[0].children?.[1]);
    expect(clearMenuPageRefs(entries, 'pg_none')).toBe(entries);

    const clearedVar = clearMenuVarRefs(entries, 'v_b');
    expect(clearedVar[2]).toMatchObject({ action: 'none' });
    expect(clearedVar[2].variableId).toBeUndefined();
    expect(clearedVar[2].value).toBeUndefined();
    expect(clearedVar[1]).toBe(entries[1]);
    expect(clearMenuVarRefs(entries, 'v_none')).toBe(entries);
  });
});

describe('多级菜单控件默认值与工程校验', () => {
  it('CONTROL_META.menu 与 createWidget("menu") 默认值', () => {
    expect(CONTROL_META.menu.label).toContain('菜单');
    expect(CONTROL_META.menu.group).toBe('高级');
    const w = createWidget('menu', 12, 34);
    expect(w.type).toBe('menu');
    expect(w.name).toMatch(/^菜单 \d+$/);
    expect(w.menuTitle).toBe('主菜单');
    expect(w.menuRootBack).toBe(false);
    expect(w.menuEntries && menuEntryCount(w.menuEntries)).toBe(8);
    expect(w.w).toBe(260);
    expect(w.h).toBe(300);
    expect(w.fontFamily).toBe('default');
  });

  it('validateProject：引用不存在的页面/变量与非法函数名报错，空菜单/空名称/超限告警', () => {
    const good = menuProject();
    expect(validateProject(good).filter((i) => i.level === 'error')).toEqual([]);
    expect(validateProject(good).filter((i) => i.level === 'warning')).toEqual([]);

    // goto_page 目标不存在
    const badPage = menuProject({}, {
      menuEntries: [leaf('g', '跳转', { action: 'goto_page', pageId: 'pg_missing' })],
    });
    expect(validateProject(badPage).some((i) => i.level === 'error' && i.message.includes('跳转到不存在的页面'))).toBe(true);

    // set_var 变量不存在
    const badVar = menuProject({}, {
      menuEntries: [leaf('s', '设置', { action: 'set_var', variableId: 'v_missing', value: '1' })],
    });
    expect(validateProject(badVar).some((i) => i.level === 'error' && i.message.includes('引用不存在的变量'))).toBe(true);

    // call_c 函数名非法 / 为空
    const badFn = menuProject({}, {
      menuEntries: [leaf('c', '调用', { action: 'call_c', functionName: '1bad-name' })],
    });
    expect(validateProject(badFn).some((i) => i.level === 'error' && i.message.includes('C 函数名非法'))).toBe(true);

    // 空 label 告警（跳转 / 变量校验跳过无动作叶子）
    const emptyLabel = menuProject({}, {
      menuEntries: [leaf('e', '   '), leaf('ok', '正常', { action: 'call_c', functionName: 'Motor_Start' })],
    });
    const labelIssues = validateProject(emptyLabel).filter((i) => i.level === 'warning');
    expect(labelIssues.some((i) => i.message.includes('缺少名称'))).toBe(true);

    // 空菜单告警
    const emptyMenu = menuProject({}, { menuEntries: [] });
    expect(validateProject(emptyMenu).some((i) => i.level === 'warning' && i.message.includes('没有任何条目'))).toBe(true);

    // 总数超过 64 告警
    const tooMany = menuProject({}, {
      menuEntries: Array.from({ length: MAX_MENU_ENTRIES + 1 }, (_, i) => leaf(`t${i}`, `T${i}`)),
    });
    expect(validateProject(tooMany).some((i) => i.level === 'warning' && i.message.includes('条目过多'))).toBe(true);

    // 深度超过 6 告警
    let deep: MenuEntry = leaf('d7', 'D7');
    for (let d = 6; d >= 1; d--) deep = node(`d${d}`, `D${d}`, [deep]);
    const tooDeep = menuProject({}, { menuEntries: [deep] });
    expect(menuMaxDepth([deep])).toBe(7);
    expect(validateProject(tooDeep).some((i) => i.level === 'warning' && i.message.includes('嵌套过深'))).toBe(true);
  });

  it('normalizeProject：清洗菜单字段（非法条目/动作/深度/总数与字段类型）', () => {
    let deep: unknown = { id: 'd8', label: 'D8', action: 'go_back' };
    for (let d = 7; d >= 1; d--) deep = { id: `d${d}`, label: `D${d}`, action: 'bogus', children: [deep] };
    const raw = {
      ...menuProject(),
      pages: [{
        id: 'pg_x', name: 'X', background: '#000000',
        widgets: [{
          ...menuWidget(),
          id: 'w_norm', menuTitle: 123, menuRootBack: 'yes',
          menuEntries: [
            deep,
            { id: 'dup', label: '第一' }, { id: 'dup', label: '第二' }, null, 'bad',
            { id: 'badact', label: 'L', action: 'not_an_action', functionName: 'F' },
          ],
        }],
      }],
    };
    const { project } = normalizeProject(raw as unknown as Project);
    const w = project.pages[0].widgets[0];
    expect(w.menuTitle).toBe('');
    expect(w.menuRootBack).toBe(true);
    const entries = w.menuEntries ?? [];
    // 深度截断至 6 级
    expect(menuMaxDepth(entries)).toBeLessThanOrEqual(MAX_MENU_DEPTH);
    // 重复 id 重新分配、非法条目丢弃
    const ids = flattenMenuEntries(entries).map((f) => f.entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('d1');
    expect(ids).toContain('dup');
    expect(ids.filter((x) => x === 'dup')).toHaveLength(1);
    const bad = flattenMenuEntries(entries).find((f) => f.entry.id === 'badact')!.entry;
    expect(bad.action).toBe('none');
    expect(menuEntryCount(entries)).toBeLessThanOrEqual(MAX_MENU_ENTRIES);
  });
});

describe('多级菜单字体子集与默认字体告警', () => {
  it('菜单标题/条目/箭头/返回图标字形纳入收集，默认字体中文给出告警', () => {
    // 默认字体 + 中文菜单标题/条目 → 告警
    const p = menuProject({}, { menuTitle: '主菜单', menuEntries: [leaf('f1', '启动电机'), leaf('f2', 'OK')] });
    const warns = defaultFontWarnings(p);
    expect(warns.length).toBeGreaterThan(0);
    expect(warns.join()).toContain('菜单');
    expect(warns.join()).toContain('默认字体');

    // 导入字体（font_cn）绑定到菜单控件 → 收集标题、条目、子菜单箭头 '>' 与返回按钮图标 U+F053
    const p2 = menuProject({}, { fontFamily: 'font_cn', menuTitle: '主菜单' });
    const chars = collectFontChars(p2, 'font_cn');
    for (const ch of ['主', '菜', '单', '运', '行', '控', '制', '电', '机', '启', '动', '停', '止', '工', '作', '模', '式', '打', '开', '设', '置', '切', '换', '自']) expect(chars).toContain(ch);
    expect(chars).toContain('>');
    expect(chars).toContain('\uF053');
    // 绑定导入字体后不再产生默认字体告警
    expect(defaultFontWarnings(p2).join()).not.toContain('菜单');
  });
});

describe('多级菜单运行时（仿真）', () => {
  it('activateMenuItem：进入子菜单、叶子动作与只读/越界处理', () => {
    const project = menuProject();
    const rt = initRuntime(project);
    expect(rt.menuPaths).toEqual({});
    expect(rt.pageId).toBe(project.pages[0].id);

    // 越界 / 非菜单控件
    expect(activateMenuItem(project, rt, 'w_menu', 99)).toBe(false);
    expect(activateMenuItem(project, rt, 'w_missing', 0)).toBe(false);
    rt.menuPaths.w_menu = [];
    // 根层第 1 项「运行控制」为子菜单 → 进入下一级并记录日志
    expect(activateMenuItem(project, rt, 'w_menu', 0)).toBe(true);
    expect(rt.menuPaths.w_menu).toEqual([0]);
    expect(rt.logs.some((l) => l.kind === 'event' && l.message.includes('进入子菜单「运行控制」'))).toBe(true);

    // 第 2 级第 1 项「电机控制」为子菜单 → 第 3 级
    expect(activateMenuItem(project, rt, 'w_menu', 0)).toBe(true);
    expect(rt.menuPaths.w_menu).toEqual([0, 0]);

    // 第 3 级第 1 项「启动电机」为 call_c 叶子
    expect(activateMenuItem(project, rt, 'w_menu', 0)).toBe(true);
    expect(rt.callCounts.Motor_Start).toBe(1);
    expect(rt.menuPaths.w_menu).toEqual([0, 0]);
    expect(rt.logs.some((l) => l.kind === 'user-call' && l.message.includes('Motor_Start'))).toBe(true);

    // 第 3 级第 2 项「停止电机」
    expect(activateMenuItem(project, rt, 'w_menu', 1)).toBe(true);
    expect(rt.callCounts.Motor_Stop).toBe(1);

    // 返回上一级：第 3 级 → 第 2 级 → 根层 → 根层再返回返回 false
    expect(menuNavigateBack(project, rt, 'w_menu')).toBe(true);
    expect(rt.menuPaths.w_menu).toEqual([0]);
    expect(menuNavigateBack(project, rt, 'w_menu')).toBe(true);
    expect(rt.menuPaths.w_menu).toEqual([]);
    expect(menuNavigateBack(project, rt, 'w_menu')).toBe(false);
    expect(rt.menuPaths.w_menu).toEqual([]);

    // 叶子无动作（运行控制→工作模式）：仅记录事件日志
    const logsBefore = rt.logs.length;
    expect(activateMenuItem(project, rt, 'w_menu', 0)).toBe(true);
    expect(activateMenuItem(project, rt, 'w_menu', 1)).toBe(true);
    expect(rt.menuPaths.w_menu).toEqual([0]);
    expect(rt.logs.length).toBe(logsBefore + 2);
    expect(rt.logs[rt.logs.length - 1].message).toContain('点击「工作模式」');
    expect(menuNavigateBack(project, rt, 'w_menu')).toBe(true);
    expect(rt.menuPaths.w_menu).toEqual([]);

    // 跳转页面（根层第 2 项）→ 当前页面切换并记录历史
    expect(activateMenuItem(project, rt, 'w_menu', 1)).toBe(true);
    expect(rt.pageId).toBe('pg_set');
    // 返回上一页动作（根层第 4 项）→ 回到主页面
    expect(activateMenuItem(project, rt, 'w_menu', 3)).toBe(true);
    expect(rt.pageId).toBe(project.pages[0].id);

    // 设置变量（根层第 3 项）
    expect(activateMenuItem(project, rt, 'w_menu', 2)).toBe(true);
    expect(rt.vars.v_mode).toBe('auto');
  });

  it('只读绑定（readOnly）的菜单控件拒绝交互', () => {
    const project = menuProject({}, { binding: { variableId: 'v_count', mode: 'readOnly' } });
    const rt = initRuntime(project);
    expect(activateMenuItem(project, rt, 'w_menu', 0)).toBe(false);
    expect(rt.menuPaths.w_menu).toBeUndefined();
    rt.menuPaths.w_menu = [0];
    expect(menuNavigateBack(project, rt, 'w_menu')).toBe(true);
    expect(rt.menuPaths.w_menu).toEqual([]);
    // 只读不阻止返回按钮（与 LVGL 返回按钮由 lv_menu 内部处理一致）
    expect(activateMenuItem(project, rt, 'w_menu', 0)).toBe(false);
  });

  it('运行时 tick 不会覆盖菜单路径；initRuntime 每次重置', () => {
    const project = menuProject();
    const rt = initRuntime(project);
    activateMenuItem(project, rt, 'w_menu', 0);
    tickRuntime(project, rt, 0.1);
    expect(rt.menuPaths.w_menu).toEqual([0]);
    const rt2 = initRuntime(project);
    expect(rt2.menuPaths).toEqual({});
  });
});

describe('编辑器 store：删除页面 / 变量时清理菜单引用', () => {
  it('deletePage 将 goto_page 菜单条目变为无动作；removeVariable 清理 set_var 条目', () => {
    const project = menuProject();
    const startId = project.startPageId;
    useEditor.setState({ project, activePageId: startId } as never);
    useEditor.getState().deletePage('pg_set');
    let w = useEditor.getState().project.pages[0].widgets[0];
    expect(w.menuEntries?.find((e) => e.id === 'm_goto')).toMatchObject({ action: 'none' });
    expect(w.menuEntries?.find((e) => e.id === 'm_goto')?.pageId).toBeUndefined();
    expect(useEditor.getState().project.pages.some((p) => p.id === 'pg_set')).toBe(false);

    // 恢复工程后删除变量
    useEditor.setState({ project, activePageId: startId } as never);
    useEditor.getState().removeVariable('v_mode');
    w = useEditor.getState().project.pages[0].widgets[0];
    expect(w.menuEntries?.find((e) => e.id === 'm_set')).toMatchObject({ action: 'none' });
    expect(w.menuEntries?.find((e) => e.id === 'm_set')?.variableId).toBeUndefined();
    expect(useEditor.getState().project.variables.some((v) => v.id === 'v_mode')).toBe(false);
  });
});
