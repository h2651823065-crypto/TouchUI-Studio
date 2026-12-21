/**
 * 工业通信协议编解码层（与传输硬件解耦）。
 * 目前实现 Modbus RTU（功能码 01/02/03/04/05/06 的请求帧构造 + 读响应解析 + CRC16）与 Modbus TCP 读请求帧（MBAP）。
 * 串口 / CAN 仅作为连接配置抽象，具体收发由用户实现（ui_comm_transport_tx / rx）。
 */
import type { CommBinding, CommConnection, UiVariable } from '../types';

/** Modbus CRC16（多项式 0xA001，初值 0xFFFF），返回 16 位值；发送时低字节在前 */
export function modbusCrc16(bytes: Uint8Array | number[]): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] & 0xff;
    for (let b = 0; b < 8; b++) {
      if (crc & 1) crc = (crc >> 1) ^ 0xa001;
      else crc >>= 1;
    }
  }
  return crc & 0xffff;
}

function u16(v: number): [number, number] {
  const n = Math.max(0, Math.min(0xffff, Math.round(v))) & 0xffff;
  return [(n >> 8) & 0xff, n & 0xff];
}

function withCrc(body: number[]): Uint8Array {
  const crc = modbusCrc16(body);
  return Uint8Array.from([...body, crc & 0xff, (crc >> 8) & 0xff]);
}

export function crcValid(frame: Uint8Array): boolean {
  if (frame.length < 4) return false;
  const crc = modbusCrc16(frame.subarray(0, frame.length - 2));
  return frame[frame.length - 2] === (crc & 0xff) && frame[frame.length - 1] === ((crc >> 8) & 0xff);
}

export function registerToFunctionCode(register: CommBinding['register']): number {
  return register === 'coil' ? 1 : register === 'discrete' ? 2 : register === 'input' ? 4 : 3;
}

export function buildModbusReadRequest(slave: number, fc: number, address: number, count = 1): Uint8Array {
  const [ah, al] = u16(address);
  const [ch, cl] = u16(count);
  return withCrc([slave & 0xff, fc & 0xff, ah, al, ch, cl]);
}

/** 功能码 06：写单个保持寄存器 */
export function buildModbusWriteSingleRegister(slave: number, address: number, value: number): Uint8Array {
  const [ah, al] = u16(address);
  const [vh, vl] = u16(value);
  return withCrc([slave & 0xff, 0x06, ah, al, vh, vl]);
}

/** 功能码 05：写单个线圈（on = 0xFF00，off = 0x0000） */
export function buildModbusWriteSingleCoil(slave: number, address: number, on: boolean): Uint8Array {
  const [ah, al] = u16(address);
  return withCrc([slave & 0xff, 0x05, ah, al, on ? 0xff : 0x00, 0x00]);
}

/** Modbus TCP 读请求（MBAP 7 字节 + PDU 5 字节，共 12 字节，无 CRC） */
export function buildModbusTcpReadRequest(transactionId: number, unitId: number, fc: number, address: number, count = 1): Uint8Array {
  const [th, tl] = u16(transactionId);
  const [ah, al] = u16(address);
  const [ch, cl] = u16(count);
  return Uint8Array.from([th, tl, 0x00, 0x00, 0x00, 0x06, unitId & 0xff, fc & 0xff, ah, al, ch, cl]);
}

export type ModbusParseResult =
  | { ok: true; registers: number[]; coils: boolean[] }
  | { ok: false; error: string };

/**
 * 解析 Modbus 响应帧。
 * @param frame 原始帧（RTU 含 CRC；TCP 含 MBAP 头）
 * @param expectSlave RTU 从站地址（TCP 时传 unitId）
 * @param expectFc 期望功能码
 * @param transport 'rtu' | 'tcp'
 */
