import { Cable, Plus, Trash2 } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { CommConnection, CommProtocol } from '../types';
import ModalShell from './ModalShell';

const PROTOCOLS: Array<{ id: CommProtocol; label: string; desc: string }> = [
  { id: 'modbus_rtu', label: 'Modbus RTU（串口）', desc: '生成 8 字节读请求帧（功能码 01/02/03/04 + CRC16）与响应解析，适合 RS485 从站' },
  { id: 'modbus_tcp', label: 'Modbus TCP（以太网）', desc: '生成 12 字节 MBAP 报文（事务号自增）与响应解析，适合网关/PLC 以太网口' },
  { id: 'uart', label: 'UART 自定义串口', desc: '仅保存串口参数并作为变量映射的连接占位；自定义协议请在 ui_user.c 中实现收发' },
  { id: 'can', label: 'CAN 总线', desc: '仅保存波特率参数并作为变量映射的连接占位；报文收发需在 ui_user.c 中对接硬件驱动' },
];

const BAUD_RATES = [2400, 4800, 9600, 19200, 38400, 57600, 115200];
const CAN_BITRATES = [125000, 250000, 500000, 1000000];
const REG_LABELS: Record<string, string> = { holding: '保持寄存器 03', input: '输入寄存器 04', coil: '线圈 01', discrete: '离散输入 02' };

function NumInput({ value, min, max, onChange, testId, disabled }: {
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <input
      className="input"
      type="number"
      min={min}
      max={max}
      value={Number.isFinite(value) ? value : min}
      disabled={disabled}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (!Number.isFinite(n)) return;
        onChange(Math.max(min, Math.min(max, Math.round(n))));
      }}
      data-testid={testId}
    />
  );
}

