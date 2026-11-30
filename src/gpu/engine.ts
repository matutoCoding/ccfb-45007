/**
 * WebGPU 打样引擎
 *
 * 负责：设备初始化、网点阈值表/LUT 上传、板数组纹理、整页打样、灰梯尺量测、
 * 视口渲染与像素回读。全部工艺计算在 WGSL 中完成；JS 侧只做参数打包与调度。
 *
 * 缓冲布局（与 wgsl.ts 的 struct 一一对应）：
 *   Globals  128 B / 32 f32
 *   Channel  112 B / 28 f32  × 8
 *   阈值表   257 f32 × 8
 *   LUT      256 f32 × 8
 */
import type {
  AniloxSpec,
  ChannelConfig,
  PlateSpec,
  PressSpec,
  SubstrateSpec,
  TrapSpec,
} from '../model/types';
import { PROOF_WGSL } from './wgsl';
import { buildToneTable, cellSizeMm, softEdges } from './tone';
import { computeEdgeGrowthMm, featureSizeMm } from '../sim/physics';
import { clamp, srgbToLinear } from '../lib/math';

export const MAX_CHANNELS = 8;

const GLOBALS_F32 = 32; // 128 bytes
const CHANNEL_F32 = 28; // 112 bytes
const THRESH_BYTES = MAX_CHANNELS * 257 * 4;
const LUT_BYTES = MAX_CHANNELS * 256 * 4;
const CAL_SLOTS = 256;
/** 覆盖率定点标尺：单样本量化误差 1/4096 ≈ 0.0002 */
const CAL_SCALE = 4096;

export interface PlateUpload {
  id: string;
  width: number;
  height: number;
  /** 灰度版位 0..255 */
  data: Uint8Array;
}

export interface ProofView {
  originXmm: number;
  originYmm: number;
  widthMm: number;
  heightMm: number;
  pageWmm: number;
  pageHmm: number;
  pxW: number;
  pxH: number;
}

export interface ProofChannelInput {
  ch: ChannelConfig;
  gmax: number;
  optical: number;
  texIndex: number;
  lut: number[] | null;
}

export interface FrameOptions {
  substrate: SubstrateSpec;
  press: PressSpec;
  trap: TrapSpec;
  groundColor: [number, number, number];
  backlight: number;
  view: ProofView;
  /** >=0 时只渲染该色版（单版视图） */
  singleChannel?: number;
}

/** f32 → f16 位模式（用于 r16float 上传） */
export function f32ToF16(val: number): number {
  const x = F32.scratch[0] = val, _ = 0;
  void _;
  const xb = I32.scratch[0];
  const sign = (xb >>> 16) & 0x8000;
  const exp = (xb >>> 23) & 0xff;
  let mant = xb & 0x7fffff;
  void x;
  if (exp === 255) return sign | 0x7c00 | (mant ? 0x200 : 0);
  const e = exp - 127 + 15;
  if (e >= 31) return sign | 0x7c00;
  if (e <= 0) {
    if (e < -10) return sign;
    mant = (mant | 0x800000) >>> (1 - e);
    return sign | (mant >>> 13);
  }
  return sign | (e << 10) | (mant >>> 13);
}

const F32 = { scratch: new Float32Array(1) };
const I32 = { scratch: new Int32Array(F32.scratch.buffer) };

/** 0..255 灰度 → f16 的查表（避免每像素分配 buffer） */
export const F16_LUT: Uint16Array = (() => {
  const lut = new Uint16Array(256);
  for (let i = 0; i < 256; i++) lut[i] = f32ToF16(i / 255);
  return lut;
})();

export class FlexoEngine {
  readonly device: GPUDevice;
  readonly adapter: GPUAdapter;
  readonly format: GPUTextureFormat;
  infoText = 'GPU';

  private proofPipe!: GPUComputePipeline;
  private calPipe!: GPUComputePipeline;
  private blitPipe!: GPURenderPipeline;

  private globalsBuf!: GPUBuffer;
  private chanBuf!: GPUBuffer;
  private threshBuf!: GPUBuffer;
  private lutBuf!: GPUBuffer;
  private calBuf!: GPUBuffer;
  private toneBuf!: GPUBuffer;
  private sampler!: GPUSampler;

