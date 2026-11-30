/**
 * 测试稿件生成 — 软包装柔版「测试版」（test form）
 *
 * 版式（按软包装正面稿设计，便于分版观察）：
 *  ┌───────────────────────────────────────────────┐
 *  │ 品牌区：大字号 + 装饰色条 + 规格                │
 *  ├───────────────────────────────────────────────┤
 *  │ 每色一行：该色渐变块 │ 24 级灰梯尺 │ 实地块     │
 *  │  C 行 …                                        │
 *  │  M 行 …                                        │
 *  │  Y 行 …                                        │
 *  │  K 行 …                                        │
 *  ├───────────────────────────────────────────────┤
 *  │ 小字说明块（4/5/6/7/8/9pt）  │ 细线条 / 陷印条  │
 *  └───────────────────────────────────────────────┘
 *
 * 每个色版只在自己的行上印渐变与梯尺，因此合成图能一眼分辨各色版的
 * 网点扩大表现；这正是印厂校色测试版的常见做法。
 */
import type { ChannelConfig, RampRect } from '../model/types';

export interface ArtworkRaster {
  width: number;
  height: number;
  dpi: number;
  plates: Record<string, Uint8Array>;
  preview: ImageData | null;
  ramp: RampRect;
  sizeMm: { w: number; h: number };
}

export interface ArtworkSpec {
  widthMm: number;
  heightMm: number;
  dpi: number;
  channels: ChannelConfig[];
  rampSteps: number;
}

const FONT_STACK = '"Source Han Sans SC","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';

class Painter {
  readonly ctx: CanvasRenderingContext2D;
  constructor(
    readonly w: number,
    readonly h: number,
    readonly dpi: number,
  ) {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D 画布不可用');
    this.ctx = ctx;
  }
  /** mm → px（方法而非解构，注意绑定 this） */
  m(mm: number): number {
    return (mm / 25.4) * this.dpi;
  }
  toGray(): Uint8Array {
    const d = this.ctx.getImageData(0, 0, this.w, this.h).data;
    const g = new Uint8Array(this.w * this.h);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      // 版位以"白=满版、黑=空版"绘制，亮度即墨量
      g[j] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    }
    return g;
  }
}

