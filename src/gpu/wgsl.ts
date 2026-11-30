/**
 * 柔版打样 WGSL
 *
 * 两个 entry point：
 *   proof_main —— 整页打样，写入 rgba8unorm storage texture
 *   cal_main   —— 灰梯尺量测：把渲染出的覆盖率原子累加进 patch 缓冲
 *
 * 网点面积精确性由 CPU 预计算的阈值表保证：每个阈值对目标面积反解，
 * 使平均覆盖率 E(t) 精确等于该面积（软边参与反解）。因此：
 *   · 补偿 LUT 的收敛不受渲染伪影干扰（这是 2% 的前提）；
 *   · 放大后再看，网点面积不变，但边缘晕开随 δ 变宽。
 *
 * 物理扩大在前向模型里完成（gmax 机械 + optical 光学），shader 只渲染
 * 印出面积。几何全程在 mm 空间，与 DPI/缩放无关。
 */
export const PROOF_WGSL = /* wgsl */ `
const PI: f32 = 3.14159265358979;
const MAX_CH: u32 = 8u;

/* ---- Globals: 144 bytes, 16-byte aligned ---- */
struct Globals {
  size: vec2u,        // 0
  nChannels: u32,     // 8
  mode: u32,          // 12
  dpi: f32,           // 16
  originXmm: f32,     // 20
  originYmm: f32,     // 24
  viewWmm: f32,       // 28
  viewHmm: f32,       // 32
  pageWmm: f32,       // 36
  pageHmm: f32,       // 40
  gloss: f32,         // 44
  substrateKind: u32, // 48
  backlight: f32,     // 52
  rampSteps: u32,     // 56
  patchPx: u32,       // 60
  calChannel: u32,    // 64
  calUseLut: u32,     // 68
  trapWidthMm: f32,   // 72
  trapMode: f32,      // 76
  trapStrength: f32,  // 80
  calTones: f32,      // 84
  singleChannel: f32, // 88
  padB: f32,          // 92
  baseColor: vec4f,   // 96
  groundColor: vec4f, // 112
};                    // 128

/* ---- Channel: 112 bytes ---- */
struct Channel {
  enabled: f32, overprint: f32, opacity: f32, inkDensity: f32,  // 0
  lpi: f32, angleDeg: f32, shape: f32, ellipseRatio: f32,       // 16
  deform: f32, fmGrainUm: f32, grain: f32, sScale: f32,         // 32
  wIn: f32, wOut: f32, screenKind: f32, trapOn: f32,            // 48
  gmax: f32, optical: f32, regDx: f32, regDy: f32,              // 64
  ink: vec4f,                                                   // 80
  useLut: f32, texIndex: f32, fPad0: f32, fPad1: f32,          // 96
};                                                              // 112

@group(0) @binding(0) var<uniform> G: Globals;
@group(0) @binding(1) var<storage, read> chan: array<Channel, 8>;
@group(0) @binding(2) var<storage, read> thresh: array<f32>;
@group(0) @binding(3) var<storage, read> lut: array<f32>;
@group(0) @binding(4) var plateTex: texture_2d_array<f32>;
@group(0) @binding(5) var plateSamp: sampler;
@group(0) @binding(6) var outTex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(7) var<storage, read_write> calBuf: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read> calToneArr: array<f32>;

/* ---------------- 工具 ---------------- */

fn hash21(p0: vec2f) -> f32 {
  var p3 = fract(vec3f(p0.x, p0.y, p0.x) * 0.1031);
  p3 = p3 + dot(p3, vec3f(p3.y, p3.z, p3.x) + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn spotRaw(shape: i32, uv: vec2f, ratio: f32) -> f32 {
  let ax = abs(uv.x);
  let ay = abs(uv.y);
  switch shape {
    case 1: {
      let k = clamp(ratio, 0.35, 2.8);
      return 4.0 * (uv.x * uv.x * k + uv.y * uv.y / k) / (k + 1.0 / k);
    }
    case 2: { return 2.0 * max(ax, ay); }
    case 3: { return ax + ay; }
    case 4: { return 2.0 * ay; }
    default: { return 2.0 * (uv.x * uv.x + uv.y * uv.y); }
  }
}

fn threshAt(area: f32, ch: u32) -> f32 {
  let x = clamp(area, 0.0, 1.0) * 256.0;
  var i0 = u32(clamp(floor(x), 0.0, 255.0));
  let f = clamp(x - floor(x), 0.0, 1.0);
  let base = ch * 257u;
  let i1 = min(i0 + 1u, 256u);
  return mix(thresh[base + i0], thresh[base + i1], f);
}

fn lutAt(t: f32, ch: u32) -> f32 {
  let x = clamp(t, 0.0, 1.0) * 255.0;
  var i0 = u32(clamp(floor(x), 0.0, 254.0));
  let f = clamp(x - floor(x), 0.0, 1.0);
  let base = ch * 256u;
  let i1 = min(i0 + 1u, 255u);
  return mix(lut[base + i0], lut[base + i1], f);
}

/** 前向响应：版上网点面积 → 印出面积（与 TS forwardTone 同构） */
fn forwardTone(a: f32, gmax: f32, optical: f32) -> f32 {
  let x = clamp(a, 0.0, 1.0);
  let mech = x + gmax * 4.0 * x * (1.0 - x);
  return clamp(mech + optical * 4.0 * mech * (1.0 - mech), 0.0, 1.0);
}

fn softCov(t: f32, s: f32, wIn: f32, wOut: f32) -> f32 {
  return 1.0 - smoothstep(t - wOut, t + wIn, s);
}

fn fmField(pmm: vec2f, g: f32) -> f32 {
  let n0 = hash21(pmm / g);
  let n1 = hash21(pmm / (g * 2.6) + vec2f(17.3, 9.1));
  return clamp(n0 * 0.72 + n1 * 0.28, 0.0, 1.0);
}

/* ---------------- 单点覆盖率 ---------------- */

fn sampleCover(c: Channel, pmm: vec2f, t: f32) -> f32 {
  let cell = 25.4 / max(c.lpi, 20.0);
  let rad = c.angleDeg * PI / 180.0;
  let cs = cos(rad);
  let sn = sin(rad);
  let d2 = c.deform * 0.5;
  let sh = i32(c.shape);

  let x0 = pmm.x * cs + pmm.y * sn;
  let y0 = -pmm.x * sn + pmm.y * cs;
  let u = fract(x0 / cell) - 0.5;
  let v = fract(y0 / cell) - 0.5;
  let s = spotRaw(sh, vec2f(u * (1.0 + d2), v * (1.0 - d2 * 0.5)), c.ellipseRatio) / max(c.sScale, 1e-6);
  let amCov = softCov(t, s, c.wIn, c.wOut);

  if (c.screenKind < 0.5) { return amCov; }

  let g = max(0.006, c.fmGrainUm * 0.001);
  let fmCov = softCov(t, fmField(pmm, g), c.wIn, c.wOut);
  if (c.screenKind < 1.5) { return fmCov; }
  return mix(amCov, fmCov, clamp(c.grain, 0.0, 1.0));
}

/**
 * 渲染覆盖率。低于网点分辨能力时退回平均墨量（物理上就是看不清网点），
 * 否则 4 子采样求值 —— 避免缩小时的摩尔纹，同时保证面积不变。
 */
fn screenAt(c: Channel, pmm: vec2f, plateArea: f32, dpi: f32) -> f32 {
  let printed = forwardTone(plateArea, c.gmax, c.optical);
  if (printed <= 0.0) { return 0.0; }

  let cell = 25.4 / max(c.lpi, 20.0);
  let pxMm = 25.4 / dpi;
  let fmRes = max(0.006, c.fmGrainUm * 0.001) / pxMm;
  let amRes = cell / pxMm;
  var resPx = amRes;
  if (c.screenKind > 0.5 && c.screenKind < 1.5) { resPx = fmRes; }
  let fade = smoothstep(1.6, 3.4, resPx);
  if (fade <= 0.0) { return printed; }

  let t = threshAt(printed, u32(c.texIndex));
  var acc = sampleCover(c, pmm, t);
  acc = acc + sampleCover(c, pmm + vec2f(pxMm * 0.5, 0.0), t);
  acc = acc + sampleCover(c, pmm + vec2f(0.0, pxMm * 0.5), t);
  acc = acc + sampleCover(c, pmm + vec2f(pxMm * 0.5, pxMm * 0.5), t);
  return mix(printed, acc * 0.25, fade);
}

/* ---------------- 承印物 ---------------- */

fn substrateAt(pmm: vec2f) -> vec3f {
  var base = G.baseColor.rgb;
  let kind = G.substrateKind;
  let nx = (pmm.x - G.originXmm) / max(G.viewWmm, 1.0);
  let ny = (pmm.y - G.originYmm) / max(G.viewHmm, 1.0);

  if (kind == 1u) {
    base = G.groundColor.rgb;
  } else if (kind == 2u) {
    let hl = 1.0 - clamp(length((vec2f(nx, ny) - vec2f(0.40, 0.30)) * vec2f(1.0, 1.45)) * 1.6, 0.0, 1.0);
    let sheen = pow(hl, 2.1) * G.gloss;
    let brush = 0.93 + 0.07 * hash21(vec2f(pmm.x * 11.0, pmm.y * 0.9));
    base = base * brush * (0.55 + 1.05 * sheen) + vec3f(0.26, 0.27, 0.30) * sheen * 0.8;
  } else if (kind == 3u) {
    let n = hash21(floor(pmm * 24.0));
    base = base * (0.972 + 0.056 * n);
  }
  return base;
}

fn lin2srgb1(c: f32) -> f32 {
  return select(1.055 * pow(max(c, 0.0), 1.0 / 2.4) - 0.055, c * 12.92, c <= 0.0031308);
}

/* ---------------- 版位采样 ---------------- */

fn plateTone(c: Channel, puv: vec2f) -> f32 {
  let uv = puv + vec2f(c.regDx / max(G.pageWmm, 1.0), c.regDy / max(G.pageHmm, 1.0));
  var t = textureSampleLevel(plateTex, plateSamp, uv, i32(c.texIndex), 0.0).r;
  if (c.trapOn > 0.5 && G.trapWidthMm > 0.0) {
    let ox = vec2f(G.trapWidthMm / max(G.pageWmm, 1.0), 0.0);
    let oy = vec2f(0.0, G.trapWidthMm / max(G.pageHmm, 1.0));
    let n = textureSampleLevel(plateTex, plateSamp, uv + ox, i32(c.texIndex), 0.0).r;
    let s = textureSampleLevel(plateTex, plateSamp, uv - ox, i32(c.texIndex), 0.0).r;
    let e = textureSampleLevel(plateTex, plateSamp, uv + oy, i32(c.texIndex), 0.0).r;
    let w = textureSampleLevel(plateTex, plateSamp, uv - oy, i32(c.texIndex), 0.0).r;
    if (G.trapMode < 0.5) {
      let m = max(max(n, s), max(e, w));
      t = mix(t, max(t, m), clamp(G.trapStrength, 0.0, 1.0));
    } else {
      let m = min(min(n, s), min(e, w));
      t = mix(t, min(t, m), clamp(G.trapStrength, 0.0, 1.0));
    }
  }
  return clamp(t, 0.0, 1.0);
}

/* ---------------- 打样 ---------------- */

@compute @workgroup_size(8, 8)
fn proof_main(@builtin(global_invocation_id) gid: vec3u) {
  let px = gid.xy;
  if (px.x >= G.size.x || px.y >= G.size.y) { return; }

  let pmm = vec2f(
    G.originXmm + (f32(px.x) + 0.5) * 25.4 / G.dpi,
    G.originYmm + (f32(px.y) + 0.5) * 25.4 / G.dpi
  );
  let puv = vec2f(pmm.x / max(G.pageWmm, 1.0), pmm.y / max(G.pageHmm, 1.0));
  let sub = substrateAt(pmm);
  let single = i32(round(G.singleChannel));

  var col = sub;
  for (var i = 0u; i < MAX_CH; i = i + 1u) {
    if (i >= G.nChannels) { break; }
    if (single >= 0 && i32(i) != single) { continue; }
    let c = chan[i];
    if (c.enabled < 0.5) { continue; }
    var tone = plateTone(c, puv);
    if (tone <= 0.0009) { continue; }
    if (c.useLut > 0.5) { tone = lutAt(tone, i); }
    let cov = screenAt(c, pmm, tone, G.dpi);
    if (cov <= 0.0009) { continue; }
    let a = clamp(cov * c.opacity * c.inkDensity, 0.0, 1.0);
    let trans = mix(vec3f(1.0), c.ink.rgb, a);
    if (c.overprint > 0.5) {
      col = col * trans;
    } else {
      col = mix(col, sub * trans, a);
    }
  }

  let outC = vec3f(lin2srgb1(col.r), lin2srgb1(col.g), lin2srgb1(col.b));
  textureStore(outTex, vec2i(px), vec4f(outC, 1.0));
}

/* ---------------- 量测 ---------------- */

@compute @workgroup_size(8, 8)
fn cal_main(@builtin(global_invocation_id) gid: vec3u) {
  let px = gid.xy;
  let totalW = max(G.rampSteps, 1u) * max(G.patchPx, 1u);
  if (px.x >= totalW || px.y >= G.size.y) { return; }

  let ch = min(G.calChannel, G.nChannels - 1u);
  let c = chan[ch];
  let stepIdx = px.x / max(G.patchPx, 1u);
  var t = clamp(calToneArr[min(stepIdx, 255u)], 0.0, 1.0);
  if (G.calUseLut == 1u) { t = lutAt(t, ch); }

  let pmm = vec2f(f32(px.x) * 25.4 / G.dpi, f32(px.y) * 25.4 / G.dpi);
  let cov = screenAt(c, pmm, t, G.dpi);
  atomicAdd(&calBuf[stepIdx], u32(clamp(cov, 0.0, 1.0) * 4096.0));
}
`;
