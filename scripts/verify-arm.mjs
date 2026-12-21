/**
 * verify-arm.mjs —— 用 ARM GCC（arm-none-eabi-gcc）交叉编译 TouchUI Studio 导出的 C 工程 + 真实 LVGL 8.3.11
 *
 * 用法：
 *   node scripts/verify-arm.mjs [exports/example-export.zip]
 *
 * 验证内容（真实编译/链接，不是伪验证）：
 *   1. 把 vendor/lvgl-8.3.11 的 192 个源文件用 ARM GCC 编译为 Cortex-M4 静态库（缓存于 exports/build-arm）。
 *   2. 解压导出包，把生成的 TouchUI/**\/*.c 与 scripts/arm_harness_example.c 用 ARM GCC 编译链接成 ELF。
 *   3. 检查链接结果：ELF 架构、未定义符号为空、关键符号存在，并输出 Flash/RAM 占用（arm-none-eabi-size）。
 * 注意：只证明可交叉编译与链接；不运行、不证明硬件驱动正确，实机验证见文档。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import JSZip from 'jszip';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZIP_PATH = path.resolve(ROOT, process.argv[2] || 'exports/example-export.zip');
const LVGL_DIR = path.join(ROOT, 'vendor', 'lvgl-8.3.11');
const HOST_BUILD = path.join(ROOT, 'exports', 'build-lvgl');
const BUILD_DIR = path.join(ROOT, 'exports', 'build-arm');
const CASE_DIR = path.join(BUILD_DIR, 'case-example');
const OBJ_DIR = path.join(BUILD_DIR, 'obj');
const LIB_PATH = path.join(BUILD_DIR, 'liblvgl_cm4.a');
const HARNESS = path.join(ROOT, 'scripts', 'arm_harness_example.c');
const ELF_PATH = path.join(BUILD_DIR, 'verify-arm.elf');

const ARM_BIN_CANDIDATES = [
  process.env.ARM_GCC_BIN,
  'D:/Embedded/STM32/bundles/gnu-tools-for-stm32/14.3.1+st.2/bin',
  'C:/ST/STM32CubeIDE_1.16.0/STM32CubeIDE/plugins/com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_2.0.0.202410111623/tools/bin',
].filter(Boolean);

const EXT = process.platform === 'win32' ? '.exe' : '';

function findGcc() {
  for (const dir of ARM_BIN_CANDIDATES) {
    const p = path.join(dir, `arm-none-eabi-gcc${EXT}`);
    if (fs.existsSync(p)) return { dir, gcc: p };
  }
  const probe = spawnSync('arm-none-eabi-gcc', ['--version'], { encoding: 'utf8' });
  if (probe.status === 0) return { dir: null, gcc: 'arm-none-eabi-gcc' };
  throw new Error('找不到 arm-none-eabi-gcc。请安装 STM32CubeIDE / GNU Tools for STM32 并设置环境变量 ARM_GCC_BIN 指向 bin 目录。');
}

const ARM = findGcc();
const AR = ARM.dir ? path.join(ARM.dir, `arm-none-eabi-ar${EXT}`) : 'arm-none-eabi-ar';
const NM = ARM.dir ? path.join(ARM.dir, `arm-none-eabi-nm${EXT}`) : 'arm-none-eabi-nm';
const SIZE = ARM.dir ? path.join(ARM.dir, `arm-none-eabi-size${EXT}`) : 'arm-none-eabi-size';
const READELF = ARM.dir ? path.join(ARM.dir, `arm-none-eabi-readelf${EXT}`) : 'arm-none-eabi-readelf';

const CPU_FLAGS = [
  '-mcpu=cortex-m4', '-mthumb', '-mfpu=fpv4-sp-d16', '-mfloat-abi=hard',
  '-Os', '-ffunction-sections', '-fdata-sections', '-fno-common',
];

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...opts });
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
        const child = spawn(job.cmd, job.args, { stdio: ['ignore', 'ignore', 'pipe'] });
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

async function ensureLvglLib() {
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const confPath = path.join(BUILD_DIR, 'lv_conf.h');
  // 复用宿主验证脚本生成并维护的 lv_conf.h（若不存在则提示先运行 verify:lvgl）
  const hostConf = path.join(HOST_BUILD, 'lv_conf.h');
  if (fs.existsSync(hostConf)) {
    let conf = fs.readFileSync(hostConf, 'utf8');
    conf = conf.replace(/#define LV_MEM_SIZE[^\n]*/, '#define LV_MEM_SIZE (64U * 1024U) /* Cortex-M4 验证用 64KB 堆；实机按 SRAM 预算调整 */');
    conf = conf.replace(/#define LV_LOG_PRINTF 1/, '#define LV_LOG_PRINTF 0');
    fs.writeFileSync(confPath, conf);
  } else {
    throw new Error('缺少 exports/build-lvgl/lv_conf.h，请先运行 npm run verify:lvgl 生成验证用 lv_conf.h');
  }
  const hash = crypto.createHash('sha1')
    .update(fs.readFileSync(confPath))
    .update(CPU_FLAGS.join(' '))
    .update('v2')
    .digest('hex');
  const hashFile = path.join(BUILD_DIR, '.lvconf.sha1');
  if (fs.existsSync(LIB_PATH) && fs.existsSync(hashFile) && fs.readFileSync(hashFile, 'utf8') === hash) {
    console.log('[1/4] 复用已编译的 Cortex-M4 LVGL 8.3.11 静态库（liblvgl_cm4.a）');
    return;
  }
  console.log('[1/4] 用 ARM GCC 编译真实 LVGL 8.3.11（192 个 .c，-Os，首次约 20~60 秒）…');
  fs.rmSync(OBJ_DIR, { recursive: true, force: true });
  fs.mkdirSync(OBJ_DIR, { recursive: true });
  const sources = collectCSources(path.join(LVGL_DIR, 'src'));
  const t0 = Date.now();
  const jobs = sources.map((src, i) => ({
    name: path.relative(LVGL_DIR, src),
    cmd: ARM.gcc,
    args: [
      ...CPU_FLAGS, '-std=gnu99', '-w', '-DLV_CONF_INCLUDE_SIMPLE',
      '-I', BUILD_DIR, '-I', LVGL_DIR, '-I', path.join(LVGL_DIR, 'src'),
      '-c', src, '-o', path.join(OBJ_DIR, `${String(i).padStart(3, '0')}_${path.basename(src, '.c')}.o`),
    ],
  }));
  const results = await compilePool(jobs, Math.max(2, Math.min(8, jobs.length)));
  const bad = results.find((r) => r.code !== 0);
  if (bad) throw new Error(`LVGL ARM 交叉编译失败：${bad.job.name}`);
  const objs = fs.readdirSync(OBJ_DIR).filter((f) => f.endsWith('.o')).map((f) => path.join(OBJ_DIR, f));
  const ar = run(AR, ['rcs', LIB_PATH, ...objs]);
  if (ar.status !== 0) throw new Error(`ar 打包失败：${ar.stderr}`);
  fs.writeFileSync(hashFile, hash);
  console.log(`      完成：${objs.length} 个目标文件 -> liblvgl_cm4.a（${((Date.now() - t0) / 1000).toFixed(1)}s，${(fs.statSync(LIB_PATH).size / 1024).toFixed(0)} KB）`);
}

