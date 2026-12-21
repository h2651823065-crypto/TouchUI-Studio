import type { CommBinding, CommConnection, UiVariable } from '../types';
import { buildSimRequest, bytesToHex, modbusCrc16, parseModbusResponse, registerToFunctionCode, registerToValue, type SimCommFrame } from './comm';

export interface SerialPortSettings {
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: 'none' | 'even' | 'odd';
}

export const SERIAL_BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400] as const;

export function serialSettingsForConnection(conn?: CommConnection): SerialPortSettings {
  return {
    baudRate: conn?.baudRate && Number.isFinite(conn.baudRate) ? Number(conn.baudRate) : 115200,
    dataBits: conn?.dataBits === 7 ? 7 : 8,
    stopBits: conn?.stopBits === 2 ? 2 : 1,
    parity: conn?.parity === 'even' || conn?.parity === 'odd' ? conn.parity : 'none',
  };
}

export function isHexText(text: string): boolean {
  const cleaned = text.replace(/0x/gi, '').replace(/[\s,;:\-_]/g, '');
  return cleaned.length > 0 && cleaned.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(cleaned);
}

/** 解析 HEX 字符串（允许空格、逗号、换行、0x 前缀）；非法时返回 error */
export function hexToBytes(text: string): { bytes: Uint8Array; error?: string } {
  const cleaned = text.replace(/0x/gi, '').replace(/[\s,;:\-_]/g, '');
  if (!cleaned) return { bytes: new Uint8Array(), error: '请输入 HEX 数据' };
  if (cleaned.length % 2 !== 0) return { bytes: new Uint8Array(), error: 'HEX 字符数必须为偶数' };
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) return { bytes: new Uint8Array(), error: '包含非法的 HEX 字符' };
  const bytes = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  return { bytes };
}

export function textToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function bytesToText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

/** 追加 Modbus RTU CRC16（低字节在前，与 ui_comm / Modbus 规范一致） */
export function appendCrc16(bytes: Uint8Array): Uint8Array {
  const crc = modbusCrc16(bytes);
  const out = new Uint8Array(bytes.length + 2);
  out.set(bytes, 0);
  out[bytes.length] = crc & 0xff;
  out[bytes.length + 1] = (crc >> 8) & 0xff;
  return out;
}

/** 格式化带时间戳的帧（日志展示用） */
export function formatSerialFrame(bytes: Uint8Array): string {
  if (!bytes.length) return '(空)';
  const hex = bytesToHex(bytes);
  const printable = Array.from(bytes).every((b) => b === 0x0a || b === 0x0d || (b >= 0x20 && b < 0x7f));
  return printable ? `${hex}  |  ${bytesToText(bytes).replace(/[\r\n]+/g, ' ')}` : hex;
}

/* ------------------------------------------------------------------ *
 * 回环模拟：内置 Modbus RTU / TCP 从站（不依赖任何硬件，用于无串口环境调试）
 * ------------------------------------------------------------------ */

/** 模拟从站寄存器值：随仿真时间平滑变化（t=0 时寄存器原始值为 250，便于测试复现） */
export function simulateRawValue(variable: UiVariable, binding: CommBinding | null | undefined, timeMs: number): number {
  const address = binding?.address ?? 0;
  if (variable.type === 'bool' || binding?.register === 'coil' || binding?.register === 'discrete') {
    return Math.floor(Math.max(0, timeMs) / 600) % 2 === 0 ? 0 : 1;
  }
  const t = Math.max(0, timeMs) / 1000;
  const wave = Math.sin(t * 1.1 + address * 0.37);
  const raw = Math.round(250 + wave * 120 + address * 3);
  return ((raw % 65536) + 65536) % 65536;
}

function u16be(v: number): [number, number] {
  return [(v >> 8) & 0xff, v & 0xff];
}

/**
 * 回环从站：根据请求帧生成响应帧。
 * 支持 Modbus RTU（FC01/02/03/04/05/06）与 Modbus TCP（FC01/02/03/04）。
 * 请求非法或协议不支持时返回 null。
 */
