import type { GenContext, VarGen } from './context';
import { tryParseExpr, toCExpr } from '../expr';
import { cFloat } from './util';

function identOf(vg: VarGen): string {
  return vg.cName.replace(/^ui_var_/, '');
}

function applyValue(vg: VarGen, valueExpr: string): string {
  const set = vg.setterName;
  const t = vg.variable.type;
  if (t === 'int') return `${set}((int32_t)UI_ROUND_INT(${valueExpr}));`;
  if (t === 'float') return `${set}(${valueExpr});`;
  if (t === 'bool') return `${set}((${valueExpr}) >= 0.5f);`;
  return `{ char ui_replay_buf[32]; lv_snprintf(ui_replay_buf, sizeof(ui_replay_buf), "%.1f", (double)(${valueExpr})); ${set}(ui_replay_buf); }`;
}

function exprVars(ctx: GenContext): VarGen[] {
  return ctx.vars.filter((v) => v.variable.simMode === 'expr');
}

function csvVars(ctx: GenContext): VarGen[] {
  return ctx.vars.filter((v) => v.variable.simMode === 'csv' && (v.variable.csv?.values?.length ?? 0) > 0);
}

export function hasReplay(ctx: GenContext): boolean {
  return exprVars(ctx).length > 0 || csvVars(ctx).length > 0;
}

export function generateReplayH(): string {
  return `/**
 * @file ui_replay.h
 * @brief 仿真变量回放：表达式脚本（expr）与 CSV 序列（csv）在 LVGL 端的定时器实现
 *        （由 TouchUI Studio 自动生成）
 */
#ifndef UI_REPLAY_H
#define UI_REPLAY_H

#include "lvgl.h"
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* 表达式脚本的时间变量（秒），由 10 ms 定时器推进 */
extern float ui_replay_t;

/* 启动回放定时器（由 ui_init() 调用） */
void ui_replay_init(void);

#ifdef __cplusplus
}
#endif

#endif /* UI_REPLAY_H */
`;
}

export function generateReplayC(ctx: GenContext): string {
  const exprs = exprVars(ctx);
  const csvs = csvVars(ctx);
  const tables: string[] = [];
  const csvCbs: string[] = [];
  const csvInitLines: string[] = [];
  const csvInits: string[] = [];

  for (const vg of csvs) {
    const id = identOf(vg);
    const values = vg.variable.csv?.values ?? [];
    const interval = Math.max(10, Math.round(vg.variable.csv?.intervalMs ?? 1000));
    const loop = vg.variable.csv?.loop !== false;
    const rows: string[] = [];
    for (let i = 0; i < values.length; i += 8) {
      rows.push('    ' + values.slice(i, i + 8).map((n) => cFloat(n)).join(', '));
    }
    tables.push(`/* CSV 回放：${vg.variable.name}（${values.length} 个采样点，间隔 ${interval} ms，${loop ? '循环' : '单次'}） */
static const float ui_replay_csv_${id}[] = {
${rows.join(',\n')}
};
static uint16_t ui_replay_csv_${id}_idx = 0;
static uint8_t ui_replay_csv_${id}_done = 0;`);
    csvInitLines.push(`    ui_replay_csv_${id}_idx = 0; ui_replay_csv_${id}_done = 0; ${applyValue(vg, `ui_replay_csv_${id}[0]`)}`);
    csvCbs.push(`static void ui_replay_csv_${id}_cb(lv_timer_t * t)
{
    LV_UNUSED(t);
    uint16_t count = (uint16_t)(sizeof(ui_replay_csv_${id}) / sizeof(ui_replay_csv_${id}[0]));
    if(count == 0) return;
    ${loop
      ? `ui_replay_csv_${id}_idx = (uint16_t)((ui_replay_csv_${id}_idx + 1) % count);`
      : `if(ui_replay_csv_${id}_done) return;\n    if(ui_replay_csv_${id}_idx + 1 < count) { ui_replay_csv_${id}_idx++; } else { ui_replay_csv_${id}_done = 1; }`}
    ${applyValue(vg, `ui_replay_csv_${id}[ui_replay_csv_${id}_idx]`)}
}`);
    csvInits.push(`    lv_timer_create(ui_replay_csv_${id}_cb, ${interval}, NULL);`);
  }

  const exprApply = exprs
    .map((vg) => {
      const parsed = tryParseExpr(vg.variable.script ?? '0');
      if (!parsed.ast) {
        return `    /* 表达式解析失败（${parsed.error ?? '未知错误'}），变量 ${vg.variable.name} 保持初始值 */`;
      }
      return `    ${applyValue(vg, toCExpr(parsed.ast))}`;
    })
    .join('\n');

  const exprTimer = exprs.length
    ? `static void ui_replay_expr_timer_cb(lv_timer_t * t)
{
    LV_UNUSED(t);
    ui_replay_t += 0.01f;
${exprApply}
}`
    : '';

  return `/**
 * @file ui_replay.c
 * @brief 表达式脚本与 CSV 回放（由 TouchUI Studio 自动生成）
 *        - 表达式模式：每 10 ms 推进 ui_replay_t（秒）并按脚本计算变量值；脚本在导出时已做语法白名单校验
 *        - CSV 模式：按 intervalMs 依次回放采样点，可选循环
 */
#include "ui.h"
#include "ui_replay.h"
#include <math.h>

float ui_replay_t = 0.0f;

${tables.join('\n\n') || '/* 没有 CSV 回放变量 */'}

${csvCbs.join('\n\n')}

${exprTimer || '/* 没有表达式脚本变量 */'}

void ui_replay_init(void)
{
    ui_replay_t = 0.0f;
${csvInitLines.length ? csvInitLines.join('\n') : '    /* 没有 CSV 回放变量 */'}
${csvInits.length ? csvInits.join('\n') : ''}
${exprs.length ? '    lv_timer_create(ui_replay_expr_timer_cb, 10, NULL);' : '    /* 没有表达式脚本变量 */'}
}
`;
}
