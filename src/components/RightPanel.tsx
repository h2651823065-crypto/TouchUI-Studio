import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ChevronDown, ChevronRight, Plus, Trash2, Copy, ClipboardPaste, AlignLeft, AlignCenter, AlignRight, Move, SlidersHorizontal, Info, MousePointerClick, Puzzle, ArrowUp, ArrowDown, CornerDownRight,
} from 'lucide-react';
import { useEditor, type AlignKind } from '../store/editorStore';
import type { Action, ColorProp, EventTrigger, LayoutConfig, MenuEntry, MenuEntryAction, ShapeKind, Widget } from '../types';
import { ACTION_LABELS, defaultLayout, EVENT_LABELS } from '../core/defaults';
import {
  MAX_MENU_DEPTH, MAX_MENU_ENTRIES, MENU_ACTIONS, MENU_ACTION_LABELS, addMenuEntry, hasMenuChildren, menuEntryCount, menuMaxDepth,
  moveMenuEntry, newMenuEntryId, removeMenuEntry, updateMenuEntry,
} from '../core/menu';
import { bindingSupported } from '../core/codegen/variables';
import { WidgetTypeIcon } from './WidgetIcon';
import { fontCssFamily } from '../core/assets';
import { screenDims } from '../core/defaults';
import { getActiveTheme, isTokenRef, resolveColorWithTokens, TOKEN_DEFS } from '../core/theme';
import { DEFAULT_POLYGON_POINTS, SHAPE_KINDS, SHAPE_KIND_LABELS, clamp01, hasEditableVertices, isRotatableShape, shapeCornerRadius, shapeKindOf, shapeRotationOf } from '../core/shapes';

