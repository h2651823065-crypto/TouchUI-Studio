import { describe, expect, it } from 'vitest';
import type { Flow, Page, Project, Widget } from '../types';
import { computePageLayout, effectiveRects } from './layout';
import {
  buildModbusReadRequest, buildModbusTcpReadRequest, buildSimRequest, bytesToHex, crcValid, modbusCrc16,
  parseModbusResponse, registerToFunctionCode, registerToValue, valueToRegister,
} from './comm';
import { evalScript, parseExpr, toCExpr, tryParseExpr } from './expr';
import { csvReplayValue, parseCsvReplay } from './replay';
import { createFlowNode, FLOW_NODE_META, validateFlows } from './flows';
import { getActiveTheme, makeTheme, resolveColor, resolveColorWithTokens, resolveProjectColors, TOKEN_DEFS } from './theme';
import { createEmptyProject, createVariable, createWidget, DEFAULT_THEMES } from './defaults';
import { createExampleProject } from './example';
import { normalizeProject, validateProject } from './projectIO';
import { applyAiProjectJson, buildExplainMessages, buildProjectGenMessages, buildUserCodeMessages, extractJsonObject, parseAiUserCode } from './ai';
import { PROJECT_TEMPLATES, createTemplateProject } from './projectTemplates';
import { collectFontChars, defaultFontWarnings } from './codegen/context';

function baseProject(): Project {
  return createEmptyProject('测试工程');
}

function widget(id: string, type: Widget['type'], over: Partial<Widget>): Widget {
  const b = createWidget(type, over.x ?? 0, over.y ?? 0);
  return { ...b, ...over, id, type, events: over.events ?? [], binding: over.binding ?? null, parentId: over.parentId ?? null };
}

