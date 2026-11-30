import { useEffect } from 'react';
import { useEngine } from './webgpu/useEngine';
import { useStore, type PageId } from './state/store';
import JobsPage from './pages/JobsPage';
import MaterialsPage from './pages/MaterialsPage';
import ScreenPage from './pages/ScreenPage';
import ProofPage from './pages/ProofPage';
import CurvesPage from './pages/CurvesPage';
import ApprovalPage from './pages/ApprovalPage';

const NAV: { id: PageId; label: string; icon: string }[] = [
  { id: 'jobs', label: '作业管理', icon: '📋' },
  { id: 'materials', label: '版材 / 网纹辊', icon: '🧱' },
  { id: 'screen', label: '网点设置', icon: '◉' },
  { id: 'proof', label: '打样模拟', icon: '🖨️' },
  { id: 'curves', label: '曲线补偿', icon: '📈' },
  { id: 'approval', label: '签样导出', icon: '✅' },
];

export default function App() {
  const page = useStore((s) => s.page);
  const setPage = useStore((s) => s.setPage);
  const toast = useStore((s) => s.toast);
  const currentJobId = useStore((s) => s.currentJobId);
  const { engineMode, fallbackReason } = useEngine();
  const hydrate = useStore((s) => s.hydrate);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  return (
    <div className="app-shell">
      <nav className="sidebar">
        <h1>柔版网点扩大<br />打样系统</h1>
        {NAV.map((n, i) => (
          <button
            key={n.id}
            className={`nav-item ${page === n.id ? 'active' : ''}`}
            onClick={() => setPage(n.id)}
          >
            <span className="step">{i + 1}</span>
            <span>{n.label}</span>
          </button>
        ))}
        <div className="foot">
          <div>
            计算引擎：
            {engineMode === 'init' ? (
              <span className="badge info">初始化中</span>
            ) : engineMode === 'gpu' ? (
              <span className="badge good">WebGPU</span>
            ) : (
              <span className="badge warn">CPU 后备</span>
            )}
          </div>
          {fallbackReason && <div style={{ marginTop: 6 }}>{fallbackReason}</div>}
          <div style={{ marginTop: 8 }}>{currentJobId ? '已选择作业' : '未选择作业'}</div>
        </div>
      </nav>
      <main className="content">
        {page === 'jobs' && <JobsPage />}
        {page === 'materials' && <MaterialsPage />}
        {page === 'screen' && <ScreenPage />}
        {page === 'proof' && <ProofPage />}
        {page === 'curves' && <CurvesPage />}
        {page === 'approval' && <ApprovalPage />}
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
