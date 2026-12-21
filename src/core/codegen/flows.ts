import type { FlowNode } from '../../types';
import type { FlowGen, GenContext } from './context';
import { genSetTextForWidget } from './events';
import { cBool, cFloat, cInt, cString } from './util';

function enabledFlows(ctx: GenContext): FlowGen[] {
  return ctx.flows.filter((f) => f.flow.enabled);
}

function edgeTargetFn(fg: FlowGen, nodeId: string, port: 'out' | 'true' | 'false'): string | null {
  const edge = fg.flow.edges.find((e) => e.from === nodeId && e.port === port);
  if (!edge) return null;
  return fg.nodeFn.get(edge.to) ?? null;
}

function callLine(fn: string | null): string {
  return fn ? `${fn}();` : '/* 流程结束 */';
}

/** 条件节点 -> C 布尔表达式（变量缺失或比较非法时返回 false） */
function conditionExpr(ctx: GenContext, node: FlowNode): string {
  const cfg = node.config;
  const vg = cfg.variableId ? ctx.varById.get(cfg.variableId) : undefined;
  if (!vg) return 'false';
  const t = vg.variable.type;
  const v = vg.cName;
  const op = cfg.op || '==';
  const raw = cfg.value ?? '';
  if (t === 'string') {
    const r = cString(raw);
    switch (op) {
      case '==': return `(strcmp(${v}, ${r}) == 0)`;
      case '!=': return `(strcmp(${v}, ${r}) != 0)`;
      case '>': return `(strcmp(${v}, ${r}) > 0)`;
      case '>=': return `(strcmp(${v}, ${r}) >= 0)`;
      case '<': return `(strcmp(${v}, ${r}) < 0)`;
      case '<=': return `(strcmp(${v}, ${r}) <= 0)`;
      default: return 'false';
    }
  }
  if (t === 'bool') {
    const b = raw.trim() === '' ? 'false' : cBool(raw);
    if (op === '==') return `((${v}) == ${b})`;
    if (op === '!=') return `((${v}) != ${b})`;
    return 'false';
  }
  const num = raw.trim() === '' ? 0 : Number(raw.trim());
  if (!Number.isFinite(num)) return 'false';
  const cmp = ['==', '!=', '>', '>=', '<', '<='].includes(op) ? op : '==';
  if (t === 'float') return `((${v}) ${cmp} ${cFloat(num)})`;
  return `((int32_t)(${v}) ${cmp} ${cInt(num)})`;
}

/** 变量运算节点 -> C 语句 */
function setVarLines(ctx: GenContext, node: FlowNode): string[] {
  const cfg = node.config;
  const vg = cfg.variableId ? ctx.varById.get(cfg.variableId) : undefined;
  if (!vg) return [`ui_port_log("流程变量运算失败：变量不存在");`];
  const t = vg.variable.type;
  const v = vg.cName;
  const set = vg.setterName;
  const op = cfg.op || '=';
  const raw = cfg.value ?? '';
  if (op === '=') {
    if (t === 'int') {
      const n = raw.trim() === '' ? 0 : Number(raw);
      return [`${set}((int32_t)${cInt(Number.isFinite(n) ? n : 0)});`];
    }
    if (t === 'float') {
      const n = raw.trim() === '' ? 0 : Number(raw);
      return [`${set}(${cFloat(Number.isFinite(n) ? n : 0)});`];
    }
    if (t === 'bool') return [`${set}(${cBool(raw)});`];
    return [`${set}(${cString(raw)});`];
  }
  if (t === 'bool') {
    if (op === '+=' && raw.trim().toLowerCase() === 'toggle') return [`${set}(!(${v}));`];
    return [`ui_port_log("布尔变量仅支持 = 或 += toggle");`];
  }
  if (t === 'string') {
    if (op === '+=') {
      return [`{ char ui_tmp[UI_VAR_STR_MAX * 2]; lv_snprintf(ui_tmp, sizeof(ui_tmp), "%s%s", ${v}, ${cString(raw)}); ${set}(ui_tmp); }`];
    }
    return [`ui_port_log("字符串变量仅支持 = 或 +=");`];
  }
  const delta = raw.trim() === '' ? 0 : Number(raw);
  if (!Number.isFinite(delta)) return [`ui_port_log("流程变量运算右值不是数字");`];
  if (op === '/=' && delta === 0) return [`ui_port_log("流程变量运算除数为 0，已跳过");`];
  const sym = op === '+=' ? '+' : op === '-=' ? '-' : op === '*=' ? '*' : op === '/=' ? '/' : '';
  if (!sym) return [`ui_port_log("不支持的变量运算");`];
  if (t === 'int') return [`${set}((int32_t)((${v}) ${sym} ${cInt(delta)}));`];
  return [`${set}((${v}) ${sym} ${cFloat(delta)});`];
}

