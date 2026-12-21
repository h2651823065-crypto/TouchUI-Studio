import { useEffect, useMemo, useRef, useState } from 'react';
import { Workflow, Plus, Trash2, AlertTriangle, Play } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { Flow, FlowNode, FlowNodeConfig, FlowNodeType, Project, Widget } from '../types';
import ModalShell from './ModalShell';
import {
  FLOW_NODE_META, FLOW_NODE_ORDER, FLOW_OP_LABELS, validateFlows, type FlowPort,
} from '../core/flows';
import { EVENT_LABELS } from '../core/defaults';

const NODE_W = 176;
const NODE_H = 64;

const TEXT_TARGET_TYPES: Widget['type'][] = ['label', 'button', 'value', 'checkbox', 'textarea', 'table', 'calendar', 'roller', 'list'];

function portY(node: FlowNode, port: FlowPort): number {
  const outs = FLOW_NODE_META[node.type].outputs;
  if (outs.length >= 2) return port === 'true' ? 22 : port === 'false' ? 46 : 34;
  return 32;
}

function findWidget(project: Project, id: string | undefined): Widget | undefined {
  if (!id) return undefined;
  for (const p of project.pages) {
    const w = p.widgets.find((x) => x.id === id);
    if (w) return w;
  }
  return undefined;
}

function describeNode(node: FlowNode, project: Project): string {
  const c = node.config;
  switch (node.type) {
    case 'trigger': {
      const w = findWidget(project, c.widgetId);
      return `${w ? w.name : '未选择控件'} · ${EVENT_LABELS[c.trigger ?? 'click'] ?? c.trigger}`;
    }
    case 'timer': return `每 ${c.periodMs ?? 1000} ms`;
    case 'condition': {
      const v = project.variables.find((x) => x.id === c.variableId);
      return `${v ? v.name : '未选择变量'} ${c.op ?? '=='} ${c.value ?? ''}`;
    }
    case 'set_var': {
      const v = project.variables.find((x) => x.id === c.variableId);
      return `${v ? v.name : '未选择变量'} ${c.op ?? '='} ${c.value ?? ''}`;
    }
    case 'set_text': {
      const w = findWidget(project, c.targetWidgetId);
      return `${w ? w.name : '未选择控件'} = "${c.text ?? ''}"`;
    }
    case 'goto_page': return project.pages.find((p) => p.id === c.pageId)?.name ?? '未选择页面';
    case 'call_c': return `${c.functionName || '未填写'}()`;
    case 'log': return c.message ? `"${c.message}"` : '（空消息）';
    case 'delay': return `等待 ${c.delayMs ?? 500} ms`;
    default: return '';
  }
}

interface NodeDrag { kind: 'node'; nodeId: string; offsetX: number; offsetY: number; x: number; y: number }
interface ConnectDrag { kind: 'connect'; from: string; port: FlowPort; x: number; y: number }
type DragState = NodeDrag | ConnectDrag | null;

