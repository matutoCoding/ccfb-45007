/**
 * 柔版网点扩大打样系统 — 领域模型
 *
 * 几何单位：mm；网点面积/覆盖率：0..1；角度：度；线数：lpi / l/cm。
 */

export interface RGB {
  r: number;
  g: number;
  b: number;
}

/* ------------------------------------------------------------------ */
/* 版材 / 网纹辊 / 压印                                                */
/* ------------------------------------------------------------------ */

export type PlateType = 'digital' | 'analog' | 'sleeve';

export interface PlateSpec {
  /** 肖氏 A 硬度 40..80 */
  hardnessShoreA: number;
  /** 版材厚度 mm */
  thicknessMm: number;
  type: PlateType;
  /** 版材表面能系数 0.8..1.2 — 影响油墨转移与铺展 */
  surfaceEnergy: number;
}

export type AniloxCellShape = 'hex' | 'channel' | 'open';

export interface AniloxSpec {
  /** 网穴线数 l/cm */
  linePerCm: number;
  /** 理论容积 cm³/m² */
  volumeCm3m2: number;
  cellShape: AniloxCellShape;
}

export interface PressSpec {
  /** 压印宽度 mm 0.02..0.30 */
  impressionMm: number;
  /** 机速 m/min */
  speedMpm: number;
  /** 网点变形系数 0..0.6 — 压力导致的拖尾/横向拉伸 */
  deform: number;
}

/* ------------------------------------------------------------------ */
/* 承印物                                                              */
/* ------------------------------------------------------------------ */

export type SubstrateKind = 'white-film' | 'clear-film' | 'metallized' | 'paper';

export interface SubstrateSpec {
  kind: SubstrateKind;
  /** 底色 sRGB 0..1 */
  baseColor: RGB;
  /** 光泽度 0..1 */
  gloss: number;
  /** 铺展系数 — 薄膜 <1，纸张 >1 */
  spreadFactor: number;
  /** 光学扩大（折算为有效面积增益） 0..0.12 */
  opticalGain: number;
}

/* ------------------------------------------------------------------ */
/* 加网                                                                */
/* ------------------------------------------------------------------ */

export type ScreenKind = 'am' | 'fm' | 'hybrid';
export type SpotShape = 'round' | 'ellipse' | 'square' | 'diamond' | 'line';
export type TargetKind = 'linear' | 'gain50' | 'iso';

export interface TargetSpec {
  kind: TargetKind;
  /** kind=gain50 时 50% 处的目标扩大量 (%) */
  gain50?: number;
}

export interface ScreeningConfig {
  kind: ScreenKind;
  /** 加网线数 lpi 40..200 */
  lpi: number;
  /** 网点角度 0..90 */
  angleDeg: number;
  shape: SpotShape;
  /** 椭圆长宽比 0.5..2.0 */
  ellipseRatio: number;
  /** 调频颗粒直径 µm 10..60 */
  fmGrainUm: number;
  /** 混合加网的调频拌和量 0..0.4 */
  grain: number;
  target: TargetSpec;
}

/* ------------------------------------------------------------------ */
/* 补偿曲线                                                            */
/* ------------------------------------------------------------------ */

export interface TonePoint {
  /** 版上网点面积 0..1 */
  x: number;
  /** 印出网点面积 0..1 */
  y: number;
}

export interface CompensationCurve {
  /** 256 项查表: 目标印出面积 → 制版面积 */
  lut: number[];
  target: TargetSpec;
  /** 未补偿时 50% 网点的扩大量 (百分点) */
  rawGain50: number;
  /** 未补偿时的最大扩大 (百分点) */
  rawGainMax: number;
  /** 补偿后灰梯尺最大偏差 (百分点) */
  maxResidual: number;
  /** 补偿前实测响应 */
  measured: TonePoint[];
  /** 补偿后实测响应 */
  verified: TonePoint[];
  /** 实测点 (面积→印出), 用于绘图 */
  measuredAt: number[];
  verifiedAt: number[];
  applied: boolean;
  createdAt: number;
}

