import qrcode from 'qrcode-generator';

export interface QrMatrix {
  size: number;
  /** modules[row][col]，true 表示深色模块 */
  modules: boolean[][];
}

const cache = new Map<string, QrMatrix>();

/**
 * 用 qrcode-generator 计算二维码模块矩阵（纠错等级 M，自动版本）。
 * 设计画布与预览仿真器用它绘制真实二维码；导出工程中的二维码由 LVGL 内置 lv_qrcode 生成。
 */
export function qrMatrixFor(text: string): QrMatrix {
  const key = text || '';
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(key || ' ');
    qr.make();
    const n = qr.getModuleCount();
    const modules: boolean[][] = [];
    for (let r = 0; r < n; r++) {
      const row: boolean[] = [];
      for (let c = 0; c < n; c++) row.push(qr.isDark(r, c));
      modules.push(row);
    }
    const res: QrMatrix = { size: n, modules };
    if (cache.size > 64) cache.clear();
    cache.set(key, res);
    return res;
  } catch {
    return { size: 0, modules: [] };
  }
}
