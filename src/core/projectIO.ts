import { z } from 'zod';
import type { Flow, Project, Widget, WidgetType } from '../types';
import { cloneDefaultThemes, defaultUserCode, PALETTE, structuredCloneSafe } from './defaults';
import { cloneTokens, TOKEN_DEFS } from './theme';
import { validateFlows } from './flows';
import { tryParseExpr } from './expr';
import { isRotatableShape, sanitizeCustomShape, SHAPE_KINDS } from './shapes';
import { IMU_CHANNELS, sanitizeImuSim } from './imu';
import {
  flattenMenuEntries, hasMenuChildren, MAX_MENU_DEPTH, MAX_MENU_ENTRIES, menuEntryCount, menuMaxDepth, sanitizeMenuEntries,
} from './menu';

export const PROJECT_FILE_EXT = '.touchui.json';
export const AUTOSAVE_KEY = 'touchui.autosave.v1';
export const SNAPSHOTS_KEY = 'touchui.snapshots.v1';
export const RECENT_KEY = 'touchui.recent.v1';

const WIDGET_TYPES: WidgetType[] = ['label', 'button', 'image', 'switch', 'slider', 'bar', 'arc', 'led', 'value', 'dropdown', 'checkbox', 'panel', 'chart', 'textarea', 'keypad', 'table', 'calendar', 'qrcode', 'roller', 'list', 'shape', 'menu'];
const FLOW_NODE_TYPES = ['trigger', 'timer', 'condition', 'set_var', 'set_text', 'goto_page', 'call_c', 'log', 'delay'] as const;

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
  simMode: z.enum(['manual', 'sine', 'ramp', 'random', 'csv', 'expr']).default('manual'),
  simMin: z.number().default(0),
  simMax: z.number().default(100),
  simPeriod: z.number().default(10),
}).passthrough();

const AssetSchema = z.object({
  id: z.string(), name: z.string(), kind: z.enum(['image', 'font']), mime: z.string(), dataUrl: z.string(), size: z.number().default(0),
}).passthrough();

const ThemeSchema = z.object({
  id: z.string(),
  name: z.string().default('主题'),
  tokens: z.record(z.string()).default({}),
}).passthrough();

const FlowNodeSchema = z.object({
  id: z.string(),
  type: z.enum(FLOW_NODE_TYPES),
  name: z.string().default('节点'),
  x: z.number().default(0),
  y: z.number().default(0),
  config: z.record(z.unknown()).default({}),
}).passthrough();

const FlowEdgeSchema = z.object({
  id: z.string(),
  from: z.string(),
  port: z.enum(['out', 'true', 'false']).default('out'),
  to: z.string(),
}).passthrough();

const FlowSchema = z.object({
  id: z.string(),
  name: z.string().default('流程'),
  enabled: z.boolean().default(true),
  nodes: z.array(FlowNodeSchema).default([]),
  edges: z.array(FlowEdgeSchema).default([]),
}).passthrough();

