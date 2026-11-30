import { useState } from 'react';
import JSZip from 'jszip';
import { useCurrentJob, useStore } from '../state/store';
import { EmptyHint, Field, InkDot, Kpi } from '../components/Controls';
import { getCachedArtwork } from './JobsPage';
import { prepareProof, runProof } from '../webgpu/useEngine';
import { SUBSTRATE_OPTICS } from '../webgpu/model';
import type { ApprovalRecord } from '../types';

export default function ApprovalPage() {
  const job = useCurrentJob();
  const {
    plates,
    anilox,
    curves,
    curveSets,
    approvals,
    engineMode,
    saveApproval,
    showToast,
  } = useStore();
  const [operator, setOperator] = useState('');
  const [note, setNote] = useState('');
  const [exporting, setExporting] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string>('');

  if (!job) {
    return (
      <div>
        <h2 className="page-title">签样导出</h2>
        <EmptyHint text="请先在作业管理页选择作业" />
      </div>
    );
  }

  const plate = plates.find((p) => p.id === job.process.plateId);
  const roller = anilox.find((a) => a.id === job.process.aniloxId);
  const artwork = getCachedArtwork(job.id);
  const passed = curves.every((c) => c.maxAbsError < 0.02) && curves.length > 0;
  const worstErr = curves.length ? Math.max(...curves.map((c) => c.maxAbsError)) : null;

  function buildSpecText(): string {
    const lines: string[] = [];
    lines.push('========================================');
    lines.push('  柔版印刷签样工艺单（机台指导文件）');
    lines.push('========================================');
    lines.push(`作业名称：${job!.name}`);
    lines.push(`成品尺寸：${job!.widthMm} × ${job!.heightMm} mm`);
    lines.push(`稿件来源：${job!.sourceName}`);
    lines.push(`导出时间：${new Date().toLocaleString('zh-CN')}`);
    lines.push(`操作员：${operator || '（未填写）'}`);
    lines.push('');
    lines.push('--- 版材 / 网纹辊 ---');
    lines.push(`版材：${plate?.name}（邵氏 ${plate?.shoreHardness}A，厚 ${plate?.thicknessMm}mm，张力 ${plate?.surfaceTension}dyn/cm）`);
    lines.push(`网纹辊：${roller?.name}（${roller?.lineScreen}lpi，载墨量 ${roller?.volume}bcm，雕刻角 ${roller?.cellAngle}°）`);
    lines.push('');
    lines.push('--- 印刷工艺参数 ---');
    lines.push(`印刷压力：${job!.process.printingPressureN} N`);
    lines.push(`机速：${job!.process.pressSpeedMpm} m/min`);
    lines.push(`油墨粘度：${job!.process.inkViscosityS} s（查恩杯）`);
    lines.push(`承印物：${SUBSTRATE_OPTICS[job!.process.substrate].label}`);
    lines.push(`陷印量：${job!.process.trapMm} mm`);
    lines.push('');
    lines.push('--- 分色加网参数 ---');
    for (const sep of job!.separations) {
      if (!sep.enabled) continue;
      const ink = job!.inks.find((i) => i.id === sep.inkId)!;
      lines.push(
        `[${ink.id}] ${ink.name}${ink.isSpot ? '（专色）' : ''}：${sep.screen.mode} / ${sep.screen.shape} / ${sep.screen.lpi}lpi / ${sep.screen.angleDeg}°` +
          (sep.screen.mode === 'FM' ? ` / 微点 ${sep.screen.fmSpotSizeUm}µm` : '') +
          ` / 套准偏移 (${sep.regOffsetMm[0].toFixed(2)}, ${sep.regOffsetMm[1].toFixed(2)})mm`,
      );
    }
    lines.push('');
    lines.push('--- 补偿曲线（256 级 LUT，目标面积→印版面积）---');
    for (const c of curves) {
      lines.push(`[${c.inkId}] maxErr=${(c.maxAbsError * 100).toFixed(3)}% rms=${(c.rmsError * 100).toFixed(3)}%`);
      lines.push(c.lut.map((v) => v.toFixed(4)).join(','));
    }
    lines.push('');
    lines.push(`签样判定：${passed ? '通过（全色版偏差 < 2%）' : '未通过 / 未标定'}`);
    if (worstErr !== null) lines.push(`全色版最大偏差：${(worstErr * 100).toFixed(3)}%`);
    lines.push(`备注：${note || '无'}`);
    lines.push('========================================');
    return lines.join('\n');
  }

  async function doExport() {
    if (!job) return;
    if (!artwork) {
      showToast('缺少稿件位图，请回到作业管理页重新生成或导入');
      return;
    }
    setExporting(true);
    try {
      const lutMap = new Map(curves.map((c) => [c.inkId, c.lut]));
      const prepared = await prepareProof(job, artwork, lutMap, 200);
      const proof = await runProof(engineMode === 'gpu' ? 'gpu' : 'cpu', prepared.input);

      const zip = new JSZip();
      const folder = zip.folder(`${job.name.replace(/[\\/:*?"<>|]/g, '_')}-签样包`)!;

      // 模拟图
      const compCanvas = new OffscreenCanvas(proof.composite.width, proof.composite.height);
      compCanvas.getContext('2d')!.drawImage(proof.composite, 0, 0);
      folder.file('模拟打样图-叠印.png', await compCanvas.convertToBlob({ type: 'image/png' }));
      for (const ch of proof.channels) {
        const c = new OffscreenCanvas(ch.bitmap.width, ch.bitmap.height);
        c.getContext('2d')!.drawImage(ch.bitmap, 0, 0);
        folder.file(`色版-${ch.inkId}-覆盖率.png`, await c.convertToBlob({ type: 'image/png' }));
      }

      // 工艺单
      folder.file('机台工艺单.txt', buildSpecText());

      // 曲线 JSON（机台软件可直接导入）
      folder.file(
        '补偿曲线.json',
        JSON.stringify(
          {
            jobId: job.id,
            jobName: job.name,
            exportedAt: Date.now(),
            curves: curves.map((c) => ({
              inkId: c.inkId,
              maxAbsError: c.maxAbsError,
              rmsError: c.rmsError,
              lut: c.lut,
              measuredBefore: c.measuredBefore,
              measuredAfter: c.measuredAfter,
            })),
          },
          null,
          2,
        ),
      );

      // 完整参数快照
      folder.file('工艺参数快照.json', JSON.stringify({ job, plate, roller, engineMode, timing: proof.timing }, null, 2));

      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const fileName = `${job.name.replace(/[\\/:*?"<>|]/g, '_')}-签样包.zip`;

      const rec: ApprovalRecord = {
        id: `approval-${Date.now().toString(36)}`,
        jobId: job.id,
        createdAt: Date.now(),
        operator: operator || '未署名',
        note,
        curveSetId: job.appliedCurveSetId,
        paramsSnapshot: JSON.stringify({ job, plate, roller }),
        exportFileName: fileName,
      };
      await saveApproval(rec, blob);

      const url = URL.createObjectURL(blob);
      setPreviewUrl(url);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      showToast(`签样包已导出：${fileName}（含模拟图、工艺单、LUT 曲线）`);
    } catch (e) {
      showToast(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div>
      <h2 className="page-title">签样导出</h2>
      <p className="page-sub">签样包包含模拟图、分色覆盖率图、256 级补偿 LUT 与完整工艺参数，直接下发机台</p>

      <div className="grid cols-3">
        <Kpi label="补偿曲线" value={curves.length ? `${curves.length} 条` : '未标定'} tone={curves.length ? 'good' : 'warn'} />
        <Kpi
          label="最大网点偏差"
          value={worstErr !== null ? `${(worstErr * 100).toFixed(2)}%` : '—'}
          tone={worstErr !== null && worstErr < 0.02 ? 'good' : 'bad'}
          sub="容差 < 2%"
        />
        <Kpi label="签样判定" value={passed ? '通过' : '待处理'} tone={passed ? 'good' : 'warn'} />
      </div>

      <div className="card">
        <h3>签样信息</h3>
        <div className="grid cols-2">
          <Field label="操作员 / 机长">
            <input value={operator} onChange={(e) => setOperator(e.target.value)} placeholder="姓名或工号" />
          </Field>
          <Field label="备注（机台注意事项）">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="如：首件确认后批量，注意 M 版套准" />
          </Field>
        </div>
      </div>

      <div className="card">
        <h3>签样内容清单</h3>
        <table className="table">
          <tbody>
            <tr><td>模拟打样图（叠印合成 PNG）</td><td className="muted">200dpi，含承印物底色、套准偏移、陷印效果</td></tr>
            {job.separations.filter((s) => s.enabled).map((s) => (
              <tr key={s.inkId}>
                <td className="tag-ink">
                  <InkDot rgb={job.inks.find((i) => i.id === s.inkId)!.color} />
                  色版 {s.inkId} 覆盖率图
                </td>
                <td className="muted">{s.screen.mode} {s.screen.lpi}lpi {s.screen.angleDeg}°</td>
              </tr>
            ))}
            <tr><td>机台工艺单 TXT</td><td className="muted">版材/网纹辊/压力/粘度/速度/加网参数，人读格式</td></tr>
            <tr><td>补偿曲线 JSON</td><td className="muted">256 级 LUT + 补偿前后实测 TVI，机台软件可导入</td></tr>
            <tr><td>工艺参数快照 JSON</td><td className="muted">完整作业参数与模拟计时，便于追溯</td></tr>
          </tbody>
        </table>
        <div style={{ marginTop: 14 }} className="row spread">
          <span className="muted" style={{ fontSize: 12 }}>
            引擎：{engineMode === 'gpu' ? 'WebGPU' : 'CPU 后备'} · 曲线集：
            {curveSets[0]?.name ?? '无'}
          </span>
          <button className="btn" disabled={exporting} onClick={doExport}>
            {exporting ? '正在渲染并打包…' : '✅ 确认签样并导出 ZIP'}
          </button>
        </div>
      </div>

      {previewUrl && (
        <div className="card">
          <h3>最近一次导出的模拟图</h3>
          <div className="canvas-frame">
            <img src={previewUrl} alt="签样模拟图" />
          </div>
        </div>
      )}

      {approvals.length > 0 && (
        <div className="card">
          <h3>签样记录（IndexedDB）</h3>
          <table className="table">
            <thead>
              <tr><th>时间</th><th>操作员</th><th>备注</th><th>导出文件</th></tr>
            </thead>
            <tbody>
              {approvals.map((a) => (
                <tr key={a.id}>
                  <td className="muted">{new Date(a.createdAt).toLocaleString('zh-CN')}</td>
                  <td>{a.operator}</td>
                  <td className="muted">{a.note || '—'}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{a.exportFileName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
