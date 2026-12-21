import { describe, expect, it } from 'vitest';
import type { Project, Widget } from '../types';
import { createEmptyProject, createWidget } from './defaults';
import { createExampleProject } from './example';
import {
  cloneProject,
  normalizeProject,
  parseProjectJSON,
  serializeProject,
  summarizeProject,
  validateProject,
} from './projectIO';

function firstWidget(p: Project): Widget {
  return p.pages[0].widgets[0];
}

describe('projectIO 校验', () => {
  it('内置示例工程通过校验且没有错误或警告', () => {
    const issues = validateProject(createExampleProject());
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(issues).toEqual([]);
  });

  it('空工程合法；新建工程默认字段完整', () => {
    const p = createEmptyProject('测试工程');
    expect(p.schemaVersion).toBe(1);
    expect(p.pages).toHaveLength(1);
    expect(p.startPageId).toBe(p.pages[0].id);
    expect(validateProject(p)).toEqual([]);
  });

  it('检测页面/变量/控件/事件/资源的错误与警告', () => {
    const p = createEmptyProject('bad');
    p.startPageId = 'not_exist';
    p.pages[0].widgets.push({
      id: 'dup', type: 'label', name: '重复1', x: 0, y: 0, w: 10, h: 10, text: '',
      events: [
        { id: 'e1', trigger: 'click', actions: [
          { type: 'goto_page', pageId: 'ghost' },
          { type: 'set_text', targetId: 'ghost', text: 'x' },
          { type: 'set_color', targetId: 'ghost', colorProp: 'bg', color: '#fff' },
          { type: 'set_visible', targetId: 'ghost', visible: true },
          { type: 'set_var', variableId: 'ghost', value: '1' },
          { type: 'add_var', variableId: 'ghost', delta: '1' },
          { type: 'call_c', functionName: '1bad' },
        ] },
      ],
      binding: { variableId: 'ghost', mode: 'readOnly' },
      fontFamily: 'missing-font',
    } as unknown as Widget);
    p.pages[0].widgets.push({
      id: 'dup', type: 'label', name: '重复2', x: 0, y: 0, w: 10, h: 10, text: '', events: [],
    } as unknown as Widget);
    p.pages[0].widgets.push({
      id: 'img', type: 'image', name: '图片', x: 0, y: 0, w: 10, h: 10, imageAssetId: 'missing-img', events: [],
    } as unknown as Widget);
    p.pages[0].widgets.push({
      id: 'kp', type: 'keypad', name: '键盘', x: 0, y: 0, w: 10, h: 10, targetId: 'missing-ta', events: [],
    } as unknown as Widget);
    p.pages[0].widgets.push({
      id: 'img2', type: 'image', name: '空图片', x: 0, y: 0, w: 10, h: 10, events: [],
    } as unknown as Widget);
    p.variables.push(
      { id: 'v1', name: '1bad', type: 'int', initial: '1', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 1 },
      { id: 'v2', name: 'dupv', type: 'int', initial: 'abc', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 1 },
      { id: 'v3', name: 'dupv', type: 'bool', initial: 'maybe', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 1 },
    );
    const issues = validateProject(p);
    const errors = issues.filter((i) => i.level === 'error').map((i) => i.message);
    const warns = issues.filter((i) => i.level === 'warning').map((i) => i.message);
    expect(errors.some((m) => m.includes('起始页面不存在'))).toBe(true);
    expect(errors.some((m) => m.includes('变量名非法：1bad'))).toBe(true);
    expect(errors.some((m) => m.includes('变量名重复：dupv'))).toBe(true);
    expect(errors.some((m) => m.includes('控件 ID 重复：dup'))).toBe(true);
    expect(errors.some((m) => m.includes('绑定了不存在的变量'))).toBe(true);
    expect(errors.some((m) => m.includes('引用了不存在的图片资源'))).toBe(true);
    expect(errors.some((m) => m.includes('引用了不存在的字体资源'))).toBe(true);
    expect(errors.some((m) => m.includes('跳转到不存在的页面'))).toBe(true);
    expect(errors.filter((m) => m.includes('的事件目标控件不存在'))).toHaveLength(3);
    expect(errors.filter((m) => m.includes('事件引用不存在的变量'))).toHaveLength(2);
    expect(errors.some((m) => m.includes('C 函数名非法：1bad'))).toBe(true);
    expect(warns.some((m) => m.includes('初始值不是数字'))).toBe(true);
    expect(warns.some((m) => m.includes('初始值应为 true 或 false'))).toBe(true);
    expect(warns.some((m) => m.includes('未选择图片资源'))).toBe(true);
    expect(warns.some((m) => m.includes('数字键盘目标输入框不存在'))).toBe(true);
  });

  it('bool 变量初始值校验不误报字符串/布尔', () => {
    const p = createEmptyProject('ok');
    p.variables.push(
      { id: 'b1', name: 'b1', type: 'bool', initial: 'false', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 1 },
      { id: 'b2', name: 'b2', type: 'bool', initial: 'true', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 1 },
      { id: 's1', name: 's1', type: 'string', initial: 'abc', simMode: 'manual', simMin: 0, simMax: 1, simPeriod: 1 },
    );
    expect(validateProject(p)).toEqual([]);
  });
});

