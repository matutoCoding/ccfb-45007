// 柔版印刷物理模型（纯 TS，无 DOM/GPU 依赖，可在 Node 下做数值校验）
// WGSL 着色器中的 transferXxx 函数必须与本文件公式保持一一对应
import type {
  AniloxRoller,
  ModelParams,
  PlateMaterial,
  ProcessParams,
  RampResult,
  ScreenParams,
  SubstrateType,
} from '../types';

export const UM_PER_INCH = 25400;
export const MM_PER_INCH = 25.4;

const SHAPE_FACTOR: Record<string, number> = {
  round: 1.0,
  diamond: 1.04,
  square: 1.08,
};

/** 承印物光学属性：光学混合系数、Yule-Nielsen n、底色、金属度 */
export interface SubstrateOptics {
  opticalGain: number;
  nFactor: number;
  baseColor: [number, number, number];
  metallic: number; // 0 漫反射 / 1 镜面反射
  label: string;
}

export const SUBSTRATE_OPTICS: Record<SubstrateType, SubstrateOptics> = {
  whiteFilm: {
    opticalGain: 0.22,
    nFactor: 2.2,
    baseColor: [0.93, 0.93, 0.91],
    metallic: 0,
    label: '白膜（PE/PP 电晕处理）',
  },
  clearFilm: {
    opticalGain: 0.14,
    nFactor: 1.8,
    baseColor: [0.86, 0.88, 0.87],
    metallic: 0,
    label: '透明膜（PET/PE）',
  },
  metallized: {
    opticalGain: 0.07,
    nFactor: 1.4,
    baseColor: [0.72, 0.73, 0.74],
    metallic: 1,
    label: '镀铝膜（VMPET）',
  },
};

/**
 * 由工艺参数推导引擎物理系数。
 * 机械网点扩大 G50（50% 处面积 TVI）由以下分量合成：
 *  - 压力 × 版材硬度（软版变形大）
 *  - 网纹辊载墨量（墨膜厚 → 铺展大）
 *  - 油墨粘度（低粘度铺展大）
 *  - 机速 / 表面张力 / 边缘晕展
 */
export function deriveModelParams(
  screen: ScreenParams,
  plate: PlateMaterial,
  anilox: AniloxRoller,
  process: ProcessParams,
): ModelParams {
  // ---- 机械扩大分量（均为 50% 网点处的面积比增量，按柔版实测 TVI 标定）----
  const pressureTerm =
    0.035 * (process.printingPressureN / 300) * Math.pow(60 / plate.shoreHardness, 1.5);
  const inkFilmTerm = 0.028 * (anilox.volume / 6);
  const viscosityTerm = 0.018 * Math.min(1.6, 25 / process.inkViscosityS);
  const speedTerm = 0.012 * (process.pressSpeedMpm / 150);
  const wettingTerm = 0.012 * (38 / plate.surfaceTension);

  // ---- 边缘晕展半径（µm）：压力越大、粘度越低、润湿越好 → 晕圈越宽 ----
  const edgeSpreadUm = clamp(
    5 +
      10 * (process.printingPressureN / 500) +
      9 * Math.max(0, 22 / process.inkViscosityS - 0.55) +
      4 * (38 / plate.surfaceTension - 1),
    4,
    42,
  );
  // 晕展折算成面积增量（与 lpi 相关：细线数下单元格小，晕圈占比大）
  const spreadTerm = 0.55 * ((edgeSpreadUm * screen.lpi) / UM_PER_INCH);

  const mechGain = clamp(
    (pressureTerm + inkFilmTerm + viscosityTerm + speedTerm + wettingTerm + spreadTerm) *
      SHAPE_FACTOR[screen.shape],
    0.02,
    0.42,
  );

  const optics = SUBSTRATE_OPTICS[process.substrate];
  return {
    shape: screen.shape,
    mode: screen.mode,
    lpi: screen.lpi,
    mechGain,
    edgeSpreadUm,
    opticalGain: optics.opticalGain,
    nFactor: optics.nFactor,
    fmSpotSizeUm: screen.fmSpotSizeUm,
  };
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 机械传递：印版面积 a → 上膜后物理网点面积（含糊版桥连） */
export function mechanicalTransfer(a: number, mp: ModelParams): number {
  if (a <= 0) return 0;
  if (a >= 1) return 1;
  const parabola = 4 * a * (1 - a); // 50% 处为 1，两端为 0
  let aPhys = a + mp.mechGain * parabola;
  // 深色糊版：网点物理面积超过桥连阈值后，间隙被油墨填平
  const bridge = smoothstep(0.93, 0.995, aPhys);
  aPhys = aPhys + (1 - aPhys) * bridge;
  return clamp(aPhys, 0, 1);
}

/** Yule-Nielsen 光学网点增大：物理面积 → 目测有效面积 */
export function opticalTransfer(aPhys: number, mp: ModelParams): number {
  if (aPhys <= 0) return 0;
  if (aPhys >= 1) return 1;
  const aYN = 1 - Math.pow(1 - aPhys, mp.nFactor);
  return clamp(aPhys + mp.opticalGain * (aYN - aPhys), 0, 1);
}

/** 完整传递函数 F：印版网点面积 → 印后有效网点面积 */
export function fullTransfer(a: number, mp: ModelParams): number {
  return opticalTransfer(mechanicalTransfer(a, mp), mp);
}

/** 二分法反解：给定印后目标面积 t，求印版面积 */
export function invertTransfer(t: number, mp: ModelParams): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) * 0.5;
    if (fullTransfer(mid, mp) < t) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

/** 生成 256 级补偿 LUT：target → 印版雕刻面积 */
export function buildCompensationLUT(mp: ModelParams): number[] {
  const lut = new Array<number>(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = invertTransfer(i / 255, mp);
  }
  return lut;
}

/** 灰梯尺评估：在 11 级标准梯尺上测量偏差 */
export function evaluateRamp(mp: ModelParams, lut?: number[]): RampResult {
  const target: number[] = [];
  const measured: number[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    target.push(t);
    const plate = lut ? lut[Math.round(t * 255)] : t;
    measured.push(fullTransfer(plate, mp));
  }
  let maxAbsError = 0;
  let sqSum = 0;
  for (let i = 0; i < target.length; i++) {
    const e = Math.abs(measured[i] - target[i]);
    maxAbsError = Math.max(maxAbsError, e);
    sqSum += e * e;
  }
  return {
    target,
    measured,
    maxAbsError,
    rmsError: Math.sqrt(sqSum / target.length),
  };
}

/** 网点半径（相对单元格半边长的比例），供微视渲染与 WGSL 对照 */
export function dotRadiusFraction(area: number, shape: string): number {
  const a = clamp(area, 0, 1);
  switch (shape) {
    case 'square':
      return Math.sqrt(a); // 半边长 = sqrt(a)（相对半格）
    case 'diamond':
      return Math.sqrt(a) * 1.06;
    case 'round':
    default:
      // 圆面积 πr²，单元格面积 (2)²=4（半边长=1）→ r = 2*sqrt(a/π)
      return 2 * Math.sqrt(a / Math.PI);
  }
}

/** FM 网点尺寸（单元格比例） */
export function fmCellFraction(lpi: number, spotUm: number): number {
  const pitchUm = UM_PER_INCH / lpi;
  return clamp(spotUm / pitchUm, 0.08, 0.9);
}
