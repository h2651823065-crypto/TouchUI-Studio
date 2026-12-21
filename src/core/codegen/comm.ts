import type { CommBinding, CommConnection } from '../../types';
import type { GenContext, VarGen } from './context';
import { registerToFunctionCode } from '../comm';
import { cFloat, cInt, cString } from './util';

export interface CommMapping {
  vg: VarGen;
  connection: CommConnection;
  binding: CommBinding;
  index: number;
}

/** 变量上配置了通信映射且对应连接存在的条目，按工程变量顺序输出 */
export function commMappings(ctx: GenContext): CommMapping[] {
  const out: CommMapping[] = [];
  const conns = ctx.project.comm?.connections ?? [];
  for (const vg of ctx.vars) {
    const b = vg.variable.comm;
    if (!b) continue;
    const conn = conns.find((c) => c.id === b.connectionId);
    if (!conn) continue;
    out.push({ vg, connection: conn, binding: b, index: out.length });
  }
  return out;
}

export function hasComm(ctx: GenContext): boolean {
  return commMappings(ctx).length > 0;
}

export function generateCommH(ctx: GenContext): string {
  const maps = commMappings(ctx);
  return `/**
 * @file ui_comm.h
 * @brief 工业通信协议层：变量寄存器映射表、Modbus RTU/TCP 帧构造与响应解析
 *        （由 TouchUI Studio 自动生成；具体串口/网口/CAN 收发由用户实现）
 */
#ifndef UI_COMM_H
#define UI_COMM_H

#include "lvgl.h"
#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    const char * variable;    /* 变量名（仅用于调试对照） */
    const char * connection;  /* 通信连接名 */
    const char * protocol;    /* "modbus_rtu" / "modbus_tcp" / "uart" / "can" */
    uint8_t slave;            /* Modbus 从站地址 / TCP Unit ID */
    uint8_t function;         /* 读取用功能码：01 线圈 / 02 离散输入 / 03 保持寄存器 / 04 输入寄存器 */
    uint16_t address;         /* 寄存器 / 线圈起始地址 */
    float scale;              /* 变量值 = 原始值 * scale + offset */
    float offset;
} ui_comm_binding_t;

/* 变量映射表（共 ${maps.length} 项） */
extern const ui_comm_binding_t ui_comm_bindings[];
extern const uint16_t ui_comm_binding_count;

void ui_comm_init(void);

/** Modbus CRC16（多项式 0xA001，初值 0xFFFF）；RTU 发送时低字节在前 */
uint16_t ui_comm_crc16(const uint8_t * data, uint16_t len);

/**
 * 构造读请求帧（index 为 ui_comm_bindings 下标，count 固定为 1）。
 * 返回写入 out 的字节数；返回 0 表示协议暂不支持（uart / can）或缓冲区不足。
 */
uint16_t ui_comm_build_request(uint16_t index, uint8_t * out, uint16_t out_size);

/**
 * 解析响应帧并输出寄存器原始值（FC01/02 返回 0 或 1）。
 * 失败返回 false，并在 err 中写入原因（err 可为 NULL）。
 */
bool ui_comm_parse_response(uint16_t index, const uint8_t * frame, uint16_t len, uint16_t * raw, char * err, uint16_t err_size);

/** 把寄存器原始值按 scale / offset / 有符号处理应用到对应变量（调用生成的 setter） */
void ui_comm_apply_value(uint16_t index, uint16_t raw);

#ifdef __cplusplus
}
#endif

#endif /* UI_COMM_H */
`;
}

