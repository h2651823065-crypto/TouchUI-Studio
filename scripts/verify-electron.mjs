/**
 * verify-electron.mjs —— 校验打包后的 TouchUI Studio Windows 桌面应用（release/win-unpacked）
 *
 * 用法：node scripts/verify-electron.mjs
 * 验证内容：
 *   - 通过 Chromium 远程调试连接打包后的 Electron 主窗口（生产模式加载 dist/index.html）
 *   - 页面正常渲染内置示例（3 页面 / 36 控件）
 *   - 预加载桥 window.touchuiDesktop 可用、contextIsolation 生效（页面无 require/process）
 *   - userData 位于 D:\TouchUI Studio\userdata\electron，导出目录位于 D:\TouchUI Studio\exports
 *   - IPC 保存工程（测试模式下写入 exports/build-electron/tmp）、导出 ZIP 保存、打开工程读取
 * 说明：TOUCHUI_TEST_SAVE_DIR / TOUCHUI_TEST_OPEN_PATH 仅用于跳过原生文件对话框实现自动化断言，
 *       手动运行时走真实系统保存/打开对话框。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = path.join(ROOT, 'release', 'win-unpacked', 'TouchUI Studio.exe');
const TMP_DIR = path.join(ROOT, 'exports', 'build-electron', 'tmp');
const OUT_DIR = path.join(ROOT, 'exports', 'build-electron');
const SHOT_DIR = path.join(ROOT, 'screenshots');
const PORT = 9333;
const OPEN_SAMPLE = path.join(ROOT, 'exports', 'e2e-project.touchui.json');

let passed = 0;
const checks = [];
function check(cond, name, detail = '') {
  if (!cond) throw new Error(`Electron 断言失败：${name}${detail ? ' — ' + detail : ''}`);
  passed++;
  checks.push(name);
  console.log(`  ✔ ${name}`);
}
async function waitEndpoint(url, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function main() {
  if (!fs.existsSync(EXE)) throw new Error(`找不到打包后的可执行文件：${EXE}\n请先运行 npm run electron:build`);
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  console.log('== TouchUI Studio 打包应用（Electron）验证 ==');
  console.log(`应用：${path.relative(ROOT, EXE)}（${(fs.statSync(EXE).size / 1024 / 1024).toFixed(1)} MB）`);
  if (!fs.existsSync(OPEN_SAMPLE)) throw new Error('缺少 exports/e2e-project.touchui.json，请先运行 npm run verify:e2e');
  const child = spawn(EXE, [`--remote-debugging-port=${PORT}`, '--no-sandbox'], {
    cwd: ROOT,
    env: (() => {
      const env = { ...process.env };
      // WorkBuddy 等宿主进程可能注入 ELECTRON_RUN_AS_NODE=1，会让 Electron 退化为 Node 模式导致启动失败
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.NODE_OPTIONS;
      env.TOUCHUI_TEST_SAVE_DIR = TMP_DIR;
      env.TOUCHUI_TEST_OPEN_PATH = OPEN_SAMPLE;
      return env;
    })(),
    stdio: 'ignore',
  });
  let browser = null;
  try {
    const up = await waitEndpoint(`http://127.0.0.1:${PORT}/json/version`, 30000);
    if (!up) throw new Error('Electron 应用未在 30 秒内打开远程调试端口（可能启动失败）');
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    let page = null;
    for (let i = 0; i < 40 && !page; i++) {
      for (const ctx of browser.contexts()) {
        for (const p of ctx.pages()) {
          if (p.url().includes('index.html') || p.url().startsWith('file:')) { page = p; break; }
        }
        if (page) break;
      }
      if (!page) await new Promise((r) => setTimeout(r, 300));
    }
    if (!page) {
      for (const ctx of browser.contexts()) if (ctx.pages().length) page = ctx.pages()[0];
    }
    if (!page) throw new Error('未找到 Electron 应用页面');
    await page.waitForSelector('[data-testid="canvas"]', { timeout: 20000 });
    await page.waitForTimeout(800);
    check(page.url().startsWith('file:'), '生产模式从本地 file:// 加载 dist/index.html', page.url());
    const title = await page.title();
    check(title.includes('TouchUI'), '窗口页面标题正确', title);
    const st = await page.locator('[data-testid="statusbar"]').innerText();
    check(/页面 3/.test(st) && /当前：设备总览（36 控件）/.test(st) && /变量 11/.test(st), '打包应用加载内置示例（3 页面 / 36 控件 / 11 变量）');
    const sandboxCheck = await page.evaluate(() => ({
      hasBridge: !!window.touchuiDesktop && window.touchuiDesktop.isDesktop === true,
      hasRequire: typeof window.require !== 'undefined',
      hasProcess: typeof window.process !== 'undefined',
      hasNodeGlobal: typeof window.global !== 'undefined',
    }));
    check(sandboxCheck.hasBridge, '预加载桥 window.touchuiDesktop 注入成功');
    check(!sandboxCheck.hasRequire && !sandboxCheck.hasProcess && !sandboxCheck.hasNodeGlobal, 'contextIsolation 生效：页面无 require / process / global');

    const info = await page.evaluate(() => window.touchuiDesktop.getInfo());
    check(info.appVersion === '1.2.0' && !!info.electron, 'IPC getInfo 返回应用与 Electron 版本', `Electron ${info.electron} / Chromium ${info.chrome}`);
    check(info.userData.toLowerCase() === 'd:\\touchui studio\\userdata\\electron', 'userData 位于 D:\\TouchUI Studio\\userdata\\electron', info.userData);
    check(info.exportsDir.toLowerCase() === 'd:\\touchui studio\\exports', '导出目录位于 D:\\TouchUI Studio\\exports', info.exportsDir);

    // 保存工程（经预加载桥 → IPC → 测试目录）
    await page.click('[data-testid="tb-save"]');
    const savedFile = path.join(TMP_DIR, '工业电机控制面板示例.touchui.json');
    await page.waitForTimeout(900);
    check(fs.existsSync(savedFile), 'IPC 保存工程写出 .touchui.json 文件', savedFile);
    const savedObj = JSON.parse(fs.readFileSync(savedFile, 'utf8'));
    check(savedObj.pages?.length === 3 && savedObj.variables?.length === 11, '保存的工程 JSON 内容完整');
    await page.waitForTimeout(300);

    // 导出 ZIP（经导出弹窗生成 + IPC 保存）
    await page.click('[data-testid="tb-export"]');
    await page.waitForSelector('[data-testid="modal-export"]');
    await page.waitForSelector('[data-testid="export-success"]', { timeout: 120000 });
    await page.click('[data-testid="export-download"]');
    const zipFile = path.join(TMP_DIR, '工业电机控制面板示例-TouchUI-LVGL83.zip');
    for (let i = 0; i < 30 && !fs.existsSync(zipFile); i++) await new Promise((r) => setTimeout(r, 250));
    check(fs.existsSync(zipFile) && fs.statSync(zipFile).size > 100000, 'IPC 保存导出 ZIP 文件', zipFile);
    const zip = await JSZip.loadAsync(fs.readFileSync(zipFile));
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    check(names.length === 31 && names.includes('TouchUI/ui_variables.c') && names.includes('TouchUI/ui_theme.h'), '导出的 ZIP 含 31 个文件且结构正确', String(names.length));
    await page.screenshot({ path: path.join(SHOT_DIR, 'electron-packaged.png') });
    await page.click('[data-testid="modal-close"]');
    await page.waitForSelector('[data-testid="modal-export"]', { state: 'detached' });

    // 打开工程 IPC（测试模式固定读取 e2e 保存的 JSON）
    const opened = await page.evaluate(() => window.touchuiDesktop.openProject());
    check(!opened.canceled && opened.content && JSON.parse(opened.content).pages?.length === 3, 'IPC 打开工程读取并解析 JSON 成功');

    const result = {
      date: new Date().toISOString(),
      exe: path.relative(ROOT, EXE),
      exeBytes: fs.statSync(EXE).size,
      electron: info.electron,
      chrome: info.chrome,
      userData: info.userData,
      exportsDir: info.exportsDir,
      zipBytes: fs.statSync(zipFile).size,
      passed,
      checks,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'electron-result.json'), JSON.stringify(result, null, 2));
    console.log(`\nELECTRON PACKAGED APP PASSED: ${passed} checks`);
  } finally {
    if (browser) { try { await browser.close(); } catch { /* ignore */ } }
    try { child.kill(); } catch { /* ignore */ }
    // 若浏览器关闭后进程仍在（Windows 子进程），尝试结束该可执行文件
    await new Promise((r) => setTimeout(r, 800));
  }
}

main().catch((err) => {
  console.error('\n✘ Electron 验证失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});
