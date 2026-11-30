/**
 * 预设工件：版材/网纹辊/承印物/测试稿件
 */
import type {
  AniloxSpec,
  ChannelConfig,
  Job,
  PlateSpec,
  PressSpec,
  ScreeningConfig,
  SubstrateKind,
  SubstratePreset,
} from '../model/types';
import { uid } from '../lib/math';

export const SUBSTRATE_PRESETS: SubstratePreset[] = [
  {
    kind: 'white-film',
    label: '白膜 PE/PP',
    desc: '乳白底，不透明，最常见的软包基材',
    spec: {
      kind: 'white-film',
      baseColor: { r: 0.955, g: 0.95, b: 0.93 },
      gloss: 0.42,
      spreadFactor: 0.95,
      opticalGain: 0.035,
    },
  },
  {
    kind: 'clear-film',
    label: '透明膜 PET/PE',
    desc: '透明或半透明，透光，网点边缘需看清',
    spec: {
      kind: 'clear-film',
      baseColor: { r: 0.82, g: 0.85, b: 0.86 },
      gloss: 0.66,
      spreadFactor: 0.88,
      opticalGain: 0.02,
    },
  },
  {
    kind: 'metallized',
    label: '镀铝膜 VMPET',
    desc: '金属反光，高光泽，深色易糊',
    spec: {
      kind: 'metallized',
      baseColor: { r: 0.74, g: 0.74, b: 0.76 },
      gloss: 0.85,
      spreadFactor: 0.9,
      opticalGain: 0.05,
    },
  },
  {
    kind: 'paper',
    label: '铜版纸/白卡',
    desc: '吸墨、铺展大，网点扩大最明显',
    spec: {
      kind: 'paper',
      baseColor: { r: 0.94, g: 0.93, b: 0.9 },
      gloss: 0.28,
      spreadFactor: 1.15,
      opticalGain: 0.06,
    },
  },
];

export function substratePreset(kind: SubstrateKind): SubstratePreset {
  return SUBSTRATE_PRESETS.find((p) => p.kind === kind) ?? SUBSTRATE_PRESETS[0];
}

export const PLATE_PRESETS: Record<string, PlateSpec> = {
  'digital-1.14': { hardnessShoreA: 62, thicknessMm: 1.14, type: 'digital', surfaceEnergy: 1.0 },
  'digital-1.70': { hardnessShoreA: 58, thicknessMm: 1.7, type: 'digital', surfaceEnergy: 1.02 },
  'analog-2.84': { hardnessShoreA: 52, thicknessMm: 2.84, type: 'analog', surfaceEnergy: 1.04 },
  'sleeve-1.70': { hardnessShoreA: 48, thicknessMm: 1.7, type: 'sleeve', surfaceEnergy: 1.06 },
  hard: { hardnessShoreA: 74, thicknessMm: 1.14, type: 'digital', surfaceEnergy: 0.96 },
  soft: { hardnessShoreA: 44, thicknessMm: 2.84, type: 'sleeve', surfaceEnergy: 1.08 },
};

export const PLATE_LABELS: Record<string, string> = {
  'digital-1.14': '数码版 1.14mm · 62Sh',
  'digital-1.70': '数码版 1.70mm · 58Sh',
  'analog-2.84': '模压版 2.84mm · 52Sh',
  'sleeve-1.70': '套筒版 1.70mm · 48Sh',
  hard: '硬版 1.14mm · 74Sh',
  soft: '软版 2.84mm · 44Sh',
};

export const ANILOX_PRESETS: Record<string, AniloxSpec> = {
  'C-650-2.4': { linePerCm: 650, volumeCm3m2: 2.4, cellShape: 'hex' },
  'C-800-1.8': { linePerCm: 800, volumeCm3m2: 1.8, cellShape: 'hex' },
  'M-500-3.6': { linePerCm: 500, volumeCm3m2: 3.6, cellShape: 'hex' },
  'Y-550-3.0': { linePerCm: 550, volumeCm3m2: 3.0, cellShape: 'hex' },
  'K-400-5.2': { linePerCm: 400, volumeCm3m2: 5.2, cellShape: 'channel' },
  'S-450-4.4': { linePerCm: 450, volumeCm3m2: 4.4, cellShape: 'hex' },
  'V-300-7.0': { linePerCm: 300, volumeCm3m2: 7.0, cellShape: 'open' },
};

export const ANILOX_LABELS: Record<string, string> = {
  'C-650-2.4': '青 650L/cm · 2.4cm³/m²',
  'C-800-1.8': '青 800L/cm · 1.8cm³/m²',
  'M-500-3.6': '品红 500L/cm · 3.6cm³/m²',
  'Y-550-3.0': '黄 550L/cm · 3.0cm³/m²',
  'K-400-5.2': '黑 400L/cm · 5.2cm³/m²',
  'S-450-4.4': '专色 450L/cm · 4.4cm³/m²',
  'V-300-7.0': '高墨量 300L/cm · 7.0cm³/m²',
};

