import type { Asset, Flow, Project, Widget, WidgetEvent, WidgetType } from '../../types';
import { screenDims } from '../defaults';
import { computePageLayout } from '../layout';
import { resolveProjectColors } from '../theme';
import { flattenMenuEntries, hasMenuChildren, menuEntryAction } from '../menu';
import { sanitizeIdent, uniqueIdent } from './util';

export interface PageGen {
  page: Project['pages'][number];
  index: number;
  key: string; // p1
  enumName: string; // UI_PAGE_P1
  funcName: string; // ui_screen_p1_create
  fileName: string; // screens/screen_p1.c
}

export interface WidgetGen {
  widget: Widget;
  page: PageGen;
  index: number;
  uid: string; // pagekey_index_type
  cName: string; // ui_w_p1_0_panel
  labelCName?: string; // button child label
  valueLabelCName?: string; // arc child label
}

export interface VarGen {
  variable: Project['variables'][number];
  cName: string; // ui_var_speed
  setterName: string; // ui_var_speed_set
  argType: string;
  cType: string;
}

export interface FontUse {
  assetId: string;
  fontSize: number;
  symbol: string; // ui_font_asset_16
  fileName: string; // fonts/ui_font_asset_16.c
  asset: Asset;
}

export interface FlowGen {
  flow: Flow;
  index: number;
  key: string; // f1 / flow_xxx
  startName: string; // ui_flow_<key>_start
  nodeFn: Map<string, string>; // nodeId -> static function name
}

/** 自动布局容器子控件的生成信息 */
export interface LayoutParentInfo {
  parent: WidgetGen;
  mode: 'flex' | 'grid';
  col: number;
  row: number;
}

export interface GenContext {
  project: Project;
  width: number;
  height: number;
  pages: PageGen[];
  widgets: WidgetGen[];
  widgetById: Map<string, WidgetGen>;
  vars: VarGen[];
  varById: Map<string, VarGen>;
  fonts: FontUse[];
  fontByKey: Map<string, FontUse>;
  imageSymbols: Map<string, string>;
  eventIds: Map<string, number>; // `${widgetId}:${eventId}` -> numeric id
  /** 菜单动作条目事件：`${widgetId}:${entryId}` -> numeric id（在 ui_events.c 中复用动作分发） */
  menuEventIds: Map<string, number>;
  pageById: Map<string, PageGen>;
  fontAssetKey(assetId: string): string;
  /** 自动布局子控件 -> 所属布局容器 */
  layoutParent: Map<string, LayoutParentInfo>;
  /** 逻辑流程生成信息 */
  flows: FlowGen[];
  /** `${widgetId}:${trigger}` -> 需要在该事件触发时启动的流程节点函数名 */
  flowStartByTrigger: Map<string, string[]>;
  /** 仅由流程触发、但控件本身没有同类型事件时补挂的事件绑定：widgetId -> [{ trigger, id }] */
  flowEventBindings: Map<string, Array<{ trigger: WidgetEvent['trigger']; id: number }>>;
  /** 流程 key（原始 flow id）-> FlowGen */
  flowById: Map<string, FlowGen>;
}

export const TEXT_WIDGET_TYPES: WidgetType[] = ['label', 'button', 'value', 'dropdown', 'checkbox', 'textarea', 'keypad', 'table', 'calendar', 'roller', 'list', 'menu'];

export function widgetUsesFont(w: Widget): boolean {
  if (w.type === 'arc') return !!w.showValue;
  if (w.type === 'qrcode') return false;
  if (w.type === 'shape') return false;
  return TEXT_WIDGET_TYPES.includes(w.type);
}

export function widgetFontSize(w: Widget): number {
  return Math.max(6, Math.min(128, Math.round(w.fontSize || 16)));
}

export function fontSymbolFor(assetId: string, size: number): string {
  return `ui_font_${sanitizeIdent(assetId, 'font')}_${size}`;
}

