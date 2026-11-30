/**
 * 稿件导入：PNG / PDF → 分色版灰度位图
 *
 *  · PNG：按色相最近邻分离到各色版（CMYK 近似 + 专色按色相/色相角匹配），
 *    未匹配像素归入 K 或专色。
 *  · PDF：用 pdfjs 渲染成位图后走同一分色流程。
 *
 * 分色采用简单但可解释的规则：像素 → 与各色版油墨色计算减色距离，
 * 取最接近的两色做软分配（避免硬边回退），再按各油墨的减色曲线折算版位。
 */
import type { ChannelConfig } from '../model/types';
import { srgbToLinear } from '../lib/math';

export interface SepResult {
  /** channel.id → 灰度位图（0..255 墨量） */
  plates: Record<string, Uint8Array>;
  width: number;
  height: number;
  /** 合成预览 */
  preview: ImageData;
  warnings: string[];
}

interface InkVec {
  id: string;
  short: string;
  r: number;
  g: number;
  b: number;
  /** 用于色相匹配的 HSV 色相角 */
  hue: number;
  sat: number;
  val: number;
}

function toHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

export async function loadImageData(blob: Blob): Promise<ImageData> {
  const bmp = await createImageBitmap(blob);
  const cv = document.createElement('canvas');
  cv.width = bmp.width;
  cv.height = bmp.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D 画布不可用');
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, bmp.width, bmp.height);
}

/** PDF → ImageData（按目标 dpi 渲染；支持多页时优先第 1 页） */
export async function pdfToImageData(
  buf: ArrayBuffer,
  opts: { dpi: number; page?: number; maxPx?: number },
): Promise<{ image: ImageData; pages: number; warnings: string[] }> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) } as never).promise;
  const pages = doc.numPages;
  const pageNo = Math.min(Math.max(1, opts.page ?? 1), pages);
  const page = await doc.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  // PDF 单位是 1/72 inch
  let scale = opts.dpi / 72;
  const maxPx = opts.maxPx ?? 6000;
  const longest = Math.max(base.width, base.height) * scale;
  if (longest > maxPx) scale *= maxPx / longest;
  const vp = page.getViewport({ scale });
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(vp.width));
  cv.height = Math.max(1, Math.round(vp.height));
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D 画布不可用');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas: cv } as never).promise;
  const warnings: string[] = [];
  if (pages > 1) warnings.push(`PDF 共 ${pages} 页，已取第 ${pageNo} 页`);
  return { image: ctx.getImageData(0, 0, cv.width, cv.height), pages, warnings };
}

/**
 * 分色：像素 → 各色版墨量。
 *
 * 每个像素先转线性空间，然后：
 *  1. 无彩色（饱和度低）按亮度分配给 K；
 *  2. 有彩色按色相/饱和计算与各色版油墨的"墨量匹配度"，
 *     专色优先匹配色相角接近的像素。
 */
