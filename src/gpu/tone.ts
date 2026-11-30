/**
 * 网点场 + 面积精确阈值表
 *
 * 不变量：阈值表对每个目标面积 a 反解阈值 t，使渲染出的平均覆盖率**精确等于 a**：
 *
 *      E(t) = mean_s[ 1 − smoothstep(t − wOut, t + wIn, s) ]  ≡  a
 *
 * 软边（wIn 内过渡 / wOut 外侧墨晕）参与反解，所以"边缘晕开"再宽也不会让网点
 * 面积失真 —— 这是补偿曲线能压进 2% 的前提。s 是网点场值（0..1）。
 *
 * 同一套定义服务三方：
 *   · WGSL 打样 shader（阈值表 + 同构网点场 + 同构软边公式）
 *   · WGSL 量测 shader（渲染灰梯尺并求平均 → 实测响应）
 *   · CPU 参考实现（单元测试 / 无 GPU 降级）
 */
import type { ScreenKind, SpotShape } from '../model/types';
import { clamp, clamp01, smoothstep } from '../lib/math';

export const SHAPE_NAMES: SpotShape[] = ['round', 'ellipse', 'square', 'diamond', 'line'];
export const SHAPE_LABELS: Record<SpotShape, string> = {
  round: '圆形',
  ellipse: '椭圆',
  square: '方形',
  diamond: '菱形',
  line: '线条',
};

export function shapeIndex(s: SpotShape): number {
  const i = SHAPE_NAMES.indexOf(s);
  return i < 0 ? 0 : i;
}

/** 网点场原始值（未归一化）。uv 以单元格中心为原点，范围 ±0.5 */
export function rawSpot(shape: number, ux: number, uy: number, ratio: number): number {
  const ax = Math.abs(ux);
  const ay = Math.abs(uy);
  switch (shape) {
    case 1: {
      const k = clamp(ratio, 0.35, 2.8);
      return (4 * (ux * ux * k + uy * uy / k)) / (k + 1 / k);
    }
    case 2:
      return 2 * Math.max(ax, ay);
    case 3:
      return ax + ay;
    case 4:
      return 2 * ay;
    default:
      return 2 * (ux * ux + uy * uy);
  }
}

/* ------------------------------------------------------------------ */
/* 软边                                                                */
/* ------------------------------------------------------------------ */

export interface SoftEdges {
  wIn: number;
  wOut: number;
}

/** 由边缘物理增长 δ (mm) 与特征尺寸 p (mm) 推软边宽度 */
export function softEdges(deltaMm: number, featureMm: number): SoftEdges {
  const r = clamp(deltaMm / Math.max(0.02, featureMm), 0, 0.6);
  return { wIn: 0.05, wOut: 0.05 + clamp(2.6 * r, 0, 0.5) };
}

export const W_IN_MAX = 0.05;
export const W_OUT_MAX = 0.55;

/** 覆盖率（与 WGSL 完全同构） */
export function coverageFromS(t: number, s: number, wIn: number, wOut: number): number {
  return 1 - smoothstep(t - wOut, t + wIn, s);
}

/* ------------------------------------------------------------------ */
/* 阈值表                                                              */
/* ------------------------------------------------------------------ */

export interface ToneConfig {
  kind: ScreenKind;
  shape: SpotShape;
  ratio: number;
  deform: number;
  wIn: number;
  wOut: number;
  fmGrainUm: number;
  grain: number;
}

export interface ToneTable {
  thresholds: Float32Array; // 257
  sScale: number;
  wIn: number;
  wOut: number;
  /** 版上面积 → 实测平均覆盖率（应 ≈ 恒等；用于自检） */
  responseAt: (area: number) => number;
  /** 最小可达面积 / 最大可达面积（用于自检） */
  range: [number, number];
}

const cache = new Map<string, ToneTable>();

function cacheKey(c: ToneConfig): string {
  return [
    c.kind,
    c.shape,
    c.ratio.toFixed(2),
    c.deform.toFixed(3),
    c.grain.toFixed(2),
    c.fmGrainUm.toFixed(1),
    c.wIn.toFixed(3),
    c.wOut.toFixed(3),
  ].join('|');
}

/* --- 网点场分布 --- */

const AM_N = 256;
const FM_N = 128;

export function hash21(x: number, y: number): number {
  // Dave Hoskins hash21（与 WGSL 同构）
  let px = fract(x * 0.1031);
  let py = fract(y * 0.1031);
  let pz = fract(x * 0.1031);
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px = fract(px + d);
  py = fract(py + d);
  pz = fract(pz + d);
  return fract((px + py) * pz);
}
function fract(v: number): number {
  return v - Math.floor(v);
}

export function fmValue(px: number, py: number, g: number): number {
  const n0 = hash21(px / g, py / g);
  const n1 = hash21(px / (g * 2.6) + 17.3, py / (g * 2.6) + 9.1);
  return clamp01(n0 * 0.72 + n1 * 0.28);
}

