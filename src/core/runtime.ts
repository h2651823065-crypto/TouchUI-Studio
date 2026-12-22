import type { Action, Flow, FlowNode, FlowNodeConfig, Project, RuntimeWidgetState, SimLog, UiVariable, Widget } from '../types';
import { csvReplayValue } from './replay';
import { evalScript } from './expr';
import { computeImuSample, defaultImuSim, imuVarValues, sanitizeImuSim, stepImuSim, type ImuAngles, type ImuSample } from './imu';
import { hasMenuChildren, menuEntryAction, resolveMenuLevel } from './menu';

export type VarValue = number | boolean | string;

export interface RuntimeState {
  pageId: string;
  history: string[];
  vars: Record<string, VarValue>;
  overrides: Record<string, RuntimeWidgetState>;
  charts: Record<string, number[]>;
  logs: SimLog[];
  clock: number; // simulated seconds
  elapsedMs: number;
  paused: boolean;
  callCounts: Record<string, number>;
  logSeq: number;
  tickCount: number;
  paramDraft?: Record<string, string>;
  /** 流程定时器上次触发时间（key = flowId:nodeId），单位 ms */
  flowTimerLast: Record<string, number>;
  /** 流程延时节点挂起的后续节点 */
  flowDelays: { id: number; flowId: string; nodeId: string; dueMs: number }[];
  flowDelaySeq: number;
  /** 流程节点执行次数（用于仿真监控） */
  flowRuns: Record<string, number>;
  /** 3D 姿态 / 陀螺仪模拟最近一帧姿态与六轴采样 */
  imuAngles?: ImuAngles;
  imuSample?: ImuSample;
  /** 多级菜单当前展开路径：widgetId -> 兄弟索引路径（仅在仿真运行时使用，不导出） */
  menuPaths: Record<string, number[]>;
}

export interface LogOptions {
  silent?: boolean;
}

export const KEYPAD_KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '⌫'] as const;

export function parseVarInitial(variable: UiVariable): VarValue {
  const raw = (variable.initial ?? '').trim();
  if (variable.type === 'bool') return raw === 'true' || raw === '1';
  if (variable.type === 'string') return variable.initial ?? '';
  const n = Number(raw === '' ? 0 : raw);
  return Number.isFinite(n) ? n : 0;
}

export function parseVarRaw(variable: UiVariable, raw: string | number | boolean): VarValue {
  if (variable.type === 'bool') {
    if (typeof raw === 'boolean') return raw;
    const s = String(raw).trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'on' || s === 'yes';
  }
  if (variable.type === 'string') return String(raw);
  let n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) n = typeof raw === 'number' ? raw : 0;
  if (variable.type === 'int') n = Math.trunc(n);
  return n;
}

export function formatNumberValue(n: number, decimals = 0): string {
  if (!Number.isFinite(n)) return '0';
  return n.toFixed(Math.max(0, Math.min(6, decimals)));
}

export function formatWithUnit(n: number, decimals: number, unit?: string): string {
  const base = formatNumberValue(n, decimals);
  if (!unit) return base;
  // 字母单位（RPM、V、s 等）前加空格；符号单位（℃、%）紧跟数值
  return /^[A-Za-z]/.test(unit) ? `${base} ${unit}` : `${base}${unit}`;
}

function asNumber(v: VarValue | undefined): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function truthy(v: VarValue | undefined): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return !!v && v !== 'false' && v !== '0';
}

function clamp(n: number, min = -2147483648, max = 2147483647): number {
  return Math.max(min, Math.min(max, n));
}

export function pushLog(runtime: RuntimeState, kind: SimLog['kind'], message: string): void {
  runtime.logs.push({ id: ++runtime.logSeq, time: Math.round(runtime.elapsedMs), kind, message });
  if (runtime.logs.length > 400) runtime.logs.splice(0, runtime.logs.length - 400);
}

export function findWidget(project: Project, widgetId: string): { widget: Widget; pageId: string } | null {
  for (const p of project.pages) {
    const w = p.widgets.find((x) => x.id === widgetId);
    if (w) return { widget: w, pageId: p.id };
  }
  return null;
}

export function effectiveWidget(w: Widget, runtime: RuntimeState): Widget {
  const o = runtime.overrides[w.id];
  return o ? { ...w, ...o } : w;
}

