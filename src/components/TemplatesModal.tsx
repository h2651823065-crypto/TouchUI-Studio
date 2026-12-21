import { useState } from 'react';
import { Library, CheckCircle2 } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import ModalShell from './ModalShell';
import { PROJECT_TEMPLATES } from '../core/projectTemplates';

export default function TemplatesModal({ onClose }: { onClose: () => void }) {
  const newProject = useEditor((s) => s.newProject);
  const toast = useEditor((s) => s.toast);
  const [selected, setSelected] = useState<string>(PROJECT_TEMPLATES[0]?.id ?? '');

  const tpl = PROJECT_TEMPLATES.find((t) => t.id === selected) ?? PROJECT_TEMPLATES[0];

  const apply = () => {
    if (!tpl) return;
    const p = tpl.build();
    newProject(p);
    toast(`已应用模板「${tpl.name}」：${p.pages.length} 页 · ${p.pages.reduce((n, pg) => n + pg.widgets.length, 0)} 控件 · ${p.variables.length} 变量 · ${p.flows.length} 流程`, 'success');
    onClose();
  };

  return (
    <ModalShell
      kind="templates"
      title="内置模板库"
      sub="一键创建包含自动布局、逻辑流程、主题令牌、通信映射与变量回放的完整示例工程（离线内置，非在线模板市场）"
      icon={<Library size={17} />}
      size="wide"
      onClose={onClose}
      footer={(
        <>
          <div className="left">应用模板会替换当前工程（未保存的修改会丢失；建议先保存或创建版本快照）</div>
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={apply} disabled={!tpl} data-testid="template-apply">
            <CheckCircle2 size={14} /> 使用此模板
          </button>
        </>
      )}
    >
      <div className="template-grid" style={{ marginBottom: 14 }}>
        {PROJECT_TEMPLATES.map((t) => {
          const preview = t.build();
          const widgets = preview.pages.reduce((n, p) => n + p.widgets.length, 0);
          return (
            <button
              key={t.id}
              className={`template-card ${selected === t.id ? 'active' : ''}`}
              onClick={() => setSelected(t.id)}
              data-testid={`template-card-${t.id}`}
            >
              <div className="template-thumb" style={{ background: 'linear-gradient(135deg,#0f2233,#15304a)' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <span style={{ flex: 1, height: 10, borderRadius: 3, background: '#1d4ed8' }} />
                    <span style={{ flex: 1, height: 10, borderRadius: 3, background: '#14532d' }} />
                    <span style={{ flex: 1, height: 10, borderRadius: 3, background: '#78350f' }} />
                  </div>
                  <div style={{ display: 'flex', gap: 4, height: 24 }}>
                    <span style={{ flex: 2, borderRadius: 3, background: '#14304a' }} />
                    <span style={{ flex: 1, borderRadius: 3, background: '#0e7490' }} />
                    <span style={{ width: 24, borderRadius: 3, background: '#ffffff' }} />
                  </div>
                </div>
              </div>
              <div className="t-name">{t.name}</div>
              <div className="t-desc">{t.desc}</div>
              <div className="t-desc" style={{ marginTop: 6, color: 'var(--text-2)' }}>
                {preview.pages.length} 页 · {widgets} 控件 · {preview.variables.length} 变量 · {preview.flows.length} 流程 · {preview.comm.connections.length} 连接
              </div>
            </button>
          );
        })}
      </div>

      {tpl && (
        <>
          <div className="pv-section-title" style={{ color: 'var(--muted)' }}>模板包含的特性</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {tpl.tags.map((tag) => <span key={tag} className="badge" style={{ position: 'static' }}>{tag}</span>)}
          </div>
          <div className="warn-list" style={{ marginTop: 0 }}>
            <div className="warn-item info">
              <span>
                模板界面文字使用 ASCII 英文/数字，搭配 LVGL 内置默认字体即可直接显示，无需导入字体文件；
                如需中文界面，请导入 TTF/OTF 字体并在控件属性中选用（导出时只裁剪用到的字形）。
                模板中的所有颜色使用 <code>@令牌</code> 引用，可在「主题与设计令牌」中切换浅色/高对比度主题预览。
              </span>
            </div>
          </div>
        </>
      )}
    </ModalShell>
  );
}
