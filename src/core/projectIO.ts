import { z } from 'zod';
import type { Project, Widget, WidgetType } from '../types';
import { defaultUserCode, PALETTE, structuredCloneSafe } from './defaults';

export const PROJECT_FILE_EXT = '.touchui.json';
export const AUTOSAVE_KEY = 'touchui.autosave.v1';
export const SNAPSHOTS_KEY = 'touchui.snapshots.v1';
export const RECENT_KEY = 'touchui.recent.v1';

const WIDGET_TYPES: WidgetType[] = ['label', 'button', 'image', 'switch', 'slider', 'bar', 'arc', 'led', 'value', 'dropdown', 'checkbox', 'panel', 'chart', 'textarea', 'keypad'];

const ActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('goto_page'), pageId: z.string() }),
  z.object({ type: z.literal('go_back') }),
  z.object({ type: z.literal('set_text'), targetId: z.string(), text: z.string() }),
  z.object({ type: z.literal('set_color'), targetId: z.string(), colorProp: z.enum(['bg', 'text', 'border', 'color']).default('bg'), color: z.string() }),
  z.object({ type: z.literal('set_visible'), targetId: z.string(), visible: z.boolean() }),
  z.object({ type: z.literal('set_var'), variableId: z.string(), value: z.string() }),
  z.object({ type: z.literal('add_var'), variableId: z.string(), delta: z.string() }),
  z.object({ type: z.literal('call_c'), functionName: z.string() }),
]);

const EventSchema = z.object({
  id: z.string(),
  trigger: z.enum(['click', 'longpress', 'press', 'release', 'value_changed']),
  actions: z.array(ActionSchema).default([]),
});

const WidgetSchema = z.object({
  id: z.string(),
  type: z.enum(WIDGET_TYPES as [WidgetType, ...WidgetType[]]),
  name: z.string().default('控件'),
  x: z.number(), y: z.number(), w: z.number(), h: z.number(),
  events: z.array(EventSchema).default([]),
  binding: z.object({ variableId: z.string(), mode: z.enum(['twoWay', 'readOnly']).default('readOnly') }).nullable().optional(),
}).passthrough();

const PageSchema = z.object({
  id: z.string(),
  name: z.string().default('页面'),
  background: z.string().default(PALETTE.pageBg),
  widgets: z.array(WidgetSchema).default([]),
});

const VariableSchema = z.object({
  id: z.string(),
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, '变量名必须是合法 C 标识符'),
  type: z.enum(['int', 'float', 'bool', 'string']),
  initial: z.string().default('0'),
  simMode: z.enum(['manual', 'sine', 'ramp', 'random']).default('manual'),
  simMin: z.number().default(0),
  simMax: z.number().default(100),
  simPeriod: z.number().default(10),
}).passthrough();

const AssetSchema = z.object({
  id: z.string(), name: z.string(), kind: z.enum(['image', 'font']), mime: z.string(), dataUrl: z.string(), size: z.number().default(0),
}).passthrough();

const ProjectSchema = z.object({
  name: z.string().min(1).default('未命名工程'),
  pages: z.array(PageSchema).min(1, '工程至少需要一个页面'),
  variables: z.array(VariableSchema).default([]),
  assets: z.array(AssetSchema).default([]),
  screen: z.object({
    preset: z.enum(['480x272', '800x480', 'custom']).default('800x480'),
    baseWidth: z.number().int().min(64).max(4096).default(800),
    baseHeight: z.number().int().min(64).max(4096).default(480),
    orientation: z.enum(['landscape', 'portrait']).default('landscape'),
    colorFormat: z.literal('RGB565').default('RGB565'),
  }),
  startPageId: z.string().optional(),
  userCode: z.object({ c: z.string(), h: z.string() }).optional(),
}).passthrough();

const WIDGET_DEFAULTS: Partial<Widget> = {
  visible: true, locked: false, opacity: 100, bgColor: '#1e293b', bgOpacity: 100, borderColor: '#334155', borderWidth: 0, radius: 0,
  shadowEnabled: false, shadowColor: '#000000', shadowWidth: 12, shadowOffsetX: 0, shadowOffsetY: 4, textColor: '#e6eef9', fontSize: 16,
  fontFamily: 'default', textAlign: 'left', text: '', color: '#3b82f6',
};

export interface ValidationIssue {
  level: 'error' | 'warning';
  message: string;
}

