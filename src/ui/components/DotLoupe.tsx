import React, { useEffect, useRef, useState } from 'react';
import { Microscope, Move3d, ArrowUpRight } from 'lucide-react';
import type { Job } from '../../model/types';
import type { FlexoEngine } from '../../gpu/engine';
import { channelInputs, syncPlates } from '../../sim/service';
import { useApp, setProof, toast } from '../../state/store';
import { Segmented, Badge } from './primitives';

/**
 * 网点放大镜
 *
 * 在 arXiv 式取样窗口内，以「可调倍率 + 可切形状/角度」渲染当前色版的网点，
 * 用于查看边缘晕开（wOut 软边随压力变宽）。渲染走同一 GPU 管线，保证与
 * 大图完全一致。
 */
export function DotLoupe({ engine, job }: { engine: FlexoEngine | null; job: Job }) {
  const proof = useApp((s) => s.proof);
  const [open, setOpen] = useState(false);
  const [chId, setChId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(320); // px per mm
  const [cx, setCx] = useState(0.19);
  const [cy, setCy] = useState(0.297);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLCanvasElement>(null);

  const ch = job.channels.find((c) => c.id === (chId ?? proof.focusChannel)) ?? job.channels[0];

  const W = 400;
  const H = 250;

  const render = React.useCallback(async () => {
    if (!engine || !ref.current || !open) return;
    setBusy(true);
    try {
      const cv = ref.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = W * dpr;
      cv.height = H * dpr;
      engine.attachCanvas(cv);
      const art = await syncPlates(engine, job);
      if (!art) {
        toast('warn', '请先导入稿件');
        return;
      }
      const inputs = channelInputs(job, { useLut: true });
      const idx = job.channels.findIndex((c) => c.id === ch.id);
      const widthMm = W / zoom;
      const heightMm = H / zoom;
      engine.setFrame(inputs, {
        substrate: job.substrate,
        press: job.press,
        trap: job.trap,
        groundColor: [0.95, 0.97, 0.99],
        backlight: proof.backlight,
        view: {
          originXmm: cx * job.sizeMm.w - widthMm / 2,
          originYmm: cy * job.sizeMm.h - heightMm / 2,
          widthMm,
          heightMm,
          pageWmm: job.sizeMm.w,
          pageHmm: job.sizeMm.h,
          pxW: W * dpr,
          pxH: H * dpr,
        },
        singleChannel: idx,
      });
      engine.renderToCanvas(cv);
    } finally {
      setBusy(false);
    }
  }, [engine, job, open, ch.id, zoom, cx, cy, proof.backlight]);

  useEffect(() => {
    void render();
  }, [render]);

  useEffect(() => {
    const cv = ref.current;
    return () => {
      if (cv) engine?.detachCanvas(cv);
    };
  }, [engine]);

  const lpi = ch.screening.lpi;
  const cellMm = 25.4 / lpi;
  const dotsVisible = (cellMm * zoom) / 1;

  return (
    <div
      style={{
        position: 'absolute',
        right: 58,
        bottom: 12,
        maxHeight: 'calc(100% - 70px)',
        width: open ? 420 : 34,
        background: open ? 'var(--bg-2)' : 'var(--bg-2)',
        border: '1px solid var(--line-2)',
        borderRadius: 8,
        boxShadow: '0 10px 30px rgba(0,0,0,.45)',
        overflow: 'hidden',
        transition: 'width .18s',
        zIndex: 5,
      }}
    >
      <button
        onClick={() => setOpen((o) => !o)}
        title="网点放大镜"
        style={{
          width: '100%',
          height: 34,
          display: 'flex',
          alignItems: 'center',
          gap: 7,
          padding: open ? '0 10px' : 0,
          justifyContent: open ? 'flex-start' : 'center',
          border: 'none',
          background: 'var(--bg-3)',
          color: open ? 'var(--fg-1)' : 'var(--accent)',
          cursor: 'pointer',
        }}
      >
        <Microscope size={15} />
        {open && (
          <>
            <span style={{ fontSize: 11.5, fontWeight: 550 }}>网点放大镜</span>
            <span className="mono" style={{ fontSize: 9.5, color: 'var(--fg-3)' }}>
              {ch.short} · {zoom.toFixed(0)} px/mm
            </span>
            <span style={{ marginLeft: 'auto', fontSize: 10, color: 'var(--fg-3)' }}>
              {dotsVisible > 8 ? `${lpi} lpi 网点可辨` : '网点过密'}
            </span>
          </>
        )}
      </button>

      {open && (
        <div className="col" style={{ gap: 0 }}>
          <div style={{ position: 'relative', background: '#fff' }}>
            <canvas ref={ref} style={{ width: W, height: H, display: 'block' }} />
            {busy && (
              <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,.15)' }}>
                <span style={{ fontSize: 10, color: '#000' }}>渲染中…</span>
              </div>
            )}
            <div
              style={{
                position: 'absolute',
                left: 6,
                bottom: 6,
                fontSize: 9,
                fontFamily: 'var(--mono)',
                color: 'rgba(20,20,20,.6)',
                background: 'rgba(255,255,255,.72)',
                padding: '1px 5px',
                borderRadius: 3,
              }}
            >
              {((25.4 / lpi) * zoom).toFixed(1)} px / 网点
            </div>
          </div>

          <div className="col gap-8" style={{ padding: 10 }}>
            <div className="row gap-6">
              <span className="dim" style={{ fontSize: 10, width: 30 }}>
                色版
              </span>
              <div className="row gap-3" style={{ flex: 1 }}>
                {job.channels.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setChId(c.id)}
                    className="pill"
                    style={{
                      cursor: 'pointer',
                      border: `1px solid ${c.id === ch.id ? 'var(--accent)' : 'var(--line-2)'}`,
                      background: c.id === ch.id ? 'var(--accent-soft)' : 'transparent',
                      color: c.id === ch.id ? 'var(--accent)' : 'var(--fg-2)',
                    }}
                  >
                    {c.short}
                  </button>
                ))}
              </div>
            </div>

            <div className="row gap-8">
              <span className="dim" style={{ fontSize: 10, width: 30 }}>
                倍率
              </span>
              <input
                type="range"
                className="slider"
                min={20}
                max={600}
                step={10}
                value={zoom}
                style={{ ['--fill' as string]: `${((zoom - 20) / 580) * 100}%` }}
                onChange={(e) => setZoom(Number(e.target.value))}
              />
              <span className="value-badge mono">{zoom}</span>
            </div>

            <div className="row gap-8">
              <span className="dim" style={{ fontSize: 10, width: 30 }}>
                位置
              </span>
              <input
                type="range"
                className="slider"
                min={0}
                max={1}
                step={0.002}
                value={cx}
                style={{ ['--fill' as string]: `${cx * 100}%` }}
                onChange={(e) => setCx(Number(e.target.value))}
              />
              <input
                type="range"
                className="slider"
                min={0}
                max={1}
                step={0.002}
                value={cy}
                style={{ ['--fill' as string]: `${cy * 100}%` }}
                onChange={(e) => setCy(Number(e.target.value))}
              />
            </div>

            <div className="row spread">
              <div className="row gap-4">
                <Badge kind="accent">边缘晕开</Badge>
                <Badge kind="muted">{ch.screening.kind.toUpperCase()}</Badge>
              </div>
              <button
                className="btn sm ghost"
                onClick={() => {
                  setProof({ zoom: 60, cx, cy, mode: 'single', focusChannel: ch.id });
                  toast('info', '已同步到主画布（60×）');
                }}
              >
                <ArrowUpRight size={11} /> 应用到主视图
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

void Move3d;
void Segmented;
void React;