function Section({ title, children, defaultOpen = true, right }: { title: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="prop-section">
      <button className="prop-section-head" onClick={() => setOpen(!open)} type="button">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{title}</span>
        {right}
      </button>
      {open && <div className="prop-section-body">{children}</div>}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field-row"><label title={label}>{label}</label><div className="field-inline">{children}</div></div>;
}

export function ColorField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const project = useEditor((s) => s.project);
  const [text, setText] = useState(value || '#000000');
  useEffect(() => { setText(value || '#000000'); }, [value]);
  const theme = getActiveTheme(project);
  const tokenRef = isTokenRef(value);
  const resolved = tokenRef ? resolveColorWithTokens(theme.tokens, value) : (value || '#000000');
  const hex = /^#[0-9a-fA-F]{6}$/.test(resolved) ? resolved : '#000000';
  return (
    <div className="color-field" style={{ flex: 1 }}>
      <label className="color-swatch" style={{ background: hex }}>
        <input type="color" value={hex} onChange={(e) => { setText(e.target.value); onChange(e.target.value); }} />
      </label>
      <input
        className="input color-hex"
        value={tokenRef ? resolved : text}
        disabled={tokenRef}
        title={tokenRef ? `使用主题令牌 ${value}（修改请到「主题与令牌」或切换为自定义颜色）` : undefined}
        onChange={(e) => {
          let v = e.target.value.trim();
          if (v && !v.startsWith('#')) v = '#' + v;
          setText(v);
          if (/^#[0-9a-fA-F]{6}$/.test(v)) onChange(v.toLowerCase());
        }}
        onBlur={() => setText(value || '#000000')}
        spellCheck={false}
      />
      <select
        className="select"
        style={{ width: 58, flex: '0 0 auto', paddingLeft: 4, paddingRight: 4 }}
        value={tokenRef ? value : '__custom'}
        title="选择设计令牌或自定义颜色"
        onChange={(e) => {
          const v = e.target.value;
          if (v === '__custom') onChange(hex);
          else onChange(v);
        }}
      >
        <option value="__custom">自定</option>
        {TOKEN_DEFS.map((t) => <option key={t.key} value={`@${t.key}`} title={t.desc}>{t.label}</option>)}
      </select>
    </div>
  );
}

export function NumField({ value, onChange, min, max, step = 1, width, placeholder, disabled, suffix }: { value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number; width?: number | string; placeholder?: string; disabled?: boolean; suffix?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const commit = (raw: string) => {
    setText(raw);
    if (raw.trim() === '') return;
    let n = Number(raw);
    if (!Number.isFinite(n)) return;
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    if (step && step >= 1) n = Math.round(n / step) * step;
    onChange(n);
  };
  return (
    <div className="num-field" style={width !== undefined ? { width, flex: '0 0 auto' } : { flex: 1 }}>
      <input
        className="input" type="number" value={text} step={step} min={min} max={max} placeholder={placeholder} disabled={disabled}
        style={{ flex: 1, minWidth: 0 }}
        onChange={(e) => commit(e.target.value)}
        onBlur={() => { if (text.trim() === '' || !Number.isFinite(Number(text))) setText(String(value)); }}
      />
      {suffix && <span className="unit">{suffix}</span>}
    </div>
  );
}

function PointsEditor({ points, onChange }: { points: number[]; onChange: (p: number[]) => void }) {
  const [text, setText] = useState(points.join(', '));
  useEffect(() => { setText(points.join(', ')); }, [points]);
  const commit = () => {
    const arr = text.split(/[,\s，]+/).map((s) => Number(s)).filter((n) => Number.isFinite(n));
    if (arr.length >= 2) onChange(arr.slice(0, 64)); else setText(points.join(', '));
  };
  return <textarea className="textarea mono" rows={2} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} title="以逗号分隔的初始数据点（至少 2 个）" />;
}

const INTERACTIVE_TWO_WAY = ['slider', 'bar', 'arc', 'switch', 'checkbox', 'dropdown', 'roller', 'textarea'];

function makeDefaultAction(type: Action['type'], project: ReturnType<typeof useEditor.getState>['project'], pageId: string): Action {
  const page = project.pages.find((p) => p.id === pageId) ?? project.pages[0];
  const first = page?.widgets[0]?.id ?? '';
  const firstVar = project.variables[0];
  switch (type) {
    case 'goto_page': return { type: 'goto_page', pageId: project.pages.find((p) => p.id !== pageId)?.id ?? project.pages[0].id };
    case 'go_back': return { type: 'go_back' };
    case 'set_text': return { type: 'set_text', targetId: first, text: '' };
    case 'set_color': return { type: 'set_color', targetId: first, colorProp: 'text', color: '#22c55e' };
    case 'set_visible': return { type: 'set_visible', targetId: first, visible: false };
    case 'set_var': return { type: 'set_var', variableId: firstVar?.id ?? '', value: firstVar?.type === 'bool' ? 'false' : firstVar?.type === 'string' ? '' : '0' };
    case 'add_var': return { type: 'add_var', variableId: project.variables.find((v) => v.type === 'int' || v.type === 'float')?.id ?? firstVar?.id ?? '', delta: '1' };
    case 'call_c': return { type: 'call_c', functionName: '' };
    default: return { type: 'go_back' };
  }
}

function EventsEditor({ widget }: { widget: Widget }) {
  const project = useEditor((s) => s.project);
  const activePageId = useEditor((s) => s.activePageId);
  const addEvent = useEditor((s) => s.addEvent);
  const updateEvent = useEditor((s) => s.updateEvent);
  const removeEvent = useEditor((s) => s.removeEvent);
  const addAction = useEditor((s) => s.addAction);
  const updateAction = useEditor((s) => s.updateAction);
  const removeAction = useEditor((s) => s.removeAction);
  const page = project.pages.find((p) => p.id === activePageId) ?? project.pages[0];
  const allWidgets = page?.widgets ?? [];
  const textCapableTypes = ['label', 'button', 'value', 'checkbox', 'textarea', 'table', 'calendar', 'roller'];

  const targetSelect = (value: string, onPick: (id: string) => void) => (
    <select className="select" value={value} onChange={(e) => onPick(e.target.value)}>
      <option value="">— 选择控件 —</option>
      {allWidgets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
    </select>
  );

  return (
    <div>
      {widget.events.length === 0 && <div className="hint" style={{ marginBottom: 8 }}>尚未配置触摸事件。可添加点击、长按、按下、松开、数值改变等事件，并编排多个动作（无需写代码）。</div>}
      {widget.events.map((ev) => (
        <div className="event-card" key={ev.id} data-testid={`event-card-${ev.id}`}>
          <div className="event-head">
            <span style={{ color: 'var(--accent-2)', display: 'grid', placeItems: 'center' }}><MousePointerClick size={13} /></span>
            <select className="select" value={ev.trigger} onChange={(e) => updateEvent(widget.id, ev.id, { trigger: e.target.value as EventTrigger })}>
              {Object.entries(EVENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <button className="mini-btn danger" title="删除事件" onClick={() => removeEvent(widget.id, ev.id)}><Trash2 size={13} /></button>
          </div>
          {ev.actions.map((a, idx) => (
            <div className="action-row" key={idx} data-testid={`action-row-${idx}`}>
              <div className="action-line">
                <span className="badge" style={{ flex: '0 0 auto' }}>{idx + 1}</span>
                <select
                  className="select"
                  value={a.type}
                  onChange={(e) => updateAction(widget.id, ev.id, idx, makeDefaultAction(e.target.value as Action['type'], project, activePageId))}
                >
                  {Object.entries(ACTION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <button className="mini-btn danger" title="删除动作" onClick={() => removeAction(widget.id, ev.id, idx)}><Trash2 size={13} /></button>
              </div>
              <div className="action-params" style={{ gridTemplateColumns: '1fr' }}>
                {a.type === 'goto_page' && (
                  <select className="select" value={a.pageId} onChange={(e) => updateAction(widget.id, ev.id, idx, { ...a, pageId: e.target.value })}>
                    {project.pages.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === activePageId ? '（当前页）' : ''}</option>)}
                  </select>
                )}
                {a.type === 'go_back' && <div className="hint">返回上一个访问过的页面（页面导航历史栈）。</div>}
                {a.type === 'set_text' && (
                  <>
                    {targetSelect(a.targetId, (id) => updateAction(widget.id, ev.id, idx, { ...a, targetId: id }))}
                    <input className="input" placeholder="新的文字内容" value={a.text} onChange={(e) => updateAction(widget.id, ev.id, idx, { ...a, text: e.target.value })} />
                    {a.targetId && !textCapableTypes.includes(allWidgets.find((w) => w.id === a.targetId)?.type ?? '') && <div className="warn-text">目标控件不是文字类控件，导出时该动作会被跳过。</div>}
                  </>
                )}
                {a.type === 'set_color' && (
                  <>
                    {targetSelect(a.targetId, (id) => updateAction(widget.id, ev.id, idx, { ...a, targetId: id }))}
                    <div className="field-inline">
                      <select className="select" style={{ width: 86 }} value={a.colorProp} onChange={(e) => updateAction(widget.id, ev.id, idx, { ...a, colorProp: e.target.value as ColorProp })}>
                        <option value="bg">背景色</option>
                        <option value="text">文字色</option>
                        <option value="border">边框色</option>
                        <option value="color">强调色</option>
                      </select>
                      <ColorField value={a.color} onChange={(c) => updateAction(widget.id, ev.id, idx, { ...a, color: c })} />
                    </div>
                  </>
                )}
                {a.type === 'set_visible' && (
                  <div className="field-inline">
                    {targetSelect(a.targetId, (id) => updateAction(widget.id, ev.id, idx, { ...a, targetId: id }))}
                    <select className="select" style={{ width: 84 }} value={a.visible ? '1' : '0'} onChange={(e) => updateAction(widget.id, ev.id, idx, { ...a, visible: e.target.value === '1' })}>
                      <option value="1">显示</option>
                      <option value="0">隐藏</option>
                    </select>
                  </div>
                )}
                {a.type === 'set_var' && (
                  <>
                    <select className="select" value={a.variableId} onChange={(e) => updateAction(widget.id, ev.id, idx, { ...a, variableId: e.target.value })}>
                      <option value="">— 选择变量 —</option>
                      {project.variables.map((v) => <option key={v.id} value={v.id}>{v.name}（{v.type}）</option>)}
                    </select>
                    <input className="input" placeholder="写入值（如 true / 1200 / 文本）" value={a.value} onChange={(e) => updateAction(widget.id, ev.id, idx, { ...a, value: e.target.value })} />
                  </>
                )}
                {a.type === 'add_var' && (
                  <>
                    <select className="select" value={a.variableId} onChange={(e) => updateAction(widget.id, ev.id, idx, { ...a, variableId: e.target.value })}>
                      <option value="">— 选择变量 —</option>
                      {project.variables.map((v) => <option key={v.id} value={v.id}>{v.name}（{v.type}）</option>)}
                    </select>
                    <input className="input" placeholder="增量，例如 1 或 -10" value={a.delta} onChange={(e) => updateAction(widget.id, ev.id, idx, { ...a, delta: e.target.value })} />
                  </>
                )}
                {a.type === 'call_c' && (
                  <>
                    <input className="input mono" placeholder="例如 Motor_Start" value={a.functionName} onChange={(e) => updateAction(widget.id, ev.id, idx, { ...a, functionName: e.target.value })} />
                    <div className="hint">生成 <code>{a.functionName || 'FuncName'}();</code>，在 <code>ui_user.c</code> 中实现 <code>void {a.functionName || 'FuncName'}(void)</code>；模拟器中只记录调用日志。</div>
                  </>
                )}
              </div>
            </div>
          ))}
          <div style={{ padding: 6 }}>
            <button className="btn sm block" onClick={() => addAction(widget.id, ev.id, makeDefaultAction('call_c', project, activePageId))}><Plus size={13} /> 添加动作</button>
          </div>
        </div>
      ))}
      <button className="btn sm block" data-testid="add-event" onClick={() => addEvent(widget.id, 'click')}><Plus size={13} /> 添加事件</button>
    </div>
  );
}

function BindingEditor({ widget }: { widget: Widget }) {
  const project = useEditor((s) => s.project);
  const updateWidget = useEditor((s) => s.updateWidget);
  if (!bindingSupported(widget)) {
    return <div className="hint">当前控件类型「{widget.type}」不支持直接变量绑定。可通过触摸事件动作修改变量或控件属性。</div>;
  }
  const b = widget.binding;
  const targetVar = b ? project.variables.find((v) => v.id === b.variableId) : undefined;
  const canTwoWay = INTERACTIVE_TWO_WAY.includes(widget.type);
  const mapText: Record<string, string> = {
    label: '变量 → 文本（只读显示）', button: '变量 → 按钮文字', value: '变量 → 数值（按小数位与单位格式化）',
    slider: '变量 ⇄ 滑块数值', bar: '变量 → 进度条数值', arc: '变量 → 圆弧数值', switch: '变量 ⇄ 开关状态', checkbox: '变量 ⇄ 勾选状态',
    led: '变量 → 点亮 / 熄灭', dropdown: '变量 ⇄ 选中项索引', roller: '变量 ⇄ 滚轮选中项索引', textarea: '变量 ⇄ 输入框文字', chart: '变量 → 实时曲线追加数据点',
  };
  return (
    <>
      <Row label="绑定变量">
        <select className="select" data-testid="binding-variable" value={b?.variableId ?? ''} onChange={(e) => {
          const vid = e.target.value;
          if (!vid) { updateWidget(widget.id, { binding: null }); return; }
          updateWidget(widget.id, { binding: { variableId: vid, mode: b?.mode ?? (canTwoWay ? 'twoWay' : 'readOnly') } });
        }}>
          <option value="">不绑定</option>
          {project.variables.map((v) => <option key={v.id} value={v.id}>{v.name}（{v.type}）</option>)}
        </select>
      </Row>
      {b && (
        <Row label="绑定方向">
          <select className="select" value={b.mode} onChange={(e) => updateWidget(widget.id, { binding: { ...b, mode: e.target.value as 'twoWay' | 'readOnly' } })}>
            <option value="readOnly">只读（变量 → 控件）</option>
            <option value="twoWay" disabled={!canTwoWay}>双向（变量 ⇄ 控件）</option>
          </select>
        </Row>
      )}
      <div className="hint">
        {b ? mapText[widget.type] ?? '变量与控件属性同步' : '选择变量后自动按控件类型映射绑定属性。'}
        {widget.type === 'chart' && b && ' 变量每次变化时追加一个数据点（保持与初始点数相同的窗口长度）。'}
        {widget.type === 'textarea' && b && targetVar && targetVar.type !== 'string' && ' 输入框双向绑定仅对 string 变量生效，导出时只做只读同步。'}
      </div>
    </>
  );
}

/* ============================== 多级菜单树编辑（1.3 menu 控件） ============================== */
function MenuEntriesEditor({ widget }: { widget: Widget }) {
  const project = useEditor((s) => s.project);
  const updateWidget = useEditor((s) => s.updateWidget);
  const toast = useEditor((s) => s.toast);
  const entries = widget.menuEntries ?? [];
  const total = menuEntryCount(entries);
  const maxDepth = menuMaxDepth(entries);
  const setEntries = (next: MenuEntry[]) => updateWidget(widget.id, { menuEntries: next });

  const addChild = (parentId: string) => {
    const res = addMenuEntry(entries, { id: newMenuEntryId(), label: '子菜单项', action: 'none', children: [] }, { parentId });
    if (res.error) toast(res.error, 'warn');
    else setEntries(res.entries);
  };
  const addSibling = (afterId: string) => {
    const res = addMenuEntry(entries, { id: newMenuEntryId(), label: '菜单项', action: 'none', children: [] }, { afterId });
    if (res.error) toast(res.error, 'warn');
    else setEntries(res.entries);
  };
  const addRoot = () => {
    const res = addMenuEntry(entries, { id: newMenuEntryId(), label: `菜单项 ${total + 1}`, action: 'none', children: [] });
    if (res.error) toast(res.error, 'warn');
    else setEntries(res.entries);
  };

  const renderRow = (entry: MenuEntry, level: number, siblingIndex: number, siblingCount: number): ReactNode => {
    const children = entry.children ?? [];
    const isSubmenu = hasMenuChildren(entry);
    return (
      <div
        key={entry.id}
        className="menu-tree-row"
        data-testid={`menu-entry-${entry.id}`}
        data-entry-id={entry.id}
        data-depth={level}
        style={{
          marginLeft: (level - 1) * 12,
          borderLeft: level > 1 ? '2px solid var(--border)' : undefined,
          padding: level > 1 ? '6px 0 6px 8px' : '6px 0',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div className="field-inline" style={{ gap: 4 }}>
          <span className="badge" title={`第 ${level} 级`} style={{ flex: '0 0 auto', fontSize: 10, padding: '1px 5px' }}>L{level}</span>
          <input
            className="input"
            data-testid={`menu-entry-label-${entry.id}`}
            value={entry.label}
            placeholder="菜单项名称"
            onChange={(e) => setEntries(updateMenuEntry(entries, entry.id, { label: e.target.value }))}
            style={{ flex: 1, minWidth: 0 }}
          />
          <button className="mini-btn" title="上移" data-testid={`menu-entry-up-${entry.id}`} disabled={siblingIndex === 0}
            onClick={() => setEntries(moveMenuEntry(entries, entry.id, -1))}><ArrowUp size={12} /></button>
          <button className="mini-btn" title="下移" data-testid={`menu-entry-down-${entry.id}`} disabled={siblingIndex >= siblingCount - 1}
            onClick={() => setEntries(moveMenuEntry(entries, entry.id, 1))}><ArrowDown size={12} /></button>
          <button className="mini-btn danger" title="删除菜单项（含子项）" data-testid={`menu-entry-remove-${entry.id}`}
            onClick={() => setEntries(removeMenuEntry(entries, entry.id))}><Trash2 size={12} /></button>
        </div>
        <div className="field-inline" style={{ gap: 4, marginTop: 4 }}>
          {isSubmenu ? (
            <span className="hint" data-testid={`menu-entry-submenu-${entry.id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <CornerDownRight size={12} /> 子菜单 · {menuEntryCount(children)} 项（点击进入下一级）
            </span>
          ) : (
            <>
              <select
                className="select"
                data-testid={`menu-entry-action-${entry.id}`}
                value={entry.action ?? 'none'}
                onChange={(e) => {
                  const action = e.target.value as MenuEntryAction;
                  const patch: Partial<MenuEntry> = { action };
                  const firstVar = project.variables[0];
                  if (action === 'goto_page' && !entry.pageId) patch.pageId = project.pages[0]?.id;
                  if (action === 'set_var') {
                    if (!entry.variableId && firstVar) patch.variableId = firstVar.id;
                    if (entry.value === undefined) patch.value = firstVar?.type === 'bool' ? 'false' : firstVar?.type === 'string' ? '' : '0';
                  }
                  if (action === 'call_c' && entry.functionName === undefined) patch.functionName = '';
                  setEntries(updateMenuEntry(entries, entry.id, patch));
                }}
                style={{ flex: 1, minWidth: 0 }}
              >
                {MENU_ACTIONS.map((a) => <option key={a} value={a}>{MENU_ACTION_LABELS[a]}</option>)}
              </select>
              {entry.action === 'goto_page' && (
                <select
                  className="select"
                  data-testid={`menu-entry-page-${entry.id}`}
                  value={entry.pageId ?? ''}
                  onChange={(e) => setEntries(updateMenuEntry(entries, entry.id, { pageId: e.target.value }))}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {!entry.pageId && <option value="">— 选择页面 —</option>}
                  {project.pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
              {entry.action === 'set_var' && (
                <>
                  <select
                    className="select"
                    data-testid={`menu-entry-var-${entry.id}`}
                    value={entry.variableId ?? ''}
                    onChange={(e) => setEntries(updateMenuEntry(entries, entry.id, { variableId: e.target.value }))}
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    {!entry.variableId && <option value="">— 选择变量 —</option>}
                    {project.variables.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                  <input
                    className="input"
                    data-testid={`menu-entry-value-${entry.id}`}
                    value={entry.value ?? ''}
                    placeholder="值"
                    onChange={(e) => setEntries(updateMenuEntry(entries, entry.id, { value: e.target.value }))}
                    style={{ width: 66, flex: '0 0 auto' }}
                  />
                </>
              )}
              {entry.action === 'call_c' && (
                <input
                  className="input mono"
                  data-testid={`menu-entry-fn-${entry.id}`}
                  value={entry.functionName ?? ''}
                  placeholder="函数名，如 Motor_Start"
                  spellCheck={false}
                  onChange={(e) => setEntries(updateMenuEntry(entries, entry.id, { functionName: e.target.value }))}
                  style={{ flex: 1, minWidth: 0 }}
                />
              )}
            </>
          )}
        </div>
        <div className="field-inline" style={{ gap: 4, marginTop: 4 }}>
          <button
            className="btn sm"
            data-testid={`menu-entry-add-child-${entry.id}`}
            disabled={level >= MAX_MENU_DEPTH || total >= MAX_MENU_ENTRIES}
            title={level >= MAX_MENU_DEPTH ? `最多支持 ${MAX_MENU_DEPTH} 级嵌套` : '添加子菜单项（进入下一级）'}
            onClick={() => addChild(entry.id)}
          >
            <Plus size={11} /> 子项
          </button>
          <button
            className="btn sm"
            data-testid={`menu-entry-add-sibling-${entry.id}`}
            disabled={total >= MAX_MENU_ENTRIES}
            title="在当前项之后添加同级菜单项"
            onClick={() => addSibling(entry.id)}
          >
            <Plus size={11} /> 同级
          </button>
          {isSubmenu && <span className="hint" style={{ marginLeft: 'auto' }}>删除子项后恢复为可配置动作的叶子项</span>}
        </div>
        {children.map((child, ci) => renderRow(child, level + 1, ci, children.length))}
      </div>
    );
  };

  return (
    <div data-testid="menu-tree-editor">
      <div className="field-inline" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
        <span className="hint" data-testid="menu-tree-summary" style={{ margin: 0 }}>共 {total} 项 · 最大 {maxDepth} 级（上限 {MAX_MENU_DEPTH} 级 / {MAX_MENU_ENTRIES} 项）</span>
        <button className="btn sm" data-testid="menu-entry-add-root" disabled={total >= MAX_MENU_ENTRIES} onClick={addRoot}>
          <Plus size={11} /> 顶级项
        </button>
      </div>
      <div data-testid="menu-tree" style={{ borderTop: '1px solid var(--border)' }}>
        {entries.length === 0 && <div className="hint" style={{ padding: '10px 0' }}>菜单还没有条目，点击「顶级项」添加第一项。</div>}
        {entries.map((entry, i) => renderRow(entry, 1, i, entries.length))}
      </div>
    </div>
  );
}

function resizeTableMatrix(w: Widget, rows: number, cols: number): string[][] {
  const prev = w.tableData ?? [];
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => prev[r]?.[c] ?? ''));
}

function tableToText(data: string[][], rows: number, cols: number): string {
  const m = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => data[r]?.[c] ?? ''));
  return m.map((row) => row.join('\t')).join('\n');
}

function parseTableText(text: string, rows: number, cols: number): string[][] {
  const lines = text.split(/\r?\n/);
  return Array.from({ length: rows }, (_, r) => {
    const cells = (lines[r] ?? '').split(/\t|,|，/);
    return Array.from({ length: cols }, (_, c) => (cells[c] ?? '').trim());
  });
}

function TableDataEditor({ widget, rows, cols, onChange }: { widget: Widget; rows: number; cols: number; onChange: (d: string[][]) => void }) {
  const [text, setText] = useState(() => tableToText(widget.tableData ?? [], rows, cols));
  useEffect(() => { setText(tableToText(widget.tableData ?? [], rows, cols)); }, [widget.id, rows, cols, widget.tableData]);
  return (
    <textarea
      className="textarea mono"
      rows={6}
      value={text}
      spellCheck={false}
      placeholder="每行一行，单元格用 Tab 或逗号分隔"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onChange(parseTableText(text, rows, cols))}
      data-testid="table-data-editor"
    />
  );
}

function FontSelect({ widget, upd, fontAssets }: { widget: Widget; upd: (patch: Partial<Widget>) => void; fontAssets: { id: string; name: string }[] }) {
  return (
    <Row label="字体">
      <select className="select" value={widget.fontFamily} onChange={(e) => upd({ fontFamily: e.target.value })}>
        <option value="default">默认 LVGL 字体（不含中文）</option>
        {fontAssets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </Row>
  );
}

function pointsToText(points: [number, number][]): string {
  return points.map(([x, y]) => `${x.toFixed(3)}, ${y.toFixed(3)}`).join('\n');
}

function parseShapePointsText(text: string, minCount: number): [number, number][] | null {
  const out: [number, number][] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/[\s,，;]+/).filter(Boolean);
    if (parts.length < 2) return null;
    const x = Number(parts[0]);
    const y = Number(parts[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    out.push([clamp01(x), clamp01(y)]);
  }
  if (out.length < minCount) return null;
  return out.slice(0, 96);
}

function ShapePointsEditor({ widget, kind, onChange }: { widget: Widget; kind: ShapeKind; onChange: (pts: [number, number][] | undefined) => void }) {
  const stored = widget.shapePoints ?? (kind === 'polygon' ? DEFAULT_POLYGON_POINTS : []);
  const [text, setText] = useState(() => pointsToText(stored as [number, number][]));
  useEffect(() => {
    setText(pointsToText((widget.shapePoints ?? (kind === 'polygon' ? DEFAULT_POLYGON_POINTS : [])) as [number, number][]));
  }, [widget.id, widget.shapePoints, kind]);
  const minCount = kind === 'polygon' ? 3 : 2;
  const commit = () => {
    const pts = parseShapePointsText(text, minCount);
    if (!pts) {
      setText(pointsToText((widget.shapePoints ?? (kind === 'polygon' ? DEFAULT_POLYGON_POINTS : [])) as [number, number][]));
      return;
    }
    onChange(pts);
  };
  return (
    <textarea
      className="textarea mono"
      rows={4}
      spellCheck={false}
      value={text}
      data-testid="shape-points-editor"
      placeholder={'0.500, 0.050\n0.950, 0.350\n0.500, 0.950'}
      title="每行一个归一化顶点 x, y（0 ~ 1），失焦保存"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { commit(); (e.target as HTMLTextAreaElement).blur(); } }}
    />
  );
}

function SingleInspector({ widget }: { widget: Widget }) {
  const project = useEditor((s) => s.project);
  const activePageId = useEditor((s) => s.activePageId);
  const updateWidget = useEditor((s) => s.updateWidget);
  const renameWidget = useEditor((s) => s.renameWidget);
  const openModal = useEditor((s) => s.openModal);
  const duplicateSelected = useEditor((s) => s.duplicateSelected);
  const deleteSelected = useEditor((s) => s.deleteSelected);
  const setWidgetParent = useEditor((s) => s.setWidgetParent);
  const setWidgetLayout = useEditor((s) => s.setWidgetLayout);
  const panels = project.pages.find((p) => p.id === activePageId);
  const upd = (patch: Partial<Widget>) => updateWidget(widget.id, patch);
  const fontAssets = project.assets.filter((a) => a.kind === 'font');
  const imageAssets = project.assets.filter((a) => a.kind === 'image');
  const { width: W, height: H } = screenDims(project.screen);
  const textWidgets = ['label', 'button', 'checkbox', 'textarea', 'dropdown', 'value', 'keypad', 'menu'];
  const showsText = textWidgets.includes(widget.type);
  const isValue = widget.type === 'value';
  const pageWidgets = panels?.widgets ?? [];
  const parentPanel = widget.parentId ? pageWidgets.find((p) => p.id === widget.parentId) : undefined;
  const inAutoLayout = !!parentPanel && parentPanel.type === 'panel' && !!parentPanel.layout && parentPanel.layout.type !== 'none';
  const layoutPanels = pageWidgets.filter((p) => p.type === 'panel' && !!p.layout && p.layout.type !== 'none' && p.id !== widget.id);

  return (
    <>
      <div className="prop-header">
        <div className="type-icon"><WidgetTypeIcon type={widget.type} /></div>
        <input className="widget-name" value={widget.name} onChange={(e) => renameWidget(widget.id, e.target.value)} title="控件名称（双击修改）" />
        <button className="mini-btn" title="创建副本 (Ctrl+D)" onClick={() => duplicateSelected()}><Copy size={14} /></button>
        <button className="mini-btn danger" title="删除 (Delete)" onClick={() => deleteSelected()}><Trash2 size={14} /></button>
      </div>

      <Section title="基础属性">
        <div className="grid-2">
          <Row label="X"><NumField value={widget.x} min={0} max={W - 1} disabled={inAutoLayout} onChange={(n) => upd({ x: n })} /></Row>
          <Row label="Y"><NumField value={widget.y} min={0} max={H - 1} disabled={inAutoLayout} onChange={(n) => upd({ y: n })} /></Row>
          <Row label="宽度"><NumField value={widget.w} min={8} max={W} onChange={(n) => upd({ w: n })} /></Row>
          <Row label="高度"><NumField value={widget.h} min={8} max={H} onChange={(n) => upd({ h: n })} /></Row>
        </div>
        <div className="field-inline" style={{ gap: 14 }}>
          <label className="check-row"><input type="checkbox" checked={widget.locked ?? false} onChange={(e) => upd({ locked: e.target.checked })} /> 锁定位置</label>
          <label className="check-row"><input type="checkbox" checked={widget.visible} onChange={(e) => upd({ visible: e.target.checked })} /> 可见</label>
          <label className="check-row"><input type="checkbox" checked={widget.opacity === 100} onChange={(e) => upd({ opacity: e.target.checked ? 100 : 70 })} /> 不透明</label>
        </div>
        <Row label="整体透明"><div className="field-inline"><input type="range" min={0} max={100} value={widget.opacity} onChange={(e) => upd({ opacity: Number(e.target.value) })} style={{ flex: 1 }} /><span style={{ width: 34, textAlign: 'right', fontSize: 11.5, color: 'var(--muted)' }}>{widget.opacity}%</span></div></Row>
      </Section>

      <Section title="外观属性" defaultOpen={widget.type !== 'label'}>
        <Row label="背景颜色"><ColorField value={widget.bgColor} onChange={(v) => upd({ bgColor: v })} /></Row>
        <Row label="背景透明"><div className="field-inline"><input type="range" min={0} max={100} value={widget.bgOpacity} onChange={(e) => upd({ bgOpacity: Number(e.target.value) })} style={{ flex: 1 }} /><span style={{ width: 34, textAlign: 'right', fontSize: 11.5, color: 'var(--muted)' }}>{widget.bgOpacity}%</span></div></Row>
        <div className="grid-2">
          <Row label="边框颜色"><ColorField value={widget.borderColor} onChange={(v) => upd({ borderColor: v })} /></Row>
          <Row label="边框宽度"><NumField value={widget.borderWidth} min={0} max={20} onChange={(n) => upd({ borderWidth: n })} suffix="px" /></Row>
          <Row label="圆角"><NumField value={widget.radius} min={0} max={Math.floor(Math.min(widget.w, widget.h) / 2 || 100)} onChange={(n) => upd({ radius: n })} /></Row>
        </div>
        <div className="field-inline"><label className="check-row"><input type="checkbox" checked={widget.shadowEnabled} onChange={(e) => upd({ shadowEnabled: e.target.checked })} /> 启用阴影</label></div>
        {widget.shadowEnabled && (
          <>
            <Row label="阴影颜色"><ColorField value={widget.shadowColor} onChange={(v) => upd({ shadowColor: v })} /></Row>
            <div className="grid-3">
              <Row label="模糊"><NumField value={widget.shadowWidth} min={0} max={60} onChange={(n) => upd({ shadowWidth: n })} /></Row>
              <Row label="X 偏移"><NumField value={widget.shadowOffsetX} min={-40} max={40} onChange={(n) => upd({ shadowOffsetX: n })} /></Row>
              <Row label="Y 偏移"><NumField value={widget.shadowOffsetY} min={-40} max={40} onChange={(n) => upd({ shadowOffsetY: n })} /></Row>
            </div>
          </>
        )}
      </Section>

      {widget.type === 'panel' && (
        <Section title="自动布局（Flex / Grid）">
          <Row label="布局模式">
            <select
              className="select"
              data-testid="layout-type"
              value={widget.layout?.type ?? 'none'}
              onChange={(e) => {
                const type = e.target.value as LayoutConfig['type'];
                if (type === 'none') setWidgetLayout(widget.id, undefined);
                else setWidgetLayout(widget.id, { ...(widget.layout ?? defaultLayout(type === 'grid' ? 'grid' : 'flex')), type });
              }}
            >
              <option value="none">无（子控件绝对定位）</option>
              <option value="flex">Flex 弹性布局</option>
              <option value="grid">Grid 网格布局</option>
            </select>
          </Row>
          {widget.layout && widget.layout.type !== 'none' && (
            <>
              {widget.layout.type === 'flex' && (
                <>
                  <Row label="排列方向">
                    <select className="select" data-testid="layout-direction" value={widget.layout.direction} onChange={(e) => setWidgetLayout(widget.id, { ...widget.layout!, direction: e.target.value as LayoutConfig['direction'] })}>
                      <option value="row">水平 Row</option>
                      <option value="column">垂直 Column</option>
                    </select>
                  </Row>
                  <Row label="主轴对齐">
                    <select className="select" value={widget.layout.justify} onChange={(e) => setWidgetLayout(widget.id, { ...widget.layout!, justify: e.target.value as LayoutConfig['justify'] })}>
                      <option value="start">起始 Start</option>
                      <option value="center">居中 Center</option>
                      <option value="end">末尾 End</option>
                      <option value="spaceBetween">两端分布 Space Between</option>
                    </select>
                  </Row>
                  <Row label="交叉轴对齐">
                    <select className="select" value={widget.layout.align} onChange={(e) => setWidgetLayout(widget.id, { ...widget.layout!, align: e.target.value as LayoutConfig['align'] })}>
                      <option value="start">起始 Start</option>
                      <option value="center">居中 Center</option>
                      <option value="end">末尾 End</option>
                    </select>
                  </Row>
                </>
              )}
              {widget.layout.type === 'grid' && (
                <Row label="列数"><NumField value={widget.layout.columns} min={1} max={12} onChange={(n) => setWidgetLayout(widget.id, { ...widget.layout!, columns: n })} /></Row>
              )}
              <div className="grid-2">
                <Row label="间距"><NumField value={widget.layout.gap} min={0} max={80} onChange={(n) => setWidgetLayout(widget.id, { ...widget.layout!, gap: n })} suffix="px" /></Row>
                <Row label="内边距"><NumField value={widget.layout.padding} min={0} max={80} onChange={(n) => setWidgetLayout(widget.id, { ...widget.layout!, padding: n })} suffix="px" /></Row>
              </div>
              <div className="hint">
                子控件：在子控件的「布局归属」中选择当前面板后，画布将按 {widget.layout.type === 'flex' ? 'LVGL Flex' : 'LVGL Grid'} 自动排列（共 {pageWidgets.filter((w) => w.parentId === widget.id).length} 个）。
                {widget.layout.type === 'flex' ? ' 子控件保持自身宽高，位置由方向 / 间距 / 对齐决定。' : ' 列宽与行高等分（LV_GRID_FR(1)），子控件放在单元格左上角。'}
                导出时生成真实 <code>lv_obj_set_flex_*</code> / <code>lv_obj_set_grid_*</code> 代码。
              </div>
            </>
          )}
          {(!widget.layout || widget.layout.type === 'none') && (
            <div className="hint">启用 Flex 或 Grid 后，可在子控件的「布局归属」中选择本面板以参与自动布局；设计画布、仿真器与导出 LVGL 代码使用同一布局算法。</div>
          )}
        </Section>
      )}


      {widget.type === 'shape' && (() => {
        const kind = shapeKindOf(widget);
        const editable = hasEditableVertices(widget);
        const rotatable = isRotatableShape(kind);
        const rot = shapeRotationOf(widget);
        const maxRadius = Math.max(0, Math.floor(Math.min(widget.w, widget.h) / 2));
        return (
          <Section title="图形属性">
            <Row label="图形种类">
              <select
                className="select"
                data-testid="shape-kind"
                value={kind}
                onChange={(e) => {
                  const next = e.target.value as ShapeKind;
                  const patch: Partial<Widget> = { shapeKind: next };
                  if (next === 'polygon' && (!widget.shapePoints || widget.shapePoints.length < 3)) {
                    patch.shapePoints = DEFAULT_POLYGON_POINTS.map((p) => [p[0], p[1]] as [number, number]);
                  }
                  if (next === 'line' && kind !== 'line') {
                    patch.shapePoints = undefined;
                    patch.bgOpacity = 0;
                    patch.borderWidth = Math.max(3, widget.borderWidth);
                  }
                  if (!isRotatableShape(next)) patch.shapeRotation = 0;
                  upd(patch);
                }}
              >
                {SHAPE_KINDS.map((k) => <option key={k} value={k}>{SHAPE_KIND_LABELS[k]}</option>)}
              </select>
            </Row>
            {rotatable ? (
              <Row label="旋转角度">
                <div className="field-inline" style={{ flex: 1 }}>
                  <input
                    type="range" min={0} max={359} value={rot} style={{ flex: 1 }}
                    data-testid="shape-rotation-range"
                    onChange={(e) => upd({ shapeRotation: Number(e.target.value) })}
                  />
                  <NumField value={rot} min={0} max={359} onChange={(n) => upd({ shapeRotation: ((n % 360) + 360) % 360 })} suffix="°" width={74} />
                </div>
              </Row>
            ) : (
              <div className="hint">矩形 / 圆角矩形为轴向对齐对象（LVGL 8.3 无法旋转 lv_obj 样式），不支持旋转；需要倾斜效果请选择「自定义多边形」。</div>
            )}
            {kind === 'roundRect' && (
              <Row label="圆角半径">
                <NumField value={widget.radius > 0 ? widget.radius : 12} min={0} max={maxRadius} onChange={(n) => upd({ radius: n })} suffix="px" />
              </Row>
            )}
            {editable && (
              <>
                <div className="field-inline" style={{ gap: 6 }}>
                  <button className="btn sm" data-testid="shape-open-extensions" onClick={() => openModal('extensions')}><Puzzle size={12} /> 扩展图形库</button>
                  <button
                    className="btn sm"
                    data-testid="shape-reset-points"
                    onClick={() => {
                      if (kind === 'polygon') upd({ shapePoints: DEFAULT_POLYGON_POINTS.map((p) => [p[0], p[1]] as [number, number]) });
                      else upd({ shapePoints: undefined });
                    }}
                  >
                    重置顶点
                  </button>
                  <span className="hint" style={{ marginLeft: 'auto' }}>{(widget.shapePoints ?? (kind === 'polygon' ? DEFAULT_POLYGON_POINTS : [])).length} 个顶点</span>
                </div>
                <ShapePointsEditor
                  widget={widget}
                  kind={kind}
                  onChange={(pts) => upd({ shapePoints: pts })}
                />
                <div className="hint">
                  每行一个归一化顶点 <code>x, y</code>（0 ~ 1），失焦或 Ctrl+Enter 保存；也可在画布上选中图形后直接拖拽顶点手柄。{kind === 'polygon' ? '至少 3 个点构成闭合多边形，最多 96 个点。' : '折线为开放路径，至少 2 个点。'}
                </div>
              </>
            )}
            <div className="hint">
              图形由归一化顶点驱动：设计画布（Konva）、运行预览（SVG）与导出的 LVGL 8.3 C 代码（<code>LV_EVENT_DRAW_MAIN</code> 回调 + <code>lv_draw_polygon</code> / <code>lv_draw_line</code>）共用同一套几何。填充色、边框色与透明度沿用上方「外观属性」。
            </div>
          </Section>
        );
      })()}

      {widget.type === 'menu' && (
        <Section title="菜单属性（多级菜单树）">
          <Row label="根标题">
            <input
              className="input"
              data-testid="menu-title"
              value={widget.menuTitle ?? ''}
              placeholder="显示在顶部标题栏（留空隐藏）"
              onChange={(e) => upd({ menuTitle: e.target.value })}
            />
          </Row>
          <label className="check-row">
            <input type="checkbox" data-testid="menu-root-back" checked={!!widget.menuRootBack} onChange={(e) => upd({ menuRootBack: e.target.checked })} />
            根页面显示返回按钮（LV_MENU_ROOT_BACK_BTN_ENABLED）
          </label>
          <div className="hint">
            根页面返回按钮在 LVGL 中仅显示按钮本身（<code>lv_menu_back_btn_is_root</code> 判定为根层，不再弹栈）；需要离开页面请在控件「触摸事件」或 <code>ui_user.c</code> 中处理。
          </div>
          <MenuEntriesEditor widget={widget} />
          <div className="hint">
            导出为 LVGL 8.3 <code>lv_menu</code>：有子项的条目点击时通过 <code>lv_menu_set_load_page_event()</code> 进入子页面；
            叶子条目按所选动作生成 <code>ui_events.c</code> 动作（跳转页面 / 返回上一页 / 设置变量 / 调用 C 函数）。最多 {MAX_MENU_DEPTH} 级、{MAX_MENU_ENTRIES} 项；
            标题与条目文字使用「文本属性」中的字体、字号与文字颜色。导出的工程需在 <code>lv_conf.h</code> 中开启 <code>LV_USE_MENU 1</code>。
          </div>
        </Section>
      )}

      <Section title="布局归属">
        <Row label="父容器">
          <select className="select" data-testid="widget-parent" value={widget.parentId ?? ''} onChange={(e) => setWidgetParent(widget.id, e.target.value || null)}>
            <option value="">屏幕（不参与自动布局）</option>
            {layoutPanels.map((p) => <option key={p.id} value={p.id}>{p.name}（{p.layout?.type === 'grid' ? 'Grid' : 'Flex'}）</option>)}
          </select>
        </Row>
        {inAutoLayout
          ? <div className="warn-text" style={{ color: 'var(--accent-2)' }}>当前控件由「{parentPanel?.name}」自动布局定位，画布上不可自由拖动 X / Y；宽高仍可修改。</div>
          : <div className="hint">{layoutPanels.length ? '选择启用了自动布局的面板后，控件将由该容器的 Flex / Grid 规则定位。' : '当前页面还没有启用自动布局的面板。先选中一个面板并在「自动布局」中选择 Flex 或 Grid。'}</div>}
      </Section>

      {widget.type !== 'shape' && (
      <Section title={isValue ? '数值与文本' : '文本属性'}>
        {showsText && (
          <>
            {widget.type === 'checkbox' && <Row label="文字"><input className="input" value={widget.text} onChange={(e) => upd({ text: e.target.value })} /></Row>}
            {widget.type === 'button' && <Row label="按钮文字"><input className="input" value={widget.text} onChange={(e) => upd({ text: e.target.value })} /></Row>}
            {widget.type === 'label' && <div><textarea className="textarea" rows={2} value={widget.text} placeholder="文本内容（支持换行）" onChange={(e) => upd({ text: e.target.value })} /></div>}
            {widget.type === 'textarea' && <Row label="默认文字"><input className="input" value={widget.text} onChange={(e) => upd({ text: e.target.value })} /></Row>}
            <Row label="文字颜色"><ColorField value={widget.textColor} onChange={(v) => upd({ textColor: v })} /></Row>
            <div className="grid-2">
              <Row label="字号"><NumField value={widget.fontSize} min={6} max={128} onChange={(n) => upd({ fontSize: n })} suffix="px" /></Row>
              {widget.type !== 'menu' && (
                <Row label="对齐">
                  <select className="select" value={widget.textAlign} onChange={(e) => upd({ textAlign: e.target.value as Widget['textAlign'] })}>
                    <option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option>
                  </select>
                </Row>
              )}
            </div>
            <Row label="字体">
              <select className="select" value={widget.fontFamily} onChange={(e) => upd({ fontFamily: e.target.value })}>
                <option value="default">默认 LVGL 字体（不含中文）</option>
                {fontAssets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Row>
            {widget.type === 'keypad' && <Row label="按键文字色"><ColorField value={widget.textColor} onChange={(v) => upd({ textColor: v })} /></Row>}
          </>
        )}
        {isValue && (
          <>
            <Row label="数值"><NumField value={widget.value ?? 0} step={0.1} onChange={(n) => upd({ value: n })} /></Row>
            <div className="grid-2">
              <Row label="小数位"><NumField value={widget.decimals ?? 0} min={0} max={4} onChange={(n) => upd({ decimals: n })} /></Row>
              <Row label="单位"><input className="input" value={widget.unit ?? ''} placeholder="℃ / RPM" onChange={(e) => upd({ unit: e.target.value })} /></Row>
            </div>
            <Row label="数值颜色"><ColorField value={widget.textColor} onChange={(v) => upd({ textColor: v })} /></Row>
            <div className="grid-2">
              <Row label="字号"><NumField value={widget.fontSize} min={6} max={128} onChange={(n) => upd({ fontSize: n })} suffix="px" /></Row>
              <Row label="对齐">
                <select className="select" value={widget.textAlign} onChange={(e) => upd({ textAlign: e.target.value as Widget['textAlign'] })}>
                  <option value="left">左</option><option value="center">中</option><option value="right">右</option>
                </select>
              </Row>
            </div>
            <Row label="字体">
              <select className="select" value={widget.fontFamily} onChange={(e) => upd({ fontFamily: e.target.value })}>
                <option value="default">默认 LVGL 字体（不含中文）</option>
                {fontAssets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Row>
          </>
        )}
        {!showsText && !isValue && <div className="hint">当前控件类型没有文本属性。</div>}
      </Section>
      )}

      {widget.type === 'image' && (
        <Section title="图片设置">
          <Row label="图片素材">
            <select className="select" value={widget.imageAssetId ?? ''} onChange={(e) => upd({ imageAssetId: e.target.value })}>
              <option value="">— 未选择 —</option>
              {imageAssets.map((a) => <option key={a.id} value={a.id}>{a.name}（{a.width}×{a.height}）</option>)}
            </select>
          </Row>
          <Row label="适应方式">
            <select className="select" value={widget.fit ?? 'contain'} onChange={(e) => upd({ fit: e.target.value as Widget['fit'] })}>
              <option value="contain">等比适应 Contain</option>
              <option value="cover">等比填充 Cover</option>
              <option value="stretch">拉伸 Stretch</option>
            </select>
          </Row>
          <div className="hint">PNG/JPG/SVG 等素材在导出时转为 RGB565；带透明通道的素材自动输出 RGB565+Alpha。LVGL 端以等比缩放近似适配。</div>
        </Section>
      )}

      {widget.type === 'switch' && (
        <Section title="开关属性">
          <label className="check-row"><input type="checkbox" checked={!!widget.checked} onChange={(e) => upd({ checked: e.target.checked })} /> 默认打开</label>
          <Row label="开启颜色"><ColorField value={widget.color} onChange={(v) => upd({ color: v })} /></Row>
          <Row label="轨道颜色"><ColorField value={widget.trackColor ?? '#22344d'} onChange={(v) => upd({ trackColor: v })} /></Row>
          <Row label="滑块颜色"><ColorField value={widget.knobColor ?? '#f8fafc'} onChange={(v) => upd({ knobColor: v })} /></Row>
        </Section>
      )}

      {(widget.type === 'slider' || widget.type === 'bar' || widget.type === 'arc') && (
        <Section title="数值范围与样式">
          <div className="grid-3">
            <Row label="最小"><NumField value={widget.min ?? 0} onChange={(n) => upd({ min: n })} /></Row>
            <Row label="最大"><NumField value={widget.max ?? 100} onChange={(n) => upd({ max: n })} /></Row>
            <Row label="当前"><NumField value={widget.value ?? 0} onChange={(n) => upd({ value: n })} /></Row>
          </div>
          {widget.type === 'slider' && <Row label="步长"><NumField value={widget.step ?? 1} min={1} onChange={(n) => upd({ step: n })} /></Row>}
          <Row label="强调颜色"><ColorField value={widget.color} onChange={(v) => upd({ color: v })} /></Row>
          <Row label="轨道颜色"><ColorField value={widget.trackColor ?? '#22344d'} onChange={(v) => upd({ trackColor: v })} /></Row>
          {widget.type === 'slider' && <Row label="手柄颜色"><ColorField value={widget.knobColor ?? '#f8fafc'} onChange={(v) => upd({ knobColor: v })} /></Row>}
          {widget.type === 'arc' && (
            <>
              <Row label="弧线粗细"><NumField value={widget.thickness ?? 12} min={2} max={40} onChange={(n) => upd({ thickness: n })} /></Row>
              <label className="check-row"><input type="checkbox" checked={!!widget.showValue} onChange={(e) => upd({ showValue: e.target.checked })} /> 在中心显示数值</label>
            </>
          )}
        </Section>
      )}

      {widget.type === 'led' && (
        <Section title="指示灯属性">
          <label className="check-row"><input type="checkbox" checked={widget.on !== false} onChange={(e) => upd({ on: e.target.checked })} /> 默认点亮</label>
          <Row label="点亮颜色"><ColorField value={widget.color} onChange={(v) => upd({ color: v })} /></Row>
          <Row label="熄灭颜色"><ColorField value={widget.offColor ?? '#475569'} onChange={(v) => upd({ offColor: v })} /></Row>
          <label className="check-row"><input type="checkbox" checked={!!widget.pulse} onChange={(e) => upd({ pulse: e.target.checked })} /> 呼吸脉冲动画（模拟器）</label>
          <div className="hint">脉冲为模拟器 CSS 动画；LVGL 8.3 导出为静态亮灭（绑定变量时随状态变色并发光）。</div>
        </Section>
      )}

      {widget.type === 'dropdown' && (
        <Section title="下拉选项">
          <div>
            <label className="hint" style={{ display: 'block', marginBottom: 4 }}>每行一个选项</label>
            <textarea className="textarea" rows={4} value={(widget.options ?? []).join('\n')} onChange={(e) => {
              const options = e.target.value.split('\n');
              upd({ options, selectedIndex: Math.min(widget.selectedIndex ?? 0, Math.max(0, options.length - 1)) });
            }} />
          </div>
          <Row label="默认选中"><NumField value={widget.selectedIndex ?? 0} min={0} max={Math.max(0, (widget.options?.length ?? 1) - 1)} onChange={(n) => upd({ selectedIndex: n })} /></Row>
        </Section>
      )}

      {widget.type === 'checkbox' && (
        <Section title="复选框属性">
          <label className="check-row"><input type="checkbox" checked={!!widget.checked} onChange={(e) => upd({ checked: e.target.checked })} /> 默认勾选</label>
          <Row label="选中颜色"><ColorField value={widget.color} onChange={(v) => upd({ color: v })} /></Row>
        </Section>
      )}

      {widget.type === 'chart' && (
        <Section title="图表属性">
          <Row label="初始数据"><PointsEditor points={widget.chartPoints ?? []} onChange={(p) => upd({ chartPoints: p })} /></Row>
          <div className="grid-2">
            <Row label="Y 最小值"><NumField value={widget.chartMin ?? 0} onChange={(n) => upd({ chartMin: n })} /></Row>
            <Row label="Y 最大值"><NumField value={widget.chartMax ?? 100} onChange={(n) => upd({ chartMax: n })} /></Row>
          </div>
          <Row label="曲线颜色"><ColorField value={widget.color} onChange={(v) => upd({ color: v })} /></Row>
          <Row label="网格颜色"><ColorField value={widget.gridColor ?? '#24364d'} onChange={(v) => upd({ gridColor: v })} /></Row>
          <label className="check-row"><input type="checkbox" checked={!!widget.showPoints} onChange={(e) => upd({ showPoints: e.target.checked })} /> 显示数据点</label>
          <div className="hint">导出为 LVGL <code>lv_chart</code> 折线图；绑定变量后每次变量变化自动追加数据点（窗口长度为初始数据点数）。</div>
        </Section>
      )}

      {widget.type === 'textarea' && (
        <Section title="输入框属性">
          <Row label="占位提示"><input className="input" value={widget.placeholder ?? ''} onChange={(e) => upd({ placeholder: e.target.value })} /></Row>
          <Row label="最大长度"><NumField value={widget.maxLength ?? 32} min={1} max={200} onChange={(n) => upd({ maxLength: n })} /></Row>
        </Section>
      )}

      {widget.type === 'keypad' && (
        <Section title="数字键盘属性">
          <Row label="目标输入框">
            <select className="select" value={widget.targetId ?? ''} onChange={(e) => upd({ targetId: e.target.value })}>
              <option value="">— 选择输入框 —</option>
              {(panels?.widgets ?? []).filter((w) => w.type === 'textarea').map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </Row>
          <Row label="强调颜色"><ColorField value={widget.color} onChange={(v) => upd({ color: v })} /></Row>
          <Row label="按键颜色"><ColorField value={widget.keyColor ?? '#22344d'} onChange={(v) => upd({ keyColor: v })} /></Row>
          <div className="hint">布局为 3 列 × 4 行：7 8 9 / 4 5 6 / 1 2 3 / . 0 退格。点击按键会写入目标输入框并触发其「数值改变」事件与双向绑定。</div>
        </Section>
      )}

      {widget.type === 'table' && (() => {
        const rows = Math.max(1, Math.min(64, widget.rows ?? widget.tableData?.length ?? 4));
        const cols = Math.max(1, Math.min(16, widget.cols ?? widget.tableData?.[0]?.length ?? 4));
        return (
          <Section title="表格属性">
            <div className="grid-2">
              <Row label="行数"><NumField value={rows} min={1} max={64} onChange={(n) => upd({ rows: n, cols, tableData: resizeTableMatrix(widget, n, cols) })} /></Row>
              <Row label="列数"><NumField value={cols} min={1} max={16} onChange={(n) => upd({ rows, cols: n, tableData: resizeTableMatrix(widget, rows, n) })} /></Row>
            </div>
            <div>
              <label className="hint" style={{ display: 'block', marginBottom: 4 }}>单元格数据（每行一行，Tab 或逗号分隔列；失焦后保存）</label>
              <TableDataEditor widget={widget} rows={rows} cols={cols} onChange={(d) => upd({ tableData: d })} />
            </div>
            <Row label="表头 / 强调色"><ColorField value={widget.color} onChange={(v) => upd({ color: v })} /></Row>
            <Row label="文字颜色"><ColorField value={widget.textColor} onChange={(v) => upd({ textColor: v })} /></Row>
            <div className="grid-2">
              <Row label="字号"><NumField value={widget.fontSize} min={6} max={48} onChange={(n) => upd({ fontSize: n })} suffix="px" /></Row>
              <FontSelect widget={widget} upd={upd} fontAssets={fontAssets} />
            </div>
            <div className="hint">导出为 LVGL <code>lv_table</code>：行列上限分别为 64 / 16，单元格用 <code>lv_table_set_cell_value()</code> 写入；表头强调色不单独绘制，仅用于画布/仿真器表头提示色。</div>
          </Section>
        );
      })()}

      {widget.type === 'calendar' && (
        <Section title="日历属性">
          <Row label="选中日期"><input className="input" type="date" value={widget.selectedDate ?? '2026-12-21'} onChange={(e) => upd({ selectedDate: e.target.value || '2026-12-21' })} data-testid="calendar-date" /></Row>
          <Row label="强调颜色"><ColorField value={widget.color} onChange={(v) => upd({ color: v })} /></Row>
          <Row label="文字颜色"><ColorField value={widget.textColor} onChange={(v) => upd({ textColor: v })} /></Row>
          <div className="grid-2">
            <Row label="字号"><NumField value={widget.fontSize} min={6} max={48} onChange={(n) => upd({ fontSize: n })} suffix="px" /></Row>
            <FontSelect widget={widget} upd={upd} fontAssets={fontAssets} />
          </div>
          <div className="hint">导出为 <code>lv_calendar</code> + <code>lv_calendar_header_arrow_create</code>；日期用于设置显示月份与今日日期（<code>lv_calendar_set_showed_date</code> / <code>set_today_date</code>）。</div>
        </Section>
      )}

      {widget.type === 'qrcode' && (
        <Section title="二维码属性">
          <div>
            <label className="hint" style={{ display: 'block', marginBottom: 4 }}>二维码内容（文本 / URL，UTF-8）</label>
            <textarea className="textarea" rows={3} value={widget.text} onChange={(e) => upd({ text: e.target.value })} data-testid="qrcode-text" />
          </div>
          <Row label="深色模块"><ColorField value={widget.textColor} onChange={(v) => upd({ textColor: v })} /></Row>
          <Row label="浅色底"><ColorField value={widget.bgColor} onChange={(v) => upd({ bgColor: v, bgOpacity: 100 })} /></Row>
          <div className="hint">导出为 LVGL 内置 <code>lv_qrcode</code>：边长取控件宽高较小值（限制 21~320 px），内容字节数需在二维码版本 1~40 容量内（纠错 M 最大约 2331 字节）。设计画布与仿真器使用同一内容实时计算真实二维码矩阵。</div>
        </Section>
      )}

      {(widget.type === 'roller' || widget.type === 'list') && (
        <Section title={widget.type === 'roller' ? '滚轮选项' : '列表选项'}>
          <div>
            <label className="hint" style={{ display: 'block', marginBottom: 4 }}>每行一个选项</label>
            <textarea
              className="textarea"
              rows={4}
              value={(widget.options ?? []).join('\n')}
              onChange={(e) => {
                const options = e.target.value.split('\n');
                upd({ options, selectedIndex: Math.min(widget.selectedIndex ?? 0, Math.max(0, options.length - 1)) });
              }}
              data-testid="options-editor"
            />
          </div>
          <Row label="默认选中"><NumField value={widget.selectedIndex ?? 0} min={0} max={Math.max(0, (widget.options?.length ?? 1) - 1)} onChange={(n) => upd({ selectedIndex: n })} /></Row>
          <Row label="强调颜色"><ColorField value={widget.color} onChange={(v) => upd({ color: v })} /></Row>
          <Row label="文字颜色"><ColorField value={widget.textColor} onChange={(v) => upd({ textColor: v })} /></Row>
          <div className="grid-2">
            <Row label="字号"><NumField value={widget.fontSize} min={6} max={48} onChange={(n) => upd({ fontSize: n })} suffix="px" /></Row>
            <FontSelect widget={widget} upd={upd} fontAssets={fontAssets} />
          </div>
          <div className="hint">
            {widget.type === 'roller'
              ? '导出为 lv_roller：选项以 "\\n" 分隔，可见行数按控件高度与字号自动计算（1~6 行），选中行使用强调色背景。支持与整型变量双向绑定索引。'
              : '导出为 lv_list：每个选项生成一个 lv_list_add_btn，默认选中项使用强调色背景。画布 / 仿真器中可点击切换选中项。'}
          </div>
        </Section>
      )}

      <Section title="数据绑定">
        <BindingEditor widget={widget} />
      </Section>

      <Section title="触摸事件">
        <EventsEditor widget={widget} />
      </Section>

      <Section title="LVGL 导出属性" defaultOpen={false}>
        <div className="hint" style={{ lineHeight: 1.8 }}>
          导出目标：<b>LVGL 8.3</b> / C 语言 / RGB565。<br />
          控件对象：<code>lv_{({ value: 'label', label: 'label', led: 'obj', panel: 'obj', qrcode: 'qrcode', table: 'table', calendar: 'calendar', roller: 'roller', list: 'list', shape: 'obj', menu: 'menu' } as Record<string, string>)[widget.type] ?? widget.type}_create()</code><br />
          字体：{widget.fontFamily === 'default' ? 'LV_FONT_DEFAULT（内置 Montserrat，不含中文）' : `&ui_font_${widget.fontFamily.replace(/[^A-Za-z0-9_]/g, '_')}_${Math.round(widget.fontSize)}（按实际字符裁剪）`}<br />
          绑定：{widget.binding ? (project.variables.find((v) => v.id === widget.binding?.variableId)?.name ? `ui_var_${project.variables.find((v) => v.id === widget.binding?.variableId)?.name}` : '—') : '无'}<br />
          事件：{widget.events.reduce((n, e) => n + e.actions.length, 0)} 个动作
        </div>
      </Section>
    </>
  );
}

const ALIGN_ITEMS: { kind: AlignKind; label: string }[] = [
  { kind: 'left', label: '左对齐' }, { kind: 'hcenter', label: '水平居中' }, { kind: 'right', label: '右对齐' },
  { kind: 'top', label: '顶对齐' }, { kind: 'vcenter', label: '垂直居中' }, { kind: 'bottom', label: '底对齐' },
];

function MultiInspector({ ids }: { ids: string[] }) {
  const project = useEditor((s) => s.project);
  const activePageId = useEditor((s) => s.activePageId);
  const alignSelected = useEditor((s) => s.alignSelected);
  const distributeSelected = useEditor((s) => s.distributeSelected);
  const sizeSelected = useEditor((s) => s.sizeSelected);
  const duplicateSelected = useEditor((s) => s.duplicateSelected);
  const deleteSelected = useEditor((s) => s.deleteSelected);
  const page = project.pages.find((p) => p.id === activePageId);
  const items = (page?.widgets ?? []).filter((w) => ids.includes(w.id));
  return (
    <>
      <div className="prop-header">
        <div className="type-icon"><Move size={15} /></div>
        <div style={{ flex: 1, fontWeight: 600 }}>已选择 {ids.length} 个控件</div>
        <button className="mini-btn" title="创建副本 (Ctrl+D)" onClick={() => duplicateSelected()}><Copy size={14} /></button>
        <button className="mini-btn danger" title="删除 (Delete)" onClick={() => deleteSelected()}><Trash2 size={14} /></button>
      </div>
      <Section title="对齐与分布">
        <div className="grid-2">
          {ALIGN_ITEMS.map((a) => <button key={a.kind} className="btn sm" onClick={() => alignSelected(a.kind)}>{a.label}</button>)}
        </div>
        <div className="grid-2">
          <button className="btn sm" onClick={() => distributeSelected('h')} disabled={ids.length < 3}>水平均匀分布</button>
          <button className="btn sm" onClick={() => distributeSelected('v')} disabled={ids.length < 3}>垂直均匀分布</button>
          <button className="btn sm" onClick={() => sizeSelected('w')}>统一宽度</button>
          <button className="btn sm" onClick={() => sizeSelected('h')}>统一高度</button>
        </div>
        <div className="hint">左/右/水平居中相对于选区包围盒；顶/底/垂直居中相对于选区；批量尺寸以最大值为准。</div>
      </Section>
      <Section title="选中控件">
        <div style={{ maxHeight: 220, overflowY: 'auto' }}>
          {items.map((w) => (
            <div key={w.id} className="field-inline" style={{ height: 28, fontSize: 12 }}>
              <span style={{ color: 'var(--accent-2)', display: 'grid', placeItems: 'center' }}><WidgetTypeIcon type={w.type} size={13} /></span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.name}</span>
              <span style={{ color: 'var(--muted)', fontSize: 11 }}>{w.x},{w.y} · {w.w}×{w.h}</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title="提示" defaultOpen>
        <div className="hint">多选状态下仅支持对齐、分布、统一尺寸、复制与删除。要编辑单个控件属性，请点击其中任意一个取消多选。</div>
      </Section>
    </>
  );
}

export default function RightPanel() {
  const project = useEditor((s) => s.project);
  const activePageId = useEditor((s) => s.activePageId);
  const selectedIds = useEditor((s) => s.selectedIds);
  const openModal = useEditor((s) => s.openModal);
  const page = project.pages.find((p) => p.id === activePageId) ?? project.pages[0];
  const selected = page.widgets.filter((w) => selectedIds.includes(w.id));
  const { width: W, height: H } = screenDims(project.screen);
  const eventCount = project.pages.reduce((n, p) => n + p.widgets.reduce((m, w) => m + w.events.reduce((k, e) => k + e.actions.length, 0), 0), 0);

  return (
    <div className="right-panel" style={{ width: '100%' }}>
      <div className="panel-head">
        <div className="panel-title"><SlidersHorizontal size={14} /> 属性面板</div>
      </div>
      <div className="right-body" data-testid="right-panel">
        {selected.length === 0 && (
          <>
            <div className="inspector-empty">
              <div className="big-icon"><MousePointerClick size={22} /></div>
              <div style={{ color: 'var(--text-2)', fontWeight: 600, fontSize: 13, marginBottom: 4 }}>未选中控件</div>
              在画布中点击控件，或从左侧图层列表选择。<br />Shift / Ctrl 点击可多选，拖动空白区域可框选。
            </div>
            <Section title="当前工程" defaultOpen>
              <div className="hint" style={{ lineHeight: 1.9 }}>
                工程名称：<b>{project.name}</b><br />
                屏幕：<b>{W} × {H}</b> · {project.screen.orientation === 'landscape' ? '横屏' : '竖屏'} · RGB565<br />
                页面：{project.pages.length} 个 · 控件：{project.pages.reduce((n, p) => n + p.widgets.length, 0)} 个<br />
                变量：{project.variables.length} 个 · 事件动作：{eventCount} 个<br />
                素材：{project.assets.length} 个（图片 {project.assets.filter((a) => a.kind === 'image').length} / 字体 {project.assets.filter((a) => a.kind === 'font').length}）<br />
                主题：{project.themes?.length ?? 0} 个 · 流程：{project.flows?.length ?? 0} 个 · 通信连接：{project.comm?.connections?.length ?? 0} 个
              </div>
              <div className="grid-2">
                <button className="btn sm" onClick={() => openModal('screen')}>屏幕配置</button>
                <button className="btn sm" onClick={() => openModal('newproject')}>切换示例 / 新建</button>
                <button className="btn sm" onClick={() => openModal('themes')}>主题与令牌</button>
                <button className="btn sm" onClick={() => openModal('flows')}>逻辑流程</button>
                <button className="btn sm" onClick={() => openModal('comm')}>通信配置</button>
                <button className="btn sm" onClick={() => openModal('ai')}>AI 助手</button>
              </div>
            </Section>
            <Section title="快速开始" defaultOpen>
              <div className="hint" style={{ lineHeight: 1.85 }}>
                1. 从左侧控件库点击或拖拽控件到画布。<br />
                2. 选中控件后在右侧修改属性、绑定变量、添加触摸事件。<br />
                3. 在左侧「页面」管理多页面，在「变量」中配置传感器模拟数据。<br />
                4. 点击顶部「运行预览」实时调试验证交互。<br />
                5. 点击「导出代码」生成可编译的 LVGL 8.3 C 工程 ZIP。
              </div>
            </Section>
          </>
        )}
        {selected.length === 1 && <SingleInspector widget={selected[0]} />}
        {selected.length > 1 && <MultiInspector ids={selectedIds} />}
      </div>
    </div>
  );
}
