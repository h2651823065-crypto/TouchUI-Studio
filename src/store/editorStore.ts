import { create } from 'zustand';
import { produce } from 'immer';
import type {
  Action, Asset, CommConnection, CommProtocol, CustomShape, EventTrigger, Flow, FlowEdge, FlowNode, FlowNodeConfig, FlowNodeType,
  ImuSimConfig, LayoutConfig, Page, Project, ScreenConfig, ThemeDef, UiVariable, UserCode, Widget, WidgetEvent, WidgetType,
} from '../types';
import {
  cloneWidget,
  createBlankPage,
  createEvent,
  createVariable,
  createWidget,
  newId,
  screenDims,
} from '../core/defaults';
import { AUTOSAVE_KEY, loadRecent, parseProjectJSON, serializeProject, validateProject } from '../core/projectIO';
import { createExampleProject } from '../core/example';
import { snapValue } from '../core/geometry';
import { effectiveRects } from '../core/layout';
import { createFlow, createFlowNode } from '../core/flows';
import { clearMenuPageRefs, clearMenuVarRefs } from '../core/menu';
import { makeTheme } from '../core/theme';
import { clamp01 } from '../core/shapes';

export type LeftTab = 'controls' | 'pages' | 'layers' | 'assets' | 'variables';
export type AlignKind = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';
export type ModalKind = 'newproject' | 'export' | 'versions' | 'usercode' | 'shortcuts' | 'about' | 'screen' | 'flows' | 'themes' | 'comm' | 'ai' | 'templates' | 'extensions' | 'serial' | 'imu' | null;

export interface ToastItem {
  id: number;
  message: string;
  kind: 'info' | 'success' | 'error' | 'warn';
}

interface EditorState {
  project: Project;
  past: Project[];
  future: Project[];
  selectedIds: string[];
  activePageId: string;
  clipboard: Widget[];
  zoom: number;
  pan: { x: number; y: number };
  viewportW: number;
  viewportH: number;
  zoomMode: 'fit' | 'manual';
  gridSize: number;
  snapEnabled: boolean;
  showGrid: boolean;
  showGuides: boolean;
  mode: 'design' | 'preview';
  leftTab: LeftTab;
  theme: 'dark' | 'light';
  toasts: ToastItem[];
  lastSavedAt: string | null;
  modal: ModalKind;
  leftWidth: number;
  rightWidth: number;
  leftVisible: boolean;
  rightVisible: boolean;
  openModal: (modal: ModalKind) => void;
  closeModal: () => void;
  setLeftWidth: (w: number) => void;
  setRightWidth: (w: number) => void;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;

  // ----- project lifecycle -----
  newProject: (project: Project) => void;
  loadProject: (project: Project) => void;
  setProjectName: (name: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;

  // ----- ui state -----
  setMode: (mode: 'design' | 'preview') => void;
  setLeftTab: (tab: LeftTab) => void;
  setTheme: (theme: 'dark' | 'light') => void;
  toast: (message: string, kind?: ToastItem['kind']) => void;
  dismissToast: (id: number) => void;
  setAutoSaveTime: (iso: string | null) => void;

  // ----- viewport -----
  setViewport: (w: number, h: number) => void;
  fitView: () => void;
  setZoom: (zoom: number, cx?: number, cy?: number) => void;
  zoomBy: (factor: number, cx?: number, cy?: number) => void;
  zoom100: () => void;
  setPan: (pan: { x: number; y: number }) => void;
  toggleGrid: () => void;
  toggleSnap: () => void;
  setGridSize: (n: number) => void;

  // ----- selection -----
  select: (id: string | null, additive?: boolean) => void;
  setSelection: (ids: string[]) => void;
  selectAll: () => void;

  // ----- pages -----
  setActivePage: (id: string) => void;
  addPage: (name?: string) => void;
  duplicatePage: (id: string) => void;
  deletePage: (id: string) => void;
  renamePage: (id: string, name: string) => void;
  setPageBackground: (id: string, color: string) => void;
  setStartPage: (id: string) => void;
  reorderPage: (id: string, dir: -1 | 1) => void;

  // ----- widgets -----
  addWidget: (type: WidgetType, x?: number, y?: number) => string | null;
  addRawWidgets: (widgets: Widget[]) => void;
  updateWidget: (id: string, patch: Partial<Widget>, history?: boolean) => void;
  updateWidgets: (patches: Record<string, Partial<Widget>>, history?: boolean) => void;
  removeWidgets: (ids: string[]) => void;
  deleteSelected: () => void;
  copySelected: () => void;
  cutSelected: () => void;
  pasteClipboard: () => void;
  duplicateSelected: () => void;
  toggleWidgetVisible: (id: string) => void;
  toggleWidgetLock: (id: string) => void;
  renameWidget: (id: string, name: string) => void;
  moveLayer: (id: string, dir: 'up' | 'down' | 'top' | 'bottom') => void;
  reorderLayer: (dragId: string, targetId: string, position: 'above' | 'below') => void;
  alignSelected: (kind: AlignKind) => void;
  distributeSelected: (axis: 'h' | 'v') => void;
  sizeSelected: (kind: 'w' | 'h') => void;

  // ----- variables -----
  addVariable: (type?: UiVariable['type']) => void;
  updateVariable: (id: string, patch: Partial<UiVariable>) => void;
  removeVariable: (id: string) => void;

  // ----- assets -----
  addAsset: (asset: Asset) => void;
  removeAsset: (id: string) => void;
  renameAsset: (id: string, name: string) => void;

  // ----- events -----
  addEvent: (widgetId: string, trigger?: EventTrigger) => void;
  updateEvent: (widgetId: string, eventId: string, patch: Partial<WidgetEvent>) => void;
  removeEvent: (widgetId: string, eventId: string) => void;
  addAction: (widgetId: string, eventId: string, action: Action) => void;
  updateAction: (widgetId: string, eventId: string, index: number, action: Action) => void;
  removeAction: (widgetId: string, eventId: string, index: number) => void;

  // ----- screen / user code -----
  updateScreen: (patch: Partial<ScreenConfig>) => void;
  updateUserCode: (patch: Partial<UserCode>) => void;

  // ----- 自动布局父子关系 -----
  setWidgetParent: (id: string, parentId: string | null) => void;
  setWidgetLayout: (id: string, layout: LayoutConfig | undefined) => void;

  // ----- 设计令牌主题 -----
  setActiveTheme: (id: string) => void;
  addTheme: (name: string, baseId?: string) => string;
  updateTheme: (id: string, patch: Partial<Pick<ThemeDef, 'name'>>) => void;
  updateThemeToken: (themeId: string, token: string, color: string) => void;
  removeTheme: (id: string) => void;

  // ----- 通信配置 -----
  addCommConnection: (protocol?: CommProtocol) => string;
  updateCommConnection: (id: string, patch: Partial<CommConnection>) => void;
  removeCommConnection: (id: string) => void;

  // ----- 逻辑流程 -----
  addFlow: (name?: string) => string;
  updateFlow: (id: string, patch: Partial<Pick<Flow, 'name' | 'enabled'>>) => void;
  removeFlow: (id: string) => void;
  addFlowNode: (flowId: string, type: FlowNodeType, x: number, y: number) => string | null;
  updateFlowNode: (flowId: string, nodeId: string, patch?: Partial<Pick<FlowNode, 'name' | 'x' | 'y'>>, configPatch?: Partial<FlowNodeConfig>) => void;
  removeFlowNode: (flowId: string, nodeId: string) => void;
  addFlowEdge: (flowId: string, from: string, port: FlowEdge['port'], to: string) => void;
  removeFlowEdge: (flowId: string, edgeId: string) => void;

  // ----- 扩展：自定义图形库 / 3D 姿态模拟配置 -----
  addCustomShape: (name: string, points: [number, number][], closed?: boolean) => string;
  updateCustomShape: (id: string, patch: Partial<Pick<CustomShape, 'name' | 'points' | 'closed'>>) => void;
  removeCustomShape: (id: string) => void;
  /** 从顶点创建矢量图形控件并选中（开放折线使用 line 图形） */
  addShapeWidget: (points: [number, number][], name?: string, closed?: boolean) => string | null;
  updateImuSim: (patch: Partial<ImuSimConfig>) => void;
}

function loadInitialProject(): Project {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (raw) {
      const { project } = parseProjectJSON(raw);
      return project;
    }
  } catch { /* 回退到示例 */ }
  return createExampleProject();
}