export function separate(img: ImageData, channels: ChannelConfig[]): SepResult {
  const { width: w, height: h, data } = img;
  const warnings: string[] = [];
  const inks: InkVec[] = channels.map((c) => {
    const hsv = toHsv(c.inkColor.r, c.inkColor.g, c.inkColor.b);
    return { id: c.id, short: c.short, r: c.inkColor.r, g: c.inkColor.g, b: c.inkColor.b, hue: hsv.h, sat: hsv.s, val: hsv.v };
  });

  const plates: Record<string, Uint8Array> = {};
  for (const ch of channels) plates[ch.id] = new Uint8Array(w * h);

  const kIdx = channels.findIndex((c) => c.process === 'K');
  const spotIdx = channels
    .map((c, i) => (c.kind === 'spot' ? i : -1))
    .filter((i) => i >= 0);

  // 预计算像素→线性
  const lin = new Float32Array(w * h * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    lin[j] = srgbToLinear(data[i] / 255);
    lin[j + 1] = srgbToLinear(data[i + 1] / 255);
    lin[j + 2] = srgbToLinear(data[i + 2] / 255);
  }

  let chromaPx = 0;
  for (let p = 0, j = 0; p < w * h; p++, j += 3) {
    const r = data[p * 4] / 255;
    const g = data[p * 4 + 1] / 255;
    const b = data[p * 4 + 2] / 255;
    const hsv = toHsv(r, g, b);
    const lum = 0.2126 * lin[j] + 0.7152 * lin[j + 1] + 0.0722 * lin[j + 2];

    if (hsv.s < 0.14) {
      // 无彩色 → K
      if (kIdx >= 0) plates[channels[kIdx].id][p] = Math.round((1 - Math.pow(lum, 1 / 2.2)) * 255);
      continue;
    }
    chromaPx++;

    // 专色匹配：色相角与饱和接近时优先
    let spotAssigned = false;
    for (const si of spotIdx) {
      const ink = inks[si];
      const dh = Math.abs(((hsv.h - ink.hue + 540) % 360) - 180);
      if (dh < 26 && hsv.s > 0.25) {
        // 匹配度随色相差衰减
        const match = Math.max(0, 1 - dh / 26) * Math.min(1, hsv.s / 0.5);
        plates[ink.id][p] = Math.round(Math.min(1, match * (0.55 + 0.45 * hsv.s)) * 255 * (1 - lum * 0.15));
        spotAssigned = true;
        break;
      }
    }
    if (spotAssigned) continue;

    // 三原色按色相分区软分配
    const weights = new Map<number, number>();
    const setW = (i: number, v: number) => {
      if (i < 0) return;
      weights.set(i, (weights.get(i) ?? 0) + v);
    };
    const hueW = (center: number, span: number) => {
      const d = Math.abs(((hsv.h - center + 540) % 360) - 180);
      return Math.max(0, 1 - d / span);
    };
    const satF = Math.min(1, hsv.s / 0.55);
    const cy = channels.findIndex((c) => c.process === 'C');
    const mg = channels.findIndex((c) => c.process === 'M');
    const yl = channels.findIndex((c) => c.process === 'Y');
    setW(cy, hueW(200, 100) * satF);
    setW(mg, hueW(330, 110) * satF);
    setW(yl, hueW(55, 90) * satF);
    let total = 0;
    for (const v of weights.values()) total += v;
    if (total < 0.05) {
      // 未落区 → 交给 K
      if (kIdx >= 0) plates[channels[kIdx].id][p] = Math.round((1 - Math.pow(lum, 1 / 2.2)) * 255);
      continue;
    }
    const density = Math.min(1, (1 - Math.pow(lum, 1 / 2.2)) + hsv.s * 0.25);
    for (const [i, v] of weights) {
      plates[channels[i].id][p] = Math.round(Math.min(1, (v / total) * density) * 255);
    }
  }

  if (chromaPx === w * h * 0.999) {
    warnings.push('稿件几乎全为彩色，建议核对分色与专色匹配');
  }
  if (spotIdx.length === 0) {
    const hasSpotColor = detectSpotColor(data);
    if (hasSpotColor) warnings.push('稿件含非常规色彩，但当前作业未启用专色版');
  }

  // 合成预览（白底 + 各版减色叠加，便于核对）
  const preview = compositePreview(plates, channels, w, h);
  return { plates, width: w, height: h, preview, warnings };
}

function detectSpotColor(data: Uint8ClampedArray): boolean {
  let n = 0;
  for (let i = 0; i < data.length; i += 4 * 17) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min > 40) n++;
  }
  return n > 30;
}

export function compositePreview(
  plates: Record<string, Uint8Array>,
  channels: ChannelConfig[],
  w: number,
  h: number,
  paper: { r: number; g: number; b: number } = { r: 1, g: 1, b: 1 },
): ImageData {
  const img = new ImageData(w, h);
  const out = img.data;
  for (let p = 0, j = 0; p < w * h; p++, j += 4) {
    let r = paper.r, g = paper.g, b = paper.b;
    for (const ch of channels) {
      const t = (plates[ch.id]?.[p] ?? 0) / 255;
      if (t <= 0) continue;
      const a = t * ch.opacity;
      if (ch.overprint) {
        r *= 1 + (ch.inkColor.r - 1) * a;
        g *= 1 + (ch.inkColor.g - 1) * a;
        b *= 1 + (ch.inkColor.b - 1) * a;
      } else {
        r = r * (1 - a) + paper.r * ch.inkColor.r * a;
        g = g * (1 - a) + paper.g * ch.inkColor.g * a;
        b = b * (1 - a) + paper.b * ch.inkColor.b * a;
      }
    }
    out[j] = r * 255;
    out[j + 1] = g * 255;
    out[j + 2] = b * 255;
    out[j + 3] = 255;
  }
  return img;
}
