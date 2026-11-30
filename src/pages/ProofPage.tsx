import { useEffect, useMemo, useRef, useState } from 'react';
import { useCurrentJob, useStore } from '../state/store';
import { EmptyHint, Field, InkDot, Kpi, NumberField } from '../components/Controls';
import { getCachedArtwork } from './JobsPage';
import { prepareProof, runProof, engineInstance } from '../webgpu/useEngine';
import { deriveModelParams } from '../webgpu/model';
import type { ProofOutput } from '../webgpu/engine';
import type { ModelParams } from '../types';

interface MicroState {
  inkId: string;
  area: number;
  url: string;
  size: number;
}

export default function ProofPage() {
  const job = useCurrentJob();
  const engineMode = useStore((s) => s.engineMode);
  const curves = useStore((s) => s.curves);
  const showToast = useStore((s) => s.showToast);
  const [outputDpi, setOutputDpi] = useState(200);
  const [applyCurve, setApplyCurve] = useState(true);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ProofOutput | null>(null);
  const [view, setView] = useState<string>('composite');
  const [micro, setMicro] = useState<MicroState | null>(null);
  const [microArea, setMicroArea] = useState(0.5);
  const [microInk, setMicroInk] = useState('');
  const abortRef = useRef(false);

  const artwork = job ? getCachedArtwork(job.id) : undefined;

  // 切作业时清理旧结果
  useEffect(() => {
    setResult(null);
    setMicro(null);
  }, [job?.id]);

  const activeSeps = useMemo(() => job?.separations.filter((s) => s.enabled) ?? [], [job]);
  const luts = useMemo(() => {
    const m = new Map<string, number[]>();
    if (applyCurve) for (const c of curves) m.set(c.inkId, c.lut);
    return m;
  }, [curves, applyCurve]);

  if (!job) {
    return (
      <div>
        <h2 className="page-title">打样模拟</h2>
        <EmptyHint text="请先在作业管理页选择作业" />
      </div>
    );
  }
  if (!artwork) {
    return (
      <div>
        <h2 className="page-title">打样模拟</h2>
        <EmptyHint text="当前会话没有缓存的稿件位图，请回到作业管理页重新生成测试稿或重新导入文件" />
      </div>
    );
  }

  async function runSimulation() {
    if (!job) return;
    setRunning(true);
    abortRef.current = false;
    const t0 = performance.now();
    try {
      const prepared = await prepareProof(job, artwork!, luts, outputDpi);
      const out = await runProof(engineMode === 'gpu' ? 'gpu' : 'cpu', prepared.input);
      if (abortRef.current) return;
      setResult(out);
      setView('composite');
      if (!microInk) setMicroInk(activeSeps[0]?.inkId ?? '');
      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      showToast(`打样完成，用时 ${secs}s（${out.timing.totalMs.toFixed(0)}ms）`);
    } catch (e) {
      showToast(`打样失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(false);
    }
  }

  async function renderMicro() {
    if (!job || !microInk) return;
    const sep = job.separations.find((s) => s.inkId === microInk)!;
    const engine = engineInstance();
    const plates = useStore.getState().plates;
    const aniloxList = useStore.getState().anilox;
    const plate = plates.find((p) => p.id === job.process.plateId) ?? plates[0];
    const anilox = aniloxList.find((a) => a.id === job.process.aniloxId) ?? aniloxList[0];
    const mp: ModelParams = deriveModelParams(sep.screen, plate, anilox, job.process);
    const lut = luts.get(microInk);
    const bmp = await engine.microView(mp, sep.screen.angleDeg, lut, microArea, 6);
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0);
    const url = URL.createObjectURL(await canvas.convertToBlob({ type: 'image/png' }));
    setMicro({ inkId: microInk, area: microArea, url, size: bmp.width });
  }

  const channelMap = new Map(result?.channels.map((c) => [c.inkId, c.bitmap]) ?? []);
  const shownBitmap = view === 'composite' ? result?.composite : channelMap.get(view);
  const [shownUrl, setShownUrl] = useState<string>('');

  useEffect(() => {
    let revoke: string | null = null;
    if (shownBitmap) {
      blobOf(shownBitmap).then((blob) => {
        const url = URL.createObjectURL(blob);
        revoke = url;
        setShownUrl(url);
      });
    } else {
      setShownUrl('');
    }
    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [shownBitmap]);

  return (
    <div>
      <h2 className="page-title">打样模拟</h2>
      <p className="page-sub">
        WGSL 计算每个网点的油墨转移与铺展，放大可见边缘晕开；支持专色叠印、陷印与套准偏差
      </p>

      <div className="card">
        <div className="grid cols-4">
          <NumberField label="输出分辨率" unit="dpi" min={100} max={300} step={10} value={outputDpi} onChange={setOutputDpi} />
          <Field label={`输出像素（${Math.round((job.widthMm / 25.4) * outputDpi)}×${Math.round((job.heightMm / 25.4) * outputDpi)}）`}>
            <input readOnly value={`A3 @${outputDpi}dpi`} />
          </Field>
          <Field label="补偿曲线">
            <select value={applyCurve ? 'on' : 'off'} onChange={(e) => setApplyCurve(e.target.value === 'on')}>
              <option value="on">应用最新补偿曲线（{curves.length} 条色版曲线）</option>
              <option value="off">不补偿（模拟上机原样，可见明显扩大）</option>
            </select>
          </Field>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button className="btn" style={{ width: '100%' }} disabled={running} onClick={runSimulation}>
              {running ? '模拟计算中…' : '▶ 运行打样模拟'}
            </button>
          </div>
        </div>
        <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>
          性能预算：A3 整页 ≤ 8s。当前引擎：{engineMode === 'gpu' ? 'WebGPU 计算管线' : 'CPU 后备（较慢）'}
        </div>
      </div>

      {result && (
        <div className="grid cols-4">
          <Kpi label="总耗时" value={`${(result.timing.totalMs / 1000).toFixed(2)}s`} tone={result.timing.totalMs <= 8000 ? 'good' : 'warn'} sub="预算 8s" />
          <Kpi
            label="色版加网"
            value={`${(result.timing.perSepMs.reduce((a, b) => a + b, 0) / 1000).toFixed(2)}s`}
            sub={`${result.timing.perSepMs.length} 个色版`}
          />
          <Kpi label="叠印合成" value={`${(result.timing.compositeMs / 1000).toFixed(2)}s`} />
          <Kpi
            label="性能判定"
            value={result.timing.totalMs <= 8000 ? '达标' : '超预算'}
            tone={result.timing.totalMs <= 8000 ? 'good' : 'bad'}
            sub="A3 整页模拟"
          />
        </div>
      )}

      <div className="card">
        <div className="row spread">
          <h3 style={{ margin: 0 }}>模拟结果</h3>
          <div className="row">
            <button
              className={`btn small ${view === 'composite' ? '' : 'ghost'}`}
              onClick={() => setView('composite')}
              disabled={!result}
            >
              叠印合成
            </button>
            {activeSeps.map((sep) => {
              const ink = job.inks.find((i) => i.id === sep.inkId)!;
              return (
                <button
                  key={sep.inkId}
                  className={`btn small ghost ${view === sep.inkId ? 'active' : ''}`}
                  onClick={() => setView(sep.inkId)}
                  disabled={!result}
                  title={ink.name}
                >
                  <span className="tag-ink">
                    <InkDot rgb={ink.color} />
                    {sep.inkId.replace('SPOT-', '')}
                  </span>
                </button>
              );
            })}
            {result && (
              <button
                className="btn small ghost"
                onClick={async () => {
                  const url = URL.createObjectURL(await blobOf(result.composite));
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${job.name}-proof.png`;
                  a.click();
                }}
              >
                下载 PNG
              </button>
            )}
          </div>
        </div>

        {!result ? (
          <div style={{ marginTop: 14 }}>
            <EmptyHint text="设置参数后点击「运行打样模拟」" />
          </div>
        ) : (
          <div className="canvas-frame" style={{ marginTop: 14 }}>
            {shownUrl && <img src={shownUrl} alt="打样结果" />}
          </div>
        )}
      </div>

      {/* 微视网点 */}
      <div className="card">
        <h3>微视网点（2400dpi 切片，观察单网点形态与边缘晕开）</h3>
        <div className="grid cols-4">
          <Field label="色版">
            <select value={microInk} onChange={(e) => setMicroInk(e.target.value)}>
              {activeSeps.map((sep) => (
                <option key={sep.inkId} value={sep.inkId}>
                  {job.inks.find((i) => i.id === sep.inkId)?.name}
                </option>
              ))}
            </select>
          </Field>
          <NumberField label="目标网点面积" unit="%" min={2} max={98} value={Math.round(microArea * 100)} onChange={(v) => setMicroArea(v / 100)} />
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button className="btn ghost" onClick={renderMicro} style={{ width: '100%' }}>渲染微视切片</button>
          </div>
          <div className="kpi">
            <div className="l">说明</div>
            <div style={{ fontSize: 12, color: 'var(--fg-dim)' }}>
              亮核 = 实着墨区，软边 = 油墨晕圈；切换补偿曲线可观察网点缩小
            </div>
          </div>
        </div>
        {micro && (
          <div style={{ marginTop: 14 }} className="row">
            <div className="canvas-frame" style={{ width: 320 }}>
              <img src={micro.url} alt="微视网点" style={{ imageRendering: 'pixelated' }} />
            </div>
            <div className="muted" style={{ fontSize: 12, maxWidth: 360 }}>
              切片 {micro.size}×{micro.size}px @2400dpi，约 {((micro.size / 2400) * 25.4).toFixed(2)}mm 视场，
              目标面积 {(micro.area * 100).toFixed(0)}%，色版 {micro.inkId}
              {luts.has(micro.inkId) ? '（已应用补偿 LUT）' : '（未补偿）'}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

async function blobOf(bmp: ImageBitmap): Promise<Blob> {
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}