function sampleAm(c: ToneConfig): { vals: Float32Array; sScale: number } {
  const n = AM_N;
  const vals = new Float32Array(n * n);
  const d = c.deform * 0.5;
  const sx = 1 + d;
  const sy = 1 - d * 0.5;
  let sMax = 1e-6;
  let k = 0;
  for (let j = 0; j < n; j++) {
    const uy = (j + 0.5) / n - 0.5;
    for (let i = 0; i < n; i++) {
      const ux = (i + 0.5) / n - 0.5;
      const s = rawSpot(shapeIndex(c.shape), ux * sx, uy * sy, c.ratio);
      vals[k++] = s;
      if (s > sMax) sMax = s;
    }
  }
  for (let i = 0; i < vals.length; i++) vals[i] /= sMax;
  return { vals, sScale: sMax };
}

function sampleFm(c: ToneConfig): Float32Array {
  const n = FM_N;
  const g = Math.max(0.006, c.fmGrainUm / 1000);
  const span = g * 40;
  const vals = new Float32Array(n * n);
  let k = 0;
  for (let j = 0; j < n; j++) {
    const py = ((j + 0.37) / n) * span;
    for (let i = 0; i < n; i++) {
      const px = ((i + 0.61) / n) * span;
      vals[k++] = fmValue(px, py, g);
    }
  }
  return vals;
}

const BINS = 4096;

function histogram(vals: Float32Array): { counts: Float32Array; total: number } {
  const counts = new Float32Array(BINS);
  for (let i = 0; i < vals.length; i++) {
    const v = clamp01(vals[i]);
    const b = Math.min(BINS - 1, Math.floor(v * BINS));
    counts[b]++;
  }
  return { counts, total: vals.length };
}

function prefixOf(counts: Float32Array): Float32Array {
  const p = new Float32Array(BINS + 1);
  for (let i = 0; i < BINS; i++) p[i + 1] = p[i] + counts[i];
  return p;
}

/** E(t)：给定阈值 t，平均覆盖率。递减。 */
function makeE(counts: Float32Array, pre: Float32Array, total: number, wIn: number, wOut: number) {
  const binW = 1 / BINS;
  return (t: number): number => {
    const lo = t - wOut;
    const hi = t + wIn;
    // s ∈ [0,1]。hi ≤ 0 时所有 s ≥ hi → smoothstep=1 → 覆盖 0
    if (hi <= 0) return 0;
    // lo ≥ 1 时所有 s ≤ lo → smoothstep=0 → 覆盖 1
    if (lo >= 1) return 1;
    const bLo = Math.max(0, Math.floor(lo * BINS));
    const bHi = Math.min(BINS - 1, Math.ceil(hi * BINS));
    // 低于 lo 的 bin：完全覆盖
    const below = pre[Math.min(bLo, BINS)];
    let mid = 0;
    for (let b = bLo; b <= bHi; b++) {
      const c = counts[b];
      if (c === 0) continue;
      const center = (b + 0.5) * binW;
      mid += c * coverageFromS(t, center, wIn, wOut);
    }
    return clamp01((below + mid) / total);
  };
}

const T_GRID = 1024;

export function buildToneTable(c: ToneConfig): ToneTable {
  const key = cacheKey(c);
  const hit = cache.get(key);
  if (hit) return hit;

  const am = sampleAm(c);
  const amHist = histogram(am.vals);
  const amE = makeE(amHist.counts, prefixOf(amHist.counts), amHist.total, c.wIn, c.wOut);

  let fmE: ((t: number) => number) | null = null;
  if (c.kind !== 'am') {
    const fh = histogram(sampleFm(c));
    fmE = makeE(fh.counts, prefixOf(fh.counts), fh.total, c.wIn, c.wOut);
  }

  const grain = clamp01(c.grain);
  const E = (t: number): number => {
    const a = amE(t);
    if (!fmE) return a;
    const f = fmE(t);
    if (c.kind === 'fm') return f;
    return (1 - grain) * a + grain * f;
  };

  // E(t) 随 t 单调**增**：t 越低网点越大（全满），t 越高网点越小（全空）
  const tMin = -(W_IN_MAX + 0.12); // 全满
  const tMax = 1 + W_OUT_MAX + 0.12; // 全空
  const gridT = new Float32Array(T_GRID);
  const gridE = new Float32Array(T_GRID);
  for (let i = 0; i < T_GRID; i++) {
    const t = tMin + ((tMax - tMin) * i) / (T_GRID - 1);
    gridT[i] = t;
    gridE[i] = E(t);
  }
  // 强制单调递增
  for (let i = 1; i < T_GRID; i++) if (gridE[i] < gridE[i - 1]) gridE[i] = gridE[i - 1];

  const thresholds = new Float32Array(257);
  let gi = 0;
  for (let ai = 0; ai <= 256; ai++) {
    const want = ai / 256;
    // 找满足 E(t) >= want 的最小 t
    while (gi < T_GRID - 1 && gridE[gi] < want) gi++;
    if (gi === 0) {
      thresholds[ai] = gridT[0];
      continue;
    }
    const e0 = gridE[gi - 1];
    const e1 = gridE[gi];
    const f = e1 > e0 ? clamp01((want - e0) / (e1 - e0)) : 0;
    thresholds[ai] = gridT[gi - 1] + (gridT[gi] - gridT[gi - 1]) * f;
  }
  for (let i = 1; i <= 256; i++) if (thresholds[i] < thresholds[i - 1]) thresholds[i] = thresholds[i - 1];

  const responseAt = (area: number): number => E(thresholdAt(thresholds, area));
  const range: [number, number] = [gridE[0], gridE[T_GRID - 1]];

  const table: ToneTable = {
    thresholds,
    sScale: am.sScale,
    wIn: c.wIn,
    wOut: c.wOut,
    responseAt,
    range,
  };
  if (cache.size > 160) cache.delete(cache.keys().next().value as string);
  cache.set(key, table);
  return table;
}

