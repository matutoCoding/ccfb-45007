import React, { useMemo, useState } from 'react';
import { Gauge, Droplets, Waves, ArrowRight, Info, CircleDot } from 'lucide-react';
import type { ChannelConfig } from '../../model/types';
import { useApp, updateJob, patchChannel, setPage, toast } from '../../state/store';
import { Slider, Field, Segmented, NumberInput, Badge, Metric } from '../components/primitives';
import { PLATE_LABELS, PLATE_PRESETS, ANILOX_LABELS, ANILOX_PRESETS, SUBSTRATE_PRESETS } from '../../model/presets';
import { computeEdgeGrowthMm, featureSizeMm, gainModelFor, inkDensityFactor, forwardTone, type GainModel } from '../../sim/physics';
import { aniloxCellGeometry, cellSizeMm, dotDiameterMm } from '../../gpu/tone';
import { ChannelTabs } from '../components/ChannelTabs';
import { round } from '../../lib/math';

export function PlatePage() {
  const job = useApp((s) => s.current);
  const [focus, setFocus] = useState<string | null>(null);
  if (!job) return null;
  const ch = job.channels.find((c) => c.id === focus) ?? job.channels[0];
  if (!ch) return null;

  const m = gainModelFor(ch, job.substrate, job.press);
  const delta = computeEdgeGrowthMm(ch.plate, ch.anilox, job.press, job.substrate);
  const p = featureSizeMm(ch.screening);
  const cell = cellSizeMm(ch.screening.lpi);
  const aniloxGeo = aniloxCellGeometry(ch.anilox.linePerCm, ch.anilox.volumeCm3m2);
  const ink = inkDensityFactor(ch.anilox, ch.plate);

  const setPlate = (patch: Partial<ChannelConfig['plate']>) =>
    void patchChannel(ch.id, (c) => {
      Object.assign(c.plate, patch);
    });
  const setAnilox = (patch: Partial<ChannelConfig['anilox']>) =>
    void patchChannel(ch.id, (c) => {
      Object.assign(c.anilox, patch);
    });
  const setPress = (patch: Partial<typeof job.press>) =>
    void updateJob((j) => {
      Object.assign(j.press, patch);
    });

  const applyToAll = async (which: 'plate' | 'anilox' | 'press') => {
    await updateJob((j) => {
      if (which === 'plate') j.channels.forEach((c) => (c.plate = { ...ch.plate }));
      if (which === 'anilox') j.channels.forEach((c) => (c.anilox = { ...ch.anilox }));
      // press 是作业级，天然全局
    });
    toast('ok', which === 'plate' ? '版材参数已应用到全部色版' : '网纹辊参数已应用到全部色版');
  };

  return (
    <div style={{ display: 'flex', height: '100%', minHeight: 0 }}>
      {/* 左：色版选择 */}
      <div style={{ width: 200, borderRight: '1px solid var(--line-1)', background: 'var(--bg-1)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '12px 12px 8px', fontSize: 10, color: 'var(--fg-3)', textTransform: 'uppercase', letterSpacing: '.08em' }}>
          色版
        </div>
        <ChannelTabs channels={job.channels} active={ch.id} onSelect={setFocus} vertical />
        <div style={{ marginTop: 'auto', padding: 12, borderTop: '1px solid var(--line-1)' }}>
          <div className="col gap-4" style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>
            <span className="row spread">
              <span>δ 边缘增长</span>
              <span className="mono" style={{ color: 'var(--accent)' }}>
                {(delta * 1000).toFixed(1)} µm
              </span>
            </span>
            <span className="row spread">
              <span>峰值扩大</span>
              <span className="mono" style={{ color: m.gmax > 0.24 ? 'var(--red)' : 'var(--fg-1)' }}>
                {(m.gmax * 100).toFixed(1)}%
              </span>
            </span>
          </div>
        </div>
      </div>

      {/* 右：参数 */}
      <div className="scroll" style={{ flex: 1 }}>
        <div className="pad" style={{ maxWidth: 1180, margin: '0 auto' }}>
          {/* 概览条 */}
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 18, alignItems: 'center' }}>
              <Metric label="版材硬度" value={ch.plate.hardnessShoreA} unit="Shore A" sub={PLATE_LABELS[Object.entries(PLATE_PRESETS).find(([, v]) => v.hardnessShoreA === ch.plate.hardnessShoreA && v.thicknessMm === ch.plate.thicknessMm)?.[0] ?? '']?.split(' · ')[0]} />
              <Metric label="网纹辊" value={ch.anilox.linePerCm} unit="L/cm" sub={`${ch.anilox.volumeCm3m2.toFixed(1)} cm³/m²`} />
              <Metric label="压印宽度" value={round(job.press.impressionMm * 1000, 0)} unit="µm" />
              <Metric label="特征尺寸" value={round(p * 1000, 0)} unit="µm" sub={`网穴 ${round(cell * 1000, 0)}µm`} />
              <Metric
                label="峰值扩大"
                value={round(m.gmax * 100, 1)}
                unit="%"
                tone={m.gmax > 0.24 ? 'bad' : m.gmax > 0.17 ? 'warn' : 'ok'}
              />
              <Metric label="墨层厚度" value={round(ink, 2)} unit="×" tone={ink > 1.15 ? 'warn' : ''} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            {/* 版材 */}
            <div className="card">
              <div className="card-head">
                <Gauge size={15} color="var(--accent)" />
                <span className="card-title">版材</span>
                <div className="card-actions">
                  <button className="btn ghost sm" onClick={() => void applyToAll('plate')}>
                    应用到全部
                  </button>
                </div>
              </div>
              <div className="card-body col gap-14">
                <Field label="版材预设">
                  <select
                    className="select"
                    value={Object.entries(PLATE_PRESETS).find(([, v]) => v.hardnessShoreA === ch.plate.hardnessShoreA && v.thicknessMm === ch.plate.thicknessMm)?.[0] ?? ''}
                    onChange={(e) => {
                      const preset = PLATE_PRESETS[e.target.value];
                      if (preset) setPlate({ ...preset });
                    }}
                  >
                    <option value="">自定义</option>
                    {Object.entries(PLATE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
                <Slider
                  label="硬度"
                  hint="肖氏 A · 越软越易铺展"
                  min={40}
                  max={80}
                  step={1}
                  value={ch.plate.hardnessShoreA}
                  format={(v) => `${v} Sh`}
                  onChange={(v) => setPlate({ hardnessShoreA: v })}
                  marks={[{ at: 40, label: '软' }, { at: 60, label: '标准' }, { at: 80, label: '硬' }]}
                />
                <Slider
                  label="版材厚度"
                  hint="mm"
                  min={1.0}
                  max={3.0}
                  step={0.01}
                  value={ch.plate.thicknessMm}
                  format={(v) => v.toFixed(2)}
                  onChange={(v) => setPlate({ thicknessMm: v })}
                />
                <Slider
                  label="表面能"
                  hint="转移效率"
                  min={0.85}
                  max={1.2}
                  step={0.01}
                  value={ch.plate.surfaceEnergy}
                  format={(v) => v.toFixed(2)}
                  onChange={(v) => setPlate({ surfaceEnergy: v })}
                />
                <div className="row gap-8">
                  <span className="dim" style={{ fontSize: 10.5 }}>类型</span>
                  <Segmented
                    value={ch.plate.type}
                    options={[
                      { value: 'digital', label: '数码' },
                      { value: 'analog', label: '模压' },
                      { value: 'sleeve', label: '套筒' },
                    ]}
                    onChange={(v) => setPlate({ type: v })}
                    size="sm"
                  />
                </div>
              </div>
            </div>

            {/* 网纹辊 */}
            <div className="card">
              <div className="card-head">
                <Droplets size={15} color="var(--cyan)" />
                <span className="card-title">网纹辊</span>
                <div className="card-actions">
                  <button className="btn ghost sm" onClick={() => void applyToAll('anilox')}>
                    应用到全部
                  </button>
                </div>
              </div>
              <div className="card-body col gap-14">
                <Field label="网纹辊预设">
                  <select
                    className="select"
                    value={Object.entries(ANILOX_PRESETS).find(([, v]) => v.linePerCm === ch.anilox.linePerCm && v.volumeCm3m2 === ch.anilox.volumeCm3m2)?.[0] ?? ''}
                    onChange={(e) => {
                      const preset = ANILOX_PRESETS[e.target.value];
                      if (preset) setAnilox({ ...preset });
                    }}
                  >
                    <option value="">自定义</option>
                    {Object.entries(ANILOX_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
                <Slider
                  label="网穴线数"
                  hint="L/cm"
                  min={200}
                  max={800}
                  step={10}
                  value={ch.anilox.linePerCm}
                  format={(v) => `${v}`}
                  onChange={(v) => setAnilox({ linePerCm: v })}
                  marks={[{ at: 200, label: '200' }, { at: 500, label: '500' }, { at: 800, label: '800' }]}
                />
                <Slider
                  label="理论容积"
                  hint="cm³/m² · 墨量"
                  min={1.2}
                  max={8.0}
                  step={0.1}
                  value={ch.anilox.volumeCm3m2}
                  format={(v) => v.toFixed(1)}
                  onChange={(v) => setAnilox({ volumeCm3m2: v })}
                />
                <div className="row gap-8">
                  <span className="dim" style={{ fontSize: 10.5 }}>网穴形状</span>
                  <Segmented
                    value={ch.anilox.cellShape}
                    options={[
                      { value: 'hex', label: '六边形' },
                      { value: 'channel', label: '通道' },
                      { value: 'open', label: '开放式' },
                    ]}
                    onChange={(v) => setAnilox({ cellShape: v })}
                    size="sm"
                  />
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr 1fr',
                    gap: 10,
                    padding: 10,
                    background: 'var(--bg-0)',
                    borderRadius: 6,
                    border: '1px solid var(--line-1)',
                  }}
                >
                  <div className="metric">
                    <span className="metric-label">网穴间距</span>
                    <span className="mono" style={{ fontSize: 12 }}>
                      {aniloxGeo.pitchUm.toFixed(0)}
                      <span style={{ fontSize: 9, color: 'var(--fg-3)' }}> µm</span>
                    </span>
                  </div>
                  <div className="metric">
                    <span className="metric-label">开口率</span>
                    <span className="mono" style={{ fontSize: 12 }}>
                      {aniloxGeo.openAreaPct.toFixed(0)}
                      <span style={{ fontSize: 9, color: 'var(--fg-3)' }}> %</span>
                    </span>
                  </div>
                  <div className="metric">
                    <span className="metric-label">估算深度</span>
                    <span className="mono" style={{ fontSize: 12 }}>
                      {aniloxGeo.depthUm.toFixed(1)}
                      <span style={{ fontSize: 9, color: 'var(--fg-3)' }}> µm</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 压力 */}
            <div className="card">
              <div className="card-head">
                <Waves size={15} color="var(--violet)" />
                <span className="card-title">印刷压力（作业级）</span>
              </div>
              <div className="card-body col gap-14">
                <Slider
                  label="压印宽度"
                  hint="mm · 影响网点边缘铺展"
                  min={0.02}
                  max={0.3}
                  step={0.005}
                  value={job.press.impressionMm}
                  format={(v) => `${(v * 1000).toFixed(0)} µm`}
                  onChange={(v) => setPress({ impressionMm: v })}
                  marks={[{ at: 0.02, label: '轻' }, { at: 0.1, label: '标准' }, { at: 0.3, label: '重' }]}
                />
                <Slider
                  label="机速"
                  hint="m/min"
                  min={20}
                  max={400}
                  step={5}
                  value={job.press.speedMpm}
                  format={(v) => `${v}`}
                  onChange={(v) => setPress({ speedMpm: v })}
                />
                <Slider
                  label="网点变形"
                  hint="MD 拖尾/横向拉伸"
                  min={0}
                  max={0.6}
                  step={0.01}
                  value={job.press.deform}
                  format={(v) => `${(v * 100).toFixed(0)}%`}
                  onChange={(v) => setPress({ deform: v })}
                />
              </div>
            </div>

            {/* 承印物 */}
            <div className="card">
              <div className="card-head">
                <CircleDot size={15} color="var(--green)" />
                <span className="card-title">承印物</span>
              </div>
              <div className="card-body col gap-12">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {SUBSTRATE_PRESETS.map((p) => {
                    const active = p.kind === job.substrate.kind;
                    return (
                      <button
                        key={p.kind}
                        onClick={() =>
                          void updateJob((j) => {
                            j.substrate = { ...p.spec };
                          })
                        }
                        style={{
                          textAlign: 'left',
                          padding: '8px 10px',
                          borderRadius: 6,
                          cursor: 'pointer',
                          border: `1px solid ${active ? 'var(--accent)' : 'var(--line-2)'}`,
                          background: active ? 'var(--accent-soft)' : 'var(--bg-0)',
                          display: 'flex',
                          gap: 8,
                          alignItems: 'flex-start',
                        }}
                      >
                        <span
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 4,
                            flexShrink: 0,
                            marginTop: 1,
                            background:
                              p.kind === 'metallized'
                                ? 'linear-gradient(135deg,#c9ccd2,#eef0f3 40%,#9aa0a8)'
                                : p.kind === 'clear-film'
                                  ? 'linear-gradient(135deg,rgba(200,220,235,.35),rgba(220,235,245,.15))'
                                  : `rgb(${p.spec.baseColor.r * 255},${p.spec.baseColor.g * 255},${p.spec.baseColor.b * 255})`,
                            border: '1px solid var(--line-3)',
                          }}
                        />
                        <div className="col" style={{ gap: 1 }}>
                          <span style={{ fontSize: 11.5, fontWeight: active ? 600 : 500, color: active ? 'var(--accent)' : 'var(--fg-1)' }}>{p.label}</span>
                          <span style={{ fontSize: 9.5, color: 'var(--fg-3)', lineHeight: 1.4 }}>{p.desc}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="hr" style={{ margin: '2px 0' }} />
                <Slider
                  label="光泽度"
                  min={0}
                  max={1}
                  step={0.01}
                  value={job.substrate.gloss}
                  format={(v) => v.toFixed(2)}
                  onChange={(v) =>
                    void updateJob((j) => {
                      j.substrate.gloss = v;
                    })
                  }
                />
                <Slider
                  label="铺展系数"
                  hint="纸张 >1，薄膜 <1"
                  min={0.7}
                  max={1.3}
                  step={0.01}
                  value={job.substrate.spreadFactor}
                  format={(v) => v.toFixed(2)}
                  onChange={(v) =>
                    void updateJob((j) => {
                      j.substrate.spreadFactor = v;
                    })
                  }
                />
                <Slider
                  label="光学扩大"
                  hint="光在承印物内散射造成的有效面积增益"
                  min={0}
                  max={0.12}
                  step={0.005}
                  value={job.substrate.opticalGain}
                  format={(v) => `${(v * 100).toFixed(1)}%`}
                  onChange={(v) =>
                    void updateJob((j) => {
                      j.substrate.opticalGain = v;
                    })
                  }
                />
              </div>
            </div>
          </div>

          {/* 网点尺寸预览 */}
          <div className="card" style={{ marginTop: 16 }}>
            <div className="card-head">
              <Info size={14} color="var(--fg-2)" />
              <span className="card-title">网点尺寸（印出）</span>
              <span className="card-sub">按当前版材/网纹辊/压力，网点边缘每侧增长 {(delta * 1000).toFixed(1)}µm</span>
            </div>
            <div className="card-body">
              <DotScale channel={ch} model={m} />
            </div>
          </div>

          <div className="row spread" style={{ marginTop: 18 }}>
            <span className="dim" style={{ fontSize: 11 }}>
              参数随作业保存；改动会立即影响打样与补偿曲线。
            </span>
            <button className="btn primary" onClick={() => setPage('screen')}>
              网点设置 <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 网点尺寸标尺：显示 10/25/50/75/90% 的实际印出直径（与打样模型一致） */
function DotScale({ channel, model }: { channel: ChannelConfig; model: GainModel }) {
  const tones = [0.1, 0.25, 0.5, 0.75, 0.9];
  const lpi = channel.screening.lpi;
  const cell = cellSizeMm(lpi);
  // 显示比例：单元格占 84px
  const scale = 84 / cell;
  return (
    <div className="row gap-16" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
      {tones.map((t) => {
        const designD = dotDiameterMm(t, lpi) * scale;
        const printedArea = forwardTone(t, model);
        const printedD = 2 * Math.sqrt((printedArea * cell * cell) / Math.PI) * scale;
        return (
          <div key={t} className="col center gap-6">
            <svg width={104} height={104} style={{ background: 'var(--bg-0)', borderRadius: 5, border: '1px solid var(--line-1)' }}>
              <rect
                x={(104 - cell * scale) / 2}
                y={(104 - cell * scale) / 2}
                width={cell * scale}
                height={cell * scale}
                fill="none"
                stroke="var(--line-2)"
                strokeDasharray="2 2"
              />
              {/* 印出（含扩大）：实心橙 */}
              <circle cx={52} cy={52} r={Math.min(50, printedD / 2)} fill="rgba(255,138,61,.85)" />
              {/* 设计：实心浅色 */}
              <circle cx={52} cy={52} r={Math.min(50, designD / 2)} fill="#f3efe6" />
            </svg>
            <div className="col center" style={{ gap: 0 }}>
              <span className="mono" style={{ fontSize: 11 }}>
                {Math.round(t * 100)}%
              </span>
              <span style={{ fontSize: 9, color: 'var(--fg-3)' }}>
                {dotDiameterMm(t, lpi).toFixed(3)} → {(2 * Math.sqrt((forwardTone(t, model) * cell * cell) / Math.PI)).toFixed(3)} mm
              </span>
            </div>
          </div>
        );
      })}
      <div className="col gap-6" style={{ marginLeft: 'auto', alignSelf: 'center', maxWidth: 190 }}>
        <Badge kind="accent">橙色 = 印出</Badge>
        <Badge kind="muted">白色 = 设计</Badge>
        <span style={{ fontSize: 10, color: 'var(--fg-3)', lineHeight: 1.5 }}>
          网点越大，边缘增长占面积比例越小 —— 这正是浅色调先发脏、中间调扩大最明显的原因。
        </span>
      </div>
    </div>
  );
}
