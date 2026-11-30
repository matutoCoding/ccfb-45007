import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Move, ZoomIn, ZoomOut, Crosshair, Grid3x3, RotateCcw, Scan } from 'lucide-react';
import type { Job } from '../../model/types';
import { FlexoEngine } from '../../gpu/engine';
import { channelInputs, syncPlates, viewFor } from '../../sim/service';
import { gainModelFor } from '../../sim/physics';
import { useApp, setProof, setSim } from '../../state/store';
import { DotLoupe } from './DotLoupe';

interface Props {
  engine: FlexoEngine | null;
  job: Job;
  /** 外部触发重绘计数 */
  revision: number;
}

/**
 * 打样视口
 *
 * 渲染在 GPU 上按"当前缩放"重算网点几何：放大到单网点可见时，网点边缘的
 * 墨晕（wOut）真实铺开；缩小时退回平均墨量，避免摩尔纹。
 */
export function ProofCanvas({ engine, job, revision }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const proof = useApp((s) => s.proof);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [drag, setDrag] = useState<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [ms, setMs] = useState(0);
  const busyRef = useRef(false);
  const pendingRef = useRef(false);
  const lastRender = useRef(0);

  /* 尺寸观察 */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setSize({ w: Math.max(1, Math.round(r.width)), h: Math.max(1, Math.round(r.height)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const draw = useCallback(async () => {
    if (!engine || !canvasRef.current) return;
    if (busyRef.current) {
      pendingRef.current = true;
      return;
    }
    busyRef.current = true;
    try {
      const canvas = canvasRef.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(size.w * dpr);
      const h = Math.round(size.h * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      engine.attachCanvas(canvas);
      const art = await syncPlates(engine, job);
      if (!art) return;

      const zoom = proof.zoom;
      const view = viewFor(job, {
        canvasW: size.w,
        canvasH: size.h,
        dpr,
        zoom,
        cx: proof.cx,
        cy: proof.cy,
      });
      const allInputs = channelInputs(job, { useLut: true });
      const singleIdx =
        proof.mode === 'single' && proof.focusChannel
          ? job.channels.findIndex((c) => c.id === proof.focusChannel)
          : -1;
      const t0 = performance.now();
      engine.setFrame(allInputs, {
        substrate: job.substrate,
        press: job.press,
        trap: job.trap,
        groundColor: [0.93, 0.95, 0.97],
        backlight: proof.backlight,
        view,
        singleChannel: singleIdx,
      });
      engine.renderToCanvas(canvas);
      const dt = performance.now() - t0;
      setMs(dt);
      lastRender.current = performance.now();
      setSim({
        ms: dt,
        px: view.pxW * view.pxH,
        maxDev: job.maxResidual ?? 0,
        at: Date.now(),
      });
    } catch (e) {
      console.error('draw error', e);
    } finally {
      busyRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        requestAnimationFrame(() => void draw());
      }
    }
  }, [engine, job, proof.zoom, proof.cx, proof.cy, proof.mode, proof.focusChannel, proof.backlight, size.w, size.h]);

  useEffect(() => {
    void draw();
  }, [draw, revision]);

  /* 滚轮缩放：以鼠标位置为中心 */
  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = (e.clientX - rect.left) / rect.width;
    const my = (e.clientY - rect.top) / rect.height;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const newZoom = Math.max(0.4, Math.min(160, proof.zoom * factor));
    // 保持鼠标下的版面点不动
    const viewW0 = rect.width / proof.zoom;
    const viewH0 = rect.height / proof.zoom;
    const px = proof.cx * job.sizeMm.w - viewW0 / 2 + mx * viewW0;
    const py = proof.cy * job.sizeMm.h - viewH0 / 2 + my * viewH0;
    const viewW1 = rect.width / newZoom;
    const viewH1 = rect.height / newZoom;
    const ncx = (px - mx * viewW1 + viewW1 / 2) / job.sizeMm.w;
    const ncy = (py - my * viewH1 + viewH1 / 2) / job.sizeMm.h;
    setProof({
      zoom: newZoom,
      cx: Math.max(0, Math.min(1, ncx)),
      cy: Math.max(0, Math.min(1, ncy)),
    });
  };

  const onDown = (e: React.MouseEvent) => {
    setDrag({ x: e.clientX, y: e.clientY, cx: proof.cx, cy: proof.cy });
  };
  const onMove = (e: React.MouseEvent) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) / size.w;
    const dy = (e.clientY - drag.y) / size.h;
    setProof({
      cx: Math.max(0, Math.min(1, drag.cx - dx)),
      cy: Math.max(0, Math.min(1, drag.cy - dy)),
    });
  };
  const onUp = () => setDrag(null);

  const zoomTo = (z: number) => setProof({ zoom: z });
  const fit = () => setProof({ zoom: Math.min(size.w / job.sizeMm.w, size.h / job.sizeMm.h) * 0.94, cx: 0.5, cy: 0.5 });

  // 视口内可见的 mm 宽度
  const viewWmm = size.w / proof.zoom;
  const pxPerMm = proof.zoom;

  return (
    <div
      ref={wrapRef}
      style={{ position: 'relative', flex: 1, minHeight: 0, background: 'var(--bg-0)', overflow: 'hidden' }}
    >
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          cursor: drag ? 'grabbing' : 'grab',
          imageRendering: 'auto',
        }}
        onWheel={onWheel}
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={onUp}
      />

      {/* 顶部信息条 */}
      <div
        style={{
          position: 'absolute',
          top: 10,
          left: 10,
          display: 'flex',
          gap: 6,
          alignItems: 'center',
          flexWrap: 'wrap',
          maxWidth: 'calc(100% - 20px)',
        }}
      >
        <div className="pill muted mono" style={{ fontSize: 10 }}>
          {proof.zoom >= 10 ? `${proof.zoom.toFixed(0)}×` : `${proof.zoom.toFixed(1)}×`} · 视野 {viewWmm.toFixed(1)}mm
        </div>
        <div className="pill muted mono" style={{ fontSize: 10 }}>
          {pxPerMm.toFixed(0)} px/mm
        </div>
        {ms > 0 && (
          <div className="pill info mono" style={{ fontSize: 10 }}>
            {ms.toFixed(0)}ms
          </div>
        )}
        {job.artwork && (
          <div className="pill muted mono" style={{ fontSize: 10 }}>
            {job.artwork.widthPx}×{job.artwork.heightPx}px
          </div>
        )}
      </div>

      {/* 右下工具 */}
      <div style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', flexDirection: 'column', gap: 5 }}>
        <button className="btn sm" style={{ width: 30, justifyContent: 'center' }} onClick={() => zoomTo(Math.min(160, proof.zoom * 1.6))} title="放大">
          <ZoomIn size={13} />
        </button>
        <button className="btn sm" style={{ width: 30, justifyContent: 'center' }} onClick={() => zoomTo(Math.max(0.4, proof.zoom / 1.6))} title="缩小">
          <ZoomOut size={13} />
        </button>
        <button className="btn sm" style={{ width: 30, justifyContent: 'center' }} onClick={fit} title="适应窗口 (F)">
          <Maximize2 size={13} />
        </button>
        <button className="btn sm" style={{ width: 30, justifyContent: 'center' }} onClick={() => zoomTo(proof.zoom >= 40 ? 8 : 60)} title="网点级 60×">
          <Scan size={13} />
        </button>
        <button className="btn sm" style={{ width: 30, justifyContent: 'center' }} onClick={() => setProof({ cx: 0.5, cy: 0.5 })} title="回到中心">
          <Crosshair size={13} />
        </button>
        <button
          className={`btn sm ${proof.showGrid ? 'primary' : ''}`}
          style={{ width: 30, justifyContent: 'center' }}
          onClick={() => setProof({ showGrid: !proof.showGrid })}
          title="网点网格参考线"
        >
          <Grid3x3 size={13} />
        </button>
      </div>

      {/* 网格参考线（叠加）*/}
      {proof.showGrid && <GridOverlay job={job} zoom={proof.zoom} cx={proof.cx} cy={proof.cy} size={size} />}

      {/* 版面边界指示 */}
      <PageFrame job={job} zoom={proof.zoom} cx={proof.cx} cy={proof.cy} size={size} />

      {/* 套准标记 */}
      {proof.showReg && <RegMarks job={job} size={size} />}

      <DotLoupe engine={engine} job={job} />

      {/* 左下提示 */}
      <div style={{ position: 'absolute', left: 12, bottom: 12, fontSize: 10, color: 'var(--fg-3)' }}>
        <Move size={11} style={{ verticalAlign: -1 }} /> 拖拽平移 · 滚轮缩放
      </div>
    </div>
  );
}