function bindingPatch(w: Widget, variable: UiVariable, value: VarValue): RuntimeWidgetState {
  const num = asNumber(value);
  switch (w.type) {
    case 'label':
    case 'button':
      return { text: variable.type === 'string' ? String(value) : formatNumberValue(num, w.decimals ?? 0) };
    case 'value':
      return { text: formatWithUnit(num, w.decimals ?? 0, w.unit) };
    case 'slider':
    case 'bar':
    case 'arc': {
      const min = w.min ?? 0;
      const max = w.max ?? 100;
      return { value: clamp(Math.round(num), min, max) };
    }
    case 'switch':
    case 'checkbox':
      return { checked: truthy(value) };
    case 'led':
      return { on: truthy(value) };
    case 'dropdown':
    case 'roller':
    case 'list': {
      const maxIdx = Math.max(0, (w.options?.length ?? 1) - 1);
      return { selectedIndex: clamp(Math.round(num), 0, maxIdx) };
    }
    case 'textarea':
      return { text: variable.type === 'string' ? String(value) : formatNumberValue(num, w.decimals ?? 0) };
    case 'image':
    case 'panel':
    case 'chart':
    case 'keypad':
    default:
      return {};
  }
}

export function applyBindingToWidget(runtime: RuntimeState, variable: UiVariable, w: Widget): void {
  if (!w.binding) return;
  if (w.binding.variableId !== variable.id) return;
  const value = runtime.vars[variable.id];
  const patch = bindingPatch(w, variable, value);
  if (Object.keys(patch).length) runtime.overrides[w.id] = { ...(runtime.overrides[w.id] ?? {}), ...patch };
  if (w.type === 'chart') {
    const cur = runtime.charts[w.id];
    if (cur && cur.length) {
      if (variable.type === 'bool') return;
      const next = [...cur, asNumber(value)];
      const count = Math.max(2, w.chartPoints?.length ?? 12);
      runtime.charts[w.id] = next.slice(-count);
    }
  }
}

export function syncAllBindings(project: Project, runtime: RuntimeState): void {
  for (const page of project.pages) {
    for (const w of page.widgets) {
      if (!w.binding) continue;
      const v = project.variables.find((x) => x.id === w.binding!.variableId);
      if (!v) continue;
      const patch = bindingPatch(w, v, runtime.vars[v.id]);
      if (Object.keys(patch).length) runtime.overrides[w.id] = { ...(runtime.overrides[w.id] ?? {}), ...patch };
    }
  }
}

export function initRuntime(project: Project): RuntimeState {
  const runtime: RuntimeState = {
    pageId: project.startPageId,
    history: [],
    vars: {},
    overrides: {},
    charts: {},
    logs: [],
    clock: 0,
    elapsedMs: 0,
    paused: false,
    callCounts: {},
    logSeq: 0,
    tickCount: 0,
    flowTimerLast: {},
    flowDelays: [],
    flowDelaySeq: 0,
    flowRuns: {},
    menuPaths: {},
  };
  for (const v of project.variables) runtime.vars[v.id] = parseVarInitial(v);
  for (const page of project.pages) {
    for (const w of page.widgets) {
      if (w.type === 'chart') runtime.charts[w.id] = [...(w.chartPoints ?? [])].slice(-Math.max(2, w.chartPoints?.length ?? 12));
    }
  }
  syncAllBindings(project, runtime);
  pushLog(runtime, 'system', `仿真启动，当前页面：${project.pages.find((p) => p.id === project.startPageId)?.name ?? '-'}`);
  return runtime;
}

export function setVariable(project: Project, runtime: RuntimeState, variableId: string, raw: string | number | boolean, opts: LogOptions = {}): boolean {
  const variable = project.variables.find((v) => v.id === variableId);
  if (!variable) {
    if (!opts.silent) pushLog(runtime, 'error', `变量不存在：${variableId}`);
    return false;
  }
  const parsed = parseVarRaw(variable, raw);
  const prev = runtime.vars[variableId];
  if (prev === parsed) {
    // 仍需确保绑定控件与变量一致（例如首次联动）；chart 只在数值真正变化时追加采样点
    for (const page of project.pages) for (const w of page.widgets) {
      if (w.binding?.variableId === variableId && w.type !== 'chart') applyBindingToWidget(runtime, variable, w);
    }
    return false;
  }
  runtime.vars[variableId] = parsed;
  for (const page of project.pages) {
    for (const w of page.widgets) if (w.binding?.variableId === variableId) applyBindingToWidget(runtime, variable, w);
  }
  if (!opts.silent) {
    const shown = variable.type === 'float' ? formatNumberValue(asNumber(parsed), 2) : String(parsed);
    pushLog(runtime, 'variable', `${variable.name} = ${shown}${variable.unit ? ' ' + variable.unit : ''}`);
  }
  return true;
}