export function renderArtwork(spec: ArtworkSpec): ArtworkRaster {
  const { widthMm, heightMm, dpi, channels, rampSteps } = spec;
  const w = Math.round((widthMm / 25.4) * dpi);
  const h = Math.round((heightMm / 25.4) * dpi);

  // 版式比例
  const margin = 0.045; // 相对宽
  const headerH = 0.2;
  const rowTop = 0.26;
  const rowH = 0.125;
  const rampX = 0.36;
  const rampW = 0.42;
  const solidX = 0.82;
  const solidW = 0.13;

  const plates: Record<string, Uint8Array> = {};
  const prev = new Painter(w, h, dpi);
  prev.ctx.fillStyle = '#ffffff';
  prev.ctx.fillRect(0, 0, w, h);

  // 参与梯尺/渐变的色版（专色另做 logo）
  const list = channels;

  for (const ch of list) {
    const p = new Painter(w, h, dpi);
    const ctx = p.ctx;
    const M = (v: number) => p.m(v);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.save();

    const isK = ch.process === 'K';
    const isSpot = ch.kind === 'spot';
    const role = ch.process;

    /* ---------- 品牌区 ---------- */
    if (role === 'K') {
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${M(15)}px ${FONT_STACK}`;
      ctx.textBaseline = 'top';
      ctx.fillText('今麦食品', M(widthMm * margin), M(heightMm * 0.075));
      ctx.font = `${M(3.4)}px ${FONT_STACK}`;
      ctx.fillText('JINMAI FOODS  ·  CRISPY BAKED SERIES', M(widthMm * margin), M(heightMm * 0.155));
      ctx.font = `${M(3.2)}px ${FONT_STACK}`;
      ctx.fillText('净含量 500g', M(widthMm * 0.66), M(heightMm * 0.1));
      ctx.font = `${M(2.6)}px ${FONT_STACK}`;
      ctx.fillText('烘焙 · 酥脆 · 常温保存', M(widthMm * 0.66), M(heightMm * 0.135));
    } else if (role === 'Y') {
      // 暖色底带
      const g = ctx.createLinearGradient(0, M(heightMm * 0.04), M(widthMm), M(heightMm * 0.04));
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.62, 'rgba(255,255,255,0.45)');
      g.addColorStop(1, 'rgba(255,255,255,0.12)');
      ctx.fillStyle = g;
      ctx.fillRect(M(widthMm * margin), M(heightMm * 0.055), M(widthMm * 0.3), M(heightMm * 0.095));
    } else if (role === 'M') {
      // 品牌色块
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.beginPath();
      ctx.roundRect(M(widthMm * 0.74), M(heightMm * 0.075), M(widthMm * 0.17), M(heightMm * 0.06), M(2));
      ctx.fill();
    } else if (role === 'C') {
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ctx.fillRect(M(widthMm * margin), M(heightMm * 0.185), M(widthMm * 0.9), M(0.25));
    }

    /* ---------- 专色 logo ---------- */
    if (isSpot) {
      const cx = M(widthMm * 0.55);
      const cy = M(heightMm * 0.115);
      const r = M(heightMm * 0.055);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.font = `bold ${M(r * 0.9)}px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('麦', cx, cy);
      ctx.textAlign = 'left';
    }

    /* ---------- 每色一行：渐变 + 梯尺 + 实地 ---------- */
    const rows = list.length;
    const rowIndex = list.findIndex((c) => c.id === ch.id);
    const rowY = rowTop + rowIndex * rowH;
    const usableRowH = Math.min(rowH * 0.62, 0.26 / Math.max(1, rows) * 0.62);

    // 渐变块
    const gx = M(widthMm * margin);
    const gy = M(heightMm * (rowY + rowH * 0.14));
    const gw = M(widthMm * (rampX - margin - 0.02));
    const gh = M(heightMm * usableRowH);
    const grad = ctx.createLinearGradient(gx, 0, gx + gw, 0);
    grad.addColorStop(0, '#000000');
    grad.addColorStop(0.5, '#808080');
    grad.addColorStop(1, '#ffffff');
    ctx.fillStyle = grad;
    ctx.fillRect(gx, gy, gw, gh);

    // 梯尺
    const rx = M(widthMm * rampX);
    const rw = M(widthMm * rampW);
    const bw = rw / rampSteps;
    for (let i = 0; i < rampSteps; i++) {
      const t = i / (rampSteps - 1);
      ctx.fillStyle = `rgb(${Math.round(t * 255)},0,0)`;
      ctx.fillRect(rx + i * bw, gy, Math.ceil(bw) + 1, gh);
    }

    // 实地
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(M(widthMm * solidX), gy, M(widthMm * solidW), gh);

    // 行标注（K 版印刷，白色文字）
    if (isK) {
      ctx.font = `${M(2.5)}px ${FONT_STACK}`;
      ctx.fillStyle = '#9a9a9a';
      ctx.fillText('渐变', gx, gy + gh + M(1));
      ctx.fillText('灰梯尺 0–100%', rx, gy + gh + M(1));
      ctx.fillText('实地', M(widthMm * solidX), gy + gh + M(1));
    }

    /* ---------- 底部小字 + 陷印条 ---------- */
    const ty = heightMm * (rowTop + rows * rowH + 0.028);
    if (role === 'K') {
      ctx.fillStyle = '#ffffff';
      const tx = M(widthMm * margin);
      const sizes = [4, 5, 6, 7, 8, 9];
      const PT_MM = 0.3528; // 1pt = 0.3528mm
      sizes.forEach((s, i) => {
        ctx.font = `${M(s * PT_MM * 1.02)}px ${FONT_STACK}`;
        ctx.textBaseline = 'top';
        const y = M(ty) + M(i * 4.4);
        ctx.fillText(`${s}pt 配料：小麦粉、植物油、白砂糖、食用盐、碳酸氢钠。`, tx, y);
      });
      ctx.font = `${M(2.3)}px ${FONT_STACK}`;
      ctx.fillStyle = '#b8b8b8';
      ctx.fillText('过敏原：含小麦制品，可能含微量坚果。 生产日期见包装 · 保质期12个月 · 产地浙江杭州', M(widthMm * margin), M(heightMm * 0.955));
    } else {
      // 其它色版：细线条 / 陷印测试条
      const tx = M(widthMm * 0.56);
      const barY = M(heightMm * (ty + 0.012));
      const barH = M(heightMm * 0.052);
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 9; i++) {
        const tw = (0.4 * widthMm) / 9;
        const lw = Math.max(0.06, tw * (0.5 - i * 0.045));
        ctx.fillRect(tx + M(tw * i), barY, M(lw), barH);
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(M(widthMm * 0.56), M(heightMm * (ty + 0.075)), M(widthMm * 0.4), M(0.6));
      ctx.fillRect(M(widthMm * 0.56), M(heightMm * (ty + 0.082)), M(widthMm * 0.4), M(0.25));
    }

    ctx.restore();

    const gray = p.toGray();
    plates[ch.id] = gray;

    // 合成预览：版位灰度为 α，减色叠到预览
    const img = ctx.getImageData(0, 0, w, h);
    const pimg = prev.ctx.getImageData(0, 0, w, h);
    const rr = Math.round(ch.inkColor.r * 255);
    const gg = Math.round(ch.inkColor.g * 255);
    const bb = Math.round(ch.inkColor.b * 255);
    for (let i = 0, j = 0; i < img.data.length; i += 4, j++) {
      const a = gray[j] / 255;
      if (a <= 0.004) continue;
      pimg.data[i] = pimg.data[i] * (1 - a) + rr * a;
      pimg.data[i + 1] = pimg.data[i + 1] * (1 - a) + gg * a;
      pimg.data[i + 2] = pimg.data[i + 2] * (1 - a) + bb * a;
    }
    prev.ctx.putImageData(pimg, 0, 0);
  }

  return {
    width: w,
    height: h,
    dpi,
    plates,
    preview: prev.ctx.getImageData(0, 0, w, h),
    ramp: {
      x: rampX,
      y: rowTop + 0.14 * rowH,
      w: rampW,
      h: 0.26 / Math.max(1, list.length) * 0.62,
      steps: rampSteps,
    },
    sizeMm: { w: widthMm, h: heightMm },
  };
}

