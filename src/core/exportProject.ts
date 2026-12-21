import JSZip from 'jszip';
import type { ExportFile, ExportResult, ExportWarning, Project } from '../types';
import { defaultUserCode } from './defaults';
import { buildContext, collectFontChars } from './codegen/context';
import { generateCoreFiles, computeStats, generateReadme } from './codegen/app';
import { generateLvglImage } from './codegen/images';
import type { GeneratedImage } from './codegen/images';
import { generateLvglFont } from './codegen/fonts';
import type { GeneratedFont } from './codegen/fonts';

export interface ExportOptions {
  onProgress?: (message: string, percent?: number) => void;
}

export async function buildExport(project: Project, opts: ExportOptions = {}): Promise<ExportResult> {
  const ctx = buildContext(project);
  const warnings: ExportWarning[] = [];
  const progress = opts.onProgress ?? (() => {});

  progress('分析工程与绑定…', 5);
  if (!project.userCode || !project.userCode.c || !project.userCode.h) {
    warnings.push({ level: 'warn', message: '工程未保存用户代码（ui_user.c/h），已使用默认模板导出。' });
  }

  const images: GeneratedImage[] = [];
  const imageAssets = project.assets.filter((a) => a.kind === 'image');
  for (let i = 0; i < imageAssets.length; i++) {
    const asset = imageAssets[i];
    progress(`转换图片 ${i + 1}/${imageAssets.length}：${asset.name}`, 10 + Math.round((i / Math.max(1, imageAssets.length)) * 25));
    try {
      images.push(await generateLvglImage(asset));
    } catch (err) {
      warnings.push({ level: 'warn', message: `图片「${asset.name}」转换失败：${(err as Error).message}，已跳过。` });
    }
  }
  if (imageAssets.length === 0) progress('没有图片资源，跳过图片转换', 25);

  const fonts: GeneratedFont[] = [];
  for (let i = 0; i < ctx.fonts.length; i++) {
    const use = ctx.fonts[i];
    const chars = collectFontChars(project, use.assetId);
    progress(`生成字体 ${i + 1}/${ctx.fonts.length}：${use.asset.name} @ ${use.fontSize}px（${chars.length} 字符）`, 35 + Math.round((i / Math.max(1, ctx.fonts.length)) * 45));
    try {
      fonts.push(await generateLvglFont({ asset: use.asset, size: use.fontSize, chars }));
    } catch (err) {
      warnings.push({ level: 'warn', message: `字体「${use.asset.name}」${use.fontSize}px 生成失败：${(err as Error).message}` });
    }
  }
  if (ctx.fonts.length === 0) progress('没有导入字体，使用 LVGL 默认字体', 70);

  // 确保用户代码存在
  if (!project.userCode?.c || !project.userCode?.h) {
    project = { ...project, userCode: defaultUserCode(project.name) };
  }

  progress('生成页面 / 事件 / 变量绑定 C 代码…', 82);
  const core = generateCoreFiles(ctx, images, fonts);
  const files: ExportFile[] = core.files;
  warnings.push(...core.warnings);

  const baseStats = computeStats(ctx, files, images, fonts);
  const readme = generateReadme(ctx, baseStats, warnings);
  files.push({ path: 'TouchUI/README.md', content: readme });
  const readmeBytes = new TextEncoder().encode(readme).length;
  baseStats.totalBytes += readmeBytes;

  progress('打包导出文件…', 96);
  return { files, warnings, stats: baseStats };
}

export async function buildExportZip(project: Project, opts: ExportOptions = {}): Promise<{ blob: Blob; fileName: string; result: ExportResult }> {
  const result = await buildExport(project, opts);
  const zip = new JSZip();
  for (const f of result.files) {
    zip.file(f.path, f.content);
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const safeName = (project.name || 'TouchUI').replace(/[\\/:*?"<>|]/g, '_').trim() || 'TouchUI';
  return { blob, fileName: `${safeName}-TouchUI-LVGL83.zip`, result };
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