/* ------------------------------------------------------------------ */
/* 色版                                                                */
/* ------------------------------------------------------------------ */

export type ProcessInk = 'C' | 'M' | 'Y' | 'K' | 'SPOT';

export interface ChannelConfig {
  id: string;
  name: string;
  short: string;
  kind: 'process' | 'spot';
  process: ProcessInk;
  /** 100% 网点时的油墨颜色 sRGB 0..1 */
  inkColor: RGB;
  plate: PlateSpec;
  anilox: AniloxSpec;
  screening: ScreeningConfig;
  /** 叠印 (true) / 压印镂空 (false) */
  overprint: boolean;
  /** 是否参与陷印 */
  trapOn: boolean;
  /** 墨层强度 0.5..1.1 */
  opacity: number;
  enabled: boolean;
  /** 是否已应用补偿 LUT */
  useLut: boolean;
  compensation?: CompensationCurve | null;
  /** 套准偏差 mm */
  registration: { dx: number; dy: number };
}

/* ------------------------------------------------------------------ */
/* 陷印                                                                */
/* ------------------------------------------------------------------ */

export interface TrapSpec {
  enabled: boolean;
  /** 陷印宽度 mm 0..0.3 */
  widthMm: number;
  mode: 'spread' | 'choke';
  /** 陷印墨量 0..1 */
  strength: number;
}

/* ------------------------------------------------------------------ */
/* 稿件                                                                */
/* ------------------------------------------------------------------ */

export interface RampRect {
  x: number;
  y: number;
  w: number;
  h: number;
  steps: number;
}

export interface ArtworkMeta {
  /** 每色版位图 assetId，键为 channel.id */
  plates: Record<string, string>;
  /** 合成预览 assetId */
  preview?: string;
  widthPx: number;
  heightPx: number;
  dpi: number;
  /** 灰梯尺归一化位置 (0..1) */
  ramp: RampRect | null;
  source: 'sample' | 'png' | 'pdf';
  name: string;
  fileName?: string;
}

/* ------------------------------------------------------------------ */
/* 作业                                                                */
/* ------------------------------------------------------------------ */

export type JobStatus = 'draft' | 'proofed' | 'compensated' | 'signed';

export interface Job {
  id: string;
  name: string;
  customer: string;
  code: string;
  /** 成品尺寸 mm */
  sizeMm: { w: number; h: number };
  substrate: SubstrateSpec;
  press: PressSpec;
  channels: ChannelConfig[];
  trap: TrapSpec;
  artwork: ArtworkMeta | null;
  status: JobStatus;
  note: string;
  createdAt: number;
  updatedAt: number;
  /** 最近一次 A3 全幅模拟耗时 ms */
  lastSimMs?: number;
  /** 最近一次补偿后的最大偏差 (百分点) */
  maxResidual?: number;
}

/* ------------------------------------------------------------------ */
/* 签样                                                                */
/* ------------------------------------------------------------------ */

export interface SignoffMetrics {
  maxResidual: number;
  rawGain50: number;
  simMs: number;
  channels: {
    id: string;
    name: string;
    short: string;
    lpi: number;
    angle: number;
    kind: ScreenKind;
    shape: SpotShape;
    gain50: number;
    maxResidual: number;
    applied: boolean;
  }[];
}

export interface SignoffRecord {
  id: string;
  jobId: string;
  jobName: string;
  customer: string;
  approver: string;
  /** 签样时刻的完整工艺快照 */
  snapshot: Job;
  /** 模拟图 PNG assetId */
  proofAssetId: string;
  /** 缩略图 dataURL (png) */
  thumbnail: string;
  metrics: SignoffMetrics;
  note: string;
  createdAt: number;
}

/* ------------------------------------------------------------------ */
/* 存储 / 视图辅助                                                     */
/* ------------------------------------------------------------------ */

export interface SubstratePreset {
  kind: SubstrateKind;
  label: string;
  desc: string;
  spec: SubstrateSpec;
}

export interface ToneSample {
  tone: number;
  measured: number;
  target: number;
}

export interface SimStats {
  lastMs: number;
  lastPx: number;
  lastMaxDev: number;
}
