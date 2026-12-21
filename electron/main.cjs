/**
 * TouchUI Studio Electron 主进程。
 * - 所有用户数据默认放在 D:\TouchUI Studio\userdata\electron（可通过 TOUCHUI_USERDATA 覆盖）；
 *   导出文件保存对话框默认目录 D:\TouchUI Studio\exports（可用 TOUCHUI_EXPORTS_DIR 覆盖）。
 * - 开发模式加载 VITE_DEV_SERVER_URL；生产模式加载 dist/index.html（相对资源）。
 * - 安全设置：contextIsolation=true、nodeIntegration=false、sandbox=true、禁止新窗口与任意导航。
 */
const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_ROOT = 'D:\\TouchUI Studio';
const TEST_DIR = process.env.TOUCHUI_TEST_SAVE_DIR || '';
const TEST_OPEN_PATH = process.env.TOUCHUI_TEST_OPEN_PATH || '';

function resolveUserData() {
  if (process.env.TOUCHUI_USERDATA) return process.env.TOUCHUI_USERDATA;
  if (fs.existsSync('D:\\')) return path.join(APP_ROOT, 'userdata', 'electron');
  return path.join(app.getPath('appData'), 'TouchUI Studio');
}
function resolveExportsDir() {
  if (process.env.TOUCHUI_EXPORTS_DIR) return process.env.TOUCHUI_EXPORTS_DIR;
  if (fs.existsSync(APP_ROOT)) return path.join(APP_ROOT, 'exports');
  return path.join(app.getPath('userData'), 'exports');
}
function resolveProjectsDir() {
  return path.join(app.getPath('userData'), 'projects');
}

const USER_DATA = resolveUserData();
try { fs.mkdirSync(USER_DATA, { recursive: true }); } catch { /* 目录不可写时由 Electron 回退 */ }
app.setPath('userData', USER_DATA);
try { fs.mkdirSync(resolveExportsDir(), { recursive: true }); } catch { /* ignore */ }

let mainWindow = null;

function sendMenu(action) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('touchui:menu-action', action);
}

function openProjectFromDisk(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('touchui:open-project-file', { filePath, content });
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  } catch (err) {
    dialog.showErrorBox('打开工程失败', String(err && err.message ? err.message : err));
  }
}

async function openProjectDialog() {
  if (TEST_OPEN_PATH) {
    return { canceled: false, filePath: TEST_OPEN_PATH, content: fs.readFileSync(TEST_OPEN_PATH, 'utf8') };
  }
  const defaultPath = fs.existsSync(resolveProjectsDir()) ? resolveProjectsDir() : APP_ROOT;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '打开 TouchUI 工程',
    defaultPath,
    properties: ['openFile'],
    filters: [{ name: 'TouchUI 工程', extensions: ['json'] }, { name: '所有文件', extensions: ['*'] }],
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  const filePath = res.filePaths[0];
  try {
    return { canceled: false, filePath, content: fs.readFileSync(filePath, 'utf8') };
  } catch (err) {
    return { canceled: false, error: String(err && err.message ? err.message : err) };
  }
}

async function pickSavePath(opts) {
  if (TEST_DIR) {
    fs.mkdirSync(TEST_DIR, { recursive: true });
    return path.join(TEST_DIR, path.basename(opts.defaultPath));
  }
  const res = await dialog.showSaveDialog(mainWindow, opts);
  return res.canceled || !res.filePath ? null : res.filePath;
}

