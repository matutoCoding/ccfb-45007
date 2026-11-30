// WGSL 着色器集合。transfer 系列函数与 src/webgpu/model.ts 严格镜像对应。
// 设计要点：
//  - halftone 着色器输出“物理网点覆盖率”（含晕圈软边），TVI 由回读均值 + 同一光学公式得到
//  - 补偿 LUT 以 uniform 数组传入，ramp 模式无输入纹理、按程序生成梯尺
//  - composite 着色器做多色叠印、套准偏移、陷印、承印物光学

export interface ShaderOptions {
  canvasFormat: GPUTextureFormat;
  maxSeparations: number;
}

export function buildShaderLibrary(): string {
  return /* wgsl */ `
fn clamp01(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }

fn sstep(e0: f32, e1: f32, x: f32) -> f32 {
  let t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3.0 - 2.0 * t);
}

// ===== 与 model.ts 镜像：机械传递（含 parabola 扩大项 + 深色桥连糊版）=====
fn mechanicalTransfer(a: f32, mechGain: f32) -> f32 {
  if (a <= 0.0) { return 0.0; }
  if (a >= 1.0) { return 1.0; }
  let parabola = 4.0 * a * (1.0 - a);
  var aPhys = a + mechGain * parabola;
  let bridge = sstep(0.93, 0.995, aPhys);
  aPhys = aPhys + (1.0 - aPhys) * bridge;
  return clamp01(aPhys);
}

// ===== 与 model.ts 镜像：Yule-Nielsen 光学网点增大 =====
fn opticalTransfer(aPhys: f32, opticalGain: f32, nFactor: f32) -> f32 {
  if (aPhys <= 0.0) { return 0.0; }
  if (aPhys >= 1.0) { return 1.0; }
  let aYN = 1.0 - pow(1.0 - aPhys, nFactor);
  return clamp01(aPhys + opticalGain * (aYN - aPhys));
}

// 网点边界半径（面积→半径），三种形状，与 model.ts dotRadiusFraction 一致
fn dotRadiusFraction(area: f32, shape: u32) -> f32 {
  let a = clamp01(area);
  if (shape == 1u) { return sqrt(a); }              // square：metric = 2*max(|x|,|y|)
  if (shape == 2u) { return sqrt(a * 0.5); }        // diamond：metric = |x|+|y|
  return 2.0 * sqrt(a / 3.14159265);                // round：metric = 2*length
}

// 单元格内归一化距离度量
fn cellMetric(fx: f32, fy: f32, shape: u32) -> f32 {
  if (shape == 1u) { return 2.0 * max(abs(fx), abs(fy)); }
  if (shape == 2u) { return abs(fx) + abs(fy); }
  return 2.0 * length(vec2<f32>(fx, fy));
}

fn hash2i(ix: i32, iy: i32) -> f32 {
  var h = bitcast<u32>(ix) * 374761393u + bitcast<u32>(iy) * 668265263u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h = h ^ (h >> 16u);
  return f32(h) / 4294967295.0;
}

// 所有标量统一 f32（宿主用 Float32Array 写入，避免 u32/f32 位模式错配），
// 需要整数语义（像素坐标、整除分块）的字段在使用处 u32() 转换。
struct Params {
  width: f32,
  height: f32,
  dpi: f32,
  lpi: f32,
  angleCos: f32,
  angleSin: f32,
  mechGain: f32,
  edgeFrac: f32,        // 晕圈宽度（单元格比例）= edgeSpreadUm * lpi / 25400
  opticalGain: f32,
  nFactor: f32,
  fmSpotFrac: f32,
  mode: f32,            // 0=AM 1=FM
  shape: f32,
  useLut: f32,
  rampMode: f32,
  levels: f32,
  patchW: f32,
  _pad0: f32,
  lut: array<f32, 256>,
};
`;
}

