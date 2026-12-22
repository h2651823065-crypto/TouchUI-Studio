import type { Project } from '../types';
import { normalizeProject, validateProject } from './projectIO';

export const AI_CONFIG_KEY = 'touchui.ai.v1';

export interface AiProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export const AI_PRESETS: Array<{ id: string; label: string; baseUrl: string; model: string }> = [
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'qwen', label: '通义千问（兼容模式）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { id: 'moonshot', label: 'Moonshot（Kimi）', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { id: 'custom', label: '自定义 OpenAI 兼容接口', baseUrl: '', model: '' },
];

export const DEFAULT_AI_CONFIG: AiProviderConfig = {
  baseUrl: AI_PRESETS[0].baseUrl,
  apiKey: '',
  model: AI_PRESETS[0].model,
  timeoutMs: 90000,
};

export function loadAiConfig(): AiProviderConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_AI_CONFIG };
    const obj = JSON.parse(raw) as Partial<AiProviderConfig>;
    return {
      baseUrl: typeof obj.baseUrl === 'string' ? obj.baseUrl : DEFAULT_AI_CONFIG.baseUrl,
      apiKey: typeof obj.apiKey === 'string' ? obj.apiKey : '',
      model: typeof obj.model === 'string' ? obj.model : DEFAULT_AI_CONFIG.model,
      timeoutMs: typeof obj.timeoutMs === 'number' && obj.timeoutMs > 0 ? obj.timeoutMs : DEFAULT_AI_CONFIG.timeoutMs,
    };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export function saveAiConfig(cfg: AiProviderConfig): AiProviderConfig {
  const clean: AiProviderConfig = {
    baseUrl: cfg.baseUrl.trim().replace(/\/+$/, ''),
    apiKey: cfg.apiKey.trim(),
    model: cfg.model.trim(),
    timeoutMs: cfg.timeoutMs && cfg.timeoutMs > 0 ? cfg.timeoutMs : DEFAULT_AI_CONFIG.timeoutMs,
  };
  try {
    localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(clean));
  } catch {
    throw new Error('无法写入浏览器本地存储（localStorage 不可用）');
  }
  return clean;
}

export function clearAiConfig(): void {
  try { localStorage.removeItem(AI_CONFIG_KEY); } catch { /* ignore */ }
}

export function isAiConfigured(cfg: AiProviderConfig): boolean {
  return !!(cfg.baseUrl && cfg.apiKey && cfg.model);
}

function chatEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ChatResult {
  content: string;
  elapsedMs: number;
  model?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

/** 调用 OpenAI 兼容的 /chat/completions 接口（真实网络请求，不伪造结果） */
export async function chatCompletion(cfg: AiProviderConfig, messages: AiMessage[], opts: ChatOptions = {}): Promise<ChatResult> {
  if (!cfg.baseUrl || !/^https?:\/\//i.test(cfg.baseUrl.trim())) throw new Error('请先填写有效的 Base URL（以 http:// 或 https:// 开头）');
  if (!cfg.apiKey.trim()) throw new Error('请先填写 API Key');
  if (!cfg.model.trim()) throw new Error('请先填写模型名称');
  const timeoutMs = opts.timeoutMs ?? cfg.timeoutMs ?? DEFAULT_AI_CONFIG.timeoutMs ?? 90000;
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  const onAbort = () => ctrl.abort();
  if (opts.signal) {
    if (opts.signal.aborted) ctrl.abort();
    else opts.signal.addEventListener('abort', onAbort);
  }
  const started = Date.now();
  try {
    let res: Response;
    try {
      res = await fetch(chatEndpoint(cfg.baseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: cfg.model.trim(),
          messages,
          temperature: opts.temperature ?? 0.2,
          ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
          stream: false,
        }),
        signal: ctrl.signal,
      });
    } catch (err) {
      if (timedOut) throw new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒）：${chatEndpoint(cfg.baseUrl)}`);
      if ((err as Error).name === 'AbortError') throw new Error('请求已取消');
      throw new Error(`网络请求失败：${(err as Error).message}。请检查 Base URL 是否正确、网络是否可达，以及该服务是否允许浏览器跨域（CORS）调用。`);
    }
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON 响应 */ }
    if (!res.ok) {
      const anyData = data as { error?: { message?: string }; message?: string } | null;
      const msg = anyData?.error?.message || anyData?.message || (text ? text.slice(0, 400) : res.statusText);
      throw new Error(`接口返回错误（HTTP ${res.status}）：${msg}`);
    }
    const obj = data as {
      choices?: Array<{ message?: { content?: unknown } }>;
      model?: string;
      usage?: ChatResult['usage'];
    } | null;
    const rawContent = obj?.choices?.[0]?.message?.content;
    let content = '';
    if (typeof rawContent === 'string') content = rawContent;
    else if (Array.isArray(rawContent)) {
      content = rawContent.map((p) => (p && typeof p === 'object' && 'text' in p ? String((p as { text?: string }).text ?? '') : '')).join('');
    }
    if (!content.trim()) throw new Error('接口返回成功但内容为空（可能模型不支持该接口或返回格式不兼容）');
    return { content, elapsedMs: Date.now() - started, model: obj?.model, usage: obj?.usage };
  } finally {
    clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
  }
}

/** 从模型回复中提取第一个 JSON 对象（支持 ```json 代码块 / 前后带解释文字） */
export function extractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  try { return JSON.parse(trimmed); } catch { /* continue */ }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fence) {
    try { return JSON.parse(fence[1].trim()); } catch { /* continue */ }
  }
  const start = trimmed.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const candidate = trimmed.slice(start, i + 1);
        try { return JSON.parse(candidate); } catch { return null; }
      }
    }
  }
  return null;
}