describe('主题与设计令牌', () => {
  it('默认主题包含 11 个令牌且可生成新主题副本', () => {
    expect(TOKEN_DEFS.length).toBe(11);
    for (const t of DEFAULT_THEMES) {
      for (const def of TOKEN_DEFS) expect(t.tokens[def.key]).toMatch(/^#[0-9a-f]{6}$/i);
    }
    const copy = makeTheme('t2', '副本', DEFAULT_THEMES[1]);
    expect(copy.name).toBe('副本');
    expect(copy.tokens).toEqual(DEFAULT_THEMES[1].tokens);
    copy.tokens.primary = '#ff0000';
    expect(DEFAULT_THEMES[1].tokens.primary).not.toBe('#ff0000');
  });

  it('@token 颜色引用按当前主题解析，未知令牌回退', () => {
    const p = baseProject();
    p.activeThemeId = 'light-workshop';
    expect(resolveColor(p, '@primary')).toBe('#2563eb');
    expect(resolveColor(p, '@page')).toBe('#eef2f7');
    expect(resolveColor(p, '#123456')).toBe('#123456');
    expect(resolveColorWithTokens(getActiveTheme(p).tokens, '@unknown')).toBe('#64748b');

    p.pages[0].background = '@page';
    p.pages[0].widgets.push(widget('w1', 'label', { x: 0, y: 0, w: 80, h: 24, text: 'A', bgColor: '@panel', textColor: '@text' }));
    const resolved = resolveProjectColors(p);
    expect(resolved.pages[0].background).toBe('#eef2f7');
    expect(resolved.pages[0].widgets[0].bgColor).toBe('#ffffff');
    expect(resolved.pages[0].widgets[0].textColor).toBe('#0f172a');
    // 原工程不被修改
    expect(p.pages[0].background).toBe('@page');
    expect(p.pages[0].widgets[0].bgColor).toBe('@panel');
  });
});

describe('Flex / Grid 自动布局引擎', () => {
  function layoutPage(layout: NonNullable<Widget['layout']>, children: Widget[]): Page {
    return {
      id: 'p1', name: 'P', background: '#000000',
      widgets: [widget('panel', 'panel', { x: 100, y: 50, w: 400, h: 200, borderWidth: 0, layout }), ...children.map((c) => ({ ...c, parentId: 'panel' }))],
    };
  }

  it('Flex Row：start / center / spaceBetween 与交叉轴居中', () => {
    const kids = [
      widget('a', 'label', { x: 0, y: 0, w: 80, h: 40 }),
      widget('b', 'label', { x: 0, y: 0, w: 120, h: 60 }),
    ];
    const page = layoutPage({ type: 'flex', direction: 'row', gap: 10, padding: 8, columns: 1, justify: 'center', align: 'center' }, kids);
    const res = computePageLayout(page);
    // inner: x=108, y=58, w=384, h=184; total=80+10+120=210; free=174; start=87
    const a = res.rects.get('a')!;
    const b = res.rects.get('b')!;
    expect(a).toEqual({ x: 195, y: 58 + (184 - 40) / 2, w: 80, h: 40 });
    expect(b).toEqual({ x: 195 + 80 + 10, y: 58 + (184 - 60) / 2, w: 120, h: 60 });
    expect(res.parentOf.get('a')).toBe('panel');

    const page2 = layoutPage({ type: 'flex', direction: 'row', gap: 10, padding: 8, columns: 1, justify: 'spaceBetween', align: 'end' }, kids);
    const r2 = computePageLayout(page2).rects;
    expect(r2.get('a')!.x).toBe(108);
    expect(r2.get('b')!.x).toBe(108 + 384 - 120);
    expect(r2.get('a')!.y).toBe(58 + 184 - 40);
    expect(r2.get('b')!.y).toBe(58 + 184 - 60);
  });

  it('Flex Column 垂直排列', () => {
    const kids = [
      widget('a', 'button', { x: 0, y: 0, w: 100, h: 30 }),
      widget('b', 'button', { x: 0, y: 0, w: 100, h: 30 }),
    ];
    const page = layoutPage({ type: 'flex', direction: 'column', gap: 6, padding: 10, columns: 1, justify: 'end', align: 'start' }, kids);
    const r = computePageLayout(page).rects;
    // inner: x=110,y=60,w=380,h=180; total=66; free=114; start=114
    expect(r.get('a')).toEqual({ x: 110, y: 60 + 114, w: 100, h: 30 });
    expect(r.get('b')).toEqual({ x: 110, y: 60 + 114 + 36, w: 100, h: 30 });
  });

  it('Grid：列数、单元格坐标与列宽等分', () => {
    const kids = ['a', 'b', 'c'].map((id) => widget(id, 'label', { x: 0, y: 0, w: 50, h: 20 }));
    const page = layoutPage({ type: 'grid', direction: 'row', gap: 10, padding: 10, columns: 2, justify: 'start', align: 'start' }, kids);
    const res = computePageLayout(page);
    // inner: x=110,y=60,w=380,h=180 -> cellW=(380-10)/2=185, cellH=(180-10)/2=85
    expect(res.rects.get('a')).toEqual({ x: 110, y: 60, w: 50, h: 20 });
    expect(res.rects.get('b')).toEqual({ x: 110 + 185 + 10, y: 60, w: 50, h: 20 });
    expect(res.rects.get('c')).toEqual({ x: 110, y: 60 + 85 + 10, w: 50, h: 20 });
    expect(res.cells.get('c')).toEqual({ col: 0, row: 1 });
    expect(res.childrenOf.get('panel')).toEqual(['a', 'b', 'c']);
  });

  it('非布局面板的子控件不参与布局；effectiveRects 回退原始坐标', () => {
    const page: Page = {
      id: 'p', name: 'P', background: '#000000',
      widgets: [
        widget('plain', 'panel', { x: 10, y: 10, w: 100, h: 100 }),
        widget('child', 'label', { x: 20, y: 30, w: 40, h: 20, parentId: 'plain' }),
      ],
    };
    const r = computePageLayout(page);
    expect(r.rects.size).toBe(0);
    expect(effectiveRects(page).get('child')).toEqual({ x: 20, y: 30, w: 40, h: 20 });
  });
});

describe('表达式脚本', () => {
  it('四则运算、括号、幂与函数求值', () => {
    expect(evalScript('50 + 25 * sin(t / 4)', 0)).toBeCloseTo(50, 6);
    expect(evalScript('sin(pi / 2)', 0)).toBeCloseTo(1, 5);
    expect(evalScript('2 + 3 * 4', 0)).toBeCloseTo(14, 6);
    expect(evalScript('(2 + 3) * 4', 0)).toBeCloseTo(20, 6);
    expect(evalScript('2 ^ 3', 0)).toBeCloseTo(8, 6);
    expect(evalScript('max(3, 7) - min(1, 5)', 0)).toBeCloseTo(6, 6);
    expect(evalScript('abs(-2.5) + floor(2.9) + ceil(2.1) + round(2.6)', 0)).toBeCloseTo(2.5 + 2 + 3 + 3, 6);
    expect(evalScript('sqrt(16) + pow(2, 3)', 0)).toBeCloseTo(12, 6);
    expect(evalScript('10 % 3', 0)).toBeCloseTo(1, 6);
    expect(evalScript('t * 0.12', 10)).toBeCloseTo(1.2, 6);
  });

  it('非法表达式返回错误而不是抛异常', () => {
    expect(tryParseExpr('').error).toBeTruthy();
    expect(tryParseExpr('1 +').error).toBeTruthy();
    expect(tryParseExpr('foo(1)').error).toContain('不支持的函数');
    expect(tryParseExpr('x + 1').error).toBeTruthy();
    expect(tryParseExpr('sin(t / 2)').error).toBeNull();
    expect(() => parseExpr('2 * (3 +')).toThrow();
  });

  it('toCExpr 转换为 LVGL 端 C 浮点表达式', () => {
    expect(toCExpr(parseExpr('t + 1'))).toContain('ui_replay_t');
    const c = toCExpr(parseExpr('50 + 25 * sin(t / 4)'));
    expect(c).toContain('sinf(');
    expect(c).toContain('ui_replay_t');
    expect(toCExpr(parseExpr('2 ^ 3'))).toContain('powf(');
    expect(toCExpr(parseExpr('max(1, t)'))).toContain('fmaxf(');
    expect(toCExpr(parseExpr('10 % 3'))).toContain('fmodf(');
  });
});

describe('Modbus / 通信编解码', () => {
  it('CRC16 与 RTU 读请求帧', () => {
    expect(modbusCrc16([0x03, 0x04, 0x00, 0x00, 0x00, 0x01])).toBe(0x2830);
    const req = buildModbusReadRequest(3, 4, 0, 1);
    expect(Array.from(req)).toEqual([0x03, 0x04, 0x00, 0x00, 0x00, 0x01, 0x30, 0x28]);
    expect(bytesToHex(req)).toBe('03 04 00 00 00 01 30 28');
    expect(crcValid(req)).toBe(true);
    expect(crcValid(Uint8Array.from([0x03, 0x04, 0x00, 0x00, 0x00, 0x01, 0x30, 0x29]))).toBe(false);
    expect(registerToFunctionCode('coil')).toBe(1);
    expect(registerToFunctionCode('discrete')).toBe(2);
    expect(registerToFunctionCode('holding')).toBe(3);
    expect(registerToFunctionCode('input')).toBe(4);
  });

  it('Modbus TCP 请求帧带自增事务号与 MBAP 长度', () => {
    const tcp = buildModbusTcpReadRequest(1, 5, 3, 5, 1);
    expect(Array.from(tcp)).toEqual([0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x05, 0x03, 0x00, 0x05, 0x00, 0x01]);
  });

  it('解析 RTU 正常响应、线圈响应、异常响应与 CRC 错误', () => {
    const ok = parseModbusResponse(Uint8Array.from([0x03, 0x04, 0x02, 0x00, 0xfa, 0x40, 0xb3]), 3, 4, 'rtu');
    expect(ok).toEqual({ ok: true, registers: [250], coils: [] });
    const coil = parseModbusResponse(Uint8Array.from([0x03, 0x01, 0x01, 0x01, 0x91, 0xf0]), 3, 1, 'rtu');
    expect(coil.ok).toBe(true);
    if (coil.ok) expect(coil.coils[0]).toBe(true);
    const exc = parseModbusResponse(Uint8Array.from([0x03, 0x84, 0x02, 0x63, 0x01]), 3, 4, 'rtu');
    expect(exc.ok).toBe(false);
    if (!exc.ok) expect(exc.error).toContain('非法数据地址');
    const badCrc = parseModbusResponse(Uint8Array.from([0x03, 0x04, 0x02, 0x00, 0xfa, 0x40, 0xb4]), 3, 4, 'rtu');
    expect(badCrc.ok).toBe(false);
    if (!badCrc.ok) expect(badCrc.error).toContain('CRC');
    const badSlave = parseModbusResponse(Uint8Array.from([0x03, 0x04, 0x02, 0x00, 0xfa, 0x40, 0xb3]), 4, 4, 'rtu');
    expect(badSlave.ok).toBe(false);
  });

  it('解析 TCP 响应帧（MBAP 长度与 Unit ID 校验）', () => {
    // tid=1, proto=0, len=5 (unit+fc+bytecount+2), unit=5, fc=3, bc=2, data=0x1234
    const frame = Uint8Array.from([0x00, 0x01, 0x00, 0x00, 0x00, 0x05, 0x05, 0x03, 0x02, 0x12, 0x34]);
    const ok = parseModbusResponse(frame, 5, 3, 'tcp');
    expect(ok).toEqual({ ok: true, registers: [0x1234], coils: [] });
    const badLen = parseModbusResponse(Uint8Array.from([0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x05, 0x03, 0x02, 0x12, 0x34]), 5, 3, 'tcp');
    expect(badLen.ok).toBe(false);
  });

  it('寄存器原始值与变量值换算（缩放/偏移/有符号/布尔）', () => {
    const temp = { ...createVariable('temp', 'float', '0'), comm: { connectionId: 'c', register: 'input' as const, address: 0, scale: 0.1, offset: 0 } };
    expect(registerToValue(temp, 250, temp.comm)).toBeCloseTo(25, 5);
    expect(registerToValue(temp, 0xff85, temp.comm)).toBeCloseTo(6541.3, 3); // float 不做有符号处理
    const signed = { ...createVariable('level', 'int', '0'), comm: { connectionId: 'c', register: 'holding' as const, address: 1, scale: 1, offset: -10 } };
    expect(registerToValue(signed, 0xfff6, signed.comm)).toBe(-20);
    const flag = { ...createVariable('alarm', 'bool', 'false'), comm: { connectionId: 'c', register: 'coil' as const, address: 2 } };
    expect(registerToValue(flag, 1, flag.comm)).toBe(true);
    expect(registerToValue(flag, 0, flag.comm)).toBe(false);
    expect(valueToRegister(temp, 25.4)).toBe(25);
    expect(valueToRegister(flag, true)).toBe(1);
  });

  it('仿真请求帧预览（RTU / TCP / UART 占位）', () => {
    const v = createVariable('temp', 'float', '0');
    const rtu = buildSimRequest({ id: 'c', name: 'RTU', protocol: 'modbus_rtu', slaveId: 3 }, { connectionId: 'c', register: 'input', address: 2 }, v);
    expect(rtu?.hex).toBe('03 04 00 02 00 01 20 28'.replace('20 28', bytesToHex(buildModbusReadRequest(3, 4, 2, 1)).split(' ').slice(6).join(' ')));
    expect(rtu?.label).toContain('FC04');
    const coil = buildSimRequest({ id: 'c', name: 'RTU', protocol: 'modbus_rtu', slaveId: 3 }, { connectionId: 'c', register: 'coil', address: 7 }, v);
    expect(coil?.label).toContain('FC05');
    const tcp = buildSimRequest({ id: 'c2', name: 'TCP', protocol: 'modbus_tcp', slaveId: 5 }, { connectionId: 'c2', register: 'holding', address: 5 }, v);
    expect(tcp?.hex).toBe('00 01 00 00 00 06 05 03 00 05 00 01');
    const uart = buildSimRequest({ id: 'c3', name: 'UART', protocol: 'uart' }, { connectionId: 'c3', register: 'holding', address: 0 }, v);
    expect(uart?.bytes.length).toBe(0);
    expect(buildSimRequest(undefined, { connectionId: 'x', register: 'holding', address: 0 }, v)).toBeNull();
  });
});

describe('CSV 回放解析', () => {
  it('解析单列数值或 t,v 两列（取第二列），跳过表头/非数字行并统计', () => {
    const r = parseCsvReplay('24\n31, \n38\n10, 45\n20,52\nabc\n60\n# 注释\nNA\n');
    expect(r.values).toEqual([24, 31, 38, 45, 52, 60]);
    expect(r.skipped).toBe(2);
    const empty = parseCsvReplay('   \n foo ');
    expect(empty.values).toEqual([]);
    expect(empty.skipped).toBe(1);
  });

  it('按时间取样本（循环 / 单次到末尾保持）', () => {
    const csv = { intervalMs: 100, loop: true, values: [10, 20, 30] };
    expect(csvReplayValue(csv, 0)).toBe(10);
    expect(csvReplayValue(csv, 0.15)).toBe(20);
    expect(csvReplayValue(csv, 0.35)).toBe(10);
    const once = { ...csv, loop: false };
    expect(csvReplayValue(once, 5)).toBe(30);
    expect(csvReplayValue(undefined, 1)).toBe(0);
  });
});

describe('逻辑流程校验', () => {
  it('createFlowNode 使用节点默认配置', () => {
    const t = createFlowNode('timer', 10, 20, []);
    expect(t.type).toBe('timer');
    expect(t.config.periodMs).toBe(FLOW_NODE_META.timer.defaultConfig().periodMs);
    const c = createFlowNode('condition', 0, 0, []);
    expect(c.config.op).toBe('>');
    for (const meta of Object.values(FLOW_NODE_META)) expect(meta.outputs.length).toBeGreaterThan(0);
  });

  it('validateFlows 报告无效控件/变量/页面/函数名与周期', () => {
    const p = baseProject();
    const flow: Flow = {
      id: 'f1', name: '流程1', enabled: true,
      nodes: [
        { id: 'n1', type: 'trigger', name: 'T', x: 0, y: 0, config: { widgetId: 'missing', trigger: 'click' } },
        { id: 'n2', type: 'condition', name: 'C', x: 0, y: 0, config: { variableId: 'missing', op: '>', value: '1' } },
        { id: 'n3', type: 'timer', name: 'M', x: 0, y: 0, config: { periodMs: 5 } },
        { id: 'n4', type: 'call_c', name: 'F', x: 0, y: 0, config: { functionName: '1bad' } },
      ],
      edges: [],
    };
    p.flows = [flow];
    const issues = validateFlows(p);
    expect(issues.length).toBe(4);
    expect(issues.join('\n')).toContain('未选择有效控件');
    expect(issues.join('\n')).toContain('未选择变量');
    expect(issues.join('\n')).toContain('定时器周期');
    expect(issues.join('\n')).toContain('C 函数名非法');
  });
});

describe('工程迁移与校验（1.1 字段）', () => {
  it('旧工程缺少 themes/flows/comm 时补齐默认值并给出迁移警告', () => {
    const p = baseProject();
    const raw = JSON.parse(JSON.stringify(p)) as Record<string, unknown>;
    delete raw.themes; delete raw.activeThemeId; delete raw.flows; delete raw.comm;
    const { project, warnings } = normalizeProject(raw);
    expect(project.themes.length).toBe(DEFAULT_THEMES.length);
    expect(project.activeThemeId).toBe(DEFAULT_THEMES[0].id);
    expect(project.flows).toEqual([]);
    expect(project.comm.connections).toEqual([]);
    expect(warnings.join('\n')).toContain('设计令牌主题');
    expect(validateProject(project).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('校验无效主题引用、悬空流程连线、非法变量脚本与通信引用', () => {
    const p = baseProject();
    p.pages[0].widgets.push(widget('w1', 'label', { x: 0, y: 0, w: 80, h: 24, text: 'A', bgColor: '@nope' }));
    p.variables.push({ ...createVariable('v1', 'float', '0'), simMode: 'expr', script: '1 +' });
    p.variables.push({ ...createVariable('v2', 'int', '0'), comm: { connectionId: 'no-conn', register: 'holding', address: 70000 } });
    p.flows = [{
      id: 'f1', name: '流程A', enabled: true,
      nodes: [{ id: 'n1', type: 'trigger', name: 'T', x: 0, y: 0, config: { widgetId: '', trigger: 'click' } }],
      edges: [{ id: 'e1', from: 'n1', port: 'out', to: 'ghost' }],
    }];
    p.themes = [{ id: 't1', name: '坏主题', tokens: { primary: 'red' } }];
    p.activeThemeId = 't1';
    const msgs = validateProject(p).map((i) => i.message).join('\n');
    expect(msgs).toContain('不存在的令牌 @nope');
    expect(msgs).toContain('表达式脚本有误');
    expect(msgs).toContain('不存在的连接');
    expect(msgs).toContain('0~65535');
    expect(msgs).toContain('指向不存在节点的连线');
    expect(msgs).toContain('不是 #RRGGBB');
    expect(msgs).toContain('未选择有效控件');
    // activeThemeId 失效时 normalize 回退
    const raw = JSON.parse(JSON.stringify(p)) as Record<string, unknown>;
    raw.activeThemeId = 'missing-theme';
    const norm = normalizeProject(raw);
    expect(norm.project.activeThemeId).toBe('t1');
    expect(norm.warnings.join('\n')).toContain('当前主题不存在');
  });

  it('父子容器校验：非面板父容器 / 循环引用 / 非布局面板提示', () => {
    const p = baseProject();
    const b = widget('btn', 'button', { x: 0, y: 0, w: 80, h: 30 });
    const lbl = widget('lbl', 'label', { x: 0, y: 0, w: 50, h: 20, parentId: 'btn' });
    const panelA = widget('pa', 'panel', { x: 0, y: 0, w: 100, h: 100, parentId: 'pb' });
    const panelB = widget('pb', 'panel', { x: 0, y: 0, w: 100, h: 100, parentId: 'pa' });
    const plain = widget('plain', 'panel', { x: 0, y: 0, w: 100, h: 100 });
    const child = widget('child', 'label', { x: 0, y: 0, w: 50, h: 20, parentId: 'plain' });
    p.pages[0].widgets.push(b, lbl, panelA, panelB, plain, child);
    const msgs = validateProject(p).map((i) => i.message).join('\n');
    expect(msgs).toContain('父容器不是面板控件');
    expect(msgs).toContain('形成循环');
    expect(msgs).toContain('未启用自动布局');
  });
});

describe('内置模板库', () => {
  it('至少提供 3 个模板且通过校验无错误无警告', () => {
    expect(PROJECT_TEMPLATES.length).toBeGreaterThanOrEqual(3);
    for (const tpl of PROJECT_TEMPLATES) {
      const p = tpl.build();
      expect(p.pages.length).toBeGreaterThanOrEqual(2);
      expect(p.flows.length).toBeGreaterThanOrEqual(1);
      expect(p.comm.connections.length).toBeGreaterThanOrEqual(1);
      expect(p.variables.some((v) => v.comm)).toBe(true);
      expect(p.variables.some((v) => v.simMode === 'expr')).toBe(true);
      expect(p.variables.some((v) => v.simMode === 'csv')).toBe(true);
      const issues = validateProject(p);
      const errs = issues.filter((i) => i.level === 'error');
      const warns = issues.filter((i) => i.level === 'warning');
      expect(errs, `${tpl.name} errors`).toEqual([]);
      expect(warns, `${tpl.name} warnings`).toEqual([]);
      // 模板使用 ASCII 界面文字 + 默认字体，不应触发默认字体缺字警告
      for (const pg of p.pages) {
        for (const w of pg.widgets) {
          if (w.type === 'qrcode' || w.type === 'image') continue;
          if (w.type === 'panel' || w.type === 'led' || w.type === 'arc' || w.type === 'slider' || w.type === 'switch' || w.type === 'calendar' || w.type === 'chart') continue;
          const text = [w.text, w.placeholder, ...(w.options ?? [])].join('');
          expect(/[^\x00-\x7F]/.test(text), `${tpl.name} / ${w.name} 使用非 ASCII 显示文字`).toBe(false);
        }
      }
    }
    expect(createTemplateProject('not-exist')).toBeNull();
    expect(createTemplateProject('oven')?.name).toContain('恒温箱');
  });
});

describe('AI 接入辅助函数', () => {
  it('extractJsonObject 支持纯 JSON、markdown 代码块与前后说明文字', () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObject('```json\n{"a": [1,2]}\n```')).toEqual({ a: [1, 2] });
    const fenced = extractJsonObject('好的，结果如下：\n{"name":"x","nested":{"k":"}"}}\n希望有帮助');
    expect(fenced).toEqual({ name: 'x', nested: { k: '}' } });
    expect(extractJsonObject('没有 JSON')).toBeNull();
  });

  it('Prompt 构造包含指令、工程 JSON（不含 assets dataUrl）与用户代码摘要', () => {
    const p = createExampleProject();
    const msgs = buildProjectGenMessages('添加一个按钮', p);
    expect(msgs.length).toBe(2);
    expect(msgs[1].content).toContain('添加一个按钮');
    expect(msgs[1].content).toContain('"pages"');
    expect(msgs[1].content).not.toContain('data:font/otf;base64');
    const uc = buildUserCodeMessages('生成框架', p);
    expect(uc[1].content).toContain('Motor_Start');
    expect(uc[1].content).toContain('ui_user_init');
    const ex = buildExplainMessages(p);
    expect(ex[1].content).toContain('校验结果');
  });

  it('applyAiProjectJson 校验通过后返回新工程，保留 assets / userCode', () => {
    const current = createExampleProject();
    const clone = JSON.parse(JSON.stringify(current));
    clone.name = 'AI 修改后的工程';
    const title = clone.pages[0].widgets.find((w: Widget) => w.id === 'main_title');
    title.text = 'AI 标题';
    // AI 意外删除了 assets / userCode：应用时应自动保留原值
    delete clone.assets;
    delete clone.userCode;
    const text = '```json\n' + JSON.stringify(clone) + '\n```';
    const res = applyAiProjectJson(text, current);
    expect(res.errors).toEqual([]);
    expect(res.project?.name).toBe('AI 修改后的工程');
    expect(res.project?.assets).toEqual(current.assets);
    expect(res.project?.userCode).toEqual(current.userCode);
    expect(res.project?.pages[0].widgets.find((w) => w.id === 'main_title')?.text).toBe('AI 标题');
    expect(res.warnings).toEqual([]);
    expect(res.summary).toContain('页面 3 → 3');
  });

  it('applyAiProjectJson 拒绝结构错误或引用错误的工程', () => {
    const current = createExampleProject();
    expect(applyAiProjectJson('不是 JSON', current).errors.length).toBeGreaterThan(0);
    const noPages = JSON.parse(JSON.stringify(current));
    noPages.pages = [];
    expect(applyAiProjectJson(JSON.stringify(noPages), current).errors.join()).toContain('pages');
    const badRef = JSON.parse(JSON.stringify(current));
    badRef.pages[0].widgets[0].binding = { variableId: 'ghost-var', mode: 'readOnly' };
    const res = applyAiProjectJson(JSON.stringify(badRef), current);
    expect(res.project).toBeNull();
    expect(res.errors.join()).toContain('不存在的变量');
    const badType = JSON.parse(JSON.stringify(current));
    badType.pages[0].widgets[0].type = 'hologram';
    const res2 = applyAiProjectJson(JSON.stringify(badType), current);
    expect(res2.project).toBeNull();
    expect(res2.errors.join()).toContain('schema');
  });

  it('parseAiUserCode 校验 JSON 字段与 ui_user_init 定义', () => {
    const ok = parseAiUserCode(JSON.stringify({ c: '#include "ui_user.h"\nvoid ui_user_init(void) {}\n', h: '#ifndef UI_USER_H\n#endif\n' }));
    expect(ok.errors).toEqual([]);
    expect(ok.c).toContain('ui_user_init');
    expect(parseAiUserCode('{}').errors.length).toBeGreaterThan(0);
    const noInit = parseAiUserCode(JSON.stringify({ c: '#include "ui_user.h"\nvoid foo(void) {}\n', h: 'h' }));
    expect(noInit.errors.join()).toContain('ui_user_init');
    const noInclude = parseAiUserCode(JSON.stringify({ c: 'void ui_user_init(void) {}\n', h: 'h' }));
    expect(noInclude.errors.join()).toContain('#include');
  });
});

describe('字体缺字警告（含 1.1 新控件文本）', () => {
  it('默认字体显示表格单元格中文时给出缺字警告', () => {
    const p = baseProject();
    p.pages[0].widgets = [
      widget('t1', 'table', { name: '数据表', x: 0, y: 0, w: 200, h: 100, rows: 2, cols: 2, tableData: [['温度', 'A'], ['1', '2']] }),
    ];
    const warns = defaultFontWarnings(p);
    expect(warns.length).toBeGreaterThan(0);
    expect(warns.join()).toContain('数据表');
    expect(warns.join()).toContain('默认字体');
  });

  it('导入字体时表格单元格字符被收集进子集且不产生默认字体警告', () => {
    const p = baseProject();
    p.pages[0].widgets = [
      widget('t2', 'table', { name: '数据表', x: 0, y: 0, w: 200, h: 100, rows: 2, cols: 2, fontFamily: 'font_cn', tableData: [['温度℃', 'A'], ['1', '2']] }),
    ];
    const chars = collectFontChars(p, 'font_cn');
    expect(chars).toContain('温');
    expect(chars).toContain('度');
    expect(chars).toContain('℃');
    expect(defaultFontWarnings(p).join()).not.toContain('数据表');
  });
});
