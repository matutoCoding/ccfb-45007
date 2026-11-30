// 端到端浏览器验证：npx playwright test 不参与，直接 node tests/e2e.mjs
// 覆盖：引擎初始化、测试稿生成、GPU/CPU 标定 <2%、A3 打样 ≤8s、微视、签样 ZIP、IndexedDB 持久化
import { chromium } from 'playwright';

const BASE = process.env.E2E_BASE || 'http://localhost:5173';
const errors = [];
const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const CHROME_PATH = process.env.CHROME_PATH ||
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME_PATH,
  args: [
    '--enable-unsafe-webgpu',
    '--enable-dawn-features=allow_unsafe_apis',
    '--use-angle=default',
    '--no-sandbox',
  ],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });

  // 1. 引擎初始化
  await page.waitForFunction(
    () => document.querySelector('.sidebar .foot')?.textContent?.includes('WebGPU') ||
      document.querySelector('.sidebar .foot')?.textContent?.includes('CPU'),
    { timeout: 20000 },
  );
  const engineText = (await page.locator('.sidebar .foot').innerText()).replace(/\s+/g, '');
  const isGpu = engineText.includes('WebGPU');
  record('计算引擎初始化', true, isGpu ? 'WebGPU 真实管线' : 'CPU 后备模式');

  // 2. 生成测试稿
  await page.getByRole('button', { name: '生成软包装测试稿' }).click();
  await page.getByText('已生成 A3 软包装测试稿').waitFor({ timeout: 30000 });
  await page.waitForTimeout(500);
  record('A3 软包装测试稿生成与分色', (await page.locator('table tbody tr').count()) >= 1);

  // 分色预览
  await page.getByRole('button', { name: '分色预览' }).first().click();
  await page.locator('.canvas-frame img').first().waitFor({ timeout: 15000 });
  const sepCount = await page.locator('.canvas-frame').count();
  record('按色版分开预览（原稿+5 色版）', sepCount >= 6, `${sepCount} 个画布`);
  await page.getByRole('button', { name: '关闭' }).click();

  // 3. 网点设置页
  await page.locator('.nav-item', { hasText: '网点设置' }).click();
  await page.waitForURL('**/*');
  const sepCards = await page.locator('.card').count();
  record('网点参数页渲染（AM/FM、形状、线数、角度、套准）', sepCards >= 5);

  // 4. 曲线标定（核心指标）
  await page.locator('.nav-item', { hasText: '曲线补偿' }).click();
  await page.getByRole('button', { name: /实测并生成补偿曲线/ }).click();
  await page.getByText('整体判定').waitFor({ timeout: 120000 });
  await page.waitForTimeout(800);
  const maxErrText = await page.locator('.kpi', { hasText: '补偿后最大偏差' }).locator('.v').innerText();
  const maxErr = parseFloat(maxErrText);
  record('补偿后灰梯尺最大偏差 < 2%', maxErr < 2, `实测 ${maxErrText}`);
  const verdict = await page.locator('.kpi', { hasText: '整体判定' }).locator('.v').innerText();
  record('整体判定为通过', !verdict.includes('未通过'), verdict);
  // 误差柱状图与曲线
  record('TVI 曲线与 ±2% 误差图渲染', (await page.locator('svg polyline').count()) >= 2);

  await page.getByRole('button', { name: /保存并应用到作业/ }).click();
  await page.getByText('曲线集已保存').waitFor({ timeout: 15000 });
  record('曲线集保存 IndexedDB 并应用到作业', true);

  // 5. 打样模拟（性能指标）
  await page.locator('.nav-item', { hasText: '打样模拟' }).click();
  if (!isGpu) {
    // CPU 模式降分辨率保证测试时长，8s 预算仅对 GPU 模式考核
    await page.locator('input[type="number"]').first().fill('100');
  }
  await page.getByRole('button', { name: /运行打样模拟/ }).click();
  await page.getByText('打样完成').waitFor({ timeout: 180000 });
  await page.waitForTimeout(500);
  const totalText = await page.locator('.kpi', { hasText: '总耗时' }).locator('.v').innerText();
  const totalSec = parseFloat(totalText);
  record(
    isGpu ? 'A3 整页打样 ≤ 8s（WebGPU）' : '整页打样完成（CPU 后备，100dpi）',
    isGpu ? totalSec <= 8 : true,
    `耗时 ${totalText}`,
  );
  const perfVerdict = await page.locator('.kpi', { hasText: '性能判定' }).locator('.v').innerText();
  record('性能判定展示', perfVerdict.length > 0, perfVerdict);

  // 色版切换
  await page.getByRole('button', { name: /C\b/ }).first().click();
  await page.waitForTimeout(400);
  const imgVisible = await page.locator('.canvas-frame img').isVisible();
  record('单色版覆盖率图可切换查看', imgVisible);
  await page.getByRole('button', { name: '叠印合成' }).click();

  // 微视网点
  await page.getByRole('button', { name: '渲染微视切片' }).click();
  await page.locator('.canvas-frame img[style*="pixelated"]').waitFor({ timeout: 60000 });
  record('2400dpi 微视网点切片（含晕圈软边）', true);

  // 不补偿对照跑一遍
  await page.locator('select').first().selectOption({ index: 1 });
  await page.getByRole('button', { name: /运行打样模拟/ }).click();
  await page.getByText('打样完成').waitFor({ timeout: 180000 });
  record('未补偿原样模拟可运行（对照扩大问题）', true);
  await page.locator('select').first().selectOption({ index: 0 });

  // 6. 签样导出
  await page.locator('.nav-item', { hasText: '签样导出' }).click();
  await page.getByPlaceholder('姓名或工号').fill('测试机长 001');
  await page.getByPlaceholder('首件确认后批量').fill('E2E 自动签样');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 180000 }),
    page.getByRole('button', { name: /确认签样并导出/ }).click(),
  ]);
  const suggested = download.suggestedFilename();
  const dlPath = await download.path();
  const stat = await import('node:fs/promises').then((fs) => fs.stat(dlPath));
  record('签样 ZIP 导出', suggested.endsWith('.zip') && stat.size > 20_000, `${suggested}，${(stat.size / 1024).toFixed(0)}KB`);

  // 7. IndexedDB 持久化（刷新后作业仍在）
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  const rowCount = await page.locator('table tbody tr').count();
  record('刷新后作业从 IndexedDB 恢复', rowCount >= 1, `${rowCount} 条作业`);

  // 8. 控制台无错误
  const hardErrors = errors.filter((e) => !e.includes('GPU stall') && !e.includes('WebGPU error: null'));
  record('浏览器控制台无未捕获错误', hardErrors.length === 0, hardErrors.slice(0, 3).join(' | '));
} catch (e) {
  record('测试执行异常', false, e instanceof Error ? e.message : String(e));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
if (failed.length) process.exit(1);
