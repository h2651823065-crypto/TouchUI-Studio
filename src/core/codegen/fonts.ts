import opentype from 'opentype.js';
import type { Font as OpentypeFont } from 'opentype.js';
import type { Asset } from '../../types';
import { dataUrlToArrayBuffer, ensureFontLoaded } from '../assets';
import { arrayToC, sanitizeIdent } from './util';

export interface GeneratedFont {
  assetId: string;
  symbol: string;
  fileName: string;
  size: number;
  glyphCount: number;
  asciiCount: number;
  sparseCount: number;
  bitmapBytes: number;
  flashBytes: number;
  ramBytes: number;
  skippedChars: string[];
  requestedChars: number;
  content: string;
}

const fontCache = new Map<string, OpentypeFont>();

export async function getOpentypeFont(asset: Asset): Promise<OpentypeFont> {
  const cached = fontCache.get(asset.id);
  if (cached) return cached;
  const buf = await dataUrlToArrayBuffer(asset.dataUrl);
  const parsed = opentype.parse(buf) as OpentypeFont;
  fontCache.set(asset.id, parsed);
  return parsed;
}

function packGlyphNibbles(values: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 2) {
    const hi = values[i] & 0x0f;
    const lo = i + 1 < values.length ? values[i + 1] & 0x0f : 0;
    out.push((hi << 4) | lo);
  }
  return out;
}