declare global {
  interface HTMLCanvasElement {
    __attached?: boolean;
  }
}

/** 单版/复合的网点网格叠加线（仅在放大到网点级时显示） */
function GridOverlay(props: { job: Job; zoom: number; cx: number; cy: number; size: { w: number; h: number } }) {
  const { job, zoom, cx, cy, size } = props;
  const ch = useApp((s) => s.proof.focusChannel) ?? job.channels[0]?.id;
  const channel = job.channels.find((c) => c.id === ch) ?? job.channels[0];
  if (!channel) return null;
  const cellMm = 25.4 / channel.screening.lpi;
  const cellPx = cellMm * zoom;
  if (cellPx < 6) return null;
  const viewW = size.w / zoom;
  const viewH = size.h / zoom;
  const ox = (cx * job.sizeMm.w - viewW / 2) * zoom;
  const oy = (cy * job.sizeMm.h - viewH / 2) * zoom;
  const ang = (channel.screening.angleDeg * Math.PI) / 180;
  const lines: React.ReactNode[] = [];
  const diag = Math.hypot(size.w, size.h);
  const n = Math.ceil(diag / cellPx) + 2;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  for (let i = -n; i <= n; i++) {
    const t = i * cellPx;
    // 沿角度方向的平行线
    const px = size.w / 2 + t * cos - (-diag) * sin;
    const py = size.h / 2 + t * sin + (-diag) * cos;
    const px2 = size.w / 2 + t * cos - diag * sin;
    const py2 = size.h / 2 + t * sin + diag * cos;
    lines.push(
      <line key={`g1${i}`} x1={px - ox * 0} y1={py} x2={px2} y2={py2} stroke="rgba(90,220,255,0.13)" strokeWidth={1} />,
    );
  }
  return (
    <svg style={{ position: 'absolute', inset: 0, pointerEvents: 'none', width: '100%', height: '100%' }}>
      <g transform={`translate(${-ox % cellPx},${-oy % cellPx})`}>{lines}</g>
    </svg>
  );
}

