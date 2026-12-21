import { useMemo, useRef, useState } from 'react';
import {
  Sparkles, Send, Plug, KeyRound, Trash2, AlertTriangle, CheckCircle2, Info, Square, RefreshCw, Cpu,
} from 'lucide-react';
import { useEditor, validateCurrentProject } from '../store/editorStore';
import type { Project } from '../types';
import ModalShell from './ModalShell';
import {
  AI_PRESETS, clearAiConfig, loadAiConfig, saveAiConfig, isAiConfigured,
  chatCompletion, buildProjectGenMessages, buildUserCodeMessages, buildExplainMessages,
  applyAiProjectJson, parseAiUserCode,
  type AiProviderConfig,
} from '../core/ai';

type Tab = 'project' | 'usercode' | 'explain';
type Busy = null | 'test' | 'project' | 'usercode' | 'explain';

function maskKey(key: string): string {
  if (!key) return '（未填写）';
  if (key.length <= 8) return `${key.slice(0, 2)}****`;
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}

export default function AiModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const loadProject = useEditor((s) => s.loadProject);
  const updateUserCode = useEditor((s) => s.updateUserCode);
  const toast = useEditor((s) => s.toast);

  const [cfg, setCfg] = useState<AiProviderConfig>(() => loadAiConfig());
  const [presetId, setPresetId] = useState<string>(() => {
    const c = loadAiConfig();
    return AI_PRESETS.find((p) => p.id !== 'custom' && p.baseUrl === c.baseUrl.replace(/\/+$/, ''))?.id ?? 'custom';
  });
  const [tab, setTab] = useState<Tab>('project');
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<{ level: 'ok' | 'err'; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 工程生成
  const [instruction, setInstruction] = useState('在主页添加一个「运行状态」LED 指示灯（绑定现有布尔变量）和一个停止按钮；保留其它控件不变。');
  const [pendingProject, setPendingProject] = useState<{ project: Project; warnings: string[]; summary: string } | null>(null);
  const [projectErrors, setProjectErrors] = useState<string[]>([]);
  const [rawProjectReply, setRawProjectReply] = useState('');

  // 用户代码
  const [ucInstruction, setUcInstruction] = useState('请根据工程中的事件动作与流程，为所有 call_c 函数生成 ui_user.c / ui_user.h 实现框架；硬件相关部分用 TODO 注释标注，不要虚构不存在的 HAL 库。');
  const [pendingUserCode, setPendingUserCode] = useState<{ c: string; h: string } | null>(null);
  const [ucErrors, setUcErrors] = useState<string[]>([]);
  const [ucTab, setUcTab] = useState<'c' | 'h'>('c');
  const [rawUcReply, setRawUcReply] = useState('');

  // 解释问题
  const [explainText, setExplainText] = useState('');
  const [explainMeta, setExplainMeta] = useState('');

  const issues = useMemo(() => validateCurrentProject(project), [project]);
  const configured = isAiConfigured(cfg);

  const applyPreset = (id: string) => {
    setPresetId(id);
    const p = AI_PRESETS.find((x) => x.id === id);
    if (p && id !== 'custom') setCfg((c) => ({ ...c, baseUrl: p.baseUrl, model: p.model }));
  };

  const persist = (next: AiProviderConfig): AiProviderConfig | null => {
    try {
      const clean = saveAiConfig(next);
      setCfg(clean);
      return clean;
    } catch (err) {
      setNotice({ level: 'err', text: (err as Error).message });
      return null;
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  const run = async (kind: Exclude<Busy, null>, fn: (signal: AbortSignal, active: AiProviderConfig) => Promise<void>) => {
    const active = persist(cfg);
    if (!active) return;
    if (!isAiConfigured(active)) {
      setNotice({ level: 'err', text: '请先填写 Base URL、API Key 与模型名称（配置只保存在本机浏览器，不会写入工程或导出包）。' });
      return;
    }
    setBusy(kind);
    setNotice(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      await fn(ctrl.signal, active);
    } catch (err) {
      setNotice({ level: 'err', text: (err as Error).message || String(err) });
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setBusy(null);
    }
  };

  const testConnection = () => run('test', async (signal, active) => {
    const res = await chatCompletion(active, [
      { role: 'system', content: 'You are a connectivity test. Reply with exactly: OK' },
      { role: 'user', content: 'ping' },
    ], { maxTokens: 16, temperature: 0, timeoutMs: 25000, signal });
    setNotice({ level: 'ok', text: `连接成功：模型 ${res.model ?? active.model} 回复「${res.content.trim().slice(0, 40)}」，耗时 ${res.elapsedMs} ms` });
  });

  const generateProject = () => run('project', async (signal, active) => {
    if (!instruction.trim()) throw new Error('请先填写修改指令');
    setPendingProject(null);
    setProjectErrors([]);
    setRawProjectReply('');
    const res = await chatCompletion(active, buildProjectGenMessages(instruction.trim(), project), { temperature: 0.2, signal });
    setRawProjectReply(res.content);
    const applied = applyAiProjectJson(res.content, project);
    if (!applied.project) {
      setProjectErrors(applied.errors.length ? applied.errors : ['AI 返回内容无法解析为有效工程']);
      setNotice({ level: 'err', text: `AI 已返回内容（耗时 ${res.elapsedMs} ms），但结果未通过工程校验，已拒绝应用。` });
      return;
    }
    setPendingProject({ project: applied.project, warnings: applied.warnings, summary: applied.summary });
    setNotice({ level: 'ok', text: `AI 返回的工程已通过 schema 与校验检查（耗时 ${res.elapsedMs} ms），请确认摘要后点击「应用到当前工程」。` });
  });

  const applyProject = () => {
    if (!pendingProject) return;
    loadProject(pendingProject.project);
    toast(`已应用 AI 修改：${pendingProject.summary}`, 'success');
    setPendingProject(null);
    onClose();
  };

  const generateUserCode = () => run('usercode', async (signal, active) => {
    if (!ucInstruction.trim()) throw new Error('请先填写生成用户代码的指令');
    setPendingUserCode(null);
    setUcErrors([]);
    setRawUcReply('');
    const res = await chatCompletion(active, buildUserCodeMessages(ucInstruction.trim(), project), { temperature: 0.2, signal });
    setRawUcReply(res.content);
    const parsed = parseAiUserCode(res.content);
    if (parsed.errors.length) {
      setUcErrors(parsed.errors);
      setNotice({ level: 'err', text: `AI 已返回内容（耗时 ${res.elapsedMs} ms），但代码未通过基础检查，请查看错误或原始回复。` });
      return;
    }
    setPendingUserCode({ c: parsed.c, h: parsed.h });
    setUcTab('c');
    setNotice({ level: 'ok', text: `已生成 ui_user.c / ui_user.h 草稿（耗时 ${res.elapsedMs} ms），可编辑后点击「写入用户代码」。` });
  });

  const applyUserCode = () => {
    if (!pendingUserCode) return;
    if (!/void\s+ui_user_init\s*\(\s*(void)?\s*\)/.test(pendingUserCode.c)) {
      setUcErrors(['ui_user.c 中缺少 void ui_user_init(void) 定义，无法写入']);
      return;
    }
    updateUserCode({ c: pendingUserCode.c, h: pendingUserCode.h });
    toast('已写入用户代码（导出时原样写入 TouchUI/ui_user.c 与 ui_user.h）', 'success');
    setPendingUserCode(null);
    setUcErrors([]);
  };

  const explainIssues = () => run('explain', async (signal, active) => {
    setExplainText('');
    setExplainMeta('');
    const res = await chatCompletion(active, buildExplainMessages(project), { temperature: 0.2, signal });
    setExplainText(res.content);
    setExplainMeta(`模型 ${res.model ?? active.model} · 耗时 ${res.elapsedMs} ms${res.usage?.total_tokens ? ` · tokens ${res.usage.total_tokens}` : ''}`);
  });

  const busyAny = busy !== null;

  return (
    <ModalShell
      kind="ai"
      title="AI 助手（自带 API Key）"
      sub="接入任意 OpenAI 兼容 Chat Completions 接口：生成/修改工程 JSON、生成 ui_user.c/h、解释工程校验问题；所有网络请求直连你配置的服务"
      icon={<Sparkles size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">
            {configured
              ? <>已配置：{cfg.model} @ {cfg.baseUrl} · Key {maskKey(cfg.apiKey)}（仅保存在本机浏览器）</>
              : '尚未配置 API Key：请填写后再调用 AI 功能'}
          </div>
          <button className="btn" onClick={onClose}>关闭</button>
        </>
      )}
    >
      {/* 配置区 */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px', marginBottom: 12, background: 'var(--bg-panel-2)' }} data-testid="ai-config">
        <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 0, marginBottom: 8 }}>
          <KeyRound size={12} style={{ verticalAlign: -2, marginRight: 4 }} /> 接口配置（localStorage 本地保存，不写入工程 JSON / 导出包）
        </div>
        <div className="grid-2">
          <div className="form-field">
            <label>服务商预设</label>
            <select className="select" value={presetId} onChange={(e) => applyPreset(e.target.value)} data-testid="ai-preset">
              {AI_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>模型名称</label>
            <input className="input" value={cfg.model} onChange={(e) => setCfg({ ...cfg, model: e.target.value })} placeholder="例如 gpt-4o-mini / deepseek-chat" data-testid="ai-model" />
          </div>
          <div className="form-field">
            <label>Base URL（OpenAI 兼容，自动拼接 /chat/completions）</label>
            <input className="input" value={cfg.baseUrl} onChange={(e) => setCfg({ ...cfg, baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" data-testid="ai-base-url" />
          </div>
          <div className="form-field">
            <label>API Key</label>
            <input
              className="input"
              type="password"
              value={cfg.apiKey}
              onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })}
              placeholder="sk-..."
              autoComplete="off"
              data-testid="ai-api-key"
            />
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn sm" onClick={() => { const c = persist(cfg); if (c) setNotice({ level: 'ok', text: '配置已保存到本机浏览器 localStorage' }); }} disabled={busyAny} data-testid="ai-save">
            保存配置
          </button>
          <button className="btn sm" onClick={testConnection} disabled={busyAny} data-testid="ai-test">
            {busy === 'test' ? <RefreshCw size={12} style={{ animation: 'spin 1s linear infinite' }} /> : <Plug size={12} />} 测试连接
          </button>
          <button
            className="btn sm"
            onClick={() => { clearAiConfig(); setCfg({ ...cfg, apiKey: '' }); setNotice({ level: 'ok', text: '已清除本地保存的 API Key' }); }}
            disabled={busyAny}
            data-testid="ai-clear"
          >
            <Trash2 size={12} /> 清除 Key
          </button>
          {busyAny && (
            <button className="btn sm danger" onClick={cancel} data-testid="ai-cancel"><Square size={12} /> 取消请求</button>
          )}
          <span className="hint" style={{ marginLeft: 'auto' }}>
            仅发送到上面配置的 Base URL；浏览器直连，请确认服务端允许跨域（CORS）。若企业内网访问受限，可改用兼容网关地址。
          </span>
        </div>
      </div>

      {notice && (
        <div className={`warn-item ${notice.level === 'ok' ? 'info' : ''}`} style={notice.level === 'err' ? { color: '#fca5a5', background: 'rgba(239,68,68,0.08)', borderColor: 'rgba(239,68,68,0.25)', marginBottom: 10 } : { marginBottom: 10 }} data-testid="ai-notice">
          {notice.level === 'ok' ? <CheckCircle2 size={13} style={{ flex: '0 0 auto', marginTop: 1 }} /> : <AlertTriangle size={13} style={{ flex: '0 0 auto', marginTop: 1 }} />}
          <span>{notice.text}</span>
        </div>
      )}

      <div className="code-tabs" style={{ marginBottom: 10 }}>
        <button className={`btn sm ${tab === 'project' ? 'primary' : ''}`} onClick={() => setTab('project')} data-testid="ai-tab-project">① 生成 / 修改工程</button>
        <button className={`btn sm ${tab === 'usercode' ? 'primary' : ''}`} onClick={() => setTab('usercode')} data-testid="ai-tab-usercode">② 生成用户代码 ui_user.c/h</button>
        <button className={`btn sm ${tab === 'explain' ? 'primary' : ''}`} onClick={() => setTab('explain')} data-testid="ai-tab-explain">③ 解释校验问题</button>
      </div>

      {tab === 'project' && (
        <div className="form-stack">
          <div className="form-field">
            <label>修改指令（用自然语言描述要新增/修改的控件、变量、流程或主题）</label>
            <textarea
              className="textarea"
              style={{ minHeight: 76 }}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="例如：添加一个温度报警页面，包含表格、日历和一个返回按钮；再添加一个定时流程每 2 秒检查温度"
              data-testid="ai-instruction"
            />
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="btn primary" onClick={generateProject} disabled={busyAny} data-testid="ai-generate">
              {busy === 'project' ? <RefreshCw size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <Send size={14} />}
              {busy === 'project' ? 'AI 正在生成工程…' : '发送给 AI 生成工程 JSON'}
            </button>
            <span className="hint">AI 返回的 JSON 会经 normalizeProject + validateProject 校验；有错误会拒绝应用并列出原因。assets 与 userCode 自动保留原值。</span>
          </div>

          {projectErrors.length > 0 && (
            <div className="warn-list" data-testid="ai-project-errors">
              {projectErrors.map((m, i) => (
                <div key={i} className="warn-item"><AlertTriangle size={13} style={{ flex: '0 0 auto', marginTop: 1 }} /><span>{m}</span></div>
              ))}
            </div>
          )}

          {pendingProject && (
            <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }} data-testid="ai-project-result">
              <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 0 }}>待应用结果（已通过校验）</div>
              <div style={{ fontSize: 12.5, color: 'var(--text)', marginBottom: 6 }}>{pendingProject.summary}</div>
              {pendingProject.warnings.length > 0 && (
                <div className="warn-list" style={{ marginTop: 0, marginBottom: 8 }}>
                  {pendingProject.warnings.map((w, i) => (
                    <div key={i} className="warn-item info"><Info size={13} style={{ flex: '0 0 auto', marginTop: 1 }} /><span>{w}</span></div>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn primary" onClick={applyProject} data-testid="ai-apply"><CheckCircle2 size={14} /> 应用到当前工程</button>
                <button className="btn" onClick={() => setPendingProject(null)} data-testid="ai-discard">丢弃结果</button>
              </div>
            </div>
          )}

          {rawProjectReply && (
            <details>
              <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--muted)' }}>查看 AI 原始回复（{rawProjectReply.length} 字符）</summary>
              <textarea className="code-area" style={{ height: 180, marginTop: 6 }} readOnly value={rawProjectReply} spellCheck={false} data-testid="ai-raw-reply" />
            </details>
          )}
        </div>
      )}

      {tab === 'usercode' && (
        <div className="form-stack">
          <div className="form-field">
            <label>用户代码生成指令</label>
            <textarea
              className="textarea"
              style={{ minHeight: 68 }}
              value={ucInstruction}
              onChange={(e) => setUcInstruction(e.target.value)}
              data-testid="ai-usercode-instruction"
            />
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="btn primary" onClick={generateUserCode} disabled={busyAny} data-testid="ai-usercode-generate">
              {busy === 'usercode' ? <RefreshCw size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <Cpu size={14} />}
              {busy === 'usercode' ? 'AI 正在生成用户代码…' : '生成 ui_user.c / ui_user.h 草稿'}
            </button>
            <span className="hint">生成结果不会自动覆盖：你可以先预览/编辑，确认后再写入；写入后仍可在「文件 → 用户 C 代码」继续修改。</span>
          </div>

          {ucErrors.length > 0 && (
            <div className="warn-list" data-testid="ai-usercode-errors">
              {ucErrors.map((m, i) => (
                <div key={i} className="warn-item"><AlertTriangle size={13} style={{ flex: '0 0 auto', marginTop: 1 }} /><span>{m}</span></div>
              ))}
            </div>
          )}

          {pendingUserCode && (
            <div data-testid="ai-usercode-result">
              <div className="code-tabs">
                <button className={`btn sm ${ucTab === 'c' ? 'primary' : ''}`} onClick={() => setUcTab('c')} data-testid="ai-usercode-tab-c">ui_user.c</button>
                <button className={`btn sm ${ucTab === 'h' ? 'primary' : ''}`} onClick={() => setUcTab('h')} data-testid="ai-usercode-tab-h">ui_user.h</button>
                <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8 }}>
                  <button className="btn primary" onClick={applyUserCode} data-testid="ai-usercode-apply"><CheckCircle2 size={14} /> 写入用户代码</button>
                  <button className="btn" onClick={() => setPendingUserCode(null)}>丢弃</button>
                </span>
              </div>
              {ucTab === 'c' ? (
                <textarea
                  className="code-area"
                  style={{ height: 240 }}
                  spellCheck={false}
                  value={pendingUserCode.c}
                  onChange={(e) => setPendingUserCode({ ...pendingUserCode, c: e.target.value })}
                  data-testid="ai-usercode-preview"
                />
              ) : (
                <textarea
                  className="code-area"
                  style={{ height: 240 }}
                  spellCheck={false}
                  value={pendingUserCode.h}
                  onChange={(e) => setPendingUserCode({ ...pendingUserCode, h: e.target.value })}
                  data-testid="ai-usercode-preview"
                />
              )}
            </div>
          )}

          {rawUcReply && (
            <details>
              <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--muted)' }}>查看 AI 原始回复（{rawUcReply.length} 字符）</summary>
              <textarea className="code-area" style={{ height: 160, marginTop: 6 }} readOnly value={rawUcReply} spellCheck={false} />
            </details>
          )}
        </div>
      )}

      {tab === 'explain' && (
        <div className="form-stack">
          <div className="hint">
            当前工程校验：{issues.filter((i) => i.level === 'error').length} 个错误、{issues.filter((i) => i.level === 'warning').length} 条提示。
            点击按钮把工程摘要与校验结果发送给 AI，获取排查解释与修复建议（只生成文本说明，不会修改工程）。
          </div>
          <div>
            <button className="btn primary" onClick={explainIssues} disabled={busyAny} data-testid="ai-explain">
              {busy === 'explain' ? <RefreshCw size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <Sparkles size={14} />}
              {busy === 'explain' ? 'AI 正在分析…' : '让 AI 解释当前工程问题'}
            </button>
          </div>
          {explainText && (
            <div data-testid="ai-explain-result">
              <div className="hint" style={{ marginBottom: 4 }}>{explainMeta}</div>
              <textarea className="code-area" style={{ height: 260, whiteSpace: 'pre-wrap' }} readOnly value={explainText} data-testid="ai-explain-text" />
            </div>
          )}
        </div>
      )}

      <div className="warn-list" style={{ marginTop: 10 }}>
        <div className="warn-item info">
          <span>
            <b>如实说明</b>：AI 功能需要你提供自己的 API Key 并保持网络可达；模型输出质量取决于所选模型与提示词，本工具会强制校验工程结构与引用完整性，
            校验不通过的工程不会应用。<b>API Key 只保存在当前浏览器的 localStorage（键名 touchui.ai.v1）</b>，不会写入 .touchui.json、快照或导出的 LVGL 工程；
            但任何能访问该浏览器配置的人都可以读取它，请在共用电脑上用完及时「清除 Key」。
          </span>
        </div>
      </div>
    </ModalShell>
  );
}
