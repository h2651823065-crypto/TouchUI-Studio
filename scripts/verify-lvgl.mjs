/**
 * verify-lvgl.mjs —— 用真实 LVGL 8.3.11 源码编译并运行 TouchUI Studio 导出的 C 工程（PC 宿主端验证）
 *
 * 用法：
 *   node scripts/verify-lvgl.mjs [导出 ZIP] [--harness 测试入口.c] [--case 用例目录名] [--result 结果 JSON 路径] [--syntax-only]
 *   默认：exports/example-export.zip + scripts/lvgl_harness_example.c + case-example
 *   --syntax-only：只对生成的 C 源文件做真实 LVGL 头文件下的语法/语义检查（用于模板工程编译冒烟，不链接运行）
 *
 * 流程：
 *   1. 用宿主 GCC 把 vendor/lvgl-8.3.11/src 下全部 192 个 .c 编译为静态库 exports/build-lvgl/liblvgl_host.a（带缓存）。
 *   2. 解压导出的 ZIP 到 exports/build-lvgl/case-example（按 ZIP 清单编译，不受旧文件影响）。
 *   3. 把生成的 ui.c / ui_events.c / ui_variables.c / ui_user.c / ui_user_weak.c / screens / images / fonts / port
 *      与 scripts/lvgl_harness_example.c 一起编译链接。
 *   4. 运行生成的可执行文件，执行页面创建、真实绘制、事件回调、变量双向绑定、用户函数调用、页面切换等断言。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import JSZip from 'jszip';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_ARGS = process.argv.slice(2);
function argValue(flag, fallback) {
  const i = RAW_ARGS.indexOf(flag);
  return i >= 0 && RAW_ARGS[i + 1] ? RAW_ARGS[i + 1] : fallback;
}
const POSITIONAL = RAW_ARGS.filter((a, i) => !a.startsWith('--') && !(i > 0 && RAW_ARGS[i - 1].startsWith('--')));
const ZIP_PATH = path.resolve(ROOT, POSITIONAL[0] || 'exports/example-export.zip');
const LVGL_DIR = path.join(ROOT, 'vendor', 'lvgl-8.3.11');
const BUILD_DIR = path.join(ROOT, 'exports', 'build-lvgl');
const CASE_NAME = argValue('--case', 'case-example');
const CASE_DIR = path.join(BUILD_DIR, CASE_NAME);
const LIB_PATH = path.join(BUILD_DIR, 'liblvgl_host.a');
const OBJ_DIR = path.join(BUILD_DIR, 'obj');
const HARNESS = path.resolve(ROOT, argValue('--harness', 'scripts/lvgl_harness_example.c'));
const RESULT_PATH = path.resolve(ROOT, argValue('--result', path.join('exports', 'build-lvgl', 'verify-lvgl-result.json')));
const SYNTAX_ONLY = RAW_ARGS.includes('--syntax-only');

const LV_CONF = `/* 仅用于 PC 端验证编译的 lv_conf.h（由 scripts/verify-lvgl.mjs 生成） */
#ifndef LV_CONF_H
#define LV_CONF_H

#include <stdint.h>
#include <stdbool.h>

#define LV_COLOR_DEPTH 16
#define LV_COLOR_16_SWAP 0
#define LV_COLOR_SCREEN_TRANSP 0
#define LV_COLOR_MIX_ROUND_OFS 0
#define LV_COLOR_CHROMA_KEY lv_color_hex(0x00ff00)

#define LV_MEM_CUSTOM 0
#define LV_MEM_SIZE (384U * 1024U) /* PC 验证使用较大堆；生成工程的 lv_conf.example.h 建议 48KB 起并按需调整 */
#define LV_MEM_ADR 0

#define LV_DISP_DEF_REFR_PERIOD 30
#define LV_INDEV_DEF_READ_PERIOD 30
#define LV_TICK_CUSTOM 0

#define LV_DPI_DEF 130

#define LV_DRAW_COMPLEX 1
#define LV_SHADOW_CACHE_SIZE 0
#define LV_CIRCLE_CACHE_SIZE 4
#define LV_IMG_CACHE_DEF_SIZE 0
#define LV_GRADIENT_MAX_STOPS 2
#define LV_GRAD_CACHE_DEF_SIZE 0
#define LV_DITHER_GRADIENT 0
#define LV_DISP_ROT_MAX_BUF (10 * 1024)

