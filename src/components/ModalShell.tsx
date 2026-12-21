import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

export default function ModalShell({ kind, title, sub, icon, size = 'normal', footer, children, onClose }: {
  kind: string;
  title: string;
  sub?: string;
  icon?: ReactNode;
  size?: 'normal' | 'wide' | 'narrow';
  footer?: ReactNode;
  children: ReactNode;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${size === 'wide' ? 'wide' : size === 'narrow' ? 'narrow' : ''}`} role="dialog" aria-modal="true" data-testid={`modal-${kind}`}>
        <div className="modal-header">
          <div>
            <div className="modal-title">{icon}{title}</div>
            {sub && <div className="modal-sub">{sub}</div>}
          </div>
          <button className="mini-btn" title="关闭 (Esc)" onClick={onClose} data-testid="modal-close"><X size={17} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
