import type { Page, Project, ThemeDef, Widget } from '../types';
import { DEFAULT_THEMES } from './defaults';

/** 设计令牌清单：名称 -> 中文说明。控件颜色字段可写 "@primary" 等令牌引用。 */
export const TOKEN_DEFS: { key: string; label: string; desc: string }[] = [
  { key: 'page', label: '页面背景', desc: '页面底色' },
  { key: 'panel', label: '面板背景', desc: '卡片 / 面板 / 顶栏' },
  { key: 'surface', label: '控件表面', desc: '按钮、输入框等控件底色' },
  { key: 'text', label: '主文字', desc: '正文与数值文字' },
  { key: 'muted', label: '次要文字', desc: '提示与说明文字' },
  { key: 'primary', label: '主色', desc: '主要按钮、滑块、选中状态' },
  { key: 'success', label: '成功 / 运行', desc: '运行指示、正常状态' },
  { key: 'warning', label: '警告', desc: '预警提示' },
  { key: 'danger', label: '危险 / 报警', desc: '停止、报警、故障' },
  { key: 'border', label: '边框', desc: '分隔线与描边' },
  { key: 'track', label: '轨道', desc: '滑块 / 进度条轨道' },
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function cloneTokens(tokens: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of TOKEN_DEFS) out[t.key] = tokens?.[t.key] && HEX_RE.test(tokens[t.key]) ? tokens[t.key].toLowerCase() : '#64748b';
  for (const [k, v] of Object.entries(tokens ?? {})) if (!(k in out)) out[k] = v;
  return out;
}

export function makeTheme(id: string, name: string, base: ThemeDef = DEFAULT_THEMES[0]): ThemeDef {
  return { id, name, tokens: cloneTokens(base.tokens) };
}

export function getActiveTheme(project: Project): ThemeDef {
  const themes = project.themes && project.themes.length ? project.themes : DEFAULT_THEMES;
  return themes.find((t) => t.id === project.activeThemeId) ?? themes[0];
}

export function isTokenRef(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.startsWith('@') && value.length > 1;
}

export function tokenRefName(value: string): string {
  return value.startsWith('@') ? value.slice(1) : value;
}

/** 将颜色值按令牌解析为 #RRGGBB；非令牌原样返回 */
export function resolveColorWithTokens(tokens: Record<string, string> | undefined, value: string | undefined | null): string {
  const v = value && value.trim() ? value.trim() : '#000000';
  if (!isTokenRef(v)) return v;
  const name = v.slice(1);
  const hit = tokens?.[name];
  return hit && HEX_RE.test(hit) ? hit : '#64748b';
}

export function resolveColor(project: Project, value: string | undefined | null): string {
  return resolveColorWithTokens(getActiveTheme(project).tokens, value);
}

const COLOR_FIELDS = ['bgColor', 'borderColor', 'shadowColor', 'textColor', 'color', 'trackColor', 'knobColor', 'offColor', 'keyColor', 'gridColor'] as const;

export function resolveWidgetColors(w: Widget, tokens: Record<string, string>): Widget {
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const f of COLOR_FIELDS) {
    const v = w[f];
    if (typeof v === 'string' && isTokenRef(v)) {
      out[f] = resolveColorWithTokens(tokens, v);
      changed = true;
    }
  }
  return changed ? ({ ...w, ...out } as Widget) : w;
}

export function resolvePageColors(page: Page, tokens: Record<string, string>): Page {
  return {
    ...page,
    background: resolveColorWithTokens(tokens, page.background),
    widgets: page.widgets.map((w) => resolveWidgetColors(w, tokens)),
  };
}

/**
 * 返回所有颜色字段已解析为十六进制值的工程副本（供代码生成器使用）。
 * 原始工程中的 "@token" 引用保持不变，导出文件中的颜色为当前主题的静态解析结果。
 */
export function resolveProjectColors(project: Project): Project {
  const tokens = getActiveTheme(project).tokens;
  return { ...project, pages: project.pages.map((p) => resolvePageColors(p, tokens)) };
}