export function screening(partial: Partial<ScreeningConfig> = {}): ScreeningConfig {
  return {
    kind: 'am',
    lpi: 133,
    angleDeg: 45,
    shape: 'round',
    ellipseRatio: 1,
    fmGrainUm: 25,
    grain: 0,
    target: { kind: 'iso' },
    ...partial,
  };
}

const INK = {
  C: { r: 0.0, g: 0.36, b: 0.64 },
  M: { r: 0.79, g: 0.0, b: 0.36 },
  Y: { r: 1.0, g: 0.88, b: 0.0 },
  K: { r: 0.1, g: 0.1, b: 0.12 },
};

function mkChannel(
  short: string,
  name: string,
  process: 'C' | 'M' | 'Y' | 'K' | 'SPOT',
  plateKey: string,
  aniloxKey: string,
  sc: ScreeningConfig,
  inkColor = INK[process as keyof typeof INK] ?? { r: 0.3, g: 0.3, b: 0.3 },
): ChannelConfig {
  return {
    id: `ch_${process}_${short}`,
    name,
    short,
    kind: process === 'SPOT' ? 'spot' : 'process',
    process,
    inkColor,
    plate: { ...PLATE_PRESETS[plateKey] },
    anilox: { ...ANILOX_PRESETS[aniloxKey] },
    screening: { ...sc },
    overprint: true,
    trapOn: process !== 'K',
    opacity: 1,
    enabled: true,
    useLut: false,
    compensation: null,
    registration: { dx: 0, dy: 0 },
  };
}

export const DEFAULT_PRESS: PressSpec = { impressionMm: 0.1, speedMpm: 150, deform: 0.18 };

export const TRAP_DEFAULT = { enabled: true, widthMm: 0.06, mode: 'spread' as const, strength: 0.9 };

/**
 * 测试工件四色版：
 *  C 133lpi/75° · M 133lpi/45° · Y 133lpi/15° · K 133lpi/0°
 *  都基于 ISO TVI 目标；待打完样后按实测扩大自动生成补偿。
 */
export function processChannels(): ChannelConfig[] {
  return [
    mkChannel('C', '青 C', 'C', 'digital-1.70', 'C-650-2.4', screening({ angleDeg: 75 })),
    mkChannel('M', '品红 M', 'M', 'digital-1.70', 'M-500-3.6', screening({ angleDeg: 45 })),
    mkChannel('Y', '黄 Y', 'Y', 'digital-1.70', 'Y-550-3.0', screening({ angleDeg: 15 })),
    mkChannel('K', '黑 K', 'K', 'digital-1.70', 'K-400-5.2', screening({ angleDeg: 0 })),
  ];
}

/** 专色版：PET 绿（如客户品牌色） */
export function spotChannel(): ChannelConfig {
  return mkChannel(
    'G',
    '专色绿 Pantone 348C',
    'SPOT',
    'digital-1.70',
    'S-450-4.4',
    screening({ angleDeg: 60 }),
    { r: 0.0, g: 0.56, b: 0.31 },
  );
}

export function makeSampleJob(): Job {
  const now = Date.now();
  return {
    id: uid('job'),
    name: '烘焙食品袋 500g · 四色+专色',
    customer: '今麦食品',
    code: 'JMF-2601',
    sizeMm: { w: 280, h: 200 },
    substrate: { ...substratePreset('white-film').spec },
    press: { ...DEFAULT_PRESS },
    channels: processChannels(),
    trap: { ...TRAP_DEFAULT },
    artwork: null,
    status: 'draft',
    note: '客户签样前确认：灰梯尺目标 ISO 12647，50% 处扩大控制 12% 以内。',
    createdAt: now,
    updatedAt: now,
  };
}

/** 另存一个镀铝膜深色作业，供「深色糊版」对照 */
export function makeMetallizedJob(): Job {
  const base = makeSampleJob();
  return {
    ...base,
    id: uid('job'),
    name: '咖啡袋 250g · 镀铝膜深色',
    customer: '深港咖啡',
    code: 'SG-2512',
    substrate: { ...substratePreset('metallized').spec },
    press: { ...DEFAULT_PRESS, impressionMm: 0.14, deform: 0.24 },
    channels: [
      ...processChannels().map((c) =>
        c.process === 'K'
          ? {
              ...c,
              plate: { ...PLATE_PRESETS['soft'] },
              anilox: { ...ANILOX_PRESETS['V-300-7.0'] },
            }
          : c,
      ),
      spotChannel(),
    ],
    note: '深色实地偏多，重点看 K 版糊版与镀铝反光下的网点边缘。',
  };
}