export function executeAction(project: Project, runtime: RuntimeState, action: Action, sourceWidgetId?: string): void {
  switch (action.type) {
    case 'goto_page': {
      const target = project.pages.find((p) => p.id === action.pageId);
      if (!target) { pushLog(runtime, 'error', `跳转失败：页面不存在`); return; }
      if (runtime.pageId === action.pageId) return;
      runtime.history.push(runtime.pageId);
      if (runtime.history.length > 32) runtime.history.shift();
      runtime.pageId = action.pageId;
      pushLog(runtime, 'page', `切换页面 → ${target.name}`);
      return;
    }
    case 'go_back': {
      const prev = runtime.history.pop();
      if (!prev) { pushLog(runtime, 'action', '返回上一页：没有历史页面'); return; }
      runtime.pageId = prev;
      const p = project.pages.find((x) => x.id === prev);
      pushLog(runtime, 'page', `返回上一页 → ${p?.name ?? prev}`);
      return;
    }
    case 'set_text': {
      const found = findWidget(project, action.targetId);
      if (!found) { pushLog(runtime, 'error', `修改文字失败：控件不存在`); return; }
      const w = found.widget;
      if (w.type === 'roller' || w.type === 'list') {
        const opts = w.options ?? [];
        const numeric = action.text.trim() !== '' && Number.isFinite(Number(action.text));
        const match = opts.findIndex((o) => o === action.text);
        const idx = numeric ? Math.max(0, Math.min(opts.length - 1, Math.round(Number(action.text)))) : match;
        if (idx >= 0 && opts.length > 0) {
          runtime.overrides[action.targetId] = { ...(runtime.overrides[action.targetId] ?? {}), selectedIndex: idx };
          pushLog(runtime, 'action', `修改「${found.widget.name}」选中项 → ${opts[idx]}`);
        } else {
          pushLog(runtime, 'action', `修改「${found.widget.name}」：未找到匹配的选项文本，已跳过`);
        }
        return;
      }
      if (w.type === 'calendar') {
        const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(action.text.trim());
        if (m) {
          runtime.overrides[action.targetId] = { ...(runtime.overrides[action.targetId] ?? {}), selectedDate: action.text.trim() };
          pushLog(runtime, 'action', `修改日历「${found.widget.name}」日期 → ${action.text.trim()}`);
        } else {
          pushLog(runtime, 'action', `修改日历「${found.widget.name}」失败：日期格式应为 YYYY-MM-DD`);
        }
        return;
      }
      runtime.overrides[action.targetId] = { ...(runtime.overrides[action.targetId] ?? {}), text: action.text };
      pushLog(runtime, 'action', `修改文字「${found.widget.name}」= "${action.text.replace(/\n/g, ' / ')}"`);
      return;
    }
    case 'set_color': {
      const found = findWidget(project, action.targetId);
      if (!found) { pushLog(runtime, 'error', `修改颜色失败：控件不存在`); return; }
      const key = action.colorProp === 'text' ? 'textColor' : action.colorProp === 'border' ? 'borderColor' : action.colorProp === 'bg' ? 'bgColor' : 'color';
      const patch: RuntimeWidgetState = { [key]: action.color };
      if (found.widget.type === 'led' && action.colorProp !== 'text') { patch.on = true; patch.color = action.color; }
      runtime.overrides[action.targetId] = { ...(runtime.overrides[action.targetId] ?? {}), ...patch };
      pushLog(runtime, 'action', `修改颜色「${found.widget.name}」${action.colorProp} → ${action.color}`);
      return;
    }
    case 'set_visible': {
      const found = findWidget(project, action.targetId);
      if (!found) { pushLog(runtime, 'error', `显示/隐藏失败：控件不存在`); return; }
      runtime.overrides[action.targetId] = { ...(runtime.overrides[action.targetId] ?? {}), visible: action.visible };
      pushLog(runtime, 'action', `${action.visible ? '显示' : '隐藏'}控件「${found.widget.name}」`);
      return;
    }
    case 'set_var': {
      const variable = project.variables.find((v) => v.id === action.variableId);
      setVariable(project, runtime, action.variableId, action.value, { silent: true });
      pushLog(runtime, 'action', `设置变量 ${variable?.name ?? action.variableId} = ${action.value}`);
      return;
    }
    case 'add_var': {
      const variable = project.variables.find((v) => v.id === action.variableId);
      if (!variable) { pushLog(runtime, 'error', `加减失败：变量不存在`); return; }
      if (variable.type === 'string') {
        const cur = String(runtime.vars[variable.id] ?? '');
        setVariable(project, runtime, variable.id, cur + action.delta, { silent: true });
      } else if (variable.type === 'bool') {
        pushLog(runtime, 'error', `变量 ${variable.name} 是 bool，不支持数值加减`);
        return;
      } else {
        const next = asNumber(runtime.vars[variable.id]) + Number(action.delta || 0);
        setVariable(project, runtime, variable.id, variable.type === 'int' ? Math.trunc(next) : next, { silent: true });
      }
      pushLog(runtime, 'action', `变量 ${variable.name} ${action.delta.startsWith('-') ? '' : '+'}${action.delta}`);
      return;
    }
    case 'call_c': {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(action.functionName)) { pushLog(runtime, 'error', `非法函数名：${action.functionName}`); return; }
      runtime.callCounts[action.functionName] = (runtime.callCounts[action.functionName] ?? 0) + 1;
      pushLog(runtime, 'user-call', `调用 C 函数 ${action.functionName}()`);
      return;
    }
    default:
      pushLog(runtime, 'error', `未知动作类型`);
  }
}