export function generateCommC(ctx: GenContext): string {
  const maps = commMappings(ctx);
  const rows = maps.map((m) => {
    const b = m.binding;
    const slave = m.connection.slaveId ?? 1;
    const fc = registerToFunctionCode(b.register);
    const scale = b.scale ?? 1;
    const offset = b.offset ?? 0;
    return `    { ${cString(m.vg.variable.name)}, ${cString(m.connection.name)}, ${cString(m.connection.protocol)}, ${slave & 0xff}, ${fc}, ${cInt(b.address)}, ${cFloat(scale)}, ${cFloat(offset)} } /* ${m.index} */`;
  });

  const applyCases = maps.map((m) => {
    const t = m.vg.variable.type;
    const set = m.vg.setterName;
    const scale = cFloat(m.binding.scale ?? 1);
    const offset = cFloat(m.binding.offset ?? 0);
    let body: string;
    if (t === 'bool') {
      body = `${set}(raw != 0);`;
    } else if (t === 'int') {
      body = `{ int32_t sv = (raw > 32767) ? ((int32_t)raw - 65536) : (int32_t)raw; ${set}((int32_t)((float)sv * ${scale} + ${offset})); }`;
    } else if (t === 'float') {
      body = `${set}((float)raw * ${scale} + ${offset});`;
    } else {
      body = `{ char buf[32]; lv_snprintf(buf, sizeof(buf), "%.2f", (double)((float)raw * ${scale} + ${offset})); ${set}(buf); }`;
    }
    return `    case ${m.index}: /* ${m.vg.variable.name} */\n        ${body}\n        break;`;
  });

  return `/**
 * @file ui_comm.c
 * @brief 通信协议层实现（由 TouchUI Studio 自动生成）
 *
 * 实现范围（如实说明）：
 *  - Modbus RTU：FC01/02/03/04 读请求帧构造（含 CRC16）；响应帧 CRC、从站地址、异常码、功能码、字节计数校验
 *  - Modbus TCP：MBAP 头 + PDU 读请求帧构造；响应帧 MBAP 长度、Unit ID、功能码与字节计数校验
 *  - UART / CAN：仅保留连接配置与映射项，帧构造返回 0、解析返回 false，需要用户自行实现协议封装与收发
 *  - 本模块不包含任何串口/网口/CAN 驱动，也不实际发送数据；请在你的 BSP 中完成 ui_comm_build_request()
 *    发送与接收缓冲调用 ui_comm_parse_response() / ui_comm_apply_value()，建议在独立线程或定时器轮询中执行。
 */
#include "ui.h"
#include "ui_comm.h"
#include <string.h>

/* ------------------------- 变量映射表 ------------------------- */
const ui_comm_binding_t ui_comm_bindings[] = {
${rows.join(',\n')}
};
const uint16_t ui_comm_binding_count = (uint16_t)(sizeof(ui_comm_bindings) / sizeof(ui_comm_bindings[0]));

static uint16_t s_transaction_id = 0;

uint16_t ui_comm_crc16(const uint8_t * data, uint16_t len)
{
    uint16_t crc = 0xFFFF;
    if(data == NULL) return crc;
    for(uint16_t i = 0; i < len; i++) {
        crc ^= (uint16_t)data[i];
        for(uint8_t b = 0; b < 8; b++) {
            if(crc & 1) crc = (uint16_t)((crc >> 1) ^ 0xA001);
            else crc = (uint16_t)(crc >> 1);
        }
    }
    return crc;
}

void ui_comm_init(void)
{
    s_transaction_id = 0;
}

uint16_t ui_comm_build_request(uint16_t index, uint8_t * out, uint16_t out_size)
{
    if(index >= ui_comm_binding_count || out == NULL) return 0;
    const ui_comm_binding_t * b = &ui_comm_bindings[index];
    if(strcmp(b->protocol, "modbus_rtu") == 0) {
        if(out_size < 8) return 0;
        out[0] = b->slave;
        out[1] = b->function;
        out[2] = (uint8_t)((b->address >> 8) & 0xFF);
        out[3] = (uint8_t)(b->address & 0xFF);
        out[4] = 0x00;
        out[5] = 0x01;
        uint16_t crc = ui_comm_crc16(out, 6);
        out[6] = (uint8_t)(crc & 0xFF);
        out[7] = (uint8_t)((crc >> 8) & 0xFF);
        return 8;
    }
    if(strcmp(b->protocol, "modbus_tcp") == 0) {
        if(out_size < 12) return 0;
        uint16_t tid = ++s_transaction_id;
        out[0] = (uint8_t)((tid >> 8) & 0xFF);
        out[1] = (uint8_t)(tid & 0xFF);
        out[2] = 0x00;
        out[3] = 0x00;
        out[4] = 0x00;
        out[5] = 0x06;
        out[6] = b->slave;
        out[7] = b->function;
        out[8] = (uint8_t)((b->address >> 8) & 0xFF);
        out[9] = (uint8_t)(b->address & 0xFF);
        out[10] = 0x00;
        out[11] = 0x01;
        return 12;
    }
    /* uart / can 连接：协议帧由用户自行构造 */
    return 0;
}

static bool ui_comm_fail(char * err, uint16_t err_size, const char * message)
{
    if(err != NULL && err_size > 0) lv_snprintf(err, err_size, "%s", message);
    return false;
}

bool ui_comm_parse_response(uint16_t index, const uint8_t * frame, uint16_t len, uint16_t * raw, char * err, uint16_t err_size)
{
    if(index >= ui_comm_binding_count || frame == NULL || raw == NULL) return ui_comm_fail(err, err_size, "参数无效");
    const ui_comm_binding_t * b = &ui_comm_bindings[index];
    const uint8_t * pdu = NULL;
    uint16_t pdu_len = 0;
    uint8_t fc = 0;

    if(strcmp(b->protocol, "modbus_rtu") == 0) {
        if(len < 5) return ui_comm_fail(err, err_size, "RTU 响应帧过短");
        uint16_t crc = ui_comm_crc16(frame, (uint16_t)(len - 2));
        if(frame[len - 2] != (uint8_t)(crc & 0xFF) || frame[len - 1] != (uint8_t)((crc >> 8) & 0xFF)) {
            return ui_comm_fail(err, err_size, "CRC 校验失败");
        }
        if(frame[0] != b->slave) return ui_comm_fail(err, err_size, "从站地址不匹配");
        pdu = frame + 1;
        pdu_len = (uint16_t)(len - 3);
    } else if(strcmp(b->protocol, "modbus_tcp") == 0) {
        if(len < 9) return ui_comm_fail(err, err_size, "TCP 响应帧过短");
        uint16_t mbap_len = (uint16_t)(((uint16_t)frame[4] << 8) | frame[5]);
        if((uint16_t)(mbap_len + 6) != len) return ui_comm_fail(err, err_size, "MBAP 长度字段不匹配");
        if(frame[6] != b->slave) return ui_comm_fail(err, err_size, "单元标识不匹配");
        pdu = frame + 7;
        pdu_len = (uint16_t)(len - 7);
    } else {
        return ui_comm_fail(err, err_size, "非 Modbus 连接，需用户实现解析");
    }

    if(pdu_len < 2) return ui_comm_fail(err, err_size, "PDU 过短");
    fc = pdu[0];
    if(fc == (uint8_t)(b->function | 0x80)) {
        const uint8_t code = pdu[1];
        if(code == 1) return ui_comm_fail(err, err_size, "Modbus 异常：非法功能码");
        if(code == 2) return ui_comm_fail(err, err_size, "Modbus 异常：非法数据地址");
        if(code == 3) return ui_comm_fail(err, err_size, "Modbus 异常：非法数据值");
        if(code == 4) return ui_comm_fail(err, err_size, "Modbus 异常：从站设备故障");
        if(code == 6) return ui_comm_fail(err, err_size, "Modbus 异常：从站设备忙");
        return ui_comm_fail(err, err_size, "Modbus 未知异常响应");
    }
    if(fc != b->function) return ui_comm_fail(err, err_size, "功能码不匹配");

    uint8_t byte_count = pdu[1];
    if((uint16_t)(2 + byte_count) > pdu_len) return ui_comm_fail(err, err_size, "字节计数与帧长度不符");
    if(b->function == 1 || b->function == 2) {
        if(byte_count < 1) return ui_comm_fail(err, err_size, "线圈字节计数不足");
        *raw = (uint16_t)((pdu[2] & 0x01) ? 1 : 0);
        return true;
    }
    if(byte_count < 2) return ui_comm_fail(err, err_size, "寄存器字节计数不足");
    *raw = (uint16_t)(((uint16_t)pdu[2] << 8) | pdu[3]);
    return true;
}

void ui_comm_apply_value(uint16_t index, uint16_t raw)
{
    switch(index) {
${applyCases.join('\n')}
    default:
        break;
    }
}
`;
}
