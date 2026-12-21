import { useEffect, useState } from 'react';
import { Palette, Plus, Trash2 } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import ModalShell from './ModalShell';
import { TOKEN_DEFS, getActiveTheme } from '../core/theme';

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function TokenRow({ token, label, desc, hex, onChange }: {
  token: string;
  label: string;
  desc: string;
  hex: string;
  onChange: (hex: string) => void;
}) {
  const [draft, setDraft] = useState(hex);
  useEffect(() => { setDraft(hex); }, [hex]);
  const commit = () => {
    const v = draft.trim();
    if (HEX_RE.test(v)) { if (v.toLowerCase() !== hex.toLowerCase()) onChange(v.toLowerCase()); }
    else setDraft(hex);
  };
  return (
    <div className="grid-2" style={{ alignItems: 'center', gap: 10, marginBottom: 8 }} data-testid={`theme-row-${token}`}>
      <div>
        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text)' }}>
          {label} <code style={{ fontSize: 11, color: 'var(--muted)', marginLeft: 4 }}>@{token}</code>
        </div>
        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 1 }}>{desc}</div>
      </div>
      <div className="field-inline">
        <input
          type="color"
          value={HEX_RE.test(hex) ? hex : '#64748b'}
          onChange={(e) => onChange(e.target.value.toLowerCase())}
          style={{ width: 38, height: 30, padding: 0, border: '1px solid var(--border)', borderRadius: 6, background: 'transparent', cursor: 'pointer' }}
          title={`选择 ${label} 颜色`}
          data-testid={`theme-color-${token}`}
        />
        <input
          className="input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); } }}
          spellCheck={false}
          style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }}
          data-testid={`theme-hex-${token}`}
        />
      </div>
    </div>
  );
}

export default function ThemesModal({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const setActiveTheme = useEditor((s) => s.setActiveTheme);
  const addTheme = useEditor((s) => s.addTheme);
  const updateTheme = useEditor((s) => s.updateTheme);
  const updateThemeToken = useEditor((s) => s.updateThemeToken);
  const removeTheme = useEditor((s) => s.removeTheme);
  const toast = useEditor((s) => s.toast);

  const themes = project.themes && project.themes.length ? project.themes : [];
  const active = getActiveTheme(project);
  const [nameDraft, setNameDraft] = useState(active.name);
  useEffect(() => { setNameDraft(active.name); }, [active.id, active.name]);

  const commitName = () => {
    const n = nameDraft.trim() || '未命名主题';
    if (n !== active.name) updateTheme(active.id, { name: n });
    setNameDraft(n);
  };

  const create = () => {
    const id = addTheme(`主题 ${themes.length + 1}`, active.id);
    setActiveTheme(id);
    toast('已基于当前主题创建新主题（可继续修改名称与令牌）', 'success');
  };

  return (
    <ModalShell
      kind="themes"
      title="主题与设计令牌"
      sub="用设计令牌统一管理界面配色：控件与页面颜色可写 @primary / @panel 等引用，切换主题即可整体换肤"
      icon={<Palette size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">共 {themes.length} 个主题 · 当前「{active.name}」· 令牌在导出时静态解析为十六进制色值并写入 ui_theme.h</div>
          <button className="btn" onClick={create} data-testid="theme-add"><Plus size={14} /> 基于当前主题新建</button>
          <button className="btn primary" onClick={onClose}>完成</button>
        </>
      )}
    >
      <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr', gap: 16 }}>
        <div>
          <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 0 }}>主题列表</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="theme-list">
            {themes.map((t) => {
              const isActive = t.id === active.id;
              return (
                <button
                  key={t.id}
                  className={`template-card ${isActive ? 'active' : ''}`}
                  style={{ padding: '9px 10px', width: '100%' }}
                  onClick={() => setActiveTheme(t.id)}
                  data-testid={`theme-item-${t.id}`}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ display: 'inline-flex', gap: 3 }}>
                      {['page', 'panel', 'primary', 'success', 'warning', 'danger'].map((k) => (
                        <span key={k} style={{ width: 10, height: 10, borderRadius: 3, background: t.tokens?.[k] ?? '#64748b', border: '1px solid rgba(255,255,255,0.12)' }} />
                      ))}
                    </span>
                    <span className="t-name" style={{ flex: 1 }}>{t.name}</span>
                    {isActive && <span style={{ fontSize: 10, color: 'var(--accent)', fontWeight: 700 }}>当前</span>}
                  </div>
                  <div className="t-desc">主色 {t.tokens?.primary ?? '-'} · 背景 {t.tokens?.page ?? '-'}</div>
                </button>
              );
            })}
          </div>
          <div className="hint" style={{ marginTop: 10, lineHeight: 1.7 }}>
            切换主题后，画布与仿真器会立即按新令牌预览。<br />
            导出的 C 代码只包含当前主题解析后的静态颜色（不会带多主题切换代码），切换主题后请重新导出。
          </div>
        </div>

        <div>
          <div className="pv-section-title" style={{ color: 'var(--muted)', marginTop: 0 }}>当前主题：{active.name}</div>
          <div className="field-inline" style={{ marginBottom: 12 }}>
            <input
              className="input"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => { if (e.key === 'Enter') { commitName(); (e.target as HTMLInputElement).blur(); } }}
              placeholder="主题名称"
              data-testid="theme-name"
            />
            <button
              className="btn sm danger"
              onClick={() => { removeTheme(active.id); toast('已删除主题', 'info'); }}
              disabled={themes.length <= 1}
              title={themes.length <= 1 ? '至少保留一个主题' : '删除当前主题'}
              data-testid="theme-remove"
            >
              <Trash2 size={13} /> 删除
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 18px' }}>
            {TOKEN_DEFS.map((def) => (
              <TokenRow
                key={def.key}
                token={def.key}
                label={def.label}
                desc={def.desc}
                hex={active.tokens?.[def.key] ?? '#64748b'}
                onChange={(hex) => updateThemeToken(active.id, def.key, hex)}
              />
            ))}
          </div>

          <div className="warn-list" style={{ marginTop: 8 }}>
            <div className="warn-item info">
              <span>
                在右侧属性面板的颜色字段旁可直接选择令牌（如「主色 @primary」），控件颜色会随主题切换而变化；
                也可以手动输入 <code>@token</code> 引用。导出时 <code>ui_theme.h</code> 会定义 <code>UI_COLOR_PRIMARY</code> 等宏供用户代码引用。
              </span>
            </div>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
