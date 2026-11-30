// CPU 后备引擎：WebGPU 不可用时使用。公式与 shaders.ts 逐项镜像。
import {
  clamp,
  dotRadiusFraction,
  fullTransfer,
  mechanicalTransfer,
  opticalTransfer,
  UM_PER_INCH,
} from './model';
import { calibrateWithMeasure } from './calibration';
import type { InkInfo, ModelParams, RampResult } from '../types';
import type { ChannelImage, MeasuredInk, ProofInput, ProofOutput } from './engine';

function hash2i(ix: number, iy: number): number {
  let h = (ix >>> 0) * 374761393 + (iy >>> 0) * 668265263;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function smoothstep01(k: number): number {
  const t = clamp(k, 0, 1);
  return t * t * (3 - 2 * t);
}

function cellMetric(fx: number, fy: number, shape: string): number {
  if (shape === 'square') return 2 * Math.max(Math.abs(fx), Math.abs(fy));
  if (shape === 'diamond') return Math.abs(fx) + Math.abs(fy);
  return 2 * Math.hypot(fx, fy);
}

/** 计算单张覆盖率图（与 WGSL halftone 主函数等价） */
export function halftoneCoverage(
  w: number,
  h: number,
  dpi: number,
  mp: ModelParams,
  angleDeg: number,
  lut: number[] | undefined,
  sample: (x: number, y: number) => number,
): Float32Array {
  const out = new Float32Array(w * h);
  const theta = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const edgeFrac = (mp.edgeSpreadUm * mp.lpi) / UM_PER_INCH;
  const pitchUm = UM_PER_INCH / mp.lpi;
  const fmSpotFrac = clamp(mp.fmSpotSizeUm / pitchUm, 0.08, 0.9);
  void fmSpotFrac;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let t = sample(x, y);
      if (lut) t = lut[Math.round(clamp(t, 0, 1) * 255)];
      if (t <= 0.00001) continue;

      const px = (x + 0.5) / dpi;
      const py = (y + 0.5) / dpi;
      const rx = px * cos - py * sin;
      const ry = px * sin + py * cos;
      const gx = rx * mp.lpi;
      const gy = ry * mp.lpi;
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);
      const fx = gx - ix - 0.5;
      const fy = gy - iy - 0.5;
      const m = cellMetric(fx, fy, mp.shape);

      let coreArea: number;
      if (mp.mode === 'FM') {
        const rnd = hash2i(ix, iy);
        if (rnd >= t) continue;
        coreArea = Math.min(1, mechanicalTransfer(t, mp) / Math.max(t, 0.001));
      } else {
        coreArea = mechanicalTransfer(t, mp);
      }
      const r1 = dotRadiusFraction(coreArea, mp.shape);
      const r2 = r1 + edgeFrac;
      let c = 0;
      if (m <= r1) c = 1;
      else if (m < r2) c = 1 - smoothstep01((m - r1) / Math.max(r2 - r1, 1e-5));
      out[y * w + x] = c;
    }
  }
  return out;
}

async function coverageToBitmap(cov: Float32Array, w: number, h: number): Promise<ImageBitmap> {
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = Math.round(clamp(cov[i], 0, 1) * 255);
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  // 同步环境下 createImageBitmap 是异步的，调用方统一 await
  return createImageBitmap(img);
}

const RAMP_LEVELS = 21;
const RAMP_PATCH = 16;
const RAMP_ROWS = 16;

export class FlexoCpuEngine {
  readonly isCpu = true;

  async measureRamp(mp: ModelParams, angleDeg: number, lut?: number[]): Promise<RampResult> {
    const cellPx = 8;
    const w = RAMP_LEVELS * RAMP_PATCH * cellPx;
    const h = cellPx * RAMP_ROWS;
    const dpi = mp.lpi * cellPx;
    const patchW = RAMP_PATCH * cellPx;
    const cov = halftoneCoverage(w, h, dpi, mp, angleDeg, lut, (x) =>
      Math.min(RAMP_LEVELS - 1, Math.floor(x / patchW)) / (RAMP_LEVELS - 1),
    );
    const means = new Float32Array(RAMP_LEVELS);
    for (let p = 0; p < RAMP_LEVELS; p++) {
      let sum = 0;
      for (let y = 0; y < h; y++) {
        for (let x = p * patchW; x < (p + 1) * patchW; x++) sum += cov[y * w + x];
      }
      means[p] = sum / (patchW * h);
    }
    const target: number[] = [];
    const measured: number[] = [];
    let maxAbsError = 0;
    let sq = 0;
    const WORK_LO = 1;
    const WORK_HI = RAMP_LEVELS - 3;
    for (let i = 0; i < RAMP_LEVELS; i++) {
      const t = i / (RAMP_LEVELS - 1);
      const eff = opticalTransfer(means[i], mp);
      target.push(t);
      measured.push(eff);
      const e = Math.abs(eff - t);
      if (i >= WORK_LO && i <= WORK_HI) {
        maxAbsError = Math.max(maxAbsError, e);
        sq += e * e;
      }
    }
    return { target, measured, maxAbsError, rmsError: Math.sqrt(sq / (WORK_HI - WORK_LO + 1)) };
  }

