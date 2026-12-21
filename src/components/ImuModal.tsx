import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  Rotate3d, Play, Pause, RotateCcw, Compass, Activity, Info, MonitorPlay, Crosshair,
} from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { ImuSimConfig } from '../types';
import ModalShell from './ModalShell';
import {
  DEFAULT_IMU_SIM, IMU_CHANNELS, computeImuSample, defaultImuSim, drawImuScene, sanitizeImuSim, stepImuSim,
  type ImuAngles, type ImuSample,
} from '../core/imu';

const CANVAS_W = 520;
const CANVAS_H = 340;
const DEFAULT_ANGLES: ImuAngles = { roll: 18, pitch: -12, yaw: 24 };
const ANGLE_GROUPS: Array<{ title: string; icon: typeof Compass; keys: Array<'roll' | 'pitch' | 'yaw'> }> = [
  { title: '三轴姿态角', icon: Compass, keys: ['roll', 'pitch', 'yaw'] },
];
const ACCEL_KEYS = ['ax', 'ay', 'az'] as const;
const GYRO_KEYS = ['gx', 'gy', 'gz'] as const;

function fmtVal(key: string, v: number): string {
  if (key === 'ax' || key === 'ay' || key === 'az') return v.toFixed(3);
  if (key === 'gx' || key === 'gy' || key === 'gz') return v.toFixed(1);
  return v.toFixed(1);
}

