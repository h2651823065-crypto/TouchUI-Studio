import type { Action, MenuEntry, MenuEntryAction } from '../types';

/** 菜单树深度上限（根层条目深度为 1；每一级对应一个 lv_menu_page，各占一块堆内存） */
export const MAX_MENU_DEPTH = 6;
/** 整个菜单控件的条目总数上限（含各级子项） */
export const MAX_MENU_ENTRIES = 64;
/** 单个条目名称最大长度（字符） */
export const MAX_MENU_LABEL = 64;

export const MENU_ACTIONS: MenuEntryAction[] = ['none', 'goto_page', 'go_back', 'set_var', 'call_c'];

export const MENU_ACTION_LABELS: Record<MenuEntryAction, string> = {
  none: '无动作',
  goto_page: '跳转页面',
  go_back: '返回上一页',
  set_var: '设置变量',
  call_c: '调用 C 函数',
};

let entrySeq = 0;

/** 生成菜单条目 id（仅需在设计器内唯一） */
export function newMenuEntryId(): string {
  entrySeq += 1;
  return `mi_${Date.now().toString(36)}${entrySeq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function isMenuAction(v: unknown): v is MenuEntryAction {
  return typeof v === 'string' && (MENU_ACTIONS as string[]).includes(v);
}

export function hasMenuChildren(entry: MenuEntry | null | undefined): boolean {
  return !!entry && Array.isArray(entry.children) && entry.children.length > 0;
}

/** 默认示例菜单树：3 级嵌套 + 调用 C 函数 / 设置变量 / 返回上一页 / 跳转页面示例 */
export function defaultMenuEntries(): MenuEntry[] {
  return [
    {
      id: 'mi_run', label: '运行控制', action: 'none', children: [
        {
          id: 'mi_run_motor', label: '电机控制', action: 'none', children: [
            { id: 'mi_motor_start', label: '启动电机', action: 'call_c', functionName: 'Motor_Start', children: [] },
            { id: 'mi_motor_stop', label: '停止电机', action: 'call_c', functionName: 'Motor_Stop', children: [] },
          ],
        },
        { id: 'mi_run_mode', label: '工作模式', action: 'none', children: [] },
      ],
    },
    {
      id: 'mi_param', label: '参数设置', action: 'none', children: [
        { id: 'mi_param_temp', label: '目标温度', action: 'none', children: [] },
      ],
    },
    { id: 'mi_back', label: '返回上一页', action: 'go_back', children: [] },
  ];
}

/**
 * 清洗任意来源的菜单树：
 * - 丢弃非对象条目；补齐 id（重复 id 重新生成）；label 截断到 MAX_MENU_LABEL；
 * - action 非法时回退为 none；含子项的条目强制 action = none；
 * - 深度超过 maxDepth 或总数超过 maxTotal 的部分截断。
 */
export function sanitizeMenuEntries(raw: unknown, maxDepth = MAX_MENU_DEPTH, maxTotal = MAX_MENU_ENTRIES): MenuEntry[] {
  let count = 0;
  const usedIds = new Set<string>();
  const walk = (list: unknown, depth: number): MenuEntry[] => {
    if (!Array.isArray(list) || depth > maxDepth) return [];
    const out: MenuEntry[] = [];
    for (const item of list) {
      if (count >= maxTotal) break;
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const label = typeof o.label === 'string' ? Array.from(o.label).slice(0, MAX_MENU_LABEL).join('') : '';
      let id = typeof o.id === 'string' && o.id ? o.id : newMenuEntryId();
      if (usedIds.has(id)) id = newMenuEntryId();
      usedIds.add(id);
      count += 1;
      const children = walk(o.children, depth + 1);
      const action: MenuEntryAction = children.length ? 'none' : (isMenuAction(o.action) ? o.action : 'none');
      const entry: MenuEntry = { id, label, action, children };
      // 含子项的条目为子菜单节点，不保留动作专属字段（与 addMenuEntry 保持一致）
      if (children.length) {
        out.push(entry);
        continue;
      }
      if (typeof o.pageId === 'string') entry.pageId = o.pageId;
      if (typeof o.variableId === 'string') entry.variableId = o.variableId;
      if (typeof o.value === 'string') entry.value = o.value;
      if (typeof o.functionName === 'string') entry.functionName = o.functionName.slice(0, 64);
      out.push(entry);
    }
    return out;
  };
  return walk(raw, 1);
}

/** 条目总数（含各级子项） */
export function menuEntryCount(entries: MenuEntry[] | undefined): number {
  let n = 0;
  const walk = (list: MenuEntry[]) => {
    for (const e of list) {
      n += 1;
      if (hasMenuChildren(e)) walk(e.children!);
    }
  };
  walk(entries ?? []);
  return n;
}

/** 最大嵌套深度（根层条目为 1；空菜单为 0） */
export function menuMaxDepth(entries: MenuEntry[] | undefined): number {
  let max = 0;
  const walk = (list: MenuEntry[], depth: number) => {
    for (const e of list) {
      if (depth > max) max = depth;
      if (hasMenuChildren(e)) walk(e.children!, depth + 1);
    }
  };
  walk(entries ?? [], 1);
  return max;
}

export interface FlatMenuEntry {
  entry: MenuEntry;
  depth: number;
  parentId: string | null;
  /** 从根到该条目的兄弟索引路径 */
  path: number[];
}

/** 深度优先扁平化菜单树（仅遍历存在的条目，不限制深度） */
export function flattenMenuEntries(entries: MenuEntry[] | undefined): FlatMenuEntry[] {
  const out: FlatMenuEntry[] = [];
  const walk = (list: MenuEntry[], depth: number, parentId: string | null, prefix: number[]) => {
    list.forEach((entry, index) => {
      const path = [...prefix, index];
      out.push({ entry, depth, parentId, path });
      if (hasMenuChildren(entry)) walk(entry.children!, depth + 1, entry.id, path);
    });
  };
  walk(entries ?? [], 1, null, []);
  return out;
}

/** 叶子条目的动作（子菜单条目 / none / 缺少必要字段时返回 null） */
export function menuEntryAction(entry: MenuEntry | null | undefined): Action | null {
  if (!entry || hasMenuChildren(entry)) return null;
  switch (entry.action) {
    case 'goto_page':
      return entry.pageId ? { type: 'goto_page', pageId: entry.pageId } : null;
    case 'go_back':
      return { type: 'go_back' };
    case 'set_var':
      return entry.variableId ? { type: 'set_var', variableId: entry.variableId, value: entry.value ?? '' } : null;
    case 'call_c':
      return entry.functionName ? { type: 'call_c', functionName: entry.functionName } : null;
    default:
      return null;
  }
}

export interface MenuLevel {
  /** 当前层级的条目 */
  items: MenuEntry[];
  /** 已展开的父级条目（从根层到当前层父节点） */
  ancestors: MenuEntry[];
  /** 当前有效路径（越界/指向非子菜单的尾部会被丢弃） */
  path: number[];
  /** 当前页标题：根页面为根标题，子页面为进入该页的条目 label */
  title: string;
}

/** 按路径解析当前显示的菜单层级（路径非法时回退到最近的有效层级） */
export function resolveMenuLevel(entries: MenuEntry[] | undefined, rootTitle: string, path: number[] | undefined): MenuLevel {
  const root = entries ?? [];
  let items = root;
  const ancestors: MenuEntry[] = [];
  const validPath: number[] = [];
  for (const raw of path ?? []) {
    const idx = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : -1;
    const entry = idx >= 0 && idx < items.length ? items[idx] : undefined;
    if (!entry || !hasMenuChildren(entry)) break;
    ancestors.push(entry);
    validPath.push(idx);
    items = entry.children!;
  }
  const title = ancestors.length ? ancestors[ancestors.length - 1].label : rootTitle;
  return { items, ancestors, path: validPath, title };
}

/** 查找条目当前深度（根层为 1；未找到返回 0） */
export function menuEntryDepth(entries: MenuEntry[] | undefined, id: string): number {
  const flat = flattenMenuEntries(entries).find((f) => f.entry.id === id);
  return flat ? flat.depth : 0;
}

/** 不可变地更新某个条目（找不到时返回原树引用） */
export function updateMenuEntry(entries: MenuEntry[], id: string, patch: Partial<MenuEntry>): MenuEntry[] {
  let changed = false;
  const walk = (list: MenuEntry[]): MenuEntry[] => list.map((e) => {
    if (e.id === id) {
      changed = true;
      return { ...e, ...patch };
    }
    if (hasMenuChildren(e)) {
      const next = walk(e.children!);
      return { ...e, children: next };
    }
    return e;
  });
  const next = walk(entries);
  return changed ? next : entries;
}

/** 不可变地删除某个条目（连同其子项）；找不到时返回原树引用 */
export function removeMenuEntry(entries: MenuEntry[], id: string): MenuEntry[] {
  let changed = false;
  const walk = (list: MenuEntry[]): MenuEntry[] => {
    const out: MenuEntry[] = [];
    for (const e of list) {
      if (e.id === id) { changed = true; continue; }
      if (hasMenuChildren(e)) out.push({ ...e, children: walk(e.children!) });
      else out.push(e);
    }
    return out;
  };
  const next = walk(entries);
  return changed ? next : entries;
}

export interface AddMenuEntryOptions {
  /** 作为该条目的子项追加（必须存在且深度 < MAX_MENU_DEPTH） */
  parentId?: string | null;
  /** 作为该条目的下一个同级项插入（与 parentId 二选一；都不传时追加到根层末尾） */
  afterId?: string;
}

export interface AddMenuEntryResult {
  entries: MenuEntry[];
  error?: string;
}

/** 不可变地新增菜单条目（遵守深度与总数上限） */
export function addMenuEntry(entries: MenuEntry[], newEntry: MenuEntry, opts: AddMenuEntryOptions = {}): AddMenuEntryResult {
  if (menuEntryCount(entries) >= MAX_MENU_ENTRIES) {
    return { entries, error: `菜单项总数不能超过 ${MAX_MENU_ENTRIES} 个` };
  }
  const entry: MenuEntry = { ...newEntry, children: newEntry.children ? [...newEntry.children] : [] };

  if (opts.parentId) {
    const depth = menuEntryDepth(entries, opts.parentId);
    if (!depth) return { entries, error: '父菜单项不存在' };
    if (depth >= MAX_MENU_DEPTH) return { entries, error: `菜单最多支持 ${MAX_MENU_DEPTH} 级嵌套` };
    const walk = (list: MenuEntry[]): MenuEntry[] => list.map((e) => {
      if (e.id === opts.parentId) {
        const children = [...(e.children ?? []), entry];
        return { ...e, action: 'none', pageId: undefined, variableId: undefined, value: undefined, functionName: undefined, children };
      }
      if (hasMenuChildren(e)) return { ...e, children: walk(e.children!) };
      return e;
    });
    return { entries: walk(entries) };
  }

  if (opts.afterId) {
    let inserted = false;
    const walk = (list: MenuEntry[]): MenuEntry[] => {
      const out: MenuEntry[] = [];
      for (const e of list) {
        if (e.id === opts.afterId) {
          out.push(e, entry);
          inserted = true;
        } else if (hasMenuChildren(e)) {
          out.push({ ...e, children: walk(e.children!) });
        } else {
          out.push(e);
        }
      }
      return out;
    };
    const next = walk(entries);
    if (!inserted) return { entries, error: '同级菜单项不存在' };
    return { entries: next };
  }

  return { entries: [...entries, entry] };
}

/** 不可变地移动同级条目的顺序（dir = -1 上移 / 1 下移）；无法移动时返回原树引用 */
export function moveMenuEntry(entries: MenuEntry[], id: string, dir: -1 | 1): MenuEntry[] {
  let changed = false;
  const walk = (list: MenuEntry[]): MenuEntry[] => {
    const idx = list.findIndex((e) => e.id === id);
    if (idx >= 0) {
      const j = idx + dir;
      if (j < 0 || j >= list.length) return list;
      changed = true;
      const next = [...list];
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    }
    return list.map((e) => (hasMenuChildren(e) ? { ...e, children: walk(e.children!) } : e));
  };
  const next = walk(entries);
  return changed ? next : entries;
}

/** 页面被删除后清理菜单条目中对它的引用（goto_page 条目变为无动作） */
export function clearMenuPageRefs(entries: MenuEntry[], pageId: string): MenuEntry[] {
  let changed = false;
  const walk = (list: MenuEntry[]): MenuEntry[] => list.map((e) => {
    let next = e;
    if (e.action === 'goto_page' && e.pageId === pageId) {
      changed = true;
      next = { ...e, action: 'none', pageId: undefined };
    }
    if (hasMenuChildren(next)) {
      const children = walk(next.children!);
      if (children !== next.children) next = { ...next, children };
    }
    return next;
  });
  const next = walk(entries);
  return changed ? next : entries;
}

/** 变量被删除后清理菜单条目中对它的引用（set_var 条目变为无动作） */
export function clearMenuVarRefs(entries: MenuEntry[], variableId: string): MenuEntry[] {
  let changed = false;
  const walk = (list: MenuEntry[]): MenuEntry[] => list.map((e) => {
    let next = e;
    if (e.action === 'set_var' && e.variableId === variableId) {
      changed = true;
      next = { ...e, action: 'none', variableId: undefined, value: undefined };
    }
    if (hasMenuChildren(next)) {
      const children = walk(next.children!);
      if (children !== next.children) next = { ...next, children };
    }
    return next;
  });
  const next = walk(entries);
  return changed ? next : entries;
}
