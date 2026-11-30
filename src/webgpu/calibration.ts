// 引擎无关的补偿标定：逐梯级二分搜索印版面积，GPU 与 CPU 后备引擎共用
import { buildCompensationLUT } from './model';
import type { ModelParams, RampResult } from '../types';

export const CALIB_LEVELS = 21;

export interface CalibOutput {
  lut: number[];
  before: RampResult;
  after: RampResult;
  shadowSaturationError: number;
}

type MeasureFn = (mp: ModelParams, angleDeg: number, lut?: number[]) => Promise<RampResult>;

/** 目标梯级相邻 patch 的有效面积均值，抑制离散加网量化噪声 */
function rampLevelMean(ramp: RampResult, lvl: number): number {
  const i0 = Math.max(0, lvl - 1);
  const i1 = Math.min(ramp.measured.length - 1, lvl + 1);
  let s = 0;
  for (let i = i0; i <= i1; i++) s += ramp.measured[i];
  return s / (i1 - i0 + 1);
}

/**
 * 以引擎实测传递为准，逐梯级二分搜索印版面积。
 * TS 物理模型 LUT 给出初始猜测邻域，再二分 7 次收敛；21 锚点插值到 256 级 LUT。
 */
export async function calibrateWithMeasure(
  mp: ModelParams,
  angleDeg: number,
  measure: MeasureFn,
  levels = CALIB_LEVELS,
): Promise<CalibOutput> {
  const before = await measure(mp, angleDeg);
  const tsLut = buildCompensationLUT(mp);
  const anchors: { target: number; plate: number }[] = [{ target: 0, plate: 0 }];

  for (let lvl = 1; lvl < levels - 1; lvl++) {
    const target = lvl / (levels - 1);
    const guess = tsLut[Math.round(target * 255)];
    let lo = Math.max(0, guess - 0.12);
    let hi = Math.min(1, guess + 0.12);

    const probeAt = async (plate: number) => {
      const probeLut = new Array<number>(256).fill(plate);
      const ramp = await measure(mp, angleDeg, probeLut);
      return rampLevelMean(ramp, lvl);
    };
    const mLo = await probeAt(lo);
    const mHi = await probeAt(hi);
    if (!(mLo <= target && mHi >= target)) {
      lo = 0;
      hi = 1;
    }
    for (let iter = 0; iter < 7; iter++) {
      const plate = (lo + hi) * 0.5;
      const m = await probeAt(plate);
      if (m < target) lo = plate;
      else hi = plate;
    }
    anchors.push({ target, plate: (lo + hi) * 0.5 });
  }
  anchors.push({ target: 1, plate: 1 });

  for (let i = 1; i < anchors.length; i++) {
    anchors[i].plate = Math.max(anchors[i - 1].plate, anchors[i].plate);
  }
  const lut = new Array<number>(256);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < anchors.length - 2 && anchors[k + 1].target < t) k++;
    const a = anchors[k];
    const b = anchors[k + 1];
    const f = b.target > a.target ? (t - a.target) / (b.target - a.target) : 0;
    lut[i] = a.plate + (b.plate - a.plate) * f;
  }
  lut[0] = 0;
  lut[255] = 1;

  const after = await measure(mp, angleDeg, lut);
  const shadowLvl = levels - 2; // 95% 深网级
  const shadowSaturationError = Math.abs(after.measured[shadowLvl] - after.target[shadowLvl]);
  return { lut, before, after, shadowSaturationError };
}
