import { useState } from 'react';
import { useCurrentJob, useStore } from '../state/store';
import { EmptyHint, InkDot, Kpi } from '../components/Controls';
import { ErrorBars, LineChart } from '../components/Charts';
import { engineInstance } from '../webgpu/useEngine';
import { deriveModelParams } from '../webgpu/model';
import type { CompensationCurve, CurveSet, RampResult } from '../types';

interface InkCalib {
  inkId: string;
  before: RampResult;
  after: RampResult;
  lut: number[];
  shadowSaturationError: number;
  busy: boolean;
}

export default function CurvesPage() {
  const job = useCurrentJob();
  const { plates, anilox, curveSets, curves, saveCurveSet, showToast } = useStore();
  const [calibs, setCalibs] = useState<InkCalib[]>([]);
  const [running, setRunning] = useState(false);
  const [selectedInk, setSelectedInk] = useState<string>('');

  if (!job) {
    return (
      <div>
        <h2 className="page-title">曲线补偿</h2>
        <EmptyHint text="请先在作业管理页选择作业" />
      </div>
    );
  }

  const plate = plates.find((p) => p.id === job.process.plateId) ?? plates[0];
  const roller = anilox.find((a) => a.id === job.process.aniloxId) ?? anilox[0];
  const activeSeps = job.separations.filter((s) => s.enabled);
  const shown = calibs.find((c) => c.inkId === (selectedInk || calibs[0]?.inkId));

  async function calibrateAll() {
    if (!job) return;
    setRunning(true);
    const engine = engineInstance();
    const results: InkCalib[] = [];
    try {
      for (const sep of activeSeps) {
        const mp = deriveModelParams(sep.screen, plate, roller, job.process);
        // 引擎内部：GPU 实测传递 + 逐梯级二分搜索印版面积，贴合真实管线
        const calib = await engine.calibrateInk(mp, sep.screen.angleDeg);
        results.push({
          inkId: sep.inkId,
          before: calib.before,
          after: calib.after,
          lut: calib.lut,
          shadowSaturationError: calib.shadowSaturationError,
          busy: false,
        });
        setCalibs(results.slice());
      }
      setSelectedInk(results[0]?.inkId ?? '');
      const worst = Math.max(...results.map((r) => r.after.maxAbsError));
      showToast(`标定完成：补偿后最大偏差 ${(worst * 100).toFixed(2)}%（目标 <2%）`);
    } finally {
      setRunning(false);
    }
  }

  async function persist() {
    if (!job || calibs.length === 0) return;
    const now = Date.now();
    const setId = `curveset-${now.toString(36)}`;
    const passed = calibs.every((c) => c.after.maxAbsError < 0.02);
    const set: CurveSet = {
      id: setId,
      jobId: job.id,
      createdAt: now,
      name: `补偿曲线集 ${new Date(now).toLocaleString('zh-CN')}`,
      rampDpi: activeSeps[0]?.screen.lpi ?? 150,
      passed,
    };
    const records: CompensationCurve[] = calibs.map((c) => ({
      id: `curve-${setId}-${c.inkId}`,
      curveSetId: setId,
      jobId: job.id,
      inkId: c.inkId,
      createdAt: now,
      lut: c.lut,
      measuredBefore: c.before.measured,
      measuredAfter: c.after.measured,
      maxAbsError: c.after.maxAbsError,
      rmsError: c.after.rmsError,
      shadowSaturationError: c.shadowSaturationError,
    }));
    await saveCurveSet(set, records);
    showToast(passed ? '曲线集已保存并应用，全部色版满足 <2% 容差' : '曲线集已保存，但存在色版超出 2% 容差');
  }

  const worstAfter = calibs.length ? Math.max(...calibs.map((c) => c.after.maxAbsError)) : null;
  const worstBefore = calibs.length ? Math.max(...calibs.map((c) => c.before.maxAbsError)) : null;

  return (
    <div>
      <h2 className="page-title">曲线补偿</h2>
      <p className="page-sub">
        由 GPU 实测灰梯尺 TVI 反解补偿 LUT（256 级），两遍标定确保补偿后各级网点面积偏差小于 2%
      </p>

      <div className="card">
        <div className="row spread">
          <div>
            <div className="muted" style={{ fontSize: 12 }}>
              工艺：{plate.name} / {roller.name} / {job.process.printingPressureN}N / {job.process.inkViscosityS}s
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              梯尺 21 级（0–100%），每级 16×16 加网单元，按各色版真实角度/lpi 在 GPU 加网后回读；2% 考核针对 5%~90% 工作阶调，95% 深网为物理糊版饱和区单独评估
            </div>
          </div>
          <div className="row">
            <button className="btn" disabled={running} onClick={calibrateAll}>
              {running ? 'GPU 标定中…' : '① 实测并生成补偿曲线'}
            </button>
            <button className="btn ghost" disabled={running || calibs.length === 0} onClick={persist}>
              ② 保存并应用到作业
            </button>
          </div>
        </div>
      </div>

      {calibs.length > 0 && (
        <div className="grid cols-3">
          <Kpi
            label="补偿前最大偏差"
            value={`${((worstBefore ?? 0) * 100).toFixed(2)}%`}
            tone="bad"
            sub="未补偿灰梯尺"
          />
          <Kpi
            label="补偿后最大偏差（5%~90%）"
            value={`${((worstAfter ?? 0) * 100).toFixed(2)}%`}
            tone={(worstAfter ?? 1) < 0.02 ? 'good' : 'bad'}
            sub="工作阶调目标 < 2%"
          />
          <Kpi
            label="整体判定"
            value={calibs.every((c) => c.after.maxAbsError < 0.02) ? '通过' : '未通过'}
            tone={calibs.every((c) => c.after.maxAbsError < 0.02) ? 'good' : 'bad'}
            sub={`${calibs.length} 个色版`}
          />
        </div>
      )}

      {calibs.length > 0 && (
        <div className="card" style={{ padding: '12px 18px' }}>
          <div className="row spread">
            <span className="muted" style={{ fontSize: 12 }}>
              95% 深网饱和偏差（物理糊版，不计入 2% 考核）：
              {calibs.map((c) => (
                <span key={c.inkId} style={{ marginLeft: 10 }} className="mono">
                  {c.inkId} {(c.shadowSaturationError * 100).toFixed(1)}%
                </span>
              ))}
            </span>
            <span className="badge warn">深网区建议降低雕刻深度或改用 FM 网</span>
          </div>
        </div>
      )}

      {calibs.length === 0 ? (
        <EmptyHint text="点击「实测并生成补偿曲线」，系统将在 GPU 上渲染梯尺、回读 TVI 并反解 LUT" />
      ) : (
        <>
          <div className="card">
            <div className="row" style={{ marginBottom: 10 }}>
              {calibs.map((c) => {
                const ink = job.inks.find((i) => i.id === c.inkId)!;
                return (
                  <button
                    key={c.inkId}
                    className={`btn small ${(selectedInk || calibs[0].inkId) === c.inkId ? '' : 'ghost'}`}
                    onClick={() => setSelectedInk(c.inkId)}
                  >
                    <span className="tag-ink">
                      <InkDot rgb={ink.color} />
                      {ink.name}
                      {c.after.maxAbsError < 0.02 ? ' ✓' : ' ✗'}
                    </span>
                  </button>
                );
              })}
            </div>

            {shown && (
              <div className="grid cols-2">
                <div>
                  <h3>TVI 传递曲线（{job.inks.find((i) => i.id === shown.inkId)?.name}）</h3>
                  <LineChart
                    xLabel="目标网点面积"
                    yLabel="印后有效面积"
                    series={[
                      {
                        label: '未补偿（实测）',
                        color: '#f87171',
                        points: shown.before.target.map((x, i) => ({ x, y: shown.before.measured[i] })),
                      },
                      {
                        label: '补偿后（实测）',
                        color: '#34d399',
                        points: shown.after.target.map((x, i) => ({ x, y: shown.after.measured[i] })),
                      },
                    ]}
                  />
                </div>
                <div>
                  <h3>补偿 LUT（目标 → 印版雕刻面积）</h3>
                  <LineChart
                    xLabel="目标网点面积"
                    yLabel="印版面积"
                    series={[
                      {
                        label: '补偿 LUT（减网）',
                        color: '#38bdf8',
                        points: shown.lut.map((v, i) => ({ x: i / 255, y: v })),
                      },
                    ]}
                  />
                </div>
              </div>
            )}
          </div>

          {shown && (
            <div className="card">
              <h3>补偿后各级偏差（绿色虚线为 ±2% 容差带）</h3>
              <ErrorBars
                values={shown.after.target.map((t, i) => ({ target: t, error: shown.after.measured[i] - t }))}
              />
              <div className="grid cols-4" style={{ marginTop: 10 }}>
                <Kpi label="最大绝对偏差" value={`${(shown.after.maxAbsError * 100).toFixed(3)}%`} tone={shown.after.maxAbsError < 0.02 ? 'good' : 'bad'} />
                <Kpi label="RMS 偏差" value={`${(shown.after.rmsError * 100).toFixed(3)}%`} tone="good" />
                <Kpi label="50% 处补偿前" value={`${((shown.before.measured[10] - 0.5) * 100).toFixed(1)}% TVI`} tone="warn" />
                <Kpi label="50% 处补偿后" value={`${((shown.after.measured[10] - 0.5) * 100).toFixed(2)}% TVI`} tone="good" />
              </div>
            </div>
          )}
        </>
      )}

      {curveSets.length > 0 && (
        <div className="card">
          <h3>已保存曲线集（IndexedDB）</h3>
          <table className="table">
            <thead>
              <tr><th>名称</th><th>生成时间</th><th>色版数</th><th>判定</th><th>当前应用</th></tr>
            </thead>
            <tbody>
              {curveSets.map((cs) => (
                <tr key={cs.id}>
                  <td>{cs.name}</td>
                  <td className="muted">{new Date(cs.createdAt).toLocaleString('zh-CN')}</td>
                  <td className="mono">{curves.filter((c) => c.curveSetId === cs.id).length || activeSeps.length}</td>
                  <td>
                    <span className={`badge ${cs.passed ? 'good' : 'bad'}`}>{cs.passed ? '全部 <2%' : '存在超差'}</span>
                  </td>
                  <td>{job.appliedCurveSetId === cs.id ? <span className="badge info">已应用</span> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