/** 加网+油墨转移计算着色器（打样与灰梯尺共用） */
export function buildHalftoneShader(): string {
  return (
    buildShaderLibrary() +
    /* wgsl */ `
@group(0) @binding(0) var<storage, read> P: Params;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> outCov: array<f32>;

fn sourceTarget(gid: vec2<u32>) -> f32 {
  if (P.rampMode > 0.5) {
    let patchIdx = min(u32(f32(gid.x) / P.patchW), u32(P.levels) - 1u);
    return f32(patchIdx) / (P.levels - 1.0);
  }
  // 源稿分辨率与输出分辨率不同，按比例缩放采样（OOB 会返回 0，必须 clamp）
  var dims = textureDimensions(srcTex);
  var sx = clamp(i32((f32(gid.x) + 0.5) * f32(dims.x) / P.width), 0i, i32(dims.x) - 1);
  var sy = clamp(i32((f32(gid.y) + 0.5) * f32(dims.y) / P.height), 0i, i32(dims.y) - 1);
  var px = textureLoad(srcTex, vec2<i32>(sx, sy), 0);
  return px.r;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u32(P.width);
  let H = u32(P.height);
  if (gid.x >= W || gid.y >= H) { return; }
  let idx = gid.y * W + gid.x;
  var t = sourceTarget(gid.xy);

  // 补偿曲线：目标面积 → 印版雕刻面积
  if (P.useLut > 0.5) {
    let lutIdx = u32(clamp(round(t * 255.0), 0.0, 255.0));
    t = P.lut[lutIdx];
  }
  if (t <= 0.00001) {
    outCov[idx] = 0.0;
    return;
  }

  // 旋转到加网坐标系（英寸 → 网格单元）
  let px = (f32(gid.x) + 0.5) / P.dpi;
  let py = (f32(gid.y) + 0.5) / P.dpi;
  let rx = px * P.angleCos - py * P.angleSin;
  let ry = px * P.angleSin + py * P.angleCos;
  let gx = rx * P.lpi;
  let gy = ry * P.lpi;
  let ix = i32(floor(gx));
  let iy = i32(floor(gy));
  let fx = fract(gx) - 0.5;
  let fy = fract(gy) - 0.5;
  let m = cellMetric(fx, fy, u32(P.shape));

  var coreArea: f32;
  if (P.mode > 0.5) {
    // FM：每格随机阈值二值化，网点物理尺寸随扩大量生长，均值仍等于机械传递面积
    let h = hash2i(ix, iy);
    if (h >= t) {
      outCov[idx] = 0.0;
      return;
    }
    let mech = mechanicalTransfer(t, P.mechGain);
    coreArea = min(1.0, mech / max(t, 0.001));
  } else {
    // AM：印版网点 → 印刷后核心网点面积
    coreArea = mechanicalTransfer(t, P.mechGain);
  }

  let r1 = dotRadiusFraction(coreArea, u32(P.shape));
  let r2 = r1 + P.edgeFrac;
  var c: f32;
  if (m <= r1) {
    c = 1.0;
  } else if (m < r2) {
    // 边缘晕开：smoothstep 软边，放大可见墨晕
    let k = (m - r1) / max(r2 - r1, 1e-5);
    c = 1.0 - sstep(0.0, 1.0, k);
  } else {
    c = 0.0;
  }
  outCov[idx] = c;
}
`
  );
}

/** 分区求和：把梯尺每个 patch 的覆盖率定点累加（i32 原子）。尺寸由宿主注入常量，避免 storage 结构体读取差异 */
export function buildReduceShader(dims: { width: number; height: number; levels: number; patchW: number }): string {
  return /* wgsl */ `
@group(0) @binding(0) var<storage, read> cov: array<f32>;
@group(0) @binding(1) var<storage, read_write> sums: array<atomic<i32>>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= ${dims.width}u || gid.y >= ${dims.height}u) { return; }
  let patchIdx = min(gid.x / ${dims.patchW}u, ${dims.levels}u - 1u);
  let fixed = i32(cov[gid.y * ${dims.width}u + gid.x] * 4096.0 + 0.5);
  atomicAdd(&sums[patchIdx], fixed);
}
`;
}

interface CompositeShaderOpts {
  canvasFormat: GPUTextureFormat;
  maxSeparations: number;
}

