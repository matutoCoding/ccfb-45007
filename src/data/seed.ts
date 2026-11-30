// 种子工艺数据：版材、网纹辊、默认作业参数
import type { AniloxRoller, PlateMaterial } from '../types';

export const SEED_PLATES: PlateMaterial[] = [
  { id: 'plate-soft', name: '杜邦 Cyrel DPR 软版', shoreHardness: 42, thicknessMm: 1.14, surfaceTension: 36 },
  { id: 'plate-mid', name: '杜邦 Cyrel DFM 中硬版', shoreHardness: 58, thicknessMm: 1.14, surfaceTension: 38 },
  { id: 'plate-hard', name: '富林特 nyloflex 硬版', shoreHardness: 72, thicknessMm: 1.7, surfaceTension: 40 },
];

export const SEED_ANILOX: AniloxRoller[] = [
  { id: 'anilox-360', name: '360lpi 陶瓷网纹辊（实地/专色）', lineScreen: 360, volume: 7.5, cellAngle: 60 },
  { id: 'anilox-600', name: '600lpi 激光雕刻辊（层次版）', lineScreen: 600, volume: 4.5, cellAngle: 60 },
  { id: 'anilox-900', name: '900lpi 精细网纹辊（高光小字）', lineScreen: 900, volume: 2.6, cellAngle: 60 },
];

/** 各色版默认加网角度（柔版常规：C15/M75/Y0/K45，专色跟随主色） */
export const DEFAULT_SCREEN_ANGLES: Record<string, number> = {
  C: 15,
  M: 75,
  Y: 0,
  K: 45,
};

export const DEFAULT_LPI = 150;
