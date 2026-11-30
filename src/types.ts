// 柔版打样系统 —— 领域类型定义

export type SubstrateType = 'whiteFilm' | 'clearFilm' | 'metallized';
export type ScreenMode = 'AM' | 'FM';
export type DotShape = 'round' | 'square' | 'diamond';

export interface InkInfo {
  id: string; // C / M / Y / K / SPOT-xxx
  name: string;
  isSpot: boolean;
  color: [number, number, number]; // sRGB 0..1，用于叠印显示
  opacity: number; // 0..1，专色不透明度
}

export interface PlateMaterial {
  id: string;
  name: string;
  shoreHardness: number; // 邵氏 A 硬度 25..80
  thicknessMm: number;
  surfaceTension: number; // 达因值 dyn/cm
}

export interface AniloxRoller {
  id: string;
  name: string;
  lineScreen: number; // 网纹辊线数 lpi
  volume: number; // 载墨量 BCM/cm² (bcm)
  cellAngle: number; // 雕刻角度 deg
}

export interface ScreenParams {
  mode: ScreenMode;
  shape: DotShape;
  lpi: number; // 加网线数
  angleDeg: number; // 加网角度
  fmSpotSizeUm: number; // FM 最小网点直径 µm
}

export interface ProcessParams {
  plateId: string;
  aniloxId: string;
  printingPressureN: number; // 印刷压力 N
  pressSpeedMpm: number; // 机速 m/min
  inkViscosityS: number; // 油墨粘度（查恩杯秒）
  substrate: SubstrateType;
  substrateTint: [number, number, number]; // 膜面底色 sRGB 0..1
  trapMm: number; // 陷印量 mm
}

export interface SeparationSetup {
  inkId: string;
  enabled: boolean;
  screen: ScreenParams;
  regOffsetMm: [number, number]; // 套准偏差 [dx, dy] mm
}

export interface Job {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  widthMm: number;
  heightMm: number;
  sourceName: string;
  inks: InkInfo[];
  separations: SeparationSetup[];
  process: ProcessParams;
  appliedCurveSetId?: string;
  approvalId?: string;
}

/** 单个色版的补偿曲线与实测结果 */
export interface CompensationCurve {
  id: string;
  curveSetId: string;
  jobId: string;
  inkId: string;
  createdAt: number;
  /** 256 级 LUT：给定目标网点面积 → 印版上应雕刻的网点面积 */
  lut: number[];
  /** 补偿前 GPU 实测 TVI（256 点） */
  measuredBefore: number[];
  /** 补偿后 GPU 实测 TVI（256 点） */
  measuredAfter: number[];
  maxAbsError: number; // 补偿后工作阶调(5%~90%)最大绝对偏差（0..1）
  rmsError: number;
  /** 深网饱和区（95% 级）偏差，反映物理糊版极限，不参与 2% 考核 */
  shadowSaturationError: number;
}

export interface CurveSet {
  id: string;
  jobId: string;
  createdAt: number;
  name: string;
  rampDpi: number;
  passed: boolean; // 全色版最大偏差 < 2%
}

export interface ApprovalRecord {
  id: string;
  jobId: string;
  createdAt: number;
  operator: string;
  note: string;
  curveSetId?: string;
  paramsSnapshot: string; // 完整工艺参数 JSON
  exportFileName: string;
}

/** 引擎物理系数（由工艺参数推导，TS 与 WGSL 共用同一套公式） */
export interface ModelParams {
  shape: DotShape;
  mode: ScreenMode;
  lpi: number;
  mechGain: number; // 50% 处机械扩大量（面积比）
  edgeSpreadUm: number; // 油墨铺展/晕圈半径 µm
  opticalGain: number; // 光学网点增大系数
  nFactor: number; // Yule-Nielsen n 值
  fmSpotSizeUm: number;
}

export interface RampResult {
  target: number[];
  measured: number[];
  maxAbsError: number;
  rmsError: number;
}

export interface ProofTiming {
  separationMs: number[];
  compositeMs: number;
  totalMs: number;
  outputDpi: number;
  widthPx: number;
  heightPx: number;
}

export interface ProofResult {
  composite: ImageBitmap;
  channels: Map<string, ImageBitmap>; // 各色版印后覆盖率
  timing: ProofTiming;
}
