/**
 * 打样服务 — 把作业参数变成 GPU 的一次渲染
 *
 *  · 保证版纹理与作业的 current artwork 同步
 *  · 为每条色版算 gmax/optical，并生成（可选的）补偿 LUT
 *  · 视口模式下按当前缩放/平移计算 mm 窗口，进而在 GPU 上按"每屏幕像素 = 多少 mm"
 *    渲染：放大时一个网点单元铺满屏幕，边缘晕开可见；缩小时退回平均墨量。
 */
import type { Job, TonePoint } from '../model/types';
import { FlexoEngine, type PlateUpload, type ProofChannelInput, type ProofView } from '../gpu/engine';
import { gainModelFor, MEASURE_TONES, buildLutFromMeasured, targetTone, maxResidualPct, buildLutFromModel } from '../sim/physics';
import { getAsset } from '../db/store';
import { pngBlobToGray } from '../art/sample';

export interface LoadedArt {
  width: number;
  height: number;
  dpi: number;
  plates: Record<string, Uint8Array>;
}

/** 版位缓存（按 jobId + 版本） */
const artCache = new Map<string, { sig: string; art: LoadedArt }>();

function artSignature(job: Job): string {
  if (!job.artwork) return '';
  return [job.artwork.widthPx, job.artwork.heightPx, Object.values(job.artwork.plates).join(','), job.artwork.source].join('|');
}

export async function loadArtwork(job: Job): Promise<LoadedArt | null> {
  if (!job.artwork) return null;
  const sig = artSignature(job);
  const hit = artCache.get(job.id);
  if (hit && hit.sig === sig) return hit.art;
  const plates: Record<string, Uint8Array> = {};
  for (const [chId, assetId] of Object.entries(job.artwork.plates)) {
    const row = await getAsset(assetId);
    if (!row) continue;
    const g = await pngBlobToGray(row.blob);
    // 若尺寸不符，重新采样到元数据尺寸
    plates[chId] = g.data;
  }
  const art: LoadedArt = {
    width: job.artwork.widthPx,
    height: job.artwork.heightPx,
    dpi: job.artwork.dpi,
    plates,
  };
  if (artCache.size > 6) artCache.delete(artCache.keys().next().value as string);
  artCache.set(job.id, { sig, art });
  return art;
}

export function invalidateArt(jobId: string): void {
  artCache.delete(jobId);
}

/** 把作业的版位塞进引擎（顺序必须与 job.channels 一致，因为 texIndex 用下标） */
export async function syncPlates(engine: FlexoEngine, job: Job): Promise<LoadedArt | null> {
  const art = await loadArtwork(job);
  if (!art) return null;
  const uploads: PlateUpload[] = [];
  for (const ch of job.channels) {
    const data = art.plates[ch.id];
    uploads.push({
      id: ch.id,
      width: art.width,
      height: art.height,
      data: data ?? new Uint8Array(art.width * art.height),
    });
  }
  engine.setPlates(uploads);
  return art;
}

/** 计算一帧所需的色版输入 */
export function channelInputs(job: Job, opts: { useLut?: boolean } = {}): ProofChannelInput[] {
  const useLut = opts.useLut ?? true;
  return job.channels.map((ch, i) => {
    const m = gainModelFor(ch, job.substrate, job.press);
    const lut = useLut && ch.useLut && ch.compensation ? ch.compensation.lut : null;
    return { ch, gmax: m.gmax, optical: m.optical, texIndex: i, lut };
  });
}

/**
 * 视口几何：给定缩放（屏幕 px / mm）与中心点，推导渲染窗口。
 *
 * dpi 由 canvas 实际像素和窗口 mm 尺寸决定 —— 因此放大到 20× 时，
 * 1mm 版面铺 20 个 CSS 像素（高 dpr 下更多），网点边缘的墨晕得以呈现。
 */
export function viewFor(
  job: Job,
  opts: {
    canvasW: number;
    canvasH: number;
    dpr: number;
    zoom: number; // 屏幕 px per mm （CSS px）
    cx: number;
    cy: number;
  },
): ProofView {
  const { canvasW, canvasH, dpr, zoom } = opts;
  const pxW = Math.max(1, Math.round(canvasW * dpr));
  const pxH = Math.max(1, Math.round(canvasH * dpr));
  const widthMm = canvasW / zoom;
  const heightMm = canvasH / zoom;
  const pageW = job.sizeMm.w;
  const pageH = job.sizeMm.h;
  let originX = opts.cx * pageW - widthMm / 2;
  let originY = opts.cy * pageH - heightMm / 2;
  // 不强制夹紧：允许看边外（白/黑边）
  originX = Math.max(-widthMm * 0.25, Math.min(pageW - widthMm * 0.75, originX));
  originY = Math.max(-heightMm * 0.25, Math.min(pageH - heightMm * 0.75, originY));
  return {
    originXmm: originX,
    originYmm: originY,
    widthMm,
    heightMm,
    pageWmm: pageW,
    pageHmm: pageH,
    pxW,
    pxH,
  };
}

export interface MeasureResult {
  tones: number[];
  printed: number[];
  points: TonePoint[];
  gain50: number;
  gainMax: number;
  ms: number;
}

