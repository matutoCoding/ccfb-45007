import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Grid2x2, ArrowRight, Target, Circle, Square, Diamond, Minus, Plus, Palette, Copy, Sparkles } from 'lucide-react';
import type { ChannelConfig, ScreenKind, ScreeningConfig, SpotShape, TargetKind } from '../../model/types';
import { useApp, updateJob, patchChannel, setPage, toast } from '../../state/store';
import { Slider, Field, Segmented, Badge, Metric, Switch } from '../components/primitives';
import { ChannelTabs } from '../components/ChannelTabs';
import { coverageCPU, buildToneTable, softEdges, cellSizeMm, SHAPE_LABELS } from '../../gpu/tone';
import { computeEdgeGrowthMm, featureSizeMm, gainModelFor, targetLabel, targetTone, forwardTone, type GainModel } from '../../sim/physics';
import { round } from '../../lib/math';
import { spotChannel } from '../../model/presets';

const SHAPES: { v: SpotShape; label: string; icon: React.ReactNode }[] = [
  { v: 'round', label: '圆', icon: <Circle size={13} /> },
  { v: 'ellipse', label: '椭圆', icon: <span style={{ fontSize: 12 }}>⬭</span> },
  { v: 'square', label: '方', icon: <Square size={12} /> },
  { v: 'diamond', label: '菱', icon: <Diamond size={11} /> },
  { v: 'line', label: '线', icon: <Minus size={13} /> },
];

