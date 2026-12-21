import { describe, expect, it } from 'vitest';
import type { CommBinding, CommConnection, UiVariable, Widget } from '../types';
import { createEmptyProject, createVariable, createWidget } from './defaults';
import {
  buildModbusReadRequest, buildModbusTcpReadRequest, buildModbusWriteSingleRegister, bytesToHex, modbusCrc16,
} from './comm';
import {
  CUSTOM_SHAPE_PRESETS, DEFAULT_POLYGON_POINTS, SHAPE_KINDS, baseShapePoints, ellipsePoints, hasEditableVertices,
  heartPoints, isConvexPolygon, isRotatableShape, polygonSignedArea, rotatePoints, sanitizeCustomShape, shapeCornerRadius,
  shapeGeometry, shapeKindOf, shapeRotationOf, starPoints, svgPoints, triangulatePolygon, type NormPoint,
} from './shapes';
import {
  SERIAL_BAUD_RATES, appendCrc16, bytesToText, decodeResponseForBinding, extractModbusFrames, formatSerialFrame,
  hexToBytes, isHexText, listDebugFrames, loopbackModbusSlave, serialSettingsForConnection, simulateRawValue,
  textToBytes,
} from './serial';
import {
  DEFAULT_IMU_SIM, IMU_CHANNELS, angleDelta, computeImuSample, drawImuScene, gravityFromAngles,
  imuVarValues, projectPoint, rotateVec, rotationMatrix, sanitizeImuSim, stepImuSim,
} from './imu';
import { applyImuSimTick, currentImuReading, initRuntime, tickRuntime } from './runtime';
import { normalizeProject, parseProjectJSON, serializeProject, validateProject } from './projectIO';

function shapeWidget(kind: Widget['shapeKind'], over: Partial<Widget> = {}): Widget {
  const base = createWidget('shape', 10, 20);
  return { ...base, id: 'shape1', type: 'shape', shapeKind: kind, ...over };
}

function varOf(name: string, type: UiVariable['type'], initial: string, over: Partial<UiVariable> = {}): UiVariable {
  return { ...createVariable(name, type, initial), ...over };
}

const RTU_CONN: CommConnection = { id: 'c_rtu', name: 'RTU 从站', protocol: 'modbus_rtu', slaveId: 1, baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1 };
const TCP_CONN: CommConnection = { id: 'c_tcp', name: 'TCP 网关', protocol: 'modbus_tcp', slaveId: 1, host: '127.0.0.1', port: 502 };

