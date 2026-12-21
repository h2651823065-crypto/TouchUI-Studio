/**
 * TouchUI Studio Electron 预加载脚本（contextIsolation 开启）。
 * 仅暴露白名单 IPC 接口，不向页面暴露 Node.js / require。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('touchuiDesktop', {
  isDesktop: true,
  saveProject: (json, fileName, saveAs) => ipcRenderer.invoke('touchui:save-project', { json, fileName, saveAs: !!saveAs }),
  openProject: () => ipcRenderer.invoke('touchui:open-project'),
  saveExportZip: (data, fileName) => ipcRenderer.invoke('touchui:save-export-zip', { data, fileName }),
  getInfo: () => ipcRenderer.invoke('touchui:get-info'),
  openExportsFolder: () => ipcRenderer.invoke('touchui:open-exports-folder'),
  onOpenProjectFile: (callback) => {
    const listener = (_event, payload) => { callback(payload); };
    ipcRenderer.on('touchui:open-project-file', listener);
    return () => ipcRenderer.removeListener('touchui:open-project-file', listener);
  },
  onMenuAction: (callback) => {
    const listener = (_event, action) => { callback(action); };
    ipcRenderer.on('touchui:menu-action', listener);
    return () => ipcRenderer.removeListener('touchui:menu-action', listener);
  },
});