export function parseModbusResponse(frame: Uint8Array, expectSlave: number, expectFc: number, transport: 'rtu' | 'tcp' = 'rtu'): ModbusParseResult {
  let pdu: Uint8Array;
  if (transport === 'rtu') {
    if (frame.length < 5) return { ok: false, error: 'RTU 响应帧过短' };
    if (!crcValid(frame)) return { ok: false, error: 'CRC 校验失败' };
    if (frame[0] !== (expectSlave & 0xff)) return { ok: false, error: `从站地址不匹配（期望 ${expectSlave}，收到 ${frame[0]}）` };
    pdu = frame.subarray(1, frame.length - 2);
  } else {
    if (frame.length < 9) return { ok: false, error: 'TCP 响应帧过短' };
    const len = (frame[4] << 8) | frame[5];
    if (len + 6 !== frame.length) return { ok: false, error: `MBAP 长度字段不匹配（声明 ${len}，实际 ${frame.length - 6}）` };
    if (frame[6] !== (expectSlave & 0xff)) return { ok: false, error: `单元标识不匹配（期望 ${expectSlave}，收到 ${frame[6]}）` };
    pdu = frame.subarray(7);
  }
  const fc = pdu[0];
  if (fc === (expectFc | 0x80)) {
    const code = pdu[1] ?? 0;
    const names: Record<number, string> = { 1: '非法功能码', 2: '非法数据地址', 3: '非法数据值', 4: '从站设备故障', 6: '从站设备忙' };
    return { ok: false, error: `Modbus 异常响应 0x${fc.toString(16)}：${names[code] ?? '未知异常'}` };
  }
  if (fc !== (expectFc & 0xff)) return { ok: false, error: `功能码不匹配（期望 ${expectFc}，收到 ${fc}）` };
  if (pdu.length < 2) return { ok: false, error: 'PDU 过短' };
  const byteCount = pdu[1];
  if (pdu.length < 2 + byteCount) return { ok: false, error: '字节计数与帧长度不符' };
  const registers: number[] = [];
  const coils: boolean[] = [];
  if (expectFc === 1 || expectFc === 2) {
    if (byteCount !== (pdu.length - 2)) return { ok: false, error: '线圈字节计数不符' };
    for (let i = 0; i < byteCount; i++) {
      for (let b = 0; b < 8; b++) coils.push(!!(pdu[2 + i] & (1 << b)));
    }
  } else {
    if (byteCount % 2 !== 0 || byteCount !== (pdu.length - 2)) return { ok: false, error: '寄存器字节计数不是偶数或与长度不符' };
    for (let i = 0; i < byteCount; i += 2) registers.push((pdu[2 + i] << 8) | pdu[3 + i]);
  }
  return { ok: true, registers, coils };
}

export function bytesToHex(bytes: Uint8Array | number[]): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

/** 变量值 -> 寄存器原始值（int/bool 直接映射；float 按 round(v) 处理并提示精度） */
export function valueToRegister(variable: UiVariable, value: number | boolean | string): number {
  if (variable.type === 'bool') return value ? 1 : 0;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) & 0xffff;
}

/** 寄存器原始值 -> 变量值（应用 scale / offset；int 按有符号 16 位解释） */
export function registerToValue(variable: UiVariable, raw: number, binding?: CommBinding | null): number | boolean {
  const scale = binding?.scale ?? 1;
  const offset = binding?.offset ?? 0;
  if (variable.type === 'bool') return raw !== 0;
  const base = variable.type === 'int' && raw > 32767 ? raw - 65536 : raw;
  const v = base * scale + offset;
  return variable.type === 'int' ? Math.trunc(v) : v;
}

export interface SimCommFrame {
  label: string;
  hex: string;
  bytes: Uint8Array;
}

/** 生成仿真器中展示的请求帧（供通信调试面板使用，不实际发送） */
export function buildSimRequest(connection: CommConnection | undefined, binding: CommBinding, variable: UiVariable): SimCommFrame | null {
  if (!connection) return null;
  const slave = connection.slaveId ?? 1;
  if (connection.protocol === 'modbus_rtu') {
    const fc = registerToFunctionCode(binding.register);
    const bytes = binding.register === 'coil'
      ? buildModbusWriteSingleCoil(slave, binding.address, true)
      : buildModbusReadRequest(slave, fc, binding.address, 1);
    const label = binding.register === 'coil' ? `FC05 写线圈 ${binding.address}` : `FC0${fc} 读寄存器 ${binding.address}`;
    return { label, hex: bytesToHex(bytes), bytes };
  }
  if (connection.protocol === 'modbus_tcp') {
    const fc = registerToFunctionCode(binding.register);
    const bytes = buildModbusTcpReadRequest(1, slave, fc, binding.address, 1);
    return { label: `TCP FC0${fc} 读寄存器 ${binding.address}`, hex: bytesToHex(bytes), bytes };
  }
  return { label: `${connection.protocol.toUpperCase()} 连接「${connection.name}」（${variable.name} ← 地址 ${binding.address}）`, hex: '', bytes: new Uint8Array() };
}
