import { useState } from 'react';
import { useStore } from '../state/store';
import type { AniloxRoller, PlateMaterial } from '../types';
import { EmptyHint, Field, NumberField } from '../components/Controls';
import { deriveModelParams, SUBSTRATE_OPTICS } from '../webgpu/model';
import { useCurrentJob } from '../state/store';
import { DEFAULT_LPI } from '../data/seed';

const SUBSTRATE_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(SUBSTRATE_OPTICS).map(([k, v]) => [k, v.label]),
);

export default function MaterialsPage() {
  const {
    plates,
    anilox,
    savePlate,
    deletePlate,
    saveAnilox,
    deleteAnilox,
    updateCurrentJob,
    showToast,
  } = useStore();
  const job = useCurrentJob();
  const [plateDraft, setPlateDraft] = useState<PlateMaterial>({
    id: '',
    name: '',
    shoreHardness: 55,
    thicknessMm: 1.14,
    surfaceTension: 38,
  });
  const [aniloxDraft, setAniloxDraft] = useState<AniloxRoller>({
    id: '',
    name: '',
    lineScreen: 600,
    volume: 4.5,
    cellAngle: 60,
  });

  const selectedPlate = plates.find((p) => p.id === job?.process.plateId);
  const selectedAnilox = anilox.find((a) => a.id === job?.process.aniloxId);
  const previewMp =
    job && selectedPlate && selectedAnilox
      ? deriveModelParams(
          { mode: 'AM', shape: 'round', lpi: DEFAULT_LPI, angleDeg: 15, fmSpotSizeUm: 20 },
          selectedPlate,
          selectedAnilox,
          job.process,
        )
      : null;

  return (
    <div>
      <h2 className="page-title">版材 / 网纹辊 / 印刷工艺</h2>
      <p className="page-sub">版材硬度、网纹辊线数与载墨量、印刷压力共同决定机械网点变形与边缘晕展</p>

      {/* 当前作业工艺选择 */}
      <div className="card">
        <h3>当前作业工艺参数{job ? ` · ${job.name}` : ''}</h3>
        {!job ? (
          <EmptyHint text="请先在作业管理页选择作业" />
        ) : (
          <>
            <div className="grid cols-3">
              <Field label="版材">
                <select
                  value={job.process.plateId}
                  onChange={(e) => updateCurrentJob((j) => ({ ...j, process: { ...j.process, plateId: e.target.value } }))}
                >
                  {plates.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}（邵氏 {p.shoreHardness}A）</option>
                  ))}
                </select>
              </Field>
              <Field label="网纹辊">
                <select
                  value={job.process.aniloxId}
                  onChange={(e) => updateCurrentJob((j) => ({ ...j, process: { ...j.process, aniloxId: e.target.value } }))}
                >
                  {anilox.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}（{a.volume} bcm）</option>
                  ))}
                </select>
              </Field>
              <Field label="承印物">
                <select
                  value={job.process.substrate}
                  onChange={(e) =>
                    updateCurrentJob((j) => ({
                      ...j,
                      process: {
                        ...j.process,
                        substrate: e.target.value as any,
                        substrateTint: SUBSTRATE_OPTICS[e.target.value as keyof typeof SUBSTRATE_OPTICS].baseColor,
                      },
                    }))
                  }
                >
                  {Object.entries(SUBSTRATE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </Field>
              <NumberField
                label="印刷压力"
                unit="N"
                min={50}
                max={600}
                step={10}
                value={job.process.printingPressureN}
                onChange={(v) => updateCurrentJob((j) => ({ ...j, process: { ...j.process, printingPressureN: v } }))}
              />
              <NumberField
                label="机速"
                unit="m/min"
                min={20}
                max={300}
                step={5}
                value={job.process.pressSpeedMpm}
                onChange={(v) => updateCurrentJob((j) => ({ ...j, process: { ...j.process, pressSpeedMpm: v } }))}
              />
              <NumberField
                label="油墨粘度（查恩杯）"
                unit="s"
                min={8}
                max={40}
                step={0.5}
                value={job.process.inkViscosityS}
                onChange={(v) => updateCurrentJob((j) => ({ ...j, process: { ...j.process, inkViscosityS: v } }))}
              />
              <NumberField
                label="陷印量"
                unit="mm"
                min={0}
                max={0.6}
                step={0.01}
                value={job.process.trapMm}
                onChange={(v) => updateCurrentJob((j) => ({ ...j, process: { ...j.process, trapMm: v } }))}
              />
            </div>
            {previewMp && (
              <div className="grid cols-4" style={{ marginTop: 14 }}>
                <div className="kpi">
                  <div className="l">50% 机械扩大 G50</div>
                  <div className="v" style={{ color: 'var(--accent)' }}>{(previewMp.mechGain * 100).toFixed(1)}%</div>
                </div>
                <div className="kpi">
                  <div className="l">边缘晕展半径</div>
                  <div className="v">{previewMp.edgeSpreadUm.toFixed(1)}<span style={{ fontSize: 13 }}> µm</span></div>
                </div>
                <div className="kpi">
                  <div className="l">光学增大系数 / YN n</div>
                  <div className="v">{previewMp.opticalGain.toFixed(2)}<span style={{ fontSize: 13 }}> / {previewMp.nFactor.toFixed(1)}</span></div>
                </div>
                <div className="kpi">
                  <div className="l">承印物反光模式</div>
                  <div className="v" style={{ fontSize: 16 }}>
                    {SUBSTRATE_OPTICS[job.process.substrate].metallic ? '镜面（镀铝）' : '漫反射'}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* 版材库 */}
      <div className="card">
        <div className="row spread">
          <h3 style={{ margin: 0 }}>版材库（{plates.length}）</h3>
        </div>
        <table className="table">
          <thead>
            <tr><th>名称</th><th>邵氏硬度 A</th><th>厚度 mm</th><th>表面张力 dyn/cm</th><th></th></tr>
          </thead>
          <tbody>
            {plates.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td className="mono">{p.shoreHardness}</td>
                <td className="mono">{p.thicknessMm}</td>
                <td className="mono">{p.surfaceTension}</td>
                <td>
                  <button className="btn small danger" onClick={() => deletePlate(p.id)}>删除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="grid cols-4" style={{ marginTop: 14 }}>
          <Field label="新版材名称">
            <input value={plateDraft.name} placeholder="如：杜邦 Cyrel EASY" onChange={(e) => setPlateDraft({ ...plateDraft, name: e.target.value })} />
          </Field>
          <NumberField label="邵氏硬度" min={25} max={85} value={plateDraft.shoreHardness} onChange={(v) => setPlateDraft({ ...plateDraft, shoreHardness: v })} />
          <NumberField label="厚度 mm" min={0.7} max={2.8} step={0.01} value={plateDraft.thicknessMm} onChange={(v) => setPlateDraft({ ...plateDraft, thicknessMm: v })} />
          <NumberField label="表面张力" min={30} max={46} value={plateDraft.surfaceTension} onChange={(v) => setPlateDraft({ ...plateDraft, surfaceTension: v })} />
        </div>
        <div style={{ marginTop: 10 }}>
          <button
            className="btn"
            disabled={!plateDraft.name}
            onClick={() => {
              savePlate({ ...plateDraft, id: `plate-${Date.now().toString(36)}` });
              setPlateDraft({ id: '', name: '', shoreHardness: 55, thicknessMm: 1.14, surfaceTension: 38 });
              showToast('版材已保存到 IndexedDB');
            }}
          >
            新增版材
          </button>
        </div>
      </div>

      {/* 网纹辊库 */}
      <div className="card">
        <h3>网纹辊库（{anilox.length}）</h3>
        <table className="table">
          <thead>
            <tr><th>名称</th><th>线数 lpi</th><th>载墨量 bcm</th><th>雕刻角度°</th><th></th></tr>
          </thead>
          <tbody>
            {anilox.map((a) => (
              <tr key={a.id}>
                <td>{a.name}</td>
                <td className="mono">{a.lineScreen}</td>
                <td className="mono">{a.volume}</td>
                <td className="mono">{a.cellAngle}</td>
                <td>
                  <button className="btn small danger" onClick={() => deleteAnilox(a.id)}>删除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="grid cols-4" style={{ marginTop: 14 }}>
          <Field label="新网纹辊名称">
            <input value={aniloxDraft.name} placeholder="如：700lpi 陶瓷辊" onChange={(e) => setAniloxDraft({ ...aniloxDraft, name: e.target.value })} />
          </Field>
          <NumberField label="线数 lpi" min={120} max={1400} value={aniloxDraft.lineScreen} onChange={(v) => setAniloxDraft({ ...aniloxDraft, lineScreen: v })} />
          <NumberField label="载墨量 bcm" min={0.8} max={14} step={0.1} value={aniloxDraft.volume} onChange={(v) => setAniloxDraft({ ...aniloxDraft, volume: v })} />
          <NumberField label="雕刻角度°" min={30} max={75} value={aniloxDraft.cellAngle} onChange={(v) => setAniloxDraft({ ...aniloxDraft, cellAngle: v })} />
        </div>
        <div style={{ marginTop: 10 }}>
          <button
            className="btn"
            disabled={!aniloxDraft.name}
            onClick={() => {
              saveAnilox({ ...aniloxDraft, id: `anilox-${Date.now().toString(36)}` });
              setAniloxDraft({ id: '', name: '', lineScreen: 600, volume: 4.5, cellAngle: 60 });
              showToast('网纹辊已保存到 IndexedDB');
            }}
          >
            新增网纹辊
          </button>
        </div>
      </div>
    </div>
  );
}
