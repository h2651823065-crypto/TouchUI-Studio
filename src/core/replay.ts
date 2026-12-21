import type { CsvReplay } from '../types';

export interface CsvParseResult {
  values: number[];
  skipped: number;
}

/**
 * 解析 CSV 回放数据：
 *  - 每行一个数值（v）
 *  - 或两列 t,v（取第二列作为数值；第一列时间戳仅作记录，不参与插值，按 intervalMs 等间隔回放）
 *  - 分隔符支持逗号、分号、制表符、空格；表头与非数字行会被跳过
 */
export function parseCsvReplay(text: string): CsvParseResult {
  const values: number[] = [];
  let skipped = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cols = line.split(/[,;\t]+|\s+/).map((s) => s.trim()).filter(Boolean);
    const nums = cols.map((c) => Number(c));
    const numericCols = nums.filter((n) => Number.isFinite(n));
    if (!numericCols.length) { skipped++; continue; }
    const value = numericCols.length >= 2 ? numericCols[1] : numericCols[0];
    if (!Number.isFinite(value)) { skipped++; continue; }
    values.push(value);
    if (values.length >= 4096) break;
  }
  return { values, skipped };
}

export function csvReplayValue(csv: CsvReplay | undefined, tSec: number): number {
  const values = csv?.values ?? [];
  if (!values.length) return 0;
  const interval = Math.max(10, csv?.intervalMs ?? 1000);
  let idx = Math.floor((Math.max(0, tSec) * 1000) / interval);
  if (csv?.loop === false) idx = Math.min(idx, values.length - 1);
  else idx = idx % values.length;
  return values[idx];
}
