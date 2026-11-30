/**
 * 柔版网点扩大物理模型
 *
 * 输出每条色版的扩大参数（gmax 机械扩大、optical 光学扩大、δ 边缘增长），
 * 它们是 WGSL 打样 shader 的唯一输入；同时提供 JS 解析模型 forward(a)，
 * 用于无 GPU 降级与 UI 预判。
 *
 * 补偿 LUT 不从这里直接反演 —— 而是从 GPU 渲染的灰梯尺上**量测**响应曲线
 * 后反解，再回灌 GPU 复测。本模型只保证：GPU 渲染的网点面积在构造上等于
 * forwardTone(a)（阈值表面积精确），两条路径因此一致；UI 会显示二者偏差。
 */
import type {
  AniloxSpec,
  ChannelConfig,
  PlateSpec,
  PressSpec,
  ScreeningConfig,
  SubstrateSpec,
  TargetSpec,
  TonePoint,
} from '../model/types';
import { clamp, clamp01, lerp } from '../lib/math';

/** 峰值扩大与 δ/p 的比例系数（由典型柔版实测曲线回归） */
export const GAIN_K = 4.2;
export const GAIN_GMAX_MAX = 0.32;

/** 网点特征尺寸 (mm)：调幅为网穴边长，调频为颗粒直径 */
export function featureSizeMm(s: Pick<ScreeningConfig, 'kind' | 'lpi' | 'fmGrainUm'>): number {
  const am = 25.4 / Math.max(20, s.lpi);
  const fm = Math.max(0.006, s.fmGrainUm / 1000);
  if (s.kind === 'fm') return fm;
  if (s.kind === 'hybrid') return lerp(am, fm, 0.4);
  return am;
}

/**
 * 压印中网点边缘的物理增长量 δ（每侧，mm）。
 *
 *  · 印刷压力   ∝ (impression / 0.10)^0.65
 *  · 版材硬度   ∝ (60 / ShoreA)^0.55
 *  · 网纹辊容积 ∝ (vol / 3.0)^0.30
 *  · 机速       ∝ (150 / speed)^0.10
 * 再乘承印物铺展、版材表面能与版材厚度修正。
 */
export function computeEdgeGrowthMm(
  plate: PlateSpec,
  anilox: AniloxSpec,
  press: PressSpec,
  substrate: SubstrateSpec,
): number {
  const base = 0.0075;
  const kImp = Math.pow(Math.max(0.005, press.impressionMm) / 0.1, 0.65);
  const kHard = Math.pow(60 / clamp(plate.hardnessShoreA, 30, 90), 0.55);
  const kVol = Math.pow(clamp(anilox.volumeCm3m2, 0.5, 10) / 3.0, 0.3);
  const kSpeed = Math.pow(150 / clamp(press.speedMpm, 20, 500), 0.1);
  const kSub = clamp(substrate.spreadFactor, 0.6, 1.4);
  const kPlate = clamp(plate.surfaceEnergy, 0.7, 1.3);
  const kThick = Math.pow(clamp(plate.thicknessMm / 1.7, 0.7, 1.6), 0.18);
  return base * kImp * kHard * kVol * kSpeed * kSub * kPlate * kThick;
}

/** 墨层厚度相对值 0.6..1.3 */
export function inkDensityFactor(anilox: AniloxSpec, plate: PlateSpec): number {
  const vol = clamp(anilox.volumeCm3m2, 0.8, 9) / 3.2;
  const transfer = 0.86 + 0.14 * clamp((plate.hardnessShoreA - 40) / 40, 0, 1);
  return clamp(Math.pow(vol, 0.45) * transfer, 0.6, 1.3);
}

/** 形状因子：边缘周长/面积比的修正 */
export function shapeFactor(shape: ScreeningConfig['shape']): number {
  switch (shape) {
    case 'round':
      return 1.0;
    case 'ellipse':
      return 1.03;
    case 'square':
      return 0.92;
    case 'diamond':
      return 0.98;
    case 'line':
      return 1.12;
  }
}