async function main() {
  if (!fs.existsSync(ZIP_PATH)) throw new Error(`找不到导出的 ZIP：${ZIP_PATH}，请先运行 npm run verify:e2e`);
  console.log('== ARM Cortex-M4 交叉编译验证（LVGL 8.3.11 + 生成代码）==');
  const gccVer = (run(ARM.gcc, ['--version']).stdout || '').split('\n')[0];
  console.log(`ARM GCC: ${gccVer}`);
  console.log(`待验证导出包: ${path.relative(ROOT, ZIP_PATH)}（${(fs.statSync(ZIP_PATH).size / 1024).toFixed(1)} KB）`);

  await ensureLvglLib();

  console.log('[2/4] 解压导出包并收集生成的 C 源文件…');
  const zip = await JSZip.loadAsync(fs.readFileSync(ZIP_PATH));
  fs.mkdirSync(CASE_DIR, { recursive: true });
  const generatedC = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const outPath = path.join(CASE_DIR, name);
    if (!outPath.startsWith(CASE_DIR)) continue;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const data = await entry.async('nodebuffer');
    fs.writeFileSync(outPath, data);
    if (name.endsWith('.c') && name.startsWith('TouchUI/')) generatedC.push(outPath);
  }
  const mainC = path.join(CASE_DIR, 'main.c');
  fs.copyFileSync(HARNESS, mainC);
  console.log(`      生成 C 文件 ${generatedC.length} 个 + scripts/arm_harness_example.c`);

  console.log('[3/4] ARM GCC 交叉编译生成代码并链接 ELF（-mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard -Os）…');
  const objDir = path.join(CASE_DIR, 'obj');
  fs.rmSync(objDir, { recursive: true, force: true });
  fs.mkdirSync(objDir, { recursive: true });
  const allC = [...generatedC, mainC];
  const jobs = allC.map((src, i) => ({
    name: path.relative(CASE_DIR, src),
    cmd: ARM.gcc,
    args: [
      ...CPU_FLAGS, '-std=gnu99', '-Wall', '-Wno-unused-parameter', '-Wno-unused-variable',
      '-DLV_CONF_INCLUDE_SIMPLE',
      '-I', CASE_DIR, '-I', path.join(CASE_DIR, 'TouchUI'), '-I', BUILD_DIR,
      '-isystem', LVGL_DIR,
      '-c', src, '-o', path.join(objDir, `${String(i).padStart(3, '0')}_${path.basename(src, '.c')}.o`),
    ],
  }));
  const compiled = await compilePool(jobs, Math.max(2, Math.min(8, jobs.length)));
  const bad = compiled.find((r) => r.code !== 0);
  if (bad) throw new Error(`生成代码 ARM 编译失败：${bad.job.name}`);
  const genWarnings = compiled.filter((r) => r.stderr && r.stderr.trim());
  if (genWarnings.length) {
    console.log(`      生成代码编译警告（${genWarnings.length} 个文件）：`);
    for (const w of genWarnings.slice(0, 5)) {
      console.log(`        [${w.job.name}]\n` + w.stderr.trim().split('\n').slice(0, 8).map((l) => '          ' + l).join('\n'));
    }
  } else {
    console.log('      生成代码编译无警告');
  }
  const objects = fs.readdirSync(objDir).filter((f) => f.endsWith('.o')).map((f) => path.join(objDir, f));
  const mapPath = path.join(BUILD_DIR, 'verify-arm.map');
  const link = run(ARM.gcc, [
    ...CPU_FLAGS,
    ...objects,
    LIB_PATH,
    '-lm',
    '--specs=nano.specs', '--specs=nosys.specs',
    '-Wl,--gc-sections', `-Wl,-Map=${mapPath}`,
    '-o', ELF_PATH,
  ]);
  if (link.status !== 0) {
    console.error(link.stderr.slice(0, 4000));
    throw new Error(`ARM 链接失败（exit ${link.status}）`);
  }
  if (link.stderr && link.stderr.trim()) console.log('      链接器提示：' + link.stderr.trim().split('\n').slice(0, 6).join(' | '));
  console.log(`      链接成功：${path.relative(ROOT, ELF_PATH)}（${(fs.statSync(ELF_PATH).size / 1024).toFixed(0)} KB）`);

  console.log('[4/4] 检查 ELF 符号与体积…');
  const undef = (run(NM, ['-u', ELF_PATH]).stdout || '').trim().split('\n').filter(Boolean);
  const required = ['ui_init', 'ui_screen_p1_create', 'ui_bindings_sync', 'ui_var_speed_set', 'ui_events_bind', 'ui_events_init', 'ui_keypad_apply', 'ui_nav_to_page'];
  const symbolsOut = run(NM, [ELF_PATH]).stdout || '';
  const missing = required.filter((s) => !new RegExp(`\\b${s}\\b`).test(symbolsOut));
  const weakStubs = (symbolsOut.match(/\bW\s+Motor_Start\b|\bW\s+Alarm_Trigger\b/g) || []).length;
  const elfInfo = (run(READELF, ['-h', ELF_PATH]).stdout || '').split('\n').filter((l) => /Machine:|Class:|Entry point/.test(l)).map((l) => l.trim());
  const sizeOut = run(SIZE, [ELF_PATH]).stdout || '';
  console.log(sizeOut.trim());
  console.log('      ELF: ' + elfInfo.join(' | '));
  console.log(`      关键符号检查：${missing.length ? '缺少 ' + missing.join(', ') : '全部存在'}；弱符号桩（Motor_Start/Alarm_Trigger）：${weakStubs}`);
  if (undef.length) console.log('      未定义符号：' + undef.slice(0, 20).join(', '));
  if (missing.length) throw new Error('ELF 中缺少关键导出符号：' + missing.join(', '));
  if (undef.length) throw new Error('ELF 中存在未解析符号：' + undef.slice(0, 10).join(', '));

  const sizeLines = sizeOut.trim().split('\n');
  const last = sizeLines[sizeLines.length - 1].trim().split(/\s+/).map(Number);
  const result = {
    date: new Date().toISOString(),
    armGcc: gccVer,
    cpu: 'Cortex-M4 (FPv4-SP, hard float)',
    zip: path.basename(ZIP_PATH),
    generatedCFiles: generatedC.length,
    elf: path.relative(ROOT, ELF_PATH),
    elfBytes: fs.statSync(ELF_PATH).size,
    text: last[0], data: last[1], bss: last[2],
    flashBytes: last[0] + last[1],
    ramBytes: last[1] + last[2],
    weakStubs,
    undefinedSymbols: undef,
  };
  fs.writeFileSync(path.join(BUILD_DIR, 'verify-arm-result.json'), JSON.stringify(result, null, 2));
  console.log('✔ ARM Cortex-M4 交叉编译 + 真实 LVGL 8.3.11 链接验证通过');
}

main().catch((err) => {
  console.error('\n✘ ' + (err && err.message ? err.message : err));
  process.exit(1);
});
