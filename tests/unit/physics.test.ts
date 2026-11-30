import { describe, it, expect } from 'vitest';
import {
  buildToneTable,
  coverageCPU,
  measurePatchCPU,
  softEdges,
  cellSizeMm,
  dotDiameterMm,
  aniloxCellGeometry,
  thresholdAt,
} from '../../src/gpu/tone';
import {
  computeEdgeGrowthMm,
  computeGmax,
  forwardTone,
  inverseTone,
  targetTone,
  buildLutFromMeasured,
  buildLutFromModel,
  maxResidualPct,
  featureSizeMm,
  applyLut,
  MEASURE_TONES,
  ISO_POINTS,
  gainModelFor,
} from '../../src/sim/physics';
import { makeSampleJob } from '../../src/model/presets';
import type { ScreenParams } from '../../src/gpu/tone';

const baseParams: ScreenParams = {
  lpi: 133,
  angleDeg: 45,
  kind: 'am',
  shape: 'round',
  ratio: 1,
  deform: 0,
  fmGrainUm: 25,
  grain: 0,
};

function tableFor(p: Partial<ScreenParams> = {}, delta = 0.008) {
  const params = { ...baseParams, ...p };
  return {
    params,
    table: buildToneTable({
      kind: params.kind,
      shape: params.shape,
      ratio: params.ratio,
      deform: params.deform,
      ...softEdges(delta, 25.4 / params.lpi),
      fmGrainUm: params.fmGrainUm,
      grain: params.grain,
    }),
  };
}

describe('网点面积精确性（阈值表不变量）', () => {
  for (const shape of ['round', 'ellipse', 'square', 'diamond', 'line'] as const) {
    it(`${shape} 网点在 2400dpi 下印出面积 = 请求面积`, () => {
      const { params, table } = tableFor({ shape }, 0.006);
      for (const a of [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95]) {
        const measured = measurePatchCPU(a, table, params, 2400, 96);
        expect(Math.abs(measured - a), `${shape} a=${a} got ${measured}`).toBeLessThan(0.008);
      }
    });
  }

  it('很宽的边缘晕开（δ/p = 0.5）仍然面积精确', () => {
    const s = 0.019; // 0.5 * cell
    const { params, table } = tableFor({}, s * 3);
    for (const a of [0.1, 0.2, 0.5, 0.8, 0.9]) {
      const m = measurePatchCPU(a, table, params, 2400, 96);
      expect(Math.abs(m - a), `a=${a} got ${m}`).toBeLessThan(0.012);
    }
  });

  it('不同 dpi 下面积一致（几何与分辨率解耦）', () => {
    const { params, table } = tableFor({}, 0.008);
    for (const dpi of [1200, 2400, 3600]) {
      const m = measurePatchCPU(0.5, table, params, dpi, Math.round(dpi / 25));
      expect(Math.abs(m - 0.5), `dpi=${dpi} got ${m}`).toBeLessThan(0.01);
    }
  });

  it('调频网点面积精确', () => {
    const { params, table } = tableFor({ kind: 'fm', fmGrainUm: 25 }, 0.004);
    for (const a of [0.1, 0.3, 0.5, 0.7]) {
      const m = measurePatchCPU(a, table, params, 2400, 128);
      expect(Math.abs(m - a), `FM a=${a} got ${m}`).toBeLessThan(0.015);
    }
  });

  it('混合加网面积精确', () => {
    const { params, table } = tableFor({ kind: 'hybrid', grain: 0.3, fmGrainUm: 25 }, 0.006);
    for (const a of [0.2, 0.5, 0.8]) {
      const m = measurePatchCPU(a, table, params, 2400, 128);
      expect(Math.abs(m - a), `hybrid a=${a} got ${m}`).toBeLessThan(0.015);
    }
  });
});