  private plateTex: GPUTexture | null = null;
  plateSize = { w: 1, h: 1 };
  plateCount = 0;
  profilePlates = 0;

  private g = new Float32Array(GLOBALS_F32);
  private chan = new Float32Array(CHANNEL_F32 * MAX_CHANNELS);
  private thresh = new Float32Array(MAX_CHANNELS * 257);
  private lut = new Float32Array(MAX_CHANNELS * 256);

  /** 每个画布独立的 GPUCanvasContext（主视口 + 放大镜可并存） */
  private contexts = new WeakMap<HTMLCanvasElement, GPUCanvasContext>();
  private viewTex: GPUTexture | null = null;
  private viewTexSize = { w: 0, h: 0 };

  private constructor(device: GPUDevice, adapter: GPUAdapter) {
    this.device = device;
    this.adapter = adapter;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.initResources();
    this.initPipelines();
    void device.lost.then(() => this.onLost?.());
  }

  static async create(): Promise<FlexoEngine | null> {
    if (!navigator.gpu) return null;
    let adapter: GPUAdapter | null = null;
    try {
      adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    } catch {
      return null;
    }
    if (!adapter) return null;
    let device: GPUDevice;
    try {
      device = await adapter.requestDevice();
    } catch {
      return null;
    }
    const eng = new FlexoEngine(device, adapter);
    const a = adapter as unknown as {
      info?: { vendor?: string; architecture?: string; description?: string };
    };
    const vendor = a.info?.vendor ?? '';
    const arch = a.info?.architecture ?? '';
    eng.infoText = vendor ? `${vendor}${arch ? ` · ${arch}` : ''}` : 'WebGPU';
    return eng;
  }

  onLost?: () => void;
  private lastCanvas: HTMLCanvasElement | null = null;