/** 多色叠印合成：套准偏移、陷印、承印物底色与反光、专色不透明度 */
export function buildCompositeShader(opts: CompositeShaderOpts): string {
  const n = opts.maxSeparations;
  const covBindings = Array.from({ length: n }, (_, i) =>
    i === 0
      ? `@group(0) @binding(2) var<storage, read> cov0: array<f32>;`
      : `@group(0) @binding(${2 + i}) var<storage, read> cov${i}: array<f32>;`,
  ).join('\n');
  const covSelect = Array.from(
    { length: n },
    (_, i) => `  if (s < ${i + 1}u) { c = cov${i}[idx]; }`,
  ).join('\n');

  return (
    buildShaderLibrary() +
    /* wgsl */ `
struct InkLayer {
  color: vec4<f32>,   // rgb 油墨反射率，a = 不透明度（offset 0，16B）
  offset: vec2<f32>,  // 套准偏差（像素）（offset 16，8B；storage 下结构体按 16 对齐，stride=32）
};
struct CompParams {
  width: f32,
  height: f32,
  sepCount: f32,
  trapPx: f32,
  metallic: f32,
  opticalGain: f32,
  nFactor: f32,
  baseColor: vec4<f32>,
  inks: array<InkLayer, ${n}>,
};
@group(0) @binding(0) var<storage, read> CP: CompParams;
@group(0) @binding(1) var outTex: texture_storage_2d<${opts.canvasFormat}, write>;
${covBindings}

fn optical(c: f32) -> f32 {
  if (c <= 0.0) { return 0.0; }
  if (c >= 1.0) { return 1.0; }
  let aYN = 1.0 - pow(1.0 - c, CP.nFactor);
  return clamp(c + CP.opticalGain * (aYN - c), 0.0, 1.0);
}

fn readCov(s: u32, x: i32, y: i32) -> f32 {
  let W = u32(CP.width);
  let H = u32(CP.height);
  let cx = clamp(x, 0i, i32(W) - 1);
  let cy = clamp(y, 0i, i32(H) - 1);
  let idx = u32(cy) * W + u32(cx);
  var c = 0.0;
${covSelect}
  return c;
}

// 3×3 邻域膨胀（陷印），半径取 trapPx 的整数部分
fn dilated(s: u32, x: i32, y: i32, r: i32) -> f32 {
  var m = 0.0;
  for (var dy = -r; dy <= r; dy = dy + 1) {
    for (var dx = -r; dx <= r; dx = dx + 1) {
      m = max(m, readCov(s, x + dx, y + dy));
    }
  }
  return m;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = u32(CP.width);
  let H = u32(CP.height);
  if (gid.x >= W || gid.y >= H) { return; }
  let x = i32(gid.x);
  let y = i32(gid.y);

  // 承印物反射率（镀铝膜加竖向镜面高光）
  var R = CP.baseColor.rgb;
  let sheen = CP.metallic * 0.22 * (1.0 - sstep(0.15, 0.95, f32(gid.y) / CP.height));
  R = R + vec3<f32>(sheen);

  var alpha = 1.0;
  let trapR = i32(round(CP.trapPx));
  let sepCount = u32(CP.sepCount + 0.5);

  for (var s = 0u; s < sepCount; s = s + 1u) {
    let ink = CP.inks[s];
    let ox = x + i32(round(ink.offset.x));
    let oy = y + i32(round(ink.offset.y));
    var c = readCov(s, ox, oy);
    // 陷印：当前色版与下一色邻接处，用前一色膨胀补边
    if (trapR > 0 && s > 0u && c > 0.01) {
      c = max(c, dilated(s - 1u, ox, oy, trapR) * 0.85);
    }
    let ce = optical(c) * ink.color.a;
    // 叠印：反射率逐层相乘（Neugebauer 简化模型）
    R = R * (1.0 - ce + ce * ink.color.rgb);
    alpha = max(alpha, ce);
  }

  // 透明膜：按总着墨量给 alpha，便于棋盘格背景观察
  textureStore(outTex, vec2<i32>(x, y), vec4<f32>(clamp(R, vec3<f32>(0.0), vec3<f32>(1.0)), alpha));
}
`
  );
}