export async function generateLvglFont(opts: {
  asset: Asset;
  size: number;
  chars: string[];
}): Promise<GeneratedFont> {
  const { asset } = opts;
  const size = Math.max(6, Math.min(128, Math.round(opts.size)));
  const family = await ensureFontLoaded(asset);
  const font = await getOpentypeFont(asset);
  const unitsPerEm = font.unitsPerEm || 1000;
  const asc = font.ascender || unitsPerEm * 0.88;
  const desc = font.descender || -unitsPerEm * 0.2;
  const lineHeight = Math.max(1, Math.ceil(((asc - desc) * size) / unitsPerEm));
  const baselineFromTop = Math.max(0, Math.min(lineHeight, Math.round((asc * size) / unitsPerEm)));
  const baseLine = Math.max(0, lineHeight - baselineFromTop);

  try {
    await document.fonts.load(`${size}px "${family}"`);
  } catch { /* 字体已加载，忽略 */ }

  const PAD = 8;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('当前浏览器不支持 Canvas 2D，无法生成字体位图');

  const requested = new Set<number>();
  for (let c = 32; c <= 126; c++) requested.add(c);
  for (const ch of opts.chars) {
    for (const c of Array.from(ch)) {
      const cp = c.codePointAt(0) ?? 0;
      if (cp >= 32 && cp <= 0xffff) requested.add(cp);
    }
  }
  const extraCps: number[] = [];
  const skipped = new Set<string>();
  for (const cp of Array.from(requested).sort((a, b) => a - b)) {
    if (cp < 127) continue;
    const gid = font.charToGlyphIndex(String.fromCodePoint(cp));
    if (gid > 0) extraCps.push(cp);
    else skipped.add(String.fromCodePoint(cp));
  }

  interface GlyphRec {
    cp: number;
    bitmapIndex: number;
    advW: number;
    boxW: number;
    boxH: number;
    ofsX: number;
    ofsY: number;
  }
  const allBitmap: number[] = [];
  const glyphs: GlyphRec[] = [{ cp: 0, bitmapIndex: 0, advW: 0, boxW: 0, boxH: 0, ofsX: 0, ofsY: 0 }];

  const rasterize = (cp: number): GlyphRec => {
    const ch = String.fromCodePoint(cp);
    const gid = font.charToGlyphIndex(ch);
    const advanceWidth = gid > 0 ? (font.glyphs.get(gid).advanceWidth ?? unitsPerEm * 0.5) : unitsPerEm * 0.5;
    const advancePx = (advanceWidth / unitsPerEm) * size;
    let advW = Math.round(advancePx * 16);
    advW = Math.max(0, Math.min(4095, advW));
    const bitmapIndex = allBitmap.length;
    const isSpace = cp === 32 || cp === 9 || cp === 10 || cp === 13;
    if (isSpace || gid === 0) {
      return { cp, bitmapIndex, advW, boxW: 0, boxH: 0, ofsX: 0, ofsY: 0 };
    }
    const glyph = font.glyphs.get(gid);
    if (!glyph.path || glyph.path.commands.length === 0) {
      return { cp, bitmapIndex, advW, boxW: 0, boxH: 0, ofsX: 0, ofsY: 0 };
    }
    const W = Math.ceil(advancePx) + PAD * 2 + 8;
    const H = lineHeight + PAD * 2 + 6;
    canvas.width = W;
    canvas.height = H;
    ctx.clearRect(0, 0, W, H);
    ctx.font = `${size}px "${family}"`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    const baselineY = PAD + baselineFromTop;
    ctx.fillText(ch, PAD, baselineY);
    const data = ctx.getImageData(0, 0, W, H).data;
    let minX = W, minY = H, maxX = -1, maxY = -1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const a = data[(y * W + x) * 4 + 3];
        if (a > 6) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) {
      return { cp, bitmapIndex, advW, boxW: 0, boxH: 0, ofsX: 0, ofsY: 0 };
    }
    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    const nibbles: number[] = [];
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const a = data[(y * W + x) * 4 + 3];
        nibbles.push(a > 7 ? Math.max(1, Math.min(15, Math.round(a / 17))) : 0);
      }
    }
    const packed = packGlyphNibbles(nibbles);
    for (const b of packed) allBitmap.push(b);
    return {
      cp,
      bitmapIndex,
      advW,
      boxW,
      boxH,
      ofsX: minX - PAD,
      ofsY: baselineY - (maxY + 1),
    };
  };

  for (let cp = 32; cp <= 126; cp++) glyphs.push(rasterize(cp));
  for (const cp of extraCps) glyphs.push(rasterize(cp));

  const symbol = `ui_font_${sanitizeIdent(asset.id, 'font')}_${size}`;
  const g = `${symbol}`;
  const asciiCount = 95;

  let unicodeListBlock = '';
  let cmapsBlock = `    {
        .range_start = 32,
        .range_length = 95,
        .glyph_id_start = 1,
        .unicode_list = NULL,
        .glyph_id_ofs_list = NULL,
        .list_length = 0,
        .type = LV_FONT_FMT_TXT_CMAP_FORMAT0_TINY,
    },`;
  if (extraCps.length > 0) {
    const first = extraCps[0];
    const last = extraCps[extraCps.length - 1];
    const offsets = extraCps.map((cp) => cp - first);
    unicodeListBlock = `static const uint16_t ${g}_unicode_list[] = {\n${arrayToC(offsets, 16, 4)}\n};\n\n`;
    cmapsBlock += `
    {
        .range_start = ${first},
        .range_length = ${last - first + 1},
        .glyph_id_start = ${asciiCount + 1},
        .unicode_list = ${g}_unicode_list,
        .glyph_id_ofs_list = NULL,
        .list_length = ${extraCps.length},
        .type = LV_FONT_FMT_TXT_CMAP_SPARSE_TINY,
    },`;
  }

  const glyphLines = glyphs.map((x) =>
    `    {.bitmap_index = ${x.bitmapIndex}, .adv_w = ${x.advW}, .box_w = ${x.boxW}, .box_h = ${x.boxH}, .ofs_x = ${x.ofsX}, .ofs_y = ${x.ofsY}},`,
  );
  const cmapNum = extraCps.length > 0 ? 2 : 1;

  const content = `/**
 * @file ${symbol}.c
 * @brief 由 TouchUI Studio 自动生成：LVGL 8.3 位图字体子集
 *        源字体: ${asset.name}
 *        字号: ${size}px   BPP: 4   行高: ${lineHeight}   基线: ${baseLine}
 *        字形: ASCII 95 + 非 ASCII ${extraCps.length}（按实际使用字符裁剪，共 ${glyphs.length - 1} 个字形）
 *        编码: UTF-8；未压缩位图（bitmap_format = 0）
 *        生成方式: 浏览器 Canvas 光栅化 + OpenType 度量，输出 LVGL lv_font_fmt_txt 原生格式
 */
#include "../ui.h"

static LV_ATTRIBUTE_LARGE_CONST const uint8_t ${g}_glyph_bitmap[] = {
${arrayToC(allBitmap, 20)}
};

static const lv_font_fmt_txt_glyph_dsc_t ${g}_glyph_dsc[] = {
${glyphLines.join('\n')}
};

${unicodeListBlock}static const lv_font_fmt_txt_cmap_t ${g}_cmaps[] = {
${cmapsBlock}
};

#if LV_VERSION_CHECK(8, 0, 0)
static lv_font_fmt_txt_glyph_cache_t ${g}_cache;
static const lv_font_fmt_txt_dsc_t ${g}_dsc = {
#else
static lv_font_fmt_txt_dsc_t ${g}_dsc = {
#endif
    .glyph_bitmap = ${g}_glyph_bitmap,
    .glyph_dsc = ${g}_glyph_dsc,
    .cmaps = ${g}_cmaps,
    .kern_dsc = NULL,
    .kern_scale = 0,
    .cmap_num = ${cmapNum},
    .bpp = 4,
    .kern_classes = 0,
    .bitmap_format = 0,
#if LV_VERSION_CHECK(8, 0, 0)
    .cache = &${g}_cache
#endif
};

const lv_font_t ${g} = {
    .get_glyph_dsc = lv_font_get_glyph_dsc_fmt_txt,
    .get_glyph_bitmap = lv_font_get_bitmap_fmt_txt,
    .line_height = ${lineHeight},
    .base_line = ${baseLine},
#if !(LVGL_VERSION_MAJOR == 6 && LVGL_VERSION_MINOR == 0)
    .subpx = LV_FONT_SUBPX_NONE,
#endif
#if LV_VERSION_CHECK(7, 4, 0) || LVGL_VERSION_MAJOR >= 8
    .underline_position = -2,
    .underline_thickness = 1,
#endif
    .dsc = &${g}_dsc,
    .fallback = NULL,
};
`;

  const descBytes = glyphs.length * 12;
  const cmapBytes = 24 + extraCps.length * 2;
  const flashBytes = allBitmap.length + descBytes + cmapBytes + 64;
  return {
    assetId: asset.id,
    symbol,
    fileName: `fonts/${symbol}.c`,
    size,
    glyphCount: glyphs.length - 1,
    asciiCount,
    sparseCount: extraCps.length,
    bitmapBytes: allBitmap.length,
    flashBytes,
    ramBytes: 72,
    skippedChars: Array.from(skipped).sort(),
    requestedChars: requested.size,
    content,
  };
}
