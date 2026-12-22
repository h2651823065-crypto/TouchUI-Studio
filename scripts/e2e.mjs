/**
 * e2e.mjs —— TouchUI Studio 真实浏览器端到端验证（Playwright + 本机 Chrome/Edge）
 *
 * 用法：
 *   node scripts/e2e.mjs
 *
 * 验证内容：
 *   - 设计器加载内置示例、主题切换、选择图层、属性编辑、撤销/重做
 *   - 从控件库添加控件、属性面板改 X/宽度、复制粘贴、删除
 *   - 新建空白工程、自定义分辨率、再新建内置示例
 *   - 实时仿真：启动/停止按钮、LED、滑块拖动、重置、单步/暂停、页面导航、
 *     输入框编辑、数字键盘追加/退格、保存提示、报警触发（变量双向绑定与事件动作）
 *   - 导出 LVGL 8.3 工程 ZIP（保存到 exports/example-export.zip 供 verify:lvgl / verify:arm 使用）
 *   - 保存 .touchui.json 并通过文件选择器重新打开
 *   - 版本快照、用户 C 代码弹窗
 * 要求：本机已安装 Google Chrome 或 Edge（可用 CHROME_PATH 指定）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = process.env.E2E_URL || 'http://127.0.0.1:5173/';
const SHOT_DIR = path.join(ROOT, 'screenshots');
const EXPORT_ZIP = path.join(ROOT, 'exports', 'example-export.zip');
const SAVED_JSON = path.join(ROOT, 'exports', 'e2e-project.touchui.json');
const RESULT_DIR = path.join(ROOT, 'exports', 'build-e2e');

const steps = [];
let passed = 0;
let failed = 0;
function check(cond, name, detail = '') {
  if (cond) {
    passed++;
    steps.push({ ok: true, name });
    console.log(`  ✔ ${name}`);
  } else {
    failed++;
    steps.push({ ok: false, name, detail });
    console.log(`  ✘ ${name}${detail ? ' — ' + detail : ''}`);
    throw new Error(`E2E 断言失败：${name}${detail ? ' — ' + detail : ''}`);
  }
}
function section(title) {
  console.log(`\n== ${title} ==`);
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Users/Administrator/AppData/Local/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  throw new Error('找不到 Chrome / Edge，请设置 CHROME_PATH');
}

async function waitServer(url, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch { /* server starting */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function ensureServer() {
  if (await waitServer(BASE_URL, 1200)) return null;
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [viteBin, '--port', '5173', '--strictPort'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  const ok = await waitServer(BASE_URL, 30000);
  if (!ok) {
    child.kill();
    throw new Error('无法启动 Vite 开发服务器（http://127.0.0.1:5173/）');
  }
  return child;
}

async function main() {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  fs.mkdirSync(RESULT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(EXPORT_ZIP), { recursive: true });
  const server = await ensureServer();
  const chrome = findChrome();
  console.log(`== TouchUI Studio E2E ==\nChrome: ${chrome}\nURL: ${BASE_URL}`);
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  const statusText = () => page.locator('[data-testid="statusbar"]').innerText();
  const statusNum = async (re) => {
    const t = await statusText();
    const m = t.match(re);
    return m ? Number(m[1]) : NaN;
  };
  const widgetCount = () => statusNum(/当前：.*?（(\d+)\s*控件）/);
  const pageCount = () => statusNum(/页面\s*(\d+)/);
  const selectedCount = () => statusNum(/已选\s*(\d+)/);
  // 点击列表行左侧名称区域（避开右侧悬浮的操作按钮，避免 pointer 拦截）
  const clickRow = async (selector) => {
    const loc = page.locator(selector).first();
    await loc.scrollIntoViewIfNeeded();
    const b = await loc.boundingBox();
    if (!b) throw new Error(`行元素不可见：${selector}`);
    await page.mouse.click(b.x + Math.min(50, b.width * 0.3), b.y + b.height / 2);
  };

  try {
    section('1. 加载与主题');
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="canvas"]', { timeout: 30000 });
    await page.waitForTimeout(800);
    check((await page.title()).includes('TouchUI'), '页面标题包含 TouchUI');
    const st0 = await statusText();
    check(/页面 3/.test(st0) && /当前：设备总览（\d+ 控件）/.test(st0) && /800 × 480/.test(st0), '初始加载内置示例（3 页面 / 800×480）', st0.replace(/\n/g, ' | '));
    check(/变量 11/.test(st0), '内置示例含 11 个全局变量');
    const initialMainCount = await widgetCount();
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-01-editor.png') });

    await page.click('[data-testid="tb-theme"]');
    check((await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', '切换浅色主题生效');
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-02-light.png') });
    await page.click('[data-testid="tb-theme"]');
    check((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'light', '切回深色主题');

    section('2. 图层选择 / 属性编辑 / 撤销重做');
    await page.click('[data-testid="tab-layers"]');
    await page.waitForTimeout(200);
    await page.click('[data-testid="layer-main_btn_start"] .name');
    await page.waitForTimeout(180);
    check((await selectedCount()) === 1, '点击图层选中控件');
    const btnTextRow = page.locator('.field-row').filter({ has: page.locator('label[title="按钮文字"]') }).locator('input').first();
    await btnTextRow.waitFor({ state: 'visible', timeout: 5000 });
    check((await btnTextRow.inputValue()) === '启动', '属性面板显示按钮文字「启动」');
    await btnTextRow.fill('启动电机');
    await page.waitForTimeout(150);
    await page.click('[data-testid="statusbar"]');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    check((await btnTextRow.inputValue()) === '启动', '撤销恢复按钮文字为「启动」');
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(200);
    check((await btnTextRow.inputValue()) === '启动电机', '重做恢复按钮文字为「启动电机」');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    check((await btnTextRow.inputValue()) === '启动', '再次撤销回到「启动」');

    section('3. 添加控件 / 修改坐标尺寸 / 复制粘贴 / 删除');
    await page.click('[data-testid="tab-controls"]');
    await page.click('[data-testid="lib-label"]');
    await page.waitForTimeout(200);
    check((await widgetCount()) === initialMainCount + 1, '点击控件库标签添加控件，控件数 +1');
    check((await selectedCount()) === 1, '新添加控件自动选中');
    const xRow = page.locator('.field-row').filter({ has: page.locator('label[title="X"]') }).locator('input').first();
    await xRow.waitFor({ state: 'visible', timeout: 5000 });
    await xRow.fill('123');
    await page.waitForTimeout(150);
    check((await xRow.inputValue()) === '123', '属性面板修改 X = 123');
    const wRow = page.locator('.field-row').filter({ has: page.locator('label[title="宽度"]') }).locator('input').first();
    await wRow.fill('200');
    await page.waitForTimeout(150);
    check((await wRow.inputValue()) === '200', '属性面板修改宽度 = 200');
    await page.click('[data-testid="statusbar"]');
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(100);
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(200);
    check((await widgetCount()) === initialMainCount + 2, '复制粘贴控件，控件数 +1');
    check((await selectedCount()) === 1, '粘贴后选中新副本');
    await page.keyboard.press('Delete');
    await page.waitForTimeout(200);
    check((await widgetCount()) === initialMainCount + 1, 'Delete 删除选中控件，控件数 -1');

    section('4. 新建空白工程与分辨率预设');
    await page.click('[data-testid="menu-file"]');
    await page.click('[data-testid="menu-new"]');
    await page.waitForSelector('[data-testid="modal-newproject"]');
    await page.click('[data-testid="newproject-blank"]');
    await page.fill('[data-testid="newproject-name"]', 'E2E 测试工程');
    await page.click('[data-testid="preset-480x272"]');
    await page.click('[data-testid="newproject-create"]');
    await page.waitForSelector('[data-testid="modal-newproject"]', { state: 'detached' });
    await page.waitForTimeout(200);
    check((await pageCount()) === 1, '新建工程后页面数为 1');
    check((await widgetCount()) === 0, '新建空白工程控件数为 0');
    check((await statusText()).includes('480 × 272'), '屏幕分辨率设为 480 × 272');
    check((await page.inputValue('[data-testid="project-name"]')) === 'E2E 测试工程', '新建工程名称生效');
    await page.click('[data-testid="tab-controls"]');
    await page.click('[data-testid="lib-switch"]');
    await page.waitForTimeout(150);
    check((await widgetCount()) === 1, '空白工程可添加控件');
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-03-blank.png') });

    section('5. 重新打开内置示例');
    await page.click('[data-testid="menu-file"]');
    await page.click('[data-testid="menu-new"]');
    await page.waitForSelector('[data-testid="modal-newproject"]');
    await page.click('[data-testid="newproject-example"]');
    await page.click('[data-testid="newproject-create"]');
    await page.waitForSelector('[data-testid="modal-newproject"]', { state: 'detached' });
    await page.waitForTimeout(300);
    check((await pageCount()) === 3 && (await widgetCount()) === 36, '重新打开示例（3 页面 / 主页面 36 控件）');
    check((await page.inputValue('[data-testid="project-name"]')) === '工业电机控制面板示例', '示例工程名称正确');

    section('6. 实时仿真预览');
    await page.click('[data-testid="tb-run"]');
    await page.waitForSelector('[data-testid="preview-overlay"]');
    await page.waitForSelector('[data-testid="preview-stage"]');
    await page.waitForTimeout(500);
    check((await page.locator('[data-testid="preview-stage"]').getAttribute('data-page-name')) === '设备总览', '预览进入启动页「设备总览」');
    await page.locator('[data-widget-id="main_btn_start"]').click();
    await page.waitForTimeout(250);
    check((await page.locator('[data-widget-id="main_status_text"]').innerText()) === '运行中', '点击启动 → 状态文字变为「运行中」');
    const statusColor = await page.locator('[data-widget-id="main_status_text"]').evaluate((el) => getComputedStyle(el).color);
    check(statusColor === 'rgb(34, 197, 94)', '状态文字颜色变为绿色', statusColor);
    const ledColor = await page.locator('[data-widget-id="main_led_run"]').evaluate((el) => getComputedStyle(el).backgroundColor);
    check(ledColor === 'rgb(34, 197, 94)', '运行 LED 被变量点亮为绿色', ledColor);
    check((await page.locator('[data-widget-id="main_val_speed"]').innerText()) === '1200 RPM', '转速数值显示 1200 RPM');
    await page.click('[data-testid="debug-tab-calls"]');
    await page.waitForTimeout(150);
    const callsText1 = await page.locator('[data-testid="sim-calls"]').innerText();
    check(callsText1.includes('Motor_Start') && /1\s*次/.test(callsText1), '仿真调用面板记录 Motor_Start 1 次', callsText1.slice(0, 80));

    // 滑块拖动
    const slider = page.locator('[data-widget-id="main_slider_speed"]');
    const sb = await slider.boundingBox();
    await page.mouse.move(sb.x + sb.width * 0.2, sb.y + sb.height / 2);
    await page.mouse.down();
    await page.mouse.move(sb.x + sb.width * 0.6, sb.y + sb.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const valText = await page.locator('[data-widget-id="main_val_speed"]').innerText();
    const rpm = parseInt(valText.replace(/[^0-9]/g, ''), 10);
    check(rpm > 1500 && rpm <= 3000 && /RPM/.test(valText), '拖动滑块实时调速并同步数值/仪表', valText);
    await page.locator('[data-widget-id="main_btn_stop"]').click();
    await page.waitForTimeout(250);
    check((await page.locator('[data-widget-id="main_status_text"]').innerText()) === '已停止', '点击停止 → 状态文字变为「已停止」');
    check((await page.locator('[data-widget-id="main_val_speed"]').innerText()) === '0 RPM', '停止后转速归零');
    const ledOff = await page.locator('[data-widget-id="main_led_run"]').evaluate((el) => getComputedStyle(el).backgroundColor);
    check(ledOff !== 'rgb(34, 197, 94)', '停止后 LED 熄灭', ledOff);

    // 重置 / 暂停 / 单步
    await page.click('[data-testid="sim-reset"]');
    await page.waitForTimeout(300);
    check((await page.locator('[data-widget-id="main_val_speed"]').innerText()) === '1200 RPM', '重置仿真恢复变量初值（1200 RPM）');
    await page.click('[data-testid="sim-pause"]');
    await page.waitForTimeout(120);
    await page.click('[data-testid="sim-step"]');
    await page.waitForTimeout(120);
    await page.click('[data-testid="sim-pause"]');
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-04-preview-main.png') });

    // 导航到参数页
    await page.locator('[data-widget-id="main_nav_param"]').click();
    await page.waitForTimeout(350);
    check((await page.locator('[data-testid="preview-stage"]').getAttribute('data-page-name')) === '参数设置', '点击导航按钮跳转到「参数设置」');
    const ta = page.locator('[data-widget-id="param_ta_device"]');
    check((await ta.inputValue()) === '1# 主电机', '输入框显示 device_name 初值');
    await ta.fill('2# 电机A');
    await page.waitForTimeout(200);
    await page.click('[data-testid="debug-tab-vars"]');
    await page.waitForTimeout(150);
    check((await page.inputValue('[data-testid="sim-var-device_name"]')) === '2# 电机A', '编辑输入框 → 双向绑定写回字符串变量');
    await page.locator('[data-widget-id="param_keypad"] button[data-key="7"]').click();
    await page.waitForTimeout(150);
    check((await ta.inputValue()) === '2# 电机A7', '数字键盘追加字符到输入框');
    await page.locator('[data-widget-id="param_keypad"] button[data-key="⌫"]').click();
    await page.waitForTimeout(150);
    check((await ta.inputValue()) === '2# 电机A', '数字键盘退格删除字符');
    await page.locator('[data-widget-id="param_btn_save"]').click();
    await page.waitForTimeout(200);
    check((await page.locator('[data-widget-id="param_hint"]').innerText()) === '参数已保存', '点击保存参数显示提示');
    await page.click('[data-testid="debug-tab-calls"]');
    await page.waitForTimeout(120);
    check((await page.locator('[data-testid="sim-calls"]').innerText()).includes('Params_Save'), '调用面板记录 Params_Save');
    await page.click('[data-testid="debug-tab-log"]');
    await page.waitForTimeout(120);
    check((await page.locator('[data-testid="sim-log"]').innerText()).includes('键盘输入'), '事件日志记录键盘输入操作');
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-05-preview-param.png') });

    // 状态页 + 报警
    await page.locator('[data-widget-id="param_nav_status"]').click();
    await page.waitForTimeout(350);
    check((await page.locator('[data-testid="preview-stage"]').getAttribute('data-page-name')) === '设备状态', '跳转到「设备状态」页');
    await page.locator('[data-widget-id="st_btn_alarm_on"]').click();
    await page.waitForTimeout(200);
    check((await page.locator('[data-widget-id="st_alarm_text"]').innerText()) === '温度超限！请检查电机', '触发报警后显示报警文字');
    const alarmLed = await page.locator('[data-widget-id="st_led_alarm_big"]').evaluate((el) => getComputedStyle(el).backgroundColor);
    check(alarmLed === 'rgb(239, 68, 68)', '报警大指示灯变为红色', alarmLed);
    await page.locator('[data-widget-id="st_btn_alarm_clear"]').click();
    await page.waitForTimeout(200);
    check((await page.locator('[data-widget-id="st_alarm_text"]').innerText()) === '系统正常', '清除报警恢复「系统正常」');
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-06-preview-status.png') });
    await page.click('[data-testid="sim-exit"]');
    await page.waitForSelector('[data-testid="preview-overlay"]', { state: 'detached' });
    check(await page.locator('[data-testid="canvas"]').isVisible(), '退出预览回到设计器');

    section('7. 导出 LVGL 8.3 C 工程');
    // 重置为干净的内置示例，保证导出包与验证脚本预期一致
    await page.click('[data-testid="menu-file"]');
    await page.click('[data-testid="menu-new"]');
    await page.waitForSelector('[data-testid="modal-newproject"]');
    await page.click('[data-testid="newproject-example"]');
    await page.click('[data-testid="newproject-create"]');
    await page.waitForSelector('[data-testid="modal-newproject"]', { state: 'detached' });
    await page.waitForTimeout(250);
    await page.click('[data-testid="tb-export"]');
    await page.waitForSelector('[data-testid="modal-export"]');
    const tExport = Date.now();
    await page.waitForSelector('[data-testid="export-success"]', { timeout: 120000 });
    const exportMs = Date.now() - tExport;
    const statsText = await page.locator('[data-testid="export-stats"]').innerText();
    check(/98\s*控件/.test(statsText) && /3\s*页/.test(statsText) && /12\s*事件/.test(statsText), '导出统计：98 控件 / 3 页 / 12 事件', statsText.replace(/\n/g, ' ').slice(0, 160));
    check(/11\s*变量/.test(statsText) && /11\s*字体/.test(statsText) && /1\s*图片/.test(statsText), '导出统计：11 变量 / 11 字体 / 1 图片');
    check((await page.locator('[data-testid="export-warnings"]').count()) === 0, '示例工程导出无校验错误或警告');
    const tree = await page.locator('[data-testid="export-tree"]').innerText();
    for (const f of ['ui.c', 'ui_events.c', 'ui_variables.c', 'ui_user.c', 'ui_user_weak.c', 'ui_theme.h', 'screens/', 'fonts/', 'port/', 'README.md']) {
      check(tree.includes(f), `导出目录树包含 ${f}`);
    }
    await page.selectOption('[data-testid="export-file-select"]', 'TouchUI/ui_variables.c');
    const previewText = await page.inputValue('[data-testid="export-file-preview"]');
    check(previewText.includes('ui_var_speed_set') && previewText.includes('"%.0f%%"') && previewText.includes('"%.1f℃"'), '预览 ui_variables.c 含绑定 setter 与正确浮点/百分号格式');
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-07-export.png') });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-download"]'),
    ]);
    await download.saveAs(EXPORT_ZIP);
    const zipBuf = fs.readFileSync(EXPORT_ZIP);
    check(zipBuf.length > 100000 && download.suggestedFilename().endsWith('.zip'), '下载导出 ZIP 到 exports/example-export.zip', `${zipBuf.length} bytes`);
    const zip = await JSZip.loadAsync(zipBuf);
    const zipNames = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    check(zipNames.length === 31, '导出 ZIP 含 31 个文件（1.1 新增 ui_theme.h 等）', String(zipNames.length));
    for (const required of ['TouchUI/ui.c', 'TouchUI/ui.h', 'TouchUI/ui_variables.c', 'TouchUI/screens/screen_p1.c', 'TouchUI/port/lv_conf.example.h', 'TouchUI/README.md']) {
      check(zipNames.includes(required), `ZIP 含 ${required}`);
    }
    const lvConfInZip = await zip.file('TouchUI/port/lv_conf.example.h').async('string');
    check(lvConfInZip.includes('LV_SPRINTF_USE_FLOAT 1'), '导出的 lv_conf.example.h 开启 LV_SPRINTF_USE_FLOAT');
    await page.click('[data-testid="modal-close"]');
    await page.waitForSelector('[data-testid="modal-export"]', { state: 'detached' });

    section('8. 保存工程 JSON 并重新打开');
    const [jsonDl] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="tb-save"]'),
    ]);
    await jsonDl.saveAs(SAVED_JSON);
    const savedRaw = fs.readFileSync(SAVED_JSON, 'utf8');
    const savedObj = JSON.parse(savedRaw);
    check(savedObj.schemaVersion === 1 && savedObj.pages.length === 3 && savedObj.variables.length === 11, '保存的 .touchui.json 内容完整');
    check(jsonDl.suggestedFilename().endsWith('.touchui.json'), '.touchui.json 文件后缀正确', jsonDl.suggestedFilename());
    // 修改名称后再通过文件选择器打开，验证从磁盘恢复
    await page.fill('[data-testid="project-name"]', '待覆盖工程名');
    await page.press('[data-testid="project-name"]', 'Enter');
    await page.waitForTimeout(150);
    check((await page.inputValue('[data-testid="project-name"]')) === '待覆盖工程名', '修改工程名称生效');
    await page.setInputFiles('[data-testid="open-project-input"]', SAVED_JSON);
    await page.waitForTimeout(400);
    check((await page.inputValue('[data-testid="project-name"]')) === savedObj.name, '通过打开工程文件恢复工程名称');
    check((await pageCount()) === 3 && (await widgetCount()) === 36, '打开保存的工程后页面与控件数量一致');

    section('9. 版本快照与用户 C 代码');
    await page.click('[data-testid="menu-file"]');
    await page.locator('[role="menuitem"]').filter({ hasText: '版本快照' }).click();
    await page.waitForSelector('[data-testid="modal-versions"]');
    await page.fill('[data-testid="snap-name"]', 'E2E 快照');
    await page.fill('[data-testid="snap-note"]', '端到端验证');
    await page.click('[data-testid="snap-create"]');
    await page.waitForTimeout(200);
    const snapTable = await page.locator('[data-testid="snap-table"]').innerText();
    check(snapTable.includes('E2E 快照'), '创建版本快照并显示在列表');
    await page.click('[data-testid="modal-close"]');
    await page.waitForSelector('[data-testid="modal-versions"]', { state: 'detached' });

    await page.click('[data-testid="menu-file"]');
    await page.click('[data-testid="menu-usercode"]');
    await page.waitForSelector('[data-testid="modal-usercode"]');
    const userC = await page.inputValue('[data-testid="usercode-textarea"]');
    check(userC.includes('void ui_user_init(void)'), '用户 C 代码弹窗载入默认 ui_user.c');
    await page.click('[data-testid="modal-close"]');
    await page.waitForSelector('[data-testid="modal-usercode"]', { state: 'detached' });


    section('10. 1.1 新功能：模板库 / 主题令牌 / 通信配置 / 流程画布 / 新控件 / AI 助手');
    // ---- 10.1 内置模板库 ----
    await page.click('[data-testid="menu-file"]');
    await page.click('[data-testid="menu-templates"]');
    await page.waitForSelector('[data-testid="modal-templates"]');
    check((await page.locator('[data-testid^="template-card-"]').count()) === 3, '内置模板库显示 3 个模板');
    await page.click('[data-testid="template-card-oven"]');
    await page.click('[data-testid="template-apply"]');
    await page.waitForSelector('[data-testid="modal-templates"]', { state: 'detached' });
    await page.waitForTimeout(400);
    const stTpl = await statusText();
    check(/页面 2/.test(stTpl) && /恒温箱监控（25 控件）/.test(stTpl) && /变量 9/.test(stTpl), '应用恒温箱模板：2 页 / 25 控件 / 9 变量', stTpl.replace(/\n/g, ' | ').slice(0, 160));

    // ---- 10.2 新控件属性 / 自动布局属性 ----
    await page.click('[data-testid="tab-layers"]');
    await clickRow('[data-testid="layer-tpl_oven_qr"]');
    check((await page.inputValue('[data-testid="qrcode-text"]')).includes('oven'), '选中二维码控件显示内容属性');
    await clickRow('[data-testid="layer-tpl_oven_roller_mode"]');
    const opts0 = await page.inputValue('[data-testid="options-editor"]');
    check(opts0.includes('AUTO') && opts0.includes('JOG'), '选中滚轮控件显示选项编辑', opts0.replace(/\n/g, '/'));
    await page.fill('[data-testid="options-editor"]', 'LOW\nMID\nHIGH');
    await page.waitForTimeout(150);
    check((await page.inputValue('[data-testid="options-editor"]')) === 'LOW\nMID\nHIGH', '修改滚轮选项生效');
    await clickRow('[data-testid="layer-tpl_oven_top"]');
    check((await page.inputValue('[data-testid="layout-type"]')) === 'flex' && (await page.inputValue('[data-testid="layout-direction"]')) === 'row', '选中顶栏面板显示 Flex 布局设置');
    await clickRow('[data-testid="layer-tpl_oven_title"]');
    check((await page.inputValue('[data-testid="widget-parent"]')) === 'tpl_oven_top', '子控件显示布局归属父容器');
    await page.click('[data-testid="tab-pages"]');
    await clickRow('[data-testid="page-item-1"]');
    await page.waitForTimeout(200);
    await page.click('[data-testid="tab-layers"]');
    await clickRow('[data-testid="layer-tpl_oven_set_table"]');
    const tblText = await page.inputValue('[data-testid="table-data-editor"]');
    check(tblText.trim().length > 0, '选中表格控件显示单元格数据编辑');
    await clickRow('[data-testid="layer-tpl_oven_set_cal"]');
    check((await page.inputValue('[data-testid="calendar-date"]')) === '2026-12-21', '选中日历控件显示日期属性');
    await page.click('[data-testid="tab-pages"]');
    await clickRow('[data-testid="page-item-0"]');
    await page.waitForTimeout(150);

    // ---- 10.3 主题与设计令牌 + 导出 ui_theme.h ----
    await page.click('[data-testid="menu-tools"]');
    await page.click('[data-testid="menu-themes"]');
    await page.waitForSelector('[data-testid="modal-themes"]');
    check((await page.locator('[data-testid^="theme-item-"]').count()) === 3, '主题列表显示 3 个内置主题');
    await page.click('[data-testid="theme-item-light-workshop"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="theme-name"]')?.value === '浅色车间',
      null,
      { timeout: 5000 },
    ).catch(() => {});
    check((await page.inputValue('[data-testid="theme-name"]')) === '浅色车间', '切换到浅色车间主题');
    await page.fill('[data-testid="theme-hex-primary"]', '#112233');
    await page.press('[data-testid="theme-hex-primary"]', 'Enter');
    await page.waitForTimeout(150);
    check((await page.inputValue('[data-testid="theme-hex-primary"]')) === '#112233', '修改设计令牌 primary 为 #112233');
    await page.click('[data-testid="modal-close"]');
    await page.waitForSelector('[data-testid="modal-themes"]', { state: 'detached' });
    await page.click('[data-testid="tb-export"]');
    await page.waitForSelector('[data-testid="modal-export"]');
    await page.waitForSelector('[data-testid="export-success"]', { timeout: 120000 });
    check((await page.locator('[data-testid="export-warnings"]').count()) === 0, '恒温箱模板（含流程/通信/令牌）导出无校验错误或警告');
    await page.selectOption('[data-testid="export-file-select"]', 'TouchUI/ui_theme.h');
    const themeC = await page.inputValue('[data-testid="export-file-preview"]');
    check(themeC.includes('UI_COLOR_PRIMARY 0x112233') && themeC.includes('UI_THEME_NAME "浅色车间"'), '导出 ui_theme.h 使用修改后的主题与令牌色值');
    await page.selectOption('[data-testid="export-file-select"]', 'TouchUI/ui_flows.c');
    const flowsC = await page.inputValue('[data-testid="export-file-preview"]');
    check(flowsC.includes('ui_flow_f1_n1_trigger') && flowsC.includes('lv_timer_create'), '导出 ui_flows.c 包含流程节点函数与定时器');
    await page.click('[data-testid="modal-close"]');
    await page.waitForSelector('[data-testid="modal-export"]', { state: 'detached' });

    // ---- 10.4 通信配置 ----
    await page.click('[data-testid="menu-tools"]');
    await page.click('[data-testid="menu-comm"]');
    await page.waitForSelector('[data-testid="modal-comm"]');
    check((await page.locator('[data-testid^="comm-item-"]').count()) === 1, '恒温箱模板含 1 个 Modbus RTU 连接');
    await page.click('[data-testid="comm-add-modbus_tcp"]');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid^="comm-item-"]').count()) === 2, '添加 Modbus TCP 连接后共 2 个连接');
    const lastName = page.locator('[data-testid="comm-name"]').last();
    await lastName.fill('E2E TCP PLC');
    await page.locator('[data-testid="comm-host"]').last().fill('10.1.2.3');
    await page.locator('[data-testid="comm-slave"]').last().fill('9');
    await page.locator('[data-testid="comm-slave"]').last().blur();
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="comm-name"]').last().inputValue()) === 'E2E TCP PLC' && (await page.locator('[data-testid="comm-host"]').last().inputValue()) === '10.1.2.3' && (await page.locator('[data-testid="comm-slave"]').last().inputValue()) === '9', '修改新连接名称、主机地址与从站地址生效');
    await page.click('[data-testid="modal-close"]');
    await page.waitForSelector('[data-testid="modal-comm"]', { state: 'detached' });

    // ---- 10.5 逻辑流程节点画布 ----
    await page.click('[data-testid="menu-tools"]');
    await page.click('[data-testid="menu-flows"]');
    await page.waitForSelector('[data-testid="modal-flows"]');
    check((await page.locator('[data-testid="flow-select"] option').count()) === 2, '恒温箱模板含 2 个流程');
    await page.click('[data-testid="flow-new"]');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="flow-select"] option').count()) === 3, '新建流程后共 3 个流程');
    await page.click('[data-testid="flow-add-trigger"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="flow-inspector"]').count()) === 1, '添加触发节点并显示属性面板');
    await page.selectOption('[data-testid="flow-cfg-widget"]', 'tpl_oven_btn_set');
    await page.waitForTimeout(120);
    const nodeIds = await page.locator('[data-testid^="flow-node-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    const node1 = nodeIds[0].replace('flow-node-', '');
    await page.click('[data-testid="flow-add-set_var"]');
    await page.waitForTimeout(150);
    await page.selectOption('[data-testid="flow-cfg-variable"]', { index: 1 });
    await page.fill('[data-testid="flow-cfg-value"]', 'true');
    await page.waitForTimeout(120);
    const nodeIds2 = await page.locator('[data-testid^="flow-node-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    const node2 = nodeIds2[1].replace('flow-node-', '');
    const portBox = await page.locator(`[data-testid="flow-port-${node1}-out"]`).boundingBox();
    const node2Box = await page.locator(`[data-testid="flow-node-${node2}"]`).boundingBox();
    check(!!portBox && !!node2Box, '流程节点与输出端口可见');
    await page.mouse.move(portBox.x + portBox.width / 2, portBox.y + portBox.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(80);
    await page.mouse.move(node2Box.x + node2Box.width / 2, node2Box.y + node2Box.height / 2, { steps: 8 });
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.waitForTimeout(250);
    check((await page.locator('[data-testid^="flow-edge-"]').count()) === 1, '拖动端口到目标节点完成连线');
    await page.fill('[data-testid="flow-name"]', 'E2E 流程');
    await page.press('[data-testid="flow-name"]', 'Enter');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="flow-select"] option', { hasText: 'E2E 流程' }).count()) === 1, '重命名流程生效');
    await page.click(`[data-testid="flow-node-${node2}"]`);
    await page.waitForTimeout(120);
    await page.click('[data-testid="flow-node-delete"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid^="flow-node-"]').count()) === 1 && (await page.locator('[data-testid^="flow-edge-"]').count()) === 0, '删除节点同时清理相连的连线');
    await page.click('[data-testid="flow-delete"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="flow-select"] option').count()) === 2, '删除新建流程后恢复 2 个流程');
    await page.click('[data-testid="modal-close"]');
    await page.waitForSelector('[data-testid="modal-flows"]', { state: 'detached' });

    // ---- 10.6 变量回放与通信映射编辑 ----
    await page.click('[data-testid="tab-variables"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="var-card-temp"]').count()) === 1, '变量面板显示模板变量 temp');
    await page.selectOption('[data-testid="sim-mode-temp"]', 'expr');
    await page.waitForSelector('[data-testid="expr-script-temp"]');
    await page.fill('[data-testid="expr-script-temp"]', '10 + 5 * sin(t)');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="var-card-temp"]').innerText()).includes('表达式') && !(await page.locator('[data-testid="var-card-temp"]').innerText()).includes('⚠'), '变量表达式脚本编辑通过校验');
    await page.selectOption('[data-testid="sim-mode-humidity"]', 'csv');
    await page.waitForSelector('[data-testid="csv-editor-humidity"]');
    await page.fill('[data-testid="csv-editor-humidity"]', '1\n2\n3');
    await page.locator('[data-testid="csv-editor-humidity"]').blur();
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="var-card-humidity"]').innerText()).includes('3 个采样点'), 'CSV 回放编辑解析出 3 个采样点');
    check((await page.locator('[data-testid="comm-editor-temp"]').textContent()).includes('温控器 Modbus RTU'), '变量卡片显示通信寄存器映射');

    // ---- 10.7 实时预览：新控件 / 流程调试 / 通信调试 ----
    await page.click('[data-testid="tb-run"]');
    await page.waitForSelector('[data-testid="preview-overlay"]');
    await page.waitForSelector('[data-testid="preview-stage"]');
    await page.waitForTimeout(500);
    check((await page.locator('[data-testid="preview-stage"]').getAttribute('data-page-name')) === '恒温箱监控', '预览进入恒温箱监控页');
    check((await page.locator('[data-testid="pv-qrcode"]').count()) === 1, '预览渲染二维码画布');
    check((await page.locator('[data-testid="pv-list-item-0"]').innerText()) === 'PROFILE RUN', '预览渲染列表控件');
    check((await page.locator('[data-testid="pv-roller-opt-0"]').innerText()) === 'LOW', '预览滚轮使用修改后的选项');
    await page.waitForTimeout(1200);
    await page.click('[data-testid="debug-tab-flows"]');
    await page.waitForTimeout(200);
    const simFlows = await page.locator('[data-testid="sim-flows"]').innerText();
    check(simFlows.includes('超温联锁') && simFlows.includes('运行计时') && /执行 [1-9]\d* 次/.test(simFlows), '预览流程调试面板显示流程与执行次数', simFlows.replace(/\n/g, ' ').slice(0, 140));
    await page.click('[data-testid="debug-tab-comm"]');
    await page.waitForTimeout(200);
    const simComm = await page.locator('[data-testid="sim-comm"]').innerText();
    check(simComm.includes('温控器 Modbus RTU') && simComm.includes('E2E TCP PLC'), '预览通信面板显示连接与请求帧预览', simComm.replace(/\n/g, ' ').slice(0, 140));
    await page.locator('[data-widget-id="tpl_oven_btn_set"]').click();
    await page.waitForTimeout(400);
    check((await page.locator('[data-testid="preview-stage"]').getAttribute('data-page-name')) === '运行设置', '点击 SETTINGS 跳转到运行设置页');
    check((await page.locator('[data-testid="pv-cal-day-21"]').count()) === 1, '预览渲染日历控件日期格');
    check((await page.locator('[data-testid="pv-table-0-0"]').count()) === 1, '预览渲染表格控件单元格');
    await page.click('[data-testid="sim-exit"]');
    await page.waitForSelector('[data-testid="preview-overlay"]', { state: 'detached' });

    // ---- 10.8 AI 助手（使用本地 mock 接口验证完整链路，不访问外网） ----
    const mockBase = BASE_URL.replace(/\/+$/, '') + '/mock-ai/v1';
    const aiUserC = '#include "ui_user.h"\n#include "ui.h"\n#include "port/ui_port.h"\n\nvoid ui_user_init(void)\n{\n    /* AI generated user init */\n    ui_port_log("ai user init ok");\n}\n';
    const aiUserH = '#ifndef UI_USER_H\n#define UI_USER_H\n#include <stdint.h>\n#include <stdbool.h>\n\nvoid ui_user_init(void);\n\n#endif\n';
    const aiProject = {
      name: 'AI 生成工程',
      screen: { preset: '800x480', baseWidth: 800, baseHeight: 480, orientation: 'landscape', colorFormat: 'RGB565' },
      startPageId: 'ai_p1',
      pages: [{
        id: 'ai_p1', name: 'AI 主页', background: '@page',
        widgets: [{ id: 'ai_lbl', type: 'label', name: 'AI 标签', x: 20, y: 20, w: 200, h: 30, text: 'AI OK', color: '#e6eef9', fontSize: 18 }],
      }],
      variables: [],
    };
    const aiCalls = [];
    await page.route('**/mock-ai/v1/chat/completions', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}');
      aiCalls.push(body);
      const sys = (body.messages && body.messages[0] && body.messages[0].content) || '';
      let content;
      if (sys.includes('connectivity test')) content = 'OK';
      else if (sys.includes('ui_user.c / ui_user.h')) content = JSON.stringify({ c: aiUserC, h: aiUserH });
      else if (sys.includes('工程诊断助手')) content = '校验解释：当前工程没有错误，可继续导出。';
      else content = JSON.stringify(aiProject);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ model: 'mock-model', choices: [{ message: { content } }], usage: { total_tokens: 321 } }),
      });
    });
    await page.click('[data-testid="menu-tools"]');
    await page.click('[data-testid="menu-ai"]');
    await page.waitForSelector('[data-testid="modal-ai"]');
    await page.click('[data-testid="ai-test"]');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="ai-notice"]').innerText()).includes('请先填写'), '未配置 API Key 时 AI 功能给出明确提示');
    await page.fill('[data-testid="ai-base-url"]', mockBase);
    await page.fill('[data-testid="ai-model"]', 'mock-model');
    await page.fill('[data-testid="ai-api-key"]', 'sk-e2e-secret-key');
    await page.click('[data-testid="ai-save"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="ai-notice"]').innerText()).includes('配置已保存'), '保存 AI 配置到本机浏览器');
    const lsCfg = await page.evaluate(() => localStorage.getItem('touchui.ai.v1'));
    check(!!lsCfg && lsCfg.includes('mock-model') && lsCfg.includes('sk-e2e-secret-key'), 'API 配置保存在 localStorage touchui.ai.v1');
    await page.click('[data-testid="ai-clear"]');
    await page.waitForTimeout(150);
    check((await page.evaluate(() => localStorage.getItem('touchui.ai.v1'))) === null, '清除 Key 后 localStorage 配置被移除');
    await page.fill('[data-testid="ai-api-key"]', 'sk-e2e-secret-key');
    await page.click('[data-testid="ai-save"]');
    await page.waitForTimeout(150);
    await page.click('[data-testid="ai-test"]');
    await page.waitForSelector('[data-testid="ai-notice"]:has-text("连接成功")', { timeout: 10000 });
    check((await page.locator('[data-testid="ai-notice"]').innerText()).includes('mock-model'), '测试连接调用 mock 接口并显示模型与耗时');
    await page.click('[data-testid="ai-tab-usercode"]');
    await page.click('[data-testid="ai-usercode-generate"]');
    await page.waitForSelector('[data-testid="ai-usercode-result"]', { timeout: 10000 });
    check((await page.inputValue('[data-testid="ai-usercode-preview"]')).includes('AI generated user init'), 'AI 生成 ui_user.c 草稿并可预览');
    await page.click('[data-testid="ai-usercode-apply"]');
    await page.waitForTimeout(200);
    await page.click('[data-testid="ai-tab-explain"]');
    await page.click('[data-testid="ai-explain"]');
    await page.waitForSelector('[data-testid="ai-explain-text"]', { timeout: 10000 });
    check((await page.inputValue('[data-testid="ai-explain-text"]')).includes('校验解释'), 'AI 解释工程校验问题输出说明');
    await page.click('[data-testid="ai-tab-project"]');
    await page.fill('[data-testid="ai-instruction"]', '生成一个最小工程');
    await page.click('[data-testid="ai-generate"]');
    await page.waitForSelector('[data-testid="ai-project-result"]', { timeout: 10000 });
    const aiResultText = await page.locator('[data-testid="ai-project-result"]').innerText();
    check(/页面 2 → 1/.test(aiResultText) && /控件 \d+ → 1/.test(aiResultText), 'AI 返回工程经校验后显示待应用摘要', aiResultText.replace(/\n/g, ' ').slice(0, 140));
    await page.click('[data-testid="ai-apply"]');
    await page.waitForSelector('[data-testid="modal-ai"]', { state: 'detached' });
    await page.waitForTimeout(350);
    check((await page.inputValue('[data-testid="project-name"]')) === 'AI 生成工程' && (await pageCount()) === 1 && (await widgetCount()) === 1, '应用 AI 工程后替换当前工程（1 页 / 1 控件）');
    check(aiCalls.length === 4, 'AI 请求共发起 4 次（连接测试 / 用户代码 / 解释 / 工程生成）', String(aiCalls.length));
    const [aiDl] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="tb-save"]'),
    ]);
    const AI_SAVED = path.join(ROOT, 'exports', 'e2e-ai-project.touchui.json');
    await aiDl.saveAs(AI_SAVED);
    const aiSavedRaw = fs.readFileSync(AI_SAVED, 'utf8');
    const aiSavedObj = JSON.parse(aiSavedRaw);
    check(aiSavedObj.name === 'AI 生成工程' && aiSavedObj.pages.length === 1, '保存 AI 应用的工程 JSON 内容正确');
    check(aiSavedObj.userCode && aiSavedObj.userCode.c.includes('AI generated user init'), 'AI 生成的 ui_user.c 已写入工程 userCode');
    check(!aiSavedRaw.includes('sk-e2e-secret-key') && !aiSavedRaw.includes(mockBase), '保存的工程 JSON 不包含 API Key 与接口地址');
    await page.unroute('**/mock-ai/v1/chat/completions');

    section('11. 1.2 新功能：自定义图形编辑器 / 串口调试 / 3D 姿态与陀螺仪模拟');
    // ---- 11.1 新建 1.2 测试工程并准备变量 ----
    await page.click('[data-testid="menu-file"]');
    await page.click('[data-testid="menu-new"]');
    await page.waitForSelector('[data-testid="modal-newproject"]');
    await page.click('[data-testid="newproject-blank"]');
    await page.fill('[data-testid="newproject-name"]', 'E2E 1.2 集成工程');
    await page.click('[data-testid="preset-800x480"]');
    await page.click('[data-testid="newproject-create"]');
    await page.waitForSelector('[data-testid="modal-newproject"]', { state: 'detached' });
    await page.waitForTimeout(300);
    check((await pageCount()) === 1 && (await widgetCount()) === 0, '新建 1.2 空白工程（1 页 / 0 控件 / 800×480）');
    await page.click('[data-testid="tab-variables"]');
    await page.waitForTimeout(150);
    await page.click('[data-testid="add-variable"]');
    await page.click('[data-testid="add-variable"]');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid^="var-card-"]').count()) === 2, '新建 2 个变量用于陀螺仪通道映射');
    await page.click('[data-testid="tab-controls"]');

    // ---- 11.2 扩展中心：自定义图形库 + 矢量编辑器 ----
    await page.click('[data-testid="tb-extensions"]');
    await page.waitForSelector('[data-testid="modal-extensions"]');
    check((await page.locator('[data-testid="ext-shape-list"] .ext-lib-item').count()) === 0, '新工程自定义图形库初始为空');
    check((await page.locator('[data-testid^="ext-vertex-"]').count()) === 7 && (await page.inputValue('[data-testid="ext-name"]')) === '标注框', '矢量编辑器默认载入「标注框」预设（7 个顶点）');
    await page.click('[data-testid="ext-preset-2"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="ext-shape-list"] .ext-lib-item').count()) === 1 && (await page.inputValue('[data-testid="ext-name"]')) === '心形', '从预设添加「心形」到图形库');
    check((await page.locator('[data-testid^="ext-vertex-"]').count()) === 28, '心形载入 28 个归一化顶点');
    await page.click('[data-testid="ext-mode-add"]');
    const edBox = await page.locator('[data-testid="ext-editor"]').boundingBox();
    await page.mouse.click(edBox.x + edBox.width * 0.5, edBox.y + edBox.height * 0.5);
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid^="ext-vertex-"]').count()) === 29, '添加顶点模式点击画布追加顶点（29 个）');
    check((await page.locator('[data-testid="ext-vx"]').count()) === 1, '新增顶点自动选中并显示坐标输入');
    await page.fill('[data-testid="ext-vx"]', '0.52');
    await page.fill('[data-testid="ext-vy"]', '0.48');
    await page.waitForTimeout(120);
    check((await page.inputValue('[data-testid="ext-vx"]')) === '0.52' && (await page.inputValue('[data-testid="ext-vy"]')) === '0.48', '右侧坐标输入精确编辑选中顶点');
    await page.click('[data-testid="ext-remove-vertex"]');
    await page.waitForTimeout(120);
    check((await page.locator('[data-testid^="ext-vertex-"]').count()) === 28, '删点恢复 28 个顶点');
    await page.click('[data-testid="ext-mode-move"]');
    await page.click('[data-testid="ext-vertex-9"]');
    const vx0 = await page.inputValue('[data-testid="ext-vx"]');
    const vBox = await page.locator('[data-testid="ext-vertex-9"]').boundingBox();
    await page.mouse.move(vBox.x + vBox.width / 2, vBox.y + vBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(vBox.x + vBox.width / 2 + 18, vBox.y + vBox.height / 2 + 14, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const vx1 = await page.inputValue('[data-testid="ext-vx"]');
    check(vx1 !== vx0, '矢量编辑器内拖拽顶点改变坐标', `${vx0} -> ${vx1}`);
    await page.fill('[data-testid="ext-name"]', '心形徽标');
    await page.click('[data-testid="ext-save"]');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="ext-shape-list"]').innerText()).includes('心形徽标'), '保存自定义图形到图形库');
    await page.click('[data-testid="ext-closed-false"]');
    await page.click('[data-testid="ext-insert"]');
    await page.waitForSelector('[data-testid="modal-extensions"]', { state: 'detached' });
    await page.waitForTimeout(300);
    check((await widgetCount()) === 1 && (await selectedCount()) === 1, '自定义图形插入画布生成 shape 控件并自动选中');
    check((await page.inputValue('[data-testid="shape-kind"]')) === 'line', '开放图形插入为 line 折线控件');
    check((await page.inputValue('[data-testid="shape-points-editor"]')).trim().split('\n').length === 28, '折线控件保留 28 个顶点');

    // ---- 11.3 图形属性编辑 + 设计画布顶点手柄拖拽 ----
    await page.selectOption('[data-testid="shape-kind"]', 'polygon');
    await page.waitForTimeout(150);
    await page.fill('[data-testid="shape-points-editor"]', '0.500, 0.050\n0.950, 0.500\n0.500, 0.950\n0.050, 0.500');
    await page.locator('[data-testid="shape-points-editor"]').blur();
    await page.waitForTimeout(200);
    const ptsText = await page.inputValue('[data-testid="shape-points-editor"]');
    check(ptsText.trim().split('\n').length === 4 && ptsText.includes('0.950, 0.500'), '顶点文本编辑为 4 点菱形并保存', ptsText.replace(/\n/g, ' | '));
    // 画布顶点手柄拖拽：先切到 100% 缩放，按 fit/zoom100 公式换算屏幕坐标
    await page.click('.zoom-label');
    await page.waitForTimeout(250);
    const vertexScreen = await page.evaluate(() => {
      const c = document.querySelector('[data-testid="canvas"]');
      const r = c.getBoundingClientRect();
      const panX = Math.round((c.clientWidth - 800) / 2);
      const panY = Math.round((c.clientHeight - 480) / 2);
      // 新插入的 shape 控件：x=330, y=180, w=140, h=120；顶点 0 归一化 (0.5, 0.05)
      return { x: r.left + panX + 330 + 0.5 * 140, y: r.top + panY + 180 + 0.05 * 120 };
    });
    await page.mouse.move(vertexScreen.x, vertexScreen.y);
    await page.mouse.down();
    await page.mouse.move(vertexScreen.x + 30, vertexScreen.y + 40, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const firstLine = (await page.inputValue('[data-testid="shape-points-editor"]')).trim().split('\n')[0];
    const firstPt = firstLine.split(',').map((n) => Number(n.trim()));
    check(Math.abs(firstPt[0] - 0.714) < 0.03 && Math.abs(firstPt[1] - 0.383) < 0.04, '设计画布拖拽顶点手柄更新归一化顶点', firstLine);
    // 旋转角度
    await page.locator('[data-testid="shape-rotation-range"]').evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '30');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(200);
    const rotNum = await page.locator('.field-row').filter({ has: page.locator('label[title="旋转角度"]') }).locator('input[type="number"]').inputValue();
    check(rotNum === '30', '图形属性面板设置旋转角度 30°', rotNum);

    // ---- 11.4 串口调试：内置回环 Modbus 从站 ----
    await page.click('[data-testid="tb-serial"]');
    await page.waitForSelector('[data-testid="modal-serial"]');
    check((await page.locator('[data-testid="serial-status"]').innerText()) === '回环模拟就绪', '串口调试默认进入回环模拟模式');
    await page.click('[data-testid="serial-send"]');
    await page.waitForTimeout(300);
    const rowDirs = await page.locator('[data-testid="serial-row"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-dir')));
    check(rowDirs.includes('tx') && rowDirs.includes('rx') && rowDirs.includes('decode'), '回环发送生成 TX / RX / 解码日志', rowDirs.join(','));
    const decodeText = await page.locator('[data-testid="serial-last-decode"]').innerText();
    check(decodeText.includes('sim_raw = 25') && decodeText.includes('250'), '响应解码显示原始值 250 与换算值 25', decodeText.replace(/\n/g, ' '));
    // 非法 HEX：给出输入错误提示并记录错误日志
    await page.fill('[data-testid="serial-input"]', 'ZZ 01');
    await page.click('[data-testid="serial-send"]');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="serial-row"][data-dir="error"]').count()) >= 1 && (await page.locator('.serial-send + .warn-text, .serial-console .warn-text').count()) >= 1, '非法 HEX 输入被拦截并记录错误日志');
    // 示例帧按钮恢复默认请求帧
    await page.click('[data-testid="serial-demo"]');
    await page.waitForTimeout(150);
    check((await page.inputValue('[data-testid="serial-input"]')) === '01 03 00 00 00 01', '「填入示例请求帧」恢复默认 RTU 帧');
    // 文本模式发送非 Modbus 数据：回环从站不应答并给出错误提示
    await page.click('[data-testid="serial-fmt-text"]');
    await page.fill('[data-testid="serial-input"]', 'HELLO');
    await page.click('[data-testid="serial-send"]');
    await page.waitForTimeout(250);
    const errRows = await page.locator('[data-testid="serial-row"][data-dir="error"]').count();
    check(errRows >= 2, '文本帧在 Modbus 回环从站上给出未应答错误', String(errRows));
    await page.click('[data-testid="serial-fmt-hex"]');
    await page.click('[data-testid="serial-clear"]');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="serial-row"]').count()) === 0, '清空串口收发日志');
    // 真实串口模式：无设备时仅切换状态提示，不阻塞界面
    await page.click('[data-testid="serial-mode-hardware"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="serial-status"]').innerText()) === '真实串口未连接', '切换到真实串口模式显示未连接状态');
    await page.click('[data-testid="serial-mode-loopback"]');
    await page.waitForTimeout(120);
    await page.click('[data-testid="modal-serial"] [data-testid="modal-close"]');
    await page.waitForSelector('[data-testid="modal-serial"]', { state: 'detached' });

    // ---- 11.5 3D 姿态 / 陀螺仪模拟 ----
    await page.click('[data-testid="tb-imu"]');
    await page.waitForSelector('[data-testid="modal-imu"]');
    check((await page.locator('[data-testid="imu-mode-badge"]').innerText()) === '手动姿态', '陀螺仪模拟默认手动姿态模式');
    check((await page.locator('[data-testid="imu-roll-value"]').innerText()).startsWith('18.0') && (await page.locator('[data-testid="imu-yaw-value"]').innerText()).startsWith('24.0'), '九通道面板显示默认姿态角 18.0 / 24.0');
    check((await page.locator('[data-testid="imu-canvas"]').boundingBox()).width > 200, '3D 姿态场景画布正常渲染');
    await page.selectOption('[data-testid="imu-map-roll"]', { index: 1 });
    await page.selectOption('[data-testid="imu-map-yaw"]', { index: 2 });
    await page.waitForTimeout(200);
    check((await page.locator('.modal-footer .left').innerText()).includes('变量映射 2 / 9') && (await page.locator('[data-testid="imu-ch-roll"]').getAttribute('class')).includes('mapped'), '将 Roll / Yaw 映射到工程变量（2 / 9）');
    // 匀速旋转模式：角速度与航向随时间变化
    await page.click('[data-testid="imu-mode-spin"]');
    await page.waitForTimeout(700);
    check((await page.locator('[data-testid="imu-mode-badge"]').innerText()) === '匀速旋转', '切换到匀速旋转模式');
    const gzVal = parseFloat(await page.locator('[data-testid="imu-gz-value"]').innerText());
    check(Math.abs(gzVal) > 50, '匀速旋转产生非零 Z 轴角速度', String(gzVal));
    await page.click('[data-testid="imu-toggle-run"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="imu-mode-badge"]').innerText()).includes('已暂停') && (await page.locator('[data-testid="imu-toggle-run"]').innerText()).includes('继续'), '暂停姿态模拟时钟');
    await page.click('[data-testid="imu-toggle-run"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="imu-mode-badge"]').innerText()) === '匀速旋转', '继续姿态模拟时钟');
    // 手动编辑姿态角
    await page.fill('[data-testid="imu-roll-input"]', '45');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="imu-mode-badge"]').innerText()) === '手动姿态' && (await page.locator('[data-testid="imu-roll-value"]').innerText()).startsWith('45.0'), '手动修改 Roll = 45° 自动切回手动姿态');
    await page.fill('[data-testid="imu-yaw-input"]', '10');
    await page.waitForTimeout(150);
    // 在 3D 画布上水平拖拽：dx = 40px -> yaw + 20°
    const imuBox = await page.locator('[data-testid="imu-canvas"]').boundingBox();
    await page.mouse.move(imuBox.x + imuBox.width / 2, imuBox.y + imuBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(imuBox.x + imuBox.width / 2 + 40, imuBox.y + imuBox.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    const draggedYaw = parseFloat(await page.locator('[data-testid="imu-yaw-value"]').innerText());
    check(Math.abs(draggedYaw - 30) < 2, '在 3D 场景上拖拽改变航向角（+20°）', String(draggedYaw));
    await page.click('[data-testid="imu-reset"]');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid="imu-roll-value"]').innerText()).startsWith('18.0') && (await page.locator('.modal-footer .left').innerText()).includes('变量映射 2 / 9'), '重置姿态保留变量映射');
    // 切到匀速旋转后进入运行预览，验证姿态写入变量与「姿态」调试标签
    await page.click('[data-testid="imu-mode-spin"]');
    await page.waitForTimeout(250);
    await page.click('[data-testid="imu-goto-preview"]');
    await page.waitForSelector('[data-testid="modal-imu"]', { state: 'detached' });
    await page.waitForSelector('[data-testid="preview-overlay"]');
    await page.waitForTimeout(900);
    await page.click('[data-testid="debug-tab-imu"]');
    await page.waitForSelector('[data-testid="sim-imu"]');
    check((await page.locator('[data-testid="sim-imu-canvas"]').boundingBox()).width > 100, '预览「姿态」标签渲染 3D 姿态画布');
    const simImuText = await page.locator('[data-testid="sim-imu"]').innerText();
    check(simImuText.includes('匀速旋转') && simImuText.includes('映射 2 / 9') && simImuText.includes('→ var_1'), '预览姿态面板显示模式、映射通道与目标变量', simImuText.replace(/\n/g, ' ').slice(0, 160));
    const yawA = await page.locator('[data-testid="sim-imu-yaw"]').innerText();
    await page.waitForTimeout(700);
    const yawB = await page.locator('[data-testid="sim-imu-yaw"]').innerText();
    check(yawA !== yawB, '预览运行中陀螺仪姿态随仿真时钟推进并写入变量', `${yawA.replace(/\n/g, ' ')} -> ${yawB.replace(/\n/g, ' ')}`);
    await page.click('[data-testid="sim-exit"]');
    await page.waitForSelector('[data-testid="preview-overlay"]', { state: 'detached' });
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-11-v12-integrated.png') });

    section('12. 1.3 新功能：目标 UI 多级菜单控件 menu（菜单树编辑 / 预览交互 / 导出 lv_menu）');
    // ---- 12.1 准备第二个页面（用于菜单 goto_page 动作） ----
    await page.click('[data-testid="tab-pages"]');
    await page.click('[data-testid="add-page"]');
    await page.waitForTimeout(250);
    check((await pageCount()) === 2, '新建第 2 个页面用于菜单跳转动作');
    await clickRow('[data-testid="page-item-0"]');
    await page.waitForTimeout(200);
    check((await widgetCount()) === 1, '切回第 1 页（含 1 个 shape 控件）');
    // 新增独立变量 var_3（避开第 11 段映射到陀螺仪仿真的 var_1 / var_2）
    await page.click('[data-testid="tab-variables"]');
    await page.click('[data-testid="add-variable"]');
    await page.waitForTimeout(200);
    check((await page.locator('[data-testid^="var-card-"]').count()) === 3, '新增第 3 个变量 var_3 用于菜单 set_var 动作');

    // ---- 12.2 控件库添加菜单控件并检查默认属性 / 菜单树编辑器 ----
    await page.click('[data-testid="tab-controls"]');
    check((await page.locator('[data-testid="lib-menu"]').count()) === 1, '控件库「高级控件」分组包含多级菜单 menu');
    await page.click('[data-testid="lib-menu"]');
    await page.waitForTimeout(250);
    check((await widgetCount()) === 2 && (await selectedCount()) === 1, '添加菜单控件后控件数 +1 并自动选中');
    check((await page.inputValue('[data-testid="menu-title"]')) === '主菜单', '菜单控件默认根标题「主菜单」');
    check(!(await page.isChecked('[data-testid="menu-root-back"]')), '菜单控件默认不启用根返回按钮');
    check((await page.locator('[data-testid="menu-tree-editor"]').count()) === 1, '属性面板显示菜单树编辑器');
    const summary0 = await page.locator('[data-testid="menu-tree-summary"]').innerText();
    check(summary0.includes('共 8 项') && summary0.includes('最大 3 级'), '默认菜单树 8 项 / 最大 3 级', summary0);
    const rowCount0 = await page.locator('[data-testid="menu-tree"] .menu-tree-row').count();
    check(rowCount0 === 8, '菜单树渲染 8 行（含各级子项）', String(rowCount0));
    const depthCounts = await page.locator('[data-testid="menu-tree"] .menu-tree-row').evaluateAll((rows) => {
      const m = { 1: 0, 2: 0, 3: 0 };
      for (const r of rows) m[r.getAttribute('data-depth')] = (m[r.getAttribute('data-depth')] || 0) + 1;
      return m;
    });
    check(depthCounts[1] === 3 && depthCounts[2] === 3 && depthCounts[3] === 2, '默认菜单层级分布 3 / 3 / 2', JSON.stringify(depthCounts));
    check((await page.inputValue('[data-testid="menu-entry-label-mi_motor_start"]')) === '启动电机', '默认叶子条目名称「启动电机」');
    check((await page.inputValue('[data-testid="menu-entry-action-mi_motor_start"]')) === 'call_c' && (await page.inputValue('[data-testid="menu-entry-fn-mi_motor_start"]')) === 'Motor_Start', '默认叶子动作：call_c Motor_Start');
    check((await page.locator('[data-testid="menu-entry-submenu-mi_run"]').count()) === 1, '含子项的条目显示「子菜单」标记');
    check((await page.locator('[data-testid="menu-entry-action-mi_run"]').count()) === 0, '子菜单条目不可配置动作');

    // ---- 12.3 属性编辑：根标题 / 根返回按钮 / 条目改名 / 动作切换 / 增删 / 移动 ----
    await page.fill('[data-testid="menu-title"]', 'E2E 主菜单');
    await page.waitForTimeout(120);
    check((await page.inputValue('[data-testid="menu-title"]')) === 'E2E 主菜单', '修改菜单根标题');
    await page.check('[data-testid="menu-root-back"]');
    await page.waitForTimeout(120);
    check(await page.isChecked('[data-testid="menu-root-back"]'), '启用根页面返回按钮');

    await page.fill('[data-testid="menu-entry-label-mi_motor_start"]', '启动电机E2E');
    await page.waitForTimeout(120);
    check((await page.inputValue('[data-testid="menu-entry-label-mi_motor_start"]')) === '启动电机E2E', '修改叶子条目名称');

    // mi_back：go_back → goto_page（选择第 2 页）并改名
    await page.selectOption('[data-testid="menu-entry-action-mi_back"]', 'goto_page');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="menu-entry-page-mi_back"]').count()) === 1, '切换为「跳转页面」后出现页面选择');
    await page.selectOption('[data-testid="menu-entry-page-mi_back"]', { index: 1 });
    await page.fill('[data-testid="menu-entry-label-mi_back"]', '打开第 2 页');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="menu-entry-page-mi_back"] option:checked').innerText()) === '页面 2', 'goto_page 目标选择第 2 页');

    // mi_param_temp：无动作 → call_c（输入函数名）→ set_var（选择变量并填值）
    await page.selectOption('[data-testid="menu-entry-action-mi_param_temp"]', 'call_c');
    await page.waitForTimeout(120);
    await page.fill('[data-testid="menu-entry-fn-mi_param_temp"]', 'E2E_Menu_Cb');
    await page.waitForTimeout(120);
    check((await page.inputValue('[data-testid="menu-entry-fn-mi_param_temp"]')) === 'E2E_Menu_Cb', '叶子条目切换为 call_c 并填写函数名');
    await page.selectOption('[data-testid="menu-entry-action-mi_param_temp"]', 'set_var');
    await page.waitForTimeout(120);
    await page.selectOption('[data-testid="menu-entry-var-mi_param_temp"]', { label: 'var_3' });
    await page.fill('[data-testid="menu-entry-value-mi_param_temp"]', '42');
    await page.waitForTimeout(120);
    check((await page.inputValue('[data-testid="menu-entry-value-mi_param_temp"]')) === '42'
      && (await page.locator('[data-testid="menu-entry-var-mi_param_temp"] option:checked').innerText()) === 'var_3', '叶子条目切换为 set_var（var_3 = 42）');

    // 添加子项 → 父项变为子菜单；删除子项 → 恢复为叶子
    await page.click('[data-testid="menu-entry-add-child-mi_run_mode"]');
    await page.waitForTimeout(150);
    let summary = await page.locator('[data-testid="menu-tree-summary"]').innerText();
    check(summary.includes('共 9 项') && (await page.locator('[data-testid="menu-entry-submenu-mi_run_mode"]').count()) === 1
      && (await page.locator('[data-testid="menu-entry-action-mi_run_mode"]').count()) === 0, '为叶子条目添加子项后成为子菜单（共 9 项）', summary);
    const addedChildIdx = await page.locator('[data-testid="menu-tree"] .menu-tree-row[data-depth="3"]').evaluateAll((rows) => rows.findIndex((r) => r.querySelector('input[data-testid^="menu-entry-label-"]')?.value === '子菜单项'));
    check(addedChildIdx >= 0, '新子项以默认名称「子菜单项」出现在第 3 级');
    await page.locator('[data-testid="menu-tree"] .menu-tree-row[data-depth="3"]').nth(addedChildIdx).locator('[data-testid^="menu-entry-remove-"]').click();
    await page.waitForTimeout(150);
    summary = await page.locator('[data-testid="menu-tree-summary"]').innerText();
    check(summary.includes('共 8 项') && (await page.locator('[data-testid="menu-entry-action-mi_run_mode"]').count()) === 1, '删除子项后恢复为可配置动作的叶子（共 8 项）', summary);

    // 添加 / 删除顶级项
    await page.click('[data-testid="menu-entry-add-root"]');
    await page.waitForTimeout(150);
    summary = await page.locator('[data-testid="menu-tree-summary"]').innerText();
    const rootRowsAfterAdd = await page.locator('[data-testid="menu-tree"] .menu-tree-row[data-depth="1"]').count();
    check(summary.includes('共 9 项') && rootRowsAfterAdd === 4, '添加顶级菜单项（共 9 项 / 根层 4 项）', summary);
    await page.locator('[data-testid="menu-tree"] .menu-tree-row[data-depth="1"]').last().locator('[data-testid^="menu-entry-remove-"]').click();
    await page.waitForTimeout(150);
    summary = await page.locator('[data-testid="menu-tree-summary"]').innerText();
    check(summary.includes('共 8 项') && (await page.locator('[data-testid="menu-tree"] .menu-tree-row[data-depth="1"]').count()) === 3, '删除顶级菜单项（回到 8 项 / 根层 3 项）', summary);

    // 同级移动：下移再上移恢复
    const firstRootLabel = () => page.locator('[data-testid="menu-tree"] .menu-tree-row[data-depth="1"]').first().locator('input[data-testid^="menu-entry-label-"]').first().inputValue();
    check((await firstRootLabel()) === '运行控制', '根层首项初始为「运行控制」');
    await page.click('[data-testid="menu-entry-down-mi_run"]');
    await page.waitForTimeout(150);
    check((await firstRootLabel()) === '参数设置', '下移「运行控制」后根层首项变为「参数设置」');
    await page.click('[data-testid="menu-entry-up-mi_run"]');
    await page.waitForTimeout(150);
    check((await firstRootLabel()) === '运行控制', '上移「运行控制」恢复根层顺序');
    // 为预览保留一个新增的第 3 级子菜单：工作模式 → 子菜单项
    await page.click('[data-testid="menu-entry-add-child-mi_run_mode"]');
    await page.waitForTimeout(150);
    check((await page.locator('[data-testid="menu-tree-summary"]').innerText()).includes('共 9 项')
      && (await page.locator('[data-testid="menu-entry-submenu-mi_run_mode"]').count()) === 1
      && (await page.locator('[data-testid="menu-tree"] .menu-tree-row[data-depth="3"]').count()) === 3, '再次添加子项形成第 3 级子菜单（共 9 项 / 3 级 3 项）');
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-12-v13-menu-editor.png') });

    // ---- 12.4 运行预览：多级菜单交互、动作与返回按钮 ----
    await page.click('[data-testid="tb-run"]');
    await page.waitForSelector('[data-testid="preview-overlay"]');
    await page.waitForSelector('[data-testid="preview-stage"]');
    await page.waitForTimeout(450);
    check((await page.locator('[data-testid="preview-stage"]').getAttribute('data-page-name')) === '主页面', '预览从主页面开始');
    const pvMenu = page.locator('[data-widget-type="menu"]');
    check((await pvMenu.count()) === 1, '预览渲染菜单控件');
    check((await pvMenu.locator('[data-testid="pv-menu-title"]').innerText()) === 'E2E 主菜单', '预览标题栏显示根标题「E2E 主菜单」');
    check((await pvMenu.locator('[data-testid="pv-menu-back"]').count()) === 1, '启用根返回按钮时预览显示返回按钮');
    check((await pvMenu.locator('[data-testid^="pv-menu-item-"]').count()) === 3, '预览根层显示 3 个菜单项');
    check((await pvMenu.locator('[data-testid="pv-menu-item-0"]').innerText()).includes('运行控制'), '预览根层第 1 项为「运行控制」');
    // 根层点击返回按钮：不弹栈、标题不变
    await pvMenu.locator('[data-testid="pv-menu-back"]').click();
    await page.waitForTimeout(150);
    check((await pvMenu.locator('[data-testid="pv-menu-title"]').innerText()) === 'E2E 主菜单', '根层点击返回按钮不切换页面');

    // 进入子菜单：运行控制 → 工作模式（新增子项）→ 返回
    await pvMenu.locator('[data-testid="pv-menu-item-0"]').click();
    await page.waitForTimeout(150);
    check((await pvMenu.locator('[data-testid="pv-menu-title"]').innerText()) === '运行控制' && (await pvMenu.locator('[data-testid^="pv-menu-item-"]').count()) === 2, '点击子菜单进入第 2 级「运行控制」（2 项）');
    await pvMenu.locator('[data-testid="pv-menu-item-1"]').click();
    await page.waitForTimeout(150);
    check((await pvMenu.locator('[data-testid="pv-menu-title"]').innerText()) === '工作模式'
      && (await pvMenu.locator('[data-testid="pv-menu-item-0"]').innerText()).includes('子菜单项'), '第 2 级子菜单进入第 3 级（显示新增的「子菜单项」）');
    await pvMenu.locator('[data-testid="pv-menu-back"]').click();
    await page.waitForTimeout(150);
    check((await pvMenu.locator('[data-testid="pv-menu-title"]').innerText()) === '运行控制', '返回按钮从第 3 级退回第 2 级');
    // 进入 电机控制 → 启动电机E2E（call_c）
    await pvMenu.locator('[data-testid="pv-menu-item-0"]').click();
    await page.waitForTimeout(150);
    check((await pvMenu.locator('[data-testid="pv-menu-title"]').innerText()) === '电机控制'
      && (await pvMenu.locator('[data-testid="pv-menu-item-0"]').innerText()).includes('启动电机E2E'), '进入第 3 级「电机控制」，条目名称已更新');
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-12-v13-menu-preview.png') });
    await pvMenu.locator('[data-testid="pv-menu-item-0"]').click();
    await page.waitForTimeout(200);
    await page.click('[data-testid="debug-tab-calls"]');
    await page.waitForSelector('[data-testid="sim-calls"]');
    check((await page.locator('[data-testid="sim-calls"]').innerText()).includes('Motor_Start'), '菜单叶子条目执行动作：记录 C 函数 Motor_Start 调用');
    await page.click('[data-testid="debug-tab-log"]');
    check((await page.locator('[data-testid="sim-log"]').innerText()).includes('启动电机E2E'), '事件日志记录菜单条目点击');
    // 返回根层
    await pvMenu.locator('[data-testid="pv-menu-back"]').click();
    await page.waitForTimeout(150);
    await pvMenu.locator('[data-testid="pv-menu-back"]').click();
    await page.waitForTimeout(150);
    check((await pvMenu.locator('[data-testid="pv-menu-title"]').innerText()) === 'E2E 主菜单', '逐级返回回到根层「E2E 主菜单」');

    // 参数设置 → 目标温度（set_var var_3 = 42）
    await pvMenu.locator('[data-testid="pv-menu-item-1"]').click();
    await page.waitForTimeout(150);
    check((await pvMenu.locator('[data-testid="pv-menu-title"]').innerText()) === '参数设置', '进入子菜单「参数设置」');
    await pvMenu.locator('[data-testid="pv-menu-item-0"]').click();
    await page.waitForTimeout(200);
    await page.click('[data-testid="debug-tab-vars"]');
    await page.waitForSelector('[data-testid="sim-vars"]');
    const var3Val = await page.inputValue('[data-testid="sim-var-var_3"]');
    check(var3Val === '42', '菜单 set_var 动作将 var_3 设为 42', `got "${var3Val}"`);
    await pvMenu.locator('[data-testid="pv-menu-back"]').click();
    await page.waitForTimeout(150);
    check((await pvMenu.locator('[data-testid="pv-menu-title"]').innerText()) === 'E2E 主菜单', '从「参数设置」返回根层');

    // 打开第 2 页（goto_page）
    await pvMenu.locator('[data-testid="pv-menu-item-2"]').click();
    await page.waitForTimeout(300);
    check((await page.locator('[data-testid="preview-stage"]').getAttribute('data-page-name')) === '页面 2', '菜单 goto_page 动作切换预览到第 2 页');
    check((await page.locator('[data-widget-type="menu"]').count()) === 0, '切换页面后菜单控件不再显示');
    // 重置仿真：回到起始页且菜单回到根层
    await page.click('[data-testid="sim-reset"]');
    await page.waitForTimeout(300);
    check((await page.locator('[data-testid="preview-stage"]').getAttribute('data-page-name')) === '主页面', '重置仿真回到起始页面');
    const pvMenuReset = page.locator('[data-widget-type="menu"]');
    check((await pvMenuReset.locator('[data-testid="pv-menu-title"]').innerText()) === 'E2E 主菜单'
      && (await pvMenuReset.locator('[data-testid^="pv-menu-item-"]').count()) === 3, '重置后菜单回到根层（3 项）');
    await page.click('[data-testid="sim-exit"]');
    await page.waitForSelector('[data-testid="preview-overlay"]', { state: 'detached' });
    await page.screenshot({ path: path.join(SHOT_DIR, 'e2e-12-v13-menu.png') });

    check(consoleErrors.length === 0, '浏览器控制台无错误', consoleErrors.join(' | ').slice(0, 300));
    check(pageErrors.length === 0, '页面无未捕获异常', pageErrors.join(' | ').slice(0, 300));

    fs.writeFileSync(path.join(RESULT_DIR, 'e2e-result.json'), JSON.stringify({
      date: new Date().toISOString(), browser: chrome, url: BASE_URL,
      exportMs, zipBytes: zipBuf.length, savedJsonBytes: savedRaw.length,
      passed, failed, steps,
    }, null, 2));
    console.log(`\nALL E2E PASSED: ${passed} checks, 0 failed（导出耗时 ${exportMs} ms）`);
  } finally {
    await browser.close();
    if (server) server.kill();
  }
}

main().catch((err) => {
  console.error('\n✘ E2E 失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});
