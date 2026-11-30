import React, { useMemo, useState } from 'react';
import {
  Spline,
  Play,
  CheckCircle2,
  ArrowRight,
  RotateCcw,
  Download,
  Loader2,
  AlertTriangle,
  TrendingUp,
  Gauge,
  Zap,
} from 'lucide-react';
import type { ChannelConfig, CompensationCurve } from '../../model/types';
import { useApp, updateJob, patchChannel, setPage, toast, setMetrics } from '../../state/store';
import { Badge, Metric, Segmented, Slider } from '../components/primitives';
import { ChannelTabs } from '../components/ChannelTabs';
import { ToneCurveChart, CurveLegend } from '../components/ToneCurveChart';
import { compensateChannel, measureChannel, syncPlates } from '../../sim/service';
import { buildLutFromModel, gainModelFor, maxResidualPct, targetLabel, MEASURE_TONES, targetTone, forwardTone } from '../../sim/physics';
import type { FlexoEngine } from '../../gpu/engine';
import { saveJob } from '../../db/store';

type Busy = { channelId: string; phase: 'measure' | 'solve' | 'verify' } | null;

export function CurvePage({ engine }: { engine: FlexoEngine | null }) {
  const job = useApp((s) => s.current);
  const gpu = useApp((s) => s.gpu);
  const [focus, setFocus] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [allBusy, setAllBusy] = useState(false);

  if (!job) return null;
  const ch = job.channels.find((c) => c.id === focus) ?? job.channels[0];
  if (!ch) return null;
  const comp = ch.compensation;
  const model = gainModelFor(ch, job.substrate, job.press);

  /** 单版补偿 */
  const runOne = async (channel: ChannelConfig) => {
    if (!job.artwork) {
      toast('warn', '请先导入稿件');
      return;
    }
    if (!engine) {
      // 降级：解析模型
      const lut = buildLutFromModel(model, channel.screening.target);
      const measured = MEASURE_TONES.map((t) => {
        const mech = t + model.gmax * 4 * t * (1 - t);
        return { x: t, y: Math.min(1, mech + model.optical * 4 * mech * (1 - mech)) };
      });
      const verified = MEASURE_TONES.map((t) => {
        const i = Math.round(t * 255);
        const p = lut[i];
        const mech = p + model.gmax * 4 * p * (1 - p);
        return { x: t, y: Math.min(1, mech + model.optical * 4 * mech * (1 - mech)) };
      });
      const curve: CompensationCurve = {
        lut,
        target: channel.screening.target,
        rawGain50: measuredAt50(measured),
        rawGainMax: Math.max(...measured.map((p) => (p.y - p.x) * 100)),
        maxResidual: maxResidualPct(verified, channel.screening.target),
        measured,
        verified,
        measuredAt: MEASURE_TONES,
        verifiedAt: MEASURE_TONES,
        applied: true,
        createdAt: Date.now(),
      };
      await patchChannel(channel.id, (c) => {
        c.compensation = curve;
        c.useLut = true;
      });
      return;
    }
    const idx = job.channels.findIndex((c) => c.id === channel.id);
    setBusy({ channelId: channel.id, phase: 'measure' });
    await syncPlates(engine, job);
    setBusy({ channelId: channel.id, phase: 'solve' });
    const res = await compensateChannel(engine, job, idx);
    setBusy({ channelId: channel.id, phase: 'verify' });
    const curve: CompensationCurve = {
      lut: res.lut,
      target: channel.screening.target,
      rawGain50: res.rawGain50,
      rawGainMax: res.rawGainMax,
      maxResidual: res.maxResidual,
      measured: res.measured,
      verified: res.verified,
      measuredAt: MEASURE_TONES,
      verifiedAt: MEASURE_TONES,
      applied: true,
      createdAt: Date.now(),
    };
    await patchChannel(channel.id, (c) => {
      c.compensation = curve;
      c.useLut = true;
    });
    await updateJob((j) => {
      j.status = j.status === 'draft' || j.status === 'proofed' ? 'compensated' : j.status;
      j.maxResidual = Math.max(...j.channels.map((c) => c.compensation?.maxResidual ?? 0));
      j.lastSimMs = res.ms;
    });
    setMetrics({ maxResidual: res.maxResidual, at: Date.now() });
    setBusy(null);
    toast('ok', `${channel.short} 补偿完成 · 残差 ${res.maxResidual.toFixed(2)}%`);
  };

  const runAll = async () => {
    setAllBusy(true);
    try {
      for (const c of job.channels) {
        if (!c.enabled) continue;
        await runOne(c);
      }
      toast('ok', '全部色版补偿完成');
    } finally {
      setAllBusy(false);
      setBusy(null);
    }
  };

  const clearLut = async (c: ChannelConfig) => {
    await patchChannel(c.id, (x) => {
      x.compensation = null;
      x.useLut = false;
    });
    toast('info', `${c.short} 已移除补偿`);
  };

  const exportCurves = async () => {
    const rows = ['channel,short,lpi,angle,target,gain50_before,maxResidual_after,lut_0,lut_25,lut_50,lut_75,lut_100'];
    for (const c of job.channels) {
      const cu = c.compensation;
      if (!cu) continue;
      const pick = (p: number) => cu.lut[Math.round(p * 255)].toFixed(4);
      rows.push(
        [
          c.id,
          c.short,
          c.screening.lpi,
          c.screening.angleDeg,
          targetLabel(c.screening.target),
          cu.rawGain50.toFixed(1),
          cu.maxResidual.toFixed(2),
          pick(0),
          pick(0.25),
          pick(0.5),
          pick(0.75),
          pick(1),
        ].join(','),
      );
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `${job.code}_curves.csv`);
    toast('ok', '补偿曲线已导出 CSV');
  };

  const worst = Math.max(0, ...job.channels.map((c) => (c.compensation ? c.compensation.maxResidual : 0)));
  const anyComp = job.channels.some((c) => c.compensation);
  const measured50 = comp ? comp.measured.find((p) => Math.abs(p.x - 0.5) < 0.03) : null;

  return (
    <div style={{ display: 'flex', height: '100%', minHeight: 0 }}>
      <div style={{ width: 210, borderRight: '1px solid var(--line-1)', background: 'var(--bg-1)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '12px 12px 8px', fontSize: 10, color: 'var(--fg-3)', textTransform: 'uppercase', letterSpacing: '.08em' }}>
          色版
        </div>
        <ChannelTabs channels={job.channels} active={ch.id} onSelect={setFocus} vertical />
        <div style={{ padding: 8 }}>
          <button className="btn primary sm" style={{ width: '100%' }} onClick={() => void runAll()} disabled={allBusy || !!busy || !job.artwork}>
            {allBusy ? <Loader2 size={12} className="spin" /> : <Zap size={12} />}
            {allBusy ? '补偿中…' : '全部色版补偿'}
          </button>
        </div>
        <div style={{ marginTop: 'auto', padding: 12, borderTop: '1px solid var(--line-1)' }} className="col gap-6">
          {job.channels.map((c) => (
            <div key={c.id} className="row spread" style={{ fontSize: 10 }}>
              <span className="row gap-4">
                <span style={{ width: 8, height: 8, borderRadius: 2, background: `rgb(${c.inkColor.r * 255},${c.inkColor.g * 255},${c.inkColor.b * 255})` }} />
                <span className="dim">{c.short}</span>
              </span>
              <span
                className="mono"
                style={{
                  color: c.compensation
                    ? c.compensation.maxResidual <= 2
                      ? 'var(--green)'
                      : 'var(--red)'
                    : 'var(--fg-3)',
                }}
              >
                {c.compensation ? `${c.compensation.maxResidual.toFixed(2)}%` : '—'}
              </span>
            </div>
          ))}
          <div className="hr" style={{ margin: '2px 0' }} />
          <div className="row spread" style={{ fontSize: 10 }}>
            <span className="dim">最差残差</span>
            <span className="mono" style={{ color: worst <= 2 && anyComp ? 'var(--green)' : 'var(--fg-2)', fontWeight: 600 }}>
              {anyComp ? `${worst.toFixed(2)}%` : '—'}
            </span>
          </div>
        </div>
      </div>

      <div className="scroll" style={{ flex: 1 }}>
        <div className="pad" style={{ maxWidth: 1180, margin: '0 auto' }}>
          {!job.artwork ? (
            <div className="banner warn">请先在「作业」页导入稿件，再进行曲线补偿。</div>
          ) : (
            <>
              {/* 顶部状态 */}
              <div className="card" style={{ marginBottom: 16 }}>
                <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 18, alignItems: 'center' }}>
                  <Metric label="色版" value={ch.short} sub={ch.name} />
                  <Metric label="目标曲线" value={targetLabel(ch.screening.target)} sub={`${ch.screening.lpi} lpi · ${ch.screening.angleDeg}°`} />
                  <Metric
                    label="补偿前 50% 扩大"
                    value={comp ? `+${comp.rawGain50.toFixed(1)}` : '—'}
                    unit={comp ? '%' : undefined}
                    sub={comp ? `峰值 +${comp.rawGainMax.toFixed(1)}%` : '尚未量测'}
                  />
                  <Metric
                    label="补偿后残差"
                    value={comp ? comp.maxResidual.toFixed(2) : '—'}
                    unit={comp ? '%' : undefined}
                    tone={comp ? (comp.maxResidual <= 2 ? 'ok' : comp.maxResidual <= 3 ? 'warn' : 'bad') : ''}
                    sub="灰梯尺最大偏差"
                  />
                  <Metric label="计算路径" value={gpu.available ? 'GPU' : '解析'} sub={gpu.available ? 'WGSL 网点量测' : '无 WebGPU'} />
                  <div className="col gap-6">
                    <button
                      className="btn primary"
                      onClick={() => void runOne(ch)}
                      disabled={!!busy || allBusy}
                      style={{ justifyContent: 'center' }}
                    >
                      {busy ? <Loader2 size={13} className="spin" /> : <Play size={13} />}
                      {busy ? phaseLabel(busy.phase) : comp ? '重新补偿' : '生成补偿曲线'}
                    </button>
                    {comp && (
                      <button className="btn sm" onClick={() => void clearLut(ch)} style={{ justifyContent: 'center' }}>
                        <RotateCcw size={12} /> 移除补偿
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.15fr 1fr', gap: 16 }}>
                {/* 曲线图 */}
                <div className="card">
                  <div className="card-head">
                    <Spline size={15} color="var(--accent)" />
                    <span className="card-title">网点扩大曲线</span>
                    <div className="card-actions">
                      <Badge kind={comp && comp.maxResidual <= 2 ? 'ok' : 'muted'}>
                        {comp ? `残差 ${comp.maxResidual.toFixed(2)}%` : '未补偿'}
                      </Badge>
                    </div>
                  </div>
                  <div className="card-body">
                    <ToneCurveChart
                      width={560}
                      height={330}
                      target={ch.screening.target}
                      measured={comp?.measured}
                      verified={comp?.verified}
                      lut={comp?.lut}
                      showLut={!!comp}
                      hoverTone={hover}
                      onHover={setHover}
                    />
                    <div style={{ marginTop: 10 }}>
                      <CurveLegend />
                    </div>
                  </div>
                </div>

                {/* 明细 */}
                <div className="col gap-16">
                  <div className="card">
                    <div className="card-head">
                      <Gauge size={14} color="var(--cyan)" />
                      <span className="card-title">量测明细</span>
                      {hover != null && <span className="card-sub mono">{Math.round(hover * 100)}%</span>}
                    </div>
                    <div style={{ maxHeight: 300, overflowY: 'auto' }}>
                      <table className="table">
                        <thead>
                          <tr>
                            <th className="num">网点</th>
                            <th className="num">目标</th>
                            <th className="num">补偿前</th>
                            <th className="num">补偿后</th>
                            <th className="num">残差</th>
                          </tr>
                        </thead>
                        <tbody>
                          {MEASURE_TONES.filter((t) => t > 0).map((t) => {
                            const before = comp?.measured.find((p) => Math.abs(p.x - t) < 1e-6)?.y;
                            const after = comp?.verified.find((p) => Math.abs(p.x - t) < 1e-6)?.y;
                            const tgt = targetTone(ch.screening.target, t);
                            const resid = after != null ? Math.abs(after - tgt) * 100 : null;
                            const hi = hover != null && Math.abs(hover - t) < 0.031;
                            return (
                              <tr key={t} style={{ background: hi ? 'var(--accent-soft)' : undefined }}>
                                <td className="num mono">{Math.round(t * 100)}</td>
                                <td className="num mono dim">{(tgt * 100).toFixed(1)}</td>
                                <td className="num mono" style={{ color: 'var(--accent)' }}>
                                  {before != null ? (before * 100).toFixed(1) : '—'}
                                </td>
                                <td className="num mono" style={{ color: 'var(--green)' }}>
                                  {after != null ? (after * 100).toFixed(1) : '—'}
                                </td>
                                <td
                                  className="num mono"
                                  style={{ color: resid != null ? (resid <= 2 ? 'var(--green)' : 'var(--red)') : 'var(--fg-3)' }}
                                >
                                  {resid != null ? `${resid.toFixed(2)}` : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-head">
                      <TrendingUp size={14} color="var(--green)" />
                      <span className="card-title">补偿 LUT</span>
                      <div className="card-actions">
                        <button className="btn ghost sm" onClick={() => void exportCurves()} disabled={!anyComp}>
                          <Download size={11} /> CSV
                        </button>
                      </div>
                    </div>
                    <div className="card-body">
                      {comp ? (
                        <>
                          <div className="row gap-12">
                            {[0, 0.25, 0.5, 0.75, 1].map((p) => (
                              <div key={p} className="metric" style={{ flex: 1 }}>
                                <span className="metric-label">{p * 100}% →</span>
                                <span className="mono" style={{ fontSize: 13, color: 'var(--violet)' }}>
                                  {(comp.lut[Math.round(p * 255)] * 100).toFixed(1)}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="banner ok" style={{ marginTop: 12, fontSize: 10.5 }}>
                            <CheckCircle2 size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                            <span>
                              256 项查表已应用：制版时按此 LUT 把目标面积换算为版上网点面积，印出后回到目标曲线。
                              {measured50 && ` 补偿前 50% 印出 ${(measured50.y * 100).toFixed(1)}%。`}
                            </span>
                          </div>
                        </>
                      ) : (
                        <div className="col gap-6" style={{ fontSize: 11, color: 'var(--fg-3)' }}>
                          <span>点击「生成补偿曲线」开始闭环量测：</span>
                          <span className="mono" style={{ fontSize: 10, lineHeight: 1.7 }}>
                            1. GPU 渲染灰梯尺 → 量测印出面积
                            <br />
                            2. 反解 256 项 LUT
                            <br />
                            3. 回灌 LUT 复测 → 残差
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* 全色版概览 */}
              <div className="card" style={{ marginTop: 16 }}>
                <div className="card-head">
                  <span className="card-title">全部色版</span>
                  <span className="card-sub">灰梯尺最大偏差需 ≤ 2%</span>
                  <div className="card-actions">
                    <button className="btn sm" onClick={() => void runAll()} disabled={allBusy || !!busy}>
                      {allBusy ? <Loader2 size={11} className="spin" /> : <Zap size={11} />}
                      全部补偿
                    </button>
                  </div>
                </div>
                <table className="table">
                  <thead>
                    <tr>
                      <th>色版</th>
                      <th>加网</th>
                      <th className="num">50% 扩大（模型）</th>
                      <th className="num">补偿前 50%</th>
                      <th className="num">补偿后残差</th>
                      <th>状态</th>
                      <th style={{ width: 90 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {job.channels.map((c) => {
                      const cu = c.compensation;
                      const g = gainModelFor(c, job.substrate, job.press);
                      const modelGain50 = (forwardTone(0.5, g) - 0.5) * 100;
                      return (
                        <tr key={c.id}>
                          <td>
                            <span className="row gap-6">
                              <span style={{ width: 11, height: 11, borderRadius: 3, background: `rgb(${c.inkColor.r * 255},${c.inkColor.g * 255},${c.inkColor.b * 255})` }} />
                              {c.name}
                            </span>
                          </td>
                          <td className="mono dim" style={{ fontSize: 10.5 }}>
                            {c.screening.kind.toUpperCase()} {c.screening.lpi}lpi {c.screening.kind === 'am' ? `${c.screening.angleDeg}°` : ''}
                          </td>
                          <td className="num mono">+{modelGain50.toFixed(1)}%</td>
                          <td className="num mono" style={{ color: 'var(--accent)' }}>
                            {cu ? `+${cu.rawGain50.toFixed(1)}%` : '—'}
                          </td>
                          <td className="num mono" style={{ color: cu ? (cu.maxResidual <= 2 ? 'var(--green)' : 'var(--red)') : 'var(--fg-3)' }}>
                            {cu ? `${cu.maxResidual.toFixed(2)}%` : '—'}
                          </td>
                          <td>
                            {cu ? (
                              cu.maxResidual <= 2 ? (
                                <Badge kind="ok">
                                  <CheckCircle2 size={9} /> 达标
                                </Badge>
                              ) : (
                                <Badge kind="bad">
                                  <AlertTriangle size={9} /> 超差
                                </Badge>
                              )
                            ) : (
                              <Badge kind="muted">未补偿</Badge>
                            )}
                          </td>
                          <td>
                            <button className="btn sm ghost" onClick={() => void runOne(c)} disabled={!!busy || allBusy}>
                              <Play size={10} /> 计算
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="row spread" style={{ marginTop: 16 }}>
                <span className="dim" style={{ fontSize: 11 }}>
                  补偿基于 GPU 实测响应曲线反解，回灌复测后残差即为真实印刷偏差。
                </span>
                <div className="row gap-8">
                  <button className="btn" onClick={() => setPage('proof')}>
                    返回打样
                  </button>
                  <button className="btn primary" onClick={() => setPage('signoff')} disabled={!anyComp}>
                    进入签样 <ArrowRight size={13} />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function measuredAt50(pts: { x: number; y: number }[]): number {
  const p = pts.find((q) => Math.abs(q.x - 0.5) < 0.03);
  return p ? (p.y - p.x) * 100 : 0;
}

function phaseLabel(p: 'measure' | 'solve' | 'verify'): string {
  return p === 'measure' ? '量测中…' : p === 'solve' ? '反解 LUT…' : '复测中…';
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

// 保留供后续扩展
void saveJob;
void Slider;
void Segmented;