export function fireEvent(project: Project, runtime: RuntimeState, widgetId: string, trigger: Widget['events'][number]['trigger']): number {
  const found = findWidget(project, widgetId);
  if (!found) return 0;
  const { widget } = found;
  let executed = 0;
  for (const ev of widget.events) {
    if (ev.trigger !== trigger) continue;
    pushLog(runtime, 'event', `事件「${widget.name}」${triggerLabel(trigger)}`);
    for (const action of ev.actions) {
      executeAction(project, runtime, action, widgetId);
      executed++;
    }
  }
  executed += triggerFlows(project, runtime, widgetId, trigger);
  return executed;
}

/* ============================== 逻辑流程执行 ============================== */

function flowVariable(project: Project, variableId: string | undefined): UiVariable | undefined {
  return variableId ? project.variables.find((v) => v.id === variableId) : undefined;
}

function conditionResult(variable: UiVariable | undefined, current: VarValue | undefined, op: string, rawRight: string): boolean {
  if (!variable) return false;
  const right = rawRight.trim();
  if (variable.type === 'string') {
    const a = String(current ?? '');
    switch (op) {
      case '==': return a === rawRight;
      case '!=': return a !== rawRight;
      case '>': return a > rawRight;
      case '>=': return a >= rawRight;
      case '<': return a < rawRight;
      case '<=': return a <= rawRight;
      default: return false;
    }
  }
  if (variable.type === 'bool') {
    const a = truthy(current);
    const b = right.toLowerCase() === 'true' || right === '1';
    if (op === '==') return a === b;
    if (op === '!=') return a !== b;
    return false;
  }
  const a = asNumber(current);
  const b = Number(right === '' ? 0 : right);
  if (!Number.isFinite(b)) return false;
  switch (op) {
    case '==': return a === b;
    case '!=': return a !== b;
    case '>': return a > b;
    case '>=': return a >= b;
    case '<': return a < b;
    case '<=': return a <= b;
    default: return false;
  }
}