let toastSeq = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleAutoSave(project: Project, onSaved: (iso: string) => void, onError: () => void) {
  if (typeof localStorage === 'undefined') return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(AUTOSAVE_KEY, serializeProject(project));
      onSaved(new Date().toISOString());
    } catch {
      onError();
    }
  }, 350);
}

function findWidgetIn(project: Project, id: string): Widget | undefined {
  for (const p of project.pages) {
    const w = p.widgets.find((x) => x.id === id);
    if (w) return w;
  }
  return undefined;
}

function remapCopiedWidgets(clipboard: Widget[], targetPage: Page, offset: number): Widget[] {
  const idMap = new Map<string, string>();
  const copies = clipboard.map((w) => ({ ...structuredClone(w), id: newId('w'), name: `${w.name} 副本`, x: w.x + offset, y: w.y + offset, events: [] as WidgetEvent[] }));
  clipboard.forEach((w, i) => idMap.set(w.id, copies[i]?.id ?? ''));
  // 保留剪贴板原事件结构（clipboard 中的是不含新 id 的副本），重新映射目标控件
  clipboard.forEach((source, i) => {
    const copy = copies[i];
    if (!copy) return;
    copy.events = (source.events || []).map((ev) => ({
      ...ev,
      id: newId('evt'),
      actions: ev.actions.map((a) => {
        if ((a.type === 'set_text' || a.type === 'set_color' || a.type === 'set_visible') && idMap.has(a.targetId)) {
          return { ...a, targetId: idMap.get(a.targetId)! };
        }
        return { ...a };
      }),
    }));
    if (copy.type === 'keypad' && copy.targetId && idMap.has(copy.targetId)) copy.targetId = idMap.get(copy.targetId);
  });
  // 复制集合内部的父子容器关系重映射；父容器不在复制集合内则脱离
  for (const copy of copies) {
    if (copy.parentId) copy.parentId = idMap.get(copy.parentId) ?? null;
  }
  // 目标页面外的引用保留原 ID
  void targetPage;
  return copies;
}