export default function CommModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const addCommConnection = useEditor((s) => s.addCommConnection);
  const updateCommConnection = useEditor((s) => s.updateCommConnection);
  const removeCommConnection = useEditor((s) => s.removeCommConnection);
  const toast = useEditor((s) => s.toast);
  const connections = project.comm?.connections ?? [];

  const add = (protocol: CommProtocol) => {
    addCommConnection(protocol);
    toast(`已添加连接：${PROTOCOLS.find((p) => p.id === protocol)?.label ?? protocol}`, 'success');
  };

  const mappedVars = (connId: string) => project.variables.filter((v) => v.comm?.connectionId === connId);

  const renderEditor = (c: CommConnection) => {
    const set = (patch: Partial<CommConnection>) => updateCommConnection(c.id, patch);
    const proto = PROTOCOLS.find((p) => p.id === c.protocol);
    const isSerial = c.protocol === 'modbus_rtu' || c.protocol === 'uart';
    return (
      <div key={c.id} data-testid={`comm-editor-${c.id}`}>
        <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 0 }}>连接设置：{c.name}</div>
        <div className="grid-2">
          <div className="form-field">
            <label>连接名称</label>
            <input className="input" value={c.name} onChange={(e) => set({ name: e.target.value })} data-testid="comm-name" />
          </div>
          <div className="form-field">
            <label>协议类型</label>
            <select className="select" value={c.protocol} onChange={(e) => set({ protocol: e.target.value as CommProtocol })} data-testid="comm-protocol">
              {PROTOCOLS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
        </div>
        <div className="hint" style={{ marginBottom: 10 }}>{proto?.desc}</div>

        {(c.protocol === 'modbus_rtu' || c.protocol === 'modbus_tcp') && (
          <div className="form-field">
            <label>从站地址 Slave ID（1 ~ 247）</label>
            <NumInput value={c.slaveId ?? 1} min={1} max={247} onChange={(n) => set({ slaveId: n })} testId="comm-slave" />
          </div>
        )}

        {isSerial && (
          <div className="grid-2">
            <div className="form-field">
              <label>波特率</label>
              <select className="select" value={c.baudRate ?? 9600} onChange={(e) => set({ baudRate: Number(e.target.value) })} data-testid="comm-baud">
                {BAUD_RATES.map((b) => <option key={b} value={b}>{b} bps</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>数据位</label>
              <select className="select" value={c.dataBits ?? 8} onChange={(e) => set({ dataBits: Number(e.target.value) as 7 | 8 })}>
                <option value={8}>8 位</option>
                <option value={7}>7 位</option>
              </select>
            </div>
            <div className="form-field">
              <label>校验位</label>
              <select className="select" value={c.parity ?? 'none'} onChange={(e) => set({ parity: e.target.value as 'none' | 'even' | 'odd' })}>
                <option value="none">无校验 N</option>
                <option value="even">偶校验 E</option>
                <option value="odd">奇校验 O</option>
              </select>
            </div>
            <div className="form-field">
              <label>停止位</label>
              <select className="select" value={c.stopBits ?? 1} onChange={(e) => set({ stopBits: Number(e.target.value) as 1 | 2 })}>
                <option value={1}>1 位</option>
                <option value={2}>2 位</option>
              </select>
            </div>
          </div>
        )}

        {c.protocol === 'modbus_tcp' && (
          <div className="grid-2">
            <div className="form-field">
              <label>主机地址（IP 或域名）</label>
              <input className="input" value={c.host ?? ''} onChange={(e) => set({ host: e.target.value })} placeholder="192.168.1.10" data-testid="comm-host" />
            </div>
            <div className="form-field">
              <label>端口（1 ~ 65535）</label>
              <NumInput value={c.port ?? 502} min={1} max={65535} onChange={(n) => set({ port: n })} testId="comm-port" />
            </div>
          </div>
        )}

        {c.protocol === 'can' && (
          <div className="form-field">
            <label>CAN 波特率</label>
            <select className="select" value={c.canBitrate ?? 500000} onChange={(e) => set({ canBitrate: Number(e.target.value) })} data-testid="comm-can-bitrate">
              {CAN_BITRATES.map((b) => <option key={b} value={b}>{b} bps</option>)}
            </select>
          </div>
        )}

        <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 14 }}>
          映射到此连接的变量（{mappedVars(c.id).length}）
        </div>
        {mappedVars(c.id).length === 0 ? (
          <div className="hint">还没有变量映射。在左侧「变量」面板的变量卡片底部「通信寄存器映射」中选择此连接、寄存器类型与地址。</div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>变量</th><th>类型</th><th>寄存器</th><th>地址</th><th>换算</th></tr></thead>
              <tbody>
                {mappedVars(c.id).map((v) => (
                  <tr key={v.id}>
                    <td style={{ color: 'var(--text)' }}>{v.name}</td>
                    <td>{v.type}</td>
                    <td>{v.comm ? (REG_LABELS[v.comm.register] ?? v.comm.register) : '-'}</td>
                    <td>{v.comm?.address ?? '-'}</td>
                    <td>×{v.comm?.scale ?? 1} + {v.comm?.offset ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  };

  return (
    <ModalShell
      kind="comm"
      title="通信配置（Modbus / UART / CAN）"
      sub="配置工业通信连接与变量寄存器映射；导出时生成 ui_comm.c/.h 的映射表与 Modbus RTU/TCP 帧编解码函数"
      icon={<Cable size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">{connections.length} 个连接 · {project.variables.filter((v) => v.comm).length} 个变量映射</div>
          <button className="btn" onClick={onClose}>关闭</button>
        </>
      )}
    >
      <div style={{ display: 'grid', gridTemplateColumns: '230px 1fr', gap: 16 }}>
        <div>
          <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 0 }}>连接列表</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="comm-list">
            {connections.map((c) => {
              const proto = PROTOCOLS.find((p) => p.id === c.protocol);
              return (
                <div key={c.id} className="template-card" style={{ padding: '9px 10px', cursor: 'default' }} data-testid={`comm-item-${c.id}`}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="t-name" style={{ flex: 1 }}>{c.name}</span>
                    <button
                      className="mini-btn"
                      title="删除连接（同时清除引用它的变量映射）"
                      onClick={() => { removeCommConnection(c.id); toast(`已删除连接「${c.name}」`, 'info'); }}
                      data-testid={`comm-remove-${c.id}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <div className="t-desc">{proto?.label ?? c.protocol}</div>
                </div>
              );
            })}
            {connections.length === 0 && (
              <div className="empty-state" style={{ padding: 12 }}>暂无连接。点击下方按钮添加。</div>
            )}
          </div>
          <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 12 }}>添加连接</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {PROTOCOLS.map((p) => (
              <button key={p.id} className="btn sm" onClick={() => add(p.id)} data-testid={`comm-add-${p.id}`}>
                <Plus size={12} /> {p.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          {connections.length === 0 ? (
            <div className="empty-state">
              还没有通信连接。添加一个 Modbus RTU / TCP 连接后，在左侧变量面板为变量设置寄存器映射（连接、寄存器类型、地址、缩放/偏移），
              导出时即可生成 Modbus 读请求帧与响应解析代码。
            </div>
          ) : (
            <div className="form-stack">
              {connections.map((c) => renderEditor(c))}
              <div className="warn-list" style={{ marginTop: 4 }}>
                <div className="warn-item info">
                  <span>
                    <b>边界说明</b>：TouchUI 只生成协议帧编解码（<code>ui_comm_build_request</code> / <code>ui_comm_parse_response</code> / <code>ui_comm_apply_value</code>）与从站参数表，
                    <b>不包含</b> UART/RS485/以太网/CAN 硬件驱动、中断收发与轮询调度任务；请在 <code>ui_user.c</code> 或 <code>port/</code> 中把驱动收到的帧交给这些函数，并按需周期调用。
                    UART 与 CAN 连接仅保存参数并作为变量映射占位，自定义报文格式需要用户自行实现。
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
