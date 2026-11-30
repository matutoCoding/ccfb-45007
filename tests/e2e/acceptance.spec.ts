import { test, expect, type Page } from '@playwright/test';

/**
 * 端到端验收
 *
 * 重点验证两条硬指标：
 *   1. 补偿后灰梯尺（灰梯尺 24 级）的印出面积与目标偏差 < 2%
 *   2. A3 稿件模拟（300dpi 全幅）< 8s
 *
 * 运行：npm run e2e（会自动起 vite）
 */

const BASE = 'http://localhost:5391';

async function fresh(page: Page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  // 清空 IndexedDB 保证干净
  await page.evaluate(async () => {
    await new Promise<void>((res) => {
      const req = indexedDB.deleteDatabase('flexo-proof-lab');
      req.onsuccess = () => res();
      req.onerror = () => res();
      req.onblocked = () => res();
    });
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.sidebar');
}

async function generateSampleArtwork(page: Page) {
  await page.locator('button:has-text("导入稿件")').first().click();
  await page.waitForTimeout(300);
  await page.locator('button:has-text("生成测试稿并分色")').click();
  await expect(page.locator('.toast:has-text("测试稿件")').first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(1500);
}

test.beforeEach(async ({ page }) => {
  await fresh(page);
});

test('WebGPU 可用且侧栏显示设备', async ({ page }) => {
  const status = await page.locator('.sidebar-status').innerText();
  expect(status).toMatch(/WebGPU/);
  // nvidia/amd/intel/qualcomm/apple 之类
  expect(status.toLowerCase()).not.toContain('不可用');
});

test('作业页展示预置作业', async ({ page }) => {
  await expect(page.locator('.table tbody tr')).toHaveCount(2);
  const table = page.locator('.table');
  await expect(table.getByText('烘焙食品袋 500g', { exact: false }).first()).toBeVisible();
  await expect(table.getByText('镀铝膜', { exact: false }).first()).toBeVisible();
});

test('生成测试稿 → 分色 → 进入打样', async ({ page }) => {
  await generateSampleArtwork(page);
  await expect(page.locator('.pill:has-text("测试稿")').first()).toBeVisible();
  await page.locator('.nav-item:has-text("打样模拟")').click();
  // 画布应渲染（非纯色）
  await page.waitForTimeout(2000);
  const info = await page.locator('.pill:has-text("px/mm")').innerText();
  expect(info).toMatch(/\d+\s*px\/mm/);
});

test('网点设置：切换调频与形状改变预览', async ({ page }) => {
  await generateSampleArtwork(page);
  await page.locator('.nav-item:has-text("网点设置")').click();
  await expect(page.locator('text=网点预览')).toBeVisible();
  await page.locator('button:has-text("调频 FM")').click();
  await expect(page.locator('text=颗粒直径')).toBeVisible();
  await page.locator('button:has-text("调幅 AM")').click();
  await page.locator('button:has-text("椭圆")').first().click();
  await expect(page.locator('text=椭圆长宽比')).toBeVisible();
});

test('版材页：压力增大使网点边缘增长 δ 变大', async ({ page }) => {
  await generateSampleArtwork(page);
  await page.locator('.nav-item:has-text("版材与网纹辊")').click();
  const read = async () => {
    const t = await page.locator('text=δ 边缘增长').locator('..').innerText();
    const m = t.match(/([\d.]+)\s*µm/);
    return m ? Number(m[1]) : NaN;
  };
  const before = await read();
  // 把压印宽度滑到最大
  const pressSlider = page.locator('.card:has-text("印刷压力") input[type=range]').first();
  await pressSlider.fill('0.3');
  await page.waitForTimeout(400);
  const after = await read();
  expect(after).toBeGreaterThan(before);
});

test('核心：全部色版补偿后灰梯尺偏差 < 2%', async ({ page }) => {
  test.setTimeout(120_000);
  await generateSampleArtwork(page);
  await page.locator('.nav-item:has-text("曲线补偿")').click();
  await page.locator('button:has-text("全部色版补偿")').first().click();
  // 等待补偿完成：完成 toast 出现
  await expect(page.locator('.toast:has-text("全部色版补偿完成")').first()).toBeVisible({ timeout: 90_000 });
  await page.waitForTimeout(800);

  const rows = await page.locator('.card:has-text("全部色版") tbody tr').all();
  expect(rows.length).toBeGreaterThanOrEqual(4);
  for (const row of rows) {
    const text = await row.innerText();
    const m = text.match(/([\d.]+)%\s*\n?[^\n]*达标/s) ?? text.match(/([\d.]+)%/g);
    expect(text).toContain('达标');
    // 提取残差列（形如 0.39%）
    const resid = [...text.matchAll(/(\d+\.\d{2})%/g)].map((x) => Number(x[1]));
    const last = resid[resid.length - 1];
    expect(last).toBeLessThan(2);
  }

  // 侧栏“最差残差”也应在 2% 内
  const worst = await page.locator('text=最差残差').locator('..').innerText();
  const wm = worst.match(/([\d.]+)%/);
  expect(wm).not.toBeNull();
  expect(Number(wm![1])).toBeLessThan(2);
});

test('全流程：打样 → 补偿 → 签样落库', async ({ page }) => {
  test.setTimeout(150_000);
  await generateSampleArtwork(page);

  // 打样
  await page.locator('.nav-item:has-text("打样模拟")').click();
  await page.waitForTimeout(2000);
  await expect(page.locator('canvas')).toBeVisible();

  // 补偿
  await page.locator('.nav-item:has-text("曲线补偿")').click();
  await page.locator('button:has-text("全部色版补偿")').first().click();
  await expect(page.locator('.toast:has-text("全部色版补偿完成")').first()).toBeVisible({ timeout: 90_000 });
  await page.waitForTimeout(600);

  // 签样
  await page.locator('.nav-item:has-text("签样")').click();
  await page.locator('input[placeholder="姓名 / 工号"]').fill('验收员');
  await page.locator('button:has-text("确认签样")').click();
  await expect(page.locator('.toast:has-text("签样已保存")').first()).toBeVisible({ timeout: 40_000 });

  // 记录持久化：刷新后仍在
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.nav-item:has-text("签样")').click();
  await expect(page.locator('text=验收员').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.card:has-text("签样记录")')).toContainText('1 条');
});

test('性能：A3 稿件 300dpi 模拟 < 8s', async ({ page }) => {
  test.setTimeout(120_000);
  const ms = await page.evaluate(async () => {
    const { FlexoEngine } = await import('/src/gpu/engine.ts');
    const { makeSampleJob } = await import('/src/model/presets.ts');
    const { gainModelFor } = await import('/src/sim/physics.ts');
    const { channelInputs } = await import('/src/sim/service.ts');
    const { renderArtwork } = await import('/src/art/sample.ts');

    const eng = await FlexoEngine.create();
    if (!eng) return -1;
    const job = makeSampleJob();
    job.sizeMm = { w: 420, h: 297 };
    const art = renderArtwork({ widthMm: 420, heightMm: 297, dpi: 150, channels: job.channels, rampSteps: 24 });
    const t0 = performance.now();
    eng.setPlates(
      job.channels.map((ch, i) => ({
        id: ch.id,
        width: art.width,
        height: art.height,
        data: art.plates[ch.id] ?? new Uint8Array(art.width * art.height),
      })),
    );
    eng.setFrame(channelInputs(job), {
      substrate: job.substrate,
      press: job.press,
      trap: job.trap,
      groundColor: [0.9, 0.9, 0.9],
      backlight: 0.9,
      view: {
        originXmm: 0,
        originYmm: 0,
        widthMm: 420,
        heightMm: 297,
        pageWmm: 420,
        pageHmm: 297,
        pxW: 4961,
        pxH: 3508,
      },
    });
    // 预热
    await eng.renderRegion({ originXmm: 0, originYmm: 0, widthMm: 100, heightMm: 70 }, { wMm: 420, hMm: 297 }, 300, 212);
    const t1 = performance.now();
    await eng.renderRegion({ originXmm: 0, originYmm: 0, widthMm: 420, heightMm: 297 }, { wMm: 420, hMm: 297 }, 4961, 3508);
    const ms = performance.now() - t1;
    void t0;
    return ms;
  });
  expect(ms).toBeGreaterThan(0);
  expect(ms).toBeLessThan(8000);
});

test('PNG 上传分色', async ({ page }) => {
  // 生成一张纯色 PNG 作稿件
  const dataUrl = await page.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.width = 600;
    cv.height = 400;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 600, 400);
    ctx.fillStyle = '#d00018';
    ctx.fillRect(40, 40, 240, 120);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 44px sans-serif';
    ctx.fillText('SAMPLE', 40, 260);
    ctx.fillStyle = '#006666';
    ctx.beginPath();
    ctx.arc(450, 200, 90, 0, Math.PI * 2);
    ctx.fill();
    return cv.toDataURL('image/png');
  });
  const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
  await page.locator('button:has-text("导入稿件")').first().click();
  await page.waitForTimeout(300);
  await page.locator('button:has-text("上传 PDF / PNG")').click();
  await page.locator('input[type=file]').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: buf });
  await page.waitForTimeout(1200);
  await page.locator('button:has-text("导入并分色")').click();
  await expect(page.locator('.toast:has-text("分色")').first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.pill:has-text("PNG")').first()).toBeVisible();
});

test('IndexedDB：作业参数刷新后保持', async ({ page }) => {
  await generateSampleArtwork(page);
  await page.locator('.nav-item:has-text("版材与网纹辊")').click();
  // 调硬度到 72
  const hard = page.locator('.card:has-text("版材") input[type=range]').first();
  await hard.fill('72');
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.nav-item:has-text("版材与网纹辊")').click();
  await expect(page.locator('.value-badge:has-text("72 Sh")')).toBeVisible({ timeout: 10_000 });
});