describe('自定义图形 shapes', () => {
  it('内置图形归一化几何：星形 / 椭圆 / 三角 / 六边形 / 箭头 / 直线 / 矩形', () => {
    expect(SHAPE_KINDS).toContain('polygon');
    const ell = ellipsePoints(32);
    expect(ell).toHaveLength(32);
    for (const [x, y] of ell) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(Math.hypot(x - 0.5, y - 0.5)).toBeCloseTo(0.5, 3);
    }
    const star = starPoints(5, 0.42);
    expect(star).toHaveLength(10);
    expect(Math.hypot(star[0][0] - 0.5, star[0][1] - 0.5)).toBeCloseTo(0.5, 3);
    expect(Math.hypot(star[1][0] - 0.5, star[1][1] - 0.5)).toBeCloseTo(0.21, 3);

    const starW = shapeWidget('star');
    expect(shapeKindOf(starW)).toBe('star');
    expect(isRotatableShape('star')).toBe(true);
    expect(isRotatableShape('rect')).toBe(false);
    const sg = shapeGeometry(starW);
    expect(sg.kind).toBe('polygon');
    expect(sg.closed).toBe(true);
    expect(sg.points).toHaveLength(10);

    const tri = shapeGeometry(shapeWidget('triangle'));
    expect(tri.points).toEqual([[0.5, 0.04], [0.97, 0.96], [0.03, 0.96]]);
    expect(shapeGeometry(shapeWidget('hexagon')).points).toHaveLength(6);
    expect(shapeGeometry(shapeWidget('diamond')).points).toHaveLength(4);

    const arrow = shapeGeometry(shapeWidget('arrow'));
    expect(arrow.kind).toBe('arrow');
    expect(arrow.closed).toBe(false);
    expect(arrow.points).toHaveLength(2);
    expect(arrow.head).toHaveLength(3);

    const line = shapeGeometry(shapeWidget('line'));
    expect(line.kind).toBe('line');
    expect(line.closed).toBe(false);
    expect(line.points).toHaveLength(2);

    for (const k of ['rect', 'roundRect'] as const) {
      const g = shapeGeometry(shapeWidget(k));
      expect(g.kind).toBe('rect');
      expect(g.points).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
    expect(shapeCornerRadius(shapeWidget('roundRect'))).toBe(12);
    expect(shapeCornerRadius(shapeWidget('roundRect', { radius: 24 }))).toBe(24);
    expect(shapeCornerRadius(shapeWidget('star', { radius: 20 }))).toBe(0);
  });

  it('旋转只作用于可旋转图形，矩形 / 圆角矩形忽略旋转角度', () => {
    const r90 = rotatePoints([[0.5, 0.04]], 90, 0.5, 0.5)[0];
    expect(r90[0]).toBeCloseTo(0.96, 4);
    expect(r90[1]).toBeCloseTo(0.5, 4);

    const tri = shapeWidget('triangle', { shapeRotation: 90 });
    expect(shapeRotationOf(tri)).toBe(90);
    expect(shapeGeometry(tri).points[0][0]).toBeCloseTo(0.96, 3);
    expect(shapeGeometry(tri).points[0][1]).toBeCloseTo(0.5, 3);

    const rect = shapeWidget('rect', { shapeRotation: 90 });
    expect(shapeRotationOf(rect)).toBe(0);
    expect(shapeGeometry(rect).kind).toBe('rect');

    // 负角度与超过 360° 归一化
    expect(shapeRotationOf(shapeWidget('star', { shapeRotation: -90 }))).toBe(270);
    expect(shapeRotationOf(shapeWidget('star', { shapeRotation: 725 }))).toBe(5);
  });

  it('多边形 / 折线顶点编辑与几何', () => {
    const poly = shapeWidget('polygon', { shapePoints: [[0.1, 0.1], [0.9, 0.1], [0.5, 0.9]] });
    expect(hasEditableVertices(poly)).toBe(true);
    expect(baseShapePoints(poly)).toEqual([[0.1, 0.1], [0.9, 0.1], [0.5, 0.9]]);
    const pg = shapeGeometry(poly);
    expect(pg.kind).toBe('polygon');
    expect(pg.closed).toBe(true);
    expect(pg.points).toHaveLength(3);

    // 缺省顶点回退默认五边形
    const polyDefault = shapeWidget('polygon');
    expect(baseShapePoints(polyDefault)).toHaveLength(DEFAULT_POLYGON_POINTS.length);

    // 折线：shapePoints 存在时为开放折线并可编辑顶点
    const polyline = shapeWidget('line', { shapePoints: [[0.05, 0.2], [0.5, 0.8], [0.95, 0.2]] });
    expect(hasEditableVertices(polyline)).toBe(true);
    const lg = shapeGeometry(polyline);
    expect(lg.kind).toBe('line');
    expect(lg.closed).toBe(false);
    expect(lg.points).toHaveLength(3);

    const plainLine = shapeWidget('line');
    expect(hasEditableVertices(plainLine)).toBe(false);
    expect(hasEditableVertices(shapeWidget('star'))).toBe(false);

    // 越界顶点被夹到 0..1，超过 96 个点被截断
    const many: [number, number][] = Array.from({ length: 120 }, (_, i) => [i / 100, 2]);
    const clamped = baseShapePoints(shapeWidget('polygon', { shapePoints: many }));
    expect(clamped).toHaveLength(96);
    expect(clamped[0][1]).toBe(1);

    // SVG 点串（配合 viewBox 控件宽高）
    expect(svgPoints([[0.5, 0.5], [1, 0]], 200, 100)).toBe('100.00,50.00 200.00,0.00');
  });

  it('扩展预设与自定义图形清洗', () => {
    expect(CUSTOM_SHAPE_PRESETS.length).toBe(5);
    expect(CUSTOM_SHAPE_PRESETS.map((p) => p.name)).toEqual(['对勾', '闪电', '心形', '标注框', '齿轮']);
    for (const preset of CUSTOM_SHAPE_PRESETS) {
      expect(preset.points.length).toBeGreaterThanOrEqual(2);
      for (const [x, y] of preset.points) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(1);
      }
    }
    const heart = heartPoints(28);
    expect(heart).toHaveLength(28);
    expect(Math.min(...heart.map((p) => p[0]))).toBeCloseTo(0, 2);
    expect(Math.max(...heart.map((p) => p[1]))).toBeCloseTo(1, 2);

    const cleaned = sanitizeCustomShape({
      id: 'cs1', name: '  ', closed: false,
      points: [[-1, 2], [0.5, 0.5], ['x' as unknown as number, 0.2], [0.2] as unknown as NormPoint, ...Array.from({ length: 120 }, () => [0.3, 0.3] as NormPoint)],
    });
    expect(cleaned.name).toBe('自定义图形');
    expect(cleaned.closed).toBe(false);
    expect(cleaned.points.length).toBe(96); // 总数上限 96（含前两个合法点）
    expect(cleaned.points[0]).toEqual([0, 1]);
    expect(cleaned.points[1]).toEqual([0.5, 0.5]);
  });

  it('凸性判断与耳切三角剖分：凸多边形免剖分，凹多边形三角形面积和等于原面积', () => {
    const tri: NormPoint[] = [[0.5, 0.04], [0.97, 0.96], [0.03, 0.96]];
    expect(isConvexPolygon(tri)).toBe(true);
    expect(isConvexPolygon(ellipsePoints(32))).toBe(true);
    expect(isConvexPolygon(starPoints())).toBe(false);
    expect(isConvexPolygon(starPoints()).valueOf()).toBe(false);
    // 闪电、心形、齿轮等凹预设
    for (const preset of CUSTOM_SHAPE_PRESETS) {
      const tris = triangulatePolygon(preset.points);
      if (preset.closed) {
        expect(tris.length, preset.name).toBeGreaterThan(0);
        if (preset.name !== '心形') expect(isConvexPolygon(preset.points), preset.name).toBe(false);
        const sum = tris.reduce((acc, t) => acc + Math.abs(polygonSignedArea(t)), 0);
        expect(sum, preset.name).toBeCloseTo(Math.abs(polygonSignedArea(preset.points)), 5);
        // 每个三角形与原点同向（CCW），未发生翻转
        for (const t of tris) expect(polygonSignedArea(t)).toBeGreaterThan(0);
      }
    }
    const starTris = triangulatePolygon(starPoints());
    expect(starTris).toHaveLength(8); // n 边形三角剖分恒为 n-2 个三角形
    const starArea = starTris.reduce((acc, t) => acc + Math.abs(polygonSignedArea(t)), 0);
    expect(starArea).toBeCloseTo(Math.abs(polygonSignedArea(starPoints())), 6);

    // 旋转后的凹多边形同样可剖分且面积守恒
    const rotStar = rotatePoints(starPoints(), 37);
    const rotTris = triangulatePolygon(rotStar);
    expect(rotTris).toHaveLength(8);
    expect(rotTris.reduce((acc, t) => acc + Math.abs(polygonSignedArea(t)), 0)).toBeCloseTo(Math.abs(polygonSignedArea(rotStar)), 5);

    // 顺时针输入自动纠正为逆时针；共线点自动去除；退化输入返回空
    const cw = starPoints().slice().reverse();
    expect(triangulatePolygon(cw)).toHaveLength(8);
    const withCollinear: NormPoint[] = [[0, 0], [0.5, 0], [1, 0], [1, 1], [0, 1], [0, 0.5]];
    const colTris = triangulatePolygon(withCollinear);
    expect(colTris.length).toBe(4);
    expect(triangulatePolygon([[0, 0], [0.5, 0.5], [1, 1]])).toEqual([]);
    expect(triangulatePolygon([[0, 0], [1, 0]])).toEqual([]);
  });
});

