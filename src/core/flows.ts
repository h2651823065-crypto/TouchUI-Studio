import type { EventTrigger, Flow, FlowNode, FlowNodeConfig, FlowNodeType, Project } from '../types';
import { newId } from './defaults';

export type FlowPort = 'out' | 'true' | 'false';

export interface FlowNodeMeta {
  type: FlowNodeType;
  label: string;
  desc: string;
  color: string;
  outputs: FlowPort[];
  defaultConfig: () => FlowNodeConfig;
}

export const FLOW_NODE_META: Record<FlowNodeType, FlowNodeMeta> = {
  trigger: {
    type: 'trigger', label: '触发', desc: '当指定控件发生触摸事件（点击/长按/数值改变等）时启动流程', color: '#2563eb', outputs: ['out'],
    defaultConfig: () => ({ widgetId: '', trigger: 'click' as EventTrigger }),
  },
  timer: {
    type: 'timer', label: '定时器', desc: '按固定周期（毫秒）重复触发，类似 lv_timer', color: '#0891b2', outputs: ['out'],
    defaultConfig: () => ({ periodMs: 1000 }),
  },
  condition: {
    type: 'condition', label: '条件判断', desc: '比较变量与常量，结果走「是 / 否」两个输出分支', color: '#d97706', outputs: ['true', 'false'],
    defaultConfig: () => ({ variableId: '', op: '>', value: '0' }),
  },
  set_var: {
    type: 'set_var', label: '变量运算', desc: '对变量赋值或做 += -= *= /= 运算', color: '#7c3aed', outputs: ['out'],
    defaultConfig: () => ({ variableId: '', op: '=', value: '0' }),
  },
  set_text: {
    type: 'set_text', label: '修改文字', desc: '修改文本 / 按钮 / 数值 / 复选框 / 输入框控件的文字', color: '#059669', outputs: ['out'],
    defaultConfig: () => ({ targetWidgetId: '', text: '' }),
  },
  goto_page: {
    type: 'goto_page', label: '跳转页面', desc: '切换到指定页面（带页面历史，可返回）', color: '#db2777', outputs: ['out'],
    defaultConfig: () => ({ pageId: '' }),
  },
  call_c: {
    type: 'call_c', label: '调用 C 函数', desc: '调用 ui_user.c 中的 void Func(void) 函数；未实现时由弱符号空桩兜底', color: '#dc2626', outputs: ['out'],
    defaultConfig: () => ({ functionName: '' }),
  },
  log: {
    type: 'log', label: '日志', desc: '输出一条日志到 ui_port_log（仿真器中显示为日志）', color: '#475569', outputs: ['out'],
    defaultConfig: () => ({ message: '' }),
  },
  delay: {
    type: 'delay', label: '延时', desc: '延时指定毫秒后继续执行后续节点（LVGL 端使用一次性 lv_timer）', color: '#b45309', outputs: ['out'],
    defaultConfig: () => ({ delayMs: 500 }),
  },
};

export const FLOW_NODE_ORDER: FlowNodeType[] = ['trigger', 'timer', 'condition', 'set_var', 'set_text', 'goto_page', 'call_c', 'log', 'delay'];

export const FLOW_OP_LABELS: Record<string, string> = {
  '=': '设为 =', '+=': '加 +=', '-=': '减 -=', '*=': '乘 *=', '/=': '除 /=',
  '==': '等于 ==', '!=': '不等于 !=', '>': '大于 >', '>=': '大于等于 >=', '<': '小于 <', '<=': '小于等于 <=',
};

export function createFlow(name?: string, existing: Flow[] = []): Flow {
  const n = existing.length + 1;
  return { id: newId('flow'), name: name || `流程 ${n}`, enabled: true, nodes: [], edges: [] };
}

export function createFlowNode(type: FlowNodeType, x: number, y: number, existing: FlowNode[] = []): FlowNode {
  const meta = FLOW_NODE_META[type];
  const same = existing.filter((n) => n.type === type).length;
  return {
    id: newId('node'),
    type,
    name: `${meta.label} ${same + 1}`,
    x: Math.round(x),
    y: Math.round(y),
    config: meta.defaultConfig(),
  };
}

export function flowTriggersByWidget(project: Project): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const flow of project.flows ?? []) {
    if (!flow.enabled) continue;
    for (const node of flow.nodes) {
      if (node.type !== 'trigger' || !node.config.widgetId) continue;
      const key = `${node.config.widgetId}:${node.config.trigger || 'click'}`;
      const list = map.get(key) ?? [];
      if (!list.includes(flow.id)) list.push(flow.id);
      map.set(key, list);
    }
  }
  return map;
}

/** 校验流程配置，返回问题列表（不阻止保存，仅提示） */
export function validateFlows(project: Project): string[] {
  const issues: string[] = [];
  const widgetIds = new Set(project.pages.flatMap((p) => p.widgets.map((w) => w.id)));
  const varIds = new Set(project.variables.map((v) => v.id));
  const pageIds = new Set(project.pages.map((p) => p.id));
  for (const flow of project.flows ?? []) {
    const where = `流程「${flow.name}」`;
    for (const node of flow.nodes) {
      const c = node.config;
      if (node.type === 'trigger' && (!c.widgetId || !widgetIds.has(c.widgetId))) issues.push(`${where} 的节点「${node.name}」未选择有效控件`);
      if ((node.type === 'condition' || node.type === 'set_var') && (!c.variableId || !varIds.has(c.variableId))) issues.push(`${where} 的节点「${node.name}」未选择变量`);
      if (node.type === 'set_text' && (!c.targetWidgetId || !widgetIds.has(c.targetWidgetId))) issues.push(`${where} 的节点「${node.name}」未选择目标控件`);
      if (node.type === 'goto_page' && (!c.pageId || !pageIds.has(c.pageId))) issues.push(`${where} 的节点「${node.name}」未选择目标页面`);
      if (node.type === 'call_c' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.functionName || '')) issues.push(`${where} 的节点「${node.name}」的 C 函数名非法`);
      if (node.type === 'timer' && !((c.periodMs ?? 0) >= 10)) issues.push(`${where} 的定时器周期必须 ≥ 10 ms`);
      if (node.type === 'delay' && !((c.delayMs ?? 0) >= 1)) issues.push(`${where} 的延时必须 ≥ 1 ms`);
    }
  }
  return issues;
}