export function validateProject(project: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const pageIds = new Set(project.pages.map((p) => p.id));
  const varIds = new Set(project.variables.map((v) => v.id));
  const assetIds = new Set(project.assets.map((a) => a.id));
  const widgetIds = new Set<string>();
  const varNames = new Set<string>();

  if (!pageIds.has(project.startPageId)) issues.push({ level: 'error', message: `起始页面不存在：${project.startPageId}` });
  for (const v of project.variables) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name)) issues.push({ level: 'error', message: `变量名非法：${v.name}` });
    if (varNames.has(v.name)) issues.push({ level: 'error', message: `变量名重复：${v.name}` });
    varNames.add(v.name);
    if ((v.type === 'int' || v.type === 'float') && v.initial.trim() !== '' && !Number.isFinite(Number(v.initial))) {
      issues.push({ level: 'warning', message: `变量 ${v.name} 的初始值不是数字` });
    }
    if (v.type === 'bool' && v.initial.trim() !== '' && v.initial.trim() !== 'true' && v.initial.trim() !== 'false') {
      issues.push({ level: 'warning', message: `变量 ${v.name} 是 bool 类型，初始值应为 true 或 false` });
    }
  }

  for (const page of project.pages) {
    for (const w of page.widgets) {
      const where = `「${page.name} / ${w.name}」`;
      if (widgetIds.has(w.id)) issues.push({ level: 'error', message: `控件 ID 重复：${w.id}` });
      widgetIds.add(w.id);
      if (w.binding && !varIds.has(w.binding.variableId)) issues.push({ level: 'error', message: `${where} 绑定了不存在的变量` });
      if (w.type === 'image' && w.imageAssetId && !assetIds.has(w.imageAssetId)) issues.push({ level: 'error', message: `${where} 引用了不存在的图片资源` });
      if (w.type === 'image' && !w.imageAssetId) issues.push({ level: 'warning', message: `${where} 未选择图片资源` });
      if (w.fontFamily !== 'default' && !assetIds.has(w.fontFamily)) issues.push({ level: 'error', message: `${where} 引用了不存在的字体资源` });
      if (w.type === 'keypad' && w.targetId && !project.pages.some((p) => p.widgets.some((x) => x.id === w.targetId && x.type === 'textarea'))) {
        issues.push({ level: 'warning', message: `${where} 的数字键盘目标输入框不存在` });
      }
      for (const ev of w.events) {
        for (const a of ev.actions) {
          if (a.type === 'goto_page' && !pageIds.has(a.pageId)) issues.push({ level: 'error', message: `${where} 的事件跳转到不存在的页面` });
          if ((a.type === 'set_text' || a.type === 'set_color' || a.type === 'set_visible') && !project.pages.some((p) => p.widgets.some((x) => x.id === a.targetId))) {
            issues.push({ level: 'error', message: `${where} 的事件目标控件不存在` });
          }
          if ((a.type === 'set_var' || a.type === 'add_var') && !varIds.has(a.variableId)) issues.push({ level: 'error', message: `${where} 的事件引用不存在的变量` });
          if (a.type === 'call_c' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(a.functionName)) issues.push({ level: 'error', message: `${where} 的 C 函数名非法：${a.functionName}` });
        }
      }
    }
  }
  return issues;
}

export function normalizeProject(raw: unknown): { project: Project; warnings: string[] } {
  const warnings: string[] = [];
  const parsed = ProjectSchema.parse(raw);
  const anyRaw = raw as Record<string, unknown>;
  if (anyRaw.schemaVersion !== 1) warnings.push('工程文件缺少 schemaVersion=1，已按当前版本迁移补全。');
  const pages = parsed.pages.map((p) => ({
    id: p.id, name: p.name, background: p.background,
    widgets: p.widgets.map((w) => ({ ...WIDGET_DEFAULTS, ...w } as Widget)),
  }));
  const startPageId = parsed.startPageId && pages.some((p) => p.id === parsed.startPageId) ? parsed.startPageId : pages[0].id;
  if (parsed.startPageId && startPageId !== parsed.startPageId) warnings.push('起始页面不存在，已改为第一个页面。');
  const userCode = parsed.userCode ?? defaultUserCode(parsed.name);
  const project: Project = {
    schemaVersion: 1,
    id: typeof anyRaw.id === 'string' ? anyRaw.id : `proj_${Date.now().toString(36)}`,
    name: parsed.name,
    createdAt: typeof anyRaw.createdAt === 'string' ? anyRaw.createdAt : new Date().toISOString(),
    updatedAt: typeof anyRaw.updatedAt === 'string' ? anyRaw.updatedAt : new Date().toISOString(),
    screen: parsed.screen,
    pages,
    variables: parsed.variables as Project['variables'],
    assets: parsed.assets as Project['assets'],
    userCode,
    startPageId,
  };
  return { project, warnings };
}

export function parseProjectJSON(text: string): { project: Project; warnings: string[] } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('不是有效的 JSON 文件'); }
  const normalized = normalizeProject(raw);
  const issues = validateProject(normalized.project).filter((i) => i.level === 'error');
  if (issues.length) throw new Error(`工程校验失败：\n${issues.map((i) => i.message).join('\n')}`);
  return normalized;
}

export function serializeProject(project: Project): string {
  return JSON.stringify({ ...project, updatedAt: new Date().toISOString() }, null, 2);
}

export interface ProjectSnapshot {
  id: string;
  name: string;
  note: string;
  createdAt: string;
  project: Project;
}

export function loadSnapshots(): ProjectSnapshot[] {
  try {
    const raw = localStorage.getItem(SNAPSHOTS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

export function saveSnapshot(snapshot: ProjectSnapshot): ProjectSnapshot[] {
  const list = loadSnapshots().filter((s) => s.id !== snapshot.id);
  list.unshift(snapshot);
  const trimmed = list.slice(0, 12);
  try { localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(trimmed)); } catch { throw new Error('本地版本存储空间不足，请删除部分历史版本后重试'); }
  return trimmed;
}

export function deleteSnapshot(id: string): ProjectSnapshot[] {
  const list = loadSnapshots().filter((s) => s.id !== id);
  localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(list));
  return list;
}

export function summarizeProject(project: Project): { pages: number; widgets: number; variables: number; events: number; assets: number } {
  return {
    pages: project.pages.length,
    widgets: project.pages.reduce((n, p) => n + p.widgets.length, 0),
    variables: project.variables.length,
    events: project.pages.reduce((n, p) => n + p.widgets.reduce((m, w) => m + w.events.length, 0), 0),
    assets: project.assets.length,
  };
}

export interface RecentProject { name: string; savedAt: string; json: string }

export function loadRecent(): RecentProject[] {
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

export function pushRecent(project: Project): void {
  try {
    const list = loadRecent().filter((r) => r.name !== project.name);
    list.unshift({ name: project.name, savedAt: new Date().toISOString(), json: serializeProject(project) });
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 5)));
  } catch { /* 忽略空间不足 */ }
}

export function cloneProject(project: Project): Project {
  return structuredCloneSafe(project);
}
