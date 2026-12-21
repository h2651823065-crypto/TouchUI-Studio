import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Boxes, FilePlus, FolderOpen, Save, Undo2, Redo2, Play, Download, Sun, Moon, PanelLeft, PanelRight,
  Settings, History, Keyboard, Info, Code2, ChevronDown, Workflow, Palette, Cable, Sparkles, Library,
  Puzzle, Usb, Rotate3d,
} from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { saveProjectFile, saveProjectAsFile } from '../core/fileOps';
import { serializeProject } from '../core/projectIO';

interface MenuEntry {
  sep?: boolean;
  label?: string;
  shortcut?: string;
  onClick?: () => void;
  disabled?: boolean;
  checked?: boolean;
  icon?: ReactNode;
  testId?: string;
}

interface MenuDef {
  id: string;
  label: string;
  items: MenuEntry[];
}

export default function TopBar({ onOpenFile }: { onOpenFile: () => void }) {
  const project = useEditor((s) => s.project);
  const mode = useEditor((s) => s.mode);
  const theme = useEditor((s) => s.theme);
  const leftVisible = useEditor((s) => s.leftVisible);
  const rightVisible = useEditor((s) => s.rightVisible);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const selectedCount = useEditor((s) => s.selectedIds.length);
  const clipboardCount = useEditor((s) => s.clipboard.length);
  const showGrid = useEditor((s) => s.showGrid);
  const snapEnabled = useEditor((s) => s.snapEnabled);
  const showGuides = useEditor((s) => s.showGuides);

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState(project.name);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setNameDraft(project.name); }, [project.name]);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenMenu(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const st = () => useEditor.getState();

  const commitName = () => {
    const next = nameDraft.trim() || '未命名工程';
    if (next !== project.name) st().setProjectName(next);
    setNameDraft(next);
  };

  const menus: MenuDef[] = [
    {
      id: 'file',
      label: '文件',
      items: [
        { label: '新建工程…', shortcut: 'Ctrl+N', icon: <FilePlus size={14} />, onClick: () => st().openModal('newproject'), testId: 'menu-new' },
        { label: '从模板库新建…', icon: <Library size={14} />, onClick: () => st().openModal('templates'), testId: 'menu-templates' },
        { label: '打开工程…', shortcut: 'Ctrl+O', icon: <FolderOpen size={14} />, onClick: onOpenFile, testId: 'menu-open' },
        { sep: true },
        { label: '保存工程（下载 JSON）', shortcut: 'Ctrl+S', icon: <Save size={14} />, onClick: () => saveProjectFile(), testId: 'menu-save' },
        { label: '另存为工程副本', shortcut: 'Ctrl+Shift+S', icon: <Save size={14} />, onClick: () => saveProjectAsFile(), testId: 'menu-save-as' },
        { sep: true },
        { label: '导出 LVGL 8.3 代码…', shortcut: 'Ctrl+E', icon: <Code2 size={14} />, onClick: () => st().openModal('export'), testId: 'menu-export' },
        { label: '版本快照…', icon: <History size={14} />, onClick: () => st().openModal('versions') },
        { label: '屏幕与输出设置…', icon: <Settings size={14} />, onClick: () => st().openModal('screen'), testId: 'menu-screen' },
        { sep: true },
        { label: '用户 C 代码（ui_user.c / .h）…', icon: <Code2 size={14} />, onClick: () => st().openModal('usercode'), testId: 'menu-usercode' },
      ],
    },
    {
      id: 'edit',
      label: '编辑',
      items: [
        { label: '撤销', shortcut: 'Ctrl+Z', icon: <Undo2 size={14} />, disabled: !canUndo, onClick: () => st().undo() },
        { label: '重做', shortcut: 'Ctrl+Shift+Z', icon: <Redo2 size={14} />, disabled: !canRedo, onClick: () => st().redo() },
        { sep: true },
        { label: '复制', shortcut: 'Ctrl+C', disabled: selectedCount === 0, onClick: () => st().copySelected() },
        { label: '剪切', shortcut: 'Ctrl+X', disabled: selectedCount === 0, onClick: () => st().cutSelected() },
        { label: '粘贴', shortcut: 'Ctrl+V', disabled: clipboardCount === 0, onClick: () => st().pasteClipboard() },
        { label: '原地复制（副本）', shortcut: 'Ctrl+D', disabled: selectedCount === 0, onClick: () => st().duplicateSelected() },
        { label: '删除选中', shortcut: 'Delete', disabled: selectedCount === 0, onClick: () => st().deleteSelected() },
        { sep: true },
        { label: '全选', shortcut: 'Ctrl+A', onClick: () => st().selectAll() },
        { label: '取消选择', shortcut: 'Esc', disabled: selectedCount === 0, onClick: () => st().setSelection([]) },
      ],
    },
    {
      id: 'view',
      label: '视图',
      items: [
        { label: '适应画布', shortcut: 'Ctrl+0', onClick: () => st().fitView() },
        { label: '实际像素 100%', shortcut: 'Ctrl+1', onClick: () => st().zoom100() },
        { label: '放大', shortcut: 'Ctrl+=', onClick: () => st().zoomBy(1.2) },
        { label: '缩小', shortcut: 'Ctrl+-', onClick: () => st().zoomBy(1 / 1.2) },
        { sep: true },
        { label: '显示网格', shortcut: 'Ctrl+G', checked: showGrid, onClick: () => st().toggleGrid() },
        { label: '网格吸附 / 智能参考线', shortcut: 'Ctrl+Shift+G', checked: snapEnabled, onClick: () => st().toggleSnap() },
        { label: '显示对齐参考线', checked: showGuides, onClick: () => useEditor.setState({ showGuides: !showGuides }) },
        { sep: true },
        { label: '左侧面板', checked: leftVisible, onClick: () => st().toggleLeftPanel() },
        { label: '右侧属性面板', checked: rightVisible, onClick: () => st().toggleRightPanel() },
        { label: theme === 'dark' ? '切换为浅色主题' : '切换为深色主题', icon: theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />, onClick: () => st().setTheme(theme === 'dark' ? 'light' : 'dark') },
      ],
    },
    {
      id: 'tools',
      label: '工具',
      items: [
        { label: '运行预览 / 仿真', shortcut: 'F5', icon: <Play size={14} />, onClick: () => st().setMode('preview') },
        { label: '导出 LVGL 8.3 代码…', shortcut: 'Ctrl+E', icon: <Download size={14} />, onClick: () => st().openModal('export') },
        { sep: true },
        { label: '变量管理', icon: <Boxes size={14} />, onClick: () => { st().setLeftTab('variables'); if (!st().leftVisible) st().toggleLeftPanel(); } },
        { label: '素材管理', onClick: () => { st().setLeftTab('assets'); if (!st().leftVisible) st().toggleLeftPanel(); } },
        { label: '页面管理', onClick: () => { st().setLeftTab('pages'); if (!st().leftVisible) st().toggleLeftPanel(); } },
        { sep: true },
        { label: '扩展中心（自定义图形库）…', icon: <Puzzle size={14} />, onClick: () => st().openModal('extensions'), testId: 'menu-extensions' },
        { label: '串口调试（Web Serial / 回环模拟）…', icon: <Usb size={14} />, onClick: () => st().openModal('serial'), testId: 'menu-serial' },
        { label: '3D 姿态 / 陀螺仪模拟…', icon: <Rotate3d size={14} />, onClick: () => st().openModal('imu'), testId: 'menu-imu' },
        { sep: true },
        { label: '逻辑流程（节点画布）…', icon: <Workflow size={14} />, onClick: () => st().openModal('flows'), testId: 'menu-flows' },
        { label: '主题与设计令牌…', icon: <Palette size={14} />, onClick: () => st().openModal('themes'), testId: 'menu-themes' },
        { label: '通信配置（Modbus / UART / CAN）…', icon: <Cable size={14} />, onClick: () => st().openModal('comm'), testId: 'menu-comm' },
        { label: 'AI 助手（自带 API Key）…', icon: <Sparkles size={14} />, onClick: () => st().openModal('ai'), testId: 'menu-ai' },
        { sep: true },
        { label: '屏幕与输出设置…', icon: <Settings size={14} />, onClick: () => st().openModal('screen') },
        { label: '用户 C 代码…', onClick: () => st().openModal('usercode') },
      ],
    },
    {
      id: 'help',
      label: '帮助',
      items: [
        { label: '快捷键说明', shortcut: '?', icon: <Keyboard size={14} />, onClick: () => st().openModal('shortcuts') },
        { label: '关于 TouchUI Studio', icon: <Info size={14} />, onClick: () => st().openModal('about') },
      ],
    },
  ];

  return (
    <header className="topbar" data-testid="topbar">
      <div className="brand" title="TouchUI Studio">
        <div className="brand-mark"><Boxes size={16} /></div>
        <div>
          <div className="brand-name">TouchUI Studio</div>
        </div>
      </div>

      <div className="menu-root" ref={menuRef} style={{ display: 'flex' }}>
        {menus.map((m) => (
          <div className="menu-root" key={m.id}>
            <button
              className={`menu-trigger ${openMenu === m.id ? 'open' : ''}`}
              onClick={() => setOpenMenu(openMenu === m.id ? null : m.id)}
              onMouseEnter={() => { if (openMenu && openMenu !== m.id) setOpenMenu(m.id); }}
              data-testid={`menu-${m.id}`}
            >
              {m.label}
            </button>
            {openMenu === m.id && (
              <div className="dropdown-menu" role="menu">
                {m.items.map((it, idx) => it.sep ? (
                  <div className="menu-sep" key={idx} />
                ) : (
                  <button
                    key={idx}
                    className="menu-item"
                    role="menuitem"
                    disabled={it.disabled}
                    data-testid={it.testId}
                    onClick={() => { setOpenMenu(null); it.onClick?.(); }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      {it.checked !== undefined
                        ? <span className="menu-check">{it.checked ? '✓' : ''}</span>
                        : it.icon ? <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center', color: 'var(--muted)' }}>{it.icon}</span> : null}
                      {it.label}
                    </span>
                    {it.shortcut && <span className="shortcut">{it.shortcut}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <div style={{ width: 1, height: 20, background: 'var(--border)', margin: '0 4px' }} />

      <input
        className="project-name-input"
        value={nameDraft}
        onChange={(e) => setNameDraft(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { commitName(); (e.target as HTMLInputElement).blur(); }
          if (e.key === 'Escape') { setNameDraft(project.name); (e.target as HTMLInputElement).blur(); }
        }}
        title="工程名称（点击编辑，回车保存）"
        data-testid="project-name"
      />

      <div className="topbar-spacer" />

      <div className="tb-group">
        <button className="tb-btn icon tb-optional" title="新建工程 (Ctrl+N)" onClick={() => st().openModal('newproject')}><FilePlus size={15} /></button>
        <button className="tb-btn icon tb-optional" title="打开工程 (Ctrl+O)" onClick={onOpenFile}><FolderOpen size={15} /></button>
        <button className="tb-btn icon" title="保存工程：下载 .touchui.json (Ctrl+S)" onClick={() => saveProjectFile()} data-testid="tb-save"><Save size={15} /></button>
        <div className="tb-sep" />
        <button className="tb-btn icon" title="撤销 (Ctrl+Z)" disabled={!canUndo} onClick={() => st().undo()} data-testid="tb-undo"><Undo2 size={15} /></button>
        <button className="tb-btn icon" title="重做 (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => st().redo()} data-testid="tb-redo"><Redo2 size={15} /></button>
        <div className="tb-sep" />
      </div>

      <div className="tb-group tb-lab">
        <button className="tb-btn icon" title="扩展中心：自定义图形库 / 图形编辑器" onClick={() => st().openModal('extensions')} data-testid="tb-extensions"><Puzzle size={15} /></button>
        <button className="tb-btn icon" title="串口调试：Web Serial + 内置回环 Modbus 从站" onClick={() => st().openModal('serial')} data-testid="tb-serial"><Usb size={15} /></button>
        <button className="tb-btn icon" title="3D 姿态 / 陀螺仪模拟" onClick={() => st().openModal('imu')} data-testid="tb-imu"><Rotate3d size={15} /></button>
      </div>

      <div className="tb-group">
        <button
          className="tb-btn run"
          title="进入实时仿真预览 (F5)"
          disabled={mode === 'preview'}
          onClick={() => st().setMode('preview')}
          data-testid="tb-run"
        >
          <Play size={14} /> 运行预览
        </button>
        <button className="tb-btn primary" title="生成 LVGL 8.3 C 工程并打包 ZIP (Ctrl+E)" onClick={() => st().openModal('export')} data-testid="tb-export">
          <Download size={14} /> 导出代码
        </button>
      </div>

      <div className="tb-group">
        <button className={`tb-btn icon tb-optional ${leftVisible ? 'active' : ''}`} title="显示 / 隐藏左侧面板" onClick={() => st().toggleLeftPanel()}><PanelLeft size={15} /></button>
        <button className={`tb-btn icon tb-optional ${rightVisible ? 'active' : ''}`} title="显示 / 隐藏右侧属性面板" onClick={() => st().toggleRightPanel()}><PanelRight size={15} /></button>
        <button className="tb-btn icon" title={theme === 'dark' ? '切换为浅色主题' : '切换为深色主题'} onClick={() => st().setTheme(theme === 'dark' ? 'light' : 'dark')} data-testid="tb-theme">
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button className="tb-btn icon tb-optional" title="快捷键说明 (?)" onClick={() => st().openModal('shortcuts')}><Keyboard size={15} /></button>
      </div>
    </header>
  );
}

export { serializeProject };
