import { useState } from 'react';
import { ChevronDown, Check, Star } from 'lucide-react';
import type { Job } from '../../model/types';
import { useApp, selectJob } from '../../state/store';

const STATUS_LABEL: Record<Job['status'], { text: string; cls: string }> = {
  draft: { text: '草稿', cls: 'muted' },
  proofed: { text: '已打样', cls: 'info' },
  compensated: { text: '已补偿', cls: 'accent' },
  signed: { text: '已签样', cls: 'ok' },
};

export function JobSwitcher({ current }: { current: Job }) {
  const jobs = useApp((s) => s.jobs);
  const [open, setOpen] = useState(false);
  const s = STATUS_LABEL[current.status];
  return (
    <div style={{ position: 'relative' }}>
      <button className="job-chip" onClick={() => setOpen((o) => !o)}>
        <span className="dot" />
        <span style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {current.name}
        </span>
        <span className={`pill ${s.cls}`} style={{ fontSize: 9 }}>
          {s.text}
        </span>
        <ChevronDown size={12} style={{ color: 'var(--fg-3)' }} />
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 50 }} onClick={() => setOpen(false)} />
          <div
            style={{
              position: 'absolute',
              right: 0,
              top: 38,
              width: 360,
              background: 'var(--bg-2)',
              border: '1px solid var(--line-2)',
              borderRadius: 8,
              boxShadow: '0 16px 40px rgba(0,0,0,.5)',
              zIndex: 60,
              overflow: 'hidden',
            }}
          >
            <div style={{ padding: '8px 12px', fontSize: 10, color: 'var(--fg-3)', borderBottom: '1px solid var(--line-1)' }}>
              切换作业 · 共 {jobs.length} 个
            </div>
            <div style={{ maxHeight: 340, overflowY: 'auto' }}>
              {jobs.map((j) => {
                const st = STATUS_LABEL[j.status];
                return (
                  <button
                    key={j.id}
                    onClick={() => {
                      setOpen(false);
                      void selectJob(j.id);
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '9px 12px',
                      border: 'none',
                      background: j.id === current.id ? 'var(--accent-soft)' : 'transparent',
                      cursor: 'pointer',
                      display: 'flex',
                      gap: 8,
                      alignItems: 'center',
                      borderBottom: '1px solid var(--line-1)',
                    }}
                  >
                    {j.id === current.id ? <Check size={13} color="var(--accent)" /> : <span style={{ width: 13 }} />}
                    <div className="col" style={{ gap: 1, flex: 1, minWidth: 0 }}>
                      <span style={{ fontSize: 12, color: 'var(--fg-0)' }}>{j.name}</span>
                      <span style={{ fontSize: 10, color: 'var(--fg-3)', fontFamily: 'var(--mono)' }}>
                        {j.code} · {j.customer} · {j.artwork ? '有稿' : '无稿'}
                      </span>
                    </div>
                    <span className={`pill ${st.cls}`} style={{ fontSize: 9 }}>
                      {st.text}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function JobStatusPill({ job }: { job: Job }) {
  const s = STATUS_LABEL[job.status];
  return (
    <span className={`pill ${s.cls}`}>
      <Star size={9} /> {s.text}
    </span>
  );
}
