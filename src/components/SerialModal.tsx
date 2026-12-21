import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Usb, Plug, Unplug, Send, Trash2, Eraser, Info, Cable, ArrowDownUp } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { CommBinding, UiVariable } from '../types';
import ModalShell from './ModalShell';
import { bytesToHex } from '../core/comm';
import {
  SERIAL_BAUD_RATES, appendCrc16, decodeResponseForBinding, extractModbusFrames,
  formatSerialFrame, getWebSerial, hexToBytes, listDebugFrames, loopbackModbusSlave, serialSettingsForConnection,
  textToBytes, type SerialPortSettings, type WebSerialPortLike,
} from '../core/serial';

type LogDir = 'tx' | 'rx' | 'sys' | 'decode' | 'error';

interface LogEntry {
  id: number;
  time: string;
  dir: LogDir;
  text: string;
}

const DIR_LABEL: Record<LogDir, string> = { tx: 'TX', rx: 'RX', sys: '系统', decode: '解码', error: '错误' };

function timeStamp(): string {
  const d = new Date();
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (!a.length) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

const SIM_VAR: UiVariable = {
  id: '__serial_sim__', name: 'sim_raw', type: 'int', initial: '0', simMode: 'manual', simMin: 0, simMax: 100, simPeriod: 1,
};
const SIM_BINDING: CommBinding = { connectionId: '', register: 'holding', address: 0 };

export default function SerialModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const toast = useEditor((s) => s.toast);
  const connections = project.comm?.connections ?? [];
  const hardwareApi = useMemo(() => getWebSerial(), []);

  const [connId, setConnId] = useState<string>(() => {
    const preferred = connections.find((c) => c.protocol === 'modbus_rtu') ?? connections[0];
    return preferred?.id ?? '';
  });
  const conn = connections.find((c) => c.id === connId);
  const protocol: 'rtu' | 'tcp' = conn?.protocol === 'modbus_tcp' ? 'tcp' : 'rtu';
  const isModbus = !conn || conn.protocol === 'modbus_rtu' || conn.protocol === 'modbus_tcp';

  const [mode, setMode] = useState<'loopback' | 'hardware'>('loopback');
  const [settings, setSettings] = useState<SerialPortSettings>(() => serialSettingsForConnection(conn));
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);

  const [txFormat, setTxFormat] = useState<'hex' | 'text'>('hex');
  const [txText, setTxText] = useState('01 03 00 00 00 01');
  const [appendCrc, setAppendCrc] = useState(true);
  const [inputError, setInputError] = useState<string | null>(null);
  const [frameIdx, setFrameIdx] = useState('');

  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [lastDecode, setLastDecode] = useState<{ ok: boolean; summary: string; hex: string; variableId?: string } | null>(null);

  const logSeq = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);
  const portRef = useRef<WebSerialPortLike | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const keepReadingRef = useRef(false);
  const rxBufRef = useRef<Uint8Array>(new Uint8Array());
  const simMsRef = useRef(0);

  const frames = useMemo(() => listDebugFrames(connections, project.variables, connId || undefined), [connections, project.variables, connId]);
  const currentFrame = frameIdx !== '' ? frames[Number(frameIdx)] : undefined;

  const appendLog = useCallback((dir: LogDir, text: string) => {
    const entry: LogEntry = { id: ++logSeq.current, time: timeStamp(), dir, text };
    setLogs((prev) => [...prev.slice(-299), entry]);
  }, []);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs]);

  // 切换连接时重置串口参数与快捷帧选择
  useEffect(() => {
    setSettings(serialSettingsForConnection(conn));
    setFrameIdx('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connId]);

  // 卸载时关闭串口
  useEffect(() => () => {
    keepReadingRef.current = false;
    try { void readerRef.current?.cancel(); } catch { /* ignore */ }
    const port = portRef.current;
    portRef.current = null;
    if (port) { try { void port.close(); } catch { /* ignore */ } }
  }, []);

  const handleIncoming = useCallback((chunk: Uint8Array) => {
    if (!isModbus) {
      appendLog('rx', formatSerialFrame(chunk));
      return;
    }
    const merged = concatBytes(rxBufRef.current, chunk);
    const { frames: got, rest } = extractModbusFrames(merged, protocol);
    if (got.length) {
      for (const f of got) {
        appendLog('rx', formatSerialFrame(f));
        const b = currentFrame?.binding;
        const v = currentFrame ? project.variables.find((x) => x.id === currentFrame.variableId) : undefined;
        if (b && v) {
          const dec = decodeResponseForBinding(f, b, v, conn);
          if (dec.ok) {
            setLastDecode({ ok: true, summary: dec.summary, hex: dec.hex, variableId: v.id });
            appendLog('decode', dec.summary);
          }
        }
      }
      rxBufRef.current = rest;
      return;
    }
    if (merged.length > 512) {
      appendLog('rx', formatSerialFrame(merged));
      rxBufRef.current = new Uint8Array();
      return;
    }
    rxBufRef.current = merged;
  }, [appendLog, conn, currentFrame, isModbus, project.variables, protocol]);

  const readLoop = useCallback(async (port: WebSerialPortLike) => {
    while (keepReadingRef.current && port.readable) {
      const reader = port.readable.getReader();
      readerRef.current = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length) handleIncoming(value);
        }
      } catch (err) {
        if (keepReadingRef.current) appendLog('error', `读取串口失败：${(err as Error).message || String(err)}`);
      } finally {
        try { reader.releaseLock(); } catch { /* ignore */ }
        readerRef.current = null;
      }
      if (!keepReadingRef.current) break;
    }
  }, [appendLog, handleIncoming]);

  const disconnect = useCallback(async () => {
    keepReadingRef.current = false;
    const reader = readerRef.current;
    if (reader) { try { await reader.cancel(); } catch { /* ignore */ } }
    const port = portRef.current;
    portRef.current = null;
    setConnected(false);
    if (port) {
      try { await port.close(); appendLog('sys', '串口已关闭'); } catch (err) { appendLog('error', `关闭串口失败：${(err as Error).message || String(err)}`); }
    }
  }, [appendLog]);

  const toggleConnect = async () => {
    if (mode === 'loopback') {
      toast('当前为回环模拟模式：无需硬件，发送请求帧即由内置 Modbus 从站应答', 'info');
      return;
    }
    if (connected) { await disconnect(); return; }
    if (!hardwareApi) {
      const msg = '当前环境不支持 Web Serial（需 Chrome / Edge 或 Electron 桌面版），可切换到「回环模拟」调试协议';
      appendLog('error', msg);
      toast(msg, 'error');
      return;
    }
    setConnecting(true);
    try {
      const port = await hardwareApi.requestPort();
      await port.open({ baudRate: settings.baudRate, dataBits: settings.dataBits, stopBits: settings.stopBits, parity: settings.parity });
      portRef.current = port;
      keepReadingRef.current = true;
      setConnected(true);
      appendLog('sys', `串口已打开：${settings.baudRate} bps · ${settings.dataBits}${settings.parity === 'none' ? 'N' : settings.parity === 'even' ? 'E' : 'O'}${settings.stopBits}`);
      void readLoop(port);
      toast('串口已连接', 'success');
    } catch (err) {
      const e = err as { name?: string; message?: string };
      if (e?.name === 'NotFoundError') {
        appendLog('sys', '已取消选择串口设备');
      } else {
        const msg = `打开串口失败：${e?.message || String(err)}`;
        appendLog('error', msg);
        toast(msg, 'error');
      }
    } finally {
      setConnecting(false);
    }
  };

  const pickFrame = (idx: string) => {
    setFrameIdx(idx);
    if (idx === '') return;
    const f = frames[Number(idx)];
    if (!f) return;
    setTxFormat('hex');
    setTxText(f.hex);
    setAppendCrc(false); // 工程生成的请求帧已包含 CRC16（RTU）或 MBAP（TCP）
    setInputError(null);
    const v = project.variables.find((x) => x.id === f.variableId);
    appendLog('sys', `已填入请求帧：${f.label}${v?.comm ? `（${v.comm.register} @${v.comm.address}）` : ''}`);
  };

  const buildTx = (): { bytes?: Uint8Array; error?: string } => {
    if (txFormat === 'hex') {
      const parsed = hexToBytes(txText);
      if (parsed.error) return { error: parsed.error };
      let bytes = parsed.bytes;
      if (!bytes.length) return { error: '请输入要发送的数据' };
      if (appendCrc) bytes = appendCrc16(bytes);
      return { bytes };
    }
    const bytes = textToBytes(txText);
    if (!bytes.length) return { error: '请输入要发送的文本' };
    return { bytes: appendCrc ? appendCrc16(bytes) : bytes };
  };

  const resolveSimTarget = (): { variable: UiVariable; binding: CommBinding } => {
    if (currentFrame) {
      const v = project.variables.find((x) => x.id === currentFrame.variableId);
      if (v) return { variable: v, binding: currentFrame.binding };
    }
    const mapped = project.variables.find((v) => v.comm && (v.comm.connectionId === connId || (!connId && connections.some((c) => c.id === v.comm!.connectionId))));
    if (mapped && mapped.comm) return { variable: mapped, binding: mapped.comm };
    return { variable: SIM_VAR, binding: { ...SIM_BINDING, connectionId: connId } };
  };

  const send = async () => {
    const built = buildTx();
    if (built.error || !built.bytes) {
      setInputError(built.error ?? '发送数据无效');
      appendLog('error', built.error ?? '发送数据无效');
      return;
    }
    setInputError(null);
    const bytes = built.bytes;
    appendLog('tx', formatSerialFrame(bytes));

    if (mode === 'loopback') {
      const { variable, binding } = resolveSimTarget();
      const t = simMsRef.current;
      simMsRef.current += 250;
      const response = loopbackModbusSlave(bytes, binding, variable, conn, t);
      if (!response) {
        const msg = isModbus
          ? '内置回环从站未应答：请检查请求帧格式（Modbus RTU 需 8 字节含 CRC16，TCP 需 12 字节 MBAP）或从站地址 / 功能码'
          : '内置回环从站仅模拟 Modbus RTU / TCP，当前连接协议不支持自动应答';
        appendLog('error', msg);
        return;
      }
      appendLog('rx', formatSerialFrame(response));
      const dec = decodeResponseForBinding(response, binding, variable, conn);
      if (dec.ok) {
        setLastDecode({ ok: true, summary: dec.summary, hex: dec.hex, variableId: variable.id });
        appendLog('decode', dec.summary);
      } else {
        setLastDecode({ ok: false, summary: dec.summary, hex: response.length ? bytesToHex(response) : '', variableId: variable.id });
        appendLog('error', dec.summary);
      }
      return;
    }

    if (!connected || !portRef.current?.writable) {
      const msg = '串口尚未连接，请先点击「连接串口」或切换到「回环模拟」';
      appendLog('error', msg);
      toast(msg, 'warn');
      return;
    }
    try {
      const writer = portRef.current.writable.getWriter();
      await writer.write(bytes);
      writer.releaseLock();
    } catch (err) {
      const msg = `发送失败：${(err as Error).message || String(err)}`;
      appendLog('error', msg);
      toast(msg, 'error');
    }
  };

  const fillDemo = () => {
    setTxFormat('hex');
    setTxText(protocol === 'tcp' ? '00 01 00 00 00 06 01 03 00 00 00 01' : '01 03 00 00 00 01');
    setAppendCrc(protocol !== 'tcp');
    setFrameIdx('');
    setInputError(null);
  };

  const statusPill = mode === 'loopback'
    ? { cls: 'green', text: '回环模拟就绪' }
    : connected
      ? { cls: 'green', text: '真实串口已连接' }
      : { cls: 'amber', text: '真实串口未连接' };

  const mappedVars = project.variables.filter((v) => v.comm && (!connId || v.comm.connectionId === connId));

  return (
    <ModalShell
      kind="serial"
      title="串口调试助手"
      sub="Web Serial 真实串口 + 内置 Modbus RTU/TCP 回环从站；复用工程的通信映射、CRC16 与响应解析（ui_comm 同款算法）"
      icon={<Usb size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">{mode === 'loopback' ? '回环模拟：不访问真实硬件，发送 Modbus 请求帧即得到从站响应' : hardwareApi ? '真实串口：通过浏览器 Web Serial 访问 COM 口（需要 Chromium 内核）' : '当前环境无 Web Serial 支持，可切换到回环模拟'}</div>
          <button className="btn" onClick={onClose}>关闭</button>
        </>
      )}
    >
      <div className="serial-layout">
        <div className="serial-bar">
          <div className="serial-bar-item">
            <label>调试模式</label>
            <div className="seg" style={{ width: 196 }}>
              <button className={mode === 'loopback' ? 'active' : ''} onClick={() => setMode('loopback')} data-testid="serial-mode-loopback">回环模拟</button>
              <button className={mode === 'hardware' ? 'active' : ''} onClick={() => setMode('hardware')} data-testid="serial-mode-hardware">真实串口</button>
            </div>
          </div>
          <div className="serial-bar-item">
            <label>通信连接</label>
            <select className="select" value={connId} onChange={(e) => setConnId(e.target.value)} data-testid="serial-conn">
              <option value="">无连接（默认 RTU / 从站 1）</option>
              {connections.map((c) => <option key={c.id} value={c.id}>{c.name}（{c.protocol}）</option>)}
            </select>
          </div>
          <div className="serial-bar-item narrow">
            <label>波特率</label>
            <select className="select" value={settings.baudRate} onChange={(e) => setSettings({ ...settings, baudRate: Number(e.target.value) })} data-testid="serial-baud">
              {SERIAL_BAUD_RATES.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
          <div className="serial-bar-item narrow">
            <label>数据位</label>
            <select className="select" value={settings.dataBits} onChange={(e) => setSettings({ ...settings, dataBits: Number(e.target.value) as 7 | 8 })}>
              <option value={8}>8</option>
              <option value={7}>7</option>
            </select>
          </div>
          <div className="serial-bar-item narrow">
            <label>校验</label>
            <select className="select" value={settings.parity} onChange={(e) => setSettings({ ...settings, parity: e.target.value as SerialPortSettings['parity'] })}>
              <option value="none">N</option>
              <option value="even">E</option>
              <option value="odd">O</option>
            </select>
          </div>
          <div className="serial-bar-item narrow">
            <label>停止位</label>
            <select className="select" value={settings.stopBits} onChange={(e) => setSettings({ ...settings, stopBits: Number(e.target.value) as 1 | 2 })}>
              <option value={1}>1</option>
              <option value={2}>2</option>
            </select>
          </div>
          <div className="serial-bar-actions">
            <span className={`badge ${statusPill.cls}`} data-testid="serial-status">{statusPill.text}</span>
            <button
              className={`btn sm ${mode === 'hardware' && connected ? 'danger' : 'primary'}`}
              onClick={() => void toggleConnect()}
              disabled={mode === 'loopback' || connecting || (mode === 'hardware' && !hardwareApi)}
              title={mode === 'loopback' ? '回环模拟无需连接真实串口' : hardwareApi ? '选择并打开串口设备' : '当前环境不支持 Web Serial'}
              data-testid="serial-connect"
            >
              {connected ? <Unplug size={13} /> : <Plug size={13} />} {connecting ? '连接中…' : connected ? '断开串口' : '连接串口'}
            </button>
          </div>
        </div>

        <div className="serial-main">
          <aside className="serial-side">
            <div className="serial-side-head"><Cable size={13} /> 工程通信映射 <span className="badge">{frames.length}</span></div>
            <div className="form-field">
              <label>快捷请求帧（来自变量通信映射）</label>
              <select className="select" value={frameIdx} onChange={(e) => pickFrame(e.target.value)} data-testid="serial-frame">
                <option value="">— 不使用映射（使用回环默认保持寄存器）—</option>
                {frames.map((f, i) => (
                  <option key={`${f.variableId}-${i}`} value={String(i)}>{f.label} · {f.binding.register} @{f.binding.address}</option>
                ))}
              </select>
            </div>
            {currentFrame && (
              <div className="serial-frame-preview">
                <div className="k">请求帧（{currentFrame.hex.split(' ').length} 字节）</div>
                <div className="v mono">{currentFrame.hex}</div>
                <div className="k" style={{ marginTop: 6 }}>响应解析目标</div>
                <div className="v">{project.variables.find((v) => v.id === currentFrame.variableId)?.name ?? '—'} · {currentFrame.binding.register} @{currentFrame.binding.address} · ×{currentFrame.binding.scale ?? 1}+{currentFrame.binding.offset ?? 0}</div>
              </div>
            )}
            {frames.length === 0 && (
              <div className="hint" style={{ lineHeight: 1.7 }}>
                还没有 Modbus 变量映射。可在顶部「工具 → 通信配置」添加 Modbus RTU / TCP 连接，并在左侧「变量」中为变量配置寄存器地址；
                也可以直接输入原始 HEX 帧在回环从站上调试。
              </div>
            )}
            <div className="serial-side-head" style={{ marginTop: 12 }}><ArrowDownUp size={13} /> 最近一次解码</div>
            {lastDecode ? (
              <div className={`serial-decode ${lastDecode.ok ? 'ok' : 'fail'}`} data-testid="serial-last-decode">
                <div className="summary">{lastDecode.summary}</div>
                <div className="hex mono">{lastDecode.hex}</div>
              </div>
            ) : (
              <div className="hint">发送 Modbus 请求后在此显示响应解析结果（从站地址 / 功能码 / CRC 校验 / 寄存器原始值 / 变量换算值）。</div>
            )}
            <div className="serial-side-head" style={{ marginTop: 12 }}><Info size={13} /> 当前连接变量</div>
            {mappedVars.length === 0 ? (
              <div className="hint">当前连接下没有变量映射。</div>
            ) : (
              <div className="serial-var-list">
                {mappedVars.map((v) => (
                  <div key={v.id} className="serial-var-row">
                    <span className="name">{v.name}</span>
                    <span className="meta">{v.comm?.register} @{v.comm?.address}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="serial-side-foot">
              <button className="btn sm block" onClick={fillDemo} data-testid="serial-demo"><Eraser size={12} /> 填入示例请求帧（{protocol === 'tcp' ? 'TCP' : 'RTU'}）</button>
              <button className="btn sm block" onClick={() => { setLogs([]); setLastDecode(null); setInputError(null); }} data-testid="serial-clear-side"><Trash2 size={12} /> 清空日志与解码</button>
            </div>
          </aside>

          <section className="serial-console">
            <div className="serial-console-head">
              <span>收发日志</span>
              <span className="hint">{mode === 'loopback' ? '内置 Modbus 从站（RTU FC01~06 / TCP FC01~04）' : `Web Serial · ${protocol.toUpperCase()}`}</span>
              <div style={{ flex: 1 }} />
              <button className="btn sm ghost" onClick={() => { setLogs([]); setLastDecode(null); }} data-testid="serial-clear"><Eraser size={12} /> 清空</button>
            </div>
            <div className="serial-log" ref={logRef} data-testid="serial-log">
              {logs.length === 0 && (
                <div className="serial-log-empty">
                  暂无收发记录。默认已填入示例请求帧 <code>01 03 00 00 00 01</code>（自动追加 CRC16），点击下方「发送」即可在回环从站上看到响应与解码结果。
                </div>
              )}
              {logs.map((l) => (
                <div key={l.id} className={`serial-row ${l.dir}`} data-testid="serial-row" data-dir={l.dir}>
                  <span className="t">{l.time}</span>
                  <span className="tag">{DIR_LABEL[l.dir]}</span>
                  <span className="msg">{l.text}</span>
                </div>
              ))}
            </div>
            <div className="serial-send">
              <div className="seg" style={{ width: 122, flex: '0 0 auto' }}>
                <button className={txFormat === 'hex' ? 'active' : ''} onClick={() => { setTxFormat('hex'); setInputError(null); }} data-testid="serial-fmt-hex">HEX</button>
                <button className={txFormat === 'text' ? 'active' : ''} onClick={() => { setTxFormat('text'); setInputError(null); }} data-testid="serial-fmt-text">文本</button>
              </div>
              <input
                className="input mono"
                style={{ flex: 1 }}
                value={txText}
                spellCheck={false}
                placeholder={txFormat === 'hex' ? '例如 01 03 00 00 00 01（空格分隔，自动追加 CRC16）' : '输入要发送的文本（UTF-8）'}
                onChange={(e) => { setTxText(e.target.value); setInputError(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') void send(); }}
                data-testid="serial-input"
              />
              <label className="check-row" style={{ whiteSpace: 'nowrap', flex: '0 0 auto' }} title="发送前在帧尾追加 Modbus CRC16（低字节在前）">
                <input type="checkbox" checked={appendCrc} onChange={(e) => setAppendCrc(e.target.checked)} data-testid="serial-crc" /> CRC16
              </label>
              <button className="btn primary" onClick={() => void send()} data-testid="serial-send"><Send size={13} /> 发送</button>
            </div>
            {inputError && <div className="warn-text" style={{ marginTop: 6 }}>⚠ {inputError}</div>}
            <div className="serial-send-hint">
              {txFormat === 'hex' ? `HEX · ${appendCrc ? '发送前自动追加 CRC16' : '不追加 CRC（工程映射帧已自带 CRC）'}` : '文本 · 按 UTF-8 编码发送'}
              {mode === 'hardware' && !connected && ' · 真实串口未连接时发送会失败'}
              {' · 响应解析与导出工程的 ui_comm_parse_response 规则一致'}
            </div>
          </section>
        </div>
      </div>
    </ModalShell>
  );
}