/** 给 AI 的工程快照：去掉资产二进制与用户 C 代码（应用结果时会自动保留原值） */
export function projectForAi(project: Project): Record<string, unknown> {
  const { assets: _assets, userCode: _userCode, ...rest } = project;
  return { ...rest, __note: 'assets 与 userCode 不会发送给 AI，应用 AI 结果时会自动保留当前工程的原始 assets 与 userCode' };
}

const PROJECT_SYSTEM_PROMPT = `你是 TouchUI Studio（嵌入式触摸屏 HMI 可视化设计工具，导出 LVGL 8.3 C 代码）的工程助手。
用户会给出修改指令和当前工程 JSON。你只输出修改后的完整工程 JSON（单个 JSON 对象），不要输出 markdown 代码块、解释或多余文字。

工程 JSON 结构（schemaVersion=1）：
- name: string
- screen: { preset: "800x480"|"480x272"|"custom", baseWidth, baseHeight, orientation: "landscape"|"portrait", colorFormat: "RGB565" }
- startPageId: 起始页面 id
- pages: 页面数组，每个页面 { id, name, background, widgets: Widget[] }
- variables: 变量数组 { id, name(C 标识符，唯一), type: "int"|"float"|"bool"|"string", initial, unit?, description?, simMode: "manual"|"sine"|"ramp"|"random"|"csv"|"expr", simMin, simMax, simPeriod, script?(expr 时 f(t) 表达式), csv?: { intervalMs, loop, values: number[] }, comm?: { connectionId, register: "holding"|"input"|"coil"|"discrete", address, scale?, offset? } }
- themes: [{ id, name, tokens: { page, panel, surface, text, muted, primary, success, warning, danger, border, track: "#RRGGBB" } }], activeThemeId
- comm: { connections: [{ id, name, protocol: "modbus_rtu"|"modbus_tcp"|"uart"|"can", slaveId?, baudRate?, dataBits?, parity?, stopBits?, host?, port?, canBitrate? }] }
- flows: [{ id, name, enabled, nodes: [{ id, type, name, x, y, config }], edges: [{ id, from, port: "out"|"true"|"false", to }] }]
- assets: []（不要修改；应用时会自动保留原 assets）
- userCode: { c, h }（不要修改；应用时会自动保留原 userCode）

Widget 字段（通用）：id(唯一), type, name, x, y, w, h, visible, opacity, bgColor, bgOpacity, borderColor, borderWidth, radius, shadowEnabled, textColor, fontSize, fontFamily:"default", textAlign, text, color, binding:{ variableId, mode:"twoWay"|"readOnly" }|null, events:[{ id, trigger:"click"|"longpress"|"press"|"release"|"value_changed", actions: Action[] }], parentId(所属自动布局面板 id 或 null), layout?(仅 panel)。
颜色可写 "#RRGGBB" 或令牌引用 "@primary"/"@panel"/"@text"/"@surface"/"@page"/"@muted"/"@success"/"@warning"/"@danger"/"@border"/"@track"。
Widget type 及专属字段：
- label/button: text, fontSize, textColor, bgColor, radius; button 常用于点击事件
- value: value, decimals, unit, fontSize（数值显示，常绑定数值变量）
- panel: 可设 layout: { type:"flex"|"grid", direction:"row"|"column", gap, padding, columns, justify:"start"|"center"|"end"|"spaceBetween", align:"start"|"center"|"end" }；启用布局后子控件设 parentId=该面板 id，子控件坐标由布局计算（LVGL 端使用 Flex/Grid）
- switch/checkbox: checked, color, trackColor, knobColor（绑定 bool 变量）
- slider/bar/arc: min, max, step, value, color, trackColor, knobColor；arc 常设 showValue:false 并叠加 value
- led: on, color, offColor, pulse
- chart: chartPoints: number[], chartMin, chartMax, color, gridColor, showPoints
- textarea: text, placeholder, maxLength
- keypad: targetId(指向 textarea 的 id)
- dropdown/roller/list: options: string[], selectedIndex（roller 可绑定 int 变量）
- table: rows, cols, tableData: string[][]（行优先）
- calendar: selectedDate "YYYY-MM-DD", color
- qrcode: text, bgColor "#ffffff", textColor "#0f172a"
- menu: menuTitle(根页面标题), menuRootBack(bool，根页面是否显示返回按钮), menuEntries: [{ id(唯一), label, action: "none"|"goto_page"|"go_back"|"set_var"|"call_c", pageId?, variableId?, value?, functionName?, children?: MenuEntry[] }]（多级菜单，含非空 children 的条目为子菜单节点并自动忽略 action；叶子条目执行 action；最多 6 级 / 64 项）
事件 Action：{type:"goto_page", pageId} | {type:"go_back"} | {type:"set_text", targetId, text} | {type:"set_color", targetId, colorProp:"bg"|"text"|"border"|"color", color} | {type:"set_visible", targetId, visible} | {type:"set_var", variableId, value} | {type:"add_var", variableId, delta} | {type:"call_c", functionName}
流程节点 config（按 type）：
- trigger: { widgetId, trigger }
- timer: { periodMs }（>=10）
- condition: { variableId, op: "=="|"!="|">"|">="|"<"|"<=", value }
- set_var: { variableId, op: "="|"+="|"-="|"*="|"/=", value }
- set_text: { targetWidgetId, text }
- goto_page: { pageId }
- call_c: { functionName }
- log: { message }
- delay: { delayMs }
流程边 edges 从节点输出端口出发：普通节点端口 "out"，condition 节点端口 "true"/"false"；每个 from+port 只能有一条边，不能自连。

要求：
1. 保留当前工程中与指令无关的页面、控件、变量、主题、流程与连接，不要无故删除。
2. 所有 id 唯一；新建控件坐标必须在屏幕范围内且尽量不重叠；页面背景与控件颜色优先使用 "@令牌" 引用。
3. 若指令涉及中文界面文字，提示：默认字体为 ASCII，中文需导入中文字体；因此界面显示文字尽量用简短英文/数字，控件 name 可用中文。
4. 如果指令不明确，做合理的最小实现。
5. 只输出 JSON。`;