/**
 * 峰值机械扩大量 (0..GAIN_GMAX_MAX)
 *
 * 由几何推导：50% 网点是等面积圆，半径 r = p·√(0.5/π)。边缘每侧增长 δ 后
 * 半径 r+δ，印出面积 = π(r+δ)²，相对单元格的面积增量：
 *      gain = 2π(r/p)·c + π·c² ,  r/p = √(0.5/π) ,  c = δ/p
 *           = 2√(π/2)·c + π·c²  ≈ 2.5066·c + 3.1416·c²
 * 其中 c 含 1.42 的铺展修正（印刷下网点边缘的实际墨量扩散大于理想几何）。
 * 该值就是 forwardTone 在 a=0.5 处的增益（4a(1−a) 在 0.5 处取 1），
 * 因此「网点直径」表、曲线图与 WGSL 渲染三处数值完全自洽。
 */
export function computeGmax(
  ch: Pick<ChannelConfig, 'plate' | 'anilox' | 'screening'>,
  substrate: SubstrateSpec,
  press: PressSpec,
): number {
  const delta = computeEdgeGrowthMm(ch.plate, ch.anilox, press, substrate);
  const p = featureSizeMm(ch.screening);
  let c = (delta / Math.max(0.02, p)) * shapeFactor(ch.screening.shape);
  // 边缘墨量在网点周围多铺出约一倍的面积（打印阴影 + 毛细铺展的修正）
  c *= 1.42;
  if (ch.screening.kind === 'fm') c *= 0.55;
  else if (ch.screening.kind === 'hybrid') c *= 0.8;
  c *= 1 + 0.15 * clamp(press.deform, 0, 0.6);
  const g = 2 * Math.sqrt(Math.PI / 2) * c + Math.PI * c * c;
  return clamp(g, 0, GAIN_GMAX_MAX);
}

export interface GainModel {
  gmax: number;
  optical: number;
  deltaMm: number;
  featureMm: number;
  inkDensity: number;
}

export function gainModelFor(
  ch: ChannelConfig,
  substrate: SubstrateSpec,
  press: PressSpec,
): GainModel {
  return {
    gmax: computeGmax(ch, substrate, press),
    optical: clamp(substrate.opticalGain, 0, 0.2),
    deltaMm: computeEdgeGrowthMm(ch.plate, ch.anilox, press, substrate),
    featureMm: featureSizeMm(ch.screening),
    inkDensity: inkDensityFactor(ch.anilox, ch.plate) * clamp(ch.opacity, 0.5, 1.1),
  };
}

/**
 * 前向响应：版上网点面积 a → 印出网点面积。
 *
 *   机械扩大  mech = a + gmax · 4a(1−a)        （两端为 0，中点达峰，单调）
 *   光学扩大  out  = mech + optical · 4·mech·(1−mech)
 *
 * 4a(1−a) 是几何边缘增长的二阶近似：浅调网点相对增长大、中间调绝对扩大最大、
 * 高调因孔洞闭合而收敛 —— 与柔版实测的 TVI 形状一致。
 */
export function forwardTone(a: number, m: Pick<GainModel, 'gmax' | 'optical'>): number {
  const x = clamp01(a);
  if (x <= 0) return 0;
  const mech = x + m.gmax * 4 * x * (1 - x);
  const out = mech + m.optical * 4 * mech * (1 - mech);
  return clamp01(out);
}