export function buildContext(sourceProject: Project): GenContext {
  // 颜色字段中的 "@token" 令牌引用在此解析为当前主题的十六进制颜色，后续生成器只处理 #RRGGBB
  const project = resolveProjectColors(sourceProject);
  const dims = screenDims(project.screen);
  const usedPageKeys = new Set<string>();
  const pages: PageGen[] = project.pages.map((page, index) => {
    const base = sanitizeIdent(page.name, `p${index + 1}`);
    const fallback = /^p\d+$/.test(base) ? base : (base.toLowerCase().startsWith('page') ? base.toLowerCase() : `p_${base.toLowerCase()}`);
    const key = uniqueIdent(fallback, usedPageKeys);
    return {
      page, index, key,
      enumName: `UI_PAGE_${key.toUpperCase()}`,
      funcName: `ui_screen_${key}_create`,
      fileName: `screens/screen_${key}.c`,
    };
  });

  const usedNames = new Set<string>();
  const widgets: WidgetGen[] = [];
  const widgetById = new Map<string, WidgetGen>();
  for (const pg of pages) {
    pg.page.widgets.forEach((w, index) => {
      const uid = `${pg.key}_${index}_${w.type}`;
      const cName = uniqueIdent(`ui_w_${uid}`, usedNames);
      const wg: WidgetGen = { widget: w, page: pg, index, uid, cName };
      if (w.type === 'button') wg.labelCName = uniqueIdent(`${cName}_lbl`, usedNames);
      if (w.type === 'arc' && w.showValue) wg.valueLabelCName = uniqueIdent(`${cName}_val`, usedNames);
      widgets.push(wg);
      widgetById.set(w.id, wg);
    });
  }

  // 自动布局：计算每个页面中哪些控件由父容器管理，以及它们在 Grid 中的单元格
  const layoutParent = new Map<string, LayoutParentInfo>();
  for (const pg of pages) {
    const layout = computePageLayout(pg.page);
    for (const [childId, parentId] of layout.parentOf) {
      const parentWg = widgetById.get(parentId);
      const childWg = widgetById.get(childId);
      const parentWidget = parentWg?.widget;
      if (!parentWg || !childWg || !parentWidget || !parentWidget.layout) continue;
      const cell = layout.cells.get(childId);
      layoutParent.set(childId, {
        parent: parentWg,
        mode: parentWidget.layout.type === 'grid' ? 'grid' : 'flex',
        col: cell?.col ?? 0,
        row: cell?.row ?? 0,
      });
    }
  }

  const usedVarNames = new Set<string>();
  const vars: VarGen[] = project.variables.map((v) => {
    const ident = uniqueIdent(sanitizeIdent(v.name, 'var'), usedVarNames);
    return {
      variable: v,
      cName: `ui_var_${ident}`,
      setterName: `ui_var_${ident}_set`,
      argType: v.type === 'int' ? 'int32_t' : v.type === 'float' ? 'float' : v.type === 'bool' ? 'bool' : 'const char *',
      cType: v.type === 'int' ? 'int32_t' : v.type === 'float' ? 'float' : v.type === 'bool' ? 'bool' : `char`,
    };
  });
  const varById = new Map(vars.map((v) => [v.variable.id, v]));
  const pageById = new Map(pages.map((p) => [p.page.id, p]));

  const fonts: FontUse[] = [];
  const fontByKey = new Map<string, FontUse>();
  const assetIds = new Set(project.assets.filter((a) => a.kind === 'font').map((a) => a.id));
  for (const wg of widgets) {
    const w = wg.widget;
    if (!widgetUsesFont(w)) continue;
    if (w.fontFamily === 'default' || !assetIds.has(w.fontFamily)) continue;
    const size = widgetFontSize(w);
    const key = `${w.fontFamily}:${size}`;
    if (fontByKey.has(key)) continue;
    const asset = project.assets.find((a) => a.id === w.fontFamily)!;
    const use: FontUse = {
      assetId: w.fontFamily, fontSize: size, symbol: fontSymbolFor(w.fontFamily, size),
      fileName: `fonts/${fontSymbolFor(w.fontFamily, size)}.c`, asset,
    };
    fonts.push(use);
    fontByKey.set(key, use);
  }

  const imageSymbols = new Map<string, string>();
  for (const a of project.assets) {
    if (a.kind === 'image') imageSymbols.set(a.id, `ui_img_${sanitizeIdent(a.id, 'image')}`);
  }

  // 逻辑流程：按工程中的顺序生成确定性 key 与节点函数名
  const usedFlowKeys = new Set<string>();
  const flowNodeFnSeq: string[] = [];
  const flows: FlowGen[] = (project.flows ?? []).map((flow, index) => {
    const base = sanitizeIdent(flow.name, `f${index + 1}`).toLowerCase();
    const key = uniqueIdent(/^f\d+$/.test(base) ? base : `f_${base}`, usedFlowKeys);
    const nodeFn = new Map<string, string>();
    flow.nodes.forEach((node, ni) => nodeFn.set(node.id, `ui_flow_${key}_n${ni + 1}_${node.type}`));
    void flowNodeFnSeq;
    return { flow, index, key, startName: `ui_flow_${key}_start`, nodeFn };
  });
  const flowById = new Map(flows.map((f) => [f.flow.id, f]));
  // 控件事件触发时直接调用对应「触发节点」的 C 函数（该函数只负责执行其下游节点）
  const flowStartByTrigger = new Map<string, string[]>();
  for (const fg of flows) {
    if (!fg.flow.enabled) continue;
    for (const node of fg.flow.nodes) {
      if (node.type !== 'trigger' || !node.config.widgetId) continue;
      const key = `${node.config.widgetId}:${node.config.trigger || 'click'}`;
      const fn = fg.nodeFn.get(node.id);
      if (!fn) continue;
      const list = flowStartByTrigger.get(key) ?? [];
      if (!list.includes(fn)) list.push(fn);
      flowStartByTrigger.set(key, list);
    }
  }

  const eventIds = new Map<string, number>();
  let evtSeq = 0;
  for (const wg of widgets) {
    for (const ev of wg.widget.events) {
      const hasFlowTrigger = flowStartByTrigger.has(`${wg.widget.id}:${ev.trigger}`);
      if (ev.actions.length > 0 || hasFlowTrigger) eventIds.set(`${wg.widget.id}:${ev.id}`, ++evtSeq);
    }
  }
  // 流程触发节点引用了某控件，但该控件没有同类型的显式事件：补一条仅执行流程的事件绑定
  const flowEventBindings = new Map<string, Array<{ trigger: WidgetEvent['trigger']; id: number }>>();
  for (const [key, fns] of flowStartByTrigger) {
    if (!fns.length) continue;
    const sep = key.lastIndexOf(':');
    const wid = key.slice(0, sep);
    const trig = key.slice(sep + 1) as WidgetEvent['trigger'];
    const wg = widgetById.get(wid);
    if (!wg) continue;
    if (wg.widget.events.some((ev) => ev.trigger === trig && eventIds.has(`${wid}:${ev.id}`))) continue;
    const list = flowEventBindings.get(wid) ?? [];
    if (list.some((x) => x.trigger === trig)) continue;
    list.push({ trigger: trig, id: ++evtSeq });
    flowEventBindings.set(wid, list);
  }

  // 菜单叶子动作条目：复用 ui_events.c 的动作分发（每个动作条目分配一个事件 id）
  const menuEventIds = new Map<string, number>();
  for (const wg of widgets) {
    if (wg.widget.type !== 'menu') continue;
    for (const fe of flattenMenuEntries(wg.widget.menuEntries ?? [])) {
      if (hasMenuChildren(fe.entry)) continue;
      if (!menuEntryAction(fe.entry)) continue;
      menuEventIds.set(`${wg.widget.id}:${fe.entry.id}`, ++evtSeq);
    }
  }

  return {
    project, width: dims.width, height: dims.height, pages, widgets, widgetById, vars, varById, fonts, fontByKey, imageSymbols, eventIds, menuEventIds, pageById,
    fontAssetKey(assetId: string) { return sanitizeIdent(assetId, 'font'); },
    layoutParent, flows, flowStartByTrigger, flowEventBindings, flowById,
  };
}