function registerIpc() {
  ipcMain.handle('touchui:save-project', async (_event, payload) => {
    try {
      const { json, fileName, saveAs } = payload || {};
      if (typeof json !== 'string') return { canceled: false, error: '无效的工程内容' };
      const projectsDir = resolveProjectsDir();
      const safeName = path.basename(String(fileName || 'project.touchui.json')).replace(/[\\/:*?"<>|]/g, '_');
      let defaultPath = path.join(projectsDir, safeName);
      if (!TEST_DIR) {
        try { fs.mkdirSync(projectsDir, { recursive: true }); } catch { defaultPath = path.join(resolveExportsDir(), safeName); }
      }
      if (saveAs) defaultPath = defaultPath.replace(/\.touchui\.json$/i, `-${new Date().toISOString().slice(0, 10)}.touchui.json`);
      const filePath = await pickSavePath({
        title: saveAs ? '另存为 TouchUI 工程' : '保存 TouchUI 工程',
        defaultPath,
        filters: [{ name: 'TouchUI 工程 (*.touchui.json)', extensions: ['json'] }],
      });
      if (!filePath) return { canceled: true };
      fs.writeFileSync(filePath, json, 'utf8');
      return { canceled: false, filePath };
    } catch (err) {
      return { canceled: false, error: String(err && err.message ? err.message : err) };
    }
  });

  ipcMain.handle('touchui:open-project', async () => {
    try {
      return await openProjectDialog();
    } catch (err) {
      return { canceled: false, error: String(err && err.message ? err.message : err) };
    }
  });

  ipcMain.handle('touchui:save-export-zip', async (_event, payload) => {
    try {
      const { data, fileName } = payload || {};
      if (!data) return { canceled: false, error: '导出数据为空' };
      const safeName = path.basename(String(fileName || 'TouchUI-LVGL83.zip')).replace(/[\\/:*?"<>|]/g, '_');
      const defaultPath = path.join(resolveExportsDir(), safeName);
      const filePath = await pickSavePath({
        title: '保存导出的 LVGL 工程 ZIP',
        defaultPath,
        filters: [{ name: 'ZIP 压缩包 (*.zip)', extensions: ['zip'] }],
      });
      if (!filePath) return { canceled: true };
      const buf = Buffer.from(new Uint8Array(data));
      fs.writeFileSync(filePath, buf);
      return { canceled: false, filePath, bytes: buf.length };
    } catch (err) {
      return { canceled: false, error: String(err && err.message ? err.message : err) };
    }
  });

  ipcMain.handle('touchui:get-info', () => ({
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    userData: app.getPath('userData'),
    exportsDir: resolveExportsDir(),
    projectsDir: resolveProjectsDir(),
    platform: process.platform,
  }));

  ipcMain.handle('touchui:open-exports-folder', async () => {
    const dir = resolveExportsDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
    const err = await shell.openPath(dir);
    return err ? { ok: false, error: err } : { ok: true };
  });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ label: 'TouchUI Studio', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    {
      label: '文件',
      submenu: [
        { label: '新建工程…', accelerator: 'CmdOrCtrl+N', click: () => sendMenu('new') },
        { label: '打开工程…', accelerator: 'CmdOrCtrl+O', click: () => { void openProjectDialog().then((res) => { if (!res.canceled && res.content && mainWindow) { mainWindow.webContents.send('touchui:open-project-file', { filePath: res.filePath || '', content: res.content }); } else if (res.error) { dialog.showErrorBox('打开工程失败', res.error); } }); } },
        { type: 'separator' },
        { label: '保存工程', accelerator: 'CmdOrCtrl+S', click: () => sendMenu('save') },
        { label: '另存为…', accelerator: 'CmdOrCtrl+Shift+S', click: () => sendMenu('saveAs') },
        { type: 'separator' },
        { label: '导出 LVGL 8.3 代码…', accelerator: 'CmdOrCtrl+E', click: () => sendMenu('export') },
        { label: '打开导出文件夹', click: () => { void shell.openPath(resolveExportsDir()); } },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', accelerator: 'CmdOrCtrl+Z', click: () => sendMenu('undo') },
        { label: '重做', accelerator: 'CmdOrCtrl+Shift+Z', click: () => sendMenu('redo') },
        { type: 'separator' },
        { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '运行预览', accelerator: 'F5', click: () => sendMenu('preview') },
        { type: 'separator' },
        { role: 'reload', label: '重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '重置缩放' }, { role: 'zoomIn', label: '放大界面' }, { role: 'zoomOut', label: '缩小界面' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        { label: '关于 TouchUI Studio', click: () => dialog.showMessageBox(mainWindow, {
          type: 'info', title: '关于 TouchUI Studio', message: `TouchUI Studio ${app.getVersion()}`,
          detail: `嵌入式触摸屏可视化 UI 设计器（LVGL 8.3 代码生成）\nElectron ${process.versions.electron} / Chromium ${process.versions.chrome}\n用户数据目录：${app.getPath('userData')}\n导出目录：${resolveExportsDir()}`,
        }) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1500, height: 940, minWidth: 1100, minHeight: 700,
    title: 'TouchUI Studio',
    backgroundColor: '#0b1220',
    show: false,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());

  // Web Serial（串口调试助手真实串口模式）：允许串口权限，并在多设备时弹出原生选择框
  try {
    const ses = mainWindow.webContents.session;
    ses.on('select-serial-port', (event, portList, _wc, callback) => {
      event.preventDefault();
      if (!portList || !portList.length) { callback(''); return; }
      if (portList.length === 1) { callback(portList[0].portId); return; }
      const shown = portList.slice(0, 8);
      const buttons = shown.map((p) => p.displayName || p.portName || p.portId);
      buttons.push('取消');
      const idx = dialog.showMessageBoxSync(mainWindow, {
        type: 'question', title: '选择串口设备', message: '检测到多个串口设备，请选择要打开的设备：',
        buttons, cancelId: buttons.length - 1, noLink: true,
      });
      callback(idx >= 0 && idx < shown.length ? shown[idx].portId : '');
    });
    ses.on('serial-port-added', (event) => { event.preventDefault(); });
    ses.on('serial-port-removed', (event) => { event.preventDefault(); });
    ses.setPermissionCheckHandler(() => true);
    ses.setDevicePermissionHandler((details) => details.deviceType === 'serial');
  } catch { /* 某些平台不支持 Web Serial 时忽略 */ }

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const allowed = devUrl ? url.startsWith(devUrl) : url.startsWith('file://');
    if (!allowed) event.preventDefault();
  });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    // 开发者工具仅在开发模式允许 F12/Ctrl+Shift+I，生产包关闭以缩小攻击面
    if (app.isPackaged && input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))) {
      event.preventDefault();
    }
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) mainWindow.loadURL(devUrl);
  else mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const fileArg = argv.find((a) => typeof a === 'string' && /\.json$/i.test(a) && fs.existsSync(a));
    if (fileArg) openProjectFromDisk(fileArg);
  });
  app.whenReady().then(() => {
    try { app.setAppUserModelId('com.touchui.studio'); } catch { /* ignore */ }
    registerIpc();
    buildMenu();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (mainWindow) openProjectFromDisk(filePath);
  });
}