/** 反解：要印出 t，需要多高的版上网点面积 */
export function inverseTone(t: number, m: Pick<GainModel, 'gmax' | 'optical'>): number {
  const target = clamp01(t);
  if (target <= 0) return 0;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 46; i++) {
    const mid = (lo + hi) * 0.5;
    if (forwardTone(mid, m) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

/* ------------------------------------------------------------------ */
/* 目标曲线                                                            */
/* ------------------------------------------------------------------ */

/** ISO 12647 风格 TVI 目标点（输入 → 期望印出） */
export const ISO_POINTS: [number, number][] = [
  [0, 0],
  [0.05, 0.04],
  [0.1, 0.09],
  [0.2, 0.21],
  [0.25, 0.28],
  [0.3, 0.35],
  [0.4, 0.48],
  [0.5, 0.605],
  [0.6, 0.72],
  [0.7, 0.82],
  [0.75, 0.865],
  [0.8, 0.905],
  [0.9, 0.96],
  [1, 1],
];

const ISO_X = ISO_POINTS.map((p) => p[0]);
const ISO_Y = ISO_POINTS.map((p) => p[1]);

/** 单调三次 Hermite（中心差分斜率，限幅防过冲） */
export function monotoneCubic(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 0;
  while (i < n - 2 && x > xs[i + 1]) i++;
  const h = xs[i + 1] - xs[i];
  const t = (x - xs[i]) / h;
  const slope = (k: number) => (ys[k + 1] - ys[k]) / (xs[k + 1] - xs[k]);
  const s0 = slope(i);
  const cap = (d: number) => Math.sign(d) * Math.min(Math.abs(d), 3 * Math.abs(s0));
  let d0 = i === 0 ? s0 : (slope(i - 1) + s0) / 2;
  let d1 = i === n - 2 ? s0 : (s0 + slope(i + 1)) / 2;
  d0 = cap(d0);
  d1 = cap(d1);
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * ys[i] +
    (t3 - 2 * t2 + t) * d0 * h +
    (-2 * t3 + 3 * t2) * ys[i + 1] +
    (t3 - t2) * d1 * h
  );
}

/** 目标印出面积（输入网点面积 a → 期望印出面积） */
export function targetTone(target: TargetSpec, a: number): number {
  const x = clamp01(a);
  switch (target.kind) {
    case 'linear':
      return x;
    case 'gain50': {
      const g = clamp(target.gain50 ?? 15, 0, 35) / 100;
      return clamp01(x + g * Math.sin(Math.PI * x) ** 2);
    }
    case 'iso':
      return clamp01(monotoneCubic(ISO_X, ISO_Y, x));
  }
}

export function targetLabel(t: TargetSpec): string {
  if (t.kind === 'linear') return '标准线性';
  if (t.kind === 'iso') return 'ISO 12647 典型';
  return `TVI 50% +${(t.gain50 ?? 15).toFixed(0)}%`;
}

/* ------------------------------------------------------------------ */
/* 补偿 LUT                                                            */
/* ------------------------------------------------------------------ */

export const MEASURE_TONES: number[] = [
  0, 0.02, 0.05, 0.08, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75,
  0.8, 0.85, 0.9, 0.95, 0.98, 1,
];

/**
 * 由实测响应反解补偿 LUT（256 项）。
 * measured: 版上网点面积 → 印出面积，x 单调升序。
 */
export function buildLutFromMeasured(measured: TonePoint[], target: TargetSpec): number[] {
  const xs = measured.map((p) => p.x);
  const ys: number[] = [];
  for (const p of measured) {
    const prev = ys.length ? ys[ys.length - 1] : 0;
    ys.push(Math.max(prev, clamp01(p.y)));
  }
  const n = xs.length;
  const lut: number[] = new Array(256);
  for (let i = 0; i < 256; i++) {
    const want = targetTone(target, i / 255);
    let plate = 0;
    if (want <= ys[0]) plate = xs[0];
    else if (want >= ys[n - 1]) plate = xs[n - 1];
    else {
      let lo = 0;
      let hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (ys[mid] < want) lo = mid;
        else hi = mid;
      }
      const y0 = ys[lo];
      const y1 = ys[hi];
      const f = y1 > y0 ? clamp01((want - y0) / (y1 - y0)) : 0;
      plate = xs[lo] + (xs[hi] - xs[lo]) * f;
    }
    lut[i] = clamp01(plate);
  }
  for (let i = 1; i < 256; i++) if (lut[i] < lut[i - 1]) lut[i] = lut[i - 1];
  return lut;
}

/** 由模型直接反演 LUT（无 GPU 降级路径） */
export function buildLutFromModel(m: Pick<GainModel, 'gmax' | 'optical'>, target: TargetSpec): number[] {
  const lut: number[] = new Array(256);
  for (let i = 0; i < 256; i++) lut[i] = inverseTone(targetTone(target, i / 255), m);
  return lut;
}

/** 应用 LUT（线性插值），输入 0..1 */
export function applyLut(lut: number[], a: number): number {
  const x = clamp01(a) * 255;
  const i = Math.floor(x);
  const f = x - i;
  if (i >= 255) return lut[255];
  return lerp(lut[i], lut[i + 1], f);
}

/** 最大残差（百分点） */
export function maxResidualPct(points: TonePoint[], target: TargetSpec): number {
  let mx = 0;
  for (const p of points) mx = Math.max(mx, Math.abs(p.y - targetTone(target, p.x)) * 100);
  return mx;
}