/** 收集每个字体资源全部实际用到的字符（用于按需裁剪子集） */
export function collectFontChars(project: Project, assetId: string): string[] {
  const chars = new Set<string>();
  for (const ch of ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~') chars.add(ch);
  for (const page of project.pages) {
    for (const w of page.widgets) {
      if (w.fontFamily !== assetId) continue;
      if (w.text) for (const c of w.text) chars.add(c);
      if (w.placeholder) for (const c of w.placeholder) chars.add(c);
      if (w.unit) for (const c of w.unit) chars.add(c);
      for (const opt of w.options ?? []) for (const c of opt) chars.add(c);
      if (w.tableData) for (const row of w.tableData) for (const cell of row ?? []) for (const c of cell ?? '') chars.add(c);
      if (w.type === 'keypad') for (const key of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '退格']) for (const c of key) chars.add(c);
      if (w.type === 'menu') {
        if (w.menuTitle) for (const c of w.menuTitle) chars.add(c);
        for (const fe of flattenMenuEntries(w.menuEntries ?? [])) {
          for (const c of fe.entry.label ?? '') chars.add(c);
          if (hasMenuChildren(fe.entry)) chars.add('>');
        }
        // LVGL lv_menu 顶部返回按钮的图标使用 LV_SYMBOL_LEFT（U+F053），自定义字体需包含该字形
        chars.add('\uF053');
      }
    }
  }
  // 动态字符串变量与单位可能被绑定到该字体的控件显示
  for (const v of project.variables) {
    for (const c of String(v.initial ?? '')) chars.add(c);
    if (v.unit) for (const c of v.unit) chars.add(c);
  }
  // 事件动作产生的动态文本（set_text / set_var 字符串）同样由该字体渲染，必须纳入子集
  for (const page of project.pages) {
    for (const w of page.widgets) {
      for (const ev of w.events ?? []) {
        for (const a of ev.actions ?? []) {
          if (a.type === 'set_text') {
            const target = page.widgets.find((x) => x.id === a.targetId);
            const fontOk = !target || target.fontFamily === assetId || !widgetUsesFont(target);
            if (fontOk) for (const c of a.text ?? '') if (c !== '\n' && c !== '\r' && c !== '\t') chars.add(c);
          } else if (a.type === 'set_var') {
            const v = project.variables.find((x) => x.id === a.variableId);
            if (!v || v.type !== 'string') continue;
            const bound = project.pages.some((p) => p.widgets.some((x) => x.binding?.variableId === v.id && x.fontFamily === assetId));
            if (bound || !project.pages.some((p) => p.widgets.some((x) => x.binding?.variableId === v.id && widgetUsesFont(x)))) {
              for (const c of String(a.value ?? '')) if (c !== '\n' && c !== '\r' && c !== '\t') chars.add(c);
            }
          }
        }
      }
    }
  }
  // 逻辑流程中的文字节点 / 字符串变量赋值同样由对应字体渲染
  for (const flow of project.flows ?? []) {
    for (const node of flow.nodes) {
      if (node.type === 'set_text') {
        const target = project.pages.flatMap((p) => p.widgets).find((x) => x.id === node.config.targetWidgetId);
        const fontOk = !target || target.fontFamily === assetId || !widgetUsesFont(target);
        if (fontOk) for (const c of node.config.text ?? '') if (c !== '\n' && c !== '\r' && c !== '\t') chars.add(c);
      } else if (node.type === 'set_var') {
        const v = project.variables.find((x) => x.id === node.config.variableId);
        if (!v || v.type !== 'string') continue;
        const bound = project.pages.some((p) => p.widgets.some((x) => x.binding?.variableId === v.id && x.fontFamily === assetId));
        if (bound || !project.pages.some((p) => p.widgets.some((x) => x.binding?.variableId === v.id && widgetUsesFont(x)))) {
          for (const c of String(node.config.value ?? '')) if (c !== '\n' && c !== '\r' && c !== '\t') chars.add(c);
        }
      }
    }
  }
  return Array.from(chars).filter((c) => c !== '\n' && c !== '\r' && c !== '\t');
}

export function defaultFontWarnings(project: Project): string[] {
  const warnings: string[] = [];
  let count = 0;
  for (const p of project.pages) {
    for (const w of p.widgets) {
      if (w.fontFamily !== 'default' || !widgetUsesFont(w)) continue;
      const tableText = (w.tableData ?? []).flat().map((c) => c ?? '').join('');
      const menuText = w.type === 'menu'
        ? [w.menuTitle ?? '', ...flattenMenuEntries(w.menuEntries ?? []).map((fe) => fe.entry.label ?? '')].join('')
        : '';
      const texts = [w.text, w.placeholder, ...(w.options ?? []), tableText, menuText].join('');
      if (/[^\x00-\x7F]/.test(texts) || (w.type === 'keypad')) {
        count++;
        if (count <= 2) warnings.push(`「${p.name} / ${w.name}」使用内置默认字体显示中文/符号；LVGL 内置 Montserrat 字体不含中文字形，请导入中文字体并在属性中选择。`);
      }
    }
  }
  if (count > 2) warnings.push(`另有 ${count - 2} 个控件使用默认字体显示中文/符号，建议统一绑定导入的中文字体。`);
  return warnings;
}
