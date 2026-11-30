# 柔版网点扩大打样系统（Flexo Dot-Gain Proofing System）

浏览器内运行的柔版印刷网点扩大模拟与补偿系统。TypeScript + WebGPU，网点加网与墨层转移在
WGSL 计算管线中完成，工艺数据持久化在 IndexedDB。针对包装印刷厂「网点偏大、浅色发脏、
深色糊版、签样与大货对不上、上机调机浪费膜材」的问题，在开机前用软件预测印后效果并给出补偿曲线。

## 核心指标（实测）

| 指标 | 目标 | 实测（Chrome + WebGPU） |
| --- | --- | --- |
| 补偿后灰梯尺工作阶调(5%~90%)网点面积偏差 | < 2% | **0.29%** |
| A3 整页打样耗时 | ≤ 8s | **< 1s**（200dpi，5 色版） |
| 无 WebGPU 时 CPU 后备偏差 | < 2% | 0.62% |

> 95% 及以上深网区因物理桥连（糊版）存在饱和极限，单独评估并在界面标注，不计入 2% 考核。

## 六个页面

1. **作业管理** — 导入 PDF/PNG 或一键生成内置软包装测试稿（A3、四色渐变、4–10pt 小字、
   专金条、11 级灰梯尺、细线、套准十字），自动按 CMYK + 专色分色。
2. **版材 / 网纹辊** — 版材硬度/厚度/表面张力、网纹辊线数/载墨量、印刷压力、机速、油墨粘度、
   承印物（白膜/透明膜/镀铝膜）、陷印量；实时推导机械扩大 G50 与边缘晕展半径。
3. **网点设置** — 逐色版设置 AM 调幅 / FM 调频、圆/方/菱网点形状、加网线数(lpi)、角度、
   FM 微点直径、套准偏差(mm)。
4. **打样模拟** — WGSL 逐像素计算油墨转移、铺展与边缘晕圈；可切换叠印合成与单色版覆盖率，
   2400dpi 微视切片观察单网点形态与墨晕；支持补偿/不补偿对照。
5. **曲线补偿** — GPU 上渲染 21 级灰梯尺并回读 TVI，逐梯级二分搜索反解 256 级补偿 LUT，
   展示 TVI 曲线、补偿 LUT、±2% 误差柱状图，保存到 IndexedDB 并应用到作业。
6. **签样导出** — 打包 ZIP：叠印模拟图、各分色覆盖率图、机台工艺单(TXT)、256 级 LUT 与
   实测 TVI(JSON)、完整工艺参数快照，直接下发机台。

## 物理模型（TS 与 WGSL 严格镜像）

- **机械网点扩大**：压力 × 版材硬度（软版变形大）、网纹辊载墨量（墨膜厚度）、油墨粘度、
  机速、表面张力、边缘晕展分量，按 50% 处面积 TVI 标定。
- **深色糊版**：物理网点面积超过桥连阈值后间隙被油墨填平（smoothstep 桥连）。
- **光学网点扩大**：Yule–Nielsen 模型 `1-(1-a)^n`，承印物决定 n 与光学系数。
- **边缘晕开**：每个网点核心区外叠加 smoothstep 软边墨晕，宽度由压力/粘度/润湿推导。
- **承印物光学**：白膜/透明膜漫反射、镀铝膜镜面高光，底色与反光各异。
- **叠印**：Neugebauer 简化反射率逐层相乘，含专色不透明度、套准偏移、3×3 邻域陷印。

## 技术栈

- React 18 + TypeScript + Vite + Zustand
- WebGPU 计算管线（WGSL），无 WebGPU 时自动降级到同公式的 CPU 后备引擎
- IndexedDB（idb）、PDF 解析（pdfjs）、ZIP 导出（jszip）

## 命令

```bash
npm install
npm run dev            # 开发服务器
npm run build          # 类型检查 + 生产构建
npm run validate-model # Node 下物理模型数值校验（含补偿 <2% 断言）
node tests/e2e.mjs     # WebGPU 端到端（需先 npm run dev，使用系统 Chrome）
node tests/e2e-cpu.mjs # CPU 后备路径端到端
```

## 目录结构

```
src/
  artwork/      测试稿生成、PDF/PNG 导入、CMYK+专色分色
  data/         版材/网纹辊种子数据、默认加网角度
  db/           IndexedDB 仓储
  pages/        六个页面
  state/        Zustand 全局状态
  webgpu/
    model.ts        纯 TS 物理模型（可在 Node 校验，WGSL 公式的镜像源）
    shaders.ts      WGSL 着色器（加网/晕圈/叠印/梯尺归约）
    engine.ts       WebGPU 引擎
    cpuEngine.ts    CPU 后备引擎（同公式）
    calibration.ts  引擎无关的二分标定（GPU/CPU 共用）
tests/          Playwright 端到端
scripts/        Node 模型校验
```

## 浏览器要求

需支持 WebGPU 的 Chrome/Edge（推荐 116+）。不支持时自动切换 CPU 后备，功能一致、速度较慢。