const USERCODE_SYSTEM_PROMPT = `你是嵌入式 C 工程师，为 TouchUI Studio 导出的 LVGL 8.3 工程编写 ui_user.c / ui_user.h 用户代码。
用户会给出指令与当前工程摘要（事件中的 call_c 函数、流程中的 call_c 节点、页面与变量）。
你只输出一个 JSON 对象：{"c": "ui_user.c 的完整内容", "h": "ui_user.h 的完整内容"}，不要输出 markdown 代码块或解释。

约束：
- 所有被事件或流程调用的用户函数签名统一为 void FuncName(void)，不要改动函数名。
- ui_user.c 必须包含 void ui_user_init(void) 定义，并 #include "ui_user.h"；可 #include "ui.h"、"ui_theme.h"、"port/ui_port.h"、"ui_variables.h"、"ui_flows.h"、"ui_comm.h"。
- 不要重定义 ui_* 前缀的生成器保留符号（ui_init、ui_nav_to_page、ui_bindings_sync、ui_var_* 等）。
- 涉及真实硬件（GPIO/PWM/ADC/UART 等）时，用注释标注 // TODO: 按实际板卡实现，可调用 port/ui_port.h 中已有接口；不要虚构不存在的 HAL 头文件或函数，若不确定就用注释说明。
- 中文字符串可写入 ui_port_log。
- 代码需能被 C99 编译器（GCC / ARM GCC）编译，避免使用未定义的外部符号（除 ui_* 生成函数与 ui_port_* 端口函数外）。`;

