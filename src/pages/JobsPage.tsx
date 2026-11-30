import { useRef, useState } from 'react';
import { buildDefaultJob, useCurrentJob, useStore } from '../state/store';
import { generateSampleArtwork, importImage, importPdf, separateArtwork, DEFAULT_INKS, type ArtworkImage } from '../artwork/artwork';
import { EmptyHint, Field, InkDot } from '../components/Controls';
import { MM_PER_INCH } from '../webgpu/model';

// 会话内缓存稿件位图（IndexedDB 另存原始文件）
const artworkCache = new Map<string, ArtworkImage>();
export function getCachedArtwork(jobId: string): ArtworkImage | undefined {
  return artworkCache.get(jobId);
}
export function setCachedArtwork(jobId: string, art: ArtworkImage): void {
  artworkCache.set(jobId, art);
}

/** ImageBitmap → PNG Blob（经 OffscreenCanvas 中转） */
export async function bitmapToBlob(bmp: ImageBitmap): Promise<Blob> {
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

export default function JobsPage() {
  const { jobs, saveJob, deleteJob, selectJob, setPage, showToast, persistArtwork } = useStore();
  const currentJob = useCurrentJob();
  const [preview, setPreview] = useState<{ jobId: string; url: string; channels: { inkId: string; url: string }[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function createSample() {
    const job = buildDefaultJob('软包装测试作业（渐变+小字综合稿）');
    const art = await generateSampleArtwork(job.widthMm, job.heightMm, 150);
    job.sourceName = art.sourceName;
    await saveJob(job);
    setCachedArtwork(job.id, art);
    const blob = await bitmapToBlob(art.bitmap);
    await persistArtwork(job.id, 'source', blob);
    await selectJob(job.id);
    showToast('已生成 A3 软包装测试稿并按 5 个色版分色');
  }

  async function createBlank() {
    const job = buildDefaultJob();
    await saveJob(job);
    await selectJob(job.id);
    showToast('已创建空白作业');
  }

  async function handleImport(file: File) {
    const isPdf = file.name.toLowerCase().endsWith('.pdf');
    const art = isPdf ? await importPdf(file) : await importImage(file);
    const job = buildDefaultJob(file.name.replace(/\.[^.]+$/, ''));
    job.widthMm = art.widthMm;
    job.heightMm = art.heightMm;
    job.sourceName = art.sourceName;
    await saveJob(job);
    setCachedArtwork(job.id, art);
    await persistArtwork(job.id, 'source', file);
    await selectJob(job.id);
    showToast(`已导入 ${file.name}，尺寸 ${art.widthMm.toFixed(0)}×${art.heightMm.toFixed(0)}mm`);
  }

  async function openSeparationPreview(jobId: string) {
    let art = artworkCache.get(jobId);
    if (!art) {
      showToast('该作业稿件在当前会话未缓存，请重新导入或重新生成');
      return;
    }
    const job = jobs.find((j) => j.id === jobId)!;
    const maps = await separateArtwork(art, job.inks);
    const channels: { inkId: string; url: string }[] = [];
    for (const [inkId, bmp] of maps) {
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      canvas.getContext('2d')!.drawImage(bmp, 0, 0);
      channels.push({ inkId, url: URL.createObjectURL(await canvas.convertToBlob({ type: 'image/png' })) });
    }
    const mainCanvas = new OffscreenCanvas(art.bitmap.width, art.bitmap.height);
    mainCanvas.getContext('2d')!.drawImage(art.bitmap, 0, 0);
    setPreview({
      jobId,
      url: URL.createObjectURL(await mainCanvas.convertToBlob({ type: 'image/png' })),
      channels,
    });
  }

  return (
    <div>
      <h2 className="page-title">作业管理</h2>
      <p className="page-sub">导入 PDF/PNG 稿件或生成内置测试稿，系统自动按 CMYK + 专色色版分开</p>

      <div className="card">
        <div className="row spread">
          <div className="row">
            <button className="btn" onClick={createSample}>生成软包装测试稿</button>
            <button className="btn ghost" onClick={createBlank}>新建空白作业</button>
            <button className="btn ghost" onClick={() => fileRef.current?.click()}>导入 PDF / PNG</button>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImport(f);
                e.target.value = '';
              }}
            />
          </div>
          <span className="muted">测试稿：A3 横向 420×297mm，150dpi，含四色渐变、4–10pt 小字、专金条、11 级灰梯尺</span>
        </div>
      </div>

      {jobs.length === 0 ? (
        <EmptyHint text="还没有作业，点击上方按钮生成测试稿或导入稿件" />
      ) : (
        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th>作业名称</th>
                <th>尺寸 (mm)</th>
                <th>色版</th>
                <th>来源</th>
                <th>更新时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id} style={currentJob?.id === job.id ? { background: 'rgba(56,189,248,0.07)' } : undefined}>
                  <td>
                    <strong>{job.name}</strong>
                    {currentJob?.id === job.id && <span className="badge info" style={{ marginLeft: 8 }}>当前</span>}
                  </td>
                  <td className="mono">{job.widthMm}×{job.heightMm}</td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      {job.inks.map((ink) => (
                        <span key={ink.id} className="tag-ink" title={ink.name}>
                          <InkDot rgb={ink.color} />
                          <span className="mono" style={{ fontSize: 11 }}>{ink.id.replace('SPOT-', '')}</span>
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="muted">{job.sourceName || '—'}</td>
                  <td className="muted">{new Date(job.updatedAt).toLocaleString('zh-CN')}</td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <button
                        className="btn small"
                        onClick={async () => {
                          await selectJob(job.id);
                          setPage('screen');
                        }}
                      >
                        打开
                      </button>
                      <button className="btn small ghost" onClick={() => openSeparationPreview(job.id)}>分色预览</button>
                      <button
                        className="btn small danger"
                        onClick={() => {
                          if (confirm(`删除作业「${job.name}」？`)) deleteJob(job.id);
                        }}
                      >
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {preview && (
        <div className="card">
          <div className="row spread">
            <h3 style={{ margin: 0 }}>分色预览 · {jobs.find((j) => j.id === preview.jobId)?.name}</h3>
            <button className="btn small ghost" onClick={() => setPreview(null)}>关闭</button>
          </div>
          <div className="grid cols-2" style={{ marginTop: 12 }}>
            <div>
              <div className="muted" style={{ marginBottom: 6 }}>原稿</div>
              <div className="canvas-frame">
                <img src={preview.url} alt="原稿" />
              </div>
            </div>
            <div className="grid cols-2">
              {preview.channels.map((ch) => {
                const ink = DEFAULT_INKS.find((i) => i.id === ch.inkId);
                return (
                  <div key={ch.inkId}>
                    <div className="tag-ink" style={{ marginBottom: 6 }}>
                      {ink && <InkDot rgb={ink.color} />}
                      <span>{ink?.name ?? ch.inkId}</span>
                    </div>
                    <div className="canvas-frame">
                      <img src={ch.url} alt={ch.inkId} style={{ filter: 'invert(0)' }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <h3>作业物理规格</h3>
        {currentJob ? (
          <div className="grid cols-4">
            <Field label="宽度 (mm)">
              <input
                type="number"
                value={currentJob.widthMm}
                onChange={(e) =>
                  useStore.getState().updateCurrentJob({ widthMm: Number(e.target.value) })
                }
              />
            </Field>
            <Field label="高度 (mm)">
              <input
                type="number"
                value={currentJob.heightMm}
                onChange={(e) =>
                  useStore.getState().updateCurrentJob({ heightMm: Number(e.target.value) })
                }
              />
            </Field>
            <Field label="像素尺寸（150dpi）">
              <input
                readOnly
                value={`${Math.round((currentJob.widthMm / MM_PER_INCH) * 150)} × ${Math.round((currentJob.heightMm / MM_PER_INCH) * 150)} px`}
              />
            </Field>
            <Field label="色版数量">
              <input readOnly value={`${currentJob.separations.filter((s) => s.enabled).length} 个启用`} />
            </Field>
          </div>
        ) : (
          <EmptyHint text="选择或创建作业后可编辑规格" />
        )}
      </div>
    </div>
  );
}
