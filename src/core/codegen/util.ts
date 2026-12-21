export function cString(s: string): string {
  return JSON.stringify(s).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function hexToLvColor(hex: string): string {
  const clean = (hex || '#000000').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  return `0x${full.toUpperCase()}`;
}

export function percentToOpa(pct: number): number {
  return Math.max(0, Math.min(255, Math.round((pct / 100) * 255)));
}

const C_KEYWORDS = new Set([
  'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extern', 'float', 'for', 'goto', 'if',
  'inline', 'int', 'long', 'register', 'restrict', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union',
  'unsigned', 'void', 'volatile', 'while', 'bool', 'true', 'false', 'NULL',
]);

export function sanitizeIdent(input: string, fallback = 'item'): string {
  let s = (input || '').normalize('NFKD').replace(/[^\x00-\x7F]/g, '');
  // 保留原 ASCII 字母数字，其他统一转为下划线
  s = (input || '').replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!s) s = fallback;
  if (/^[0-9]/.test(s)) s = `_${s}`;
  if (C_KEYWORDS.has(s)) s = `ui_${s}`;
  return s;
}

export function uniqueIdent(base: string, used: Set<string>): string {
  let name = base;
  let n = 2;
  while (used.has(name)) name = `${base}_${n++}`;
  used.add(name);
  return name;
}

export function cFloat(value: number): string {
  if (!Number.isFinite(value)) return '0.0f';
  const s = Number.isInteger(value) ? value.toFixed(1) : String(value);
  return `${s}f`;
}

export function cInt(value: number): string {
  return String(Math.trunc(Number.isFinite(value) ? value : 0));
}

export function cBool(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const s = String(value).trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'on' ? 'true' : 'false';
}

export function clampInt(n: number, min = -2147483648, max = 2147483647): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function indent(lines: string[], spaces = 4): string {
  const pad = ' '.repeat(spaces);
  return lines.map((l) => (l ? pad + l : l)).join('\n');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function arrayToC(lines: number[], perLine = 16, hexWidth = 2): string {
  const chunks: string[] = [];
  const prefix = hexWidth === 4 ? '0x' : '0x';
  for (let i = 0; i < lines.length; i += perLine) {
    const row = lines.slice(i, i + perLine).map((v) => prefix + v.toString(16).toUpperCase().padStart(hexWidth, '0'));
    chunks.push('    ' + row.join(', '));
  }
  return chunks.join(',\n');
}