#define LV_USE_LOG 1
#define LV_LOG_LEVEL LV_LOG_LEVEL_WARN
#define LV_LOG_PRINTF 1

#define LV_USE_ASSERT_NULL 1
#define LV_USE_ASSERT_MALLOC 1

#define LV_FONT_MONTSERRAT_14 1
#define LV_FONT_DEFAULT &lv_font_montserrat_14
#define LV_USE_FONT_COMPRESSED 0
#define LV_USE_FONT_PLACEHOLDER 1
#define LV_SPRINTF_USE_FLOAT 1 /* 数值控件 / 浮点变量绑定使用 %.1f 等格式，必须开启 */

#define LV_USE_LABEL 1
#define LV_USE_BTN 1
#define LV_USE_IMG 1
#define LV_USE_SWITCH 1
#define LV_USE_SLIDER 1
#define LV_USE_BAR 1
#define LV_USE_ARC 1
#define LV_USE_CHECKBOX 1
#define LV_USE_DROPDOWN 1
#define LV_USE_CHART 1
#define LV_USE_TEXTAREA 1
#define LV_USE_KEYBOARD 1
#define LV_USE_ROLLER 1
#define LV_USE_TABLE 1
#define LV_USE_CALENDAR 1
#define LV_USE_CALENDAR_HEADER_ARROW 1
#define LV_USE_CALENDAR_HEADER_DROPDOWN 1
#define LV_USE_LIST 1
#define LV_USE_QRCODE 1
#define LV_USE_MENU 1

#define LV_USE_THEME_DEFAULT 1
#define LV_THEME_DEFAULT_DARK 1
#define LV_THEME_DEFAULT_GROW 1
#define LV_THEME_DEFAULT_TRANSITION_TIME 80

#define LV_USE_FLEX 1
#define LV_USE_GRID 1

#define LV_BUILD_EXAMPLES 0
#define LV_USE_DEMO_WIDGETS 0