function runSetVarNode(project: Project, runtime: RuntimeState, flow: Flow, cfg: FlowNodeConfig): void {
  const variable = flowVariable(project, cfg.variableId);
  if (!variable) { pushLog(runtime, 'error', `[${flow.name}] 变量运算失败：变量不存在`); return; }
  const op = cfg.op || '=';
  const cur = runtime.vars[variable.id];
  if (op === '=') {
    setVariable(project, runtime, variable.id, cfg.value ?? '', { silent: true });
    pushLog(runtime, 'action', `[${flow.name}] ${variable.name} = ${cfg.value ?? ''}`);
    return;
  }
  if (variable.type === 'bool') {
    if (op === '+=' && (cfg.value ?? '').trim().toLowerCase() === 'toggle') {
      setVariable(project, runtime, variable.id, !truthy(cur), { silent: true });
      pushLog(runtime, 'action', `[${flow.name}] ${variable.name} 取反 → ${!truthy(cur)}`);
    } else {
      pushLog(runtime, 'error', `[${flow.name}] bool 变量仅支持 '=' 或 '+=' toggle`);
    }
    return;
  }
  if (variable.type === 'string') {
    if (op === '+=') {
      setVariable(project, runtime, variable.id, String(cur ?? '') + (cfg.value ?? ''), { silent: true });
      pushLog(runtime, 'action', `[${flow.name}] ${variable.name} 追加 "${cfg.value ?? ''}"`);
    } else {
      pushLog(runtime, 'error', `[${flow.name}] string 变量仅支持 '=' 或 '+='`);
    }
    return;
  }
  const delta = Number(cfg.value ?? 0);
  if (!Number.isFinite(delta)) { pushLog(runtime, 'error', `[${flow.name}] 变量运算的右值不是数字`); return; }
  const a = asNumber(cur);
  let next: number;
  if (op === '+=') next = a + delta;
  else if (op === '-=') next = a - delta;
  else if (op === '*=') next = a * delta;
  else if (op === '/=') {
    if (delta === 0) { pushLog(runtime, 'error', `[${flow.name}] 除数为 0，已跳过`); return; }
    next = a / delta;
  } else { pushLog(runtime, 'error', `[${flow.name}] 不支持的运算 ${op}`); return; }
  if (variable.type === 'int') next = Math.trunc(next);
  setVariable(project, runtime, variable.id, next, { silent: true });
  pushLog(runtime, 'action', `[${flow.name}] ${variable.name} ${op} ${delta} → ${variable.type === 'int' ? Math.trunc(next) : formatNumberValue(next, 2)}`);
}

/** 执行流程中的某个节点及其后续节点（DFS，深度上限 64 防止死循环） */
export function runFlowNode(project: Project, runtime: RuntimeState, flow: Flow, nodeId: string, depth = 0): void {
  if (depth > 64) {
    pushLog(runtime, 'error', `[${flow.name}] 流程执行深度超过 64，可能存在循环连线，已中止`);
    return;
  }
  const node = flow.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  runtime.flowRuns[flow.id] = (runtime.flowRuns[flow.id] ?? 0) + 1;
  const next = (port: 'out' | 'true' | 'false') => {
    const edge = flow.edges.find((e) => e.from === nodeId && e.port === port);
    if (edge) runFlowNode(project, runtime, flow, edge.to, depth + 1);
  };
  switch (node.type) {
    case 'trigger':
    case 'timer':
      next('out');
      return;
    case 'condition': {
      const variable = flowVariable(project, node.config.variableId);
      if (!variable) { pushLog(runtime, 'error', `[${flow.name}] 条件节点「${node.name}」未绑定变量`); return; }
      const ok = conditionResult(variable, runtime.vars[variable.id], node.config.op || '==', node.config.value ?? '');
      pushLog(runtime, 'action', `[${flow.name}] 条件 ${variable.name} ${node.config.op || '=='} ${node.config.value ?? ''} → ${ok ? '是' : '否'}`);
      next(ok ? 'true' : 'false');
      return;
    }
    case 'set_var':
      runSetVarNode(project, runtime, flow, node.config);
      next('out');
      return;
    case 'set_text': {
      const target = node.config.targetWidgetId ? findWidget(project, node.config.targetWidgetId) : null;
      if (!target) { pushLog(runtime, 'error', `[${flow.name}] 修改文字失败：目标控件不存在`); next('out'); return; }
      executeAction(project, runtime, { type: 'set_text', targetId: target.widget.id, text: node.config.text ?? '' });
      next('out');
      return;
    }
    case 'goto_page': {
      const pageId = node.config.pageId || '';
      if (!project.pages.some((p) => p.id === pageId)) { pushLog(runtime, 'error', `[${flow.name}] 跳转页面失败：页面不存在`); next('out'); return; }
      executeAction(project, runtime, { type: 'goto_page', pageId });
      next('out');
      return;
    }
    case 'call_c': {
      const fn = node.config.functionName ?? '';
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(fn)) { pushLog(runtime, 'error', `[${flow.name}] 非法 C 函数名：${fn}`); next('out'); return; }
      executeAction(project, runtime, { type: 'call_c', functionName: fn });
      next('out');
      return;
    }
    case 'log':
      pushLog(runtime, 'action', `[${flow.name}] ${node.config.message ?? ''}`);
      next('out');
      return;
    case 'delay': {
      const ms = Math.max(1, Math.round(node.config.delayMs ?? 100));
      const edge = flow.edges.find((e) => e.from === nodeId && e.port === 'out');
      pushLog(runtime, 'action', `[${flow.name}] 延时 ${ms} ms`);
      if (edge) {
        runtime.flowDelays.push({ id: ++runtime.flowDelaySeq, flowId: flow.id, nodeId: edge.to, dueMs: runtime.elapsedMs + ms });
      }
      return;
    }
    default:
      return;
  }
}