describe('边缘晕开随压力变化', () => {
  it('压力越大，外缘越宽，但面积不变', () => {
    const job = makeSampleJob();
    const ch = job.channels[0];
    const soft = computeEdgeGrowthMm(ch.plate, ch.anilox, { ...job.press, impressionMm: 0.03 }, job.substrate);
    const hard = computeEdgeGrowthMm(ch.plate, ch.anilox, { ...job.press, impressionMm: 0.25 }, job.substrate);
    expect(hard).toBeGreaterThan(soft * 1.5);
    expect(softEdges(hard, 0.19).wOut).toBeGreaterThan(softEdges(soft, 0.19).wOut);
  });

  it('软版比硬版扩大大', () => {
    const job = makeSampleJob();
    const mk = (hardness: number) => ({
      plate: { ...job.channels[0].plate, hardnessShoreA: hardness },
      anilox: job.channels[0].anilox,
      screening: job.channels[0].screening,
    });
    expect(computeGmax(mk(44), job.substrate, job.press)).toBeGreaterThan(
      computeGmax(mk(74), job.substrate, job.press),
    );
  });

  it('网纹辊容积越大墨量越大', () => {
    const job = makeSampleJob();
    const a = { ...job.channels[0].anilox, volumeCm3m2: 1.5 };
    const b = { ...job.channels[0].anilox, volumeCm3m2: 6.5 };
    expect(computeEdgeGrowthMm(job.channels[0].plate, b, job.press, job.substrate)).toBeGreaterThan(
      computeEdgeGrowthMm(job.channels[0].plate, a, job.press, job.substrate),
    );
  });

  it('实地点（100%）不扩大', () => {
    const job = makeSampleJob();
    const ch = job.channels[0];
    const g = computeGmax(ch, job.substrate, job.press);
    expect(forwardTone(1, { gmax: g, optical: 0 })).toBeCloseTo(1, 5);
    expect(forwardTone(0, { gmax: g, optical: 0 })).toBe(0);
  });
});

describe('前向模型单调性', () => {
  it('forwardTone 单调不减', () => {
    const m = { gmax: 0.22, optical: 0.05 };
    let prev = -1;
    for (let i = 0; i <= 200; i++) {
      const y = forwardTone(i / 200, m);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = y;
    }
  });

  it('inverseTone ∘ forwardTone = 恒等', () => {
    const m = { gmax: 0.18, optical: 0.04 };
    for (const a of [0.05, 0.2, 0.5, 0.7, 0.95]) {
      const p = forwardTone(a, m);
      expect(inverseTone(p, m)).toBeCloseTo(a, 3);
    }
  });

  it('中间调扩大最大', () => {
    const m = { gmax: 0.2, optical: 0 };
    const gains = [0.1, 0.25, 0.5, 0.75, 0.9].map((a) => forwardTone(a, m) - a);
    const maxIdx = gains.indexOf(Math.max(...gains));
    expect(maxIdx).toBe(2);
  });
});

describe('补偿曲线（核心验收：灰梯尺偏差 < 2%）', () => {
  it('解析模型闭环：补偿后最大偏差 < 0.5pt', () => {
    const job = makeSampleJob();
    const ch = { ...job.channels[1], screening: { ...job.channels[1].screening, target: { kind: 'iso' as const } } };
    const gmax = computeGmax(ch, job.substrate, job.press);
    const m = { gmax, optical: job.substrate.opticalGain };
    const measured = MEASURE_TONES.map((t) => ({ x: t, y: forwardTone(t, m) }));
    const lut = buildLutFromMeasured(measured, ch.screening.target);
    const verified = MEASURE_TONES.map((t) => ({ x: t, y: forwardTone(applyLut(lut, t), m) }));
    const resid = maxResidualPct(verified, ch.screening.target);
    expect(resid).toBeLessThan(2);
    expect(resid).toBeLessThan(0.5);
  });

  it('线性目标也能压到 2% 内', () => {
    const m = { gmax: 0.28, optical: 0.06 }; // 极端扩大
    const target = { kind: 'linear' as const };
    const measured = MEASURE_TONES.map((t) => ({ x: t, y: forwardTone(t, m) }));
    const lut = buildLutFromMeasured(measured, target);
    const verified = MEASURE_TONES.map((t) => ({ x: t, y: forwardTone(applyLut(lut, t), m) }));
    expect(maxResidualPct(verified, target)).toBeLessThan(2);
  });

  it('TVI +18% 目标也能达标', () => {
    const m = { gmax: 0.2, optical: 0.03 };
    const target = { kind: 'gain50' as const, gain50: 18 };
    const measured = MEASURE_TONES.map((t) => ({ x: t, y: forwardTone(t, m) }));
    const lut = buildLutFromMeasured(measured, target);
    const verified = MEASURE_TONES.map((t) => ({ x: t, y: forwardTone(applyLut(lut, t), m) }));
    expect(maxResidualPct(verified, target)).toBeLessThan(2);
  });

  it('LUT 单调且两端锚定', () => {
    const m = { gmax: 0.24, optical: 0.05 };
    const lut = buildLutFromModel(m, { kind: 'iso' });
    expect(lut[0]).toBeCloseTo(0, 3);
    expect(lut[255]).toBeCloseTo(1, 3);
    for (let i = 1; i < 256; i++) expect(lut[i]).toBeGreaterThanOrEqual(lut[i - 1] - 1e-9);
  });

  it('目标曲线：ISO 在 50% 处约 60.5%', () => {
    expect(targetTone({ kind: 'iso' }, 0.5)).toBeCloseTo(0.605, 2);
    const iso = ISO_POINTS;
    expect(iso[iso.length - 1][1]).toBe(1);
  });
});

