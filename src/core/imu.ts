import type { ImuSimConfig } from '../types';
import { structuredCloneSafe } from './defaults';

/** 姿态角（度）：roll 绕 X 轴、pitch 绕 Y 轴、yaw 绕 Z 轴 */
export interface ImuAngles {
  roll: number;
  pitch: number;
  yaw: number;
}

/** MPU6050 风格六轴采样：accel 单位 g，gyro 单位 °/s */
export interface ImuSample {
  ax: number;
  ay: number;
  az: number;
  gx: number;
  gy: number;
  gz: number;
}

export type ImuVarKey = 'roll' | 'pitch' | 'yaw' | 'ax' | 'ay' | 'az' | 'gx' | 'gy' | 'gz';

export interface ImuChannelDef {
  key: ImuVarKey;
  label: string;
  unit: string;
  hint: string;
  configField: keyof ImuSimConfig;
}

export const IMU_CHANNELS: ImuChannelDef[] = [
  { key: 'roll', label: '横滚 Roll', unit: '°', hint: '绕 X 轴倾角', configField: 'rollVarId' },
  { key: 'pitch', label: '俯仰 Pitch', unit: '°', hint: '绕 Y 轴倾角', configField: 'pitchVarId' },
  { key: 'yaw', label: '航向 Yaw', unit: '°', hint: '绕 Z 轴旋转', configField: 'yawVarId' },
  { key: 'ax', label: '加速度 Ax', unit: 'g', hint: 'X 轴加速度', configField: 'axVarId' },
  { key: 'ay', label: '加速度 Ay', unit: 'g', hint: 'Y 轴加速度', configField: 'ayVarId' },
  { key: 'az', label: '加速度 Az', unit: 'g', hint: 'Z 轴加速度（水平时约 1g）', configField: 'azVarId' },
  { key: 'gx', label: '角速度 Gx', unit: '°/s', hint: 'Roll 变化率', configField: 'gxVarId' },
  { key: 'gy', label: '角速度 Gy', unit: '°/s', hint: 'Pitch 变化率', configField: 'gyVarId' },
  { key: 'gz', label: '角速度 Gz', unit: '°/s', hint: 'Yaw 变化率', configField: 'gzVarId' },
];

export const DEFAULT_IMU_SIM: ImuSimConfig = {
  mode: 'manual',
  amplitude: 35,
  periodMs: 3000,
};

export function defaultImuSim(): ImuSimConfig {
  return { ...DEFAULT_IMU_SIM };
}

export function normalizeAngles(a: ImuAngles): ImuAngles {
  const norm = (d: number) => {
    const m = ((d % 360) + 360) % 360;
    return m > 180 ? m - 360 : m;
  };
  return {
    roll: norm(Number.isFinite(a.roll) ? a.roll : 0),
    pitch: norm(Number.isFinite(a.pitch) ? a.pitch : 0),
    yaw: norm(Number.isFinite(a.yaw) ? a.yaw : 0),
  };
}

function rad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * 重力在机体坐标系中的分量（单位 g）。
 * 水平放置（roll=pitch=0）时 Az=+1g；roll=90° 时 Ay=+1g；pitch=90° 时 Ax=-1g。
 */
export function gravityFromAngles(rollDeg: number, pitchDeg: number, g = 1): [number, number, number] {
  const r = rad(rollDeg);
  const p = rad(pitchDeg);
  return [
    -Math.sin(p) * g,
    Math.sin(r) * Math.cos(p) * g,
    Math.cos(r) * Math.cos(p) * g,
  ];
}