  attachCanvas(canvas: HTMLCanvasElement): void {
    if (this.contexts.has(canvas)) return;
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('无法获取 WebGPU 画布上下文');
    ctx.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });
    this.contexts.set(canvas, ctx);
  }

  /** 解除画布绑定（如放大镜关闭） */
  detachCanvas(canvas: HTMLCanvasElement): void {
    this.contexts.delete(canvas);
  }

  private initResources(): void {
    const d = this.device;
    const S = GPUBufferUsage;
    this.globalsBuf = d.createBuffer({ size: GLOBALS_F32 * 4, usage: S.UNIFORM | S.COPY_DST });
    this.chanBuf = d.createBuffer({
      size: CHANNEL_F32 * 4 * MAX_CHANNELS,
      usage: S.STORAGE | S.COPY_DST,
    });
    this.threshBuf = d.createBuffer({ size: THRESH_BYTES, usage: S.STORAGE | S.COPY_DST });
    this.lutBuf = d.createBuffer({ size: LUT_BYTES, usage: S.STORAGE | S.COPY_DST });
    this.calBuf = d.createBuffer({
      size: CAL_SLOTS * 4,
      usage: S.STORAGE | S.COPY_SRC | S.COPY_DST,
    });
    this.toneBuf = d.createBuffer({
      size: CAL_SLOTS * 4,
      usage: S.STORAGE | S.COPY_DST,
    });
    this.sampler = d.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.plateTex = d.createTexture({
      size: [1, 1, 1],
      format: 'r16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }

  private initPipelines(): void {
    const d = this.device;
    const module = d.createShaderModule({ code: PROOF_WGSL, label: 'flexo-sim' });

    const layout = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        {
          binding: 4,
          visibility: GPUShaderStage.COMPUTE,
          texture: { sampleType: 'float', viewDimension: '2d-array' },
        },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        {
          binding: 6,
          visibility: GPUShaderStage.COMPUTE,
          storageTexture: { access: 'write-only', format: 'rgba8unorm' },
        },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      ],
    });
    const pl = d.createPipelineLayout({ bindGroupLayouts: [layout] });
    this.proofPipe = d.createComputePipeline({
      layout: pl,
      compute: { module, entryPoint: 'proof_main' },
    });
    this.calPipe = d.createComputePipeline({
      layout: pl,
      compute: { module, entryPoint: 'cal_main' },
    });

    const blit = d.createShaderModule({
      code: /* wgsl */ `
        @group(0) @binding(0) var src: texture_2d<f32>;
        struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
        @vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
          var p = array<vec2f, 3>(vec2f(-1.0, -3.0), vec2f(-1.0, 1.0), vec2f(3.0, 1.0));
          var o: VOut;
          o.pos = vec4f(p[i], 0.0, 1.0);
          o.uv = p[i] * vec2f(0.5, -0.5) + vec2f(0.5, 0.5);
          return o;
        }
        @fragment fn fs(in: VOut) -> @location(0) vec4f {
          let dims = vec2i(textureDimensions(src));
          let d = clamp(vec2i(in.uv * vec2f(dims)), vec2i(0), dims - vec2i(1));
          return textureLoad(src, d, 0);
        }
      `,
    });
    this.blitPipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: { module: blit, entryPoint: 'vs' },
      fragment: { module: blit, entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list' },
    });
  }

  /* ---------------- 板纹理 ---------------- */

  setPlates(plates: PlateUpload[]): void {
    if (plates.length === 0) return;
    const w = plates[0].width;
    const h = plates[0].height;
    this.plateTex?.destroy();
    const tex = this.device.createTexture({
      size: [w, h, plates.length],
      format: 'r16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.plateTex = tex;
    this.plateSize = { w, h };
    this.plateCount = plates.length;

    const half = new Uint16Array(w * h);
    for (let c = 0; c < plates.length; c++) {
      const src = plates[c];
      this.profilePlates = performance.now();
      for (let i = 0; i < src.data.length; i++) half[i] = F16_LUT[src.data[i]];
      this.device.queue.writeTexture(
        { texture: tex, origin: { x: 0, y: 0, z: c } },
        half,
        { bytesPerRow: w * 2, rowsPerImage: h },
        [w, h, 1],
      );
    }
  }

  /* ---------------- 参数打包 ---------------- */

  private writeGlobals(): void {
    this.device.queue.writeBuffer(this.globalsBuf, 0, this.g);
  }

  private writeTables(): void {
    this.device.queue.writeBuffer(this.chanBuf, 0, this.chan);
    this.device.queue.writeBuffer(this.threshBuf, 0, this.thresh);
    this.device.queue.writeBuffer(this.lutBuf, 0, this.lut);
  }

  /**
   * 打包一帧所需的全部色版参数与全局设置。
   * 调用后需再调用 renderToCanvas / renderRegion / measureRamp。
   */
  setFrame(channels: ProofChannelInput[], opts: FrameOptions): void {
    const { view, substrate, press, trap } = opts;
    const g = this.g;
    const u32 = new Uint32Array(g.buffer);
    g.fill(0);

    u32[0] = view.pxW;
    u32[1] = view.pxH;
    u32[2] = Math.min(channels.length, MAX_CHANNELS);
    u32[3] = 0;
    g[4] = view.pxW / Math.max(0.0001, view.widthMm / 25.4);
    g[5] = view.originXmm;
    g[6] = view.originYmm;
    g[7] = view.widthMm;
    g[8] = view.heightMm;
    g[9] = view.pageWmm;
    g[10] = view.pageHmm;
    g[11] = substrate.gloss;
    u32[12] = substrateKindIndex(substrate.kind);
    g[13] = opts.backlight;
    u32[14] = 0;
    u32[15] = 0;
    u32[16] = 0;
    u32[17] = 0;
    u32[18] = 0;
    u32[19] = 0;
    u32[20] = 0;
    u32[21] = 0;
    g[18] = trap.enabled ? trap.widthMm : 0;
    g[19] = trap.mode === 'choke' ? 1 : 0;
    g[20] = trap.strength;
    g[22] = opts.singleChannel ?? -1;
    g[24] = srgbToLinear(substrate.baseColor.r);
    g[25] = srgbToLinear(substrate.baseColor.g);
    g[26] = srgbToLinear(substrate.baseColor.b);
    g[27] = 1;
    g[28] = srgbToLinear(opts.groundColor[0]);
    g[29] = srgbToLinear(opts.groundColor[1]);
    g[30] = srgbToLinear(opts.groundColor[2]);
    g[31] = 1;

    this.chan.fill(0);
    this.thresh.fill(0);
    this.lut.fill(0);

    for (let i = 0; i < Math.min(channels.length, MAX_CHANNELS); i++) {
      const p = channels[i];
      const ch = p.ch;
      const s = ch.screening;
      const o = i * CHANNEL_F32;
      const edges = softEdges(
        computeEdgeGrowthMm(ch.plate, ch.anilox, press, substrate),
        featureSizeMm(s),
      );
      const table = buildToneTable({
        kind: s.kind,
        shape: s.shape,
        ratio: s.ellipseRatio,
        deform: s.kind === 'fm' ? 0 : press.deform,
        wIn: edges.wIn,
        wOut: edges.wOut,
        fmGrainUm: s.fmGrainUm,
        grain: s.grain,
      });

      this.chan[o + 0] = ch.enabled ? 1 : 0;
      this.chan[o + 1] = ch.overprint ? 1 : 0;
      this.chan[o + 2] = clamp(ch.opacity, 0.2, 1.2);
      this.chan[o + 3] = inkDensity(ch.anilox, ch.plate);
      this.chan[o + 4] = s.lpi;
      this.chan[o + 5] = s.angleDeg;
      this.chan[o + 6] = shapeIndexLocal(s.shape);
      this.chan[o + 7] = s.ellipseRatio;
      this.chan[o + 8] = s.kind === 'fm' ? 0 : clamp(press.deform, 0, 0.6);
      this.chan[o + 9] = s.fmGrainUm;
      this.chan[o + 10] = s.grain;
      this.chan[o + 11] = table.sScale;
      this.chan[o + 12] = table.wIn;
      this.chan[o + 13] = table.wOut;
      this.chan[o + 14] = s.kind === 'am' ? 0 : s.kind === 'fm' ? 1 : 2;
      this.chan[o + 15] = ch.trapOn ? 1 : 0;
      this.chan[o + 16] = p.gmax;
      this.chan[o + 17] = p.optical;
      this.chan[o + 18] = ch.registration?.dx ?? 0;
      this.chan[o + 19] = ch.registration?.dy ?? 0;
      this.chan[o + 20] = srgbToLinear(ch.inkColor.r);
      this.chan[o + 21] = srgbToLinear(ch.inkColor.g);
      this.chan[o + 22] = srgbToLinear(ch.inkColor.b);
      this.chan[o + 23] = 1;
      this.chan[o + 24] = ch.useLut && p.lut ? 1 : 0;
      this.chan[o + 25] = p.texIndex;
      this.chan[o + 26] = 0;
      this.chan[o + 27] = 0;

      this.thresh.set(table.thresholds, i * 257);
      if (p.lut) {
        for (let k = 0; k < 256; k++) this.lut[i * 256 + k] = p.lut[k] ?? k / 255;
      }
    }

    this.writeGlobals();
    this.writeTables();
  }

  /**
   * 单独覆写一条色版的补偿 LUT（复核量测用）。
   * 不改动其它通道参数，只更新 LUT 缓冲与该通道的 useLut 标志。
   */
  setChannelLut(index: number, lut: number[] | null): void {
    if (index < 0 || index >= MAX_CHANNELS) return;
    const o = index * CHANNEL_F32;
    if (lut) {
      this.chan[o + 24] = 1;
      for (let k = 0; k < 256; k++) this.lut[index * 256 + k] = lut[k] ?? k / 255;
    } else {
      this.chan[o + 24] = 0;
    }
    this.device.queue.writeBuffer(this.chanBuf, 0, this.chan);
    this.device.queue.writeBuffer(this.lutBuf, 0, this.lut);
  }

  /* ---------------- 绑定与纹理 ---------------- */

  private makeBind(tex: GPUTexture): GPUBindGroup {
    return this.device.createBindGroup({
      layout: this.proofPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.globalsBuf } },
        { binding: 1, resource: { buffer: this.chanBuf } },
        { binding: 2, resource: { buffer: this.threshBuf } },
        { binding: 3, resource: { buffer: this.lutBuf } },
        { binding: 4, resource: this.plateTex!.createView({ dimension: '2d-array' }) },
        { binding: 5, resource: this.sampler },
        { binding: 6, resource: tex.createView() },
        { binding: 7, resource: { buffer: this.calBuf } },
        { binding: 8, resource: { buffer: this.toneBuf } },
      ],
    });
  }

  /** 渲染到指定画布（默认为最近一次 attach 的画布） */
  renderToCanvas(target?: HTMLCanvasElement): void {
    const canvas = target ?? this.lastCanvas;
    if (!canvas) return;
    this.attachCanvas(canvas);
    this.lastCanvas = canvas;
    const ctx = this.contexts.get(canvas);
    if (!ctx) return;
    const pxW = Math.max(1, canvas.width);
    const pxH = Math.max(1, canvas.height);

    if (!this.viewTex || this.viewTexSize.w !== pxW || this.viewTexSize.h !== pxH) {
      this.viewTex?.destroy();
      this.viewTex = this.device.createTexture({
        size: [pxW, pxH],
        format: 'rgba8unorm',
        usage:
          GPUTextureUsage.STORAGE_BINDING |
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_SRC,
      });
      this.viewTexSize = { w: pxW, h: pxH };
    }
    const tex = this.viewTex;

    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.proofPipe);
    pass.setBindGroup(0, this.makeBind(tex));
    pass.dispatchWorkgroups(Math.ceil(pxW / 8), Math.ceil(pxH / 8));
    pass.end();

    const bg = this.device.createBindGroup({
      layout: this.blitPipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: tex.createView() }],
    });
    const rp = enc.beginRenderPass({
      colorAttachments: [
        {
          view: ctx.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0.07, g: 0.075, b: 0.085, a: 1 },
        },
      ],
    });
    rp.setPipeline(this.blitPipe);
    rp.setBindGroup(0, bg);
    rp.draw(3);
    rp.end();
    this.device.queue.submit([enc.finish()]);
  }

  /* ---------------- 灰梯尺量测 ---------------- */

  /**
   * 渲染灰梯尺并量测每级印出面积。
   *
   * 每个 patch 覆盖 >=24 个网点单元（调幅）或 >=96 个颗粒（调频），并在
   * 每个单元内做 S 层分层子采样，覆盖率以定点数原子累加 —— 量测精度与
   * 最终渲染 dpi 解耦。
   */
  async measureRamp(
    channelIndex: number,
    tones: number[],
    useLut: boolean,
    channel: ChannelConfig,
  ): Promise<number[]> {
    const steps = Math.min(tones.length, CAL_SLOTS);
    const cell = cellSizeMm(channel.screening.lpi);
    const grain = Math.max(0.006, channel.screening.fmGrainUm / 1000);
    const spanMm = clamp(
      Math.max(cell * 24, channel.screening.kind === 'am' ? 0 : grain * 128),
      2.5,
      12,
    );
    const S = 320;
    const dpi = (S / spanMm) * 25.4;

    const tex = this.device.createTexture({
      size: [1, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });

    const toneArr = new Float32Array(CAL_SLOTS);
    for (let i = 0; i < steps; i++) toneArr[i] = tones[i];
    this.device.queue.writeBuffer(this.toneBuf, 0, toneArr);

    const g = this.g;
    const u32 = new Uint32Array(g.buffer);
    u32[0] = steps * S;
    u32[1] = S;
    u32[2] = Math.max(1, this.plateCount || channelIndex + 1);
    u32[3] = 1;
    g[4] = dpi;
    u32[14] = steps;
    u32[15] = S;
    u32[16] = channelIndex;
    u32[17] = useLut ? 1 : 0;
    g[18] = 0;
    g[19] = 0;
    g[20] = 0;
    this.writeGlobals();

    const enc = this.device.createCommandEncoder();
    enc.clearBuffer(this.calBuf, 0, CAL_SLOTS * 4);
    const pass = enc.beginComputePass();
    pass.setPipeline(this.calPipe);
    pass.setBindGroup(0, this.makeBind(tex));
    pass.dispatchWorkgroups(Math.ceil((steps * S) / 8), Math.ceil(S / 8));
    pass.end();

    const readBuf = this.device.createBuffer({
      size: CAL_SLOTS * 4,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    enc.copyBufferToBuffer(this.calBuf, 0, readBuf, 0, CAL_SLOTS * 4);
    this.device.queue.submit([enc.finish()]);

    await readBuf.mapAsync(GPUMapMode.READ);
    const sums = new Uint32Array(readBuf.getMappedRange().slice(0));
    readBuf.unmap();
    readBuf.destroy();
    tex.destroy();

    const out: number[] = [];
    for (let i = 0; i < steps; i++) out.push(sums[i] / (S * S * CAL_SCALE));
    return out;
  }

  /* ---------------- 整页渲染与回读 ---------------- */

  /** 渲染任意区域到离屏并回读 RGBA（用于签样大图与指标核验） */
  async renderRegion(
    region: { originXmm: number; originYmm: number; widthMm: number; heightMm: number },
    page: { wMm: number; hMm: number },
    pxW: number,
    pxH: number,
  ): Promise<{ data: Uint8ClampedArray; ms: number }> {
    const t0 = performance.now();
    const g = this.g;
    const u32 = new Uint32Array(g.buffer);
    u32[0] = pxW;
    u32[1] = pxH;
    u32[3] = 0;
    g[4] = pxW / Math.max(0.0001, region.widthMm / 25.4);
    g[5] = region.originXmm;
    g[6] = region.originYmm;
    g[7] = region.widthMm;
    g[8] = region.heightMm;
    g[9] = page.wMm;
    g[10] = page.hMm;
    this.writeGlobals();

    const tex = this.device.createTexture({
      size: [pxW, pxH],
      format: 'rgba8unorm',
      usage:
        GPUTextureUsage.STORAGE_BINDING |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC,
    });
    const bytesPerRow = Math.ceil((pxW * 4) / 256) * 256;
    const readBuf = this.device.createBuffer({
      size: bytesPerRow * pxH,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.proofPipe);
    pass.setBindGroup(0, this.makeBind(tex));
    pass.dispatchWorkgroups(Math.ceil(pxW / 8), Math.ceil(pxH / 8));
    pass.end();
    enc.copyTextureToBuffer(
      { texture: tex },
      { buffer: readBuf, bytesPerRow, rowsPerImage: pxH },
      [pxW, pxH, 1],
    );
    this.device.queue.submit([enc.finish()]);

    await readBuf.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(readBuf.getMappedRange());
    const img = new ImageData(pxW, pxH);
    for (let y = 0; y < pxH; y++) {
      const off = y * bytesPerRow;
      img.data.set(src.subarray(off, off + pxW * 4), y * pxW * 4);
    }
    readBuf.unmap();
    readBuf.destroy();
    tex.destroy();
    return { data: img.data, ms: performance.now() - t0 };
  }

  destroy(): void {
    this.plateTex?.destroy();
    this.viewTex?.destroy();
    this.device.destroy();
  }
}

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function substrateKindIndex(k: SubstrateSpec['kind']): number {
  switch (k) {
    case 'clear-film':
      return 1;
    case 'metallized':
      return 2;
    case 'paper':
      return 3;
    default:
      return 0;
  }
}

function shapeIndexLocal(s: ChannelConfig['screening']['shape']): number {
  const order = ['round', 'ellipse', 'square', 'diamond', 'line'];
  const i = order.indexOf(s);
  return i < 0 ? 0 : i;
}

function inkDensity(a: AniloxSpec, p: PlateSpec): number {
  const vol = clamp(a.volumeCm3m2, 0.8, 9) / 3.2;
  const transfer = 0.86 + 0.14 * clamp((p.hardnessShoreA - 40) / 40, 0, 1);
  return clamp(Math.pow(vol, 0.45) * transfer, 0.6, 1.3);
}