interface FlowChunk {
  key: string;
  decls: string[];
  defs: string[];
  starts: string[];
  timerCbs: string[];
  timerInits: string[];
  timerStatics: string[];
}

function buildFlow(ctx: GenContext, fg: FlowGen): FlowChunk {
  const key = fg.key;
  const decls: string[] = [];
  const defs: string[] = [];
  const starts: string[] = [];
  const timerCbs: string[] = [];
  const timerInits: string[] = [];
  const timerStatics: string[] = [];

  // 节点函数定义在 ui_flows.h 中统一声明（供事件分发代码直接调用）
  for (const node of fg.flow.nodes) {
    if (node.type !== 'delay') continue;
    const fn = fg.nodeFn.get(node.id);
    const next = edgeTargetFn(fg, node.id, 'out');
    if (fn && next) decls.push(`static void ${fn}_cont(lv_timer_t * t);`);
  }

  for (const node of fg.flow.nodes) {
    const fn = fg.nodeFn.get(node.id);
    if (!fn) continue;
    let body: string[] = [];
    let extraDef = '';
    switch (node.type) {
      case 'trigger':
      case 'timer': {
        body = [callLine(edgeTargetFn(fg, node.id, 'out'))];
        break;
      }
      case 'condition': {
        const expr = conditionExpr(ctx, node);
        const tf = edgeTargetFn(fg, node.id, 'true');
        const ff = edgeTargetFn(fg, node.id, 'false');
        body = [
          `if(${expr}) {`,
          `    ${callLine(tf)}`,
          `} else {`,
          `    ${callLine(ff)}`,
          `}`,
        ];
        break;
      }
      case 'set_var':
        body = setVarLines(ctx, node);
        break;
      case 'set_text': {
        const id = node.config.targetWidgetId || '';
        if (!id || !ctx.widgetById.has(id)) {
          body = [`ui_port_log("流程修改文字失败：目标控件不存在");`];
        } else {
          body = genSetTextForWidget(ctx, id, node.config.text ?? '');
        }
        break;
      }
      case 'goto_page': {
        const pg = node.config.pageId ? ctx.pageById.get(node.config.pageId) : undefined;
        body = pg ? [`ui_nav_to_page(${pg.enumName});`] : [`ui_port_log("流程跳转页面失败：页面不存在");`];
        break;
      }
      case 'call_c': {
        const name = node.config.functionName ?? '';
        body = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
          ? [`${name}();`]
          : [`ui_port_log("流程调用 C 函数失败：函数名非法");`];
        break;
      }
      case 'log':
        body = [`ui_port_log(${cString(node.config.message ?? '')});`];
        break;
      case 'delay': {
        const ms = Math.max(1, Math.round(node.config.delayMs ?? 100));
        const next = edgeTargetFn(fg, node.id, 'out');
        if (next) {
          body = [
            `lv_timer_t * t = lv_timer_create(${fn}_cont, ${ms}, NULL);`,
            `if(t != NULL) { lv_timer_set_repeat_count(t, 1); }`,
          ];
          extraDef = `static void ${fn}_cont(lv_timer_t * t)
{
    LV_UNUSED(t);
    ${next}();
}`;
        } else {
          body = [`/* 延时节点后没有后续节点 */`];
        }
        break;
      }
      default:
        body = [`/* 未知节点类型 */`];
    }
    // 单出口节点：动作执行完成后继续调用 out 连线的后继节点
    if (node.type === 'set_var' || node.type === 'set_text' || node.type === 'goto_page' || node.type === 'call_c' || node.type === 'log') {
      const next = edgeTargetFn(fg, node.id, 'out');
      if (next) body.push(`${next}();`);
    }
    defs.push(`void ${fn}(void)
{
    if(s_flow_depth > 64) return;
    s_flow_depth++;
${body.map((l) => '    ' + l).join('\n')}
    s_flow_depth--;
}`);
    if (extraDef) defs.push(extraDef);
  }

  // 定时器节点：在 ui_flows_init() 中创建 lv_timer
  for (const node of fg.flow.nodes) {
    if (node.type !== 'timer') continue;
    const fn = fg.nodeFn.get(node.id);
    if (!fn) continue;
    const period = Math.max(10, Math.round(node.config.periodMs ?? 1000));
    const timerVar = `s_timer_${key}_${fg.flow.nodes.indexOf(node) + 1}`;
    timerStatics.push(`static lv_timer_t * ${timerVar} = NULL;`);
    timerCbs.push(`static void ${fn}_timer_cb(lv_timer_t * t)
{
    LV_UNUSED(t);
    ${fn}();
}`);
    timerInits.push(`    if(${timerVar} == NULL) { ${timerVar} = lv_timer_create(${fn}_timer_cb, ${period}, NULL); }`);
  }

  // 流程启动入口：依次运行所有触发节点下游
  const triggerFns = fg.flow.nodes
    .filter((n) => n.type === 'trigger')
    .map((n) => fg.nodeFn.get(n.id))
    .filter((x): x is string => !!x);
  starts.push(`void ${fg.startName}(void)
{
    if(s_flow_depth > 64) return;
    s_flow_depth++;
${(triggerFns.length ? triggerFns.map((f) => `    ${f}();`) : ['    /* 本流程没有触发节点 */']).join('\n')}
    s_flow_depth--;
}`);

  return { key, decls, defs, starts, timerCbs, timerInits, timerStatics };
}

