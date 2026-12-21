import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useEditor } from './store/editorStore';
import TopBar from './components/TopBar';
import LeftPanel from './components/LeftPanel';
import DesignCanvas from './components/DesignCanvas';
import RightPanel from './components/RightPanel';
import ModalHost from './components/Modals';
import PreviewSimulator from './components/PreviewSimulator';
import { ensureFontLoaded } from './core/assets';
import { saveProjectAsFile, saveProjectFile, loadProjectFromFile, loadProjectText } from './core/fileOps';
import { getDesktop } from './core/desktop';
import { screenDims } from './core/defaults';
import type { Widget } from './types';

export default function App() {
  const theme = useEditor((s) => s.theme);
  const mode = useEditor((s) => s.mode);
  const leftVisible = useEditor((s) => s.leftVisible);
  const rightVisible = useEditor((s) => s.rightVisible);
  const leftWidth = useEditor((s) => s.leftWidth);
  const rightWidth = useEditor((s) => s.rightWidth);
  const project = useEditor((s) => s.project);
  const activePageId = useEditor((s) => s.activePageId);
  const selectedIds = useEditor((s) => s.selectedIds);
  const zoom = useEditor((s) => s.zoom);
  const toasts = useEditor((s) => s.toasts);
  const lastSavedAt = useEditor((s) => s.lastSavedAt);
  const dismissToast = useEditor((s) => s.dismissToast);
  const modal = useEditor((s) => s.modal);

  const fileRef = useRef<HTMLInputElement>(null);
  const [fontVersion, setFontVersion] = useState(0);
  const [dragSide, setDragSide] = useState<'left' | 'right' | null>(null);

  const activePage = project.pages.find((p) => p.id === activePageId) ?? project.pages[0];
  const dims = screenDims(project.screen);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // 工程中的字体素材：加载为 Web Font 并触发一次重绘，保证画布 / 仿真 / 导出使用真实字体
  useEffect(() => {
    let cancelled = false;
    const fonts = project.assets.filter((a) => a.kind === 'font');
    if (!fonts.length) return;
    Promise.allSettled(fonts.map((f) => ensureFontLoaded(f))).then((results) => {
      if (cancelled) return;
      setFontVersion((v) => v + 1);
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed > 0) useEditor.getState().toast(`${failed} 个字体素材加载失败，画布将使用系统字体回退显示`, 'warn');
    });
    return () => { cancelled = true; };
  }, [project.assets]);

  const openFilePicker = useCallback(() => {
    const desktop = getDesktop();
    if (!desktop) { fileRef.current?.click(); return; }
    void (async () => {
      try {
        const res = await desktop.openProject();
        if (res.error) useEditor.getState().toast(`打开工程失败：${res.error}`, 'error');
        else if (!res.canceled && res.content) await loadProjectText(res.content);
      } catch (err) {
        useEditor.getState().toast(`打开工程失败：${(err as Error).message}`, 'error');
      }
    })();
  }, []);

  // Electron 原生菜单 / 打开文件事件桥接
  useEffect(() => {
    const desktop = getDesktop();
    if (!desktop) return;
    const offOpen = desktop.onOpenProjectFile((payload) => {
      if (payload?.content) void loadProjectText(payload.content);
    });
    const offMenu = desktop.onMenuAction((action) => {
      const st = useEditor.getState();
      if (action === 'new') st.openModal('newproject');
      else if (action === 'save') void saveProjectFile();
      else if (action === 'saveAs') void saveProjectAsFile();
      else if (action === 'export') st.openModal('export');
      else if (action === 'preview') st.setMode('preview');
      else if (action === 'undo') st.undo();
      else if (action === 'redo') st.redo();
    });
    return () => { offOpen?.(); offMenu?.(); };
  }, []);

  // 全局快捷键
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useEditor.getState();
      const target = e.target as HTMLElement | null;
      const isTyping = !!target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
      );
      if (e.key === 'Escape') {
        if (st.modal) return; // 弹窗自行处理 Esc
        if (st.mode === 'preview') { e.preventDefault(); st.setMode('design'); return; }
        if (isTyping) { (target as HTMLElement).blur(); return; }
        if (st.selectedIds.length) st.setSelection([]);
        return;
      }
      if (st.modal || st.mode === 'preview' || isTyping) return;

      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (ctrl) {
        if (key === 'n') { e.preventDefault(); st.openModal('newproject'); return; }
        if (key === 'o') { e.preventDefault(); openFilePicker(); return; }
        if (key === 's') { e.preventDefault(); if (e.shiftKey) void saveProjectAsFile(); else void saveProjectFile(); return; }
        if (key === 'e') { e.preventDefault(); st.openModal('export'); return; }
        if (key === 'z') { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo(); return; }
        if (key === 'y') { e.preventDefault(); st.redo(); return; }
        if (key === 'c') { e.preventDefault(); st.copySelected(); return; }
        if (key === 'x') { e.preventDefault(); st.cutSelected(); return; }
        if (key === 'v') { e.preventDefault(); st.pasteClipboard(); return; }
        if (key === 'd') { e.preventDefault(); st.duplicateSelected(); return; }
        if (key === 'a') { e.preventDefault(); st.selectAll(); return; }
        if (key === 'g') { e.preventDefault(); if (e.shiftKey) st.toggleSnap(); else st.toggleGrid(); return; }
        if (key === '0') { e.preventDefault(); st.fitView(); return; }
        if (key === '1') { e.preventDefault(); st.zoom100(); return; }
        if (key === '=' || key === '+') { e.preventDefault(); st.zoomBy(1.2); return; }
        if (key === '-' || key === '_') { e.preventDefault(); st.zoomBy(1 / 1.2); return; }
        return;
      }
      if (e.key === 'F5') { e.preventDefault(); st.setMode('preview'); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); st.deleteSelected(); return; }
      if (e.key === '?' ) { e.preventDefault(); st.openModal('shortcuts'); return; }
      if (e.key.startsWith('Arrow') && st.selectedIds.length) {
        e.preventDefault();
        const page = st.project.pages.find((p) => p.id === st.activePageId);
        if (!page) return;
        const stepPx = e.shiftKey ? 8 : 1;
        const dx = e.key === 'ArrowLeft' ? -stepPx : e.key === 'ArrowRight' ? stepPx : 0;
        const dy = e.key === 'ArrowUp' ? -stepPx : e.key === 'ArrowDown' ? stepPx : 0;
        if (!dx && !dy) return;
        const { width, height } = screenDims(st.project.screen);
        const patches: Record<string, Partial<Widget>> = {};
        for (const w of page.widgets) {
          if (!st.selectedIds.includes(w.id) || w.locked) continue;
          patches[w.id] = {
            x: Math.max(0, Math.min(width - w.w, w.x + dx)),
            y: Math.max(0, Math.min(height - w.h, w.y + dy)),
          };
        }
        if (Object.keys(patches).length) st.updateWidgets(patches);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openFilePicker]);

  const startResize = (side: 'left' | 'right') => (e: React.PointerEvent) => {
    e.preventDefault();
    const st = useEditor.getState();
    const startX = e.clientX;
    const startW = side === 'left' ? st.leftWidth : st.rightWidth;
    setDragSide(side);
    document.body.style.cursor = 'col-resize';
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (side === 'left') useEditor.getState().setLeftWidth(startW + dx);
      else useEditor.getState().setRightWidth(startW - dx);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      setDragSide(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const fmtSaved = (() => {
    if (!lastSavedAt) return '尚未自动保存';
    const d = new Date(lastSavedAt);
    const p = (n: number) => String(n).padStart(2, '0');
    return `已自动保存 ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  })();

  return (
    <div className="app" data-mode={mode}>
      <TopBar onOpenFile={openFilePicker} />

      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        data-testid="open-project-input"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) await loadProjectFromFile(f);
          e.target.value = '';
        }}
      />

      <div className="workspace">
        {leftVisible && (
          <>
            <div className="left-panel" style={{ width: leftWidth }} data-testid="left-panel">
              <LeftPanel />
            </div>
            <div className={`resize-handle ${dragSide === 'left' ? 'dragging' : ''}`} onPointerDown={startResize('left')} title="拖动调整左侧面板宽度" />
          </>
        )}
        <DesignCanvas key={fontVersion} />
        {rightVisible && (
          <>
            <div className={`resize-handle ${dragSide === 'right' ? 'dragging' : ''}`} onPointerDown={startResize('right')} title="拖动调整右侧属性面板宽度" />
            <div className="right-dock" style={{ width: rightWidth }} data-testid="right-dock">
              <RightPanel />
            </div>
          </>
        )}
      </div>

      <footer className="statusbar" data-testid="statusbar">
        <span><i className="dot" />就绪</span>
        <span className="sep" />
        <span>页面 {project.pages.length}</span>
        <span>当前：{activePage?.name ?? '-'}（{activePage?.widgets.length ?? 0} 控件）</span>
        <span>已选 {selectedIds.length}</span>
        <span className="sep" />
        <span>{dims.width} × {dims.height} · RGB565</span>
        <span>缩放 {Math.round(zoom * 100)}%</span>
        <span>变量 {project.variables.length}</span>
        <span className="sep" />
        <span>{fmtSaved}</span>
        <span className="spacer" />
        <span>LVGL 8.3.11 代码生成</span>
        <span className="sep" />
        <span>{modal ? '弹窗打开' : mode === 'preview' ? '运行预览中' : '设计模式'}</span>
      </footer>

      {mode === 'preview' && <PreviewSimulator />}
      <ModalHost />

      <div className="toast-stack" data-testid="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} data-testid={`toast-${t.kind}`}>
            {t.kind === 'success' ? <CheckCircle2 size={15} style={{ flex: '0 0 auto', color: 'var(--green)', marginTop: 1 }} />
              : t.kind === 'error' || t.kind === 'warn' ? <AlertTriangle size={15} style={{ flex: '0 0 auto', color: t.kind === 'error' ? 'var(--red)' : 'var(--amber)', marginTop: 1 }} />
                : <Info size={15} style={{ flex: '0 0 auto', color: 'var(--accent-2)', marginTop: 1 }} />}
            <span style={{ flex: 1 }}>{t.message}</span>
            <button className="close" onClick={() => dismissToast(t.id)} title="关闭提示"><X size={13} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}
