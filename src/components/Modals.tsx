import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FilePlus, FolderOpen, Download, RefreshCw, AlertTriangle, Info, CheckCircle2,
  Save, Trash2, RotateCcw, Code2, History, Keyboard, Monitor, Plus, FileJson, Library,
} from 'lucide-react';
import { useEditor, validateCurrentProject } from '../store/editorStore';
import type { ExportFile, ExportResult, Project, ScreenConfig, UserCode } from '../types';
import { createEmptyProject, defaultUserCode, screenDims, SCREEN_PRESETS } from '../core/defaults';
import { createExampleProject } from '../core/example';
import {
  cloneProject, deleteSnapshot, loadRecent, loadSnapshots, pushRecent, saveSnapshot, serializeProject,
  summarizeProject, type ProjectSnapshot, type RecentProject,
} from '../core/projectIO';
import { loadProjectText } from '../core/fileOps';
import { buildExportZip, downloadBlob } from '../core/exportProject';
import { getDesktop } from '../core/desktop';
import { formatBytes } from '../core/codegen/util';
import ModalShell from './ModalShell';
import FlowsModal from './FlowsModal';
import ThemesModal from './ThemesModal';
import CommModal from './CommModal';
import AiModal from './AiModal';
import TemplatesModal from './TemplatesModal';
import ExtensionsModal from './ExtensionsModal';
import SerialModal from './SerialModal';
import ImuModal from './ImuModal';
import { PROJECT_TEMPLATES } from '../core/projectTemplates';

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* ============================== 新建工程 ============================== */
function NewProjectModal({ onClose }: { onClose: () => void }) {
  const newProject = useEditor((s) => s.newProject);
  const openModal = useEditor((s) => s.openModal);
  const toast = useEditor((s) => s.toast);
  const [kind, setKind] = useState<'blank' | 'example'>('blank');
  const [name, setName] = useState('我的触摸屏工程');
  const [preset, setPreset] = useState<'480x272' | '800x480' | 'custom'>('800x480');
  const [width, setWidth] = useState(800);
  const [height, setHeight] = useState(480);
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [recents, setRecents] = useState<RecentProject[]>(() => loadRecent());

  const dims = screenDims({ preset, baseWidth: width, baseHeight: height, orientation, colorFormat: 'RGB565' });

  const onPreset = (p: '480x272' | '800x480' | 'custom') => {
    setPreset(p);
    if (p === '480x272') { setWidth(480); setHeight(272); }
    if (p === '800x480') { setWidth(800); setHeight(480); }
  };

  const create = () => {
    const finalName = name.trim() || '未命名工程';
    if (kind === 'example') {
      const p = createExampleProject();
      p.name = finalName === '我的触摸屏工程' ? p.name : finalName;
      newProject(p);
      toast('已打开内置示例工程：工业电机控制面板', 'success');
    } else {
      const w = Math.max(64, Math.min(4096, Math.round(width) || 800));
      const h = Math.max(64, Math.min(4096, Math.round(height) || 480));
      const p = createEmptyProject(finalName, { preset, baseWidth: w, baseHeight: h, orientation, colorFormat: 'RGB565' });
      newProject(p);
      toast(`已创建空白工程（${dims.width}×${dims.height}，RGB565）`, 'success');
    }
    onClose();
  };

  const openRecent = async (r: RecentProject) => {
    const ok = await loadProjectText(r.json);
    if (ok) onClose();
  };

  return (
    <ModalShell
      kind="newproject"
      title="新建工程"
      sub="选择空白工程或模板，设置屏幕分辨率与方向"
      icon={<FilePlus size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">创建后会自动保存到浏览器本地（自动保存），也可随时导出 .touchui.json</div>
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={create} data-testid="newproject-create">
            {kind === 'example' ? '打开示例工程' : '创建空白工程'}
          </button>
        </>
      )}
    >
      <div className="template-grid" style={{ marginBottom: 16 }}>
        <button className={`template-card ${kind === 'blank' ? 'active' : ''}`} onClick={() => setKind('blank')} data-testid="newproject-blank">
          <div className="template-thumb" style={{ background: 'linear-gradient(135deg,#101b2d,#182a45)' }}>
            <div style={{ width: 92, height: 52, borderRadius: 5, border: '1px solid #3b5374', background: '#0b1422', display: 'grid', placeItems: 'center', color: '#60a5fa' }}>
              <FilePlus size={20} />
            </div>
          </div>
          <div className="t-name">空白工程</div>
          <div className="t-desc">从零开始设计：单个空白页面，自定义分辨率与横竖屏</div>
        </button>
        <button className={`template-card ${kind === 'example' ? 'active' : ''}`} onClick={() => setKind('example')} data-testid="newproject-example">
          <div className="template-thumb" style={{ background: 'linear-gradient(135deg,#0f2233,#12352f)' }}>
            <div style={{ width: 108, height: 62, borderRadius: 5, border: '1px solid #2f5a70', background: '#0a1626', padding: 5, display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div style={{ height: 8, borderRadius: 2, background: '#1e3a5f' }} />
              <div style={{ display: 'flex', gap: 3, flex: 1 }}>
                <div style={{ flex: 1, borderRadius: 2, background: '#14304a' }} />
                <div style={{ width: 20, height: 20, borderRadius: '50%', border: '3px solid #3b82f6', alignSelf: 'center' }} />
                <div style={{ flex: 1, borderRadius: 2, background: '#14304a' }} />
              </div>
              <div style={{ height: 8, borderRadius: 2, background: '#14532d' }} />
            </div>
          </div>
          <div className="t-name">工业电机控制面板（内置示例）</div>
          <div className="t-desc">3 个页面 · 温度/转速仪表/实时曲线 · 启停/报警逻辑 · 11 个变量与触摸事件</div>
        </button>
        <button className="template-card" onClick={() => openModal('templates')} data-testid="newproject-templates">
          <div className="template-thumb" style={{ background: 'linear-gradient(135deg,#131b35,#1f2a4d)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
              <div style={{ display: 'flex', gap: 4 }}>
                <span style={{ flex: 1, height: 9, borderRadius: 3, background: '#1d4ed8' }} />
                <span style={{ flex: 1, height: 9, borderRadius: 3, background: '#14532d' }} />
                <span style={{ flex: 1, height: 9, borderRadius: 3, background: '#78350f' }} />
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <span style={{ flex: 1, borderRadius: 3, background: '#14304a', height: 22 }} />
                <span style={{ width: 26, borderRadius: 3, background: '#0e7490' }} />
                <span style={{ width: 22, borderRadius: 3, background: '#ffffff' }} />
              </div>
            </div>
          </div>
          <div className="t-name">内置模板库（{PROJECT_TEMPLATES.length} 个模板）</div>
          <div className="t-desc">恒温箱 / 变频器 / 充电桩：自动布局、逻辑流程、主题令牌、Modbus 映射与变量回放，点击查看并一键应用</div>
        </button>
      </div>

      <div className="form-stack">
        <div className="form-field">
          <label>工程名称</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：恒温箱控制面板" data-testid="newproject-name" />
        </div>

        {kind === 'blank' ? (
          <>
            <div className="form-field">
              <label>屏幕分辨率预设</label>
              <div className="grid-3">
                {SCREEN_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    className={`template-card ${preset === p.id ? 'active' : ''}`}
                    style={{ padding: '9px 10px' }}
                    onClick={() => onPreset(p.id)}
                    data-testid={`preset-${p.id}`}
                  >
                    <div className="t-name">{p.id === 'custom' ? '自定义分辨率' : p.label.split('（')[0]}</div>
                    <div className="t-desc">{p.id === 'custom' ? '64 ~ 4096 像素' : 'RGB565 · 横向/纵向可选'}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid-2">
              <div className="form-field">
                <label>宽度（基准像素）</label>
                <input
                  className="input" type="number" min={64} max={4096} value={width}
                  disabled={preset !== 'custom'}
                  onChange={(e) => setWidth(Math.max(64, Math.min(4096, Number(e.target.value) || 64)))}
                  data-testid="newproject-width"
                />
              </div>
              <div className="form-field">
                <label>高度（基准像素）</label>
                <input
                  className="input" type="number" min={64} max={4096} value={height}
                  disabled={preset !== 'custom'}
                  onChange={(e) => setHeight(Math.max(64, Math.min(4096, Number(e.target.value) || 64)))}
                  data-testid="newproject-height"
                />
              </div>
            </div>
            <div className="form-field">
              <label>屏幕方向</label>
              <div className="seg" style={{ maxWidth: 320 }}>
                <button className={orientation === 'landscape' ? 'active' : ''} onClick={() => setOrientation('landscape')} data-testid="orientation-landscape">横屏 Landscape</button>
                <button className={orientation === 'portrait' ? 'active' : ''} onClick={() => setOrientation('portrait')} data-testid="orientation-portrait">竖屏 Portrait</button>
              </div>
              <div className="hint" style={{ marginTop: 5 }}>
                实际输出画布：{dims.width} × {dims.height} px · 颜色格式 RGB565（LV_COLOR_DEPTH = 16）。竖屏时宽高互换，代码中的 UI_SCREEN_WIDTH / HEIGHT 自动对应。
              </div>
            </div>
          </>
        ) : (
          <div className="form-field">
            <label>示例内容说明</label>
            <div className="hint" style={{ lineHeight: 1.8, fontSize: 12 }}>
              内置「工业电机控制面板」示例：800×480 横屏，深色工业风 + 蓝色主色。包含 <b>设备总览 / 参数设置 / 设备状态</b> 三个页面，
              文本、按钮、图片、面板、开关、滑动条、进度条、圆形仪表、LED、数值显示、下拉框、复选框、折线图、输入框、数字键盘共 15 类控件。
              事件动作覆盖跳转页面、返回、改文字、改颜色、显隐、设变量、变量加减、调用 C 函数共 8 种；变量带正弦/斜坡/随机模拟数据，
              可在「运行预览」中直接点击启动/停止、拖动调速、修改参数并查看事件日志。
            </div>
          </div>
        )}

        {recents.length > 0 && (
          <div className="form-field">
            <label><FolderOpen size={13} style={{ verticalAlign: -2, marginRight: 4 }} />最近保存的工程（本地记录）</label>
            <div className="table-scroll">
              <table className="data-table">
                <tbody>
                  {recents.map((r, i) => (
                    <tr key={`${r.name}-${i}`}>
                      <td style={{ color: 'var(--text)' }}>{r.name}</td>
                      <td>{fmtTime(r.savedAt)}</td>
                      <td style={{ textAlign: 'right', width: 80 }}>
                        <button className="btn sm" onClick={() => void openRecent(r)} data-testid={`recent-open-${i}`}>打开</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

/* ============================== 屏幕设置 ============================== */
function ScreenModal({ onClose }: { onClose: () => void }) {
  const screen = useEditor((s) => s.project.screen);
  const updateScreen = useEditor((s) => s.updateScreen);
  const toast = useEditor((s) => s.toast);
  const [local, setLocal] = useState<ScreenConfig>({ ...screen });
  const dims = screenDims(local);

  const apply = () => {
    updateScreen(local);
    toast(`屏幕已设置为 ${dims.width}×${dims.height} RGB565`, 'success');
    onClose();
  };

  return (
    <ModalShell
      kind="screen"
      title="屏幕与输出设置"
      sub="分辨率、方向与颜色格式（生成代码中的 UI_SCREEN_WIDTH / UI_SCREEN_HEIGHT）"
      icon={<Monitor size={17} />}
      size="narrow"
      onClose={onClose}
      footer={(
        <>
          <div className="left">缩小分辨率时，超出屏幕的控件会被裁剪/移动回屏幕内</div>
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={apply} data-testid="screen-apply">应用设置</button>
        </>
      )}
    >
      <div className="form-stack">
        <div className="form-field">
          <label>分辨率预设</label>
          <div className="seg">
            {SCREEN_PRESETS.map((p) => (
              <button
                key={p.id}
                className={(p.id === 'custom' ? local.preset === 'custom' : local.preset === p.id) ? 'active' : ''}
                onClick={() => {
                  if (p.id === 'custom') setLocal({ ...local, preset: 'custom' });
                  else setLocal({ ...local, preset: p.id, baseWidth: p.id === '480x272' ? 480 : 800, baseHeight: p.id === '480x272' ? 272 : 480 });
                }}
                data-testid={`screen-preset-${p.id}`}
              >
                {p.id === 'custom' ? '自定义' : p.id}
              </button>
            ))}
          </div>
        </div>
        <div className="grid-2">
          <div className="form-field">
            <label>宽度（基准像素，64 ~ 4096）</label>
            <input
              className="input" type="number" min={64} max={4096} value={local.baseWidth}
              disabled={local.preset !== 'custom'}
              onChange={(e) => setLocal({ ...local, baseWidth: Math.max(64, Math.min(4096, Number(e.target.value) || 64)) })}
            />
          </div>
          <div className="form-field">
            <label>高度（基准像素，64 ~ 4096）</label>
            <input
              className="input" type="number" min={64} max={4096} value={local.baseHeight}
              disabled={local.preset !== 'custom'}
              onChange={(e) => setLocal({ ...local, baseHeight: Math.max(64, Math.min(4096, Number(e.target.value) || 64)) })}
            />
          </div>
        </div>
        <div className="form-field">
          <label>屏幕方向</label>
          <div className="seg">
            <button className={local.orientation === 'landscape' ? 'active' : ''} onClick={() => setLocal({ ...local, orientation: 'landscape' })}>横屏 Landscape</button>
            <button className={local.orientation === 'portrait' ? 'active' : ''} onClick={() => setLocal({ ...local, orientation: 'portrait' })}>竖屏 Portrait</button>
          </div>
        </div>
        <div className="form-field">
          <label>颜色格式（LVGL 8.3）</label>
          <input className="input" value="RGB565（LV_COLOR_DEPTH = 16，每像素 2 字节）" disabled />
          <div className="hint" style={{ marginTop: 5 }}>
            当前实际画布：<b>{dims.width} × {dims.height}</b> px；单帧显存 {formatBytes(dims.width * dims.height * 2)}（RGB565 无额外 alpha）。
            如需 RGB888 需在 lv_conf.h 中改为 LV_COLOR_DEPTH 32 并重新生成图片资源（当前版本仅生成 RGB565）。
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

/* ============================== 导出代码 ============================== */
interface TreeNode {
  dirs: Map<string, TreeNode>;
  files: { name: string; size: number }[];
}

function makeTree(files: ExportFile[]): TreeNode {
  const root: TreeNode = { dirs: new Map(), files: [] };
  const enc = new TextEncoder();
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    if (!parts.length) continue;
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      let next = node.dirs.get(parts[i]);
      if (!next) { next = { dirs: new Map(), files: [] }; node.dirs.set(parts[i], next); }
      node = next;
    }
    const size = typeof f.content === 'string' ? enc.encode(f.content).length : f.content.length;
    node.files.push({ name: parts[parts.length - 1], size });
  }
  return root;
}

function renderTree(node: TreeNode, prefix = ''): string[] {
  const lines: string[] = [];
  const dirs = [...node.dirs.keys()].sort((a, b) => a.localeCompare(b));
  const files = [...node.files].sort((a, b) => a.name.localeCompare(b.name));
  dirs.forEach((d, i) => {
    const isLast = i === dirs.length - 1 && files.length === 0;
    lines.push(`${prefix}${isLast ? '└── ' : '├── '}${d}/`);
    lines.push(...renderTree(node.dirs.get(d)!, prefix + (isLast ? '    ' : '│   ')));
  });
  files.forEach((f, i) => {
    const isLast = i === files.length - 1;
    lines.push(`${prefix}${isLast ? '└── ' : '├── '}${f.name}  (${formatBytes(f.size)})`);
  });
  return lines;
}

function isTextFile(f: ExportFile): boolean {
  if (typeof f.content !== 'string') return false;
  return /\.(c|h|md|txt|json|example)$/i.test(f.path) || f.path.endsWith('lv_conf.example.h');
}

function ExportModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const toast = useEditor((s) => s.toast);
  const [status, setStatus] = useState<'running' | 'done' | 'error'>('running');
  const [progress, setProgress] = useState<{ message: string; percent: number }>({ message: '准备导出…', percent: 0 });
  const [result, setResult] = useState<ExportResult | null>(null);
  const [zip, setZip] = useState<{ blob: Blob; fileName: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string>('TouchUI/ui.c');
  const runSeq = useRef(0);
  const [downloaded, setDownloaded] = useState(false);

  const run = async () => {
    const seq = ++runSeq.current;
    setStatus('running');
    setResult(null);
    setZip(null);
    setError(null);
    setDownloaded(false);
    setProgress({ message: '准备导出…', percent: 2 });
    try {
      const res = await buildExportZip(project, {
        onProgress: (message, percent) => {
          if (seq === runSeq.current) setProgress({ message, percent: percent ?? 0 });
        },
      });
      if (seq !== runSeq.current) return;
      setResult(res.result);
      setZip({ blob: res.blob, fileName: res.fileName });
      setProgress({ message: '导出完成', percent: 100 });
      setStatus('done');
      const firstText = res.result.files.find((f) => f.path === 'TouchUI/ui.c' && isTextFile(f)) ?? res.result.files.find(isTextFile);
      if (firstText) setSelectedPath(firstText.path);
    } catch (err) {
      if (seq !== runSeq.current) return;
      setError((err as Error).message || String(err));
      setStatus('error');
    }
  };

  useEffect(() => {
    void run();
    return () => { runSeq.current++; };
    // 仅在打开弹窗时自动执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const issues = useMemo(() => validateCurrentProject(project), [project]);
  const treeText = useMemo(() => {
    if (!result) return '';
    return renderTree(makeTree(result.files)).join('\n');
  }, [result]);
  const textFiles = useMemo(() => (result ? result.files.filter(isTextFile) : []), [result]);
  const selectedFile = useMemo(() => result?.files.find((f) => f.path === selectedPath) ?? null, [result, selectedPath]);
  const previewText = useMemo(() => {
    if (!selectedFile) return '';
    if (typeof selectedFile.content !== 'string') return `二进制文件：${selectedFile.content.length} 字节`;
    return selectedFile.content.length > 160000 ? `${selectedFile.content.slice(0, 160000)}\n\n…（内容过长，仅预览前 160000 字符）` : selectedFile.content;
  }, [selectedFile]);

  const doDownload = async () => {
    if (!zip) return;
    const desktop = getDesktop();
    if (desktop) {
      try {
        const data = await zip.blob.arrayBuffer();
        const res = await desktop.saveExportZip(data, zip.fileName);
        if (res.canceled) return;
        if (res.error) { toast(`保存导出 ZIP 失败：${res.error}`, 'error'); return; }
        pushRecent(project);
        setDownloaded(true);
        toast(`已保存导出 ZIP：${res.filePath ?? zip.fileName}（${formatBytes(zip.blob.size)}）`, 'success');
      } catch (err) {
        toast(`保存导出 ZIP 失败：${(err as Error).message}`, 'error');
      }
      return;
    }
    downloadBlob(zip.blob, zip.fileName);
    pushRecent(project);
    setDownloaded(true);
    toast(`已生成并下载：${zip.fileName}（${formatBytes(zip.blob.size)}）`, 'success');
  };

  const stats = result?.stats;

  return (
    <ModalShell
      kind="export"
      title="导出 LVGL 8.3 C 代码工程"
      sub={`${project.name} · ${screenDims(project.screen).width}×${screenDims(project.screen).height} · 输出 ZIP 解压后得到 TouchUI/ 目录`}
      icon={<Download size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">
            {status === 'done' && zip ? `${zip.fileName} · ${formatBytes(zip.blob.size)} · 使用 LVGL 8.3.11 验证编译（见项目测试报告）` : status === 'running' ? '正在转换资源并生成 C 代码，请稍候…' : '生成失败，请查看错误信息'}
          </div>
          <button className="btn" onClick={onClose}>关闭</button>
          <button className="btn" onClick={() => void run()} disabled={status === 'running'} data-testid="export-regenerate"><RefreshCw size={14} /> 重新生成</button>
          <button className="btn primary" onClick={() => void doDownload()} disabled={status !== 'done' || !zip} data-testid="export-download"><Download size={14} /> {downloaded ? '再次下载 ZIP' : '下载 ZIP'}</button>
        </>
      )}
    >
      {status === 'running' && (
        <div style={{ padding: '10px 2px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
            <RefreshCw size={14} style={{ animation: 'spin 1s linear infinite' }} />
            {progress.message}
            <span style={{ marginLeft: 'auto', color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>{Math.round(progress.percent)}%</span>
          </div>
          <div className="progress-track"><div className="progress-bar" style={{ width: `${Math.max(3, progress.percent)}%` }} /></div>
          <div className="hint" style={{ marginTop: 8 }}>正在浏览器内使用 Canvas 把图片转换为 RGB565 与把 TTF/OTF 字形光栅化为 LVGL 4bpp 位图字体（子集仅包含本工程用到的字符与 ASCII 可见字符）。</div>
        </div>
      )}

      {status === 'error' && (
        <div className="warn-item" style={{ color: '#fca5a5', background: 'rgba(239,68,68,0.08)', borderColor: 'rgba(239,68,68,0.25)' }}>
          <AlertTriangle size={15} /> 导出失败：{error}
        </div>
      )}

      {status === 'done' && result && stats && (
        <>
          <div className="stat-grid" data-testid="export-stats">
            <div className="stat-card"><div className="k">控件 / 页面 / 事件</div><div className="v">{stats.widgetCount}<small>控件</small> · {stats.pageCount}<small>页</small> · {stats.eventCount}<small>事件</small></div></div>
            <div className="stat-card"><div className="k">变量 / 字体 / 图片</div><div className="v">{stats.variableCount}<small>变量</small> · {stats.fontCount}<small>字体</small> · {stats.imageCount}<small>图片</small></div></div>
            <div className="stat-card"><div className="k">C 源码文本</div><div className="v">{formatBytes(stats.sourceBytes)}</div></div>
            <div className="stat-card"><div className="k">图片数据（RGB565）</div><div className="v">{formatBytes(stats.imageBytes)}</div></div>
            <div className="stat-card"><div className="k">字体位图（Flash）</div><div className="v">{formatBytes(stats.fontBytes)}</div></div>
            <div className="stat-card"><div className="k">全部源码文件</div><div className="v">{result.files.length}<small>个</small> · {formatBytes(stats.totalBytes)}</div></div>
            <div className="stat-card"><div className="k">预计 Flash 占用（资源+源码）</div><div className="v">{formatBytes(stats.flashEstimate)}</div></div>
            <div className="stat-card"><div className="k">预计 RAM 占用（静态/堆）</div><div className="v">{formatBytes(stats.ramEstimate)}</div></div>
            <div className="stat-card"><div className="k">ZIP 压缩包</div><div className="v">{formatBytes(zip?.blob.size ?? 0)}</div></div>
          </div>
          <div className="export-result" data-testid="export-success">
            <CheckCircle2 size={16} /> 代码与资源已生成完毕，点击右下角「下载 ZIP」保存完整工程。
            <span style={{ color: 'var(--muted)', marginLeft: 4 }}>（不含 LVGL 源码本身，生成目录通过相对路径引用 lvgl/lvgl.h 与 lv_conf.h）</span>
          </div>

          <div className="export-grid" style={{ marginTop: 14 }}>
            <div>
              <div className="pv-section-title" style={{ color: 'var(--muted)' }}>输出目录结构 <span>{result.files.length} 个文件</span></div>
              <div className="file-tree" data-testid="export-tree">{treeText}</div>
            </div>
            <div>
              <div className="pv-section-title" style={{ color: 'var(--muted)' }}>文件内容预览</div>
              <select
                className="select"
                style={{ marginBottom: 6 }}
                value={textFiles.some((f) => f.path === selectedPath) ? selectedPath : (textFiles[0]?.path ?? '')}
                onChange={(e) => setSelectedPath(e.target.value)}
                data-testid="export-file-select"
              >
                {textFiles.map((f) => <option key={f.path} value={f.path}>{f.path}</option>)}
              </select>
              <textarea className="code-area" style={{ height: 250, whiteSpace: 'pre' }} readOnly value={previewText} spellCheck={false} data-testid="export-file-preview" />
            </div>
          </div>

          {(issues.length > 0 || result.warnings.length > 0) && (
            <div className="warn-list" data-testid="export-warnings">
              {issues.map((it, i) => (
                <div key={`issue-${i}`} className={`warn-item ${it.level === 'error' ? '' : 'info'}`}>
                  <AlertTriangle size={13} style={{ flex: '0 0 auto', marginTop: 1 }} />
                  <span>{it.level === 'error' ? '工程校验错误：' : '工程校验提示：'}{it.message}</span>
                </div>
              ))}
              {result.warnings.map((w, i) => (
                <div key={`warn-${i}`} className={`warn-item ${w.level === 'info' ? 'info' : ''}`}>
                  <AlertTriangle size={13} style={{ flex: '0 0 auto', marginTop: 1 }} />
                  <span>{w.message}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </ModalShell>
  );
}

/* ============================== 版本快照 ============================== */
function VersionsModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const loadProject = useEditor((s) => s.loadProject);
  const toast = useEditor((s) => s.toast);
  const [snaps, setSnaps] = useState<ProjectSnapshot[]>(() => loadSnapshots());
  const [snapName, setSnapName] = useState(`${project.name} 快照`);
  const [note, setNote] = useState('');

  const cur = summarizeProject(project);

  const create = () => {
    try {
      const snap: ProjectSnapshot = {
        id: `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: snapName.trim() || `${project.name} 快照`,
        note: note.trim(),
        createdAt: new Date().toISOString(),
        project: cloneProject(project),
      };
      setSnaps(saveSnapshot(snap));
      setNote('');
      toast(`已创建版本快照「${snap.name}」`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const restore = (s: ProjectSnapshot) => {
    loadProject(cloneProject(s.project));
    toast(`已恢复版本「${s.name}」`, 'success');
    onClose();
  };

  const remove = (s: ProjectSnapshot) => {
    try {
      setSnaps(deleteSnapshot(s.id));
      toast(`已删除快照「${s.name}」`, 'info');
    } catch {
      toast('删除快照失败：本地存储不可用', 'error');
    }
  };

  const exportSnap = (s: ProjectSnapshot) => {
    const json = serializeProject(s.project);
    downloadBlob(new Blob([json], { type: 'application/json;charset=utf-8' }), `${s.name.replace(/[\\/:*?"<>|]/g, '_')}.touchui.json`);
    toast(`已导出快照文件：${s.name}`, 'success');
  };

  return (
    <ModalShell
      kind="versions"
      title="版本快照"
      sub="快照保存在浏览器本地（最多 12 个，每个包含完整工程副本）；恢复前建议先保存当前工程"
      icon={<History size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">当前工程：{cur.pages} 页 · {cur.widgets} 控件 · {cur.variables} 变量</div>
          <button className="btn" onClick={onClose}>关闭</button>
        </>
      )}
    >
      <div className="form-stack" style={{ marginBottom: 14 }}>
        <div className="grid-2">
          <div className="form-field">
            <label>快照名称</label>
            <input className="input" value={snapName} onChange={(e) => setSnapName(e.target.value)} data-testid="snap-name" />
          </div>
          <div className="form-field">
            <label>备注（可选）</label>
            <div className="field-inline">
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：完成主页面布局" data-testid="snap-note" />
              <button className="btn primary" onClick={create} data-testid="snap-create"><Plus size={14} /> 创建快照</button>
            </div>
          </div>
        </div>
      </div>

      {snaps.length === 0 ? (
        <div className="empty-state">暂无历史快照。点击「创建快照」保存当前工程状态，之后可一键恢复或导出为 .touchui.json。</div>
      ) : (
        <div className="table-scroll">
          <table className="data-table" data-testid="snap-table">
            <thead>
              <tr><th>名称</th><th>创建时间</th><th>内容</th><th>备注</th><th style={{ textAlign: 'right' }}>操作</th></tr>
            </thead>
            <tbody>
              {snaps.map((s) => {
                const sum = summarizeProject(s.project);
                return (
                  <tr key={s.id} data-testid={`snap-row-${s.id}`}>
                    <td style={{ color: 'var(--text)', fontWeight: 600 }}>{s.name}</td>
                    <td>{fmtTime(s.createdAt)}</td>
                    <td>{sum.pages} 页 / {sum.widgets} 控件 / {sum.variables} 变量</td>
                    <td style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={s.note}>{s.note || '-'}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn sm" onClick={() => restore(s)} title="恢复此快照（替换当前工程）" data-testid={`snap-restore-${s.id}`}><RotateCcw size={12} /> 恢复</button>
                      <button className="btn sm" style={{ marginLeft: 4 }} onClick={() => exportSnap(s)} title="导出此快照为工程文件"><FileJson size={12} /></button>
                      <button className="btn sm danger" style={{ marginLeft: 4 }} onClick={() => remove(s)} title="删除此快照" data-testid={`snap-delete-${s.id}`}><Trash2 size={12} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="hint" style={{ marginTop: 10 }}>
        说明：版本快照是手动保存的整工程检查点；此外编辑器还会在每次修改后 350ms 自动保存「当前工作状态」到本地存储，刷新页面会自动恢复。
      </div>
    </ModalShell>
  );
}

/* ============================== 用户代码 ============================== */
function UserCodeModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const updateUserCode = useEditor((s) => s.updateUserCode);
  const toast = useEditor((s) => s.toast);
  const [draft, setDraft] = useState<UserCode>(() => ({ ...project.userCode }));
  const [tab, setTab] = useState<'c' | 'h'>('c');

  const save = () => {
    if (!/void\s+ui_user_init\s*\(\s*(void)?\s*\)/.test(draft.c)) {
      toast('ui_user.c 中缺少 void ui_user_init(void) 定义：生成的 ui.c 会在 ui_init() 中调用它，缺少会导致链接失败', 'error');
      return;
    }
    updateUserCode({ c: draft.c, h: draft.h });
    toast('已保存用户代码（导出时会原样写入 TouchUI/ui_user.c 与 ui_user.h）', 'success');
  };

  const reset = () => {
    const def = defaultUserCode(project.name);
    setDraft(def);
    toast('已填入默认用户代码模板（点击保存后生效）', 'info');
  };

  return (
    <ModalShell
      kind="usercode"
      title="用户 C 代码（受保护文件）"
      sub="这两个文件属于你的硬件逻辑，TouchUI Studio 每次导出都会原样写入，不会覆盖或改写"
      icon={<Code2 size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">修改后请点击「保存用户代码」；导出时自动写入 TouchUI/ui_user.c / ui_user.h</div>
          <button className="btn" onClick={reset}>恢复默认模板</button>
          <button className="btn" onClick={onClose}>关闭</button>
          <button className="btn primary" onClick={save} data-testid="usercode-save"><Save size={14} /> 保存用户代码</button>
        </>
      )}
    >
      <div className="code-tabs">
        <button className={`btn sm ${tab === 'c' ? 'primary' : ''}`} onClick={() => setTab('c')} data-testid="usercode-tab-c">ui_user.c</button>
        <button className={`btn sm ${tab === 'h' ? 'primary' : ''}`} onClick={() => setTab('h')} data-testid="usercode-tab-h">ui_user.h</button>
      </div>
      {tab === 'c' ? (
        <textarea
          className="code-area"
          spellCheck={false}
          value={draft.c}
          onChange={(e) => setDraft({ ...draft, c: e.target.value })}
          data-testid="usercode-textarea"
        />
      ) : (
        <textarea
          className="code-area"
          spellCheck={false}
          value={draft.h}
          onChange={(e) => setDraft({ ...draft, h: e.target.value })}
          data-testid="usercode-textarea"
        />
      )}
      <div className="warn-list">
        <div className="warn-item info">
          <Info size={14} style={{ flex: '0 0 auto', marginTop: 1 }} />
          <span>
            <b>函数如何对应？</b> 在控件的「触摸事件 → 添加动作 → 调用 C 函数」中填写函数名（如 <code>Motor_Start</code>），生成器会在 <code>ui_user.h</code> 中声明该函数，
            并在 <code>ui_events.c</code> 中直接调用。你可以在 <code>ui_user.c</code> 中实现它并 <code>#include "ui_user.h"</code>。
            GCC 工具链下还会生成 <code>ui_user_weak.c</code> 为未实现的函数提供 <code>__attribute__((weak))</code> 桩，因此示例工程即使暂未实现 <code>Motor_Start()</code> 也能链接通过；
            Keil AC6 / IAR 等不支持 GNU weak 属性的工具链请在 <code>ui_user.c</code> 中补齐这些函数实现，或从导出中移除 <code>ui_user_weak.c</code>。
          </span>
        </div>
        <div className="warn-item info">
          <Info size={14} style={{ flex: '0 0 auto', marginTop: 1 }} />
          <span>
            <b>不要重定义生成器保留符号</b>：<code>ui_*</code> 前缀的函数（如 <code>ui_init</code>、<code>ui_nav_to_page</code>、<code>ui_bindings_sync</code>）由生成器维护；
            用户函数建议使用自己的命名（如 <code>Motor_Start</code>、<code>Params_Save</code>）。模拟器不会执行这里的 C 代码，只记录「调用 C 函数 xxx()」日志。
          </span>
        </div>
      </div>
    </ModalShell>
  );
}

/* ============================== 快捷键 ============================== */
const SHORTCUTS: Array<{ group: string; items: Array<[string, string]> }> = [
  {
    group: '文件与工程',
    items: [
      ['Ctrl + N', '新建工程（空白 / 示例）'],
      ['Ctrl + O', '打开工程文件（.touchui.json）'],
      ['Ctrl + S', '保存工程（下载 JSON 文件）'],
      ['Ctrl + Shift + S', '另存为工程副本'],
      ['Ctrl + E', '导出 LVGL 8.3 C 代码'],
      ['F5', '进入 / 退出运行预览（仿真）'],
    ],
  },
  {
    group: '编辑',
    items: [
      ['Ctrl + Z', '撤销'],
      ['Ctrl + Shift + Z / Ctrl + Y', '重做'],
      ['Ctrl + C / X / V', '复制 / 剪切 / 粘贴控件'],
      ['Ctrl + D', '原地复制选中控件（副本）'],
      ['Delete / Backspace', '删除选中控件（锁定控件跳过）'],
      ['Ctrl + A', '全选当前页面未锁定控件'],
      ['方向键 / Shift + 方向键', '移动选中控件 1px / 8px'],
      ['Esc', '取消选择 / 关闭弹窗 / 退出预览'],
    ],
  },
  {
    group: '画布与视图',
    items: [
      ['空格 + 拖拽 / 鼠标中键', '平移画布'],
      ['滚轮', '上下平移画布'],
      ['Ctrl + 滚轮', '以光标为中心缩放'],
      ['Ctrl + 0', '适应画布'],
      ['Ctrl + 1', '实际像素 100%'],
      ['Ctrl + = / Ctrl + -', '放大 / 缩小'],
      ['Ctrl + G', '显示 / 隐藏网格'],
      ['Ctrl + Shift + G', '网格吸附 / 智能参考线开关'],
      ['Shift / Ctrl + 点击', '加选 / 减选控件'],
    ],
  },
];

function ShortcutsModal({ onClose }: { onClose: () => void }) {
  return (
    <ModalShell
      kind="shortcuts"
      title="快捷键说明"
      sub="编辑器中实际生效的键盘与鼠标操作"
      icon={<Keyboard size={17} />}
      onClose={onClose}
      footer={<><div className="left" /><button className="btn primary" onClick={onClose}>知道了</button></>}
    >
      <div className="form-stack">
        {SHORTCUTS.map((g) => (
          <div key={g.group}>
            <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 0 }}>{g.group}</div>
            <table className="data-table">
              <tbody>
                {g.items.map(([keys, desc]) => (
                  <tr key={keys}>
                    <td style={{ width: 230 }}>{keys.split(' / ').map((k) => <kbd key={k} style={{ marginRight: 4 }}>{k}</kbd>)}</td>
                    <td>{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </ModalShell>
  );
}

/* ============================== 关于 ============================== */
function AboutModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const sum = summarizeProject(project);
  return (
    <ModalShell
      kind="about"
      title="关于 TouchUI Studio"
      sub="嵌入式触摸屏可视化 UI 设计与 LVGL 8.3 代码生成平台 · v1.3.0"
      icon={<Info size={17} />}
      onClose={onClose}
      footer={<><div className="left">目标硬件示例：STM32 + 4.3 寸 TFTLCD（800×480 / 480×272，RGB565）</div><button className="btn primary" onClick={onClose}>关闭</button></>}
    >
      <div className="form-stack" style={{ fontSize: 12.5, lineHeight: 1.8, color: 'var(--text-2)' }}>
        <div>
          <b style={{ color: 'var(--text)' }}>TouchUI Studio</b> 是一个运行在浏览器 / Windows 桌面（Electron）中的可视化嵌入式 HMI 设计工具：
          在画布上拖拽布局 22 类控件（含多级菜单、矢量图形、表格、日历、二维码、滚轮、列表），像搭积木一样配置变量绑定、触摸事件与逻辑流程，
          使用设计令牌主题与 Flex / Grid 自动布局，在实时仿真器中验证交互、CSV / 表达式数据回放与流程执行，
          最后一键导出可在 LVGL 8.3 上编译运行的 C 语言工程（含 Modbus RTU/TCP 帧编解码模块）。
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <tbody>
              <tr><td style={{ width: 150 }}>当前工程</td><td>{project.name}（{sum.pages} 页 · {sum.widgets} 控件 · {sum.variables} 变量 · {sum.assets} 素材）</td></tr>
              <tr><td>前端技术栈</td><td>React 18 · TypeScript 5.7 · Vite 6 · Konva / react-konva · Zustand · Immer · Zod · JSZip · opentype.js · qrcode-generator</td></tr>
              <tr><td>目标 GUI 库</td><td>LVGL 8.3（项目内置真实源码 vendor/lvgl-8.3.11 用于编译验证）</td></tr>
              <tr><td>代码生成</td><td>ui.c / ui.h / ui_theme.h / ui_events.* / ui_variables.* / ui_flows.* / ui_replay.* / ui_comm.* / ui_user.* / screens/* / images/* / fonts/* / port/* / README.md</td></tr>
              <tr><td>仿真器</td><td>浏览器内事件驱动运行时：页面切换、变量双向绑定、8 种动作、模拟传感器与 CSV/表达式回放、逻辑流程、流程与通信调试面板、事件日志</td></tr>
              <tr><td>AI 助手</td><td>自带 API Key 接入 OpenAI 兼容接口（Key 仅保存在本机浏览器 localStorage，不写入工程与导出包）</td></tr>
            </tbody>
          </table>
        </div>
        <div className="warn-list" style={{ marginTop: 0 }}>
          <div className="warn-item info">
            <Info size={14} style={{ flex: '0 0 auto', marginTop: 1 }} />
            <span>
              <b>能力边界（如实说明）</b>：导出的 C 代码已在 PC 上用真实 LVGL 8.3.11 源码编译验证，并用 ARM GCC 交叉编译验证；
              但 LCD 驱动、触摸读取、Flash 下载、通信硬件驱动与真实 MCU 时序需要你在目标板上按 port/ 模板与 README 移植后实机验证。
              LVGL 9.x、SQLite 持久化、插件市场 / 在线模板市场、代码签名未在本版本实现；AI 助手需要自备可用的 API Key。
            </span>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

/* ============================== 弹窗宿主 ============================== */
export default function ModalHost() {
  const modal = useEditor((s) => s.modal);
  const closeModal = useEditor((s) => s.closeModal);
  if (!modal) return null;
  switch (modal) {
    case 'newproject': return <NewProjectModal onClose={closeModal} />;
    case 'screen': return <ScreenModal onClose={closeModal} />;
    case 'export': return <ExportModal onClose={closeModal} />;
    case 'versions': return <VersionsModal onClose={closeModal} />;
    case 'usercode': return <UserCodeModal onClose={closeModal} />;
    case 'shortcuts': return <ShortcutsModal onClose={closeModal} />;
    case 'about': return <AboutModal onClose={closeModal} />;
    case 'flows': return <FlowsModal onClose={closeModal} />;
    case 'themes': return <ThemesModal onClose={closeModal} />;
    case 'comm': return <CommModal onClose={closeModal} />;
    case 'ai': return <AiModal onClose={closeModal} />;
    case 'templates': return <TemplatesModal onClose={closeModal} />;
    case 'extensions': return <ExtensionsModal onClose={closeModal} />;
    case 'serial': return <SerialModal onClose={closeModal} />;
    case 'imu': return <ImuModal onClose={closeModal} />;
    default: return null;
  }
}
