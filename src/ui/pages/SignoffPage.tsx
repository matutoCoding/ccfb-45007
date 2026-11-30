import React, { useEffect, useState } from 'react';
import {
  PenTool,
  Download,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  FileImage,
  Signature,
  Archive,
  ExternalLink,
  Trash2,
  Image as ImageIcon,
} from 'lucide-react';
import type { Job, SignoffRecord, SignoffMetrics } from '../../model/types';
import { useApp, updateJob, refreshSignoffs, toast } from '../../state/store';
import { Badge, Metric, Modal } from '../components/primitives';
import { channelInputs, syncPlates, viewFor } from '../../sim/service';
import { gainModelFor, targetLabel } from '../../sim/physics';
import type { FlexoEngine } from '../../gpu/engine';
import { putAsset, saveSignoff, deleteSignoff, getAssetBlob, assetURL } from '../../db/store';
import { formatTime, uid } from '../../lib/math';
import { SUBSTRATE_PRESETS } from '../../model/presets';
import { ToneCurveChart, CurveLegend } from '../components/ToneCurveChart';

/** 签样大图渲染像素（A3 300dpi 上限内，兼顾可读与速度） */
const SIGNOFF_LONG_EDGE = 2400;

export function SignoffPage({ engine }: { engine: FlexoEngine | null }) {
  const job = useApp((s) => s.current);
  const signoffs = useApp((s) => s.signoffs);
  const gpu = useApp((s) => s.gpu);
  const [approver, setApprover] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<SignoffRecord | null>(null);

  useEffect(() => {
    if (job) setNote(job.note);
  }, [job?.id]);

  if (!job) return null;
  const anyComp = job.channels.some((c) => c.compensation);
  const worst = Math.max(0, ...job.channels.map((c) => c.compensation?.maxResidual ?? 0));
  const jobSignoffs = signoffs.filter((s) => s.jobId === job.id);

  const doSign = async () => {
    if (!approver.trim()) {
      toast('warn', '请填写签样人');
      return;
    }
    setBusy('渲染签样图…');
    try {
      let thumbnail = '';
      let proofAssetId = '';
      let simMs = 0;
      if (engine && job.artwork) {
        await syncPlates(engine, job);
        const longEdge = SIGNOFF_LONG_EDGE;
        const ratio = job.sizeMm.h / job.sizeMm.w;
        const w = Math.round(longEdge);
        const h = Math.round(longEdge * ratio);
        const inputs = channelInputs(job, { useLut: true });
        engine.setFrame(inputs, {
          substrate: job.substrate,
          press: job.press,
          trap: job.trap,
          groundColor: [0.93, 0.95, 0.97],
          backlight: 0.92,
          view: {
            originXmm: 0,
            originYmm: 0,
            widthMm: job.sizeMm.w,
            heightMm: job.sizeMm.h,
            pageWmm: job.sizeMm.w,
            pageHmm: job.sizeMm.h,
            pxW: w,
            pxH: h,
          },
        });
        const res = await engine.renderRegion(
          { originXmm: 0, originYmm: 0, widthMm: job.sizeMm.w, heightMm: job.sizeMm.h },
          { wMm: job.sizeMm.w, hMm: job.sizeMm.h },
          w,
          h,
        );
        simMs = res.ms;
        setBusy('编码签样图…');
        const img = new ImageData(new Uint8ClampedArray(res.data), w, h);
        const { blob, thumb } = await toPngAndThumb(img);
        proofAssetId = uid('proof');
        await putAsset({ id: proofAssetId, blob, w, h, kind: 'proof' });
        thumbnail = thumb;
      } else {
        // 无 GPU：复用已存稿件合成预览
        if (job.artwork?.preview) {
          const b = await getAssetBlob(job.artwork.preview);
          if (b) thumbnail = await blobToThumb(b);
        }
      }

      const metrics: SignoffMetrics = {
        maxResidual: worst,
        rawGain50: Math.max(0, ...job.channels.map((c) => c.compensation?.rawGain50 ?? 0)),
        simMs,
        channels: job.channels.map((c) => ({
          id: c.id,
          name: c.name,
          short: c.short,
          lpi: c.screening.lpi,
          angle: c.screening.angleDeg,
          kind: c.screening.kind,
          shape: c.screening.shape,
          gain50: c.compensation?.rawGain50 ?? 0,
          maxResidual: c.compensation?.maxResidual ?? 0,
          applied: c.useLut && !!c.compensation,
        })),
      };

      const rec: SignoffRecord = {
        id: uid('sign'),
        jobId: job.id,
        jobName: job.name,
        customer: job.customer,
        approver: approver.trim(),
        snapshot: structuredClone(job),
        proofAssetId,
        thumbnail,
        metrics,
        note,
        createdAt: Date.now(),
      };
      await saveSignoff(rec);
      await updateJob((j) => {
        j.status = 'signed';
        j.note = note;
      });
      await refreshSignoffs();
      toast('ok', `签样已保存 · ${approver.trim()} · 残差 ${worst.toFixed(2)}%`);
    } catch (e) {
      console.error(e);
      toast('err', `签样失败：${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="scroll">
      <div className="pad" style={{ maxWidth: 1240, margin: '0 auto' }}>
        {/* 签样卡 */}
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="card-head">
            <PenTool size={15} color="var(--accent)" />
            <span className="card-title">签样 · {job.name}</span>
            <span className="card-sub mono">{job.code}</span>
            <div className="card-actions">
              {job.status === 'signed' && (
                <Badge kind="ok">
                  <CheckCircle2 size={10} /> 已签样
                </Badge>
              )}
            </div>
          </div>
          <div className="card-body" style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 20 }}>
            <div className="col gap-14">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14 }}>
                <Metric label="最差残差" value={anyComp ? worst.toFixed(2) : '—'} unit={anyComp ? '%' : undefined} tone={anyComp ? (worst <= 2 ? 'ok' : 'bad') : ''} />
                <Metric label="色版" value={job.channels.length} sub={`${job.channels.filter((c) => c.useLut).length} 已补偿`} />
                <Metric label="承印物" value={SUBSTRATE_PRESETS.find((p) => p.kind === job.substrate.kind)?.label.split(' ')[0] ?? ''} sub={SUBSTRATE_PRESETS.find((p) => p.kind === job.substrate.kind)?.label} />
                <Metric label="压印宽度" value={(job.press.impressionMm * 1000).toFixed(0)} unit="µm" />
              </div>
              <div className="hr" style={{ margin: 0 }} />
              <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: 14 }}>
                <div className="field">
                  <div className="field-label">签样人</div>
                  <input className="input" placeholder="姓名 / 工号" value={approver} onChange={(e) => setApprover(e.target.value)} />
                </div>
                <div className="field">
                  <div className="field-label">签样备注</div>
                  <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
              </div>
              {!anyComp && (
                <div className="banner warn">
                  <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>尚未生成补偿曲线。建议先在「曲线补偿」页为每条色版计算 LUT，签样才会带上补偿后的工艺。</span>
                </div>
              )}
              {anyComp && worst > 2 && (
                <div className="banner err">
                  <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>最差残差 {worst.toFixed(2)}% 超过 2% 目标，签样前请检查工艺参数或调整目标曲线。</span>
                </div>
              )}
              {anyComp && worst <= 2 && (
                <div className="banner ok">
                  <CheckCircle2 size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>全部色版灰梯尺偏差 ≤ 2%，满足签样放行条件。</span>
                </div>
              )}
              <div className="row gap-8">
                <button className="btn primary lg" onClick={() => void doSign()} disabled={!!busy}>
                  {busy ? <Loader2 size={15} className="spin" /> : <Signature size={15} />}
                  {busy ?? '确认签样'}
                </button>
                {jobSignoffs.length > 0 && (
                  <button className="btn" onClick={() => setOpen(jobSignoffs[0])}>
                    <Archive size={13} /> 查看最近签样
                  </button>
                )}
              </div>
            </div>

            <div className="col gap-10">
              <div className="field-label">本次签样包含</div>
              <div
                style={{
                  background: 'var(--bg-0)',
                  border: '1px solid var(--line-2)',
                  borderRadius: 8,
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                  fontSize: 11,
                }}
              >
                {[
                  ['模拟图', 'PNG · 含网点放大图', !!job.artwork],
                  ['补偿曲线', anyComp ? `256 项 LUT × ${job.channels.filter((c) => c.useLut).length}` : '未生成', anyComp],
                  ['工艺参数', '版材/网纹辊/压力/套准', true],
                  ['灰梯尺目标', targetLabel(job.channels[0]?.screening.target ?? { kind: 'iso' }), true],
                  ['陷印设置', job.trap.enabled ? `${(job.trap.widthMm * 1000).toFixed(0)}µm ${job.trap.mode === 'spread' ? '扩边' : '缩边'}` : '关闭', job.trap.enabled],
                ].map(([k, v, ok]) => (
                  <div key={String(k)} className="row spread">
                    <span className="dim">{k}</span>
                    <span className="row gap-4" style={{ color: ok ? 'var(--fg-1)' : 'var(--fg-3)' }}>
                      {ok ? <CheckCircle2 size={11} color="var(--green)" /> : <AlertTriangle size={11} color="var(--fg-3)" />}
                      {v}
                    </span>
                  </div>
                ))}
              </div>
              <span style={{ fontSize: 10, color: 'var(--fg-3)', lineHeight: 1.6 }}>
                签样保存完整工艺快照与模拟图；导出供机台核对，不随后续改动作业而变化。
              </span>
            </div>
          </div>
        </div>

        {/* 签样历史 */}
        <div className="card">
          <div className="card-head">
            <Archive size={15} color="var(--cyan)" />
            <span className="card-title">签样记录</span>
            <span className="card-sub">全部作业 · {signoffs.length} 条</span>
          </div>
          {signoffs.length === 0 ? (
            <div className="empty" style={{ padding: 36 }}>
              <div className="empty-icon">
                <Signature size={20} />
              </div>
              <div className="empty-title">尚无签样</div>
              <div className="empty-desc">完成补偿后在此签样，记录将连同模拟图与工艺参数一并导出给机台。</div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 1, background: 'var(--line-1)' }}>
              {signoffs.map((s) => (
                <SignoffTile key={s.id} rec={s} onOpen={() => setOpen(s)} onDelete={async () => {
                  await deleteSignoff(s.id);
                  await refreshSignoffs();
                  toast('ok', '签样记录已删除');
                }} />
              ))}
            </div>
          )}
        </div>
      </div>

      <SignoffDetail rec={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function SignoffTile({ rec, onOpen, onDelete }: { rec: SignoffRecord; onOpen: () => void; onDelete: () => void }) {
  return (
    <div style={{ background: 'var(--bg-1)', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        onClick={onOpen}
        style={{ height: 130, background: '#fff', borderRadius: 6, border: '1px solid var(--line-2)', overflow: 'hidden', cursor: 'pointer', display: 'grid', placeItems: 'center' }}
      >
        {rec.thumbnail ? (
          <img src={rec.thumbnail} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        ) : (
          <ImageIcon size={22} color="#bbb" />
        )}
      </div>
      <div className="row spread">
        <div className="col" style={{ gap: 1, minWidth: 0 }}>
          <span style={{ fontSize: 12, fontWeight: 550, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rec.jobName}</span>
          <span style={{ fontSize: 10, color: 'var(--fg-3)' }}>{formatTime(rec.createdAt)} · {rec.approver}</span>
        </div>
        <Badge kind={rec.metrics.maxResidual <= 2 ? 'ok' : 'bad'}>{rec.metrics.maxResidual.toFixed(2)}%</Badge>
      </div>
      <div className="row gap-4">
        <button className="btn sm" style={{ flex: 1 }} onClick={onOpen}>
          <ExternalLink size={11} /> 打开
        </button>
        <button className="btn sm ghost" onClick={onDelete} title="删除">
          <Trash2 size={11} />
        </button>
      </div>
    </div>
  );
}

function SignoffDetail({ rec, onClose }: { rec: SignoffRecord | null; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (rec?.proofAssetId) {
      void assetURL(rec.proofAssetId).then((u) => alive && setUrl(u));
    }
    return () => {
      alive = false;
    };
  }, [rec?.proofAssetId]);

  if (!rec) return null;
  const job = rec.snapshot;

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(rec, null, 2)], { type: 'application/json' });
    download(blob, `${rec.jobName}_${new Date(rec.createdAt).toISOString().slice(0, 10)}_签样.json`);
  };
  const exportPng = async () => {
    const b = await getAssetBlob(rec.proofAssetId);
    if (b) download(b, `${rec.jobName}_签样模拟图.png`);
    else toast('warn', '该签样无模拟图');
  };

  return (
    <Modal
      open={!!rec}
      title={`签样详情 · ${rec.jobName}`}
      wide
      onClose={onClose}
      icon={<Signature size={16} color="var(--green)" />}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} style={{ marginRight: 'auto' }}>
            关闭
          </button>
          <button className="btn" onClick={exportJson}>
            <Download size={13} /> 工艺参数 JSON
          </button>
          <button className="btn primary" onClick={() => void exportPng()} disabled={!url}>
            <FileImage size={13} /> 模拟图 PNG
          </button>
        </>
      }
    >
      <div className="col gap-14">
        <div className="row spread gap-12">
          <div className="row gap-6">
            <Badge kind={rec.metrics.maxResidual <= 2 ? 'ok' : 'bad'}>
              <CheckCircle2 size={10} /> 残差 {rec.metrics.maxResidual.toFixed(2)}%
            </Badge>
            <Badge kind="muted">{rec.approver}</Badge>
            <Badge kind="info">{formatTime(rec.createdAt)}</Badge>
          </div>
          <span className="mono dim" style={{ fontSize: 10 }}>
            模拟 {rec.metrics.simMs.toFixed(0)}ms
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 14 }}>
          <div style={{ background: '#fff', borderRadius: 6, border: '1px solid var(--line-2)', overflow: 'hidden', display: 'grid', placeItems: 'center', minHeight: 200 }}>
            {url ? <img src={url} alt="proof" style={{ maxWidth: '100%', maxHeight: 300, objectFit: 'contain' }} /> : <ImageIcon size={26} color="#bbb" />}
          </div>
          <div className="col gap-8" style={{ fontSize: 11 }}>
            <Row k="客户" v={rec.customer} />
            <Row k="成品尺寸" v={`${job.sizeMm.w}×${job.sizeMm.h} mm`} />
            <Row k="承印物" v={SUBSTRATE_PRESETS.find((p) => p.kind === job.substrate.kind)?.label ?? job.substrate.kind} />
            <Row k="压印宽度" v={`${(job.press.impressionMm * 1000).toFixed(0)} µm`} />
            <Row k="机速" v={`${job.press.speedMpm} m/min`} />
            <Row k="变形系数" v={`${(job.press.deform * 100).toFixed(0)}%`} />
            <Row k="陷印" v={job.trap.enabled ? `${(job.trap.widthMm * 1000).toFixed(0)}µm · ${job.trap.mode === 'spread' ? '扩边' : '缩边'} · ${(job.trap.strength * 100).toFixed(0)}%` : '关闭'} />
            {rec.note && <div className="banner info" style={{ marginTop: 4, fontSize: 10 }}>{rec.note}</div>}
          </div>
        </div>

        <div>
          <div className="section-title">色版工艺</div>
          <table className="table">
            <thead>
              <tr>
                <th>色版</th>
                <th>加网</th>
                <th className="num">补偿前 50%</th>
                <th className="num">补偿后残差</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {rec.metrics.channels.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td className="mono dim" style={{ fontSize: 10.5 }}>
                    {c.kind.toUpperCase()} {c.lpi}lpi {c.kind === 'am' ? `${c.angle}°` : ''}
                  </td>
                  <td className="num mono">+{c.gain50.toFixed(1)}%</td>
                  <td className="num mono" style={{ color: c.maxResidual <= 2 ? 'var(--green)' : 'var(--red)' }}>
                    {c.applied ? `${c.maxResidual.toFixed(2)}%` : '—'}
                  </td>
                  <td>{c.applied ? <Badge kind="ok">已补偿</Badge> : <Badge kind="muted">原始</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {job.channels[0]?.compensation && (
          <div>
            <div className="section-title">补偿曲线（{job.channels[0].short}）</div>
            <ToneCurveChart
              width={520}
              height={220}
              target={job.channels[0].compensation.target}
              measured={job.channels[0].compensation.measured}
              verified={job.channels[0].compensation.verified}
              lut={job.channels[0].compensation.lut}
              showLut
            />
            <div style={{ marginTop: 8 }}>
              <CurveLegend />
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="row spread">
      <span className="dim">{k}</span>
      <span className="mono" style={{ fontSize: 10.5, color: 'var(--fg-1)' }}>
        {v}
      </span>
    </div>
  );
}

/* ---------------- 图片工具 ---------------- */

async function toPngAndThumb(img: ImageData): Promise<{ blob: Blob; thumb: string }> {
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  cv.getContext('2d')!.putImageData(img, 0, 0);
  const blob = await new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('PNG 编码失败'))), 'image/png'));

  // 缩略图
  const tw = 420;
  const th = Math.round((img.height / img.width) * tw);
  const tc = document.createElement('canvas');
  tc.width = tw;
  tc.height = th;
  tc.getContext('2d')!.drawImage(cv, 0, 0, tw, th);
  return { blob, thumb: tc.toDataURL('image/jpeg', 0.82) };
}

async function blobToThumb(b: Blob): Promise<string> {
  const bmp = await createImageBitmap(b);
  const tw = 420;
  const th = Math.round((bmp.height / bmp.width) * tw);
  const c = document.createElement('canvas');
  c.width = tw;
  c.height = th;
  c.getContext('2d')!.drawImage(bmp, 0, 0, tw, th);
  return c.toDataURL('image/jpeg', 0.82);
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

void viewFor;
void gainModelFor;
