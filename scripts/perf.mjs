/**
 * perf.mjs —— 1000 控件工程性能验证（Playwright + 本机 Chrome/Edge）
 *
 * 用法：node scripts/perf.mjs
 * 流程：生成一个 1 页面 / 1000 控件的合法 .touchui.json → 在浏览器中打开 →
 *       测量加载渲染、全选、缩放、批量移动、拖动平移画布、进入/退出仿真、导出 ZIP 的耗时与 JS 堆占用。
 * 说明：这是目标桌面浏览器（开发机）上的实测数据，不代表低端 PC 或嵌入式设备性能；
 *       阈值设置宽松，仅用于防止数量级退化（详见 docs/测试报告.md）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = process.env.E2E_URL || 'http://127.0.0.1:5173/';
const OUT_DIR = path.join(ROOT, 'exports', 'build-perf');
const PERF_JSON = path.join(ROOT, 'exports', 'perf-1000.touchui.json');
const PERF_ZIP = path.join(OUT_DIR, 'perf-1000-export.zip');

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

function buildPerfProject(count = 1000) {
  const types = ['label', 'button', 'value', 'switch', 'slider', 'bar', 'led', 'checkbox', 'panel', 'arc'];
  const widgets = [];
  for (let i = 0; i < count; i++) {
    const type = types[i % types.length];
    const col = i % 40;
    const row = Math.floor(i / 40);
    const w = { id: `pw_${i}`, type, name: `W${i}`, x: col * 20, y: row * 19, w: 18, h: 16, events: [] };
    if (type === 'label' || type === 'button' || type === 'checkbox') w.text = type[0].toUpperCase() + i;
    if (type === 'value') { w.value = i; w.decimals = 0; w.unit = ''; }
    if (type === 'slider') { w.min = 0; w.max = 100; w.value = i % 100; }
    if (type === 'bar') { w.min = 0; w.max = 100; w.value = i % 100; }
    if (type === 'arc') { w.min = 0; w.max = 100; w.value = i % 100; w.showValue = false; }
    if (type === 'panel') { w.bgOpacity = 60; w.borderWidth = 0; }
    widgets.push(w);
  }
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: 'proj-perf-1000',
    name: '性能验证 1000 控件',
    createdAt: now,
    updatedAt: now,
    screen: { preset: '800x480', baseWidth: 800, baseHeight: 480, orientation: 'landscape', colorFormat: 'RGB565' },
    pages: [{ id: 'page_perf', name: '性能页', background: '#0b1220', widgets }],
    variables: [],
    assets: [],
    userCode: { c: '#include "ui.h"\nvoid ui_user_init(void)\n{\n}\n', h: '#ifndef UI_USER_H\n#define UI_USER_H\nvoid ui_user_init(void);\n#endif\n' },
    startPageId: 'page_perf',
  };
}

async function waitServer(url, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function ensureServer() {
  if (await waitServer(BASE_URL, 1200)) return null;
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [viteBin, '--port', '5173', '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  if (!(await waitServer(BASE_URL, 30000))) { child.kill(); throw new Error('无法启动 Vite 开发服务器'); }
  return child;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(PERF_JSON, JSON.stringify(buildPerfProject(1000), null, 2));
  const server = await ensureServer();
  const chrome = findChrome();
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));

  const result = { date: new Date().toISOString(), browser: chrome, widgetCount: 1000, metrics: {}, notes: [] };
  const record = (name, ms, thresholdMs, extra = '') => {
    result.metrics[name] = { ms, thresholdMs, ...(extra ? { detail: extra } : {}) };
    console.log(`  ${name.padEnd(26)} ${String(ms).padStart(8)} ms   (阈值 ${thresholdMs} ms)${extra ? '  ' + extra : ''}`);
  };
  const statusText = () => page.locator('[data-testid="statusbar"]').innerText();
  const nextFrames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));

  try {
    console.log('== TouchUI Studio 1000 控件性能验证 ==');
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="canvas"]', { timeout: 30000 });
    await page.waitForTimeout(500);

    // 1. 打开 1000 控件工程
    let t0 = Date.now();
    await page.setInputFiles('[data-testid="open-project-input"]', PERF_JSON);
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="statusbar"]');
      return !!el && /当前：性能页（1000 控件）/.test(el.textContent || '');
    }, null, { timeout: 60000 });
    await nextFrames();
    const loadMs = Date.now() - t0;
    record('加载并渲染 1000 控件', loadMs, 15000);
    const st = await statusText();
    if (!/页面 1/.test(st) || !/800 × 480/.test(st)) throw new Error('性能工程加载状态异常：' + st.replace(/\n/g, ' | '));

    // 2. 空闲帧间隔（rAF 20 帧）
    const frameAvg = await page.evaluate(async () => {
      const deltas = [];
      let prev = performance.now();
      for (let i = 0; i < 21; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        if (i > 0) deltas.push(now - prev);
        prev = now;
      }
      return deltas.reduce((a, b) => a + b, 0) / deltas.length;
    });
    record('空闲平均帧间隔', Math.round(frameAvg * 100) / 100, 100, `≈ ${(1000 / frameAvg).toFixed(0)} FPS（无操作）`);

    // 3. 全选 1000 个控件
    await page.click('[data-testid="statusbar"]');
    t0 = Date.now();
    await page.keyboard.press('Control+a');
    await page.waitForFunction(() => /已选 1000/.test(document.querySelector('[data-testid="statusbar"]')?.textContent || ''), null, { timeout: 15000 });
    await nextFrames();
    const selectAllMs = Date.now() - t0;
    record('全选 1000 控件', selectAllMs, 5000);

    // 4. 缩放（Ctrl+= 放大一次 + Ctrl+0 适应）
    const zoomBefore = await page.evaluate(() => document.querySelector('[data-testid="statusbar"]')?.textContent || '');
    t0 = Date.now();
    await page.keyboard.press('Control+=');
    await page.waitForFunction((prev) => {
      const t = document.querySelector('[data-testid="statusbar"]')?.textContent || '';
      return t !== prev;
    }, zoomBefore, { timeout: 10000 });
    await nextFrames();
    const zoomMs = Date.now() - t0;
    record('放大一次（1000 控件重绘）', zoomMs, 5000);
    t0 = Date.now();
    await page.keyboard.press('Control+0');
    await nextFrames();
    record('适应画布 Ctrl+0', Date.now() - t0, 5000);

    // 5. 方向键整体移动 1000 个控件（一次状态提交 + Konva 重绘）
    t0 = Date.now();
    await page.keyboard.press('ArrowRight');
    await nextFrames();
    const moveMs = Date.now() - t0;
    record('整体移动已选 1000 控件', moveMs, 5000);
    t0 = Date.now();
    await page.keyboard.press('Control+z');
    await nextFrames();
    record('撤销整体移动', Date.now() - t0, 5000);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // 6. 平移画布（拖动空白背景区域）
    const canvasBox = await page.locator('[data-testid="canvas"]').boundingBox();
    t0 = Date.now();
    await page.mouse.move(canvasBox.x + canvasBox.width - 30, canvasBox.y + canvasBox.height - 30);
    await page.mouse.down();
    await page.mouse.move(canvasBox.x + canvasBox.width - 130, canvasBox.y + canvasBox.height - 80, { steps: 8 });
    await page.mouse.up();
    await nextFrames();
    record('拖动画布平移（8 步）', Date.now() - t0, 5000);
    await page.keyboard.press('Control+0');
    await page.waitForTimeout(100);

    // 7. 进入仿真预览（1000 个控件转为 DOM 节点渲染）
    t0 = Date.now();
    await page.click('[data-testid="tb-run"]');
    await page.waitForSelector('[data-testid="preview-stage"]', { timeout: 30000 });
    await nextFrames();
    const previewOpenMs = Date.now() - t0;
    const pvCount = await page.locator('[data-testid="preview-stage"] [data-widget-id]').count();
    record('进入预览（1000 控件 DOM）', previewOpenMs, 15000, `渲染 ${pvCount} 个控件`);
    result.previewWidgetCount = pvCount;
    t0 = Date.now();
    await page.click('[data-testid="sim-exit"]');
    await page.waitForSelector('[data-testid="preview-overlay"]', { state: 'detached', timeout: 15000 });
    await nextFrames();
    record('退出预览返回设计器', Date.now() - t0, 10000);

    // 8. 导出 1000 控件 LVGL 工程并下载 ZIP
    t0 = Date.now();
    await page.click('[data-testid="tb-export"]');
    await page.waitForSelector('[data-testid="modal-export"]');
    await page.waitForSelector('[data-testid="export-success"]', { timeout: 180000 });
    const exportMs = Date.now() - t0;
    const statsText = (await page.locator('[data-testid="export-stats"]').innerText()).replace(/\n+/g, ' | ');
    record('导出 1000 控件 LVGL 工程', exportMs, 60000, statsText.slice(0, 110));
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid="export-download"]')]);
    await dl.saveAs(PERF_ZIP);
    result.zipBytes = fs.statSync(PERF_ZIP).size;
    result.exportStatsText = statsText;
    await page.click('[data-testid="modal-close"]');

    // 9. JS 堆占用
    const heap = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0));
    result.usedJsHeapMB = Math.round((heap / 1024 / 1024) * 10) / 10;
    console.log(`  JS 堆占用（Chromium performance.memory）: ${result.usedJsHeapMB} MB`);

    if (errors.length) throw new Error('控制台/页面错误：' + errors.slice(0, 3).join(' | '));
    const slow = Object.entries(result.metrics).filter(([, v]) => v.ms > v.thresholdMs);
    result.passed = slow.length === 0;
    fs.writeFileSync(path.join(OUT_DIR, 'perf-result.json'), JSON.stringify(result, null, 2));
    if (slow.length) throw new Error(`以下指标超过阈值：${slow.map(([k, v]) => `${k}=${v.ms}ms>${v.thresholdMs}ms`).join(', ')}`);
    console.log(`\nPERF PASSED：全部指标在阈值内（结果已写入 exports/build-perf/perf-result.json）`);
  } finally {
    await browser.close();
    if (server) server.kill();
  }
}

main().catch((err) => {
  console.error('\n✘ 性能验证失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});