describe('projectIO 序列化 / 反序列化 / 归一化', () => {
  it('示例工程 JSON 往返保持页面、控件、变量、资源与用户代码', () => {
    const src = createExampleProject();
    const json = serializeProject(src);
    const parsed = JSON.parse(json);
    expect(parsed.updatedAt).toBeTruthy();
    const { project: back, warnings } = parseProjectJSON(json);
    expect(warnings).toEqual([]);
    expect(back.name).toBe(src.name);
    expect(back.screen).toEqual(src.screen);
    expect(back.pages).toHaveLength(src.pages.length);
    expect(back.pages.map((p) => p.name)).toEqual(src.pages.map((p) => p.name));
    expect(back.pages[0].widgets).toHaveLength(src.pages[0].widgets.length);
    expect(back.pages[0].widgets.map((w) => w.id)).toEqual(src.pages[0].widgets.map((w) => w.id));
    expect(back.variables).toEqual(src.variables);
    expect(back.assets).toHaveLength(src.assets.length);
    expect(back.userCode).toEqual(src.userCode);
    expect(back.startPageId).toBe(src.startPageId);
    // 事件动作中的嵌套对象保留
    expect(back.pages[0].widgets).toEqual(src.pages[0].widgets);
  });

  it('非法 JSON 抛出明确错误；校验失败抛出错误列表', () => {
    expect(() => parseProjectJSON('{oops')).toThrow('不是有效的 JSON 文件');
    expect(() => parseProjectJSON('{"pages":[]}')).toThrow();
    const p = createEmptyProject('x');
    // 起始页缺失属于可迁移问题：归一化时回退第一页并给出警告
    const migrated = parseProjectJSON(JSON.stringify({ ...p, startPageId: 'ghost' }));
    expect(migrated.project.startPageId).toBe(migrated.project.pages[0].id);
    expect(migrated.warnings.some((w) => w.includes('起始页面不存在'))).toBe(true);
    // 结构性/引用错误在校验阶段抛出
    const bad = createEmptyProject('bad');
    const w = createWidget('label', 0, 0);
    bad.pages[0].widgets.push({ ...w, id: 'dup' }, { ...w, id: 'dup' });
    expect(() => parseProjectJSON(JSON.stringify(bad))).toThrow('工程校验失败');
    const badBind = createEmptyProject('badBind');
    badBind.pages[0].widgets.push({ ...w, binding: { variableId: 'ghost', mode: 'readOnly' } });
    expect(() => parseProjectJSON(JSON.stringify(badBind))).toThrow('绑定了不存在的变量');
    expect(() => parseProjectJSON(JSON.stringify({ ...p, pages: [] }))).toThrow();
    expect(() => parseProjectJSON(JSON.stringify({ ...p, variables: [{ id: 'v', name: 'bad-name', type: 'int' }] }))).toThrow();
  });

  it('normalizeProject 补全缺省字段并给出迁移警告', () => {
    const raw = {
      name: '旧工程',
      screen: {},
      pages: [{ id: 'pg', name: '主页', widgets: [{ id: 'w1', type: 'label', x: 5, y: 6, w: 10, h: 20 }] }],
      startPageId: 'not-exist',
    };
    const { project, warnings } = normalizeProject(raw);
    expect(warnings.some((w) => w.includes('schemaVersion'))).toBe(true);
    expect(warnings.some((w) => w.includes('起始页面不存在'))).toBe(true);
    expect(project.startPageId).toBe('pg');
    expect(project.pages[0].widgets[0]).toMatchObject({ x: 5, y: 6, visible: true, locked: false, opacity: 100, fontSize: 16, fontFamily: 'default' });
    expect(project.pages[0].widgets[0].events).toEqual([]);
    expect(project.userCode?.c).toContain('ui_user_init');
    expect(project.screen).toEqual({ preset: '800x480', baseWidth: 800, baseHeight: 480, orientation: 'landscape', colorFormat: 'RGB565' });
    expect(project.schemaVersion).toBe(1);
  });

  it('normalizeProject 保留已有 id / 时间戳 / userCode 且不产生警告', () => {
    const src = createEmptyProject('保留');
    const raw = JSON.parse(JSON.stringify(src));
    const { project, warnings } = normalizeProject(raw);
    expect(warnings).toEqual([]);
    expect(project.id).toBe(src.id);
    expect(project.createdAt).toBe(src.createdAt);
    expect(project.userCode).toEqual(src.userCode);
    expect(validateProject(project)).toEqual([]);
  });

  it('summarizeProject 统计数量', () => {
    const example = createExampleProject();
    const s = summarizeProject(example);
    expect(s.pages).toBe(3);
    expect(s.widgets).toBe(example.pages.reduce((n, p) => n + p.widgets.length, 0));
    expect(s.variables).toBe(example.variables.length);
    expect(s.assets).toBe(2);
    expect(s.events).toBeGreaterThan(0);
  });

  it('cloneProject 产生深拷贝，互不影响', () => {
    const src = createExampleProject();
    const copy = cloneProject(src);
    expect(copy).not.toBe(src);
    expect(copy.pages).not.toBe(src.pages);
    expect(copy.pages[0].widgets[0]).not.toBe(src.pages[0].widgets[0]);
    expect(copy.pages[0].widgets[0].events).not.toBe(src.pages[0].widgets[0].events);
    copy.name = '改过的名字';
    copy.pages[0].widgets[0].x = 999;
    copy.variables[0].initial = '99';
    copy.userCode!.c = '// changed';
    expect(src.name).toBe('工业电机控制面板示例');
    expect(src.pages[0].widgets[0].x).not.toBe(999);
    expect(src.variables[0].initial).toBe('32.0');
    expect(src.userCode!.c).not.toBe('// changed');
  });
});