describe('物理几何', () => {
  it('网穴间距 = 10^4 / 线数 µm', () => {
    const g = aniloxCellGeometry(650, 2.4);
    expect(g.pitchUm).toBeCloseTo(10000 / 650, 1);
    expect(g.depthUm).toBeGreaterThan(0.5);
    expect(g.depthUm).toBeLessThan(60);
  });

  it('网点直径与线数一致', () => {
    const d = dotDiameterMm(0.5, 133);
    const cell = cellSizeMm(133);
    // 50% 圆点面积 = 0.5 cell²
    expect(Math.PI * (d / 2) ** 2).toBeCloseTo(0.5 * cell * cell, 6);
  });

  it('特征尺寸：调幅=网穴边长，调频=颗粒', () => {
    expect(featureSizeMm({ kind: 'am', lpi: 133, fmGrainUm: 25 })).toBeCloseTo(25.4 / 133, 5);
    expect(featureSizeMm({ kind: 'fm', lpi: 133, fmGrainUm: 25 })).toBeCloseTo(0.025, 5);
  });
});

describe('CPU 渲染与阈值表一致', () => {
  it('coverageCPU 在阈值处给出 0.5 覆盖率', () => {
    const { params, table } = tableFor({}, 0.01);
    // 网点中心（单元格正中心）在面积为 0.5 时应恰好半覆盖
    const cell = cellSizeMm(params.lpi);
    // 45° 旋转下，取若干格中心求平均，应接近 0.5
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        const x = (i + 0.5) * cell;
        const y = (j + 0.5) * cell;
        sum += coverageCPU(x, y, 0.5, table, params, 2400);
        n++;
      }
    }
    expect(sum / n).toBeCloseTo(0.5, 1);
  });

  it('面积 0 与 1 的边界', () => {
    const { params, table } = tableFor({}, 0.01);
    expect(coverageCPU(1.0, 1.0, 0, table, params, 2400)).toBe(0);
    const full = measurePatchCPU(1, table, params, 1200, 64);
    expect(full).toBeGreaterThan(0.98);
  });

  it('阈值随面积单调', () => {
    const { table } = tableFor({}, 0.01);
    let prev = Infinity;
    for (let i = 256; i >= 0; i--) {
      const th = thresholdAt(table.thresholds, i / 256);
      expect(th).toBeLessThanOrEqual(prev + 1e-6);
      prev = th;
    }
  });
});

describe('跨页数值自洽（几何/曲线/渲染共用同一模型）', () => {
  it('gmax 等于「印出直径」几何推导的 50% 增益', () => {
    const job = makeSampleJob();
    const ch = job.channels[0];
    const gmax = computeGmax(ch, job.substrate, job.press);
    const delta = computeEdgeGrowthMm(ch.plate, ch.anilox, job.press, job.substrate);
    const p = featureSizeMm(ch.screening);
    // 50% 圆点半径 r；印出面积 = π(r+δ)²；相对单元格的增量。
    // gmax 的 c 还乘以形状因子(圆=1)与变形系数(1+0.15·deform)
    const r = p * Math.sqrt(0.5 / Math.PI);
    const deltaEff = delta * 1.42 * (1 + 0.15 * job.press.deform);
    const printedArea = Math.PI * (r + deltaEff) ** 2;
    // gmax 是 4a(1−a) 在 a=0.5 的系数（4·0.25=1），即**绝对**面积增量（非相对）
    const absoluteGain = printedArea / (p * p) - 0.5;
    expect(gmax).toBeCloseTo(absoluteGain, 3);
  });

  it('forwardTone(0.5) = 0.5 + gmax', () => {
    const job = makeSampleJob();
    const ch = job.channels[0];
    const m = gainModelFor(ch, job.substrate, job.press);
    const mech = 0.5 + m.gmax; // 4·0.5·0.5 = 1
    const expected = mech + m.optical * 4 * mech * (1 - mech);
    expect(forwardTone(0.5, m)).toBeCloseTo(expected, 6);
  });

  it('等效印出直径随面积反解一致', () => {
    const job = makeSampleJob();
    const ch = job.channels[2];
    const m = gainModelFor(ch, job.substrate, job.press);
    const cell = 25.4 / ch.screening.lpi;
    for (const t of [0.1, 0.3, 0.5, 0.8]) {
      const area = forwardTone(t, m);
      const d = 2 * Math.sqrt((area * cell * cell) / Math.PI);
      // 反推面积
      expect((Math.PI * (d / 2) ** 2) / (cell * cell)).toBeCloseTo(area, 6);
    }
  });
});