function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export default function FlowsModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const addFlow = useEditor((s) => s.addFlow);
  const updateFlow = useEditor((s) => s.updateFlow);
  const removeFlow = useEditor((s) => s.removeFlow);
  const addFlowNode = useEditor((s) => s.addFlowNode);
  const updateFlowNode = useEditor((s) => s.updateFlowNode);
  const removeFlowNode = useEditor((s) => s.removeFlowNode);
  const addFlowEdge = useEditor((s) => s.addFlowEdge);
  const removeFlowEdge = useEditor((s) => s.removeFlowEdge);
  const toast = useEditor((s) => s.toast);

  const flows = project.flows ?? [];
  const [flowId, setFlowId] = useState<string>(flows[0]?.id ?? '');
  const flow = flows.find((f) => f.id === flowId) ?? flows[0] ?? null;
  const [nodeId, setNodeId] = useState<string>('');
  const [drag, setDrag] = useState<DragState>(null);
  const [nameDraft, setNameDraft] = useState(flow?.name ?? '');
  const canvasRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (flow && flow.id !== flowId) setFlowId(flow.id);
  }, [flow, flowId]);

  useEffect(() => {
    setNameDraft(flow?.name ?? '');
  }, [flow?.id, flow?.name]);

  const selectedNode = flow?.nodes.find((n) => n.id === nodeId) ?? null;

  const widgets = useMemo(() => project.pages.flatMap((p) => p.widgets.map((w) => ({ id: w.id, label: `${p.name} / ${w.name}`, type: w.type }))), [project.pages]);
  const textWidgets = useMemo(() => widgets.filter((w) => TEXT_TARGET_TYPES.includes(w.type)), [widgets]);

  const flowIssues = useMemo(() => {
    if (!flow) return [];
    const prefix = `流程「${flow.name}」`;
    const issues = validateFlows(project).filter((m) => m.startsWith(prefix));
    for (const e of flow.edges) {
      if (!flow.nodes.some((n) => n.id === e.from) || !flow.nodes.some((n) => n.id === e.to)) issues.push(`${prefix} 存在指向不存在节点的连线`);
    }
    return issues;
  }, [project, flow]);

  const canvasPoint = (clientX: number, clientY: number) => {
    const el = canvasRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  };

  useEffect(() => {
    if (!drag || !flow) return;
    const onMove = (e: MouseEvent) => {
      const p = canvasPoint(e.clientX, e.clientY);
      setDrag((d) => {
        if (!d) return d;
        if (d.kind === 'node') return { ...d, x: Math.max(0, p.x - d.offsetX), y: Math.max(0, p.y - d.offsetY) };
        return { ...d, x: p.x, y: p.y };
      });
    };
    const onUp = (e: MouseEvent) => {
      const p = canvasPoint(e.clientX, e.clientY);
      if (drag.kind === 'node') {
        updateFlowNode(flow.id, drag.nodeId, { x: Math.max(0, Math.round(p.x - drag.offsetX)), y: Math.max(0, Math.round(p.y - drag.offsetY)) });
      } else {
        const hit = flow.nodes.find((n) => p.x >= n.x && p.x <= n.x + NODE_W && p.y >= n.y && p.y <= n.y + NODE_H);
        if (hit && hit.id !== drag.from) {
          addFlowEdge(flow.id, drag.from, drag.port, hit.id);
        } else if (hit && hit.id === drag.from) {
          toast('不能把节点连到自己', 'warn');
        }
      }
      setDrag(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, flow?.id, flow?.nodes]);

  const createFlow = () => {
    const id = addFlow();
    setFlowId(id);
    setNodeId('');
    toast('已新建流程（空流程需要在画布中添加触发或定时器节点）', 'success');
  };

  const commitName = () => {
    if (!flow) return;
    const n = nameDraft.trim() || '未命名流程';
    if (n !== flow.name) updateFlow(flow.id, { name: n });
    setNameDraft(n);
  };

  const addNode = (type: FlowNodeType) => {
    if (!flow) {
      toast('请先新建一个流程', 'warn');
      return;
    }
    const col = flow.nodes.length % 4;
    const row = Math.floor(flow.nodes.length / 4);
    const id = addFlowNode(flow.id, type, 40 + col * 210, 48 + row * 112);
    if (id) setNodeId(id);
  };

  const removeNode = (id: string) => {
    if (!flow) return;
    removeFlowNode(flow.id, id);
    if (nodeId === id) setNodeId('');
  };

  const setCfg = (patch: Partial<FlowNodeConfig>) => {
    if (!flow || !selectedNode) return;
    updateFlowNode(flow.id, selectedNode.id, undefined, patch);
  };

  const canvasW = Math.max(980, ...(flow?.nodes.map((n) => n.x + NODE_W + 80) ?? [0]), 980);
  const canvasH = Math.max(430, ...(flow?.nodes.map((n) => n.y + NODE_H + 80) ?? [0]), 430);

  const renderInspector = (node: FlowNode) => {
    const c = node.config;
    const meta = FLOW_NODE_META[node.type];
    return (
      <div data-testid="flow-inspector">
        <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 0 }}>
          <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: meta.color, marginRight: 6 }} />
          节点属性：{meta.label}
        </div>
        <div className="hint" style={{ marginBottom: 8 }}>{meta.desc}</div>
        <div className="form-field">
          <label>节点名称</label>
          <input
            className="input"
            value={node.name}
            onChange={(e) => flow && updateFlowNode(flow.id, node.id, { name: e.target.value })}
            data-testid="flow-node-name"
          />
        </div>

        {node.type === 'trigger' && (
          <>
            <div className="form-field">
              <label>触发控件</label>
              <select className="select" value={c.widgetId ?? ''} onChange={(e) => setCfg({ widgetId: e.target.value })} data-testid="flow-cfg-widget">
                <option value="">— 请选择控件 —</option>
                {widgets.map((w) => <option key={w.id} value={w.id}>{w.label}（{w.type}）</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>触摸事件</label>
              <select className="select" value={c.trigger ?? 'click'} onChange={(e) => setCfg({ trigger: e.target.value as FlowNodeConfig['trigger'] })} data-testid="flow-cfg-trigger">
                {Object.entries(EVENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="hint">导出时该控件会自动绑定对应事件并调用本流程节点；即使控件本身没配置常规事件也会补挂回调。</div>
          </>
        )}

        {node.type === 'timer' && (
          <div className="form-field">
            <label>周期（毫秒，≥ 10）</label>
            <input
              className="input" type="number" min={10} max={3600000}
              value={c.periodMs ?? 1000}
              onChange={(e) => setCfg({ periodMs: Math.max(10, Math.round(Number(e.target.value) || 10)) })}
              data-testid="flow-cfg-period"
            />
          </div>
        )}

        {node.type === 'condition' && (
          <>
            <div className="form-field">
              <label>变量</label>
              <select className="select" value={c.variableId ?? ''} onChange={(e) => setCfg({ variableId: e.target.value })} data-testid="flow-cfg-variable">
                <option value="">— 请选择变量 —</option>
                {project.variables.map((v) => <option key={v.id} value={v.id}>{v.name}（{v.type}）</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>比较运算</label>
              <select className="select" value={c.op ?? '>'} onChange={(e) => setCfg({ op: e.target.value as FlowNodeConfig['op'] })} data-testid="flow-cfg-op">
                {['==', '!=', '>', '>=', '<', '<='].map((op) => <option key={op} value={op}>{FLOW_OP_LABELS[op]}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>比较值</label>
              <input className="input" value={c.value ?? ''} onChange={(e) => setCfg({ value: e.target.value })} data-testid="flow-cfg-value" />
            </div>
            <div className="hint">成立走右侧「是」端口，不成立走「否」端口。</div>
          </>
        )}

        {node.type === 'set_var' && (
          <>
            <div className="form-field">
              <label>变量</label>
              <select className="select" value={c.variableId ?? ''} onChange={(e) => setCfg({ variableId: e.target.value })} data-testid="flow-cfg-variable">
                <option value="">— 请选择变量 —</option>
                {project.variables.map((v) => <option key={v.id} value={v.id}>{v.name}（{v.type}）</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>运算</label>
              <select className="select" value={c.op ?? '='} onChange={(e) => setCfg({ op: e.target.value as FlowNodeConfig['op'] })} data-testid="flow-cfg-op">
                {['=', '+=', '-=', '*=', '/='].map((op) => <option key={op} value={op}>{FLOW_OP_LABELS[op]}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>右值</label>
              <input className="input" value={c.value ?? ''} onChange={(e) => setCfg({ value: e.target.value })} data-testid="flow-cfg-value" />
            </div>
            <div className="hint">bool 变量：设为 true/false，或 += toggle 取反；string 变量：= 赋值，+= 追加文本。</div>
          </>
        )}

        {node.type === 'set_text' && (
          <>
            <div className="form-field">
              <label>目标控件</label>
              <select className="select" value={c.targetWidgetId ?? ''} onChange={(e) => setCfg({ targetWidgetId: e.target.value })} data-testid="flow-cfg-target">
                <option value="">— 请选择控件 —</option>
                {textWidgets.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>新文字</label>
              <input className="input" value={c.text ?? ''} onChange={(e) => setCfg({ text: e.target.value })} data-testid="flow-cfg-text" />
            </div>
            <div className="hint">按钮会写入其子标签；滚轮/列表会按文本匹配选项或按数字索引选中；表格写入 (0,0) 单元格；日历支持 YYYY-MM-DD。</div>
          </>
        )}

        {node.type === 'goto_page' && (
          <div className="form-field">
            <label>目标页面</label>
            <select className="select" value={c.pageId ?? ''} onChange={(e) => setCfg({ pageId: e.target.value })} data-testid="flow-cfg-page">
              <option value="">— 请选择页面 —</option>
              {project.pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        )}

        {node.type === 'call_c' && (
          <>
            <div className="form-field">
              <label>C 函数名（void Func(void)）</label>
              <input className="input" value={c.functionName ?? ''} onChange={(e) => setCfg({ functionName: e.target.value })} placeholder="例如 Motor_Start" data-testid="flow-cfg-fn" />
            </div>
            <div className="hint">函数在 ui_user.c 中实现；GCC 工具链下未实现时会由 ui_user_weak.c 的弱符号空桩兜底。</div>
          </>
        )}

        {node.type === 'log' && (
          <div className="form-field">
            <label>日志内容</label>
            <input className="input" value={c.message ?? ''} onChange={(e) => setCfg({ message: e.target.value })} data-testid="flow-cfg-message" />
          </div>
        )}

        {node.type === 'delay' && (
          <div className="form-field">
            <label>延时（毫秒，≥ 1）</label>
            <input
              className="input" type="number" min={1} max={600000}
              value={c.delayMs ?? 500}
              onChange={(e) => setCfg({ delayMs: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
              data-testid="flow-cfg-delay"
            />
          </div>
        )}

        <div style={{ display: 'flex', gap: 6, marginTop: 12 }}>
          <button className="btn sm danger" onClick={() => removeNode(node.id)} data-testid="flow-node-delete"><Trash2 size={12} /> 删除节点</button>
        </div>
        <div className="hint" style={{ marginTop: 10 }}>
          id：<code>{node.id}</code><br />
          位置：({Math.round(node.x + (drag?.kind === 'node' && drag.nodeId === node.id ? drag.x - node.x : 0))}, {Math.round(node.y + (drag?.kind === 'node' && drag.nodeId === node.id ? drag.y - node.y : 0))})
        </div>
      </div>
    );
  };

  return (
    <ModalShell
      kind="flows"
      title="逻辑流程（节点画布）"
      sub="用触发/定时器启动流程，节点之间用连线传递执行；导出为 ui_flows.c 中的 C 节点函数（真实 LVGL 定时器与事件回调）"
      icon={<Workflow size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">
            {flows.length} 个流程 · 当前 {flow ? `${flow.nodes.length} 节点 / ${flow.edges.length} 连线` : '未选择'}
            {' '}· 导出代码执行深度上限 64，delay 节点使用一次性 lv_timer
          </div>
          <button className="btn" onClick={createFlow} data-testid="flow-new"><Plus size={14} /> 新建流程</button>
          <button className="btn primary" onClick={onClose}>完成</button>
        </>
      )}
    >
      {flows.length === 0 ? (
        <div className="empty-state">
          当前工程还没有逻辑流程。点击下方「新建流程」创建一个空流程，然后从左侧节点库添加「触发」「定时器」「条件判断」「变量运算」「修改文字」等节点，
          拖动节点右侧的圆形端口到另一个节点即可连线。
          <div style={{ marginTop: 12 }}>
            <button className="btn primary" onClick={createFlow} data-testid="flow-new-empty"><Plus size={14} /> 新建第一个流程</button>
          </div>
        </div>
      ) : (
        <>
          <div className="field-inline" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
            <select className="select" style={{ width: 190 }} value={flow?.id ?? ''} onChange={(e) => { setFlowId(e.target.value); setNodeId(''); }} data-testid="flow-select">
              {flows.map((f) => <option key={f.id} value={f.id}>{f.name}{f.enabled ? '' : '（已禁用）'}</option>)}
            </select>
            {flow && (
              <>
                <input
                  className="input"
                  style={{ width: 180 }}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={commitName}
                  onKeyDown={(e) => { if (e.key === 'Enter') { commitName(); (e.target as HTMLInputElement).blur(); } }}
                  placeholder="流程名称"
                  data-testid="flow-name"
                />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-2)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={flow.enabled}
                    onChange={(e) => updateFlow(flow.id, { enabled: e.target.checked })}
                    data-testid="flow-enabled"
                  />
                  启用（导出并在仿真中执行）
                </label>
                <button
                  className="btn sm danger"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => {
                    removeFlow(flow.id);
                    setNodeId('');
                    toast(`已删除流程「${flow.name}」`, 'info');
                  }}
                  data-testid="flow-delete"
                >
                  <Trash2 size={12} /> 删除流程
                </button>
              </>
            )}
          </div>

          {flowIssues.length > 0 && (
            <div className="warn-list" style={{ marginBottom: 8 }} data-testid="flow-issues">
              {flowIssues.map((m, i) => (
                <div key={i} className="warn-item">
                  <AlertTriangle size={13} style={{ flex: '0 0 auto', marginTop: 1 }} />
                  <span>{m}</span>
                </div>
              ))}
            </div>
          )}

          {flow && (
            <div style={{ display: 'grid', gridTemplateColumns: '148px 1fr 248px', gap: 10, alignItems: 'start' }}>
              {/* 节点库 */}
              <div>
                <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 0 }}>节点库（点击添加）</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="flow-palette">
                  {FLOW_NODE_ORDER.map((t) => {
                    const meta = FLOW_NODE_META[t];
                    return (
                      <button
                        key={t}
                        className="btn sm"
                        style={{ justifyContent: 'flex-start', textAlign: 'left', gap: 6 }}
                        onClick={() => addNode(t)}
                        title={meta.desc}
                        data-testid={`flow-add-${t}`}
                      >
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: meta.color, flex: '0 0 auto' }} />
                        <span style={{ fontWeight: 600 }}>{meta.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="hint" style={{ marginTop: 8, lineHeight: 1.6 }}>
                  操作：拖动节点标题移动；按住右侧圆形端口拖到另一个节点上完成连线；点击连线可删除。
                </div>
              </div>

              {/* 画布 */}
              <div style={{ overflow: 'auto', maxHeight: 430, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg-canvas, var(--bg-panel-2))' }}>
                <div
                  ref={canvasRef}
                  onMouseDown={(e) => { if (e.target === e.currentTarget) setNodeId(''); }}
                  style={{
                    position: 'relative', width: canvasW, height: canvasH,
                    backgroundImage: 'radial-gradient(rgba(148,163,184,0.22) 1px, transparent 1px)',
                    backgroundSize: '20px 20px',
                  }}
                >
                  <svg width={canvasW} height={canvasH} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}>
                    {flow.edges.map((e) => {
                      const from = flow.nodes.find((n) => n.id === e.from);
                      const to = flow.nodes.find((n) => n.id === e.to);
                      if (!from || !to) return null;
                      const x1 = from.x + NODE_W;
                      const y1 = from.y + portY(from, e.port);
                      const x2 = to.x;
                      const y2 = to.y + 32;
                      const d = edgePath(x1, y1, x2, y2);
                      const color = e.port === 'true' ? '#22c55e' : e.port === 'false' ? '#f59e0b' : '#64748b';
                      return (
                        <g key={e.id}>
                          <path d={d} fill="none" stroke={color} strokeWidth={2} markerEnd="url(#flow-arrow)" />
                          <path
                            d={d}
                            fill="none"
                            stroke="transparent"
                            strokeWidth={12}
                            style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                            onClick={() => removeFlowEdge(flow.id, e.id)}
                            data-testid={`flow-edge-${e.id}`}
                          >
                            <title>点击删除连线</title>
                          </path>
                        </g>
                      );
                    })}
                    <defs>
                      <marker id="flow-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                        <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8" />
                      </marker>
                    </defs>
                    {drag?.kind === 'connect' && (() => {
                      const from = flow.nodes.find((n) => n.id === drag.from);
                      if (!from) return null;
                      const x1 = from.x + NODE_W;
                      const y1 = from.y + portY(from, drag.port);
                      return <path d={edgePath(x1, y1, drag.x, drag.y)} fill="none" stroke="var(--accent)" strokeWidth={2} strokeDasharray="5 4" />;
                    })()}
                  </svg>

                  {flow.nodes.map((n) => {
                    const meta = FLOW_NODE_META[n.type];
                    const moving = drag?.kind === 'node' && drag.nodeId === n.id;
                    const x = moving ? drag.x : n.x;
                    const y = moving ? drag.y : n.y;
                    const sel = n.id === nodeId;
                    return (
                      <div
                        key={n.id}
                        data-testid={`flow-node-${n.id}`}
                        onMouseDown={(e) => {
                          if ((e.target as HTMLElement).dataset.port) return;
                          e.stopPropagation();
                          setNodeId(n.id);
                          const p = canvasPoint(e.clientX, e.clientY);
                          setDrag({ kind: 'node', nodeId: n.id, offsetX: p.x - n.x, offsetY: p.y - n.y, x: n.x, y: n.y });
                        }}
                        style={{
                          position: 'absolute', left: x, top: y, width: NODE_W, minHeight: NODE_H,
                          background: 'var(--bg-panel)', border: `1px solid ${sel ? 'var(--accent)' : 'var(--border)'}`,
                          boxShadow: sel ? '0 0 0 2px var(--accent-soft)' : '0 4px 12px rgba(0,0,0,0.25)',
                          borderRadius: 9, padding: '6px 10px', cursor: 'move', userSelect: 'none', zIndex: sel ? 2 : 1,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: meta.color, flex: '0 0 auto' }} />
                          <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.name}</span>
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 2, lineHeight: 1.4 }}>
                          {meta.label} · <span style={{ color: 'var(--text-2)' }}>{describeNode(n, project)}</span>
                        </div>
                        {/* 输入端口 */}
                        <span
                          title="输入"
                          style={{ position: 'absolute', left: -5, top: 32 - 5, width: 10, height: 10, borderRadius: '50%', background: '#94a3b8', border: '2px solid var(--bg-panel)' }}
                        />
                        {/* 输出端口 */}
                        {meta.outputs.map((port) => {
                          const py = portY(n, port);
                          return (
                            <span
                              key={port}
                              data-port={port}
                              data-testid={`flow-port-${n.id}-${port}`}
                              title={port === 'true' ? '是：条件成立' : port === 'false' ? '否：条件不成立' : '输出：拖动到目标节点连线'}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                e.preventDefault();
                                const p = canvasPoint(e.clientX, e.clientY);
                                setDrag({ kind: 'connect', from: n.id, port, x: p.x, y: p.y });
                              }}
                              style={{
                                position: 'absolute', right: -6, top: py - 6, width: 12, height: 12, borderRadius: '50%',
                                background: port === 'true' ? '#22c55e' : port === 'false' ? '#f59e0b' : '#3b82f6',
                                border: '2px solid var(--bg-panel)', cursor: 'crosshair',
                              }}
                            />
                          );
                        })}
                        {meta.outputs.length > 1 && (
                          <>
                            <span style={{ position: 'absolute', right: 12, top: 13, fontSize: 9, color: '#22c55e' }}>是</span>
                            <span style={{ position: 'absolute', right: 12, top: 37, fontSize: 9, color: '#f59e0b' }}>否</span>
                          </>
                        )}
                      </div>
                    );
                  })}

                  {flow.nodes.length === 0 && (
                    <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--muted)', fontSize: 12.5, pointerEvents: 'none', textAlign: 'center', lineHeight: 1.8 }}>
                      空流程：点击左侧节点库添加节点<br />通常从「触发」或「定时器」节点开始
                    </div>
                  )}
                </div>
              </div>

              {/* 属性面板 */}
              <div style={{ maxHeight: 430, overflowY: 'auto', paddingRight: 2 }}>
                {selectedNode ? renderInspector(selectedNode) : (
                  <div className="hint" style={{ lineHeight: 1.8 }}>
                    点击画布中的节点查看并编辑属性。<br /><br />
                    <b>节点类型</b>：触发（控件事件启动）、定时器（周期执行）、条件判断（是/否双分支）、变量运算、修改文字、跳转页面、调用 C 函数、日志、延时。<br /><br />
                    <b>仿真</b>：在「运行预览 → 调试 → 流程」中可查看每个流程的执行次数与校验提示。<br /><br />
                    <b>导出</b>：每个节点生成一个 C 函数，事件触发节点由事件分发代码直接调用；定时器节点在 <code>ui_flows_init()</code> 中创建 <code>lv_timer</code>。
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="warn-list" style={{ marginTop: 10 }}>
            <div className="warn-item info">
              <span>
                <Play size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
                流程同时支持<b>浏览器仿真</b>（运行预览 → 调试面板「流程」页实时显示执行次数）与<b>真实 LVGL 导出</b>（<code>ui_flows.c/.h</code>）。
                触发节点指向的控件若没有配置常规事件，导出时也会自动补挂事件回调；条件节点只支持与常量比较，复杂逻辑请拆分为多个条件节点或调用 C 函数。
              </span>
            </div>
          </div>
        </>
      )}
    </ModalShell>
  );
}