export function loopbackModbusSlave(
  request: Uint8Array,
  binding: CommBinding | null | undefined,
  variable: UiVariable,
  connection: CommConnection | undefined,
  timeMs: number,
): Uint8Array | null {
  const protocol = connection?.protocol ?? (request.length >= 8 && request[0] === 0 && request[1] === 0 ? 'modbus_tcp' : 'modbus_rtu');
  if (protocol === 'modbus_tcp') return loopbackTcp(request, binding, variable, timeMs);
  if (protocol !== 'modbus_rtu') return null;
  if (request.length < 8) return null;
  if (modbusCrc16(request.subarray(0, request.length - 2)) !== ((request[request.length - 2] | (request[request.length - 1] << 8)) & 0xffff)) return null;
  return buildRtuResponse(request, binding, variable, timeMs);
}

function buildRtuResponse(request: Uint8Array, binding: CommBinding | null | undefined, variable: UiVariable, timeMs: number): Uint8Array {
  const slave = request[0];
  const fc = request[1];
  const addr = (request[2] << 8) | request[3];
  const qty = Math.max(1, Math.min(16, (request[4] << 8) | request[5]));
  if (fc === 0x05 || fc === 0x06) return Uint8Array.from(request); // 写单线圈/单寄存器：原样回显
  let pdu: number[];
  if (fc === 0x01 || fc === 0x02) {
    const bytes: number[] = [];
    let acc = 0;
    for (let i = 0; i < qty; i++) {
      const raw = binding && i === 0 ? simulateRawValue(variable, binding, timeMs) : simulateRawValue(variable, { ...(binding ?? { connectionId: '', register: 'coil', address: addr + i }) }, timeMs);
      if (raw) acc |= 1 << (i % 8);
      if (i % 8 === 7 || i === qty - 1) {
        bytes.push(acc & 0xff);
        acc = 0;
      }
    }
    pdu = [fc, bytes.length, ...bytes];
  } else if (fc === 0x03 || fc === 0x04) {
    const data: number[] = [];
    for (let i = 0; i < qty; i++) {
      const raw = binding && i === 0 ? simulateRawValue(variable, binding, timeMs) : simulateRawValue(variable, { ...(binding ?? { connectionId: '', register: 'holding', address: addr + i }) }, timeMs);
      data.push(...u16be(raw));
    }
    pdu = [fc, data.length, ...data];
  } else {
    return appendCrc16(Uint8Array.from([slave, fc | 0x80, 0x01]));
  }
  const body = Uint8Array.from([slave, ...pdu]);
  return appendCrc16(body);
}

function loopbackTcp(request: Uint8Array, binding: CommBinding | null | undefined, variable: UiVariable, timeMs: number): Uint8Array | null {
  if (request.length < 12) return null;
  const unit = request[6];
  const fc = request[7];
  const qty = Math.max(1, Math.min(16, (request[10] << 8) | request[11]));
  let pdu: number[];
  if (fc === 0x01 || fc === 0x02) {
    let acc = 0;
    for (let i = 0; i < qty; i++) {
      if (simulateRawValue(variable, binding, timeMs) && i === 0) acc |= 1;
    }
    pdu = [fc, 1, acc & 0xff];
  } else if (fc === 0x03 || fc === 0x04) {
    const data: number[] = [];
    for (let i = 0; i < qty; i++) {
      const raw = i === 0 ? simulateRawValue(variable, binding, timeMs) : simulateRawValue(variable, { ...(binding ?? { connectionId: '', register: 'holding', address: 0 }) }, timeMs);
      data.push(...u16be(raw));
    }
    pdu = [fc, data.length, ...data];
  } else {
    return null;
  }
  const len = 1 + pdu.length; // unit id + pdu
  return Uint8Array.from([
    request[0], request[1], 0x00, 0x00, (len >> 8) & 0xff, len & 0xff, unit,
    ...pdu,
  ]);
}

export interface DecodedCommFrame {
  ok: boolean;
  hex: string;
  error?: string;
  raw?: number;
  value?: number | boolean;
  summary: string;
}

