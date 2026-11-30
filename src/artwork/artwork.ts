// 稿件：合成测试稿生成、PNG/PDF 导入、RGB→CMYK+专色分色
import * as PdfJs from 'pdfjs-dist';
// Vite 会把 worker 打成独立 chunk
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { InkInfo } from '../types';

PdfJs.GlobalWorkerOptions.workerSrc = PdfWorker;

export interface ArtworkImage {
  bitmap: ImageBitmap;
  widthPx: number;
  heightPx: number;
  dpi: number;
  widthMm: number;
  heightMm: number;
  sourceName: string;
}

export const MM_PER_INCH = 25.4;

/** 生成软包装测试稿：渐变带、小字、色块、专金条、灰梯尺、套准十字 */
export async function generateSampleArtwork(widthMm = 420, heightMm = 297, dpi = 150): Promise<ArtworkImage> {
  const w = Math.round((widthMm / MM_PER_INCH) * dpi);
  const h = Math.round((heightMm / MM_PER_INCH) * dpi);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;

  // 白膜底
  ctx.fillStyle = '#f4f4f2';
  ctx.fillRect(0, 0, w, h);

  const mm = (v: number) => (v / MM_PER_INCH) * dpi;

  // 1) 四色横向渐变带（测试各阶调扩大）
  const gradY = mm(18);
  const gradH = mm(34);
  const bands: [string, string, string][] = [
    ['#ffffff', '#00a651', 'C 渐变'],
    ['#ffffff', '#ec008c', 'M 渐变'],
    ['#ffffff', '#fff200', 'Y 渐变'],
    ['#ffffff', '#1a1a1a', 'K 渐变'],
  ];
  bands.forEach(([c0, c1], i) => {
    const x = mm(15) + i * mm(95);
    const g = ctx.createLinearGradient(x, 0, x + mm(88), 0);
    g.addColorStop(0, c0);
    g.addColorStop(1, c1);
    ctx.fillStyle = g;
    ctx.fillRect(x, gradY, mm(88), gradH);
    ctx.strokeStyle = '#888';
    ctx.strokeRect(x, gradY, mm(88), gradH);
    ctx.fillStyle = '#333';
    ctx.font = `${mm(4)}px sans-serif`;
    ctx.fillText(bands[i][2], x + mm(2), gradY - mm(2));
  });

  // 2) 小字区（4pt~10pt，正/反白，检验糊版与小字丢失）
  const textY = mm(68);
  ctx.textBaseline = 'top';
  const ptSizes = [4, 5, 6, 8, 10];
  ptSizes.forEach((pt, i) => {
    const px = (pt / 72) * dpi;
    ctx.font = `${px}px serif`;
    ctx.fillStyle = '#111';
    ctx.fillText(`柔版印刷 Flexo ${pt}pt 网点扩大测试 ABCabc 0123456789`, mm(15), textY + i * mm(7));
  });
  ctx.fillStyle = '#111';
  ctx.fillRect(mm(15), mm(112), mm(120), mm(14));
  ptSizes.slice(0, 3).forEach((pt, i) => {
    const px = (pt / 72) * dpi;
    ctx.font = `${px}px serif`;
    ctx.fillStyle = '#fff';
    ctx.fillText(`反白小字 ${pt}pt 阴文字段测试`, mm(17), mm(114) + i * mm(4.2));
  });

  // 3) 实色块 + 叠印色（专色叠印检验）
  const blocks: [string, string][] = [
    ['#00a651', 'C 实地'],
    ['#ec008c', 'M 实地'],
    ['#fff200', 'Y 实地'],
    ['#111111', 'K 实地'],
    ['#c8a24a', 'PANTONE 872C 金（专色）'],
  ];
  blocks.forEach(([color, label], i) => {
    const x = mm(15) + i * mm(40);
    const y = mm(135);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, mm(34), mm(34));
    ctx.strokeStyle = '#666';
    ctx.strokeRect(x, y, mm(34), mm(34));
    ctx.fillStyle = '#333';
    ctx.font = `${mm(3.2)}px sans-serif`;
    ctx.fillText(label, x, y + mm(37));
  });
  // 叠印区：M+Y 红、C+M 蓝、C+Y 绿、四色黑
  const overprints: [string, string][] = [
    ['#f0142c', 'M+Y 叠印红'],
    ['#2e0a66', 'C+M 叠印蓝'],
    ['#008c5a', 'C+Y 叠印绿'],
    ['#000000', '四色黑'],
  ];
  overprints.forEach(([color, label], i) => {
    const x = mm(220) + i * mm(42);
    const y = mm(135);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, mm(36), mm(36));
    ctx.strokeStyle = '#666';
    ctx.strokeRect(x, y, mm(36), mm(36));
    ctx.fillStyle = '#333';
    ctx.font = `${mm(3.2)}px sans-serif`;
    ctx.fillText(label, x, y + mm(37));
  });

  // 4) 灰梯尺（11 级，与补偿评估对应）
  const rampY = mm(190);
  for (let i = 0; i <= 10; i++) {
    const v = Math.round(255 * (1 - i / 10));
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(mm(15) + i * mm(20), rampY, mm(19), mm(22));
    ctx.strokeStyle = '#999';
    ctx.strokeRect(mm(15) + i * mm(20), rampY, mm(19), mm(22));
    ctx.fillStyle = '#333';
    ctx.font = `${mm(3)}px sans-serif`;
    ctx.fillText(`${i * 10}%`, mm(15) + i * mm(20) + mm(5), rampY + mm(24));
  }

  // 5) 细线条（0.1~0.5mm，检验细线扩大）
  for (let i = 0; i < 5; i++) {
    const lw = 0.1 + i * 0.1;
    ctx.strokeStyle = '#111';
    ctx.lineWidth = mm(lw);
    ctx.beginPath();
    ctx.moveTo(mm(250), rampY + mm(4) + i * mm(4));
    ctx.lineTo(mm(400), rampY + mm(4) + i * mm(4));
    ctx.stroke();
    ctx.fillStyle = '#333';
    ctx.font = `${mm(2.6)}px sans-serif`;
    ctx.fillText(`${lw.toFixed(1)}mm`, mm(402), rampY + mm(2.5) + i * mm(4));
  }

  // 6) 套准十字（四角）
  ctx.strokeStyle = '#d40000';
  ctx.lineWidth = mm(0.15);
  [
    [10, 10],
    [widthMm - 18, 10],
    [10, heightMm - 18],
    [widthMm - 18, heightMm - 18],
  ].forEach(([cx, cy]) => {
    const x = mm(cx);
    const y = mm(cy);
    ctx.beginPath();
    ctx.moveTo(x - mm(4), y);
    ctx.lineTo(x + mm(4), y);
    ctx.moveTo(x, y - mm(4));
    ctx.lineTo(x, y + mm(4));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, mm(2.5), 0, Math.PI * 2);
    ctx.stroke();
  });

  // 7) 标题
  ctx.fillStyle = '#111';
  ctx.font = `${mm(9)}px sans-serif`;
  ctx.fillText('柔版打样测试稿 · 软包装渐变/小字/叠印综合样', mm(15), mm(4));

  const bitmap = await canvas.convertToBlob({ type: 'image/png' }).then((b) => createImageBitmap(b));
  return {
    bitmap,
    widthPx: w,
    heightPx: h,
    dpi,
    widthMm,
    heightMm,
    sourceName: '合成测试稿（渐变+小字软包装稿）',
  };
}