export function buildProjectGenMessages(instruction: string, project: Project): AiMessage[] {
  return [
    { role: 'system', content: PROJECT_SYSTEM_PROMPT },
    { role: 'user', content: `修改指令：${instruction}\n\n当前工程 JSON：\n${JSON.stringify(projectForAi(project), null, 2)}` },
  ];
}

/** 工程摘要：供用户代码 / 解释问题使用，避免传输完整页面细节 */
export function projectSummaryForAi(project: Project): string {
  const lines: string[] = [];
  lines.push(`工程名：${project.name}；屏幕：${project.screen.baseWidth}x${project.screen.baseHeight} ${project.screen.orientation}`);
  lines.push(`页面：${project.pages.map((p) => `${p.name}(${p.id})`).join('、')}`);
  const callFns = new Set<string>();
  for (const p of project.pages) {
    for (const w of p.widgets) {
      for (const ev of w.events) {
        for (const a of ev.actions) {
          if (a.type === 'call_c') callFns.add(a.functionName);
        }
      }
    }
  }
  lines.push(`事件中调用的 C 函数：${callFns.size ? [...callFns].join(', ') : '（无）'}`);
  const flowFns = new Set<string>();
  const flowDesc: string[] = [];
  for (const f of project.flows ?? []) {
    flowDesc.push(`流程「${f.name}」${f.enabled ? '' : '（已禁用）'}：${f.nodes.map((n) => `${n.type}[${n.name}]${n.type === 'call_c' ? `(${n.config.functionName ?? ''})` : ''}`).join(' -> ')}`);
    for (const n of f.nodes) if (n.type === 'call_c' && n.config.functionName) flowFns.add(n.config.functionName);
  }
  lines.push(`流程中调用的 C 函数：${flowFns.size ? [...flowFns].join(', ') : '（无）'}`);
  lines.push(`流程：${flowDesc.length ? flowDesc.join('\n') : '（无）'}`);
  lines.push(`变量：${project.variables.map((v) => `${v.name}:${v.type}${v.unit ? `(${v.unit})` : ''}`).join(', ') || '（无）'}`);
  lines.push(`主题：${(project.themes ?? []).map((t) => t.name).join(', ')}；当前=${project.activeThemeId}`);
  lines.push(`通信连接：${(project.comm?.connections ?? []).map((c) => `${c.name}(${c.protocol})`).join(', ') || '（无）'}`);
  lines.push(`当前用户代码（ui_user.h）：\n${project.userCode.h}\n当前用户代码（ui_user.c）：\n${project.userCode.c}`);
  return lines.join('\n');
}

export function buildUserCodeMessages(instruction: string, project: Project): AiMessage[] {
  return [
    { role: 'system', content: USERCODE_SYSTEM_PROMPT },
    { role: 'user', content: `指令：${instruction}\n\n当前工程摘要：\n${projectSummaryForAi(project)}` },
  ];
}

export function buildExplainMessages(project: Project): AiMessage[] {
  const issues = validateProject(project);
  const issueText = issues.length ? issues.map((i, n) => `${n + 1}. [${i.level === 'error' ? '错误' : '提示'}] ${i.message}`).join('\n') : '（当前没有校验问题）';
  return [
    {
      role: 'system',
      content: '你是 TouchUI Studio（导出 LVGL 8.3 C 代码）的工程诊断助手。根据工程摘要与校验结果，用简体中文给出简洁、可执行的排查与修复建议。不要编造工程中不存在的内容。',
    },
    { role: 'user', content: `工程摘要：\n${projectSummaryForAi(project)}\n\n校验结果：\n${issueText}\n\n请解释这些问题的影响、可能原因与修复步骤。` },
  ];
}