/** 控件触发事件时，启动匹配该控件与触发器类型的流程；返回启动的流程数 */
export function triggerFlows(project: Project, runtime: RuntimeState, widgetId: string, trigger: string): number {
  let started = 0;
  for (const flow of project.flows ?? []) {
    if (!flow.enabled) continue;
    const triggers = flow.nodes.filter((n) => n.type === 'trigger' && n.config.widgetId === widgetId && (n.config.trigger || 'click') === trigger);
    if (!triggers.length) continue;
    pushLog(runtime, 'event', `流程「${flow.name}」触发（${triggerLabel(trigger)}）`);
    for (const node of triggers) {
      const edge = flow.edges.find((e) => e.from === node.id && e.port === 'out');
      if (edge) runFlowNode(project, runtime, flow, edge.to);
    }
    started++;
  }
  return started;
}

/** 推进流程定时器与延时队列（由 tickRuntime 在非暂停状态下调用） */
export function tickFlows(project: Project, runtime: RuntimeState): void {
  for (const flow of project.flows ?? []) {
    if (!flow.enabled) continue;
    for (const node of flow.nodes) {
      if (node.type !== 'timer') continue;
      const key = `${flow.id}:${node.id}`;
      const period = Math.max(10, Math.round(node.config.periodMs ?? 1000));
      const last = runtime.flowTimerLast[key];
      if (last === undefined) { runtime.flowTimerLast[key] = runtime.elapsedMs; continue; }
      if (runtime.elapsedMs - last >= period) {
        runtime.flowTimerLast[key] = runtime.elapsedMs;
        const edge = flow.edges.find((e) => e.from === node.id && e.port === 'out');
        if (edge) runFlowNode(project, runtime, flow, edge.to);
      }
    }
  }
  if (runtime.flowDelays.length) {
    const due = runtime.flowDelays.filter((d) => d.dueMs <= runtime.elapsedMs);
    if (due.length) {
      runtime.flowDelays = runtime.flowDelays.filter((d) => d.dueMs > runtime.elapsedMs);
      for (const d of due) {
        const flow = (project.flows ?? []).find((f) => f.id === d.flowId);
        if (flow && flow.enabled) runFlowNode(project, runtime, flow, d.nodeId);
      }
    }
  }
}

function triggerLabel(t: string): string {
  return ({ click: '点击', longpress: '长按', press: '按下', release: '松开', value_changed: '数值改变' } as Record<string, string>)[t] ?? t;
}

/** 模拟器中用户直接操作控件（拖动滑块、切换开关等） */
export function applyWidgetInput(project: Project, runtime: RuntimeState, widgetId: string, patch: RuntimeWidgetState, opts: { fire?: boolean } = {}): void {
  const found = findWidget(project, widgetId);
  if (!found) return;
  const w = found.widget;
  if (w.binding?.mode === 'readOnly') return;
  runtime.overrides[widgetId] = { ...(runtime.overrides[widgetId] ?? patch), ...patch };
  if (w.binding) {
    const variable = project.variables.find((v) => v.id === w.binding!.variableId);
    if (variable) {
      let raw: string | number | boolean = 0;
      if (w.type === 'slider' || w.type === 'bar' || w.type === 'arc') raw = patch.value ?? 0;
      else if (w.type === 'switch' || w.type === 'checkbox') raw = !!patch.checked;
      else if (w.type === 'dropdown' || w.type === 'roller' || w.type === 'list') raw = patch.selectedIndex ?? 0;
      else if (w.type === 'textarea' || w.type === 'label' || w.type === 'button') raw = patch.text ?? '';
      else if (w.type === 'led') raw = !!patch.on;
      setVariable(project, runtime, variable.id, raw, { silent: true });
    }
  }
  if (opts.fire !== false) fireEvent(project, runtime, widgetId, 'value_changed');
}

