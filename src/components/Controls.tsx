import type { ReactNode } from 'react';

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>
        {label}
        {hint && <span className="muted" style={{ marginLeft: 6 }}>{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="field">
      <span>
        {label}
        {unit && <span className="muted" style={{ marginLeft: 6 }}>{unit}</span>}
      </span>
      <span className="row" style={{ gap: 8 }}>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ flex: 1 }}
        />
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ width: 84 }}
        />
      </span>
    </label>
  );
}

export function Kpi({ label, value, tone, sub }: { label: string; value: string; tone?: 'good' | 'warn' | 'bad'; sub?: string }) {
  return (
    <div className="kpi">
      <div className="l">{label}</div>
      <div className="v" style={{ color: tone === 'good' ? 'var(--good)' : tone === 'bad' ? 'var(--bad)' : tone === 'warn' ? 'var(--warn)' : undefined }}>
        {value}
      </div>
      {sub && <div className="l" style={{ marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

export function EmptyHint({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div style={{ marginBottom: 12 }}>{text}</div>
      {action}
    </div>
  );
}

export function InkDot({ rgb }: { rgb: [number, number, number] }) {
  return (
    <span
      className="dot-swatch"
      style={{ background: `rgb(${rgb.map((v) => Math.round(v * 255)).join(',')})` }}
    />
  );
}
