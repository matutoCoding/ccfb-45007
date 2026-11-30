import React, { useRef, useState } from 'react';
import {
  Plus,
  FileUp,
  Sparkles,
  Trash2,
  Copy,
  Layers,
  ArrowRight,
  FileText,
  Image as ImageIcon,
  Loader2,
  AlertTriangle,
  Package,
} from 'lucide-react';
import type { ArtworkMeta, Job } from '../../model/types';
import * as st from '../../state/store';
import { useApp, toast, updateJob, selectJob, createJob, removeJob, duplicateJob } from '../../state/store';
import { putAsset, deleteAsset, saveJob, assetURL } from '../../db/store';
import { renderArtwork, grayToPngBlob, rasterToDataURL } from '../../art/sample';
import { loadImageData, pdfToImageData, separate } from '../../art/import';
import { invalidateArt } from '../../sim/service';
import { Modal } from '../components/primitives';
import { JobStatusPill } from '../components/JobSwitcher';
import { formatTime, uid } from '../../lib/math';
import { SUBSTRATE_PRESETS } from '../../model/presets';

export function JobsPage() {
  const jobs = useApp((s) => s.jobs);
  const current = useApp((s) => s.current);
  const [importOpen, setImportOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [confirmDel, setConfirmDel] = useState<Job | null>(null);

  return (
    <div className="scroll">
      <div className="pad" style={{ maxWidth: 1240, margin: '0 auto' }}>
        <div className="row spread" style={{ marginBottom: 18 }}>
          <div className="col" style={{ gap: 3 }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 650, letterSpacing: '-0.01em' }}>作业</h1>
            <span className="muted" style={{ fontSize: 12 }}>
              导入稿件、定义成品尺寸与承印物，进入打样流程
            </span>
          </div>
          <div className="row gap-8">
            <button className="btn" onClick={() => setNewOpen(true)}>
              <Plus size={14} /> 新建作业
            </button>
            <button className="btn primary" onClick={() => setImportOpen(true)} disabled={!current}>
              <FileUp size={14} /> 导入稿件
            </button>
          </div>
        </div>

        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 40 }} />
                <th>作业</th>
                <th>客户 / 编号</th>
                <th>尺寸</th>
                <th>承印物</th>
                <th>色版</th>
                <th>稿件</th>
                <th>状态</th>
                <th className="num" style={{ minWidth: 108 }}>最近更新</th>
                <th style={{ width: 78 }} />
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => {
                const sub = SUBSTRATE_PRESETS.find((p) => p.kind === j.substrate.kind);
                return (
                  <tr
                    key={j.id}
                    className={j.id === current?.id ? 'selected' : ''}
                    onClick={() => void selectJob(j.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>
                      {j.id === current?.id ? (
                        <span style={{ color: 'var(--accent)', fontSize: 14 }}>●</span>
                      ) : (
                        <span style={{ color: 'var(--line-3)', fontSize: 14 }}>○</span>
                      )}
                    </td>
                    <td>
                      <div className="col" style={{ gap: 1 }}>
                        <span style={{ fontWeight: 550 }}>{j.name}</span>
                        <span style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>{j.note.slice(0, 34)}…</span>
                      </div>
                    </td>
                    <td>
                      <div className="col" style={{ gap: 1 }}>
                        <span>{j.customer}</span>
                        <span className="mono dim" style={{ fontSize: 10 }}>
                          {j.code}
                        </span>
                      </div>
                    </td>
                    <td className="mono">
                      {j.sizeMm.w}×{j.sizeMm.h}
                    </td>
                    <td>
                      <span className="row gap-4">
                        <Package size={12} color="var(--fg-3)" />
                        {sub?.label ?? j.substrate.kind}
                      </span>
                    </td>
                    <td>
                      <div className="row gap-4">
                        {j.channels.map((c) => (
                          <span
                            key={c.id}
                            title={c.name}
                            style={{
                              width: 13,
                              height: 13,
                              borderRadius: 3,
                              background: `rgb(${c.inkColor.r * 255},${c.inkColor.g * 255},${c.inkColor.b * 255})`,
                              border: '1px solid rgba(255,255,255,.16)',
                              boxShadow: c.useLut ? '0 0 0 1.5px var(--accent)' : undefined,
                            }}
                          />
                        ))}
                        <span className="dim" style={{ fontSize: 10 }}>
                          ×{j.channels.length}
                        </span>
                      </div>
                    </td>
                    <td>
                      {j.artwork ? (
                        <span className="pill info">
                          <ImageIcon size={10} /> {j.artwork.source === 'sample' ? '测试稿' : j.artwork.source.toUpperCase()}
                        </span>
                      ) : (
                        <span className="pill muted">未导入</span>
                      )}
                    </td>
                    <td>
                      <JobStatusPill job={j} />
                    </td>
                    <td className="num dim" style={{ fontSize: 10, whiteSpace: 'nowrap' }}>
                      {formatTime(j.updatedAt)}
                    </td>
                    <td>
                      <div className="row gap-4" onClick={(e) => e.stopPropagation()}>
                        <button className="btn ghost sm" title="复制作业" onClick={() => void duplicateJob(j.id)}>
                          <Copy size={12} />
                        </button>
                        <button
                          className="btn ghost sm"
                          title="删除"
                          onClick={() => setConfirmDel(j)}
                          disabled={jobs.length <= 1}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {current && <JobDetail job={current} onImport={() => setImportOpen(true)} />}
      </div>

      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        job={current}
      />
      <NewJobModal open={newOpen} onClose={() => setNewOpen(false)} />

      <Modal
        open={!!confirmDel}
        title="删除作业"
        onClose={() => setConfirmDel(null)}
        footer={
          <>
            <button className="btn" onClick={() => setConfirmDel(null)}>
              取消
            </button>
            <button
              className="btn danger"
              onClick={async () => {
                if (confirmDel) {
                  await removeJob(confirmDel.id);
                  toast('ok', '作业已删除');
                }
                setConfirmDel(null);
              }}
            >
              确认删除
            </button>
          </>
        }
      >
        <div className="banner warn">
          <span>
            将永久删除「{confirmDel?.name}」及其稿件位图。签样记录会保留，但不再能打开对应作业。
          </span>
        </div>
      </Modal>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 作业详情                                                            */
/* ------------------------------------------------------------------ */

function JobDetail({ job, onImport }: { job: Job; onImport: () => void }) {
  const [name, setName] = useState(job.name);
  const [customer, setCustomer] = useState(job.customer);
  const [note, setNote] = useState(job.note);
  React.useEffect(() => {
    setName(job.name);
    setCustomer(job.customer);
    setNote(job.note);
  }, [job.id, job.name, job.customer, job.note]);

  const save = async () => {
    await updateJob((j) => {
      j.name = name.trim() || j.name;
      j.customer = customer.trim();
      j.note = note;
    });
    toast('ok', '作业信息已保存');
  };

  const next = () => st.setPage('plate');

  return (
    <div style={{ marginTop: 20, display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 16 }}>
      <div className="card">
        <div className="card-head">
          <span className="card-title">作业信息</span>
          <span className="card-sub mono">{job.code}</span>
        </div>
        <div className="card-body" style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field">
              <div className="field-label">作业名称</div>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={save} />
            </div>
            <div className="field">
              <div className="field-label">客户</div>
              <input className="input" value={customer} onChange={(e) => setCustomer(e.target.value)} onBlur={save} />
            </div>
          </div>
          <div className="field">
            <div className="field-label">
              工艺备注 <span className="hint">随签样导出给机台</span>
            </div>
            <textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} onBlur={save} />
          </div>
          <div className="row gap-8">
            <button className="btn" onClick={onImport}>
              <FileUp size={13} /> {job.artwork ? '重新导入稿件' : '导入稿件'}
            </button>
            {job.artwork && (
              <button className="btn primary" onClick={next}>
                进入工艺设置 <ArrowRight size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <span className="card-title">稿件</span>
          {job.artwork && <span className="card-sub mono">{job.artwork.name}</span>}
        </div>
        <div className="card-body">
          {job.artwork ? (
            <div className="col gap-10">
              <ArtworkThumb job={job} />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 12px', fontSize: 11 }}>
                <InfoRow label="像素" value={`${job.artwork.widthPx} × ${job.artwork.heightPx}`} />
                <InfoRow label="分辨率" value={`${job.artwork.dpi} dpi`} />
                <InfoRow label="来源" value={job.artwork.source === 'sample' ? '系统测试稿' : job.artwork.source.toUpperCase()} />
                <InfoRow label="色版" value={`${Object.keys(job.artwork.plates).length} 个`} />
                <InfoRow label="灰梯尺" value={job.artwork.ramp ? `${job.artwork.ramp.steps} 级` : '无'} />
                <InfoRow label="尺寸" value={`${job.sizeMm.w}×${job.sizeMm.h} mm`} />
              </div>
            </div>
          ) : (
            <div className="empty" style={{ padding: '24px 10px' }}>
              <div className="empty-icon">
                <FileText size={20} />
              </div>
              <div className="empty-title">尚未导入稿件</div>
              <div className="empty-desc">支持 PDF（取指定页）与 PNG；可一键生成带渐变与小字的测试稿。</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="row spread">
      <span className="dim">{label}</span>
      <span className="mono" style={{ fontSize: 10.5 }}>
        {value}
      </span>
    </div>
  );
}

function ArtworkThumb({ job }: { job: Job }) {
  const [url, setUrl] = useState<string | null>(null);
  React.useEffect(() => {
    let alive = true;
    if (!job.artwork?.preview) {
      setUrl(null);
      return;
    }
    void assetURL(job.artwork.preview).then((u) => {
      if (alive) setUrl(u);
    });
    return () => {
      alive = false;
    };
  }, [job.artwork?.preview]);
  if (!url) return <div style={{ height: 120, background: 'var(--bg-0)', borderRadius: 6 }} />;
  return (
    <img
      src={url}
      alt="preview"
      style={{ width: '100%', maxHeight: 180, objectFit: 'contain', background: '#fff', borderRadius: 6, border: '1px solid var(--line-2)' }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* 导入                                                                */
/* ------------------------------------------------------------------ */

function ImportModal({ open, onClose, job }: { open: boolean; onClose: () => void; job: Job | null }) {
  const [tab, setTab] = useState<'file' | 'sample'>('sample');
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState('');
  const [dpi, setDpi] = useState(300);
  const [page, setPage] = useState(1);
  const [pdfPages, setPdfPages] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      setWarn([]);
      setErr(null);
      setFile(null);
      setPreview(null);
      setPdfPages(0);
      setPage(1);
      setLabel('');
    }
  }, [open]);

  const doImport = async () => {
    if (!job) return;
    setBusy(true);
    setErr(null);
    try {
      let img: ImageData;
      let warnings: string[] = [];
      let source: ArtworkMeta['source'];
      let name = label;

      if (tab === 'sample') {
        setLabel('生成测试稿中…');
        const art = renderArtwork({
          widthMm: job.sizeMm.w,
          heightMm: job.sizeMm.h,
          dpi,
          channels: job.channels,
          rampSteps: 24,
        });
        img = art.preview!;
        source = 'sample';
        name = '系统测试稿 · 渐变 + 小字 + 灰梯尺';
        // 用生成的版位图
        await commitImport(job, {
          plates: art.plates,
          width: art.width,
          height: art.height,
          dpi,
          preview: art.preview!,
          ramp: art.ramp,
          source,
          name,
          warnings,
        });
        setBusy(false);
        setLabel('');
        onClose();
        toast('ok', '测试稿件已生成并分色');
        return;
      }

      if (!file) {
        setErr('请选择文件');
        setBusy(false);
        return;
      }

      if (file.type === 'application/pdf') {
        setLabel('解析 PDF 中…');
        const buf = await file.arrayBuffer();
        const res = await pdfToImageData(buf, { dpi, page, maxPx: 6000 });
        img = res.image;
        setPdfPages(res.pages);
        warnings = [...res.warnings];
        source = 'pdf';
      } else {
        setLabel('解码图片中…');
        img = await loadImageData(file);
        source = 'png';
      }
      name = label || file.name.replace(/\.[^.]+$/, '');

      setLabel('分色中…');
      await new Promise((r) => setTimeout(r, 30));
      const sep = separate(img, job.channels);
      warnings = [...warnings, ...sep.warnings];

      await commitImport(job, {
        plates: sep.plates,
        width: sep.width,
        height: sep.height,
        dpi: source === 'pdf' ? dpi : Math.round((img.width / (job.sizeMm.w / 25.4)) || 300),
        preview: sep.preview,
        ramp: null,
        source,
        name,
        warnings,
      });
      onClose();
      toast('ok', `已导入 ${name}，分色出 ${Object.keys(sep.plates).length} 个色版`);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
      setLabel('');
    }
  };

  const onPick = async (f: File | null) => {
    if (!f) return;
    setFile(f);
    setErr(null);
    setPreview(null);
    if (f.type === 'application/pdf') {
      try {
        const buf = await f.arrayBuffer();
        const res = await pdfToImageData(buf, { dpi: 60, page: 1, maxPx: 900 });
        setPdfPages(res.pages);
        setPreview(imageDataToUrl(res.image));
      } catch (e) {
        setErr(`PDF 解析失败：${e instanceof Error ? e.message : e}`);
      }
    } else {
      try {
        const img = await loadImageData(f);
        setPreview(imageDataToUrl(img));
      } catch (e) {
        setErr(`图片解码失败：${e instanceof Error ? e.message : e}`);
      }
    }
  };

  const refreshPdfPreview = async (p: number) => {
    if (!file || file.type !== 'application/pdf') return;
    try {
      const buf = await file.arrayBuffer();
      const res = await pdfToImageData(buf, { dpi: 60, page: p, maxPx: 900 });
      setPreview(imageDataToUrl(res.image));
      setPage(p);
    } catch {
      /* ignore */
    }
  };

  return (
    <Modal
      open={open}
      title="导入稿件"
      wide
      onClose={onClose}
      icon={<FileUp size={16} color="var(--accent)" />}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={() => void doImport()} disabled={busy || !job}>
            {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
            {busy ? label || '处理中…' : tab === 'sample' ? '生成测试稿并分色' : '导入并分色'}
          </button>
        </>
      }
    >
      <div className="tabs" style={{ marginBottom: 16 }}>
        <button className={`tab ${tab === 'sample' ? 'active' : ''}`} onClick={() => setTab('sample')}>
          <Sparkles size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
          生成测试稿
        </button>
        <button className={`tab ${tab === 'file' ? 'active' : ''}`} onClick={() => setTab('file')}>
          <FileUp size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
          上传 PDF / PNG
        </button>
      </div>

      {tab === 'sample' ? (
        <div className="col gap-14">
          <div className="banner info">
            <span>
              生成一张 {job?.sizeMm.w}×{job?.sizeMm.h}mm 的软包装测试稿：四角渐变块、24 级灰梯尺、4–9pt
              小字说明块、叠印/陷印测试条与一个深色实地块。按当前 {job?.channels.length} 个色版自动分色。
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field">
              <div className="field-label">渲染分辨率</div>
              <select className="select" value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>
                <option value={200}>200 dpi · 预览用</option>
                <option value={300}>300 dpi · 推荐</option>
                <option value={400}>400 dpi · 高精度</option>
              </select>
            </div>
            <div className="field">
              <div className="field-label">色版</div>
              <div className="input row gap-6" style={{ alignItems: 'center', cursor: 'default' }}>
                {job?.channels.map((c) => (
                  <span
                    key={c.id}
                    className="row gap-4"
                    style={{ fontSize: 11, color: 'var(--fg-2)' }}
                    title={c.name}
                  >
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 2,
                        background: `rgb(${c.inkColor.r * 255},${c.inkColor.g * 255},${c.inkColor.b * 255})`,
                      }}
                    />
                    {c.short}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div className="banner warn">
            <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              测试稿会覆盖当前作业的稿件位图。若已有客户稿，请先复制作业或另存。
            </span>
          </div>
        </div>
      ) : (
        <div className="col gap-14">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void onPick(e.dataTransfer.files?.[0] ?? null);
            }}
            onClick={() => inputRef.current?.click()}
            style={{
              border: '1.5px dashed var(--line-3)',
              borderRadius: 10,
              padding: 24,
              textAlign: 'center',
              cursor: 'pointer',
              background: 'var(--bg-0)',
              transition: 'border-color .15s',
            }}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf"
              style={{ display: 'none' }}
              onChange={(e) => void onPick(e.target.files?.[0] ?? null)}
            />
            <div className="col center gap-6">
              <FileUp size={22} color="var(--fg-3)" />
              <span style={{ fontSize: 12.5, color: 'var(--fg-1)' }}>
                {file ? file.name : '点击选择或拖入 PDF / PNG'}
              </span>
              <span style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>
                PDF 取指定页 · 最大 6000px · 自动分色到当前 {job?.channels.length} 个色版
              </span>
            </div>
          </div>

          {preview && (
            <div className="row gap-12" style={{ alignItems: 'flex-start' }}>
              <img
                src={preview}
                alt="preview"
                style={{ maxWidth: 240, maxHeight: 180, border: '1px solid var(--line-2)', borderRadius: 6, background: '#fff' }}
              />
              <div className="col gap-10" style={{ flex: 1 }}>
                {pdfPages > 1 && (
                  <div className="field">
                    <div className="field-label">
                      PDF 页码 <span className="hint">共 {pdfPages} 页</span>
                    </div>
                    <select className="select" value={page} onChange={(e) => void refreshPdfPreview(Number(e.target.value))}>
                      {Array.from({ length: pdfPages }, (_, i) => (
                        <option key={i} value={i + 1}>
                          第 {i + 1} 页
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="field">
                  <div className="field-label">渲染 dpi（仅 PDF）</div>
                  <select className="select" value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>
                    <option value={150}>150 dpi</option>
                    <option value={300}>300 dpi</option>
                    <option value={400}>400 dpi</option>
                  </select>
                </div>
                <div className="field">
                  <div className="field-label">稿件名称</div>
                  <input
                    className="input"
                    placeholder={file?.name.replace(/\.[^.]+$/, '')}
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}
          {err && <div className="banner err">{err}</div>}
        </div>
      )}
    </Modal>
  );
}

function imageDataToUrl(img: ImageData): string {
  return rasterToDataURL(img, 480);
}

async function commitImport(
  job: Job,
  data: {
    plates: Record<string, Uint8Array>;
    width: number;
    height: number;
    dpi: number;
    preview: ImageData;
    ramp: ArtworkMeta['ramp'];
    source: ArtworkMeta['source'];
    name: string;
    warnings: string[];
  },
): Promise<void> {
  // 清旧资产
  if (job.artwork) {
    for (const a of Object.values(job.artwork.plates)) await deleteAsset(a);
    if (job.artwork.preview) await deleteAsset(job.artwork.preview);
  }
  invalidateArt(job.id);

  const plateIds: Record<string, string> = {};
  for (const ch of job.channels) {
    const gray = data.plates[ch.id];
    if (!gray) continue;
    const id = uid('plate');
    const blob = await grayToPngBlob(gray, data.width, data.height);
    await putAsset({ id, blob, w: data.width, h: data.height, kind: 'plate' });
    plateIds[ch.id] = id;
  }
  const previewId = uid('prev');
  const pblob = await new Promise<Blob>((res, rej) =>
    canvasBlob(data.preview, (b) => (b ? res(b) : rej(new Error('预览编码失败')))),
  );
  await putAsset({ id: previewId, blob: pblob, w: data.preview.width, h: data.preview.height, kind: 'preview' });

  const artwork: ArtworkMeta = {
    plates: plateIds,
    preview: previewId,
    widthPx: data.width,
    heightPx: data.height,
    dpi: data.dpi,
    ramp: data.ramp,
    source: data.source,
    name: data.name,
  };
  const updated: Job = { ...job, artwork, status: 'draft' };
  await saveJob(updated);
  await updateJob((j) => {
    j.artwork = artwork;
    j.status = 'draft';
  });
  if (data.warnings.length) toast('warn', data.warnings[0]);
}

function canvasBlob(img: ImageData, cb: (b: Blob | null) => void): void {
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  cv.getContext('2d')?.putImageData(img, 0, 0);
  cv.toBlob(cb, 'image/png');
}

/* ------------------------------------------------------------------ */
/* 新建                                                                */
/* ------------------------------------------------------------------ */

function NewJobModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [customer, setCustomer] = useState('');
  const [busy, setBusy] = useState(false);

  React.useEffect(() => {
    if (open) {
      setName('');
      setCustomer('');
    }
  }, [open]);

  const create = async () => {
    setBusy(true);
    try {
      await createJob(name.trim() || '未命名作业', customer.trim());
      toast('ok', '作业已创建');
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="新建作业"
      onClose={onClose}
      icon={<Plus size={16} color="var(--accent)" />}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={() => void create()} disabled={busy}>
            创建
          </button>
        </>
      }
    >
      <div className="col gap-12">
        <div className="field">
          <div className="field-label">作业名称</div>
          <input className="input" autoFocus value={name} placeholder="例如：奶茶袋 400g · 四色" onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <div className="field-label">客户</div>
          <input className="input" value={customer} placeholder="客户名称" onChange={(e) => setCustomer(e.target.value)} />
        </div>
        <div className="banner info">
          新作业继承默认工艺：四色 C/M/Y/K、1.70mm 数码版、ISO 目标；可在后续页面调整。
        </div>
      </div>
    </Modal>
  );
}