/** 解析响应帧（按映射绑定校验从站/功能码/CRC）并换算为变量值 */
export function decodeResponseForBinding(
  response: Uint8Array,
  binding: CommBinding,
  variable: UiVariable,
  connection: CommConnection | undefined,
): DecodedCommFrame {
  const protocol = connection?.protocol === 'modbus_tcp' ? 'tcp' : 'rtu';
  const slave = connection?.slaveId ?? (protocol === 'rtu' ? response[0] : response[6]) ?? 1;
  const fc = registerToFunctionCode(binding.register);
  const parsed = parseModbusResponse(response, slave, fc, protocol);
  if (!parsed.ok) return { ok: false, hex: bytesToHex(response), error: parsed.error, summary: `解析失败：${parsed.error}` };
  if (fc === 1 || fc === 2) {
    const raw = parsed.coils[0] ? 1 : 0;
    const value = registerToValue(variable, raw, binding);
    return {
      ok: true, hex: bytesToHex(response), raw, value,
      summary: `${variable.name} = ${String(value)}${variable.unit ? ' ' + variable.unit : ''}（线圈原始值 ${raw}，${binding.register} @${binding.address}）`,
    };
  }
  const raw = parsed.registers[0] ?? 0;
  const value = registerToValue(variable, raw, binding);
  return {
    ok: true, hex: bytesToHex(response), raw, value,
    summary: `${variable.name} = ${typeof value === 'number' ? Number(value.toFixed(3)) : value}${variable.unit ? ' ' + variable.unit : ''}（寄存器原始值 ${raw}，${binding.register} @${binding.address}）`,
  };
}

export interface CommQuickFrame extends SimCommFrame {
  variableId: string;
  binding: CommBinding;
  label: string;
}

/** 列出工程里所有可调试的通信映射（供串口调试下拉框使用） */
export function listDebugFrames(connections: CommConnection[], variables: UiVariable[], preferredConnectionId?: string): CommQuickFrame[] {
  const out: CommQuickFrame[] = [];
  for (const v of variables) {
    if (!v.comm) continue;
    const conn = connections.find((c) => c.id === v.comm!.connectionId);
    if (preferredConnectionId && conn?.id !== preferredConnectionId) continue;
    if (!conn || (conn.protocol !== 'modbus_rtu' && conn.protocol !== 'modbus_tcp')) continue;
    const frame = buildSimRequest(conn, v.comm, v);
    if (!frame || !frame.bytes.length) continue;
    out.push({ ...frame, variableId: v.id, binding: v.comm, label: `${conn.name} · ${v.name}` });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Web Serial 的最小类型封装（浏览器 / Electron 的 navigator.serial）
 * ------------------------------------------------------------------ */

export interface WebSerialPortLike {
  open(options: { baudRate: number; dataBits?: number; stopBits?: number; parity?: string }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

export interface WebSerialApiLike {
  requestPort(): Promise<WebSerialPortLike>;
}

export function getWebSerial(): WebSerialApiLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as unknown as { serial?: WebSerialApiLike };
  return nav.serial && typeof nav.serial.requestPort === 'function' ? nav.serial : null;
}

/** 解析帧缓冲：从连续字节流中按 Modbus RTU/TCP 长度切出完整帧（简单启发式） */
export function extractModbusFrames(buffer: Uint8Array, protocol: 'rtu' | 'tcp'): { frames: Uint8Array[]; rest: Uint8Array } {
  const frames: Uint8Array[] = [];
  let rest = buffer;
  let guard = 0;
  while (rest.length > 0 && guard++ < 32) {
    let frameLen = 0;
    if (protocol === 'tcp') {
      if (rest.length < 6) break;
      const len = (rest[4] << 8) | rest[5];
      frameLen = 6 + len;
      if (rest.length < frameLen) break;
    } else {
      if (rest.length < 5) break;
      const fc = rest[1];
      let pduLen: number;
      if (fc & 0x80) pduLen = 2;
      else if (fc === 0x01 || fc === 0x02 || fc === 0x03 || fc === 0x04) pduLen = 2 + (rest[2] ?? 0); // fc + 字节计数 + 数据
      else if (fc === 0x05 || fc === 0x06) pduLen = 5; // fc + 地址(2) + 值(2)
      else break;
      frameLen = 1 + pduLen + 2;
      if (rest.length < frameLen) break;
    }
    frames.push(rest.slice(0, frameLen));
    rest = rest.slice(frameLen);
  }
  return { frames, rest };
}
