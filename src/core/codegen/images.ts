import type { Asset } from '../../types';
import { arrayToC, sanitizeIdent } from './util';

export interface GeneratedImage {
  assetId: string;
  symbol: string;
  fileName: string;
  width: number;
  height: number;
  bytes: number;
  hasAlpha: boolean;
  content: string;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

export function imageAssetSize(asset: Asset): { width: number; height: number } {
  if (asset.kind !== 'image') return { width: 0, height: 0 };
  const m = /<svg[\s\S]*?viewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(asset.dataUrl);
  const w = asset.width || (m ? Math.round(Number(m[1])) : 0) || 128;
  const h = asset.height || (m ? Math.round(Number(m[2])) : 0) || 128;
  return { width: Math.max(1, Math.min(2048, w)), height: Math.max(1, Math.min(2048, h)) };
}

export function findImageSymbol(projectAssets: Asset[], assetId?: string): string | null {
  const asset = projectAssets.find((a) => a.id === assetId && a.kind === 'image');
  if (!asset) return null;
  return `ui_img_${sanitizeIdent(asset.id, 'image')}`;
}

/** 将图片栅格化为 LVGL 8.3 的 RGB565 / RGB565+Alpha 图像 C 源文件 */
export async function generateLvglImage(asset: Asset): Promise<GeneratedImage> {
  const img = await loadImageElement(asset.dataUrl);
  const size = imageAssetSize(asset);
  const width = asset.width && asset.kind === 'image' && asset.width > 0 ? asset.width : (img.naturalWidth || size.width);
  const height = asset.height && asset.kind === 'image' && asset.height > 0 ? asset.height : (img.naturalHeight || size.height);
  const w = Math.max(1, Math.min(1024, width));
  const h = Math.max(1, Math.min(1024, height));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('当前浏览器不支持 Canvas 2D，无法转换图片');
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img, 0, 0, w, h);
  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, w, h);
  } catch {
    throw new Error('读取图片像素失败（画布被污染）');
  }
  const px = imageData.data;
  let hasAlpha = false;
  for (let i = 3; i < px.length; i += 4) {
    if (px[i] < 255) { hasAlpha = true; break; }
  }

  const bytes: number[] = [];
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const c = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
    bytes.push(c & 0xff, (c >> 8) & 0xff);
    if (hasAlpha) bytes.push(px[i + 3]);
  }

  const symbol = `ui_img_${sanitizeIdent(asset.id, 'image')}`;
  const cf = hasAlpha ? 'LV_IMG_CF_TRUE_COLOR_ALPHA' : 'LV_IMG_CF_TRUE_COLOR';
  const content = `/**
 * @file ${symbol}.c
 * @brief 由 TouchUI Studio 自动生成：${asset.name}
 *        格式: RGB565${hasAlpha ? ' + 8bit Alpha（每像素 3 字节）' : '（每像素 2 字节，小端）'}
 *        尺寸: ${w} x ${h}
 *        注意: 导出工程的 LV_COLOR_DEPTH 需为 16、LV_COLOR_16_SWAP 为 0。
 */
#include "../ui.h"

static const LV_ATTRIBUTE_MEM_ALIGN LV_ATTRIBUTE_LARGE_CONST uint8_t ${symbol}_map[] = {
${arrayToC(bytes, 20)}
};

const lv_img_dsc_t ${symbol} = {
    .header.cf = ${cf},
    .header.always_zero = 0,
    .header.reserved = 0,
    .header.w = ${w},
    .header.h = ${h},
    .data_size = (uint32_t)sizeof(${symbol}_map),
    .data = ${symbol}_map,
};
`;
  const fileName = `images/${symbol}.c`;
  return { assetId: asset.id, symbol, fileName, width: w, height: h, bytes: bytes.length, hasAlpha, content };
}