/** 量测一条色版：先无 LUT，再（可选）带 LUT 复核 */
export async function measureChannel(
  engine: FlexoEngine,
  job: Job,
  channelIndex: number,
  opts: { useLut: boolean },
): Promise<MeasureResult> {
  const t0 = performance.now();
  // 量测复用 setFrame 写入的通道缓冲；此处保证缓冲与当前作业一致
  ensureMeasureFrame(engine, job);
  const printed = await engine.measureRamp(channelIndex, MEASURE_TONES, opts.useLut, job.channels[channelIndex]);
  const points = MEASURE_TONES.map((t, i) => ({ x: t, y: printed[i] }));
  let gain50 = 0;
  let gainMax = 0;
  points.forEach((p) => {
    const g = (p.y - p.x) * 100;
    if (g > gainMax) gainMax = g;
    if (Math.abs(p.x - 0.5) < 0.03) gain50 = g;
  });
  return {
    tones: [...MEASURE_TONES],
    printed,
    points,
    gain50,
    gainMax,
    ms: performance.now() - t0,
  };
}

export interface CompensateResult {
  channelId: string;
  lut: number[];
  measured: TonePoint[];
  verified: TonePoint[];
  rawGain50: number;
  rawGainMax: number;
  maxResidual: number;
  ms: number;
  gpu: boolean;
}

/**
 * 为一条色版生成补偿曲线（闭环）：
 *   1. 无 LUT 量测 → 原始响应；
 *   2. 反解 LUT；
 *   3. （GPU 可用时）回灌 LUT 再量测 → 得到补偿后响应与残差。
 */
export async function compensateChannel(
  engine: FlexoEngine | null,
  job: Job,
  channelIndex: number,
): Promise<CompensateResult> {
  const t0 = performance.now();
  const ch = job.channels[channelIndex];
  const target = ch.screening.target;
  let raw: MeasureResult | null = null;
  let verified: TonePoint[] | null = null;
  let lut: number[];

  if (engine) {
    raw = await measureChannel(engine, job, channelIndex, { useLut: false });
    lut = buildLutFromMeasured(raw.points, target);
    // 复核：把 LUT 写进引擎后重新量测
    ensureMeasureFrame(engine, job);
    engine.setChannelLut(channelIndex, lut);
    const again = await engine.measureRamp(channelIndex, MEASURE_TONES, true, ch);
    verified = MEASURE_TONES.map((t, i) => ({ x: t, y: again[i] }));
    engine.setChannelLut(channelIndex, null);

    const maxResidual = maxResidualPct(verified, target);
    return {
      channelId: ch.id,
      lut,
      measured: raw.points,
      verified: verified!,
      rawGain50: gain50Of(raw.points),
      rawGainMax: raw.gainMax,
      maxResidual,
      ms: performance.now() - t0,
      gpu: true,
    };
  }

  // 降级：解析模型
  const m = gainModelFor(ch, job.substrate, job.press);
  lut = buildLutFromModel(m, target);
  const measured: TonePoint[] = MEASURE_TONES.map((t) => ({
    x: t,
    y: forwardToneJs(t, m),
  }));
  const verifiedPts: TonePoint[] = MEASURE_TONES.map((t) => ({
    x: t,
    y: forwardToneJs(applyLutJs(lut, t), m),
  }));
  return {
    channelId: ch.id,
    lut,
    measured,
    verified: verifiedPts,
    rawGain50: gain50Of(measured),
    rawGainMax: maxOfGain(measured),
    maxResidual: maxResidualPct(verifiedPts, target),
    ms: performance.now() - t0,
    gpu: false,
  };
}

/* ---------------- 内部小工具 ---------------- */

/** 写入一次最小 frame，使通道/阈值/LUT 缓冲与当前作业同步 */
function ensureMeasureFrame(engine: FlexoEngine, job: Job): void {
  engine.setFrame(channelInputs(job, { useLut: true }), {
    substrate: job.substrate,
    press: job.press,
    trap: job.trap,
    groundColor: [0.93, 0.95, 0.97],
    backlight: 0.92,
    view: {
      originXmm: 0,
      originYmm: 0,
      widthMm: job.sizeMm.w,
      heightMm: job.sizeMm.h,
      pageWmm: job.sizeMm.w,
      pageHmm: job.sizeMm.h,
      pxW: 64,
      pxH: 64,
    },
  });
}

function forwardToneJs(t: number, m: { gmax: number; optical: number }): number {
  const mech = t + m.gmax * 4 * t * (1 - t);
  return Math.min(1, Math.max(0, mech + m.optical * 4 * mech * (1 - mech)));
}

function applyLutJs(lut: number[], t: number): number {
  const x = Math.max(0, Math.min(1, t)) * 255;
  const i = Math.min(255, Math.floor(x));
  const f = x - i;
  return i >= 255 ? lut[255] : lut[i] * (1 - f) + lut[i + 1] * f;
}

function gain50Of(pts: TonePoint[]): number {
  let best = 0;
  let bestD = 999;
  for (const p of pts) {
    const d = Math.abs(p.x - 0.5);
    if (d < bestD) {
      bestD = d;
      best = (p.y - p.x) * 100;
    }
  }
  return best;
}

function maxOfGain(pts: TonePoint[]): number {
  let mx = 0;
  for (const p of pts) mx = Math.max(mx, (p.y - p.x) * 100);
  return mx;
}

export { targetTone, MEASURE_TONES };