function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export default function ImuModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const updateImuSim = useEditor((s) => s.updateImuSim);
  const toast = useEditor((s) => s.toast);
  const cfg: ImuSimConfig = useMemo(() => sanitizeImuSim(project.imuSim ?? defaultImuSim()), [project.imuSim]);

  const [base, setBase] = useState<ImuAngles>({ ...DEFAULT_ANGLES });
  const [running, setRunning] = useState<boolean>(cfg.mode !== 'manual');
  const [, setFrame] = useState(0);
  const tRef = useRef(0);
  const rafRef = useRef(0);
  const lastNowRef = useRef(0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ x: number; y: number; start: ImuAngles } | null>(null);
  const prevRef = useRef<{ angles: ImuAngles; time: number; init: boolean }>({ angles: { ...DEFAULT_ANGLES }, time: 0, init: false });

  const displayAngles: ImuAngles = cfg.mode === 'manual'
    ? base
    : stepImuSim(cfg.mode, tRef.current, base, cfg.amplitude, cfg.periodMs);

  // 六轴采样：角速度由前后帧差分，加速度为重力在机体轴上的投影
  const nowSec = typeof performance !== 'undefined' ? performance.now() / 1000 : 0;
  let sample: ImuSample;
  if (!prevRef.current.init) {
    sample = computeImuSample(displayAngles, displayAngles, 0.02);
    prevRef.current = { angles: displayAngles, time: nowSec, init: true };
  } else {
    const dt = Math.min(0.2, Math.max(0.001, nowSec - prevRef.current.time));
    sample = computeImuSample(prevRef.current.angles, displayAngles, dt);
  }

  // 动画循环：摆动 / 旋转模式下推进模拟时间
  useEffect(() => {
    if (cfg.mode === 'manual' || !running) return;
    lastNowRef.current = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastNowRef.current) / 1000));
      lastNowRef.current = now;
      tRef.current += dt;
      setFrame((f) => (f + 1) % 1000000);
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [cfg.mode, running]);

  // 每次姿态变化后更新差分基准时间，并绘制 3D 场景
  useEffect(() => {
    prevRef.current = { angles: displayAngles, time: performance.now() / 1000, init: true };
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const pw = Math.round(CANVAS_W * dpr);
    const ph = Math.round(CANVAS_H * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawImuScene(ctx, CANVAS_W, CANVAS_H, displayAngles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  const switchMode = (mode: ImuSimConfig['mode']) => {
    if (mode === cfg.mode) return;
    if (mode === 'manual') {
      setBase({ ...displayAngles });
      setRunning(false);
    } else {
      if (!running || cfg.mode === 'manual') tRef.current = 0;
      setRunning(true);
    }
    updateImuSim({ mode });
  };

  const setAngleManual = (axis: keyof ImuAngles, value: number) => {
    const v = axis === 'pitch' ? Math.max(-89, Math.min(89, value)) : value;
    if (cfg.mode !== 'manual') {
      updateImuSim({ mode: 'manual' });
      setRunning(false);
    }
    setBase((prev) => ({ ...(cfg.mode === 'manual' ? prev : displayAngles), [axis]: v }));
  };

  const onCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const start = { ...displayAngles };
    if (cfg.mode !== 'manual') {
      updateImuSim({ mode: 'manual' });
      setRunning(false);
      setBase(start);
    }
    dragRef.current = { x: e.clientX, y: e.clientY, start };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (e.shiftKey) {
      setBase({ ...d.start, roll: Math.max(-180, Math.min(180, d.start.roll + dy * 0.5)) });
    } else {
      setBase({
        roll: d.start.roll,
        pitch: Math.max(-89, Math.min(89, d.start.pitch + dy * 0.5)),
        yaw: Math.max(-180, Math.min(180, d.start.yaw + dx * 0.5)),
      });
    }
  };

  const onCanvasPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  const resetAll = () => {
    setBase({ ...DEFAULT_ANGLES });
    tRef.current = 0;
    setRunning(false);
    dragRef.current = null;
    updateImuSim({ mode: 'manual', amplitude: DEFAULT_IMU_SIM.amplitude, periodMs: DEFAULT_IMU_SIM.periodMs });
    toast('已重置姿态角与模拟参数（变量映射保留）', 'info');
  };

  const setMapping = (field: keyof ImuSimConfig, variableId: string) => {
    updateImuSim({ [field]: variableId || undefined } as Partial<ImuSimConfig>);
  };

  const gotoPreview = () => {
    onClose();
    useEditor.getState().setMode('preview');
  };

  const channelValue = (key: string): number => {
    if (key === 'roll' || key === 'pitch' || key === 'yaw') return displayAngles[key];
    return sample[key as keyof ImuSample];
  };

  const mappedCount = IMU_CHANNELS.filter((ch) => typeof cfg[ch.configField] === 'string' && cfg[ch.configField]).length;
  const modeLabel = cfg.mode === 'manual' ? '手动姿态' : cfg.mode === 'wobble' ? '正弦摆动' : '匀速旋转';

  const renderChannel = (key: string) => {
    const ch = IMU_CHANNELS.find((c) => c.key === key);
    if (!ch) return null;
    const mapped = typeof cfg[ch.configField] === 'string' && !!cfg[ch.configField];
    return (
      <div key={ch.key} className={`imu-ch ${mapped ? 'mapped' : ''}`} data-testid={`imu-ch-${ch.key}`}>
        <div className="imu-ch-top">
          <span className="imu-ch-label" title={ch.hint}>{ch.label}</span>
          <span className="imu-ch-val" data-testid={`imu-${ch.key}-value`}>{fmtVal(ch.key, channelValue(ch.key))}<small>{ch.unit}</small></span>
        </div>
        <select
          className="select imu-ch-map"
          value={(cfg[ch.configField] as string | undefined) ?? ''}
          title={`${ch.label} → 工程变量（${ch.hint}）`}
          data-testid={`imu-map-${ch.key}`}
          onChange={(e) => setMapping(ch.configField, e.target.value)}
        >
          <option value="">不映射变量</option>
          {project.variables.map((v) => <option key={v.id} value={v.id}>{v.name}（{v.type}）</option>)}
        </select>
      </div>
    );
  };

  return (
    <ModalShell
      kind="imu"
      title="3D 姿态 · 陀螺仪模拟"
      sub="MPU6050 风格 9 通道（姿态角 / 加速度 / 角速度），实时 3D 姿态预览，并可映射到工程变量在运行预览中驱动控件"
      icon={<Rotate3d size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">{modeLabel} · 变量映射 {mappedCount} / 9 · 仅用于仿真与调试，不生成硬件驱动代码（实机请在 ui_user.c 对接真实 IMU）</div>
          <button className="btn" onClick={onClose}>关闭</button>
          <button className="btn primary" onClick={gotoPreview} data-testid="imu-goto-preview"><MonitorPlay size={14} /> 应用并运行预览</button>
        </>
      )}
    >
      <div className="imu-layout">
        <section className="imu-stage">
          <div className="imu-canvas-box">
            <canvas
              ref={canvasRef}
              className="imu-canvas"
              data-testid="imu-canvas"
              onPointerDown={onCanvasPointerDown}
              onPointerMove={onCanvasPointerMove}
              onPointerUp={onCanvasPointerUp}
              onPointerCancel={onCanvasPointerUp}
              title="拖拽旋转：水平 = 航向 Yaw，垂直 = 俯仰 Pitch，按住 Shift = 横滚 Roll"
            />
            <div className="imu-overlay-top">
              <span className={`badge ${cfg.mode === 'manual' ? '' : 'green'}`} data-testid="imu-mode-badge">{modeLabel}{cfg.mode !== 'manual' && !running ? '（已暂停）' : ''}</span>
              <span className="badge">{project.name}</span>
            </div>
            <div className="imu-overlay-hint">拖拽画布旋转姿态（Shift 横滚） · 1 格 = 40 单位</div>
          </div>

          <div className="imu-controls">
            <div className="imu-ctrl-row">
              <label>模拟模式</label>
              <div className="seg" style={{ flex: 1 }}>
                <button className={cfg.mode === 'manual' ? 'active' : ''} onClick={() => switchMode('manual')} data-testid="imu-mode-manual">手动姿态</button>
                <button className={cfg.mode === 'wobble' ? 'active' : ''} onClick={() => switchMode('wobble')} data-testid="imu-mode-wobble">正弦摆动</button>
                <button className={cfg.mode === 'spin' ? 'active' : ''} onClick={() => switchMode('spin')} data-testid="imu-mode-spin">匀速旋转</button>
              </div>
              <button className="btn sm" onClick={() => setRunning((r) => !r)} disabled={cfg.mode === 'manual'} data-testid="imu-toggle-run" title="暂停 / 继续模拟时间">
                {running ? <Pause size={12} /> : <Play size={12} />} {running ? '暂停' : '继续'}
              </button>
              <button className="btn sm" onClick={resetAll} data-testid="imu-reset" title="重置姿态角为默认值并回到手动模式（保留变量映射）"><RotateCcw size={12} /> 重置</button>
            </div>

            {cfg.mode === 'wobble' && (
              <div className="imu-ctrl-row">
                <label>摆动幅度</label>
                <input
                  type="range" min={0} max={90} step={1} value={cfg.amplitude} style={{ flex: 1 }}
                  onChange={(e) => updateImuSim({ amplitude: Number(e.target.value) })}
                  data-testid="imu-amplitude"
                />
                <span className="imu-num">{cfg.amplitude}°</span>
              </div>
            )}
            {cfg.mode !== 'manual' && (
              <div className="imu-ctrl-row">
                <label>周期</label>
                <input
                  type="range" min={400} max={12000} step={100} value={cfg.periodMs} style={{ flex: 1 }}
                  onChange={(e) => updateImuSim({ periodMs: Number(e.target.value) })}
                  data-testid="imu-period"
                />
                <span className="imu-num">{cfg.periodMs} ms</span>
              </div>
            )}

            <div className="imu-angles">
              {(['roll', 'pitch', 'yaw'] as const).map((axis) => {
                const limits = axis === 'pitch' ? { min: -89, max: 89 } : { min: -180, max: 180 };
                return (
                  <div className="imu-angle-row" key={axis}>
                    <label>{axis === 'roll' ? '横滚 Roll' : axis === 'pitch' ? '俯仰 Pitch' : '航向 Yaw'}</label>
                    <input
                      type="range" min={limits.min} max={limits.max} step={1} value={Math.round(displayAngles[axis])}
                      onChange={(e) => setAngleManual(axis, Number(e.target.value))}
                      data-testid={`imu-${axis}-range`}
                    />
                    <div className="num-field" style={{ width: 88, flex: '0 0 auto' }}>
                      <input
                        className="input" type="number" min={limits.min} max={limits.max} step={1}
                        value={Math.round(displayAngles[axis])}
                        onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) setAngleManual(axis, n); }}
                        data-testid={`imu-${axis}-input`}
                      />
                      <span className="unit">°</span>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="hint" style={{ marginTop: 4 }}>
              手动拖动滑块或画布会自动切回「手动姿态」；在「正弦摆动 / 匀速旋转」模式下，预览仿真器会持续把已映射通道写入变量（加速度为重力投影，角速度为前后帧差分）。
            </div>
          </div>
        </section>

        <aside className="imu-side">
          <div className="imu-side-head"><Compass size={13} /> 姿态角 <span className="hint">绕机体轴，单位 °</span></div>
          <div className="imu-ch-grid">{ANGLE_GROUPS.flatMap((g) => g.keys).map(renderChannel)}</div>
          <div className="imu-side-head" style={{ marginTop: 12 }}><Activity size={13} /> 加速度计 <span className="hint">重力分量，单位 g</span></div>
          <div className="imu-ch-grid">{ACCEL_KEYS.map(renderChannel)}</div>
          <div className="imu-side-head" style={{ marginTop: 12 }}><Crosshair size={13} /> 陀螺仪 <span className="hint">角速度，单位 °/s</span></div>
          <div className="imu-ch-grid">{GYRO_KEYS.map(renderChannel)}</div>
          <div className="imu-note">
            <div><Info size={12} style={{ verticalAlign: -2, marginRight: 4 }} /><b>集成说明</b></div>
            <div>· 变量映射保存在工程 <code>imuSim</code> 配置中，随工程保存 / 打开；</div>
            <div>· 进入「运行预览」后，按当前模式推进姿态并把 9 个通道中已映射的通道写入变量（只覆盖 int / float / bool 变量），可在「姿态」调试标签查看 3D 姿态与通道值；</div>
            <div>· 导出的 LVGL 工程不包含 IMU 驱动代码，请在 <code>ui_user.c</code> 中读取真实 MPU6050 / ICM 后写入同名变量。</div>
          </div>
        </aside>
      </div>
    </ModalShell>
  );
}
