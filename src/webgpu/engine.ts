// WebGPU 柔版打样引擎
//  - 色版加网+转移（计算管线，输出物理覆盖率 buffer）
//  - 灰梯尺 GPU 回读实测 TVI，两遍标定使补偿后实测偏差 < 2%
//  - 叠印合成（套准/陷印/承印物光学）
//  - 微视网点切片（高 dpi 单网点 + 晕圈）
import { fullTransfer, opticalTransfer, UM_PER_INCH } from './model';
import { buildCompositeShader, buildHalftoneShader, buildReduceShader } from './shaders';
import { calibrateWithMeasure } from './calibration';
import type { InkInfo, ModelParams, RampResult } from '../types';

export interface ChannelImage {
  inkId: string;
  bitmap: ImageBitmap;
}

export interface ProofInput {
  widthPx: number;
  heightPx: number;
  dpi: number;
  sources: { inkId: string; source: ImageBitmap }[];
  models: Map<string, ModelParams>;
  luts: Map<string, number[]>;
  angles: Map<string, number>;
  inks: InkInfo[];
  offsetsPx: Map<string, [number, number]>;
  trapPx: number;
  substrateBase: [number, number, number];
  metallic: number;
}

export interface ProofOutput {
  composite: ImageBitmap;
  channels: ChannelImage[];
  timing: { perSepMs: number[]; compositeMs: number; totalMs: number };
}

export interface MeasuredInk {
  inkId: string;
  lut: number[];
  before: RampResult;
  after: RampResult;
  /** 95% 深网级偏差（物理糊版饱和，不参与 2% 考核） */
  shadowSaturationError: number;
}

const MAX_SEPS = 6;
const RAMP_LEVELS = 21;
const RAMP_PATCH = 16; // 每个梯级 16 个加网单元（大采样面积抑制离散量化噪声）
const RAMP_ROWS = 16; // 梯尺高度（单元数）

function align16(n: number): number {
  return Math.ceil(n / 4) * 4;
}

/** Params uniform：18 个标量字段（72 字节）+ 256 个 f32 LUT，与 WGSL struct 字段顺序严格一致 */
const PARAM_SCALAR_FLOATS = 18;
const PARAM_SIZE = (PARAM_SCALAR_FLOATS + 256) * 4;

interface CompInk {
  color: [number, number, number, number];
  offset: [number, number];
}
// storage 结构体：vec4 + vec2 + 2 个填充，stride 32
const COMP_INK_STRIDE = 32;
const COMP_INK_FLOATS = 8;
// 7 个标量(28B) + 4B 填充 + baseColor vec4(16B) = 48B 后接 InkLayer 数组
const COMP_HEADER_FLOATS = 12;
const COMP_SIZE = COMP_HEADER_FLOATS * 4 + MAX_SEPS * COMP_INK_STRIDE;

export class FlexoGpuEngine {
  device!: GPUDevice;
  context!: GPUCanvasContext;
  format!: GPUTextureFormat;
  private halftoneModule!: GPUShaderModule;
  private reduceModule: GPUShaderModule | null = null;
  private compositePipelines = new Map<number, GPUComputePipeline>();
  private sampler!: GPUSampler;
  private halftonePipeline: GPUComputePipeline | null = null;
  private reducePipeline: GPUComputePipeline | null = null;

  static async create(canvas?: HTMLCanvasElement): Promise<FlexoGpuEngine> {
    if (!('gpu' in navigator)) throw new Error('当前浏览器不支持 WebGPU');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('未找到可用 GPU 适配器');
    const engine = new FlexoGpuEngine();
    engine.device = await adapter.requestDevice();
    engine.halftoneModule = engine.device.createShaderModule({ code: buildHalftoneShader() });
    engine.sampler = engine.device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    if (canvas) engine.attachCanvas(canvas);
    engine.device.onuncapturederror = (ev) => {
      console.error('WebGPU error:', ev.error.constructor.name, ev.error.message);
    };
    return engine;
  }

