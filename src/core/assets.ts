import type { Asset } from '../types';
import { newId } from './defaults';
import { loadImageElement } from './codegen/images';

const loadedFonts = new Map<string, string>();

export function fontCssFamily(assetId: string): string {
  return `TouchUIFont_${assetId.replace(/[^A-Za-z0-9_]/g, '_')}`;
}

export async function dataUrlToArrayBuffer(dataUrl: string): Promise<ArrayBuffer> {
  const res = await fetch(dataUrl);
  return res.arrayBuffer();
}

export async function ensureFontLoaded(asset: Asset): Promise<string> {
  if (asset.kind !== 'font') throw new Error('不是字体资源');
  const family = fontCssFamily(asset.id);
  if (loadedFonts.has(asset.id)) return family;
  const buf = await dataUrlToArrayBuffer(asset.dataUrl);
  const face = new FontFace(family, buf);
  await face.load();
  document.fonts.add(face);
  loadedFonts.set(asset.id, family);
  return family;
}

export function isFontLoaded(assetId: string): boolean {
  return loadedFonts.has(assetId);
}

const IMAGE_TYPES = new Set(['png', 'jpg', 'jpeg', 'svg', 'bmp', 'gif', 'webp']);

export async function importAssetFile(file: File): Promise<Asset> {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const id = newId('asset');
  const dataUrl = await readAsDataURL(file);
  if (ext === 'ttf' || ext === 'otf') {
    if (file.size > 30 * 1024 * 1024) throw new Error('字体文件超过 30 MB，请先裁剪字符集');
    // 尝试验证字体可被浏览器加载
    try {
      const buf = await dataUrlToArrayBuffer(dataUrl);
      const face = new FontFace(fontCssFamily(id), buf);
      await face.load();
    } catch {
      throw new Error('字体文件无法解析，请确认是有效的 TTF / OTF 字体');
    }
    return { id, name: file.name, kind: 'font', mime: file.type || (ext === 'ttf' ? 'font/ttf' : 'font/otf'), dataUrl, size: file.size };
  }
  if (IMAGE_TYPES.has(ext)) {
    if (file.size > 8 * 1024 * 1024) throw new Error('图片超过 8 MB，嵌入式屏幕请尽量使用小尺寸图片');
    try {
      const img = await loadImageElement(dataUrl);
      let width = img.naturalWidth;
      let height = img.naturalHeight;
      if (ext === 'svg' && (!width || !height)) {
        const m = /viewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(await file.text().catch(() => ''));
        width = m ? Math.round(Number(m[1])) : 128;
        height = m ? Math.round(Number(m[2])) : 128;
      }
      if (!width || !height) { width = 128; height = 128; }
      return { id, name: file.name, kind: 'image', mime: file.type || `image/${ext}`, dataUrl, width, height, size: file.size };
    } catch {
      throw new Error('图片无法解析，请确认文件未损坏');
    }
  }
  throw new Error(`不支持的文件类型：.${ext}（支持 PNG / JPG / SVG / BMP / GIF / WEBP / TTF / OTF）`);
}

export function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}