/** 模拟菜单控件点击当前层级的一项：子菜单进入下一级，叶子条目执行其动作；返回是否命中有效条目 */
export function activateMenuItem(project: Project, runtime: RuntimeState, widgetId: string, index: number): boolean {
  const found = findWidget(project, widgetId);
  if (!found) return false;
  const w = found.widget;
  if (w.type !== 'menu') return false;
  if (w.binding?.mode === 'readOnly') return false;
  const level = resolveMenuLevel(w.menuEntries ?? [], w.menuTitle ?? '', runtime.menuPaths[widgetId] ?? []);
  const entry = level.items[index];
  if (!entry) return false;
  if (hasMenuChildren(entry)) {
    runtime.menuPaths[widgetId] = [...level.path, index];
    pushLog(runtime, 'event', `菜单「${w.name}」进入子菜单「${entry.label}」`);
    return true;
  }
  const action = menuEntryAction(entry);
  pushLog(runtime, 'event', `菜单「${w.name}」点击「${entry.label}」`);
  if (action) executeAction(project, runtime, action, widgetId);
  return true;
}

/** 模拟菜单返回按钮：从当前子菜单退回上一级；已在根层时返回 false（与 LVGL lv_menu 根层返回行为一致） */
export function menuNavigateBack(project: Project, runtime: RuntimeState, widgetId: string): boolean {
  const found = findWidget(project, widgetId);
  if (!found || found.widget.type !== 'menu') return false;
  const w = found.widget;
  const level = resolveMenuLevel(w.menuEntries ?? [], w.menuTitle ?? '', runtime.menuPaths[widgetId] ?? []);
  if (level.path.length === 0) return false;
  runtime.menuPaths[widgetId] = level.path.slice(0, -1);
  pushLog(runtime, 'event', `菜单「${w.name}」返回上一级`);
  return true;
}

export function keypadPress(project: Project, runtime: RuntimeState, keypadId: string, key: string): void {
  const found = findWidget(project, keypadId);
  if (!found) return;
  const kp = effectiveWidget(found.widget, runtime);
  if (kp.type !== 'keypad') return;
  const targetInfo = kp.targetId ? findWidget(project, kp.targetId) : null;
  if (!targetInfo || targetInfo.widget.type !== 'textarea') {
    pushLog(runtime, 'error', `数字键盘「${kp.name}」未绑定输入框`);
    return;
  }
  const target = targetInfo.widget;
  const eff = effectiveWidget(target, runtime);
  if (target.binding?.mode === 'readOnly') return;
  let text = eff.text ?? '';
  const max = Math.max(1, eff.maxLength ?? 32);
  if (key === '⌫') {
    text = Array.from(text).slice(0, -1).join('');
  } else if (Array.from(text).length < max) {
    text = text + key;
  }
  applyWidgetInput(project, runtime, target.id, { text }, { fire: true });
  pushLog(runtime, 'action', `键盘输入「${eff.name}」← "${key}"（当前：${text || '空'}）`);
}

function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function autoVariableValue(v: UiVariable, t: number, index: number): VarValue {
  if (v.simMode === 'csv' || v.simMode === 'expr') {
    const raw = v.simMode === 'csv' ? csvReplayValue(v.csv, t) : (evalScript(v.script ?? '0', t) ?? 0);
    if (v.type === 'int') return Math.round(raw);
    if (v.type === 'float') return Math.round(raw * 1000) / 1000;
    if (v.type === 'bool') return raw >= 0.5;
    return formatNumberValue(raw, 1);
  }
  const min = v.simMin;
  const max = v.simMax;
  const period = Math.max(0.1, v.simPeriod);
  let val = min;
  if (v.simMode === 'sine') {
    const mid = (min + max) / 2;
    const amp = (max - min) / 2;
    val = mid + amp * Math.sin((t / period) * Math.PI * 2 - Math.PI / 2 + index * 0.7);
  } else if (v.simMode === 'ramp') {
    const phase = (t % period) / period;
    val = min + (max - min) * phase;
  } else if (v.simMode === 'random') {
    const step = Math.floor(t / Math.max(0.5, period / 4));
    const a = pseudoRandom(step + index * 17.3);
    const b = pseudoRandom(step + 1 + index * 17.3);
    const frac = (t % Math.max(0.5, period / 4)) / Math.max(0.5, period / 4);
    val = min + (max - min) * (a + (b - a) * frac);
  } else {
    return v.type === 'int' ? Math.round(asNumber(parseVarInitial(v))) : parseVarInitial(v);
  }
  if (v.type === 'int') return Math.round(val);
  if (v.type === 'float') return Math.round(val * 100) / 100;
  if (v.type === 'bool') return val >= (min + max) / 2;
  return formatNumberValue(val, 1);
}