/** 角度差的短路径（-180..180），避免 ±180 跳变导致角速度尖峰 */
export function angleDelta(prevDeg: number, nextDeg: number): number {
  let d = (nextDeg - prevDeg) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

/** 由前后两帧姿态计算六轴采样（角速度用差分，加速度用重力投影） */
export function computeImuSample(prev: ImuAngles, next: ImuAngles, dtSec: number): ImuSample {
  const dt = Math.max(1e-3, dtSec);
  const [ax, ay, az] = gravityFromAngles(next.roll, next.pitch);
  const gx = dt > 0 ? angleDelta(prev.roll, next.roll) / dt : 0;
  const gy = dt > 0 ? angleDelta(prev.pitch, next.pitch) / dt : 0;
  const gz = dt > 0 ? angleDelta(prev.yaw, next.yaw) / dt : 0;
  return {
    ax: round3(ax), ay: round3(ay), az: round3(az),
    gx: round2(gx), gy: round2(gy), gz: round2(gz),
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 模拟模式步进：手动保持当前角度；wobble 正弦摆动；spin 匀速旋转航向 */
export function stepImuSim(mode: ImuSimConfig['mode'], tSec: number, base: ImuAngles, amplitudeDeg: number, periodMs: number): ImuAngles {
  if (mode === 'manual') return normalizeAngles(base);
  const period = Math.max(200, periodMs) / 1000;
  const w = (Math.PI * 2) / period;
  if (mode === 'spin') {
    return normalizeAngles({ roll: base.roll, pitch: base.pitch, yaw: base.yaw + ((tSec * 360) / period) });
  }
  const amp = Math.max(0, Math.min(90, amplitudeDeg));
  return normalizeAngles({
    roll: base.roll + amp * Math.sin(w * tSec),
    pitch: base.pitch + amp * 0.65 * Math.sin(w * tSec * 0.8 + 1.1),
    yaw: base.yaw + amp * 0.5 * Math.sin(w * tSec * 0.5),
  });
}

/** 把六轴通道值映射到工程变量（未映射的通道跳过） */
export function imuVarValues(angles: ImuAngles, sample: ImuSample, config: ImuSimConfig | undefined): Array<{ key: ImuVarKey; variableId: string; value: number }> {
  if (!config) return [];
  const values: Record<ImuVarKey, number> = {
    roll: angles.roll, pitch: angles.pitch, yaw: angles.yaw,
    ax: sample.ax, ay: sample.ay, az: sample.az,
    gx: sample.gx, gy: sample.gy, gz: sample.gz,
  };
  const out: Array<{ key: ImuVarKey; variableId: string; value: number }> = [];
  for (const ch of IMU_CHANNELS) {
    const vid = config[ch.configField];
    if (typeof vid === 'string' && vid) out.push({ key: ch.key, variableId: vid, value: values[ch.key] });
  }
  return out;
}

/** 清洗 IMU 配置（迁移/保存时使用） */
export function sanitizeImuSim(raw: unknown): ImuSimConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<ImuSimConfig>;
  const cfg: ImuSimConfig = {
    mode: src.mode === 'wobble' || src.mode === 'spin' ? src.mode : 'manual',
    amplitude: Number.isFinite(Number(src.amplitude)) ? Math.max(0, Math.min(90, Number(src.amplitude))) : DEFAULT_IMU_SIM.amplitude,
    periodMs: Number.isFinite(Number(src.periodMs)) ? Math.max(200, Math.min(60000, Math.round(Number(src.periodMs)))) : DEFAULT_IMU_SIM.periodMs,
  };
  for (const ch of IMU_CHANNELS) {
    const v = src[ch.configField];
    if (typeof v === 'string' && v) (cfg as unknown as Record<string, unknown>)[ch.configField] = v;
  }
  return cfg;
}

export function cloneImuSim(cfg: ImuSimConfig | undefined): ImuSimConfig {
  return structuredCloneSafe(cfg ?? defaultImuSim());
}

/* ------------------------------------------------------------------ *
 * 轻量 3D 软件渲染（Canvas 2D，无第三方依赖）
 * ------------------------------------------------------------------ */

export type Vec3 = [number, number, number];

/** 旋转矩阵 R = Rz(yaw) · Ry(pitch) · Rx(roll)：机体坐标 -> 世界坐标（X 右、Y 上、Z 朝向观察者） */
export function rotationMatrix(angles: ImuAngles): number[][] {
  const r = rad(angles.roll), p = rad(angles.pitch), y = rad(angles.yaw);
  const cr = Math.cos(r), sr = Math.sin(r);
  const cp = Math.cos(p), sp = Math.sin(p);
  const cy = Math.cos(y), sy = Math.sin(y);
  return [
    [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr],
    [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr],
    [-sp, cp * sr, cp * cr],
  ];
}

export function rotateVec(m: number[][], v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

/** 透视投影：相机位于 (0,0,camZ) 沿 -Z 观察 */
export function projectPoint(p: Vec3, width: number, height: number, camZ = 520, focal = 620): { x: number; y: number; scale: number } {
  const z = camZ - p[2];
  const scale = focal / Math.max(40, z);
  return { x: width / 2 + p[0] * scale, y: height / 2 - p[1] * scale, scale };
}

const BOARD_W = 58; // 半宽
const BOARD_H = 38; // 半高
const BOARD_T = 3.5; // 半厚

interface Face {
  pts: Vec3[];
  fill: string;
  stroke: string;
  label?: string;
}

function boardFaces(): Face[] {
  const x = BOARD_W, y = BOARD_H, z = BOARD_T;
  return [
    { pts: [[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z]], fill: '#0a2a2b', stroke: '#0f3d3f' },
    { pts: [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]], fill: '#0e3f3c', stroke: '#1e6f66', label: 'PCB' },
    { pts: [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]], fill: '#0b3132', stroke: '#123f41' },
    { pts: [[-x, y, -z], [x, y, -z], [x, y, z], [-x, y, z]], fill: '#0c3435', stroke: '#154647' },
    { pts: [[-x, -y, -z], [-x, y, -z], [-x, y, z], [-x, -y, z]], fill: '#0d3839', stroke: '#144344' },
    { pts: [[x, -y, -z], [x, y, -z], [x, y, z], [x, -y, z]], fill: '#0a2f30', stroke: '#113d3e' },
  ];
}

/** 在 z = BOARD_T 表面上的矩形贴片（局部坐标） */
function surfaceRect(x1: number, y1: number, x2: number, y2: number, lift = 0.25): Vec3[] {
  const z = BOARD_T + lift;
  return [[x1, y1, z], [x2, y1, z], [x2, y2, z], [x1, y2, z]];
}

/**
 * 在 canvas 上绘制 3D 姿态场景（网格、PCB 板、IMU 芯片、X/Y/Z 坐标轴）。
 * 纯 2D 软件渲染，无 WebGL/第三方库依赖。
 */
export function drawImuScene(ctx: CanvasRenderingContext2D, width: number, height: number, angles: ImuAngles): void {
  const m = rotationMatrix(angles);
  const project = (p: Vec3) => projectPoint(rotateVec(m, p), width, height);

  ctx.clearRect(0, 0, width, height);
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#0b1526');
  bg.addColorStop(1, '#070d18');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // 世界坐标地面网格（z = -70 平面），提供空间参照
  ctx.lineWidth = 1;
  for (let g = -200; g <= 200; g += 40) {
    ctx.strokeStyle = g === 0 ? 'rgba(96,165,250,0.28)' : 'rgba(71,104,150,0.16)';
    ctx.beginPath();
    let a = project([g, -90, -70]);
    ctx.moveTo(a.x, a.y);
    a = project([g, 90, -70]);
    ctx.lineTo(a.x, a.y);
    ctx.stroke();
    ctx.beginPath();
    a = project([-200, g, -70]);
    ctx.moveTo(a.x, a.y);
    a = project([200, g, -70]);
    ctx.lineTo(a.x, a.y);
    ctx.stroke();
  }

  // PCB 六个面按深度（旋转后的平均 Z）排序绘制
  const faces = boardFaces()
    .map((f) => ({ f, depth: f.pts.reduce((s, p) => s + rotateVec(m, p)[2], 0) / f.pts.length }))
    .sort((a, b) => a.depth - b.depth);
  for (const { f } of faces) {
    const pts = f.pts.map(project);
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = f.fill;
    ctx.fill();
    ctx.strokeStyle = f.stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // 顶面装饰：MCU、传感器、排针、丝印
  const decals: Array<{ pts: Vec3[]; fill: string; stroke: string }> = [
    { pts: surfaceRect(-30, -16, 2, 16), fill: '#1f2937', stroke: '#3b4a5f' },
    { pts: surfaceRect(10, -8, 24, 6), fill: '#111827', stroke: '#60a5fa' },
    { pts: surfaceRect(-52, -28, -38, -18), fill: '#b45309', stroke: '#f59e0b' },
    { pts: surfaceRect(34, 18, 52, 30), fill: '#1e3a8a', stroke: '#60a5fa' },
    { pts: surfaceRect(-52, 0, -42, 30), fill: '#0f172a', stroke: '#334155' },
  ];
  // 仅当顶面朝向观察者（法线 Z > 0）时绘制贴片
  const normalZ = m[2][2];
  if (normalZ > 0.02) {
    for (const d of decals) {
      const pts = d.pts.map(project);
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = d.fill;
      ctx.fill();
      ctx.strokeStyle = d.stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const c = project([17, -1, BOARD_T + 0.5]);
    ctx.fillStyle = '#93c5fd';
    ctx.font = '600 9px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('IMU', c.x, c.y + 3);
  }

  // 坐标轴（长度 78），随姿态旋转
  const axes: Array<{ v: Vec3; color: string; label: string }> = [
    { v: [78, 0, 0], color: '#ef4444', label: 'X' },
    { v: [0, 78, 0], color: '#22c55e', label: 'Y' },
    { v: [0, 0, 78], color: '#3b82f6', label: 'Z' },
  ];
  const o = project([0, 0, 0]);
  for (const a of axes) {
    const tip = project(rotateVec(m, a.v));
    ctx.strokeStyle = a.color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
    ctx.fillStyle = a.color;
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 11px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(a.label, tip.x, tip.y - 7);
  }
  // 原点
  ctx.fillStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.arc(o.x, o.y, 2.4, 0, Math.PI * 2);
  ctx.fill();

  // 水印说明
  ctx.fillStyle = 'rgba(148,163,184,0.75)';
  ctx.font = '11px "Segoe UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('3D 姿态模拟 · 拖拽旋转 · 单位 g / °', 12, height - 12);
}
