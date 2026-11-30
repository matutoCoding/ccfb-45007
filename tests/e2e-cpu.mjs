// CPU 后备路径验证：禁用 WebGPU，确认降级后核心指标仍达标
import { chromium } from 'playwright';

const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  // 不传 --enable-unsafe-webgpu，且禁用 GPU 硬件加速，强制走 CPU 后备
  args: ['--no-sandbox', '--disable-gpu', '--disable-software-rasterizer', '--use-angle=null'],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// 在页面脚本前抹掉 navigator.gpu，强制 initEngine 走 catch 分支
await context.addInitScript(() => {
  // @ts-ignore
  delete navigator.gpu;
});

const results = [];
const record = (name, ok, detail = '') => results.push({ name, ok, detail });

await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
const foot = (await page.locator('.sidebar .foot').innerText()).replace(/\s+/g, '');
record('降级到 CPU 后备引擎', foot.includes('CPU'), foot.match(/WebGPU|CPU[^]*/)?.[0] ?? foot);

await page.getByRole('button', { name: '生成软包装测试稿' }).click();
await page.getByText('已生成 A3').waitFor({ timeout: 30000 });

await page.locator('.nav-item', { hasText: '曲线补偿' }).click();
await page.getByRole('button', { name: /实测并生成补偿曲线/ }).click();
await page.getByText('整体判定').waitFor({ timeout: 180000 });
await page.waitForTimeout(500);
const maxErr = parseFloat(await page.locator('.kpi', { hasText: '补偿后最大偏差' }).locator('.v').innerText());
record('CPU 标定后工作阶调偏差 < 2%', maxErr < 2, `实测 ${maxErr}%`);
const verdict = await page.locator('.kpi', { hasText: '整体判定' }).locator('.v').innerText();
record('CPU 整体判定通过', !verdict.includes('未通过'), verdict);

await page.locator('.nav-item', { hasText: '打样模拟' }).click();
await page.locator('input[type="number"]').first().fill('100'); // CPU 模式降分辨率
await page.getByRole('button', { name: /运行打样模拟/ }).click();
await page.getByText('打样完成').waitFor({ timeout: 300000 });
record('CPU 后备完成整页打样', true);

const hardErrors = errors.filter((e) => !e.includes('GPU'));
record('CPU 路径无未捕获异常', hardErrors.length === 0, hardErrors[0] ?? '');

console.log(results.map((r) => `${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`).join('\n'));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
if (failed.length) process.exit(1);
await browser.close();
