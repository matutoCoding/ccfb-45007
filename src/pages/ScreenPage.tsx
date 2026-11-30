import { useCurrentJob, useStore } from '../state/store';
import { EmptyHint, Field, InkDot, NumberField } from '../components/Controls';
import type { DotShape, ScreenMode, SeparationSetup } from '../types';

const SHAPES: { id: DotShape; label: string }[] = [
  { id: 'round', label: '圆形网点' },
  { id: 'square', label: '方形网点' },
  { id: 'diamond', label: '菱形网点' },
];

export default function ScreenPage() {
  const job = useCurrentJob();
  const { updateCurrentJob, showToast } = useStore();

  if (!job) {
    return (
      <div>
        <h2 className="page-title">网点设置</h2>
        <EmptyHint text="请先在作业管理页选择作业" />
      </div>
    );
  }

  function patchSep(inkId: string, patch: Partial<SeparationSetup>) {
    updateCurrentJob((j) => ({
      ...j,
      separations: j.separations.map((s) => (s.inkId === inkId ? { ...s, ...patch } : s)),
    }));
  }

  function patchScreen(inkId: string, patch: Partial<SeparationSetup['screen']>) {
    const sep = job!.separations.find((s) => s.inkId === inkId)!;
    patchSep(inkId, { screen: { ...sep.screen, ...patch } });
  }

  function applyAll(mode: ScreenMode) {
    updateCurrentJob((j) => ({
      ...j,
      separations: j.separations.map((s) => ({ ...s, screen: { ...s.screen, mode } })),
    }));
    showToast(`已将全部色版切换为${mode === 'AM' ? '调幅 AM' : '调频 FM'}加网`);
  }

  return (
    <div>
      <h2 className="page-title">网点设置</h2>
      <p className="page-sub">逐色版设置网点形状、加网线数与角度；支持调幅 AM 与调频 FM，套准偏差按 mm 模拟</p>

      <div className="card">
        <div className="row spread">
          <h3 style={{ margin: 0 }}>色版加网参数（{job.separations.filter((s) => s.enabled).length} 个启用）</h3>
          <div className="row">
            <button className="btn small ghost" onClick={() => applyAll('AM')}>全部 AM</button>
            <button className="btn small ghost" onClick={() => applyAll('FM')}>全部 FM</button>
          </div>
        </div>
      </div>

      {job.separations.map((sep) => {
        const ink = job.inks.find((i) => i.id === sep.inkId)!;
        return (
          <div className="card" key={sep.inkId} style={{ opacity: sep.enabled ? 1 : 0.55 }}>
            <div className="row spread" style={{ marginBottom: 12 }}>
              <div className="row">
                <InkDot rgb={ink.color} />
                <strong>{ink.name}</strong>
                <span className="badge info mono">{ink.id}</span>
                {ink.isSpot && <span className="badge warn">专色</span>}
              </div>
              <label className="row" style={{ fontSize: 13 }}>
                <input
                  type="checkbox"
                  style={{ width: 'auto' }}
                  checked={sep.enabled}
                  onChange={(e) => patchSep(sep.inkId, { enabled: e.target.checked })}
                />
                启用该色版
              </label>
            </div>

            <div className="grid cols-4">
              <Field label="加网方式">
                <select
                  value={sep.screen.mode}
                  onChange={(e) => patchScreen(sep.inkId, { mode: e.target.value as ScreenMode })}
                >
                  <option value="AM">调幅 AM（固定网点，面积变化）</option>
                  <option value="FM">调频 FM（固定微点，密度变化）</option>
                </select>
              </Field>
              <Field label="网点形状">
                <select
                  value={sep.screen.shape}
                  onChange={(e) => patchScreen(sep.inkId, { shape: e.target.value as DotShape })}
                >
                  {SHAPES.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </select>
              </Field>
              <NumberField
                label="加网线数"
                unit="lpi"
                min={80}
                max={220}
                value={sep.screen.lpi}
                onChange={(v) => patchScreen(sep.inkId, { lpi: v })}
              />
              <NumberField
                label="加网角度"
                unit="°"
                min={0}
                max={90}
                step={0.5}
                value={sep.screen.angleDeg}
                onChange={(v) => patchScreen(sep.inkId, { angleDeg: v })}
              />
              {sep.screen.mode === 'FM' && (
                <NumberField
                  label="FM 微点直径"
                  unit="µm"
                  min={10}
                  max={60}
                  step={1}
                  value={sep.screen.fmSpotSizeUm}
                  onChange={(v) => patchScreen(sep.inkId, { fmSpotSizeUm: v })}
                />
              )}
              <NumberField
                label="套准偏差 X"
                unit="mm"
                min={-0.5}
                max={0.5}
                step={0.01}
                value={sep.regOffsetMm[0]}
                onChange={(v) => patchSep(sep.inkId, { regOffsetMm: [v, sep.regOffsetMm[1]] })}
              />
              <NumberField
                label="套准偏差 Y"
                unit="mm"
                min={-0.5}
                max={0.5}
                step={0.01}
                value={sep.regOffsetMm[1]}
                onChange={(v) => patchSep(sep.inkId, { regOffsetMm: [sep.regOffsetMm[0], v] })}
              />
              <Field label="快速复位套准">
                <button
                  className="btn ghost small"
                  onClick={() => patchSep(sep.inkId, { regOffsetMm: [0, 0] })}
                >
                  清零偏差
                </button>
              </Field>
            </div>
            <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>
              单元格尺寸：{(25400 / sep.screen.lpi).toFixed(1)} µm
              {sep.screen.mode === 'FM' && ` · 微点占单元格 ${((sep.screen.fmSpotSizeUm / (25400 / sep.screen.lpi)) * 100).toFixed(0)}%`}
              {sep.regOffsetMm.some(Boolean) && (
                <span className="badge warn" style={{ marginLeft: 8 }}>
                  套准偏移 ({sep.regOffsetMm[0].toFixed(2)}, {sep.regOffsetMm[1].toFixed(2)}) mm
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