export function generateFlowsH(ctx: GenContext): string {
  const flows = enabledFlows(ctx);
  const protos: string[] = [];
  for (const f of flows) {
    protos.push(`void ${f.startName}(void);`);
    for (const node of f.flow.nodes) {
      const fn = f.nodeFn.get(node.id);
      if (fn) protos.push(`void ${fn}(void);`);
    }
  }
  return `/**
 * @file ui_flows.h
 * @brief 逻辑流程（节点画布）生成的 C 入口（由 TouchUI Studio 自动生成）
 */
#ifndef UI_FLOWS_H
#define UI_FLOWS_H

#include "lvgl.h"
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* 创建流程中的定时器节点（由 ui_init() 调用） */
void ui_flows_init(void);

/* 流程启动入口与节点函数（节点函数由控件事件分发代码直接调用） */
${protos.join('\n') || '/* 当前工程没有启用的流程 */'}

#ifdef __cplusplus
}
#endif

#endif /* UI_FLOWS_H */
`;
}

export function generateFlowsC(ctx: GenContext): string {
  const flows = enabledFlows(ctx);
  const chunks = flows.map((fg) => buildFlow(ctx, fg));
  const called = ctx.flows
    .filter((f) => f.flow.enabled)
    .flatMap((f) => f.flow.nodes)
    .filter((n) => n.type === 'call_c')
    .map((n) => n.config.functionName ?? '')
    .filter((name, i, arr) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && arr.indexOf(name) === i);
  const fnProtos = called.length ? called.map((f) => `void ${f}(void);`).join('\n') : '/* 流程未调用自定义 C 函数 */';

  const sections: string[] = [];
  for (const c of chunks) {
    sections.push(`/* ============================== 流程 ${c.key} ============================== */
${c.decls.join('\n')}
${c.timerStatics.length ? c.timerStatics.join('\n') + '\n' : ''}
${c.defs.join('\n\n')}

${c.starts.join('\n\n')}

${c.timerCbs.join('\n\n')}`);
  }

  const timerBody = chunks.flatMap((c) => c.timerInits);
  return `/**
 * @file ui_flows.c
 * @brief 逻辑流程节点画布生成的执行代码（由 TouchUI Studio 自动生成）
 *        每个节点对应一个函数（在 ui_flows.h 中声明）；连线决定后继节点调用关系。
 *        执行深度上限 64，防止流程中出现循环连线导致栈溢出。延时节点使用一次性 lv_timer。
 */
#include "ui.h"
#include "ui_flows.h"
#include "ui_user.h"
#include "port/ui_port.h"
#include <string.h>

/* 流程中引用的用户 C 函数原型（统一 void func(void)） */
${fnProtos}

static uint8_t s_flow_depth = 0;

${sections.join('\n\n') || '/* 当前工程没有启用的流程 */'}

void ui_flows_init(void)
{
    s_flow_depth = 0;
${timerBody.length ? timerBody.join('\n') : '    /* 没有定时器节点 */'}
}
`;
}