/** 导入 PNG/JPEG */
export async function importImage(file: File, assumedDpi = 150): Promise<ArtworkImage> {
  const bitmap = await createImageBitmap(file);
  return {
    bitmap,
    widthPx: bitmap.width,
    heightPx: bitmap.height,
    dpi: assumedDpi,
    widthMm: (bitmap.width / assumedDpi) * MM_PER_INCH,
    heightMm: (bitmap.height / assumedDpi) * MM_PER_INCH,
    sourceName: file.name,
  };
}

/** 导入 PDF（渲染第一页） */
export async function importPdf(file: File, renderDpi = 150): Promise<ArtworkImage> {
  const buf = await file.arrayBuffer();
  const pdf = await PdfJs.getDocument({ data: new Uint8Array(buf) }).promise;
  const page = await pdf.getPage(1);
  const viewport = page.getViewport({ scale: 1 });
  const scale = renderDpi / 72;
  const vp = page.getViewport({ scale });
  const canvas = new OffscreenCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = canvas.getContext('2d')!;
  await page.render({ canvas, canvasContext: ctx, viewport: vp } as any).promise;
  const bitmap = await canvas.convertToBlob({ type: 'image/png' }).then((b) => createImageBitmap(b));
  const widthMm = (viewport.width / 72) * MM_PER_INCH;
  const heightMm = (viewport.height / 72) * MM_PER_INCH;
  return {
    bitmap,
    widthPx: bitmap.width,
    heightPx: bitmap.height,
    dpi: renderDpi,
    widthMm,
    heightMm,
    sourceName: file.name,
  };
}