  attachCanvas(canvas: HTMLCanvasElement): void {
    this.context = canvas.getContext('webgpu')!;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device: this.device, format: this.format, alphaMode: 'premultiplied' });
  }

  // ---------- 资源辅助 ----------
  private sourceTexture(bitmap: ImageBitmap): GPUTexture {
    const tex = this.device.createTexture({
      size: [bitmap.width, bitmap.height],
      format: 'rgba8unorm',
      // 此 Dawn 版本下 copyExternalImageToTexture 要求目标带 RENDER_ATTACHMENT（COPY_DST 之外）
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: tex }, [
      bitmap.width,
      bitmap.height,
    ]);
    return tex;
  }

  private writeParams(buffer: GPUBuffer, data: Float32Array): void {
    this.device.queue.writeBuffer(buffer, 0, data as Float32Array<ArrayBuffer>);
  }

  /** 组装 halftone Params uniform */
  private buildParamsArray(
    w: number,
    h: number,
    dpi: number,
    mp: ModelParams,
    angleDeg: number,
    useLut: boolean,
    lut: number[] | undefined,
    ramp: { levels: number; patchW: number } | null,
  ): Float32Array {
    const arr = new Float32Array(PARAM_SIZE / 4);
    const theta = (angleDeg * Math.PI) / 180;
    const edgeFrac = (mp.edgeSpreadUm * mp.lpi) / UM_PER_INCH;
    const fmSpotFrac = Math.min(0.9, Math.max(0.08, mp.fmSpotSizeUm / (UM_PER_INCH / mp.lpi)));
    const values: number[] = [
      w,
      h,
      dpi,
      mp.lpi,
      Math.cos(theta),
      Math.sin(theta),
      mp.mechGain,
      edgeFrac,
      mp.opticalGain,
      mp.nFactor,
      fmSpotFrac,
      mp.mode === 'FM' ? 1 : 0,
      mp.shape === 'square' ? 1 : mp.shape === 'diamond' ? 2 : 0,
      useLut ? 1 : 0,
    ];
    arr.set(values, 0);
    arr.set([ramp ? 1 : 0, ramp ? ramp.levels : 0, ramp ? ramp.patchW : 0, 0], 14);
    if (useLut && lut) arr.set(lut, PARAM_SCALAR_FLOATS);
    return arr;
  }

  /** 单个色版加网，输出物理覆盖率 storage buffer */
  private runHalftone(
    w: number,
    h: number,
    dpi: number,
    mp: ModelParams,
    angleDeg: number,
    useLut: boolean,
    lut: number[] | undefined,
    source: ImageBitmap | null,
    ramp: { levels: number; patchW: number } | null,
  ): GPUBuffer {
    const covSize = align16(w * h) * 4;
    const cov = this.device.createBuffer({
      size: covSize,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const params = this.device.createBuffer({ size: PARAM_SIZE, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const pArr = this.buildParamsArray(w, h, dpi, mp, angleDeg, useLut, lut, ramp);
    this.writeParams(params, pArr);

    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: params } },
      { binding: 2, resource: { buffer: cov } },
    ];
    let srcTex: GPUTexture | null = null;
    if (source) {
      srcTex = this.sourceTexture(source);
      entries.push({ binding: 1, resource: srcTex.createView() });
    } else {
      // ramp 模式不需要纹理，绑定一个 1px 占位纹理
      srcTex = this.device.createTexture({
        size: [1, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING,
      });
      entries.push({ binding: 1, resource: srcTex.createView() });
    }

    const pipeline = (this.halftonePipeline ??= this.device.createComputePipeline({
      layout: 'auto',
      compute: { module: this.halftoneModule, entryPoint: 'main' },
    }));
    const bg = this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
    pass.end();
    this.device.queue.submit([encoder.finish()]);
    return cov;
  }

  /** 回读覆盖率均值（梯尺每个 patch 一个值）。尺寸注入 shader 常量，规避 storage 结构体读取问题 */
  private async reduceRamp(cov: GPUBuffer, w: number, h: number, patchWPx: number): Promise<Float32Array> {
    const sums = this.device.createBuffer({
      size: RAMP_LEVELS * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    if (!this.reduceModule) {
      this.reduceModule = this.device.createShaderModule({
        code: buildReduceShader({ width: w, height: h, levels: RAMP_LEVELS, patchW: patchWPx }),
      });
      this.reducePipeline = this.device.createComputePipeline({
        layout: 'auto',
        compute: { module: this.reduceModule, entryPoint: 'main' },
      });
    }
    const pipeline = this.reducePipeline!;
    const bg = this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: cov } },
        { binding: 1, resource: { buffer: sums } },
      ],
    });
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
    pass.end();

    const read = this.device.createBuffer({ size: RAMP_LEVELS * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    encoder.copyBufferToBuffer(sums, 0, read, 0, RAMP_LEVELS * 4);
    this.device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const fixed = new Int32Array(read.getMappedRange().slice(0));
    read.unmap();
    const patchArea = patchWPx * h;
    return Float32Array.from(fixed, (v) => v / (4096 * patchArea));
  }

  // ---------- 灰梯尺实测与补偿标定 ----------
  async measureRamp(mp: ModelParams, angleDeg: number, lut?: number[]): Promise<RampResult> {
    const cellPx = 8;
    const w = RAMP_LEVELS * RAMP_PATCH * cellPx;
    const h = cellPx * RAMP_ROWS;
    const dpi = mp.lpi * cellPx;
    const cov = this.runHalftone(w, h, dpi, mp, angleDeg, !!lut, lut, null, {
      levels: RAMP_LEVELS,
      patchW: RAMP_PATCH * cellPx,
    });
    const means = await this.reduceRamp(cov, w, h, RAMP_PATCH * cellPx);
    cov.destroy();
    const target: number[] = [];
    const measured: number[] = [];
    let maxAbsError = 0;
    let sq = 0;
    // 工作阶调：梯级 1..18 对应 5%~90%（行业 2% 考核区间，排除极高光与深网饱和）
    const WORK_LO = 1;
    const WORK_HI = RAMP_LEVELS - 3;
    for (let i = 0; i < RAMP_LEVELS; i++) {
      const t = i / (RAMP_LEVELS - 1);
      // GPU 输出的是物理覆盖率，套同一 YN 光学公式得到有效面积（与 WGSL composite 一致）
      const eff = opticalTransfer(means[i], mp);
      target.push(t);
      measured.push(eff);
      const e = Math.abs(eff - t);
      if (i >= WORK_LO && i <= WORK_HI) {
        maxAbsError = Math.max(maxAbsError, e);
        sq += e * e;
      }
    }
    const workCount = WORK_HI - WORK_LO + 1;
    return { target, measured, maxAbsError, rmsError: Math.sqrt(sq / workCount) };
  }

  /** 标定：调用引擎无关的二分标定，以 GPU 实测传递为准反解 LUT */
  async calibrateInk(mp: ModelParams, angleDeg: number): Promise<MeasuredInk> {
    const out = await calibrateWithMeasure(mp, angleDeg, (m, a, lut) => this.measureRamp(m, a, lut));
    return { inkId: '', ...out };
  }

  // ---------- 整页打样 ----------
  async proof(input: ProofInput): Promise<ProofOutput> {
    const t0 = performance.now();
    const { widthPx: w, heightPx: h } = input;
    const perSepMs: number[] = [];
    const covBuffers: { inkId: string; buffer: GPUBuffer }[] = [];
    const channelImages: ChannelImage[] = [];

    for (const src of input.sources) {
      const ts = performance.now();
      const mp = input.models.get(src.inkId)!;
      const lut = input.luts.get(src.inkId);
      const angle = this.angleFor(input, src.inkId);
      const cov = this.runHalftone(w, h, input.dpi, mp, angle, !!lut, lut, src.source, null);
      perSepMs.push(performance.now() - ts);
      covBuffers.push({ inkId: src.inkId, buffer: cov });
      channelImages.push({ inkId: src.inkId, bitmap: await this.coverageToBitmap(cov, w, h) });
    }

    const tc = performance.now();
    const outTex = this.device.createTexture({
      size: [w, h],
      format: 'rgba8unorm',
      usage:
        GPUTextureUsage.STORAGE_BINDING |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.TEXTURE_BINDING,
    });
    this.runComposite(input, covBuffers, outTex);
    const composite = await this.textureToBitmap(outTex, w, h);
    const compositeMs = performance.now() - tc;
    outTex.destroy();
    covBuffers.forEach((c) => c.buffer.destroy());
    return {
      composite,
      channels: channelImages,
      timing: { perSepMs, compositeMs, totalMs: performance.now() - t0 },
    };
  }

  private angleFor(input: ProofInput, inkId: string): number {
    return input.angles.get(inkId) ?? 0;
  }

  private runComposite(input: ProofInput, covs: { inkId: string; buffer: GPUBuffer }[], outTex: GPUTexture): void {
    const compBuf = this.device.createBuffer({
      size: COMP_SIZE,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const arr = new Float32Array(COMP_SIZE / 4);
    arr.set([
      input.widthPx,
      input.heightPx,
      covs.length,
      input.trapPx,
      input.metallic,
      covs[0] ? input.models.get(covs[0].inkId)!.opticalGain : 0,
      covs[0] ? input.models.get(covs[0].inkId)!.nFactor : 2,
      0,
      input.substrateBase[0],
      input.substrateBase[1],
      input.substrateBase[2],
      1,
    ], 0);
    const inkLayers: CompInk[] = covs.map((c) => {
      const ink = input.inks.find((i) => i.id === c.inkId)!;
      const off = input.offsetsPx.get(c.inkId) ?? [0, 0];
      return { color: [...ink.color, ink.opacity], offset: off };
    });
    inkLayers.forEach((layer, i) => {
      const base = COMP_HEADER_FLOATS + i * COMP_INK_FLOATS;
      arr.set(layer.color, base);
      arr.set([layer.offset[0], layer.offset[1]], base + 4);
    });
    this.device.queue.writeBuffer(compBuf, 0, arr);

    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: compBuf } },
      { binding: 1, resource: outTex.createView() },
    ];
    covs.forEach((c, i) => entries.push({ binding: 2 + i, resource: { buffer: c.buffer } }));
    // 按实际色版数构建/缓存管线，确保 WGSL 声明的 cov 绑定数与实际绑定一致
    let pipeline = this.compositePipelines.get(covs.length);
    if (!pipeline) {
      const module = this.device.createShaderModule({
        code: buildCompositeShader({ canvasFormat: 'rgba8unorm', maxSeparations: covs.length }),
      });
      pipeline = this.device.createComputePipeline({
        layout: 'auto',
        compute: { module, entryPoint: 'main' },
      });
      this.compositePipelines.set(covs.length, pipeline);
    }
    const bg = this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(input.widthPx / 8), Math.ceil(input.heightPx / 8));
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  private async coverageToBitmap(cov: GPUBuffer, w: number, h: number): Promise<ImageBitmap> {
    const size = align16(w * h) * 4;
    const read = this.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(cov, 0, read, 0, size);
    this.device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const f32 = new Float32Array(read.getMappedRange().slice(0, w * h * 4));
    read.unmap();
    const img = new ImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const v = Math.round(Math.min(1, f32[i]) * 255);
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    return createImageBitmap(img);
  }

  private async textureToBitmap(tex: GPUTexture, w: number, h: number): Promise<ImageBitmap> {
    // copyTextureToBuffer 要求 bytesPerRow 是 256 的倍数
    const bpr = Math.ceil((w * 4) / 256) * 256;
    const buf = this.device.createBuffer({
      size: bpr * h,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr, rowsPerImage: h }, [w, h]);
    this.device.queue.submit([encoder.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const raw = new Uint8ClampedArray(buf.getMappedRange().slice(0));
    buf.unmap();
    const img = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
      img.data.set(raw.subarray(y * bpr, y * bpr + w * 4), y * w * 4);
    }
    return createImageBitmap(img);
  }

  // ---------- 微视网点切片 ----------
  async microView(
    mp: ModelParams,
    angleDeg: number,
    lut: number[] | undefined,
    targetArea: number,
    cellsAcross: number,
  ): Promise<ImageBitmap> {
    const dpi = 2400;
    const px = Math.round((cellsAcross * dpi) / mp.lpi);
    const size = Math.min(512, px);
    // 用 ramp 流程渲染一块均匀目标面积的程序纹理区域：构造 1px 源并走普通 halftone
    const src = new ImageData(1, 1);
    src.data[0] = Math.round(targetArea * 255);
    src.data[1] = Math.round(targetArea * 255);
    src.data[2] = Math.round(targetArea * 255);
    src.data[3] = 255;
    const bmp = await createImageBitmap(src);
    const scaled = await createImageBitmap(bmp, { resizeWidth: size, resizeHeight: size, resizeQuality: 'pixelated' });
    const cov = this.runHalftone(size, size, dpi, mp, angleDeg, !!lut, lut, scaled, null);
    const out = await this.coverageToBitmap(cov, size, size);
    cov.destroy();
    return out;
  }

  /** 用 TS 模型推算的理论传递值（页面曲线对照用） */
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