#endif /* LV_CONF_H */
`;

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: 'utf8', ...opts });
}

function collectCSources(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...collectCSources(p));
    else if (ent.name.endsWith('.c')) out.push(p);
  }
  return out;
}

async function compilePool(jobs, concurrency) {
  const results = [];
  let idx = 0;
  let failed = false;
  const workers = Array.from({ length: concurrency }, async () => {
    while (!failed) {
      const i = idx++;
      if (i >= jobs.length) return;
      const job = jobs[i];
      const res = await new Promise((resolve) => {
        const child = spawn(job.cmd, job.args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (d) => { stderr += d.toString(); });
        child.on('close', (code) => resolve({ code, stderr }));
        child.on('error', (err) => resolve({ code: -1, stderr: String(err) }));
      });
      results.push({ job, ...res });
      if (res.code !== 0) {
        failed = true;
        console.error(`编译失败：${job.name}\n${res.stderr.slice(0, 3000)}`);
      }
    }
  });
  await Promise.all(workers);
  return results;
}

async function ensureLvglLibrary() {
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.writeFileSync(path.join(BUILD_DIR, 'lv_conf.h'), LV_CONF);
  const hash = crypto.createHash('sha1').update(LV_CONF).update('v5').digest('hex');
  const hashFile = path.join(BUILD_DIR, '.lvconf.sha1');
  if (fs.existsSync(LIB_PATH) && fs.existsSync(hashFile) && fs.readFileSync(hashFile, 'utf8') === hash) {
    console.log('[1/4] 复用已编译的 LVGL 8.3.11 静态库（liblvgl_host.a）');
    return;
  }
  console.log('[1/4] 编译真实 LVGL 8.3.11 全部源文件（约 192 个 .c，首次需要 1~2 分钟）…');
  fs.rmSync(OBJ_DIR, { recursive: true, force: true });
  fs.mkdirSync(OBJ_DIR, { recursive: true });
  const sources = collectCSources(path.join(LVGL_DIR, 'src'));
  console.log(`      源文件数量：${sources.length}`);
  const t0 = Date.now();
  const jobs = sources.map((src, i) => ({
    name: path.relative(LVGL_DIR, src),
    cmd: 'gcc',
    args: [
      '-std=c99', '-O1', '-w', '-DLV_CONF_INCLUDE_SIMPLE',
      '-I', BUILD_DIR, '-I', LVGL_DIR, '-I', path.join(LVGL_DIR, 'src'),
      '-c', src, '-o', path.join(OBJ_DIR, `${String(i).padStart(3, '0')}_${path.basename(src, '.c')}.o`),
    ],
  }));
  const results = await compilePool(jobs, Math.max(2, Math.min(8, jobs.length)));
  const bad = results.find((r) => r.code !== 0);
  if (bad) throw new Error(`LVGL 编译失败：${bad.job.name}`);
  const objs = fs.readdirSync(OBJ_DIR).filter((f) => f.endsWith('.o')).map((f) => path.join(OBJ_DIR, f));
  const ar = run('ar', ['rcs', LIB_PATH, ...objs]);
  if (ar.status !== 0) throw new Error(`ar 打包失败：${ar.stderr}`);
  fs.writeFileSync(hashFile, hash);
  console.log(`      完成：${objs.length} 个目标文件 -> liblvgl_host.a（${((Date.now() - t0) / 1000).toFixed(1)}s，${(fs.statSync(LIB_PATH).size / 1024 / 1024).toFixed(1)} MB）`);
}

async function main() {
  if (!fs.existsSync(ZIP_PATH)) {
    throw new Error(`找不到导出的 ZIP：${ZIP_PATH}\n请先运行 npm run verify:e2e 或通过界面「导出代码」导出示例 ZIP 到 exports/example-export.zip`);
  }
  console.log(`== LVGL 8.3.11 真实编译与运行验证 ==`);
  console.log(`GCC: ${(run('gcc', ['--version']).stdout || '').split('\n')[0]}`);
  const lvVersion = (() => {
    const h = fs.readFileSync(path.join(LVGL_DIR, 'lvgl.h'), 'utf8');
    const m = h.match(/LVGL_VERSION_MAJOR\s+(\d+)[\s\S]*?LVGL_VERSION_MINOR\s+(\d+)[\s\S]*?LVGL_VERSION_PATCH\s+(\d+)/);
    return m ? `${m[1]}.${m[2]}.${m[3]}` : '?';
  })();
  console.log(`LVGL 源码版本: ${lvVersion}（vendor/lvgl-8.3.11）`);
  console.log(`待验证导出包: ${path.relative(ROOT, ZIP_PATH)}（${(fs.statSync(ZIP_PATH).size / 1024).toFixed(1)} KB）`);
  console.log(`测试入口: ${SYNTAX_ONLY ? '(仅语法检查)' : path.relative(ROOT, HARNESS)}；用例目录: ${path.relative(ROOT, CASE_DIR)}`);
  if (!SYNTAX_ONLY && !fs.existsSync(HARNESS)) throw new Error(`找不到测试入口：${HARNESS}`);

  await ensureLvglLibrary();

  console.log('[2/4] 解压导出包并准备宿主测试工程…');
  const zipBuf = fs.readFileSync(ZIP_PATH);
  const zip = await JSZip.loadAsync(zipBuf);
  fs.mkdirSync(CASE_DIR, { recursive: true });
  const generatedC = [];
  let fileCount = 0;
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const outPath = path.join(CASE_DIR, name);
    if (!outPath.startsWith(CASE_DIR)) continue;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const data = await entry.async('nodebuffer');
    fs.writeFileSync(outPath, data);
    fileCount++;
    if (name.endsWith('.c') && name.startsWith('TouchUI/')) generatedC.push(outPath);
  }
  const mainC = path.join(CASE_DIR, 'main.c');
  if (!SYNTAX_ONLY) fs.copyFileSync(HARNESS, mainC);
  console.log(`      导出文件 ${fileCount} 个，其中生成的 C 源文件 ${generatedC.length} 个${SYNTAX_ONLY ? '' : `；测试入口 ${path.relative(ROOT, HARNESS)}`}`);
  if (!generatedC.some((f) => f.endsWith('ui.c'))) throw new Error('导出包中缺少 TouchUI/ui.c');

  if (SYNTAX_ONLY) {
    console.log('[3/4] 用真实 LVGL 8.3.11 头文件检查每个生成 C 源文件的语法/语义（-fsyntax-only -Wall）…');
    let bad = 0;
    for (const src of generatedC) {
      const r = run('gcc', [
        '-std=c99', '-fsyntax-only', '-Wall', '-Wno-unused-parameter', '-Wno-unused-variable',
        '-DLV_CONF_INCLUDE_SIMPLE',
        '-I', CASE_DIR, '-I', path.join(CASE_DIR, 'TouchUI'), '-I', BUILD_DIR,
        '-isystem', LVGL_DIR, src,
      ]);
      if (r.status !== 0) {
        bad++;
        console.error(`  ✘ ${path.relative(CASE_DIR, src)}\n${(r.stderr || '').slice(0, 2000)}`);
      } else if (r.stderr && r.stderr.trim()) {
        console.log(`  ⚠ ${path.relative(CASE_DIR, src)} 有警告：\n${r.stderr.trim().split('\n').slice(0, 8).map((l) => '      ' + l).join('\n')}`);
      }
    }
    if (bad > 0) throw new Error(`模板工程有 ${bad} 个 C 源文件未通过语法检查`);
    console.log(`      ${generatedC.length} 个生成 C 源文件全部通过语法/语义检查`);
    console.log('✔ LVGL 8.3.11 头文件下的生成代码语法检查通过（仅编译检查，未链接运行）');
    fs.mkdirSync(path.dirname(RESULT_PATH), { recursive: true });
    fs.writeFileSync(RESULT_PATH, JSON.stringify({
      date: new Date().toISOString(),
      gcc: (run('gcc', ['--version']).stdout || '').split('\n')[0],
      lvglVersion: lvVersion,
      mode: 'syntax-only（仅语法检查，未链接运行）',
      zip: path.basename(ZIP_PATH),
      zipBytes: zipBuf.length,
      generatedCFiles: generatedC.length,
    }, null, 2));
    return;
  }

  console.log('[3/4] 编译生成的 C 代码 + 测试入口（-std=c99 -O1 -Wall）…');
  const exePath = path.join(CASE_DIR, 'verify-lvgl.exe');
  const compileArgs = [
    '-std=c99', '-O1', '-Wall', '-Wno-unused-parameter', '-Wno-unused-variable',
    '-DLV_CONF_INCLUDE_SIMPLE',
    '-I', CASE_DIR, '-I', path.join(CASE_DIR, 'TouchUI'), '-I', BUILD_DIR,
    '-isystem', LVGL_DIR,
    ...generatedC, mainC,
    LIB_PATH, '-lm', '-o', exePath,
  ];
  const comp = run('gcc', compileArgs, { maxBuffer: 16 * 1024 * 1024 });
  if (comp.stderr && comp.stderr.trim()) {
    const lines = comp.stderr.trim().split('\n');
    console.log(`      编译器诊断 ${lines.length} 行（生成代码警告）：`);
    console.log(lines.slice(0, 30).map((l) => '        ' + l).join('\n'));
    if (lines.length > 30) console.log(`        … 其余 ${lines.length - 30} 行省略`);
  }
  if (comp.status !== 0) {
    throw new Error(`生成代码编译/链接失败（gcc exit ${comp.status}）`);
  }
  console.log(`      编译链接成功：${path.relative(ROOT, exePath)}（${(fs.statSync(exePath).size / 1024).toFixed(0)} KB）`);

  console.log('[4/4] 运行生成程序（真实 LVGL 初始化、创建页面、渲染、事件/流程/回放/通信断言）…\n');
  const runRes = run(exePath, [], { cwd: CASE_DIR, env: { ...process.env, PATH: path.dirname(process.execPath) + ';' + process.env.PATH } });
  console.log(runRes.stdout || '');
  if (runRes.stderr) console.log('STDERR:', runRes.stderr);
  if (runRes.status !== 0 || !(runRes.stdout || '').includes('ALL TESTS PASSED')) {
    throw new Error(`运行时验证失败：${runRes.stdout || runRes.stderr || `exit ${runRes.status}`}`);
  }
  console.log('✔ LVGL 8.3.11 真实源码编译 + 运行时验证全部通过');
  fs.mkdirSync(path.dirname(RESULT_PATH), { recursive: true });
  fs.writeFileSync(RESULT_PATH, JSON.stringify({
    date: new Date().toISOString(),
    gcc: (run('gcc', ['--version']).stdout || '').split('\n')[0],
    lvglVersion: lvVersion,
    zip: path.basename(ZIP_PATH),
    harness: path.relative(ROOT, HARNESS),
    mode: 'compile-and-run',
    zipBytes: zipBuf.length,
    generatedCFiles: generatedC.length,
    output: runRes.stdout,
  }, null, 2));
}

main().catch((err) => {
  console.error('\n✘ ' + (err && err.message ? err.message : err));
  process.exit(1);
});
