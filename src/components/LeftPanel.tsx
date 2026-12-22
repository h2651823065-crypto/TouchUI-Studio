import { useEffect, useRef, useState } from 'react';
import {
  Shapes, Files, Layers, ImagePlus, Braces, Plus, Copy, Trash2, Star, Eye, EyeOff, Lock, LockOpen,
  ChevronUp, ChevronDown, Upload, Check, X, Type, Image as ImageIcon, GripVertical, CircleDot, Puzzle,
} from 'lucide-react';
import { useEditor, type LeftTab } from '../store/editorStore';
import { CONTROL_META, PALETTE } from '../core/defaults';
import { formatBytes } from '../core/codegen/util';
import { importAssetFile, ensureFontLoaded } from '../core/assets';
import { collectFontChars } from '../core/codegen/context';
import type { WidgetType, UiVariable, Asset } from '../types';
import { WidgetTypeIcon } from './WidgetIcon';
import { parseCsvReplay } from '../core/replay';
import { tryParseExpr } from '../core/expr';

const TABS: { id: LeftTab; label: string; icon: typeof Shapes }[] = [
  { id: 'controls', label: '控件', icon: Shapes },
  { id: 'pages', label: '页面', icon: Files },
  { id: 'layers', label: '图层', icon: Layers },
  { id: 'assets', label: '素材', icon: ImagePlus },
  { id: 'variables', label: '变量', icon: Braces },
];

export default function LeftPanel() {
  const leftTab = useEditor((s) => s.leftTab);
  const setLeftTab = useEditor((s) => s.setLeftTab);
  return (
    <>
      <div className="tab-rail">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.id} className={`tab-btn ${leftTab === t.id ? 'active' : ''}`} onClick={() => setLeftTab(t.id)} title={t.label} data-testid={`tab-${t.id}`}>
              <Icon size={17} strokeWidth={1.8} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>
      <div className="left-content">
        {leftTab === 'controls' && <ControlsTab />}
        {leftTab === 'pages' && <PagesTab />}
        {leftTab === 'layers' && <LayersTab />}
        {leftTab === 'assets' && <AssetsTab />}
        {leftTab === 'variables' && <VariablesTab />}
      </div>
    </>
  );
}

