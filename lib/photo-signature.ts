/**
 * Small, offline "is this the same spot?" photo comparison.
 * Works on a 64×64 RGB thumbnail: structure (normalized brightness grid,
 * tolerant of small shifts and lighting changes), a difference hash, and
 * a coarse colour histogram. No network, no ML model.
 */

export const SIG_SIZE = 64;
const GRID = 16;

export interface PhotoSignature {
  v: 1;
  /** 16×16 normalized brightness grid (mean 0, std 1) */
  grid: number[];
  /** 64-bit difference hash as a 0/1 string */
  hash: string;
  /** 4×4×4 RGB histogram, sums to 1 */
  hist: number[];
  /** brightness spread of the thumbnail (0–255); low = blank/covered lens */
  detail: number;
}

/** rgba: SIG_SIZE*SIG_SIZE*4 bytes */
export function signatureFromRGBA(rgba: Uint8Array | number[], size = SIG_SIZE): PhotoSignature {
  const n = size * size;
  const gray = new Float64Array(n);
  const hist = new Array(64).fill(0);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = y;
    sum += y;
    hist[(r >> 6) * 16 + (g >> 6) * 4 + (b >> 6)] += 1 / n;
  }
  const mean = sum / n;
  let varSum = 0;
  for (let i = 0; i < n; i++) varSum += (gray[i] - mean) ** 2;
  const detail = Math.sqrt(varSum / n);

  // block means → 16×16 grid
  const cell = size / GRID;
  const g16 = new Array(GRID * GRID).fill(0);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) g16[Math.floor(y / cell) * GRID + Math.floor(x / cell)] += gray[y * size + x] / (cell * cell);
  const gm = g16.reduce((a, b) => a + b, 0) / g16.length;
  const gs = Math.sqrt(g16.reduce((a, b) => a + (b - gm) ** 2, 0) / g16.length) || 1;
  const grid = g16.map((v) => +((v - gm) / gs).toFixed(3));

  // dHash on a 9×8 resample of the grid area
  const bins = (w: number, h: number) => {
    const out = new Array(w * h).fill(0);
    const cw = size / w, ch = size / h;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) out[Math.min(h - 1, Math.floor(y / ch)) * w + Math.min(w - 1, Math.floor(x / cw))] += gray[y * size + x];
    return out;
  };
  const d = bins(9, 8);
  let hash = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) hash += d[y * 9 + x] > d[y * 9 + x + 1] ? '1' : '0';

  return { v: 1, grid, hash, hist: hist.map((h) => +h.toFixed(4)), detail: +detail.toFixed(1) };
}

/** Best normalized correlation over shifts of up to ±2 cells. */
function shiftedNCC(a: number[], b: number[]) {
  let best = -1;
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      const xs: number[] = [], ys: number[] = [];
      for (let y = 0; y < GRID; y++)
        for (let x = 0; x < GRID; x++) {
          const x2 = x + dx, y2 = y + dy;
          if (x2 < 0 || y2 < 0 || x2 >= GRID || y2 >= GRID) continue;
          xs.push(a[y * GRID + x]);
          ys.push(b[y2 * GRID + x2]);
        }
      const m1 = xs.reduce((s, v) => s + v, 0) / xs.length;
      const m2 = ys.reduce((s, v) => s + v, 0) / ys.length;
      let num = 0, d1 = 0, d2 = 0;
      for (let i = 0; i < xs.length; i++) {
        num += (xs[i] - m1) * (ys[i] - m2);
        d1 += (xs[i] - m1) ** 2;
        d2 += (ys[i] - m2) ** 2;
      }
      const ncc = num / (Math.sqrt(d1 * d2) || 1);
      if (ncc > best) best = ncc;
    }
  return best;
}

export interface MatchResult {
  score: number; // 0–1
  match: boolean;
  reason?: 'blank';
}

export const MATCH_THRESHOLD = 0.62;

export function comparePhotos(ref: PhotoSignature, shot: PhotoSignature): MatchResult {
  if (shot.detail < 10) return { score: 0, match: false, reason: 'blank' };
  const ncc = Math.max(0, shiftedNCC(ref.grid, shot.grid));
  let same = 0;
  for (let i = 0; i < 64; i++) if (ref.hash[i] === shot.hash[i]) same++;
  const hashSim = Math.max(0, (same / 64 - 0.5) * 2); // random photos ≈ 0
  let inter = 0;
  for (let i = 0; i < 64; i++) inter += Math.min(ref.hist[i], shot.hist[i]);
  const score = 0.55 * ncc + 0.25 * hashSim + 0.2 * inter;
  return { score: +score.toFixed(3), match: score >= MATCH_THRESHOLD };
}
