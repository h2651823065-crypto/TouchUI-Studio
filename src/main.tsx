import { createRoot } from 'react-dom/client';
import App from './App';
import { useEditor } from './store/editorStore';
import './styles.css';

// 启动时恢复主题与面板宽度（仅作为界面偏好，不属于工程数据）
try {
  const theme = localStorage.getItem('touchui.theme');
  if (theme === 'light' || theme === 'dark') useEditor.setState({ theme });
  const lw = Number(localStorage.getItem('touchui.leftWidth'));
  if (Number.isFinite(lw) && lw >= 196 && lw <= 420) useEditor.setState({ leftWidth: Math.round(lw) });
  const rw = Number(localStorage.getItem('touchui.rightWidth'));
  if (Number.isFinite(rw) && rw >= 250 && rw <= 440) useEditor.setState({ rightWidth: Math.round(rw) });
} catch { /* localStorage 不可用时使用默认偏好 */ }
document.documentElement.dataset.theme = useEditor.getState().theme;

const container = document.getElementById('root');
if (!container) throw new Error('缺少 #root 挂载节点');
createRoot(container).render(<App />);