const CommConnectionSchema = z.object({
  id: z.string(),
  name: z.string().default('连接'),
  protocol: z.enum(['modbus_rtu', 'modbus_tcp', 'uart', 'can']),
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
  themes: z.array(ThemeSchema).optional(),
  activeThemeId: z.string().optional(),
  flows: z.array(FlowSchema).optional(),
  comm: z.object({ connections: z.array(CommConnectionSchema).default([]) }).passthrough().optional(),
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
  const connIds = new Set<string>();

  if (!pageIds.has(project.startPageId)) issues.push({ level: 'error', message: `起始页面不存在：${project.startPageId}` });
  const connSeen = new Set<string>();
  for (const c of project.comm?.connections ?? []) {
    if (connSeen.has(c.id)) issues.push({ level: 'error', message: `通信连接 ID 重复：${c.id}` });
    connSeen.add(c.id);
    connIds.add(c.id);
    if ((c.protocol === 'modbus_rtu' || c.protocol === 'modbus_tcp') && (!Number.isInteger(c.slaveId ?? 1) || (c.slaveId ?? 1) < 1 || (c.slaveId ?? 1) > 247)) {
      issues.push({ level: 'warning', message: `通信连接「${c.name}」的从站地址应在 1~247 之间` });
    }
  }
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
    if (v.simMode === 'expr') {
      const parsedExpr = tryParseExpr(v.script ?? '');
      if (parsedExpr.error) issues.push({ level: 'warning', message: `变量 ${v.name} 的表达式脚本有误：${parsedExpr.error}` });
    }
    if (v.simMode === 'csv' && !(v.csv?.values?.length)) {
      issues.push({ level: 'warning', message: `变量 ${v.name} 选择了 CSV 回放模式但还没有回放数据` });
    }
    if (v.comm) {
      if (!connIds.has(v.comm.connectionId)) issues.push({ level: 'error', message: `变量 ${v.name} 的通信映射引用了不存在的连接` });
      if (!Number.isFinite(v.comm.address) || v.comm.address < 0 || v.comm.address > 65535) {
        issues.push({ level: 'error', message: `变量 ${v.name} 的寄存器地址必须在 0~65535 之间` });
      }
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

  // 设计令牌主题校验
  const themes = project.themes ?? [];
  const themeIds = new Set<string>();
  for (const t of themes) {
    if (themeIds.has(t.id)) issues.push({ level: 'error', message: `主题 ID 重复：${t.id}` });
    themeIds.add(t.id);
    for (const def of TOKEN_DEFS) {
      const hex = t.tokens?.[def.key];
      if (hex !== undefined && !/^#[0-9a-fA-F]{6}$/.test(hex)) {
        issues.push({ level: 'warning', message: `主题「${t.name}」的令牌 ${def.key} 不是 #RRGGBB 颜色：${hex}` });
      }
    }
  }
  if (themes.length && !themeIds.has(project.activeThemeId)) {
    issues.push({ level: 'error', message: `当前主题不存在：${project.activeThemeId}` });
  }
  if (themes.length) {
    const activeTheme = themes.find((t) => t.id === project.activeThemeId) ?? themes[0];
    const tokenKeys = new Set(Object.keys(activeTheme.tokens ?? {}));
    const checkColorRef = (value: string | undefined, where: string, field: string) => {
      if (typeof value === 'string' && value.startsWith('@') && value.length > 1 && !tokenKeys.has(value.slice(1))) {
        issues.push({ level: 'warning', message: `${where} 的 ${field} 引用了当前主题不存在的令牌 ${value}，导出时将回退为 #64748b` });
      }
    };
    for (const page of project.pages) {
      checkColorRef(page.background, `页面「${page.name}」`, '背景');
      for (const w of page.widgets) {
        const fields = ['bgColor', 'borderColor', 'shadowColor', 'textColor', 'color', 'trackColor', 'knobColor', 'offColor', 'keyColor', 'gridColor'] as const;
        for (const f of fields) checkColorRef(w[f] as string | undefined, `「${page.name} / ${w.name}」`, f);
      }
    }
  }

  // 自动布局与父子容器校验
  for (const page of project.pages) {
    const byId = new Map(page.widgets.map((w) => [w.id, w]));
    for (const w of page.widgets) {
      const where = `「${page.name} / ${w.name}」`;
      if (w.parentId) {
        const parent = byId.get(w.parentId);
        if (!parent) issues.push({ level: 'error', message: `${where} 所属的父容器不存在` });
        else if (parent.id === w.id) issues.push({ level: 'error', message: `${where} 不能以自己为父容器` });
        else if (parent.type !== 'panel') issues.push({ level: 'error', message: `${where} 的父容器不是面板控件` });
        else if (!parent.layout || parent.layout.type === 'none') {
          issues.push({ level: 'warning', message: `${where} 的父容器「${parent.name}」未启用自动布局，子控件将按绝对坐标生成` });
        }
      }
      if (w.type === 'panel' && w.layout && w.layout.type !== 'none') {
        const cols = Math.round(w.layout.columns ?? 1);
        if (cols < 1 || cols > 12) issues.push({ level: 'warning', message: `${where} 的网格列数应在 1~12 之间` });
        if ((w.layout.gap ?? 0) < 0 || (w.layout.padding ?? 0) < 0) issues.push({ level: 'warning', message: `${where} 的间距与内边距不能为负数` });
      }
      if (w.type === 'table') {
        const rows = w.rows ?? w.tableData?.length ?? 0;
        const cols = w.cols ?? w.tableData?.[0]?.length ?? 0;
        if (rows < 1 || rows > 64) issues.push({ level: 'warning', message: `${where} 的表格行数应在 1~64 之间` });
        if (cols < 1 || cols > 16) issues.push({ level: 'warning', message: `${where} 的表格列数应在 1~16 之间` });
      }
      if (w.type === 'shape') {
        const sk = w.shapeKind ?? 'star';
        if (!SHAPE_KINDS.includes(sk)) {
          issues.push({ level: 'error', message: `${where} 的图形种类非法：${String(sk)}` });
        } else {
          if (!isRotatableShape(sk) && Math.abs(w.shapeRotation ?? 0) > 0.01) {
            issues.push({ level: 'warning', message: `${where} 为矩形/圆角矩形，LVGL 8.3 不支持旋转，导出时将忽略旋转角度` });
          }
          if (sk === 'polygon') {
            const pts = w.shapePoints ?? [];
            if (pts.length < 3) issues.push({ level: 'warning', message: `${where} 的自定义多边形至少需要 3 个顶点` });
            else if (pts.length > 96) issues.push({ level: 'warning', message: `${where} 的多边形顶点过多（最多 96 个），导出时只取前 96 个` });
            for (const p of pts) {
              if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || p[0] < 0 || p[0] > 1 || p[1] < 0 || p[1] > 1) {
                issues.push({ level: 'warning', message: `${where} 的多边形顶点应位于 0~1 归一化范围内` });
                break;
              }
            }
          }
        }
        if (Math.abs(w.shapeRotation ?? 0) > 360) issues.push({ level: 'warning', message: `${where} 的旋转角度建议在 0~360 之间` });
      }
      if (w.type === 'menu') {
        const entries = w.menuEntries ?? [];
        const total = menuEntryCount(entries);
        if (total === 0) {
          issues.push({ level: 'warning', message: `${where} 的菜单没有任何条目` });
        } else if (total > MAX_MENU_ENTRIES) {
          issues.push({ level: 'warning', message: `${where} 的菜单条目过多（共 ${total} 项），导出时只保留前 ${MAX_MENU_ENTRIES} 项` });
        }
        const depth = menuMaxDepth(entries);
        if (depth > MAX_MENU_DEPTH) {
          issues.push({ level: 'warning', message: `${where} 的菜单嵌套过深（${depth} 级），导出时只保留前 ${MAX_MENU_DEPTH} 级` });
        }
        for (const fe of flattenMenuEntries(entries)) {
          const entry = fe.entry;
          const label = entry.label.trim() || '（未命名）';
          const at = `${where} 的菜单项「${label}」`;
          if (!entry.label.trim()) issues.push({ level: 'warning', message: `${at} 缺少名称` });
          if (hasMenuChildren(entry)) continue;
          if (entry.action === 'goto_page' && (!entry.pageId || !pageIds.has(entry.pageId))) {
            issues.push({ level: 'error', message: `${at} 跳转到不存在的页面` });
          }
          if (entry.action === 'set_var' && (!entry.variableId || !varIds.has(entry.variableId))) {
            issues.push({ level: 'error', message: `${at} 引用不存在的变量` });
          }
          if (entry.action === 'call_c' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(entry.functionName ?? '')) {
            issues.push({ level: 'error', message: `${at} 的 C 函数名非法：${entry.functionName ?? ''}` });
          }
        }
      }
      let cur = w.parentId ?? null;
      let guard = 0;
      const seen = new Set<string>([w.id]);
      while (cur && guard++ < 64) {
        if (seen.has(cur)) {
          issues.push({ level: 'error', message: `${where} 的父子容器关系形成循环` });
          break;
        }
        seen.add(cur);
        cur = byId.get(cur)?.parentId ?? null;
      }
    }
  }

  // 逻辑流程校验
  const flowIds = new Set<string>();
  for (const flow of project.flows ?? []) {
    if (flowIds.has(flow.id)) issues.push({ level: 'error', message: `流程 ID 重复：${flow.id}` });
    flowIds.add(flow.id);
    const nodeIds = new Set(flow.nodes.map((n) => n.id));
    for (const e of flow.edges) {
      if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) issues.push({ level: 'warning', message: `流程「${flow.name}」存在指向不存在节点的连线` });
    }
    if (new Set(flow.nodes.map((n) => n.id)).size !== flow.nodes.length) issues.push({ level: 'error', message: `流程「${flow.name}」存在重复节点 ID` });
  }
  for (const msg of validateFlows(project)) issues.push({ level: 'warning', message: msg });

  // 自定义图形库（扩展）校验
  const customShapeIds = new Set<string>();
  for (const cs of project.customShapes ?? []) {
    if (customShapeIds.has(cs.id)) issues.push({ level: 'error', message: `自定义图形 ID 重复：${cs.id}` });
    customShapeIds.add(cs.id);
    if (!Array.isArray(cs.points) || cs.points.length < 2) issues.push({ level: 'warning', message: `自定义图形「${cs.name}」至少需要 2 个顶点` });
  }

  // 3D 姿态 / 陀螺仪模拟映射校验（仅仿真配置，映射失效只告警）
  const imu = project.imuSim;
  if (imu) {
    for (const ch of IMU_CHANNELS) {
      const vid = imu[ch.configField];
      if (typeof vid === 'string' && vid && !varIds.has(vid)) {
        issues.push({ level: 'warning', message: `3D 姿态模拟的「${ch.label}」通道映射了不存在的变量` });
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
    widgets: p.widgets.map((w) => {
      const norm = { ...WIDGET_DEFAULTS, ...w } as Widget;
      if (norm.type === 'menu') {
        norm.menuTitle = typeof norm.menuTitle === 'string' ? norm.menuTitle : '';
        norm.menuRootBack = !!norm.menuRootBack;
        norm.menuEntries = sanitizeMenuEntries(norm.menuEntries);
      }
      return norm;
    }),
  }));
  const startPageId = parsed.startPageId && pages.some((p) => p.id === parsed.startPageId) ? parsed.startPageId : pages[0].id;
  if (parsed.startPageId && startPageId !== parsed.startPageId) warnings.push('起始页面不存在，已改为第一个页面。');
  const userCode = parsed.userCode ?? defaultUserCode(parsed.name);
  const themes = parsed.themes && parsed.themes.length
    ? parsed.themes.map((t, i) => ({ id: t.id || `theme-${i + 1}`, name: t.name || `主题 ${i + 1}`, tokens: cloneTokens(t.tokens as Record<string, string>) }))
    : cloneDefaultThemes();
  if (!parsed.themes || !parsed.themes.length) {
    warnings.push('工程未包含设计令牌主题，已补齐默认主题（深色工业 / 浅色车间 / 高对比度）。');
  }
  const activeThemeId = parsed.activeThemeId && themes.some((t) => t.id === parsed.activeThemeId) ? parsed.activeThemeId : themes[0].id;
  if (parsed.activeThemeId && activeThemeId !== parsed.activeThemeId) warnings.push('当前主题不存在，已切换为第一个主题。');
  const flows = ((parsed.flows ?? []) as unknown as Flow[]).map((f) => ({
    id: f.id,
    name: f.name || '流程',
    enabled: f.enabled !== false,
    nodes: (f.nodes ?? []).map((n) => ({ ...n, config: n.config ?? {} })),
    edges: (f.edges ?? []).map((e) => ({ ...e, port: (e.port === 'true' || e.port === 'false' ? e.port : 'out') as Flow['edges'][number]['port'] })),
  }));
  const comm = { connections: ((parsed.comm?.connections ?? []) as unknown as Project['comm']['connections']).map((c) => ({ ...c })) };
  const rawCustomShapes = (parsed as { customShapes?: unknown }).customShapes;
  const customShapes = Array.isArray(rawCustomShapes)
    ? rawCustomShapes
      .filter((s): s is { id: string } => !!s && typeof s === 'object' && typeof (s as { id?: unknown }).id === 'string')
      .map((s) => sanitizeCustomShape(s as { id: string } & Record<string, unknown>))
    : [];
  const imuSim = sanitizeImuSim((parsed as { imuSim?: unknown }).imuSim);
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
    themes,
    activeThemeId,
    flows,
    comm,
    customShapes,
    imuSim,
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