/** 默认油墨表（含一个专色金） */
export const DEFAULT_INKS: InkInfo[] = [
  { id: 'C', name: '青 Cyan', isSpot: false, color: [0, 0.65, 0.85], opacity: 0.92 },
  { id: 'M', name: '品红 Magenta', isSpot: false, color: [0.85, 0.05, 0.5], opacity: 0.92 },
  { id: 'Y', name: '黄 Yellow', isSpot: false, color: [0.98, 0.88, 0.05], opacity: 0.9 },
  { id: 'K', name: '黑 Black', isSpot: false, color: [0.06, 0.06, 0.06], opacity: 1 },
  { id: 'SPOT-GOLD', name: '专色金 872C', isSpot: true, color: [0.78, 0.62, 0.25], opacity: 0.95 },
];

/**
 * 分色：RGB 位图 → 各色版单通道 ImageBitmap（值=目标网点面积 0..1）
 * CMYK 采用简化 UCR 模型；专色按色相距离提取
 */
export async function separateArtwork(
  art: ArtworkImage,
  inks: InkInfo[],
): Promise<Map<string, ImageBitmap>> {
  const { bitmap, widthPx: w, heightPx: h } = art;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0);
  const rgba = ctx.getImageData(0, 0, w, h).data;

  const channels = new Map<string, Uint8ClampedArray>();
  inks.forEach((ink) => channels.set(ink.id, new Uint8ClampedArray(w * h)));

  for (let i = 0; i < w * h; i++) {
    const r = rgba[i * 4] / 255;
    const g = rgba[i * 4 + 1] / 255;
    const b = rgba[i * 4 + 2] / 255;

    // 简化 UCR/CR：CMY 补色 + 灰成分替换给 K
    let c = 1 - r;
    let m = 1 - g;
    let y = 1 - b;
    const k = Math.min(c, m, y) * 0.85;
    c = (c - k) / Math.max(1e-4, 1 - k);
    m = (m - k) / Math.max(1e-4, 1 - k);
    y = (y - k) / Math.max(1e-4, 1 - k);

    const vals: Record<string, number> = { C: c, M: m, Y: y, K: k };

    // 专色：RGB 与专色的色相接近程度（金色 r>g>b 且饱和度足够）
    for (const ink of inks) {
      if (!ink.isSpot) continue;
      const [pr, pg, pb] = ink.color;
      const dist = Math.hypot(r - pr, g - pg, b - pb);
      const spot = Math.max(0, 1 - dist / 0.55);
      vals[ink.id] = spot;
    }
    for (const ink of inks) {
      const v = Math.round(Math.min(1, Math.max(0, vals[ink.id] ?? 0)) * 255);
      channels.get(ink.id)![i] = v;
    }
  }

  const result = new Map<string, ImageBitmap>();
  for (const ink of inks) {
    const img = new ImageData(w, h);
    const ch = channels.get(ink.id)!;
    for (let i = 0; i < w * h; i++) {
      img.data[i * 4] = ch[i];
      img.data[i * 4 + 1] = ch[i];
      img.data[i * 4 + 2] = ch[i];
      img.data[i * 4 + 3] = 255;
    }
    result.set(ink.id, await createImageBitmap(img));
  }
  return result;
}