export interface ApplyAiProjectResult {
  project: Project | null;
  errors: string[];
  warnings: string[];
  summary: string;
}

/** 解析并校验 AI 返回的工程 JSON；成功时返回可直接加载的新工程 */
export function applyAiProjectJson(text: string, current: Project): ApplyAiProjectResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const parsed = extractJsonObject(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { project: null, errors: ['AI 回复中没有找到有效的 JSON 对象（要求输出完整工程 JSON）'], warnings, summary: '' };
  }
  const obj = { ...(parsed as Record<string, unknown>) };
  if (!Array.isArray(obj.pages) || obj.pages.length === 0) {
    return { project: null, errors: ['AI 返回的 JSON 缺少非空 pages 数组'], warnings, summary: '' };
  }
  if (obj.screen === undefined) obj.screen = current.screen;
  if (typeof obj.name !== 'string' || !obj.name.trim()) obj.name = current.name;
  if (obj.variables === undefined) obj.variables = current.variables;
  if (obj.themes === undefined) { obj.themes = current.themes; obj.activeThemeId = obj.activeThemeId ?? current.activeThemeId; }
  if (obj.activeThemeId === undefined) obj.activeThemeId = current.activeThemeId;
  if (obj.flows === undefined) obj.flows = current.flows;
  if (obj.comm === undefined) obj.comm = current.comm;
  obj.assets = current.assets;
  obj.userCode = current.userCode;
  let project: Project;
  try {
    const norm = normalizeProject(obj);
    project = norm.project;
    warnings.push(...norm.warnings);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { project: null, errors: [`工程结构不符合 schema：${msg.slice(0, 1200)}`], warnings, summary: '' };
  }
  const issues = validateProject(project);
  const errs = issues.filter((i) => i.level === 'error');
  warnings.push(...issues.filter((i) => i.level === 'warning').map((i) => i.message));
  if (errs.length) {
    return { project: null, errors: errs.map((e) => e.message), warnings, summary: '' };
  }
  const countW = (p: Project) => p.pages.reduce((n, pg) => n + pg.widgets.length, 0);
  const summary = [
    `页面 ${current.pages.length} → ${project.pages.length}`,
    `控件 ${countW(current)} → ${countW(project)}`,
    `变量 ${current.variables.length} → ${project.variables.length}`,
    `流程 ${(current.flows ?? []).length} → ${(project.flows ?? []).length}`,
    `连接 ${(current.comm?.connections ?? []).length} → ${(project.comm?.connections ?? []).length}`,
  ].join('；');
  return { project, errors: [], warnings, summary };
}

export interface ApplyUserCodeResult {
  c: string;
  h: string;
  errors: string[];
}

/** 解析 AI 返回的 ui_user.c / ui_user.h JSON 并做基础检查 */
export function parseAiUserCode(text: string): ApplyUserCodeResult {
  const errors: string[] = [];
  const parsed = extractJsonObject(text);
  if (!parsed || typeof parsed !== 'object') {
    return { c: '', h: '', errors: ['AI 回复中没有找到 JSON 对象（要求 {"c": "...", "h": "..."}）'] };
  }
  const obj = parsed as Record<string, unknown>;
  const c = typeof obj.c === 'string' ? obj.c : typeof obj.ui_user_c === 'string' ? (obj.ui_user_c as string) : '';
  const h = typeof obj.h === 'string' ? obj.h : typeof obj.ui_user_h === 'string' ? (obj.ui_user_h as string) : '';
  if (!c.trim() || !h.trim()) errors.push('AI 返回的 JSON 缺少 c 或 h 字段（需同时提供 ui_user.c 与 ui_user.h 内容）');
  else {
    if (!/void\s+ui_user_init\s*\(\s*(void)?\s*\)/.test(c)) errors.push('ui_user.c 中缺少 void ui_user_init(void) 定义（生成的 ui.c 会在 ui_init() 中调用它）');
    if (!/#\s*include\s*["<]ui_user\.h[">]/.test(c)) errors.push('ui_user.c 中没有 #include "ui_user.h"');
  }
  return { c, h, errors };
}
