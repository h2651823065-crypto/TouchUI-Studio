import { useEditor } from '../store/editorStore';
import { parseProjectJSON, pushRecent, serializeProject } from './projectIO';
import { downloadBlob } from './exportProject';
import { getDesktop } from './desktop';

export function safeFileName(name: string): string {
  return (name || 'TouchUI').replace(/[\\/:*?"<>|]/g, '_').trim() || 'TouchUI';
}

export async function saveProjectFile(): Promise<string | null> {
  const st = useEditor.getState();
  const json = serializeProject(st.project);
  const name = `${safeFileName(st.project.name)}.touchui.json`;
  pushRecent(st.project);
  const desktop = getDesktop();
  if (desktop) {
    try {
      const res = await desktop.saveProject(json, name, false);
      if (res.canceled) return null;
      if (res.error) { st.toast(`保存工程失败：${res.error}`, 'error'); return null; }
      st.toast(`已保存工程文件：${res.filePath ?? name}`, 'success');
      return name;
    } catch (err) {
      st.toast(`保存工程失败：${(err as Error).message}`, 'error');
      return null;
    }
  }
  downloadBlob(new Blob([json], { type: 'application/json;charset=utf-8' }), name);
  st.toast(`已保存工程文件：${name}`, 'success');
  return name;
}

export async function saveProjectAsFile(): Promise<string | null> {
  const st = useEditor.getState();
  const json = serializeProject(st.project);
  const name = `${safeFileName(st.project.name)}-${new Date().toISOString().slice(0, 10)}.touchui.json`;
  pushRecent(st.project);
  const desktop = getDesktop();
  if (desktop) {
    try {
      const res = await desktop.saveProject(json, name, true);
      if (res.canceled) return null;
      if (res.error) { st.toast(`导出工程副本失败：${res.error}`, 'error'); return null; }
      st.toast(`已导出工程副本：${res.filePath ?? name}`, 'success');
      return name;
    } catch (err) {
      st.toast(`导出工程副本失败：${(err as Error).message}`, 'error');
      return null;
    }
  }
  downloadBlob(new Blob([json], { type: 'application/json;charset=utf-8' }), name);
  st.toast(`已导出工程副本：${name}`, 'success');
  return name;
}

export async function loadProjectText(text: string): Promise<boolean> {
  const st = useEditor.getState();
  try {
    const { project, warnings } = parseProjectJSON(text);
    st.loadProject(project);
    if (warnings.length) st.toast(warnings.join(' '), 'warn');
    st.toast(`已打开工程「${project.name}」`, 'success');
    return true;
  } catch (err) {
    st.toast(`打开工程失败：${(err as Error).message}`, 'error');
    return false;
  }
}

export async function loadProjectFromFile(file: File): Promise<boolean> {
  try {
    const text = await file.text();
    return await loadProjectText(text);
  } catch (err) {
    useEditor.getState().toast(`读取文件失败：${(err as Error).message}`, 'error');
    return false;
  }
}
