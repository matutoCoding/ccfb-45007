import React, { useEffect, useRef, useState } from 'react';
import {
  Layers,
  Gauge,
  Grid2x2,
  ScanEye,
  Spline,
  PenTool,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Database,
  ChevronDown,
} from 'lucide-react';
import { FlexoEngine } from '../gpu/engine';
import * as st from '../state/store';
import { useApp, bootstrap, setPage, setGpu, setProof, selectJob } from '../state/store';
import { JobsPage } from './pages/JobsPage';
import { PlatePage } from './pages/PlatePage';
import { ScreenPage } from './pages/ScreenPage';
import { ProofPage } from './pages/ProofPage';
import { CurvePage } from './pages/CurvePage';
import { SignoffPage } from './pages/SignoffPage';
import { Toast } from './components/Toast';
import { JobSwitcher } from './components/JobSwitcher';

const NAV = [
  { key: 'jobs', label: '作业', icon: Layers, idx: '01', sub: 'Jobs' },
  { key: 'plate', label: '版材与网纹辊', icon: Gauge, idx: '02', sub: 'Plate & Anilox' },
  { key: 'screen', label: '网点设置', icon: Grid2x2, idx: '03', sub: 'Screening' },
  { key: 'proof', label: '打样模拟', icon: ScanEye, idx: '04', sub: 'Proof' },
  { key: 'curve', label: '曲线补偿', icon: Spline, idx: '05', sub: 'Compensation' },
  { key: 'signoff', label: '签样', icon: PenTool, idx: '06', sub: 'Sign-off' },
] as const;

export function App() {
  const page = useApp((s) => s.page);
  const current = useApp((s) => s.current);
  const gpu = useApp((s) => s.gpu);
  const ready = useApp((s) => s.ready);
  const sim = useApp((s) => s.sim);
  const signoffs = useApp((s) => s.signoffs);
  const engineRef = useRef<FlexoEngine | null>(null);
  const [engine, setEngine] = useState<FlexoEngine | null>(null);
  const [bootErr, setBootErr] = useState<string | null>(null);

  /* 引导：初始化 GPU + 数据库 */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await bootstrap();
      } catch (e) {
        setBootErr(String(e));
      }
      try {
        const eng = await FlexoEngine.create();
        if (!alive) return;
        if (eng) {
          engineRef.current = eng;
          setEngine(eng);
          setGpu({ available: true, info: eng.infoText, error: null });
        } else {
          setGpu({ available: false, info: '', error: '未检测到 WebGPU 设备' });
        }
      } catch (e) {
        if (!alive) return;
        setGpu({ available: false, info: '', error: String(e) });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /* 快捷键 */
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const order = NAV.map((n) => n.key);
      const i = order.indexOf(page as never);
      if (e.key === 'ArrowRight' && e.altKey) setPage(order[Math.min(order.length - 1, i + 1)] as never);
      if (e.key === 'ArrowLeft' && e.altKey) setPage(order[Math.max(0, i - 1)] as never);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [page]);

  const navItem = NAV.find((n) => n.key === page);
  const needsJob = ['plate', 'screen', 'proof', 'curve', 'signoff'].includes(page as string);
  const noArt = needsJob && current && !current.artwork;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" />
          <div>
            <div className="brand-name">柔版网点打样</div>
            <div className="brand-sub">FLEXO PROOF LAB</div>
          </div>
        </div>

        <nav className="nav">
          {NAV.map((n) => {
            const Icon = n.icon;
            const disabled = n.key !== 'jobs' && !current;
            return (
              <button
                key={n.key}
                className={`nav-item ${page === n.key ? 'active' : ''} ${disabled ? 'disabled' : ''}`}
                onClick={() => !disabled && setPage(n.key as never)}
                disabled={disabled}
              >
                <Icon size={15} strokeWidth={2} />
                <span>{n.label}</span>
                <span className="idx">{n.idx}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-status">
          <div className="status-row">
            <span className={`status-dot ${gpu.available ? 'ok' : gpu.error ? 'err' : 'warn'}`} />
            <Cpu size={12} />
            <span>{gpu.available ? 'WebGPU' : 'WebGPU 不可用'}</span>
            <span className="status-val">{gpu.available ? gpu.info : '降级'}</span>
          </div>
          <div className="status-row">
            <span className={`status-dot ${sim.at ? 'ok' : ''}`} />
            <span>上次打样</span>
            <span className="status-val">{sim.at ? `${sim.ms.toFixed(0)}ms` : '—'}</span>
          </div>
          <div className="status-row">
            <span className="status-dot ok" />
            <Database size={12} />
            <span>IndexedDB</span>
            <span className="status-val">{signoffs.length} 签样</span>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="col" style={{ gap: 0 }}>
            <span className="topbar-title">{navItem?.label ?? '作业'}</span>
            <span className="topbar-sub">{navItem?.sub}</span>
          </div>
          <div className="topbar-spacer" />
          {current && (
            <>
              <span className="muted" style={{ fontSize: 11.5 }}>
                {current.customer}
              </span>
              <JobSwitcher current={current} />
            </>
          )}
          {gpu.error && !gpu.available && (
            <span className="pill warn" style={{ fontSize: 10 }}>
              <AlertTriangle size={11} /> 解析模型降级
            </span>
          )}
        </header>

        <div className="page">
          {!ready ? (
            <div className="empty" style={{ flex: 1 }}>
              <Loader2 className="spin" size={22} />
              <div className="empty-title">正在载入…</div>
            </div>
          ) : bootErr ? (
            <div className="pad">
              <div className="banner err">初始化失败：{bootErr}</div>
            </div>
          ) : page === 'jobs' ? (
            <JobsPage />
          ) : noArt ? (
            <NoArtwork />
          ) : page === 'plate' ? (
            <PlatePage />
          ) : page === 'screen' ? (
            <ScreenPage />
          ) : page === 'proof' && current ? (
            <ProofPage engine={engine} />
          ) : page === 'curve' && current ? (
            <CurvePage engine={engine} />
          ) : page === 'signoff' && current ? (
            <SignoffPage engine={engine} />
          ) : null}
        </div>
      </div>
      <Toast />
    </div>
  );
}

function NoArtwork() {
  return (
    <div className="empty" style={{ flex: 1 }}>
      <div className="empty-icon">
        <Layers size={22} />
      </div>
      <div className="empty-title">作业尚无稿件</div>
      <div className="empty-desc">
        请先在「作业」页导入 PDF / PNG 或生成测试稿件，之后即可进入版材、网点、打样、补偿与签样流程。
      </div>
      <button className="btn primary" onClick={() => setPage('jobs')}>
        <CheckCircle2 size={14} /> 前往作业页
      </button>
    </div>
  );
}