export function thresholdAt(thresholds: Float32Array, area: number): number {
  const x = clamp01(area) * 256;
  const i = Math.min(255, Math.floor(x));
  const f = x - i;
  return thresholds[i] * (1 - f) + thresholds[i + 1] * f;
}

/* ------------------------------------------------------------------ */
/* CPU 参考渲染：单点覆盖率（与 WGSL screenAt 同构）                    */
/* ------------------------------------------------------------------ */

export interface ScreenParams {
  lpi: number;
  angleDeg: number;
  kind: ScreenKind;
  shape: SpotShape;
  ratio: number;
  deform: number;
  fmGrainUm: number;
  grain: number;
}

/** 返回该像素的平均墨量覆盖率（4 子采样） */
export function coverageCPU(
  pmmX: number,
  pmmY: number,
  area: number,
  table: ToneTable,
  p: ScreenParams,
  dpi: number,
): number {
  if (area <= 0) return 0;
  const a = clamp01(area);
  const t = thresholdAt(table.thresholds, a);
  const cell = 25.4 / Math.max(20, p.lpi);
  const rad = (p.angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const d = p.deform * 0.5;
  const g = Math.max(0.006, p.fmGrainUm / 1000);
  const px = 25.4 / dpi;

  const sampleAt = (x: number, y: number): number => {
    const x0 = x * cosA + y * sinA;
    const y0 = -x * sinA + y * cosA;
    const u = x0 / cell - Math.floor(x0 / cell) - 0.5;
    const v = y0 / cell - Math.floor(y0 / cell) - 0.5;
    const s = rawSpot(shapeIndex(p.shape), u * (1 + d), v * (1 - d * 0.5), p.ratio) / table.sScale;
    const amCov = coverageFromS(t, s, table.wIn, table.wOut);
    if (p.kind === 'am') return amCov;
    const fmCov = coverageFromS(t, fmValue(x, y, g), table.wIn, table.wOut);
    if (p.kind === 'fm') return fmCov;
    const w = clamp01(p.grain);
    return (1 - w) * amCov + w * fmCov;
  };

  const offs = [0.25, 0.75];
  let acc = 0;
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 2; i++) acc += sampleAt(pmmX + offs[i] * px, pmmY + offs[j] * px);
  return acc / 4;
}

/* ------------------------------------------------------------------ */
/* 参考量测：在给定 dpi 下渲染一块面积并求平均                          */
/* ------------------------------------------------------------------ */

/**
 * 与 GPU 量测同义的 CPU 版：渲染 sizePx × sizePx 的灰块，返回平均覆盖率。
 * 用于单元测试验证 area-exact 不变量。
 */
export function measurePatchCPU(
  area: number,
  table: ToneTable,
  p: ScreenParams,
  dpi: number,
  sizePx: number,
  originPx = 0,
): number {
  let sum = 0;
  const px = 25.4 / dpi;
  for (let j = 0; j < sizePx; j++) {
    for (let i = 0; i < sizePx; i++) {
      sum += coverageCPU((originPx + i + 0.5) * px, (originPx + j + 0.5) * px, area, table, p, dpi);
    }
  }
  return sum / (sizePx * sizePx);
}

/** 网穴边长 (mm) */
export function cellSizeMm(lpi: number): number {
  return 25.4 / Math.max(20, lpi);
}

/** 给定网点面积，等面积圆点直径 (mm) */
export function dotDiameterMm(area: number, lpi: number): number {
  const p = cellSizeMm(lpi);
  return 2 * Math.sqrt((clamp01(area) * p * p) / Math.PI);
}

/** 网纹辊网穴几何 */
export function aniloxCellGeometry(linePerCm: number, volumeCm3m2: number) {
  // 网穴间距：1cm / 线数 → µm
  const pitchUm = 1e4 / clamp(linePerCm, 100, 900);
  // 每 m² 网穴数
  const cellsPerM2 = (linePerCm * 100) ** 2;
  // 1 cm³ = 1e12 µm³
  const volPerCellUm3 = (volumeCm3m2 * 1e12) / Math.max(1, cellsPerM2);
  const openArea = pitchUm * pitchUm * 0.78;
  return { pitchUm, openAreaPct: 78, depthUm: volPerCellUm3 / openArea };
}