export function tickRuntime(project: Project, runtime: RuntimeState, dtSec: number): void {
  if (runtime.paused) return;
  runtime.tickCount++;
  const dt = Math.max(0, Math.min(1, dtSec));
  runtime.clock += dt;
  runtime.elapsedMs += dt * 1000;
  project.variables.forEach((v, idx) => {
    if (v.simMode === 'manual') return;
    const next = autoVariableValue(v, runtime.clock, idx);
    const cur = runtime.vars[v.id];
    if (typeof next === 'number' && typeof cur === 'number') {
      // 整型/小幅变化才更新，避免浮点噪声刷日志
      if (v.type === 'int' ? next !== cur : Math.abs(next - cur) >= 0.005) setVariable(project, runtime, v.id, next, { silent: true });
    } else if (next !== cur) {
      setVariable(project, runtime, v.id, next, { silent: true });
    }
  });
  applyImuSimTick(project, runtime, dt);
  tickFlows(project, runtime);
}

/** 推进 3D 姿态 / 陀螺仪模拟并把已映射的通道写入工程变量（仅 int / float / bool） */
export function applyImuSimTick(project: Project, runtime: RuntimeState, dtSec: number): void {
  if (!project.imuSim) return;
  const cfg = sanitizeImuSim(project.imuSim);
  if (cfg.mode === 'manual') return;
  const base: ImuAngles = { roll: 0, pitch: 0, yaw: 0 };
  const angles = stepImuSim(cfg.mode, runtime.clock, base, cfg.amplitude, cfg.periodMs);
  const prev = runtime.imuAngles ?? base;
  const sample = computeImuSample(prev, angles, Math.max(0.001, dtSec));
  runtime.imuAngles = angles;
  runtime.imuSample = sample;
  for (const ch of imuVarValues(angles, sample, cfg)) {
    const v = project.variables.find((x) => x.id === ch.variableId);
    if (!v || v.type === 'string') continue;
    let val: number | boolean;
    if (v.type === 'int') val = Math.round(ch.value);
    else if (v.type === 'float') val = Math.round(ch.value * 1000) / 1000;
    else if (v.type === 'bool') val = ch.value >= 0.5;
    else val = ch.value;
    const cur = runtime.vars[v.id];
    if (typeof val === 'number' && typeof cur === 'number') {
      if (Math.abs(val - cur) < 0.005) continue;
    } else if (val === cur) continue;
    setVariable(project, runtime, v.id, val, { silent: true });
  }
}

/** 读取当前姿态读数（供预览调试面板显示；手动模式返回最近静态值或全 0） */
export function currentImuReading(project: Project, runtime: RuntimeState): { angles: ImuAngles; sample: ImuSample } {
  const cfg = project.imuSim ? sanitizeImuSim(project.imuSim) : defaultImuSim();
  const zero: ImuAngles = { roll: 0, pitch: 0, yaw: 0 };
  if (cfg.mode === 'manual') {
    const angles = runtime.imuAngles ?? zero;
    return { angles, sample: computeImuSample(angles, angles, 0.05) };
  }
  const angles = runtime.imuAngles ?? stepImuSim(cfg.mode, runtime.clock, zero, cfg.amplitude, cfg.periodMs);
  const sample = runtime.imuSample ?? computeImuSample(angles, angles, 0.05);
  return { angles, sample };
}

export function resetRuntime(project: Project): RuntimeState {
  return initRuntime(project);
}

export function variableDisplayValue(v: UiVariable, value: VarValue): string {
  if (v.type === 'bool') return value ? 'true' : 'false';
  if (v.type === 'string') return String(value);
  if (v.type === 'float') return formatNumberValue(asNumber(value), 2);
  return String(Math.trunc(asNumber(value)));
}

export function getRuntimeSummary(project: Project, runtime: RuntimeState) {
  const page = project.pages.find((p) => p.id === runtime.pageId);
  return {
    pageName: page?.name ?? '-',
    widgetCount: page?.widgets.length ?? 0,
    logCount: runtime.logs.length,
    clock: runtime.clock,
  };
}
