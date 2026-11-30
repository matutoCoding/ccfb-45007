import { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info } from 'lucide-react';
import { useApp, subscribe, getState } from '../../state/store';

export function Toast() {
  const t = useApp((s) => s.toast);
  const [q, setQ] = useState<{ id: string; kind: string; text: string }[]>([]);

  useEffect(() => {
    return subscribe(() => {
      const cur = getState().toast;
      if (cur) setQ((prev) => (prev.some((p) => p.id === cur.id) ? prev : [...prev.slice(-2), cur]));
    });
  }, []);

  useEffect(() => {
    if (!t) return;
    const timer = setTimeout(() => setQ((prev) => prev.filter((p) => p.id !== t.id || p.id !== t.id)), 3400);
    const timer2 = setTimeout(() => setQ((prev) => prev.filter((p) => p.id !== t.id)), 3600);
    return () => {
      clearTimeout(timer);
      clearTimeout(timer2);
    };
  }, [t]);

  const icons = {
    ok: <CheckCircle2 size={14} color="var(--green)" />,
    warn: <AlertTriangle size={14} color="var(--amber)" />,
    err: <XCircle size={14} color="var(--red)" />,
    info: <Info size={14} color="var(--cyan)" />,
  };

  return (
    <div className="toast-wrap">
      {q.map((item) => (
        <div key={item.id} className={`toast ${item.kind}`}>
          {icons[item.kind as keyof typeof icons]}
          <span>{item.text}</span>
        </div>
      ))}
    </div>
  );
}