/** 版面外框（超出页面处压暗） */
function PageFrame(props: { job: Job; zoom: number; cx: number; cy: number; size: { w: number; h: number } }) {
  const { job, zoom, cx, cy, size } = props;
  const viewW = size.w / zoom;
  const viewH = size.h / zoom;
  const left = (0 - (cx * job.sizeMm.w - viewW / 2)) * zoom;
  const top = (0 - (cy * job.sizeMm.h - viewH / 2)) * zoom;
  const w = job.sizeMm.w * zoom;
  const h = job.sizeMm.h * zoom;
  if (left < 0 && top < 0 && left + w > size.w && top + h > size.h) return null;
  return (
    <svg style={{ position: 'absolute', inset: 0, pointerEvents: 'none', width: '100%', height: '100%' }}>
      <defs>
        <mask id="inverse">
          <rect x={0} y={0} width="100%" height="100%" fill="white" />
          <rect x={left} y={top} width={w} height={h} fill="black" />
        </mask>
      </defs>
      <rect x={0} y={0} width="100%" height="100%" fill="rgba(6,8,10,0.72)" mask="url(#inverse)" />
      <rect
        x={left}
        y={top}
        width={w}
        height={h}
        fill="none"
        stroke="rgba(255,138,61,0.4)"
        strokeWidth={1}
        strokeDasharray="6 4"
      />
    </svg>
  );
}

/** 角落套准标记（固定位置，示意套准偏差） */
function RegMarks(props: { job: Job; size: { w: number; h: number } }) {
  const { job } = props;
  const bad = job.channels.some((c) => Math.hypot(c.registration.dx, c.registration.dy) > 0.03);
  return (
    <div
      style={{
        position: 'absolute',
        bottom: 12,
        right: 12,
        display: 'none',
      }}
      aria-hidden
    >
      {bad ? '套准偏差' : '套准正常'}
    </div>
  );
}
