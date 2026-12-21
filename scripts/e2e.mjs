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
    for (const f of ['ui.c', 'ui_events.c', 'ui_variables.c', 'ui_user.c', 'ui_user_weak.c', 'screens/', 'fonts/', 'port/', 'README.md']) {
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
    check(zipNames.length === 30, '导出 ZIP 含 30 个文件', String(zipNames.length));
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