function ControlsTab() {
  const addWidget = useEditor((s) => s.addWidget);
  const openModal = useEditor((s) => s.openModal);
  const customShapeCount = useEditor((s) => s.project.customShapes?.length ?? 0);
  const groups: Array<{ name: string; types: WidgetType[] }> = [
    { name: '基础控件', types: ['label', 'button', 'image', 'panel'] },
    { name: '输入控件', types: ['switch', 'slider', 'checkbox', 'dropdown', 'textarea', 'keypad', 'roller'] },
    { name: '显示控件', types: ['bar', 'arc', 'led', 'value', 'chart'] },
    { name: '高级控件', types: ['table', 'calendar', 'qrcode', 'list', 'menu'] },
    { name: '图形控件', types: ['shape'] },
  ];
  return (
    <>
      <div className="panel-head">
        <div className="panel-title"><Shapes size={14} /> 控件库 <span className="count">{Object.keys(CONTROL_META).length}</span></div>
        <button className="mini-btn" title="打开扩展：自定义图形库 / 串口调试 / 3D 姿态模拟" onClick={() => openModal('extensions')} data-testid="lib-open-extensions"><Puzzle size={14} /></button>
      </div>
      <div className="panel-body">
        {groups.map((g) => (
          <div className="lib-group" key={g.name}>
            <div className="lib-group-title">{g.name}{g.types.includes('shape') && <span style={{ color: 'var(--faint)', fontWeight: 400 }}>可自定义顶点</span>}</div>
            <div className="lib-grid">
              {g.types.map((type) => (
                <button
                  key={type}
                  className="lib-item"
                  title={`${CONTROL_META[type].desc}（点击添加，或拖拽到画布）`}
                  data-testid={`lib-${type}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-touchui-widget', type);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => addWidget(type)}
                >
                  <WidgetTypeIcon type={type} />
                  <span>{CONTROL_META[type].label.split(' ')[0]}</span>
                </button>
              ))}
            </div>
            {g.types.includes('shape') && (
              <button className="lib-ext-entry" onClick={() => openModal('extensions')} data-testid="lib-shape-library">
                <Puzzle size={13} />
                <span>自定义图形库 / 扩展中心</span>
                <span className="badge">{customShapeCount}</span>
              </button>
            )}
          </div>
        ))}
        <div className="lib-tip">
          提示：点击控件即可添加到当前页面中心，也可以直接拖拽到画布指定位置。所有控件均支持属性编辑、事件绑定与 LVGL 8.3 代码导出。
        </div>
      </div>
    </>
  );
}

function PagesTab() {
  const project = useEditor((s) => s.project);
  const activePageId = useEditor((s) => s.activePageId);
  const setActivePage = useEditor((s) => s.setActivePage);
  const addPage = useEditor((s) => s.addPage);
  const duplicatePage = useEditor((s) => s.duplicatePage);
  const deletePage = useEditor((s) => s.deletePage);
  const renamePage = useEditor((s) => s.renamePage);
  const setStartPage = useEditor((s) => s.setStartPage);
  const reorderPage = useEditor((s) => s.reorderPage);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const commit = (id: string) => {
    if (draft.trim()) renamePage(id, draft.trim());
    setEditing(null);
  };

  return (
    <>
      <div className="panel-head">
        <div className="panel-title"><Files size={14} /> 页面管理 <span className="count">{project.pages.length}</span></div>
        <button className="mini-btn" title="新建页面" onClick={() => addPage()} data-testid="add-page"><Plus size={15} /></button>
      </div>
      <div className="panel-body">
        {project.pages.map((p, idx) => (
          <div key={p.id} className={`row-item ${p.id === activePageId ? 'active' : ''}`} onClick={() => setActivePage(p.id)} data-testid={`page-item-${idx}`} data-page-name={p.name}>
            {editing === p.id ? (
              <input
                className="input"
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => commit(p.id)}
                onKeyDown={(e) => { if (e.key === 'Enter') commit(p.id); if (e.key === 'Escape') setEditing(null); }}
                onClick={(e) => e.stopPropagation()}
                style={{ height: 24 }}
              />
            ) : (
              <div
                className="name"
                onDoubleClick={(e) => { e.stopPropagation(); setEditing(p.id); setDraft(p.name); }}
                title="双击重命名"
              >
                {p.name}
              </div>
            )}
            {project.startPageId === p.id && <span className="badge blue" title="启动页面">启动</span>}
            <span className="meta">{p.widgets.length}</span>
            <div className="row-actions" onClick={(e) => e.stopPropagation()}>
              <button className="mini-btn" title="上移" onClick={() => reorderPage(p.id, -1)} disabled={idx === 0}><ChevronUp size={13} /></button>
              <button className="mini-btn" title="下移" onClick={() => reorderPage(p.id, 1)} disabled={idx === project.pages.length - 1}><ChevronDown size={13} /></button>
              <button className="mini-btn" title="设为启动页面" onClick={() => setStartPage(p.id)}><Star size={13} /></button>
              <button className="mini-btn" title="复制页面" onClick={() => duplicatePage(p.id)}><Copy size={13} /></button>
              <button className="mini-btn danger" title="删除页面" onClick={() => deletePage(p.id)}><Trash2 size={13} /></button>
            </div>
          </div>
        ))}
        <div className="lib-tip">双击页面名称可重命名；页面顺序即代码中的页面枚举顺序，可查看各页控件数量与启动页标记。</div>
      </div>
    </>
  );
}

function LayersTab() {
  const project = useEditor((s) => s.project);
  const activePageId = useEditor((s) => s.activePageId);
  const selectedIds = useEditor((s) => s.selectedIds);
  const select = useEditor((s) => s.select);
  const toggleVisible = useEditor((s) => s.toggleWidgetVisible);
  const toggleLock = useEditor((s) => s.toggleWidgetLock);
  const renameWidget = useEditor((s) => s.renameWidget);
  const moveLayer = useEditor((s) => s.moveLayer);
  const reorderLayer = useEditor((s) => s.reorderLayer);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; where: 'above' | 'below' } | null>(null);

  const page = project.pages.find((p) => p.id === activePageId);
  const widgets = page ? [...page.widgets].reverse() : [];

  const commitName = (id: string) => {
    if (draft.trim()) renameWidget(id, draft.trim());
    setEditing(null);
  };

  return (
    <>
      <div className="panel-head">
        <div className="panel-title"><Layers size={14} /> 图层管理 <span className="count">{widgets.length}</span></div>
      </div>
      <div className="panel-body">
        {widgets.length === 0 && <div className="empty-state">当前页面暂无控件<br />从「控件」标签添加控件后将在此显示图层</div>}
        {widgets.map((w) => (
          <div
            key={w.id}
            className={`row-item ${selectedIds.includes(w.id) ? 'active' : ''} ${w.locked ? 'layer-locked' : ''}`}
            data-testid={`layer-${w.id}`}
            data-widget-id={w.id}
            draggable
            onDragStart={(e) => { setDragId(w.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', w.id); }}
            onDragOver={(e) => {
              e.preventDefault();
              if (!dragId || dragId === w.id) return;
              const rect = e.currentTarget.getBoundingClientRect();
              setDropTarget({ id: w.id, where: e.clientY < rect.top + rect.height / 2 ? 'above' : 'below' });
            }}
            onDragLeave={() => setDropTarget((d) => (d?.id === w.id ? null : d))}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId && dropTarget && dragId !== dropTarget.id) {
                reorderLayer(dragId, dropTarget.id, dropTarget.where);
              }
              setDragId(null);
              setDropTarget(null);
            }}
            onDragEnd={() => { setDragId(null); setDropTarget(null); }}
            onClick={(e) => select(w.id, e.shiftKey || e.ctrlKey)}
            style={dropTarget?.id === w.id ? { boxShadow: dropTarget.where === 'above' ? 'inset 0 2px 0 var(--accent)' : 'inset 0 -2px 0 var(--accent)' } : undefined}
          >
            <GripVertical size={12} style={{ color: 'var(--faint)', flex: '0 0 auto' }} />
            <span style={{ color: 'var(--accent-2)', display: 'grid', placeItems: 'center', flex: '0 0 auto' }}><WidgetTypeIcon type={w.type} size={14} /></span>
            {editing === w.id ? (
              <input
                className="input"
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => commitName(w.id)}
                onKeyDown={(e) => { if (e.key === 'Enter') commitName(w.id); if (e.key === 'Escape') setEditing(null); }}
                onClick={(e) => e.stopPropagation()}
                style={{ height: 24 }}
              />
            ) : (
              <div className="name" onDoubleClick={(e) => { e.stopPropagation(); setEditing(w.id); setDraft(w.name); }} title={`${w.name}（双击重命名）`}>{w.name}</div>
            )}
            <div className="row-actions" onClick={(e) => e.stopPropagation()}>
              <button className="mini-btn" title="上移一层" onClick={() => moveLayer(w.id, 'up')}><ChevronUp size={13} /></button>
              <button className="mini-btn" title="下移一层" onClick={() => moveLayer(w.id, 'down')}><ChevronDown size={13} /></button>
              <button className={`mini-btn ${w.visible ? '' : 'on'}`} title={w.visible ? '隐藏控件' : '显示控件'} onClick={() => toggleVisible(w.id)}>{w.visible ? <Eye size={13} /> : <EyeOff size={13} />}</button>
              <button className="mini-btn" title={w.locked ? '解锁' : '锁定'} onClick={() => toggleLock(w.id)}>{w.locked ? <Lock size={13} /> : <LockOpen size={13} />}</button>
            </div>
          </div>
        ))}
        {widgets.length > 1 && <div className="lib-tip">列表顶部为最上层。拖拽图层行可调整前后顺序，双击可重命名；Shift / Ctrl 点击可多选。</div>}
      </div>
    </>
  );
}

function AssetsTab() {
  const project = useEditor((s) => s.project);
  const selectedIds = useEditor((s) => s.selectedIds);
  const activePageId = useEditor((s) => s.activePageId);
  const addAsset = useEditor((s) => s.addAsset);
  const removeAsset = useEditor((s) => s.removeAsset);
  const updateWidget = useEditor((s) => s.updateWidget);
  const toast = useEditor((s) => s.toast);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const images = project.assets.filter((a) => a.kind === 'image');
  const fonts = project.assets.filter((a) => a.kind === 'font');
  const page = project.pages.find((p) => p.id === activePageId);
  const selected = page?.widgets.filter((w) => selectedIds.includes(w.id)) ?? [];

  const onFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setBusy(true);
    for (const file of Array.from(files)) {
      try {
        const asset = await importAssetFile(file);
        addAsset(asset);
        if (asset.kind === 'font') await ensureFontLoaded(asset);
        toast(`已导入${asset.kind === 'image' ? '图片' : '字体'}：${asset.name}`, 'success');
      } catch (err) {
        toast((err as Error).message, 'error');
      }
    }
    setBusy(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const applyAsset = async (asset: Asset) => {
    if (!selected.length) { toast('请先在画布或图层中选中一个控件', 'warn'); return; }
    if (asset.kind === 'image') {
      const targets = selected.filter((w) => w.type === 'image');
      if (!targets.length) { toast('请选中图片控件后再应用图片素材', 'warn'); return; }
      for (const w of targets) updateWidget(w.id, { imageAssetId: asset.id });
      toast(`已应用图片到 ${targets.length} 个图片控件`, 'success');
    } else {
      try {
        await ensureFontLoaded(asset);
        const targets = selected.filter((w) => w.type !== 'image' && w.type !== 'panel' && w.type !== 'switch' && w.type !== 'slider' && w.type !== 'bar' && w.type !== 'led');
        if (!targets.length) { toast('请选中文字类控件（文本、按钮、数值、图表外的文本控件）', 'warn'); return; }
        for (const w of targets) updateWidget(w.id, { fontFamily: asset.id });
        toast(`已应用字体「${asset.name}」到 ${targets.length} 个控件`, 'success');
      } catch (err) {
        toast((err as Error).message, 'error');
      }
    }
  };

  return (
    <>
      <div className="panel-head">
        <div className="panel-title"><ImagePlus size={14} /> 素材管理 <span className="count">{project.assets.length}</span></div>
        <button className="mini-btn" title="导入图片或字体" onClick={() => inputRef.current?.click()} disabled={busy} data-testid="import-asset"><Upload size={15} /></button>
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.svg,.bmp,.gif,.webp,.ttf,.otf"
        style={{ display: 'none' }}
        onChange={(e) => onFiles(e.target.files)}
        data-testid="asset-file-input"
      />
      <div className="panel-body">
        <div className="lib-group">
          <div className="lib-group-title">图片素材 <span style={{ color: 'var(--faint)', fontWeight: 400 }}>{images.length}</span></div>
          {images.length === 0 && <div className="empty-state" style={{ padding: '10px 6px' }}>暂无图片<br /><span style={{ fontSize: 11 }}>支持 PNG / JPG / SVG / BMP / GIF（首帧）</span></div>}
          {images.map((a) => (
            <div key={a.id} className="asset-card" data-testid={`asset-${a.id}`}>
              <div className="asset-thumb">
                <img src={a.dataUrl} alt={a.name} />
              </div>
              <div className="asset-info">
                <div className="asset-name" title={a.name}>{a.name}</div>
                <div className="asset-meta">{a.width}×{a.height} · RGB565 ≈ {formatBytes((a.width || 0) * (a.height || 0) * 2)} · 原文件 {formatBytes(a.size)}</div>
              </div>
              <div className="asset-actions">
                <button className="mini-btn" title="应用到选中的图片控件" onClick={() => applyAsset(a)}><Check size={14} /></button>
                <button className="mini-btn danger" title="删除素材" onClick={() => removeAsset(a.id)}><Trash2 size={14} /></button>
              </div>
            </div>
          ))}
        </div>
        <div className="lib-group">
          <div className="lib-group-title">字体素材 <span style={{ color: 'var(--faint)', fontWeight: 400 }}>{fonts.length}</span></div>
          {fonts.length === 0 && <div className="empty-state" style={{ padding: '10px 6px' }}>暂无字体<br /><span style={{ fontSize: 11 }}>导入 TTF / OTF 后绑定到文字控件，导出时按实际字符裁剪</span></div>}
          {fonts.map((a) => {
            const used = project.pages.reduce((n, p) => n + p.widgets.filter((w) => w.fontFamily === a.id).length, 0);
            const sizes = new Set(project.pages.flatMap((p) => p.widgets.filter((w) => w.fontFamily === a.id).map((w) => w.fontSize)));
            const charCount = collectFontChars(project, a.id).length;
            return (
              <div key={a.id} className="asset-card" data-testid={`asset-${a.id}`}>
                <div className="asset-thumb font"><Type size={20} /></div>
                <div className="asset-info">
                  <div className="asset-name" title={a.name}>{a.name}</div>
                  <div className="asset-meta">{formatBytes(a.size)} · {used} 个控件 · {sizes.size} 个字号 · 子集 {charCount} 字符</div>
                </div>
                <div className="asset-actions">
                  <button className="mini-btn" title="应用到选中的文字控件" onClick={() => applyAsset(a)}><Check size={14} /></button>
                  <button className="mini-btn danger" title="删除素材" onClick={() => removeAsset(a.id)}><Trash2 size={14} /></button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="lib-tip">
          图片导出为 RGB565（含透明通道时带 8 位 Alpha）；字体会按工程中实际使用到的字符 + ASCII 生成 LVGL 4bpp 位图字体。点击素材右侧 ✓ 应用到已选控件。
        </div>
      </div>
    </>
  );
}

function CsvReplayEditor({ v, updateVariable }: { v: UiVariable; updateVariable: (id: string, patch: Partial<UiVariable>) => void }) {
  const [text, setText] = useState(() => (v.csv?.values ?? []).join('\n'));
  useEffect(() => { setText((v.csv?.values ?? []).join('\n')); }, [v.id]);
  const parsed = parseCsvReplay(text);
  const commit = () => {
    const cur = v.csv?.values ?? [];
    if (cur.length === parsed.values.length && cur.every((n, i) => n === parsed.values[i])) return;
    updateVariable(v.id, { csv: { intervalMs: v.csv?.intervalMs ?? 1000, loop: v.csv?.loop !== false, values: parsed.values } });
  };
  return (
    <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 5 }}>
      <label style={{ fontSize: 11, color: 'var(--muted)' }}>CSV 回放数据（每行一个数值，或两列 t,v 取第二列；支持 # 注释与表头，失焦保存）</label>
      <textarea
        className="textarea mono"
        rows={4}
        value={text}
        spellCheck={false}
        placeholder={'0\n12.5\n25\n37.5\n50'}
        data-testid={`csv-editor-${v.name}`}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
      />
      <div className="field-inline" style={{ gap: 6 }}>
        <span className="hint" style={{ flex: 1 }}>{parsed.values.length} 个采样点{parsed.skipped ? `，跳过 ${parsed.skipped} 行` : ''}</span>
        <div className="num-field" style={{ width: 92 }}>
          <input
            className="input"
            type="number"
            min={10}
            step={50}
            value={v.csv?.intervalMs ?? 1000}
            title="回放间隔（毫秒）"
            onChange={(e) => updateVariable(v.id, { csv: { intervalMs: Math.max(10, Number(e.target.value) || 1000), loop: v.csv?.loop !== false, values: v.csv?.values ?? parsed.values } })}
          />
          <span className="unit">ms</span>
        </div>
        <label className="check-row" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
          <input
            type="checkbox"
            checked={v.csv?.loop !== false}
            onChange={(e) => updateVariable(v.id, { csv: { intervalMs: v.csv?.intervalMs ?? 1000, loop: e.target.checked, values: v.csv?.values ?? parsed.values } })}
          /> 循环
        </label>
      </div>
    </div>
  );
}

function CommBindingEditor({ v, updateVariable }: { v: UiVariable; updateVariable: (id: string, patch: Partial<UiVariable>) => void }) {
  const conns = useEditor((s) => s.project.comm?.connections ?? []);
  const c = v.comm;
  const conn = c ? conns.find((x) => x.id === c.connectionId) : undefined;
  return (
    <details className="var-comm" style={{ gridColumn: '1 / -1', fontSize: 11 }} data-testid={`comm-editor-${v.name}`}>
      <summary style={{ cursor: 'pointer', color: c ? 'var(--accent-2)' : 'var(--muted)' }}>
        通信映射：{c ? `${conn?.name ?? '连接缺失'} · ${{ holding: '保持寄存器', input: '输入寄存器', coil: '线圈', discrete: '离散输入' }[c.register]} ${c.address}` : '未配置'}
      </summary>
      {conns.length === 0 ? (
        <div className="hint" style={{ marginTop: 4 }}>还没有通信连接。请先在顶部菜单「工具 → 通信配置」中添加 Modbus / UART / CAN 连接。</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '58px 1fr', gap: 4, alignItems: 'center', marginTop: 5 }}>
          <label>连接</label>
          <select
            className="select"
            value={c?.connectionId ?? ''}
            onChange={(e) => {
              const id = e.target.value;
              if (!id) updateVariable(v.id, { comm: null });
              else updateVariable(v.id, { comm: { connectionId: id, register: c?.register ?? 'holding', address: c?.address ?? 0, scale: c?.scale ?? 1, offset: c?.offset ?? 0 } });
            }}
          >
            <option value="">未配置</option>
            {conns.map((x) => <option key={x.id} value={x.id}>{x.name}（{x.protocol}）</option>)}
          </select>
          {c && (
            <>
              <label>寄存器</label>
              <select className="select" value={c.register} onChange={(e) => updateVariable(v.id, { comm: { ...c, register: e.target.value as NonNullable<UiVariable['comm']>['register'] } })}>
                <option value="holding">保持寄存器（FC03）</option>
                <option value="input">输入寄存器（FC04）</option>
                <option value="coil">线圈（FC01）</option>
                <option value="discrete">离散输入（FC02）</option>
              </select>
              <label>地址</label>
              <input className="input" type="number" min={0} max={65535} value={c.address} onChange={(e) => updateVariable(v.id, { comm: { ...c, address: Math.max(0, Math.min(65535, Math.round(Number(e.target.value) || 0))) } })} />
              <label>缩放</label>
              <input className="input" type="number" step={0.1} value={c.scale ?? 1} title="变量值 = 原始值 × scale + offset" onChange={(e) => updateVariable(v.id, { comm: { ...c, scale: Number(e.target.value) || 1 } })} />
              <label>偏移</label>
              <input className="input" type="number" step={0.1} value={c.offset ?? 0} onChange={(e) => updateVariable(v.id, { comm: { ...c, offset: Number(e.target.value) || 0 } })} />
            </>
          )}
        </div>
      )}
    </details>
  );
}

function VarCard({ v, index, onRemove }: { v: UiVariable; index: number; onRemove: (id: string) => void }) {
  const updateVariable = useEditor((s) => s.updateVariable);
  const bindCount = useEditor((s) => s.project.pages.reduce((n, p) => n + p.widgets.filter((w) => w.binding?.variableId === v.id).length, 0));
  const [name, setName] = useState(v.name);
  const commitName = () => {
    if (name.trim() && name !== v.name) updateVariable(v.id, { name: name.trim() });
    else setName(v.name);
  };
  const isString = v.type === 'string';
  const isWave = ['sine', 'ramp', 'random'].includes(v.simMode);
  const exprStatus = v.simMode === 'expr' ? tryParseExpr(v.script ?? '') : null;
  return (
    <div className="var-card" data-testid={`var-card-${v.name}`} data-var-id={v.id}>
      <div className="var-card-head">
        <span className="var-index">{index + 1}</span>
        <input
          className="input mono"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          title="C 变量名（字母/数字/下划线，字母或下划线开头）"
        />
        <select className="select" style={{ width: 74 }} value={v.type} onChange={(e) => {
          const t = e.target.value as UiVariable['type'];
          updateVariable(v.id, { type: t, initial: t === 'bool' ? 'false' : t === 'string' ? '' : '0' });
        }}>
          <option value="int">int</option>
          <option value="float">float</option>
          <option value="bool">bool</option>
          <option value="string">string</option>
        </select>
        <button className="mini-btn danger" title="删除变量" onClick={() => onRemove(v.id)}><Trash2 size={13} /></button>
      </div>
      <div className="var-grid">
        <label>初始值</label>
        <div className="field-inline">
          {v.type === 'bool' ? (
            <select className="select" value={v.initial} onChange={(e) => updateVariable(v.id, { initial: e.target.value })}>
              <option value="false">false</option>
              <option value="true">true</option>
            </select>
          ) : (
            <input className="input" value={v.initial} onChange={(e) => updateVariable(v.id, { initial: e.target.value })} placeholder={isString ? '字符串' : '数值'} />
          )}
          <input className="input" style={{ width: 62 }} value={v.unit ?? ''} placeholder="单位" onChange={(e) => updateVariable(v.id, { unit: e.target.value })} />
        </div>
        <label>模拟数据</label>
        <select className="select" data-testid={`sim-mode-${v.name}`} value={v.simMode} onChange={(e) => updateVariable(v.id, { simMode: e.target.value as UiVariable['simMode'] })}>
          <option value="manual">手动 / 事件驱动</option>
          <option value="sine">正弦波传感器</option>
          <option value="ramp">线性增长（斜坡）</option>
          <option value="random">随机波动</option>
          <option value="csv">CSV 数据回放</option>
          <option value="expr">表达式脚本 f(t)</option>
        </select>
        {isWave && (
          <>
            <label>范围</label>
            <div className="grid-3">
              <input className="input" type="number" value={v.simMin} title="最小值" onChange={(e) => updateVariable(v.id, { simMin: Number(e.target.value) })} />
              <input className="input" type="number" value={v.simMax} title="最大值" onChange={(e) => updateVariable(v.id, { simMax: Number(e.target.value) })} />
              <div className="num-field"><input className="input" type="number" value={v.simPeriod} title="周期（秒）" onChange={(e) => updateVariable(v.id, { simPeriod: Math.max(0.1, Number(e.target.value)) })} /><span className="unit">s</span></div>
            </div>
          </>
        )}
        {v.simMode === 'expr' && (
          <>
            <label>表达式</label>
            <div style={{ display: 'grid', gap: 4 }}>
              <input
                className="input mono"
                value={v.script ?? ''}
                placeholder="例如 sin(t * 2) * 50 + 50"
                spellCheck={false}
                data-testid={`expr-script-${v.name}`}
                onChange={(e) => updateVariable(v.id, { script: e.target.value })}
              />
              <div className="hint" style={{ color: exprStatus?.error ? '#fbbf24' : '#5b6c84', lineHeight: 1.5 }}>
                {exprStatus?.error ? `⚠ ${exprStatus.error}` : '变量 t 为仿真秒数；支持 + - * / % ^、括号、pi、sin/cos/tan/abs/floor/ceil/round/sqrt/min/max/pow。'}
              </div>
            </div>
          </>
        )}
        {v.simMode === 'csv' && <CsvReplayEditor v={v} updateVariable={updateVariable} />}
        <CommBindingEditor v={v} updateVariable={updateVariable} />
      </div>
      <div className="var-card-foot">
        <span>{bindCount} 个控件绑定</span>
        {v.simMode !== 'manual' && <span className="badge green">模拟运行中</span>}
      </div>
    </div>
  );
}

function VariablesTab() {
  const variables = useEditor((s) => s.project.variables);
  const addVariable = useEditor((s) => s.addVariable);
  const removeVariable = useEditor((s) => s.removeVariable);
  const toast = useEditor((s) => s.toast);
  return (
    <>
      <div className="panel-head">
        <div className="panel-title"><Braces size={14} /> 全局变量 <span className="count">{variables.length}</span></div>
        <button className="mini-btn" title="新建变量" onClick={() => addVariable('int')} data-testid="add-variable"><Plus size={15} /></button>
      </div>
      <div className="panel-body">
        {variables.length === 0 && <div className="empty-state"><CircleDot size={22} /><br />暂无全局变量<br />点击右上角 + 创建 int / float / bool / string 变量</div>}
        {variables.map((v, i) => <VarCard key={v.id} v={v} index={i} onRemove={(id) => { const used = variables.find((x) => x.id === id)?.name; removeVariable(id); toast(`已删除变量 ${used ?? ''}，相关绑定已清理`, 'info'); }} />)}
        <div className="lib-tip">变量名会直接作为 C 代码标识符（例如 <code>temp</code> → <code>ui_var_temp</code>）。支持与控件双向绑定；模拟数据模式可在「运行预览」中实时驱动控件。</div>
      </div>
    </>
  );
}