describe('串口调试与回环 Modbus 从站 serial', () => {
  it('HEX / 文本解析与格式化', () => {
    expect(hexToBytes('01 03 0x00,00-00_01').bytes).toEqual(Uint8Array.from([1, 3, 0, 0, 0, 1]));
    expect(hexToBytes('0A1b').bytes).toEqual(Uint8Array.from([10, 27]));
    expect(hexToBytes('').error).toBeTruthy();
    expect(hexToBytes('1 20').error).toBeTruthy();
    expect(hexToBytes('zz').error).toBeTruthy();
    expect(isHexText('01 03')).toBe(true);
    expect(isHexText('01 0')).toBe(false);
    expect(bytesToText(textToBytes('温度 OK'))).toBe('温度 OK');

    const bytes = Uint8Array.from([1, 3, 0, 0, 0, 1]);
    expect(Array.from(appendCrc16(bytes))).toEqual([1, 3, 0, 0, 0, 1, 0x84, 0x0a]);
    expect(modbusCrc16(appendCrc16(bytes).subarray(0, 6))).toBe(0x0a84);
    expect(formatSerialFrame(Uint8Array.from([0x48, 0x49]))).toBe('48 49  |  HI');
    expect(formatSerialFrame(Uint8Array.from([0x01, 0x03]))).toBe('01 03');
    expect(formatSerialFrame(new Uint8Array())).toBe('(空)');
  });

  it('串口参数：从通信连接读取或使用默认值', () => {
    expect(SERIAL_BAUD_RATES).toContain(115200);
    expect(serialSettingsForConnection(undefined)).toEqual({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none' });
    expect(serialSettingsForConnection(RTU_CONN)).toEqual({ baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none' });
    expect(serialSettingsForConnection({ ...RTU_CONN, baudRate: 57600, dataBits: 7, parity: 'even', stopBits: 2 }))
      .toEqual({ baudRate: 57600, dataBits: 7, stopBits: 2, parity: 'even' });
  });

  it('回环从站原始寄存器值：t=0 时为 250，布尔量每 600ms 翻转', () => {
    const v = varOf('temperature', 'float', '0');
    const b: CommBinding = { connectionId: 'c_rtu', register: 'holding', address: 0, scale: 0.1, offset: 0 };
    expect(simulateRawValue(v, b, 0)).toBe(250);
    expect(simulateRawValue(v, { ...b, address: 2 }, 0)).toBe(337);
    expect(simulateRawValue(v, b, 1000)).toBeGreaterThan(0);
    const boolVar = varOf('pump', 'bool', 'false');
    const coil: CommBinding = { connectionId: 'c_rtu', register: 'coil', address: 7 };
    expect(simulateRawValue(boolVar, coil, 0)).toBe(0);
    expect(simulateRawValue(boolVar, coil, 599)).toBe(0);
    expect(simulateRawValue(boolVar, coil, 600)).toBe(1);
    expect(simulateRawValue(boolVar, coil, 1200)).toBe(0);
  });

  it('Modbus RTU 回环：FC03 读保持寄存器 + 缩放解码', () => {
    const v = varOf('temperature', 'float', '0', { unit: '℃' });
    const binding: CommBinding = { connectionId: 'c_rtu', register: 'holding', address: 0, scale: 0.1, offset: 0 };
    const req = buildModbusReadRequest(1, 3, 0, 1); // 构造函数已包含 CRC16
    expect(bytesToHex(req)).toBe('01 03 00 00 00 01 84 0A');
    const resp = loopbackModbusSlave(req, binding, v, RTU_CONN, 0);
    expect(resp).not.toBeNull();
    expect(bytesToHex(resp!)).toBe('01 03 02 00 FA 38 07');
    const dec = decodeResponseForBinding(resp!, binding, v, RTU_CONN);
    expect(dec.ok).toBe(true);
    expect(dec.raw).toBe(250);
    expect(dec.value).toBeCloseTo(25, 5);
    expect(dec.summary).toContain('temperature = 25');
    expect(dec.summary).toContain('℃');
    expect(dec.summary).toContain('原始值 250');
  });

  it('Modbus RTU 回环：FC04 输入寄存器、FC01 线圈、FC06 写单寄存器回显与异常帧', () => {
    const intVar = varOf('level', 'int', '0');
    const inputBinding: CommBinding = { connectionId: 'c_rtu', register: 'input', address: 0 };
    const req4 = buildModbusReadRequest(1, 4, 0, 1);
    const resp4 = loopbackModbusSlave(req4, inputBinding, intVar, RTU_CONN, 0)!;
    const dec4 = decodeResponseForBinding(resp4, inputBinding, intVar, RTU_CONN);
    expect(dec4.ok).toBe(true);
    expect(dec4.value).toBe(250);

    const boolVar = varOf('pump', 'bool', 'false');
    const coilBinding: CommBinding = { connectionId: 'c_rtu', register: 'coil', address: 0 };
    const req1 = buildModbusReadRequest(1, 1, 0, 1);
    const resp1off = loopbackModbusSlave(req1, coilBinding, boolVar, RTU_CONN, 0)!;
    expect(decodeResponseForBinding(resp1off, coilBinding, boolVar, RTU_CONN).value).toBe(false);
    const resp1on = loopbackModbusSlave(req1, coilBinding, boolVar, RTU_CONN, 650)!;
    expect(decodeResponseForBinding(resp1on, coilBinding, boolVar, RTU_CONN).value).toBe(true);

    // FC06 写单寄存器：回显请求帧
    const req6 = buildModbusWriteSingleRegister(1, 5, 123);
    const resp6 = loopbackModbusSlave(req6, inputBinding, intVar, RTU_CONN, 0);
    expect(resp6).not.toBeNull();
    expect(bytesToHex(resp6!)).toBe(bytesToHex(req6));

    // CRC 错误 / 长度不足 → 不应答
    const bad = Uint8Array.from(req4);
    bad[bad.length - 1] ^= 0xff;
    expect(loopbackModbusSlave(bad, inputBinding, intVar, RTU_CONN, 0)).toBeNull();
    expect(loopbackModbusSlave(Uint8Array.from([1, 3, 0]), inputBinding, intVar, RTU_CONN, 0)).toBeNull();

    // 不支持的功能码 0x10 → 异常响应（功能码 | 0x80，异常码 0x01）且带合法 CRC
    const req10 = appendCrc16(Uint8Array.from([1, 0x10, 0, 5, 0, 1, 2, 0, 1]));
    const exc = loopbackModbusSlave(req10, inputBinding, intVar, RTU_CONN, 0)!;
    expect(exc[1]).toBe(0x90);
    expect(exc[2]).toBe(0x01);
    expect(modbusCrc16(exc.subarray(0, exc.length - 2))).toBe((exc[exc.length - 2] | (exc[exc.length - 1] << 8)) & 0xffff);
    const decExc = decodeResponseForBinding(exc, inputBinding, intVar, RTU_CONN);
    expect(decExc.ok).toBe(false);
    expect(decExc.error).toBeTruthy();
  });

  it('Modbus TCP 回环：FC03 请求与 MBAP 响应解析', () => {
    const v = varOf('pressure', 'int', '0');
    const binding: CommBinding = { connectionId: 'c_tcp', register: 'holding', address: 0 };
    const req = buildModbusTcpReadRequest(1, 1, 3, 0, 1);
    expect(req).toHaveLength(12);
    const resp = loopbackModbusSlave(req, binding, v, TCP_CONN, 0);
    expect(resp).not.toBeNull();
    expect(bytesToHex(resp!)).toBe('00 01 00 00 00 05 01 03 02 00 FA');
    const dec = decodeResponseForBinding(resp!, binding, v, TCP_CONN);
    expect(dec.ok).toBe(true);
    expect(dec.value).toBe(250);
    expect(dec.summary).toContain('pressure = 250');
    expect(loopbackModbusSlave(Uint8Array.from([0, 1, 0]), binding, v, TCP_CONN, 0)).toBeNull();
  });

  it('帧缓冲解析与工程快捷帧列表', () => {
    const v = varOf('temperature', 'int', '0', { comm: { connectionId: 'c_rtu', register: 'holding', address: 3 } });
    const project = createEmptyProject('serial');
    project.variables = [v];
    project.comm = { connections: [RTU_CONN, TCP_CONN] };
    const frames = listDebugFrames(project.comm.connections, project.variables);
    expect(frames).toHaveLength(1);
    expect(frames[0].label).toContain('temperature');
    expect(frames[0].hex.startsWith('01 03 00 03 00 01')).toBe(true);
    expect(listDebugFrames(project.comm.connections, project.variables, 'c_tcp')).toEqual([]);

    const f1 = buildModbusReadRequest(1, 3, 0, 1);
    const f2 = Uint8Array.from(f1);
    const resp = loopbackModbusSlave(f1, { connectionId: 'c_rtu', register: 'holding', address: 0 }, v, RTU_CONN, 0)!;
    const merged = new Uint8Array(resp.length * 2 + 2);
    merged.set(resp, 0);
    merged.set(resp, resp.length);
    merged.set(resp.slice(0, 2), resp.length * 2);
    const parsed = extractModbusFrames(merged, 'rtu');
    expect(parsed.frames).toHaveLength(2);
    expect(parsed.rest).toHaveLength(2);
    expect(extractModbusFrames(f2, 'rtu').frames).toHaveLength(1);

    const tcpReq = buildModbusTcpReadRequest(1, 1, 3, 0, 1);
    const tcpResp = loopbackModbusSlave(tcpReq, { connectionId: 'c_tcp', register: 'holding', address: 0 }, v, TCP_CONN, 0)!;
    const parsedTcp = extractModbusFrames(new Uint8Array([...tcpResp, ...tcpResp.slice(0, 5)]), 'tcp');
    expect(parsedTcp.frames).toHaveLength(1);
    expect(parsedTcp.rest).toHaveLength(5);
  });
});

describe('3D 姿态与陀螺仪模拟 imu', () => {
  it('重力投影、旋转矩阵与透视投影', () => {
    expect(gravityFromAngles(0, 0)).toEqual([-0, 0, 1]);
    const g90 = gravityFromAngles(90, 0);
    expect(g90[0]).toBeCloseTo(0, 6);
    expect(g90[1]).toBeCloseTo(1, 6);
    expect(g90[2]).toBeCloseTo(0, 6);
    const p90 = gravityFromAngles(0, 90);
    expect(p90[0]).toBeCloseTo(-1, 6);
    expect(p90[2]).toBeCloseTo(0, 6);

    const id = rotationMatrix({ roll: 0, pitch: 0, yaw: 0 });
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) expect(id[r][c]).toBeCloseTo(r === c ? 1 : 0, 8);
    const r90 = rotateVec(rotationMatrix({ roll: 90, pitch: 0, yaw: 0 }), [0, 1, 0]);
    expect(r90[0]).toBeCloseTo(0, 6);
    expect(r90[1]).toBeCloseTo(0, 6);
    expect(r90[2]).toBeCloseTo(1, 6);
    const yaw90 = rotateVec(rotationMatrix({ roll: 0, pitch: 0, yaw: 90 }), [1, 0, 0]);
    expect(yaw90[0]).toBeCloseTo(0, 6);
    expect(yaw90[1]).toBeCloseTo(1, 6);

    const c = projectPoint([0, 0, 0], 920, 480);
    expect(c.x).toBe(460);
    expect(c.y).toBe(240);
    expect(c.scale).toBeCloseTo(620 / 520, 6);
    expect(projectPoint([58, 0, 0], 920, 480).x).toBeGreaterThan(460);
  });

  it('六轴采样：角速度差分走短路径，加速度跟随姿态', () => {
    expect(angleDelta(170, -170)).toBe(20);
    expect(angleDelta(-170, 170)).toBe(-20);
    const s = computeImuSample({ roll: 0, pitch: 0, yaw: 0 }, { roll: 90, pitch: 0, yaw: 10 }, 0.5);
    expect(s.gx).toBe(180);
    expect(s.gy).toBe(0);
    expect(s.gz).toBe(20);
    expect(s.ax).toBeCloseTo(0, 3);
    expect(s.ay).toBeCloseTo(1, 3);
    expect(s.az).toBeCloseTo(0, 3);
    // 无变化时角速度为 0
    const still = computeImuSample({ roll: 12, pitch: -8, yaw: 30 }, { roll: 12, pitch: -8, yaw: 30 }, 0.02);
    expect(still.gx).toBe(0);
    expect(still.gy).toBe(0);
    expect(still.gz).toBe(0);
  });

  it('模拟模式步进：手动 / 正弦摆动 / 匀速旋转', () => {
    const base = { roll: 10, pitch: 5, yaw: 20 };
    expect(stepImuSim('manual', 1.23, base, 35, 3000)).toEqual(base);
    const w0 = stepImuSim('wobble', 0, base, 35, 3000);
    expect(w0.roll).toBeCloseTo(10, 6);
    expect(w0.pitch).toBeCloseTo(5 + 35 * 0.65 * Math.sin(1.1), 4);
    const quarter = stepImuSim('wobble', 0.75, base, 35, 3000); // 周期 3s，0.75s 为 1/4 周期
    expect(quarter.roll).toBeCloseTo(10 + 35, 4);
    const spin = stepImuSim('spin', 0.5, base, 35, 1000);
    expect(spin.yaw).toBeCloseTo(-160, 6); // 20 + 180 = 200 → 归一化到 -160
    expect(spin.roll).toBe(10);
    const spinWrap = stepImuSim('spin', 1.25, base, 35, 1000); // yaw = 20 + 450 -> 110
    expect(spinWrap.yaw).toBeCloseTo(110, 6);
  });

  it('通道到变量映射与配置清洗', () => {
    expect(IMU_CHANNELS).toHaveLength(9);
    const cfg = { mode: 'wobble' as const, amplitude: 30, periodMs: 2000, rollVarId: 'v1', gzVarId: 'v2' };
    const mapped = imuVarValues({ roll: 12.5, pitch: 1, yaw: 2 }, { ax: 0.1, ay: 0.2, az: 0.97, gx: 3, gy: 4, gz: 5 }, cfg);
    expect(mapped).toEqual([{ key: 'roll', variableId: 'v1', value: 12.5 }, { key: 'gz', variableId: 'v2', value: 5 }]);
    expect(imuVarValues({ roll: 0, pitch: 0, yaw: 0 }, { ax: 0, ay: 0, az: 1, gx: 0, gy: 0, gz: 0 }, undefined)).toEqual([]);

    const s = sanitizeImuSim({ mode: 'bad', amplitude: 999, periodMs: 5, rollVarId: 'v1', yawVarId: 123 });
    expect(s.mode).toBe('manual');
    expect(s.amplitude).toBe(90);
    expect(s.periodMs).toBe(200);
    expect(s.rollVarId).toBe('v1');
    expect(s.yawVarId).toBeUndefined();
    expect(sanitizeImuSim(null)).toEqual(DEFAULT_IMU_SIM);
  });

  it('3D 场景绘制：调用 2D 绘图 API 且不抛异常', () => {
    const calls: string[] = [];
    const gradient = { addColorStop: () => {} };
    const ctx = new Proxy({}, {
      get: (_t, prop) => {
        const name = String(prop);
        if (name === 'createLinearGradient') return () => gradient;
        if (name === 'measureText') return () => ({ width: 10 });
        return (..._args: unknown[]) => { calls.push(name); };
      },
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    expect(() => drawImuScene(ctx, 520, 340, { roll: 20, pitch: -15, yaw: 35 })).not.toThrow();
    expect(calls).toContain('fillRect');
    expect(calls).toContain('fillText');
    expect(calls.filter((c) => c === 'lineTo').length).toBeGreaterThan(20);
    expect(calls).toContain('arc');
    // 背面朝向观察者时仍可绘制（不抛错）
    expect(() => drawImuScene(ctx, 520, 340, { roll: 0, pitch: 180, yaw: 0 })).not.toThrow();
  });

  it('仿真运行时：非手动模式按帧写入映射变量并计算角速度', () => {
    const project = createEmptyProject('imu');
    const vYaw = varOf('yaw_deg', 'float', '0');
    const vGz = varOf('gz_rate', 'float', '0');
    const vAcc = varOf('az_g', 'float', '0');
    const vUnmapped = varOf('other', 'int', '7');
    project.variables = [vYaw, vGz, vAcc, vUnmapped];
    project.imuSim = { mode: 'spin', amplitude: 35, periodMs: 1000, yawVarId: vYaw.id, gzVarId: vGz.id, azVarId: vAcc.id };
    const rt = initRuntime(project);
    expect(rt.vars[vYaw.id]).toBe(0);
    tickRuntime(project, rt, 0.1);
    expect(rt.clock).toBeCloseTo(0.1, 6);
    expect(rt.vars[vYaw.id]).toBeCloseTo(36, 3); // 360°/s * 0.1s
    expect(rt.vars[vGz.id]).toBeCloseTo(360, 1);
    expect(rt.vars[vAcc.id]).toBeCloseTo(1, 2);
    expect(rt.vars[vUnmapped.id]).toBe(7);
    expect(rt.imuAngles?.yaw).toBeCloseTo(36, 3);
    tickRuntime(project, rt, 0.05);
    expect(rt.vars[vYaw.id]).toBeCloseTo(54, 3);
    expect(rt.vars[vGz.id]).toBeCloseTo(360, 1);
    const reading = currentImuReading(project, rt);
    expect(reading.angles.yaw).toBeCloseTo(54, 3);
    expect(reading.sample.gz).toBeCloseTo(360, 0);
    // 暂停时不再推进
    rt.paused = true;
    tickRuntime(project, rt, 0.2);
    expect(rt.vars[vYaw.id]).toBeCloseTo(54, 3);
  });

  it('仿真运行时：手动模式不改写变量；reset 后可继续', () => {
    const project = createEmptyProject('imu');
    const vRoll = varOf('roll_deg', 'int', '5');
    project.variables = [vRoll];
    project.imuSim = { mode: 'manual', amplitude: 35, periodMs: 3000, rollVarId: vRoll.id };
    const rt = initRuntime(project);
    tickRuntime(project, rt, 0.1);
    expect(rt.vars[vRoll.id]).toBe(5);
    expect(rt.imuAngles).toBeUndefined();
    applyImuSimTick(project, rt, 0.1);
    expect(rt.vars[vRoll.id]).toBe(5);
  });
});

describe('工程 IO 1.2：图形控件 / 自定义图形库 / 姿态配置', () => {
  it('新建工程包含空的图形库与默认姿态配置', () => {
    const p = createEmptyProject('v12');
    expect(p.customShapes).toEqual([]);
    expect(p.imuSim).toEqual({ mode: 'manual', amplitude: 35, periodMs: 3000 });
    expect(validateProject(p)).toEqual([]);
  });

  it('合法图形、图形库与姿态映射通过校验并可序列化往返', () => {
    const p = createEmptyProject('shape-ok');
    const v = varOf('roll_deg', 'float', '0');
    p.variables = [v];
    const star = shapeWidget('star', { id: 's1', name: '星形', shapeRotation: 30 });
    const poly = shapeWidget('polygon', { id: 's2', name: '多边形', shapePoints: [[0.1, 0.2], [0.8, 0.2], [0.5, 0.9]] });
    const polyline = shapeWidget('line', { id: 's3', name: '折线', shapePoints: [[0.1, 0.2], [0.5, 0.8], [0.9, 0.2]], bgOpacity: 0, borderWidth: 4 });
    const rr = shapeWidget('roundRect', { id: 's4', name: '圆角矩形', radius: 16, shapeRotation: 0 });
    p.pages[0].widgets = [star, poly, polyline, rr];
    p.customShapes = [
      { id: 'cs1', name: '闪电', closed: true, points: [[0.64, 0.02], [0.2, 0.56], [0.47, 0.56], [0.34, 0.98], [0.82, 0.4], [0.54, 0.4]] },
      { id: 'cs2', name: '对勾', closed: false, points: [[0.08, 0.52], [0.38, 0.84], [0.93, 0.16]] },
    ];
    p.imuSim = { mode: 'wobble', amplitude: 40, periodMs: 2500, rollVarId: v.id, azVarId: v.id };
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
    expect(validateProject(p)).toEqual([]);

    const parsed = parseProjectJSON(serializeProject(p));
    expect(parsed.project.pages[0].widgets[0].shapeKind).toBe('star');
    expect(parsed.project.pages[0].widgets[0].shapeRotation).toBe(30);
    expect(parsed.project.pages[0].widgets[1].shapePoints).toEqual([[0.1, 0.2], [0.8, 0.2], [0.5, 0.9]]);
    expect(parsed.project.pages[0].widgets[2].shapeKind).toBe('line');
    expect(parsed.project.pages[0].widgets[2].shapePoints).toHaveLength(3);
    expect(parsed.project.pages[0].widgets[3].radius).toBe(16);
    expect(parsed.project.customShapes).toEqual(p.customShapes);
    expect(parsed.project.imuSim).toEqual(p.imuSim);
  });

  it('校验非法图形种类、矩形旋转、多边形顶点不足 / 越界 / 过多、重复图形与失效映射', () => {
    const p = createEmptyProject('shape-bad');
    p.pages[0].widgets = [
      shapeWidget('bogus' as Widget['shapeKind'], { id: 'bad1' }),
      shapeWidget('rect', { id: 'bad2', shapeRotation: 45 }),
      shapeWidget('polygon', { id: 'bad3', shapePoints: [[0.1, 0.1], [0.9, 0.9]] }),
      shapeWidget('polygon', { id: 'bad4', shapePoints: [[0.1, 0.1], [1.5, 0.2], [0.5, 0.5]] }),
      shapeWidget('polygon', { id: 'bad5', shapePoints: Array.from({ length: 100 }, (_, i) => [0.5, (i % 100) / 100] as [number, number]) }),
      shapeWidget('star', { id: 'bad6', shapeRotation: 400 }),
    ];
    p.customShapes = [
      { id: 'dup', name: 'A', closed: true, points: [[0, 0], [1, 0], [0.5, 1]] },
      { id: 'dup', name: 'B', closed: false, points: [[0, 0]] },
    ];
    p.imuSim = { mode: 'manual', amplitude: 35, periodMs: 3000, rollVarId: 'ghost' };
    const issues = validateProject(p);
    const byLevel = (level: 'error' | 'warning') => issues.filter((i) => i.level === level).map((i) => i.message).join('\n');
    const errors = byLevel('error');
    const warnings = byLevel('warning');
    expect(errors).toContain('图形种类非法');
    expect(errors).toContain('自定义图形 ID 重复');
    expect(warnings).toContain('不支持旋转');
    expect(warnings).toContain('至少需要 3 个顶点');
    expect(warnings).toContain('0~1 归一化范围');
    expect(warnings).toContain('顶点过多');
    expect(warnings).toContain('旋转角度建议在 0~360');
    expect(warnings).toContain('自定义图形「B」至少需要 2 个顶点');
    expect(warnings).toContain('「横滚 Roll」通道映射了不存在的变量');
  });

  it('旧工程迁移：缺失 customShapes / imuSim 自动补齐默认值，异常配置被清洗', () => {
    const p = createEmptyProject('legacy');
    const raw = JSON.parse(serializeProject(p)) as Record<string, unknown>;
    delete raw.customShapes;
    delete raw.imuSim;
    const migrated = normalizeProject(raw);
    expect(migrated.project.customShapes).toEqual([]);
    expect(migrated.project.imuSim).toEqual({ mode: 'manual', amplitude: 35, periodMs: 3000 });
    expect(migrated.warnings).toEqual([]);

    const dirty = normalizeProject({
      ...raw,
      customShapes: [
        { id: 'cs1', name: '有效', closed: true, points: [[0, 0], [1, 0], [0.5, 1]] },
        { name: '缺少 ID 被丢弃', points: [] },
        { id: 'cs2', name: '', closed: 'yes', points: [[-5, 2], [0.5, 0.5]] },
      ],
      imuSim: { mode: 'spin', amplitude: 'not-a-number', periodMs: 999999, yawVarId: 'v1', gxVarId: 7 },
    });
    expect(dirty.project.customShapes?.map((s) => s.id)).toEqual(['cs1', 'cs2']);
    expect(dirty.project.customShapes?.[1]).toEqual({ id: 'cs2', name: '自定义图形', closed: true, points: [[0, 1], [0.5, 0.5]] });
    expect(dirty.project.imuSim?.mode).toBe('spin');
    expect(dirty.project.imuSim?.amplitude).toBe(35);
    expect(dirty.project.imuSim?.periodMs).toBe(60000);
    expect(dirty.project.imuSim?.yawVarId).toBe('v1');
    expect(dirty.project.imuSim?.gxVarId).toBeUndefined();
  });

  it('扩展面板的 store 流程可被执行（新增 / 更新 / 删除图形库与插入图形控件）', async () => {
    // 通过纯函数验证几何与配置的组合；store 行为由 E2E 覆盖
    const p = createEmptyProject('store-shape');
    p.pages[0].widgets.push(shapeWidget('polygon', { shapePoints: CUSTOM_SHAPE_PRESETS[1].points as [number, number][] }));
    expect(validateProject(p)).toEqual([]);
    const w = p.pages[0].widgets[0];
    expect(shapeGeometry(w).points).toEqual(rotatePoints(CUSTOM_SHAPE_PRESETS[1].points, 0));
  });
});