/** 生成较小的缩略预览图 dataURL */
export function rasterToDataURL(img: ImageData, maxW = 1200): string {
  const scale = Math.min(1, maxW / img.width);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) return '';
  const src = document.createElement('canvas');
  src.width = img.width;
  src.height = img.height;
  src.getContext('2d')?.putImageData(img, 0, 0);
  ctx.drawImage(src, 0, 0, w, h);
  return cv.toDataURL('image/png');
}

/** 灰度位图 → PNG blob（用于存储） */
export async function grayToPngBlob(data: Uint8Array, w: number, h: number): Promise<Blob> {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('2D 画布不可用');
  const img = new ImageData(w, h);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    img.data[j] = data[i];
    img.data[j + 1] = data[i];
    img.data[j + 2] = data[i];
    img.data[j + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return new Promise((resolve, reject) =>
    cv.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png'),
  );
}

export async function pngBlobToGray(blob: Blob): Promise<{ data: Uint8Array; w: number; h: number }> {
  const bmp = await createImageBitmap(blob);
  const cv = document.createElement('canvas');
  cv.width = bmp.width;
  cv.height = bmp.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D 画布不可用');
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  const g = new Uint8Array(bmp.width * bmp.height);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    g[j] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  }
  return { data: g, w: bmp.width, h: bmp.height };
}

export function imageDataToGray(img: ImageData): Uint8Array {
  const g = new Uint8Array(img.width * img.height);
  for (let i = 0, j = 0; i < img.data.length; i += 4, j++) {
    g[j] = Math.round(0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]);
  }
  return g;
}
