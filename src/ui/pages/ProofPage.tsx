import React, { useState } from 'react';
import {
  ScanEye,
  ArrowRight,
  Eye,
  EyeOff,
  Layers,
  Move,
  Sun,
  CircleDot,
  ArrowLeftRight,
  Ruler,
  Loader2,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import type { ChannelConfig } from '../../model/types';
import { useApp, setProof, updateJob, patchChannel, setPage, toast } from '../../state/store';
import { ProofCanvas } from '../components/ProofCanvas';
import { Segmented, Slider, Switch, Badge, Tooltip } from '../components/primitives';
import { gainModelFor } from '../../sim/physics';
import { SUBSTRATE_PRESETS } from '../../model/presets';

export function ProofPage({ engine }: { engine: import('../../gpu/engine').FlexoEngine | null }) {
  const job = useApp((s) => s.current);
  const proof = useApp((s) => s.proof);
  const gpu = useApp((s) => s.gpu);
  const sim = useApp((s) => s.sim);
  const [rev, setRev] = useState(0);
  if (!job) return null;

  const bump = () => setRev((r) => r + 1);
  const focus = proof.focusChannel ?? job.channels[0]?.id;

  return (
    <div style={{ display: 'flex', height: '100%', minHeight: 0 }}>
      {/* 参数面板 */}
      <div
        style={{
          width: 264,
          borderRight: '1px solid var(--line-1)',
          background: 'var(--bg-1)',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
        }}
      >
        <div className="scroll" style={{ flex: 1 }}>
          <div style={{ padding: 12 }} className="col gap-14">
            <div>
              <div className="section-title">图层</div>
              <Segmented
                value={proof.mode}
                options={[
                  { value: 'composite', label: '合成' },
                  { value: 'single', label: '单版' },
                ]}
                onChange={(v) => setProof({ mode: v, focusChannel: v === 'single' ? focus || job.channels[0]?.id : proof.focusChannel })}
              />
            </div>

            <div className="col gap-2">
              {job.channels.map((ch) => {
                const m = gainModelFor(ch, job.substrate, job.press);
                const isFocus = ch.id === focus;
                return (
                  <div
                    key={ch.id}
                    onClick={() => setProof({ focusChannel: ch.id })}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 8px',
                      borderRadius: 5,
                      cursor: 'pointer',
                      background: isFocus && proof.mode === 'single' ? 'var(--bg-3)' : 'transparent',
                      border: `1px solid ${isFocus ? 'var(--line-2)' : 'transparent'}`,
                      opacity: ch.enabled ? 1 : 0.45,
                    }}
                  >
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void patchChannel(ch.id, (c) => {
                          c.enabled = !c.enabled;
                        });
                        bump();
                      }}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        color: ch.enabled ? 'var(--fg-1)' : 'var(--fg-3)',
                        padding: 0,
                        display: 'flex',
                      }}
                    >
                      {ch.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
                    </button>
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: 3,
                        flexShrink: 0,
                        background: `rgb(${ch.inkColor.r * 255},${ch.inkColor.g * 255},${ch.inkColor.b * 255})`,
                        border: '1px solid rgba(255,255,255,.2)',
                      }}
                    />
                    <span style={{ fontSize: 11.5, flex: 1 }}>{ch.short}</span>
                    {ch.useLut && ch.compensation && (
                      <Tooltip text={`补偿 LUT 已应用 · 残差 ${ch.compensation.maxResidual.toFixed(2)}%`}>
                        <span className="pill accent" style={{ fontSize: 8.5, padding: '0 5px' }}>
                          LUT
                        </span>
                      </Tooltip>
                    )}
                    <span className="mono" style={{ fontSize: 9.5, color: 'var(--fg-3)' }}>
                      +{(m.gmax * 100).toFixed(0)}%
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="hr" style={{ margin: 0 }} />

            <div>
              <div className="section-title">套准偏差</div>
              <div className="col gap-8">
                {job.channels.map((ch) => (
                  <RegistrationRow key={ch.id} ch={ch} onChange={() => bump()} />
                ))}
              </div>
            </div>

            <div className="hr" style={{ margin: 0 }} />

            <div>
              <div className="section-title">陷印</div>
              <div className="col gap-10">
                <Switch
                  on={job.trap.enabled}
                  label="启用陷印"
                  hint="相邻色版边缘叠色，防漏白"
                  onChange={(v) => {
                    void updateJob((j) => {
                      j.trap.enabled = v;
                    });
                    bump();
                  }}
                />
                {job.trap.enabled && (
                  <>
                    <Slider
                      label="陷印宽度"
                      min={0}
                      max={0.3}
                      step={0.005}
                      value={job.trap.widthMm}
                      format={(v) => `${(v * 1000).toFixed(0)}µm`}
                      onChange={(v) => {
                        void updateJob((j) => {
                          j.trap.widthMm = v;
                        });
                        bump();
                      }}
                    />
                    <Segmented
                      size="sm"
                      value={job.trap.mode}
                      options={[
                        { value: 'spread', label: '扩边' },
                        { value: 'choke', label: '缩边' },
                      ]}
                      onChange={(v) => {
                        void updateJob((j) => {
                          j.trap.mode = v;
                        });
                        bump();
                      }}
                    />
                    <Slider
                      label="陷印强度"
                      min={0}
                      max={1}
                      step={0.05}
                      value={job.trap.strength}
                      format={(v) => `${(v * 100).toFixed(0)}%`}
                      onChange={(v) => {
                        void updateJob((j) => {
                          j.trap.strength = v;
                        });
                        bump();
                      }}
                    />
                    <div className="row wrap gap-4">
                      {job.channels.map((ch) => (
                        <button
                          key={ch.id}
                          onClick={() => {
                            void patchChannel(ch.id, (c) => {
                              c.trapOn = !c.trapOn;
                            });
                            bump();
                          }}
                          className="pill"
                          style={{
                            cursor: 'pointer',
                            border: `1px solid ${ch.trapOn ? 'var(--line-3)' : 'var(--line-1)'}`,
                            background: ch.trapOn ? 'var(--bg-3)' : 'transparent',
                            color: ch.trapOn ? 'var(--fg-1)' : 'var(--fg-3)',
                            opacity: ch.trapOn ? 1 : 0.6,
                          }}
                        >
                          {ch.short}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="hr" style={{ margin: 0 }} />

            <div>
              <div className="section-title">显示</div>
              <div className="col gap-10">
                <Slider
                  label="背光"
                  hint="透明膜观察"
                  min={0.2}
                  max={1}
                  step={0.01}
                  value={proof.backlight}
                  format={(v) => `${(v * 100).toFixed(0)}%`}
                  onChange={(v) => setProof({ backlight: v })}
                />
                <Switch on={proof.showGrid} label="网点网格" onChange={(v) => setProof({ showGrid: v })} />
              </div>
            </div>

            <div className="hr" style={{ margin: 0 }} />
            <div className="col gap-6">
              <span className="section-title">承印物</span>
              <select
                className="select"
                value={job.substrate.kind}
                onChange={(e) => {
                  const p = SUBSTRATE_PRESETS.find((x) => x.kind === e.target.value);
                  if (!p) return;
                  void updateJob((j) => {
                    j.substrate = { ...p.spec };
                  });
                  bump();
                }}
              >
                {SUBSTRATE_PRESETS.map((p) => (
                  <option key={p.kind} value={p.kind}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* 主画布 */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
        <div
          style={{
            height: 36,
            flexShrink: 0,
            borderBottom: '1px solid var(--line-1)',
            background: 'var(--bg-1)',
            display: 'flex',
            alignItems: 'center',
            padding: '0 12px',
            gap: 10,
            fontSize: 11,
          }}
        >
          <Layers size={13} color="var(--fg-3)" />
          <span className="muted">
            {proof.mode === 'composite' ? '合成视图' : `单版：${job.channels.find((c) => c.id === focus)?.name ?? ''}`}
          </span>
          <span className="dim">·</span>
          <span className="dim">{SUBSTRATE_PRESETS.find((p) => p.kind === job.substrate.kind)?.label}</span>
          {sim.at && (
            <>
              <span className="dim">·</span>
              <span className="mono dim" style={{ fontSize: 10 }}>
                {(sim.px / 1e6).toFixed(2)}Mpx
              </span>
            </>
          )}
          <div style={{ flex: 1 }} />
          {!gpu.available && (
            <span className="pill warn" style={{ fontSize: 10 }}>
              <AlertTriangle size={10} /> 使用解析模型
            </span>
          )}
          <button className="btn sm ghost" onClick={() => setPage('curve')}>
            曲线补偿 <ArrowRight size={12} />
          </button>
        </div>
        <ProofCanvas engine={engine} job={job} revision={rev} />
      </div>
    </div>
  );
}

function RegistrationRow({ ch, onChange }: { ch: ChannelConfig; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const d = Math.hypot(ch.registration.dx, ch.registration.dy);
  return (
    <div className="col gap-4">
      <div className="row gap-8" style={{ cursor: 'pointer' }} onClick={() => setOpen((o) => !o)}>
        <span
          style={{
            width: 9,
            height: 9,
            borderRadius: 2,
            background: `rgb(${ch.inkColor.r * 255},${ch.inkColor.g * 255},${ch.inkColor.b * 255})`,
          }}
        />
        <span style={{ fontSize: 11, flex: 1 }}>{ch.short}</span>
        <span className="mono" style={{ fontSize: 9.5, color: d > 0.05 ? 'var(--amber)' : 'var(--fg-3)' }}>
          {d > 0 ? `${(d * 1000).toFixed(0)}µm` : '—'}
        </span>
        <Move size={10} color="var(--fg-3)" />
      </div>
      {open && (
        <div className="row gap-6" style={{ paddingLeft: 17 }}>
          {(['dx', 'dy'] as const).map((k) => (
            <div key={k} className="col" style={{ gap: 2, flex: 1 }}>
              <span style={{ fontSize: 9, color: 'var(--fg-3)' }}>{k === 'dx' ? 'X 向' : 'Y 向'}</span>
              <div className="row gap-2">
                <input
                  type="range"
                  className="slider"
                  min={-0.2}
                  max={0.2}
                  step={0.005}
                  value={ch.registration[k]}
                  style={{ ['--fill' as string]: `${((ch.registration[k] + 0.2) / 0.4) * 100}%` }}
                  onChange={(e) => {
                    void patchChannel(ch.id, (c) => {
                      c.registration[k] = Number(e.target.value);
                    });
                    onChange();
                  }}
                />
              </div>
              <span className="mono" style={{ fontSize: 9, color: 'var(--fg-3)' }}>
                {(ch.registration[k] * 1000).toFixed(0)}µm
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