export function ScreenPage() {
  const job = useApp((s) => s.current);
  const [focus, setFocus] = useState<string | null>(null);
  if (!job) return null;
  const ch = job.channels.find((c) => c.id === focus) ?? job.channels[0];
  if (!ch) return null;

  const setScr = (patch: Partial<ScreeningConfig>) =>
    void patchChannel(ch.id, (c) => {
      Object.assign(c.screening, patch);
    });

  const m = gainModelFor(ch, job.substrate, job.press);
  const cell = cellSizeMm(ch.screening.lpi);
  const delta = computeEdgeGrowthMm(ch.plate, ch.anilox, job.press, job.substrate);

  const applyAll = async () => {
    await updateJob((j) => {
      j.channels.forEach((c) => {
        if (c.id === ch.id) return;
        c.screening = {
          ...c.screening,
          kind: ch.screening.kind,
          lpi: ch.screening.lpi,
          shape: ch.screening.shape,
          ellipseRatio: ch.screening.ellipseRatio,
          fmGrainUm: ch.screening.fmGrainUm,
          grain: ch.screening.grain,
          target: { ...ch.screening.target },
          // 保留各自角度（分色角度）
        };
      });
    });
    toast('ok', '加网方式与目标已同步到其它色版（角度各自保留）');
  };

  const hasSpot = job.channels.some((c) => c.kind === 'spot');
  const addSpot = async () => {
    const sc = spotChannel();
    await updateJob((j) => {
      if (j.channels.length >= 8 || j.channels.some((c) => c.kind === 'spot')) return;
      j.channels.push(sc);
    });
    toast('ok', '已添加专色绿版（Pantone 348C）');
  };

  return (
    <div style={{ display: 'flex', height: '100%', minHeight: 0 }}>
      <div style={{ width: 200, borderRight: '1px solid var(--line-1)', background: 'var(--bg-1)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '12px 12px 8px', fontSize: 10, color: 'var(--fg-3)', textTransform: 'uppercase', letterSpacing: '.08em' }}>
          色版
        </div>
        <ChannelTabs channels={job.channels} active={ch.id} onSelect={setFocus} vertical />
        <div style={{ padding: 8 }}>
          <button className="btn sm" style={{ width: '100%' }} onClick={() => void addSpot()} disabled={hasSpot || job.channels.length >= 8}>
            <Palette size={12} /> {hasSpot ? '已有专色版' : '添加专色版'}
          </button>
        </div>
        <div style={{ marginTop: 'auto', padding: 12, borderTop: '1px solid var(--line-1)' }}>
          <div className="col gap-5" style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>
            <span className="row spread">
              <span>网穴</span>
              <span className="mono">{(cell * 1000).toFixed(0)} µm</span>
            </span>
            <span className="row spread">
              <span>50% 印出</span>
              <span className="mono" style={{ color: 'var(--accent)' }}>
                {(forwardTone(0.5, m) * 100).toFixed(1)}%
              </span>
            </span>
            <span className="row spread">
              <span>50% 扩大</span>
              <span className="mono" style={{ color: 'var(--amber)' }}>
                +{((forwardTone(0.5, m) - 0.5) * 100).toFixed(1)}%
              </span>
            </span>
          </div>
        </div>
      </div>

      <div className="scroll" style={{ flex: 1 }}>
        <div className="pad" style={{ maxWidth: 1180, margin: '0 auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '380px 1fr', gap: 16 }}>
            {/* 左列参数 */}
            <div className="col gap-16">
              <div className="card">
                <div className="card-head">
                  <Grid2x2 size={15} color="var(--accent)" />
                  <span className="card-title">加网</span>
                  <div className="card-actions">
                    <button className="btn ghost sm" onClick={() => void applyAll()}>
                      <Copy size={11} /> 同步
                    </button>
                  </div>
                </div>
                <div className="card-body col gap-14">
                  <Field label="加网方式">
                    <Segmented
                      value={ch.screening.kind}
                      options={[
                        { value: 'am' as ScreenKind, label: '调幅 AM', title: '固定网穴，网点大小变化' },
                        { value: 'fm' as ScreenKind, label: '调频 FM', title: '固定微点，密度变化' },
                        { value: 'hybrid' as ScreenKind, label: '混合', title: 'AM 骨架 + FM 抖动' },
                      ]}
                      onChange={(v) => setScr({ kind: v })}
                    />
                  </Field>

                  {ch.screening.kind !== 'fm' && (
                    <Slider
                      label="加网线数"
                      hint="lpi"
                      min={40}
                      max={200}
                      step={1}
                      value={ch.screening.lpi}
                      format={(v) => `${v}`}
                      onChange={(v) => setScr({ lpi: v })}
                      marks={[{ at: 40, label: '40' }, { at: 133, label: '133' }, { at: 200, label: '200' }]}
                    />
                  )}

                  {ch.screening.kind !== 'fm' && (
                    <Slider
                      label="网点角度"
                      hint="°"
                      min={0}
                      max={90}
                      step={1}
                      value={ch.screening.angleDeg}
                      format={(v) => `${v}°`}
                      onChange={(v) => setScr({ angleDeg: v })}
                    />
                  )}

                  {ch.screening.kind === 'fm' && (
                    <Slider
                      label="颗粒直径"
                      hint="µm"
                      min={10}
                      max={60}
                      step={1}
                      value={ch.screening.fmGrainUm}
                      format={(v) => `${v}`}
                      onChange={(v) => setScr({ fmGrainUm: v })}
                    />
                  )}

                  {ch.screening.kind === 'hybrid' && (
                    <>
                      <Slider
                        label="颗粒直径"
                        hint="µm"
                        min={10}
                        max={60}
                        step={1}
                        value={ch.screening.fmGrainUm}
                        format={(v) => `${v}`}
                        onChange={(v) => setScr({ fmGrainUm: v })}
                      />
                      <Slider
                        label="FM 拌和量"
                        hint="0=纯AM 1=纯FM"
                        min={0}
                        max={0.4}
                        step={0.01}
                        value={ch.screening.grain}
                        format={(v) => v.toFixed(2)}
                        onChange={(v) => setScr({ grain: v })}
                      />
                    </>
                  )}

                  {ch.screening.kind !== 'fm' && (
                    <Field label="网点形状">
                      <div className="row gap-4 wrap">
                        {SHAPES.map((s) => (
                          <button
                            key={s.v}
                            onClick={() => setScr({ shape: s.v })}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 4,
                              padding: '4px 9px',
                              borderRadius: 5,
                              cursor: 'pointer',
                              fontSize: 11,
                              border: `1px solid ${ch.screening.shape === s.v ? 'var(--accent)' : 'var(--line-2)'}`,
                              background: ch.screening.shape === s.v ? 'var(--accent-soft)' : 'var(--bg-0)',
                              color: ch.screening.shape === s.v ? 'var(--accent)' : 'var(--fg-2)',
                            }}
                          >
                            {s.icon}
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </Field>
                  )}

                  {ch.screening.shape === 'ellipse' && ch.screening.kind !== 'fm' && (
                    <Slider
                      label="椭圆长宽比"
                      hint="<1 竖长 · >1 横长"
                      min={0.5}
                      max={2}
                      step={0.05}
                      value={ch.screening.ellipseRatio}
                      format={(v) => v.toFixed(2)}
                      onChange={(v) => setScr({ ellipseRatio: v })}
                    />
                  )}
                </div>
              </div>

              <div className="card">
                <div className="card-head">
                  <Target size={15} color="var(--cyan)" />
                  <span className="card-title">灰梯尺目标</span>
                </div>
                <div className="card-body col gap-12">
                  <Segmented
                    value={ch.screening.target.kind}
                    options={[
                      { value: 'iso' as TargetKind, label: 'ISO 12647' },
                      { value: 'gain50' as TargetKind, label: 'TVI 50%' },
                      { value: 'linear' as TargetKind, label: '线性' },
                    ]}
                    onChange={(v) => setScr({ target: { ...ch.screening.target, kind: v } })}
                  />
                  {ch.screening.target.kind === 'gain50' && (
                    <Slider
                      label="50% 目标扩大"
                      hint="%"
                      min={0}
                      max={30}
                      step={1}
                      value={ch.screening.target.gain50 ?? 15}
                      format={(v) => `+${v}%`}
                      onChange={(v) => setScr({ target: { kind: 'gain50', gain50: v } })}
                    />
                  )}
                  <div className="banner info" style={{ fontSize: 10.5 }}>
                    目标：{targetLabel(ch.screening.target)}。补偿曲线会把实际印出面积拉回这条曲线。
                  </div>
                  <TargetStrip target={ch.screening.target} />
                </div>
              </div>
            </div>

            {/* 右列预览 */}
            <div className="col gap-16">
              <div className="card">
                <div className="card-head">
                  <span className="card-title">网点预览</span>
                  <span className="card-sub">
                    {SHAPE_LABELS[ch.screening.shape]} · {ch.screening.lpi} lpi · {ch.screening.angleDeg}°
                    {ch.screening.kind === 'fm' ? ` · FM ${ch.screening.fmGrainUm}µm` : ''}
                  </span>
                  <div className="card-actions">
                    <Badge kind="muted">印出</Badge>
                  </div>
                </div>
                <div className="card-body">
                  <SpotPattern channel={ch} delta={delta} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div className="card">
                  <div className="card-head">
                    <span className="card-title">网点面积 → 印出直径</span>
                  </div>
                  <div className="card-body">
                    <DiameterTable channel={ch} model={m} />
                  </div>
                </div>
                <div className="card">
                  <div className="card-head">
                    <span className="card-title">扩大预测</span>
                  </div>
                  <div className="card-body col gap-10">
                    <div className="row gap-16">
                      <Metric label="峰值 (≈50%)" value={`+${(m.gmax * 100).toFixed(1)}`} unit="%" tone={m.gmax > 0.2 ? 'warn' : 'ok'} />
                      <Metric label="边缘 δ" value={(delta * 1000).toFixed(1)} unit="µm" />
                      <Metric label="特征尺寸" value={(featureSizeMm(ch.screening) * 1000).toFixed(0)} unit="µm" />
                    </div>
                    <GainBars model={m} />
                    <span style={{ fontSize: 10, color: 'var(--fg-3)', lineHeight: 1.5 }}>
                      调频网点因颗粒细小，相对扩大更明显；但人眼看的是平均密度，故实测扩大通常略低于调幅。
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="row spread" style={{ marginTop: 18 }}>
            <span className="dim" style={{ fontSize: 11 }}>
              灰色虚线为网穴边界；橙色为印出网点（含压力/版材造成的边缘铺展）。
            </span>
            <button className="btn primary" onClick={() => setPage('proof')}>
              开始打样 <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 网点图案预览                                                         */
/* ------------------------------------------------------------------ */

function SpotPattern({ channel, delta }: { channel: ChannelConfig; delta: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const W = 620;
  const H = 300;
  const tones = Array.from({ length: 12 }, (_, i) => (i + 1) / 13);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = W * dpr;
    cv.height = H * dpr;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#f5f2ea';
    ctx.fillRect(0, 0, W, H);

    const s = channel.screening;
    const cell = 25.4 / Math.max(20, s.lpi);
    // 每个色块显示 4.5 个网穴宽
    const strip = W / tones.length;
    const zoom = strip * 0.82 / (cell * 4.5);
    const table = buildToneTable({
      kind: s.kind,
      shape: s.shape,
      ratio: s.ellipseRatio,
      deform: s.kind === 'fm' ? 0 : 0,
      ...softEdges(delta, featureSizeMm(s)),
      fmGrainUm: s.fmGrainUm,
      grain: s.grain,
    });
    const ink = channel.inkColor;
    const dpi = 96 * 4; // 内部超采样

    for (let ti = 0; ti < tones.length; ti++) {
      const t = tones[ti];
      const x0 = ti * strip;
      const printed = Math.min(1, t + (delta / cell) * 4 * t * (1 - t));
      // 用 imageData 逐像素渲染（保证与 WGSL 同构）
      const pxW = Math.round(strip * 2);
      const pxH = Math.round(H * 2);
      const img = ctx.createImageData(pxW, pxH);
      const mmPerPx = (cell * 4.5) / pxW;
      for (let y = 0; y < pxH; y++) {
        for (let x = 0; x < pxW; x++) {
          const cov = coverageCPU(x * mmPerPx, y * mmPerPx, printed, table, {
            lpi: s.lpi,
            angleDeg: s.angleDeg,
            kind: s.kind,
            shape: s.shape,
            ratio: s.ellipseRatio,
            deform: 0,
            fmGrainUm: s.fmGrainUm,
            grain: s.grain,
          }, dpi);
          const j = (y * pxW + x) * 4;
          // 纸色 + 油墨覆盖率（简单减色）
          img.data[j] = (245 * (1 - cov) + 245 * ink.r * cov);
          img.data[j + 1] = (242 * (1 - cov) + 242 * ink.g * cov);
          img.data[j + 2] = (234 * (1 - cov) + 234 * ink.b * cov);
          img.data[j + 3] = 255;
        }
      }
      // 绘制到临时 canvas 再缩小
      const tmp = document.createElement('canvas');
      tmp.width = pxW;
      tmp.height = pxH;
      tmp.getContext('2d')!.putImageData(img, 0, 0);
      ctx.drawImage(tmp, x0, 0, strip, H);
      ctx.strokeStyle = 'rgba(0,0,0,.08)';
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0, H);
      ctx.stroke();
      // 标注
      ctx.fillStyle = 'rgba(20,20,24,.75)';
      ctx.font = '10px var(--mono, monospace)';
      ctx.textAlign = 'center';
      ctx.fillText(`${Math.round(t * 100)}%`, x0 + strip / 2, H - 6);
    }
    ctx.textAlign = 'left';
  }, [channel.screening, channel.inkColor, delta, W, H]);

  return (
    <div className="col gap-8">
      <canvas ref={ref} style={{ width: W, height: H, maxWidth: '100%', borderRadius: 6, border: '1px solid var(--line-2)' }} />
      <div className="row spread" style={{ fontSize: 10, color: 'var(--fg-3)' }}>
        <span>13 级网点（5%–95%），每格约 {cellSizeMm(channel.screening.lpi).toFixed(3)}mm 网穴 × 4.5</span>
        <span className="mono">放大观察边缘墨晕 →</span>
      </div>
    </div>
  );
}

/** 直径表 */
function DiameterTable({ channel, model }: { channel: ChannelConfig; model: GainModel }) {
  const s = channel.screening;
  const cell = cellSizeMm(s.lpi);
  const rows = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95];
  return (
    <table className="table">
      <thead>
        <tr>
          <th>网点</th>
          <th className="num">设计面积</th>
          <th className="num">印出面积</th>
          <th className="num">面积增量</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => {
          // 与打样模型同一前向响应：用印出面积反推等效直径
          const printed = forwardTone(t, model);
          const eqArea = printed * cell * cell;
          const d1 = 2 * Math.sqrt(eqArea / Math.PI);
          const pct = (printed - t) * 100; // 绝对百分点，与「扩大预测」一致
          return (
            <tr key={t}>
              <td className="mono">{Math.round(t * 100)}%</td>
              <td className="num mono">{(t * 100).toFixed(0)}%</td>
              <td className="num mono" style={{ color: 'var(--accent)' }}>
                {(printed * 100).toFixed(1)}%
              </td>
              <td className="num mono" style={{ color: pct > 14 ? 'var(--red)' : 'var(--amber)' }}>
                +{pct.toFixed(1)}pt
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** 扩大柱状 */
function GainBars({ model }: { model: ReturnType<typeof gainModelFor> }) {
  const tones = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
  return (
    <div className="row gap-2" style={{ alignItems: 'flex-end', height: 90, gap: 3 }}>
      {tones.map((t) => {
        const out = forwardTone(t, model);
        const g = (out - t) * 100;
        const h = Math.min(76, (g / 32) * 76);
        return (
          <div key={t} className="col center" style={{ gap: 3, flex: 1 }}>
            <span style={{ fontSize: 8.5, color: 'var(--fg-3)', fontFamily: 'var(--mono)' }}>{g.toFixed(0)}</span>
            <div
              style={{
                width: '100%',
                height: Math.max(2, h),
                background: g > 20 ? 'var(--red)' : g > 13 ? 'var(--amber)' : 'var(--accent)',
                borderRadius: '2px 2px 0 0',
                opacity: 0.85,
              }}
            />
            <span style={{ fontSize: 8, color: 'var(--fg-3)', fontFamily: 'var(--mono)' }}>{(t * 100).toFixed(0)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** 目标曲线缩略条 */
function TargetStrip({ target }: { target: ScreeningConfig['target'] }) {
  const pts = useMemo(() => {
    const arr: string[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      arr.push(`${(t * 100).toFixed(1)},${(100 - targetTone(target, t) * 100).toFixed(1)}`);
    }
    return arr.join(' ');
  }, [target]);
  return (
    <svg viewBox="0 0 100 100" style={{ width: '100%', height: 110, background: 'var(--bg-0)', borderRadius: 5 }}>
      {[25, 50, 75].map((v) => (
        <g key={v}>
          <line x1={v} y1={0} x2={v} y2={100} stroke="var(--line-1)" strokeWidth={0.6} />
          <line x1={0} y1={v} x2={100} y2={v} stroke="var(--line-1)" strokeWidth={0.6} />
        </g>
      ))}
      <polyline points="0,100 100,0" fill="none" stroke="var(--line-2)" strokeWidth={0.8} strokeDasharray="2 2" />
      <polyline points={pts} fill="none" stroke="var(--cyan)" strokeWidth={1.6} />
    </svg>
  );
}
