import type { Asset, Project, Widget, WidgetType } from '../../types';
import { screenDims } from '../defaults';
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
  pageById: Map<string, PageGen>;
  fontAssetKey(assetId: string): string;
}

export const TEXT_WIDGET_TYPES: WidgetType[] = ['label', 'button', 'value', 'dropdown', 'checkbox', 'textarea', 'keypad'];

export function widgetUsesFont(w: Widget): boolean {
  if (w.type === 'arc') return !!w.showValue;
  return TEXT_WIDGET_TYPES.includes(w.type);
}

export function widgetFontSize(w: Widget): number {
  return Math.max(6, Math.min(128, Math.round(w.fontSize || 16)));
}

export function fontSymbolFor(assetId: string, size: number): string {
  return `ui_font_${sanitizeIdent(assetId, 'font')}_${size}`;
}

export function buildContext(project: Project): GenContext {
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

  const eventIds = new Map<string, number>();
  let evtSeq = 0;
  for (const wg of widgets) {
    for (const ev of wg.widget.events) {
      if (ev.actions.length > 0) eventIds.set(`${wg.widget.id}:${ev.id}`, ++evtSeq);
    }
  }

  return {
    project, width: dims.width, height: dims.height, pages, widgets, widgetById, vars, varById, fonts, fontByKey, imageSymbols, eventIds, pageById,
    fontAssetKey(assetId: string) { return sanitizeIdent(assetId, 'font'); },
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
      if (w.type === 'keypad') for (const key of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '退格']) for (const c of key) chars.add(c);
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
  return Array.from(chars).filter((c) => c !== '\n' && c !== '\r' && c !== '\t');
}

export function defaultFontWarnings(project: Project): string[] {
  const warnings: string[] = [];
  let count = 0;
  for (const p of project.pages) {
    for (const w of p.widgets) {
      if (w.fontFamily !== 'default' || !widgetUsesFont(w)) continue;
      const texts = [w.text, w.placeholder, ...(w.options ?? [])].join('');
      if (/[^\x00-\x7F]/.test(texts) || (w.type === 'keypad')) {
        count++;
        if (count <= 2) warnings.push(`「${p.name} / ${w.name}」使用内置默认字体显示中文/符号；LVGL 内置 Montserrat 字体不含中文字形，请导入中文字体并在属性中选择。`);
      }
    }
  }
  if (count > 2) warnings.push(`另有 ${count - 2} 个控件使用默认字体显示中文/符号，建议统一绑定导入的中文字体。`);
  return warnings;
}
