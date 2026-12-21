/**
 * 桌面端（Electron）桥接类型与浏览器回退检测。
 * 浏览器环境 window.touchuiDesktop 为 undefined，所有功能走 Web 下载 / 文件选择器；
 * Electron 环境由 electron/preload.cjs 注入原生对话框与文件保存能力。
 */
export interface DesktopResult {
  canceled: boolean;
  filePath?: string;
  error?: string;
}

export interface DesktopOpenResult extends DesktopResult {
  content?: string;
}

export interface DesktopInfo {
  appVersion: string;
  electron: string;
  chrome: string;
  node: string;
  userData: string;
  exportsDir: string;
  projectsDir: string;
  platform: string;
}

export interface TouchUIDesktopBridge {
  isDesktop: true;
  saveProject(json: string, fileName: string, saveAs: boolean): Promise<DesktopResult>;
  openProject(): Promise<DesktopOpenResult>;
  saveExportZip(data: ArrayBuffer, fileName: string): Promise<DesktopResult>;
  getInfo(): Promise<DesktopInfo>;
  openExportsFolder(): Promise<{ ok: boolean; error?: string }>;
  onOpenProjectFile(callback: (payload: { filePath: string; content: string }) => void): () => void;
  onMenuAction(callback: (action: string) => void): () => void;
}

declare global {
  interface Window {
    touchuiDesktop?: TouchUIDesktopBridge;
  }
}

export function getDesktop(): TouchUIDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.touchuiDesktop;
  return bridge && bridge.isDesktop ? bridge : null;
}

export function isDesktop(): boolean {
  return !!getDesktop();
}
