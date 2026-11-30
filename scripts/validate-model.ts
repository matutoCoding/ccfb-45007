// Node 下运行的物理模型数值校验：npm run validate-model
import {
  buildCompensationLUT,
  clamp,
  deriveModelParams,
  evaluateRamp,
  fullTransfer,
  mechanicalTransfer,
  SUBSTRATE_OPTICS,
} from '../src/webgpu/model.ts';
import type { AniloxRoller, PlateMaterial, ProcessParams, ScreenParams } from '../src/types.ts';

function approx(a: number, b: number, eps = 1e-9): boolean {
  return Math.abs(a - b) <= eps;
}
let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (!cond) {
    failures++;
    console.error(`  ✗ ${name} ${detail}`);
  } else {
    console.log(`  ✓ ${name}`);
  }
}

const plate: PlateMaterial = {
  id: 'p1',
  name: '测试版材',
  shoreHardness: 50,
  thicknessMm: 1.14,
  surfaceTension: 38,
};
const anilox: AniloxRoller = {
  id: 'a1',
  name: '测试辊',
  lineScreen: 600,
  volume: 4.5,
  cellAngle: 60,
};
const screen: ScreenParams = {
  mode: 'AM',
  shape: 'round',
  lpi: 150,
  angleDeg: 7.5,
  fmSpotSizeUm: 20,
};
const baseProcess = (substrate: ProcessParams['substrate']): ProcessParams => ({
  plateId: 'p1',
  aniloxId: 'a1',
  printingPressureN: 300,
  pressSpeedMpm: 120,
  inkViscosityS: 18,
  substrate,
  substrateTint: SUBSTRATE_OPTICS[substrate].baseColor,
  trapMm: 0.15,
});

console.log('--- 边界与单调性 ---');
for (const sub of ['whiteFilm', 'clearFilm', 'metallized'] as const) {
  const mp = deriveModelParams(screen, plate, anilox, baseProcess(sub));
  check(
    `${sub} F(0)=0, F(1)=1`,
    approx(fullTransfer(0, mp), 0) && approx(fullTransfer(1, mp), 1),
  );
  let mono = true;
  let prev = -1;
  for (let i = 0; i <= 255; i++) {
    const v = fullTransfer(i / 255, mp);
    if (v < prev - 1e-12) mono = false;
    prev = v;
  }
  check(`${sub} 传递函数单调不减`, mono);
  check(
    `${sub} 50% TVI 在 10%~28% 柔版常见区间`,
    (() => {
      const tvi = fullTransfer(0.5, mp) - 0.5;
      console.log(`    50% TVI = ${(tvi * 100).toFixed(2)}%，晕展=${mp.edgeSpreadUm.toFixed(1)}µm`);
      return tvi >= 0.1 && tvi <= 0.28;
    })(),
  );
}

console.log('--- 补偿曲线精度（核心指标：<2%）---');
for (const sub of ['whiteFilm', 'clearFilm', 'metallized'] as const) {
  const mp = deriveModelParams(screen, plate, anilox, baseProcess(sub));
  const lut = buildCompensationLUT(mp);
  check(`${sub} LUT 长度 256 且范围 [0,1]`, lut.length === 256 && lut.every((v) => v >= 0 && v <= 1));
  check(
    `${sub} LUT 单调不减（印版可雕刻）`,
    lut.every((v, i) => i === 0 || v >= lut[i - 1] - 1e-12),
  );
  check(`${sub} 补偿值不大于目标值（减网）`, lut.every((v, i) => v <= i / 255 + 1e-12));
  const ramp = evaluateRamp(mp, lut);
  console.log(
    `    ${sub} 补偿后 maxErr=${(ramp.maxAbsError * 100).toFixed(3)}% rms=${(ramp.rmsError * 100).toFixed(3)}%`,
  );
  check(`${sub} 补偿后灰梯尺偏差 < 2%`, ramp.maxAbsError < 0.02, `实际 ${(ramp.maxAbsError * 100).toFixed(3)}%`);
}

console.log('--- 未补偿梯尺确实存在显著扩大（问题场景复现）---');
{
  const mp = deriveModelParams(screen, plate, anilox, baseProcess('whiteFilm'));
  const raw = evaluateRamp(mp);
  console.log(
    `    未补偿 maxErr=${(raw.maxAbsError * 100).toFixed(2)}%（50% 处实测=${(raw.measured[5] * 100).toFixed(1)}%）`,
  );
  check('未补偿 50% 处扩大 > 10%', raw.measured[5] - 0.5 > 0.1);
}

console.log('--- 糊版桥连行为（深色区）---');
{
  const mp = deriveModelParams(screen, plate, anilox, baseProcess('whiteFilm'));
  const m90 = mechanicalTransfer(0.9, mp);
  const m98 = mechanicalTransfer(0.98, mp);
  console.log(`    M(0.90)=${m90.toFixed(3)}  M(0.98)=${m98.toFixed(3)}`);
  check('深网区桥连后更接近 100%', m98 > 0.985 && m90 > 0.9);
}

console.log('--- 压力/硬度敏感性 ---');
{
  const soft = deriveModelParams(screen, { ...plate, shoreHardness: 30 }, anilox, {
    ...baseProcess('whiteFilm'),
    printingPressureN: 450,
  });
  const hard = deriveModelParams(screen, { ...plate, shoreHardness: 75 }, anilox, {
    ...baseProcess('whiteFilm'),
    printingPressureN: 150,
  });
  console.log(
    `    软版高压 G50 机械=${(soft.mechGain * 100).toFixed(1)}% vs 硬版低压=${(hard.mechGain * 100).toFixed(1)}%`,
  );
  check('软版高压扩大显著大于硬版低压', soft.mechGain > hard.mechGain * 1.6);
}

console.log('--- 工具函数 ---');
check('clamp 正常', clamp(1.5, 0, 1) === 1 && clamp(-0.2, 0, 1) === 0 && clamp(0.5, 0, 1) === 0.5);

if (failures > 0) {
  console.error(`\n${failures} 项校验失败`);
  process.exit(1);
}
console.log('\n全部模型校验通过 ✓');