export const useEditor = create<EditorState>()((set, get) => {
  const commit = (recipe: (draft: Project) => void) => {
    const state = get();
    const next = produce(state.project, (draft) => {
      recipe(draft);
      draft.updatedAt = new Date().toISOString();
    });
    if (next === state.project) return;
    set({
      project: next,
      past: [...state.past.slice(-59), state.project],
      future: [],
    });
    scheduleAutoSave(next, (iso) => set({ lastSavedAt: iso }), () => {
      get().toast('自动保存失败：本地存储空间不足，请保存工程文件并清理版本快照', 'warn');
    });
  };

  const currentPage = (draft: Project) => draft.pages.find((p) => p.id === get().activePageId) ?? draft.pages[0];

  const initial = loadInitialProject();
  const fitInitial = () => {
    const { width, height } = screenDims(initial.screen);
    const vw = 900;
    const vh = 640;
    const zoom = Math.max(0.1, Math.min(2, Math.min((vw - 80) / width, (vh - 80) / height)));
    return { zoom, pan: { x: Math.round((vw - width * zoom) / 2), y: Math.round((vh - height * zoom) / 2) } };
  };
  const initView = fitInitial();

  return {
    project: initial,
    past: [],
    future: [],
    selectedIds: [],
    activePageId: initial.startPageId,
    clipboard: [],
    zoom: initView.zoom,
    pan: initView.pan,
    viewportW: 900,
    viewportH: 640,
    zoomMode: 'fit',
    gridSize: 8,
    snapEnabled: true,
    showGrid: true,
    showGuides: true,
    mode: 'design',
    leftTab: 'controls',
    theme: 'dark',
    toasts: [],
    lastSavedAt: null,
    modal: null,
    leftWidth: 252,
    rightWidth: 304,
    leftVisible: true,
    rightVisible: true,

    openModal: (modal) => set({ modal }),
    closeModal: () => set({ modal: null }),
    setLeftWidth: (w) => {
      const leftWidth = Math.max(196, Math.min(420, Math.round(w)));
      set({ leftWidth });
      try { localStorage.setItem('touchui.leftWidth', String(leftWidth)); } catch { /* ignore */ }
    },
    setRightWidth: (w) => {
      const rightWidth = Math.max(250, Math.min(440, Math.round(w)));
      set({ rightWidth });
      try { localStorage.setItem('touchui.rightWidth', String(rightWidth)); } catch { /* ignore */ }
    },
    toggleLeftPanel: () => set({ leftVisible: !get().leftVisible }),
    toggleRightPanel: () => set({ rightVisible: !get().rightVisible }),

    newProject: (project) => {
      set({
        project, past: [], future: [], selectedIds: [], activePageId: project.startPageId, clipboard: [], mode: 'design', zoomMode: 'fit',
      });
      scheduleAutoSave(project, (iso) => set({ lastSavedAt: iso }), () => {});
      setTimeout(() => get().fitView(), 0);
    },
    loadProject: (project) => {
      set({
        project, past: [], future: [], selectedIds: [], activePageId: project.startPageId, clipboard: [], mode: 'design', zoomMode: 'fit',
      });
      scheduleAutoSave(project, (iso) => set({ lastSavedAt: iso }), () => {});
      setTimeout(() => get().fitView(), 0);
    },
    setProjectName: (name) => commit((d) => { d.name = name || '未命名工程'; }),
    undo: () => {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev) return;
      const activePageId = prev.pages.some((p) => p.id === s.activePageId) ? s.activePageId : prev.pages[0].id;
      set({
        project: prev,
        past: s.past.slice(0, -1),
        future: [s.project, ...s.future].slice(0, 60),
        selectedIds: s.selectedIds.filter((id) => !!findWidgetIn(prev, id)),
        activePageId,
      });
      scheduleAutoSave(prev, (iso) => set({ lastSavedAt: iso }), () => {});
    },
    redo: () => {
      const s = get();
      const next = s.future[0];
      if (!next) return;
      const activePageId = next.pages.some((p) => p.id === s.activePageId) ? s.activePageId : next.pages[0].id;
      set({
        project: next,
        past: [...s.past, s.project].slice(-60),
        future: s.future.slice(1),
        selectedIds: s.selectedIds.filter((id) => !!findWidgetIn(next, id)),
        activePageId,
      });
      scheduleAutoSave(next, (iso) => set({ lastSavedAt: iso }), () => {});
    },
    canUndo: () => get().past.length > 0,
    canRedo: () => get().future.length > 0,

    setMode: (mode) => { if (mode !== 'preview') set({ selectedIds: get().selectedIds }); set({ mode }); },
    setLeftTab: (leftTab) => set({ leftTab }),
    setTheme: (theme) => {
      set({ theme });
      try { localStorage.setItem('touchui.theme', theme); } catch { /* ignore */ }
    },
    toast: (message, kind = 'info') => {
      const id = ++toastSeq;
      set({ toasts: [...get().toasts, { id, message, kind }] });
      setTimeout(() => get().dismissToast(id), kind === 'error' ? 5200 : 3200);
    },
    dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
    setAutoSaveTime: (lastSavedAt) => set({ lastSavedAt }),

    setViewport: (w, h) => {
      set({ viewportW: w, viewportH: h });
      if (get().zoomMode === 'fit') get().fitView();
    },
    fitView: () => {
      const { viewportW, viewportH, project } = get();
      const { width, height } = screenDims(project.screen);
      const pad = 56;
      const zoom = Math.max(0.1, Math.min(3, Math.min((viewportW - pad * 2) / width, (viewportH - pad * 2) / height)));
      set({
        zoom,
        pan: { x: Math.round((viewportW - width * zoom) / 2), y: Math.round((viewportH - height * zoom) / 2) },
        zoomMode: 'fit',
      });
    },
    setZoom: (zoom, cx, cy) => {
      const s = get();
      const z = Math.max(0.1, Math.min(4, zoom));
      const px = cx ?? s.viewportW / 2;
      const py = cy ?? s.viewportH / 2;
      const worldX = (px - s.pan.x) / s.zoom;
      const worldY = (py - s.pan.y) / s.zoom;
      set({ zoom: z, pan: { x: px - worldX * z, y: py - worldY * z }, zoomMode: 'manual' });
    },
    zoomBy: (factor, cx, cy) => {
      const s = get();
      s.setZoom(s.zoom * factor, cx, cy);
    },
    zoom100: () => {
      const s = get();
      const { width, height } = screenDims(s.project.screen);
      set({ zoom: 1, pan: { x: Math.round((s.viewportW - width) / 2), y: Math.round((s.viewportH - height) / 2) }, zoomMode: 'manual' });
    },
    setPan: (pan) => set({ pan, zoomMode: 'manual' }),
    toggleGrid: () => set({ showGrid: !get().showGrid }),
    toggleSnap: () => set({ snapEnabled: !get().snapEnabled }),
    setGridSize: (n) => set({ gridSize: Math.max(1, Math.min(64, Math.round(n))) }),

    select: (id, additive = false) => {
      if (!id) { set({ selectedIds: [] }); return; }
      if (additive) {
        const cur = get().selectedIds;
        set({ selectedIds: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
      } else {
        set({ selectedIds: [id] });
      }
    },
    setSelection: (ids) => set({ selectedIds: [...new Set(ids)] }),
    selectAll: () => {
      const page = get().project.pages.find((p) => p.id === get().activePageId);
      if (page) set({ selectedIds: page.widgets.filter((w) => !w.locked).map((w) => w.id) });
    },

    setActivePage: (id) => {
      if (!get().project.pages.some((p) => p.id === id)) return;
      set({ activePageId: id, selectedIds: [] });
      if (get().zoomMode === 'fit') setTimeout(() => get().fitView(), 0);
    },
    addPage: (name) => {
      const id = newId('page');
      commit((d) => {
        const page: Page = createBlankPage(name || `页面 ${d.pages.length + 1}`);
        page.id = id;
        d.pages.push(page);
      });
      set({ activePageId: id, selectedIds: [] });
    },
    duplicatePage: (id) => {
      const source = get().project.pages.find((p) => p.id === id);
      if (!source) return;
      const newPageId = newId('page');
      commit((d) => {
        const copy: Page = structuredClone(source);
        copy.id = newPageId;
        copy.name = `${source.name} 副本`;
        const copies = remapCopiedWidgets(source.widgets, copy, 0);
        // 页面内跳转指向新页面本身
        for (const w of copies) {
          for (const ev of w.events) {
            for (const a of ev.actions) {
              if (a.type === 'goto_page' && a.pageId === source.id) a.pageId = newPageId;
            }
          }
        }
        copy.widgets = copies;
        const idx = d.pages.findIndex((p) => p.id === id);
        d.pages.splice(idx + 1, 0, copy);
      });
      set({ activePageId: newPageId, selectedIds: [] });
    },
    deletePage: (id) => {
      const s = get();
      if (s.project.pages.length <= 1) { s.toast('至少保留一个页面', 'warn'); return; }
      commit((d) => {
        d.pages = d.pages.filter((p) => p.id !== id);
        if (d.startPageId === id) d.startPageId = d.pages[0].id;
        for (const p of d.pages) {
          for (const w of p.widgets) {
            for (const ev of w.events) ev.actions = ev.actions.filter((a) => !(a.type === 'goto_page' && a.pageId === id));
            if (w.type === 'menu' && w.menuEntries) w.menuEntries = clearMenuPageRefs(w.menuEntries, id);
          }
        }
        const widgetIds = new Set(d.pages.flatMap((p) => p.widgets.map((w) => w.id)));
        for (const flow of d.flows ?? []) {
          for (const node of flow.nodes) {
            if (node.type === 'goto_page' && node.config.pageId === id) node.config.pageId = '';
            if (node.config.widgetId && !widgetIds.has(node.config.widgetId)) node.config.widgetId = '';
            if (node.config.targetWidgetId && !widgetIds.has(node.config.targetWidgetId)) node.config.targetWidgetId = '';
          }
        }
      });
      if (s.activePageId === id) set({ activePageId: get().project.pages[0].id, selectedIds: [] });
    },
    renamePage: (id, name) => commit((d) => { const p = d.pages.find((x) => x.id === id); if (p) p.name = name; }),
    setPageBackground: (id, color) => commit((d) => { const p = d.pages.find((x) => x.id === id); if (p) p.background = color; }),
    setStartPage: (id) => {
      commit((d) => { if (d.pages.some((p) => p.id === id)) d.startPageId = id; });
      get().toast('已设为启动页面', 'success');
    },
    reorderPage: (id, dir) => commit((d) => {
      const i = d.pages.findIndex((p) => p.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= d.pages.length) return;
      [d.pages[i], d.pages[j]] = [d.pages[j], d.pages[i]];
    }),

    addWidget: (type, x, y) => {
      const s = get();
      const page = s.project.pages.find((p) => p.id === s.activePageId);
      if (!page) return null;
      const { width, height } = screenDims(s.project.screen);
      const sample = createWidget(type, 0, 0, page.widgets);
      const fontAsset = s.project.assets.find((a) => a.kind === 'font');
      const w = createWidget(type, 0, 0, page.widgets, fontAsset?.id ?? 'default');
      const px = x !== undefined ? x : Math.round((width - w.w) / 2) + (page.widgets.length % 5) * 10;
      const py = y !== undefined ? y : Math.round((height - w.h) / 2) + (page.widgets.length % 5) * 10;
      w.x = Math.max(0, Math.min(width - w.w, px));
      w.y = Math.max(0, Math.min(height - w.h, py));
      void sample;
      commit((d) => { currentPage(d).widgets.push(w); });
      set({ selectedIds: [w.id], leftTab: s.leftTab });
      return w.id;
    },
    addRawWidgets: (widgets) => {
      commit((d) => { currentPage(d).widgets.push(...widgets); });
      set({ selectedIds: widgets.map((w) => w.id) });
    },
    updateWidget: (id, patch, history = true) => {
      const s = get();
      const pageId = s.activePageId;
      const apply = (d: Project) => {
        const p = d.pages.find((x) => x.id === pageId) ?? d.pages.find((x) => x.widgets.some((w) => w.id === id));
        const w = p?.widgets.find((x) => x.id === id);
        if (w) Object.assign(w, patch);
      };
      if (history) commit(apply);
      else {
        const next = produce(s.project, (d) => { apply(d); d.updatedAt = new Date().toISOString(); });
        set({ project: next });
      }
    },
    updateWidgets: (patches, history = true) => {
      const s = get();
      const apply = (d: Project) => {
        for (const p of d.pages) for (const w of p.widgets) if (patches[w.id]) Object.assign(w, patches[w.id]);
      };
      if (history) commit(apply);
      else {
        const next = produce(s.project, (d) => { apply(d); d.updatedAt = new Date().toISOString(); });
        set({ project: next });
      }
    },
    removeWidgets: (ids) => {
      if (!ids.length) return;
      const idSet = new Set(ids);
      commit((d) => {
        for (const p of d.pages) {
          p.widgets = p.widgets.filter((w) => !idSet.has(w.id));
          for (const w of p.widgets) {
            if (w.parentId && idSet.has(w.parentId)) w.parentId = null;
            w.events = w.events.filter((ev) => !(ev.actions.length && false));
            for (const ev of w.events) {
              ev.actions = ev.actions.filter((a) => !((a.type === 'set_text' || a.type === 'set_color' || a.type === 'set_visible') && idSet.has(a.targetId)));
            }
            if (w.type === 'keypad' && w.targetId && idSet.has(w.targetId)) w.targetId = '';
          }
        }
        // 流程节点对已删除控件的引用置空（不自动删除节点，避免用户连线丢失）
        for (const flow of d.flows ?? []) {
          for (const node of flow.nodes) {
            if (node.config.widgetId && idSet.has(node.config.widgetId)) node.config.widgetId = '';
            if (node.config.targetWidgetId && idSet.has(node.config.targetWidgetId)) node.config.targetWidgetId = '';
          }
        }
      });
      set({ selectedIds: get().selectedIds.filter((id) => !idSet.has(id)) });
    },
    deleteSelected: () => {
      const s = get();
      const page = s.project.pages.find((p) => p.id === s.activePageId);
      const ids = s.selectedIds.filter((id) => !page?.widgets.find((w) => w.id === id)?.locked);
      s.removeWidgets(ids);
    },
    copySelected: () => {
      const s = get();
      const page = s.project.pages.find((p) => p.id === s.activePageId);
      if (!page) return;
      const items = page.widgets.filter((w) => s.selectedIds.includes(w.id));
      if (!items.length) return;
      set({ clipboard: structuredClone(items) });
      s.toast(`已复制 ${items.length} 个控件`, 'info');
    },
    cutSelected: () => {
      get().copySelected();
      get().deleteSelected();
    },
    pasteClipboard: () => {
      const s = get();
      const page = s.project.pages.find((p) => p.id === s.activePageId);
      if (!page || !s.clipboard.length) return;
      const { width, height } = screenDims(s.project.screen);
      const copies = remapCopiedWidgets(s.clipboard, page, 16).map((w) => ({
        ...w,
        x: Math.max(0, Math.min(width - w.w, w.x)),
        y: Math.max(0, Math.min(height - w.h, w.y)),
      }));
      commit((d) => { currentPage(d).widgets.push(...copies); });
      set({ selectedIds: copies.map((w) => w.id) });
    },
    duplicateSelected: () => {
      const s = get();
      const page = s.project.pages.find((p) => p.id === s.activePageId);
      if (!page) return;
      const items = page.widgets.filter((w) => s.selectedIds.includes(w.id));
      if (!items.length) return;
      const copies = remapCopiedWidgets(items, page, 12);
      commit((d) => { currentPage(d).widgets.push(...copies); });
      set({ selectedIds: copies.map((w) => w.id) });
    },
    toggleWidgetVisible: (id) => commit((d) => {
      for (const p of d.pages) { const w = p.widgets.find((x) => x.id === id); if (w) w.visible = !w.visible; }
    }),
    toggleWidgetLock: (id) => commit((d) => {
      for (const p of d.pages) { const w = p.widgets.find((x) => x.id === id); if (w) w.locked = !w.locked; }
      const w = findWidgetIn(get().project, id);
      if (w && !w.locked) set({ selectedIds: get().selectedIds.filter((x) => x !== id) });
    }),
    renameWidget: (id, name) => commit((d) => {
      for (const p of d.pages) { const w = p.widgets.find((x) => x.id === id); if (w) w.name = name; }
    }),
    moveLayer: (id, dir) => commit((d) => {
      const widgets = currentPage(d).widgets;
      const i = widgets.findIndex((w) => w.id === id);
      if (i < 0) return;
      if (dir === 'up' && i < widgets.length - 1) [widgets[i], widgets[i + 1]] = [widgets[i + 1], widgets[i]];
      if (dir === 'down' && i > 0) [widgets[i - 1], widgets[i]] = [widgets[i], widgets[i - 1]];
      if (dir === 'top' && i < widgets.length - 1) { const [w] = widgets.splice(i, 1); widgets.push(w); }
      if (dir === 'bottom' && i > 0) { const [w] = widgets.splice(i, 1); widgets.unshift(w); }
    }),
    reorderLayer: (dragId, targetId, position) => commit((d) => {
      const widgets = currentPage(d).widgets;
      const from = widgets.findIndex((w) => w.id === dragId);
      if (from < 0 || dragId === targetId) return;
      const [moved] = widgets.splice(from, 1);
      let to = widgets.findIndex((w) => w.id === targetId);
      if (to < 0) { widgets.splice(from, 0, moved); return; }
      if (position === 'above') to += 1;
      widgets.splice(to, 0, moved);
    }),
    alignSelected: (kind) => {
      const s = get();
      const page = s.project.pages.find((p) => p.id === s.activePageId);
      if (!page) return;
      const items = page.widgets.filter((w) => s.selectedIds.includes(w.id));
      if (items.length < 2) { s.toast('请至少选择两个控件再对齐', 'warn'); return; }
      const { width, height } = screenDims(s.project.screen);
      const patches: Record<string, Partial<Widget>> = {};
      if (kind === 'left' || kind === 'right' || kind === 'hcenter') {
        const bounds = kind === 'hcenter' ? { x1: 0, x2: width } : { x1: Math.min(...items.map((w) => w.x)), x2: Math.max(...items.map((w) => w.x + w.w)) };
        for (const w of items) {
          if (kind === 'left') patches[w.id] = { x: bounds.x1 };
          else if (kind === 'right') patches[w.id] = { x: bounds.x2 - w.w };
          else patches[w.id] = { x: Math.round((bounds.x1 + bounds.x2) / 2 - w.w / 2) };
        }
      } else {
        const bounds = kind === 'vcenter' ? { y1: 0, y2: height } : { y1: Math.min(...items.map((w) => w.y)), y2: Math.max(...items.map((w) => w.y + w.h)) };
        for (const w of items) {
          if (kind === 'top') patches[w.id] = { y: bounds.y1 };
          else if (kind === 'bottom') patches[w.id] = { y: bounds.y2 - w.h };
          else patches[w.id] = { y: Math.round((bounds.y1 + bounds.y2) / 2 - w.h / 2) };
        }
      }
      s.updateWidgets(patches);
    },
    distributeSelected: (axis) => {
      const s = get();
      const page = s.project.pages.find((p) => p.id === s.activePageId);
      if (!page) return;
      const items = page.widgets.filter((w) => s.selectedIds.includes(w.id));
      if (items.length < 3) { s.toast('请至少选择三个控件再均匀分布', 'warn'); return; }
      const pos = (w: Widget) => (axis === 'h' ? w.x : w.y);
      const size = (w: Widget) => (axis === 'h' ? w.w : w.h);
      const sorted = [...items].sort((a, b) => pos(a) - pos(b));
      const start = pos(sorted[0]) + size(sorted[0]);
      const end = pos(sorted[sorted.length - 1]);
      const totalSize = sorted.slice(1, -1).reduce((n, w) => n + size(w), 0);
      const gap = (end - start - totalSize) / (sorted.length - 1);
      const patches: Record<string, Partial<Widget>> = {};
      let cursor = start + gap;
      for (const w of sorted.slice(1, -1)) {
        patches[w.id] = axis === 'h' ? { x: Math.round(cursor) } : { y: Math.round(cursor) };
        cursor += size(w) + gap;
      }
      s.updateWidgets(patches);
    },
    sizeSelected: (kind) => {
      const s = get();
      const page = s.project.pages.find((p) => p.id === s.activePageId);
      if (!page) return;
      const items = page.widgets.filter((w) => s.selectedIds.includes(w.id));
      if (items.length < 2) { s.toast('请至少选择两个控件再统一尺寸', 'warn'); return; }
      const target = kind === 'w' ? Math.max(...items.map((w) => w.w)) : Math.max(...items.map((w) => w.h));
      const patches: Record<string, Partial<Widget>> = {};
      for (const w of items) patches[w.id] = kind === 'w' ? { w: target } : { h: target };
      s.updateWidgets(patches);
    },

    addVariable: (type = 'int') => {
      const s = get();
      let i = s.project.variables.length + 1;
      let name = `var_${i}`;
      const names = new Set(s.project.variables.map((v) => v.name));
      while (names.has(name)) name = `var_${++i}`;
      const v = createVariable(name, type, type === 'bool' ? 'false' : type === 'string' ? '' : '0');
      commit((d) => { d.variables.push(v); });
      set({ leftTab: 'variables' });
    },
    updateVariable: (id, patch) => commit((d) => {
      const v = d.variables.find((x) => x.id === id);
      if (!v) return;
      if (patch.name !== undefined) {
        const clean = patch.name.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');
        const others = d.variables.filter((x) => x.id !== id);
        let candidate = clean || `var_${others.length + 1}`;
        if (/^\d/.test(candidate)) candidate = `_${candidate}`;
        let n = 1;
        const base = candidate;
        while (others.some((x) => x.name === candidate)) candidate = `${base}_${++n}`;
        patch = { ...patch, name: candidate };
      }
      Object.assign(v, patch);
    }),
    removeVariable: (id) => {
      commit((d) => {
        d.variables = d.variables.filter((v) => v.id !== id);
        for (const p of d.pages) for (const w of p.widgets) {
          if (w.binding?.variableId === id) w.binding = null;
          for (const ev of w.events) ev.actions = ev.actions.filter((a) => !((a.type === 'set_var' || a.type === 'add_var') && a.variableId === id));
          if (w.type === 'menu' && w.menuEntries) w.menuEntries = clearMenuVarRefs(w.menuEntries, id);
        }
        for (const flow of d.flows ?? []) {
          for (const node of flow.nodes) if (node.config.variableId === id) node.config.variableId = '';
        }
      });
    },

    addAsset: (asset) => {
      commit((d) => { d.assets.push(asset); });
    },
    removeAsset: (id) => {
      commit((d) => {
        d.assets = d.assets.filter((a) => a.id !== id);
        for (const p of d.pages) for (const w of p.widgets) {
          if (w.type === 'image' && w.imageAssetId === id) w.imageAssetId = '';
          if (w.fontFamily === id) w.fontFamily = 'default';
        }
      });
    },
    renameAsset: (id, name) => commit((d) => { const a = d.assets.find((x) => x.id === id); if (a) a.name = name; }),

    addEvent: (widgetId, trigger = 'click') => {
      commit((d) => {
        for (const p of d.pages) {
          const w = p.widgets.find((x) => x.id === widgetId);
          if (w) {
            const ev = createEvent(trigger, []);
            w.events.push(ev);
          }
        }
      });
    },
    updateEvent: (widgetId, eventId, patch) => commit((d) => {
      for (const p of d.pages) {
        const w = p.widgets.find((x) => x.id === widgetId);
        const ev = w?.events.find((e) => e.id === eventId);
        if (ev) Object.assign(ev, patch);
      }
    }),
    removeEvent: (widgetId, eventId) => commit((d) => {
      for (const p of d.pages) {
        const w = p.widgets.find((x) => x.id === widgetId);
        if (w) w.events = w.events.filter((e) => e.id !== eventId);
      }
    }),
    addAction: (widgetId, eventId, action) => commit((d) => {
      for (const p of d.pages) {
        const w = p.widgets.find((x) => x.id === widgetId);
        const ev = w?.events.find((e) => e.id === eventId);
        if (ev) ev.actions.push(action);
      }
    }),
    updateAction: (widgetId, eventId, index, action) => commit((d) => {
      for (const p of d.pages) {
        const w = p.widgets.find((x) => x.id === widgetId);
        const ev = w?.events.find((e) => e.id === eventId);
        if (ev && ev.actions[index]) ev.actions[index] = action;
      }
    }),
    removeAction: (widgetId, eventId, index) => commit((d) => {
      for (const p of d.pages) {
        const w = p.widgets.find((x) => x.id === widgetId);
        const ev = w?.events.find((e) => e.id === eventId);
        if (ev) ev.actions.splice(index, 1);
      }
    }),

    updateScreen: (patch) => {
      const before = get().project.screen;
      const next: ScreenConfig = { ...before, ...patch };
      if (next.preset === '480x272') { next.baseWidth = 480; next.baseHeight = 272; }
      if (next.preset === '800x480') { next.baseWidth = 800; next.baseHeight = 480; }
      next.baseWidth = Math.max(64, Math.min(4096, Math.round(next.baseWidth)));
      next.baseHeight = Math.max(64, Math.min(4096, Math.round(next.baseHeight)));
      const dims = screenDims(next);
      commit((d) => {
        d.screen = next;
        for (const p of d.pages) for (const w of p.widgets) {
          w.x = Math.max(0, Math.min(dims.width - Math.min(w.w, dims.width), w.x));
          w.y = Math.max(0, Math.min(dims.height - Math.min(w.h, dims.height), w.y));
          w.w = Math.min(w.w, dims.width);
          w.h = Math.min(w.h, dims.height);
        }
      });
      setTimeout(() => get().fitView(), 0);
    },
    updateUserCode: (patch) => commit((d) => { d.userCode = { ...d.userCode, ...patch }; }),

    // ----- 自动布局父子关系 -----
    setWidgetParent: (id, parentId) => {
      commit((d) => {
        const p = d.pages.find((x) => x.widgets.some((w) => w.id === id));
        const w = p?.widgets.find((x) => x.id === id);
        if (!p || !w) return;
        if (w.parentId === parentId) return;
        if (parentId) {
          if (parentId === id) return;
          const parent = p.widgets.find((x) => x.id === parentId);
          if (!parent || parent.type !== 'panel') return;
          // 防止父子循环
          let cur: string | null | undefined = parent.parentId;
          let guard = 0;
          while (cur && guard++ < 64) {
            if (cur === id) return;
            cur = p.widgets.find((x) => x.id === cur)?.parentId;
          }
        }
        // 脱离自动布局容器时，把当前布局位置固化为绝对坐标
        if (!parentId && w.parentId) {
          const rect = effectiveRects(p).get(id);
          if (rect) { w.x = rect.x; w.y = rect.y; }
        }
        w.parentId = parentId;
      });
    },
    setWidgetLayout: (id, layout) => commit((d) => {
      const p = d.pages.find((x) => x.widgets.some((w) => w.id === id));
      const w = p?.widgets.find((x) => x.id === id);
      if (!w || w.type !== 'panel') return;
      if (layout && layout.type !== 'none') w.layout = layout;
      else delete w.layout;
    }),

    // ----- 设计令牌主题 -----
    setActiveTheme: (id) => commit((d) => {
      if ((d.themes ?? []).some((t) => t.id === id)) d.activeThemeId = id;
    }),
    addTheme: (name, baseId) => {
      const s = get();
      const base = (s.project.themes ?? []).find((t) => t.id === (baseId ?? s.project.activeThemeId)) ?? (s.project.themes ?? [])[0];
      const theme = makeTheme(newId('theme'), name || `主题 ${(s.project.themes?.length ?? 0) + 1}`, base);
      commit((d) => {
        if (!d.themes) d.themes = [];
        d.themes.push(theme);
      });
      return theme.id;
    },
    updateTheme: (id, patch) => commit((d) => {
      const t = (d.themes ?? []).find((x) => x.id === id);
      if (t) Object.assign(t, patch);
    }),
    updateThemeToken: (themeId, token, color) => commit((d) => {
      const t = (d.themes ?? []).find((x) => x.id === themeId);
      if (t) t.tokens = { ...(t.tokens ?? {}), [token]: color };
    }),
    removeTheme: (id) => {
      const s = get();
      if ((s.project.themes ?? []).length <= 1) { s.toast('至少保留一个主题', 'warn'); return; }
      commit((d) => {
        d.themes = (d.themes ?? []).filter((t) => t.id !== id);
        if (d.activeThemeId === id) d.activeThemeId = d.themes[0].id;
      });
    },

    // ----- 通信配置 -----
    addCommConnection: (protocol = 'modbus_rtu') => {
      const s = get();
      const n = (s.project.comm?.connections?.length ?? 0) + 1;
      const base: CommConnection = { id: newId('conn'), name: `连接 ${n}`, protocol };
      if (protocol === 'modbus_rtu') Object.assign(base, { slaveId: 1, baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1 });
      else if (protocol === 'modbus_tcp') Object.assign(base, { host: '192.168.1.10', port: 502, slaveId: 1 });
      else if (protocol === 'uart') Object.assign(base, { baudRate: 115200, dataBits: 8, parity: 'none', stopBits: 1 });
      else Object.assign(base, { canBitrate: 500000 });
      commit((d) => {
        if (!d.comm) d.comm = { connections: [] };
        d.comm.connections.push(base);
      });
      return base.id;
    },
    updateCommConnection: (id, patch) => commit((d) => {
      if (!d.comm) d.comm = { connections: [] };
      const c = d.comm.connections.find((x) => x.id === id);
      if (c) Object.assign(c, patch);
    }),
    removeCommConnection: (id) => commit((d) => {
      if (!d.comm) return;
      d.comm.connections = d.comm.connections.filter((c) => c.id !== id);
      for (const v of d.variables) if (v.comm?.connectionId === id) v.comm = null;
    }),

    // ----- 逻辑流程 -----
    addFlow: (name) => {
      const flow = createFlow(name, get().project.flows ?? []);
      commit((d) => {
        if (!d.flows) d.flows = [];
        d.flows.push(flow);
      });
      return flow.id;
    },
    updateFlow: (id, patch) => commit((d) => {
      const f = (d.flows ?? []).find((x) => x.id === id);
      if (f) Object.assign(f, patch);
    }),
    removeFlow: (id) => commit((d) => {
      d.flows = (d.flows ?? []).filter((f) => f.id !== id);
    }),
    addFlowNode: (flowId, type, x, y) => {
      const flow = (get().project.flows ?? []).find((f) => f.id === flowId);
      if (!flow) return null;
      const node = createFlowNode(type, x, y, flow.nodes);
      commit((d) => {
        const f = (d.flows ?? []).find((x2) => x2.id === flowId);
        if (f) f.nodes.push(node);
      });
      return node.id;
    },
    updateFlowNode: (flowId, nodeId, patch, configPatch) => commit((d) => {
      const f = (d.flows ?? []).find((x) => x.id === flowId);
      const n = f?.nodes.find((x) => x.id === nodeId);
      if (!n) return;
      if (patch) Object.assign(n, patch);
      if (configPatch) n.config = { ...n.config, ...configPatch };
    }),
    removeFlowNode: (flowId, nodeId) => commit((d) => {
      const f = (d.flows ?? []).find((x) => x.id === flowId);
      if (!f) return;
      f.nodes = f.nodes.filter((n) => n.id !== nodeId);
      f.edges = f.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
    }),
    addFlowEdge: (flowId, from, port, to) => commit((d) => {
      const f = (d.flows ?? []).find((x) => x.id === flowId);
      if (!f || from === to) return;
      if (!f.nodes.some((n) => n.id === from) || !f.nodes.some((n) => n.id === to)) return;
      // 一个输出端口只保留一条连线（重新连线即替换）
      f.edges = f.edges.filter((e) => !(e.from === from && e.port === port));
      f.edges.push({ id: newId('edge'), from, port, to });
    }),
    removeFlowEdge: (flowId, edgeId) => commit((d) => {
      const f = (d.flows ?? []).find((x) => x.id === flowId);
      if (f) f.edges = f.edges.filter((e) => e.id !== edgeId);
    }),

    // ----- 扩展：自定义图形库 / 3D 姿态模拟配置 -----
    addCustomShape: (name, points, closed = true) => {
      const s = get();
      const shape: CustomShape = {
        id: newId('cshape'),
        name: name.trim() || `自定义图形 ${(s.project.customShapes?.length ?? 0) + 1}`,
        points: points.map(([x, y]) => [clamp01(x), clamp01(y)] as [number, number]),
        closed,
      };
      commit((d) => {
        if (!d.customShapes) d.customShapes = [];
        d.customShapes.push(shape);
      });
      return shape.id;
    },
    updateCustomShape: (id, patch) => commit((d) => {
      const s = (d.customShapes ?? []).find((x) => x.id === id);
      if (!s) return;
      if (patch.name !== undefined) s.name = patch.name;
      if (patch.closed !== undefined) s.closed = patch.closed;
      if (patch.points) s.points = patch.points.map(([x, y]) => [clamp01(x), clamp01(y)] as [number, number]);
    }),
    removeCustomShape: (id) => commit((d) => {
      d.customShapes = (d.customShapes ?? []).filter((x) => x.id !== id);
    }),
    addShapeWidget: (points, name, closed = true) => {
      const s = get();
      const page = s.project.pages.find((p) => p.id === s.activePageId);
      if (!page || points.length < 2) return null;
      const { width, height } = screenDims(s.project.screen);
      const w = createWidget('shape', 0, 0, page.widgets, s.project.assets.find((a) => a.kind === 'font')?.id ?? 'default');
      w.w = 140;
      w.h = 120;
      w.shapeKind = closed ? 'polygon' : 'line';
      w.shapePoints = points.map(([x, y]) => [clamp01(x), clamp01(y)] as [number, number]);
      if (name) w.name = name;
      if (!closed) {
        w.bgOpacity = 0;
        w.borderWidth = 4;
      }
      w.x = Math.max(0, Math.min(width - w.w, Math.round((width - w.w) / 2) + (page.widgets.length % 5) * 10));
      w.y = Math.max(0, Math.min(height - w.h, Math.round((height - w.h) / 2) + (page.widgets.length % 5) * 10));
      commit((d) => { currentPage(d).widgets.push(w); });
      set({ selectedIds: [w.id] });
      return w.id;
    },
    updateImuSim: (patch) => commit((d) => {
      d.imuSim = { ...(d.imuSim ?? { mode: 'manual', amplitude: 35, periodMs: 3000 }), ...patch };
    }),
  };
});

export function validateCurrentProject(project: Project) {
  return validateProject(project);
}

export function loadRecentsSafe() {
  return loadRecent();
}

export { snapValue };