  async calibrateInk(mp: ModelParams, angleDeg: number): Promise<MeasuredInk> {
    const out = await calibrateWithMeasure(mp, angleDeg, (m, a, lut) => this.measureRamp(m, a, lut));
    return { inkId: '', ...out };
  }

  async proof(input: ProofInput): Promise<ProofOutput> {
    const t0 = performance.now();
    const { widthPx: w, heightPx: h } = input;
    const perSepMs: number[] = [];
    const maps = new Map<string, Float32Array>();
    const channels: ChannelImage[] = [];

    for (const src of input.sources) {
      const ts = performance.now();
      const mp = input.models.get(src.inkId)!;
      const lut = input.luts.get(src.inkId);
      const angle = input.angles.get(src.inkId) ?? 0;
      const data = src.source;
      const sw = data.width;
      const sh = data.height;
      const canvas = new OffscreenCanvas(sw, sh);
      canvas.getContext('2d')!.drawImage(data, 0, 0);
      const sampleData = canvas.getContext('2d')!.getImageData(0, 0, sw, sh).data;
      const cov = halftoneCoverage(w, h, input.dpi, mp, angle, lut, (x, y) => {
        const sx = Math.min(sw - 1, Math.floor((x + 0.5) * (sw / w)));
        const sy = Math.min(sh - 1, Math.floor((y + 0.5) * (h / sh)));
        return sampleData[(sy * sw + sx) * 4] / 255;
      });
      perSepMs.push(performance.now() - ts);
      maps.set(src.inkId, cov);
      channels.push({ inkId: src.inkId, bitmap: await coverageToBitmap(cov, w, h) });
    }

    const tc = performance.now();
    const img = new ImageData(w, h);
    const [br, bg, bb] = input.substrateBase;
    const trapR = Math.round(input.trapPx);
    const readCov = (inkId: string, x: number, y: number): number => {
      const cov = maps.get(inkId)!;
      return cov[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let R = br;
        let G = bg;
        let B = bb;
        const sheen = input.metallic * 0.22 * (1 - clamp((y / h - 0.15) / 0.8, 0, 1));
        R += sheen;
        G += sheen;
        B += sheen;
        let alpha = 1;
        input.sources.forEach((src, sIdx) => {
          const ink: InkInfo = input.inks.find((i) => i.id === src.inkId)!;
          const mp = input.models.get(src.inkId)!;
          const [ox, oy] = input.offsetsPx.get(src.inkId) ?? [0, 0];
          const px = x + Math.round(ox);
          const py = y + Math.round(oy);
          let c = readCov(src.inkId, px, py);
          if (trapR > 0 && sIdx > 0 && c > 0.01) {
            let dil = 0;
            for (let dy = -trapR; dy <= trapR; dy++)
              for (let dx = -trapR; dx <= trapR; dx++)
                dil = Math.max(dil, readCov(input.sources[sIdx - 1].inkId, px + dx, py + dy));
            c = Math.max(c, dil * 0.85);
          }
          const ce = opticalTransfer(c, mp) * ink.opacity;
          R *= 1 - ce + ce * ink.color[0];
          G *= 1 - ce + ce * ink.color[1];
          B *= 1 - ce + ce * ink.color[2];
          alpha = Math.max(alpha, ce);
        });
        const idx = (y * w + x) * 4;
        img.data[idx] = clamp(R, 0, 1) * 255;
        img.data[idx + 1] = clamp(G, 0, 1) * 255;
        img.data[idx + 2] = clamp(B, 0, 1) * 255;
        img.data[idx + 3] = alpha * 255;
      }
    }
    const composite = await createImageBitmap(img);
    return {
      composite,
      channels,
      timing: { perSepMs, compositeMs: performance.now() - tc, totalMs: performance.now() - t0 },
    };
  }

  async microView(
    mp: ModelParams,
    angleDeg: number,
    lut: number[] | undefined,
    targetArea: number,
    cellsAcross: number,
  ): Promise<ImageBitmap> {
    const dpi = 2400;
    const size = Math.min(512, Math.round((cellsAcross * dpi) / mp.lpi));
    const cov = halftoneCoverage(size, size, dpi, mp, angleDeg, lut, () => targetArea);
    return coverageToBitmap(cov, size, size);
  }

  theoreticalRamp(mp: ModelParams): RampResult {
    const target: number[] = [];
    const measured: number[] = [];
    for (let i = 0; i < RAMP_LEVELS; i++) {
      const t = i / (RAMP_LEVELS - 1);
      target.push(t);
      measured.push(fullTransfer(t, mp));
    }
    let maxAbsError = 0;
    let sq = 0;
    measured.forEach((m, i) => {
      const e = Math.abs(m - target[i]);
      maxAbsError = Math.max(maxAbsError, e);
      sq += e * e;
    });
    return { target, measured, maxAbsError, rmsError: Math.sqrt(sq / measured.length) };
  }
}

export type FlexoEngine =
  | { isCpu: true; engine: FlexoCpuEngine }
  | { isCpu: false; engine: import('./engine').FlexoGpuEngine };
