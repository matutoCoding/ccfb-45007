import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/* ------------------------------------------------------------------ */
/* 基础字段                                                            */
/* ------------------------------------------------------------------ */

export function Field(props: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <div className="field" style={props.style}>
      <div className="field-label">
        <span>{props.label}</span>
        {props.hint != null && <span className="hint">{props.hint}</span>}
      </div>
      {props.children}
    </div>
  );
}

export function Slider(props: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  label?: string;
  hint?: React.ReactNode;
  disabled?: boolean;
  marks?: { at: number; label: string }[];
}) {
  const { value, min, max, step = 1, onChange } = props;
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <Field label={props.label ?? ''} hint={props.hint}>
      <div className="field-row">
        <input
          className="slider"
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={props.disabled}
          style={{ ['--fill' as string]: `${pct}%` }}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="value-badge">{props.format ? props.format(value) : value}</span>
      </div>
      {props.marks && (
        <div className="row spread" style={{ marginTop: -2 }}>
          {props.marks.map((m) => (
            <span key={m.label} style={{ fontSize: 9.5, color: 'var(--fg-3)', fontFamily: 'var(--mono)' }}>
              {m.label}
            </span>
          ))}
        </div>
      )}
    </Field>
  );
}

export function Switch(props: { on: boolean; onChange: (v: boolean) => void; label?: string; hint?: string }) {
  return (
    <div className="row spread" style={{ cursor: 'pointer' }} onClick={() => props.onChange(!props.on)}>
      <div className="col">
        <span style={{ fontSize: 12 }}>{props.label}</span>
        {props.hint && <span style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>{props.hint}</span>}
      </div>
      <button className={`switch ${props.on ? 'on' : ''}`} type="button" aria-pressed={props.on} />
    </div>
  );
}

export function Segmented<T extends string>(props: {
  value: T;
  options: { value: T; label: React.ReactNode; title?: string }[];
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      style={{
        display: 'inline-flex',
        padding: 2,
        gap: 1,
        background: 'var(--bg-0)',
        border: '1px solid var(--line-2)',
        borderRadius: 6,
      }}
    >
      {props.options.map((o) => {
        const active = o.value === props.value;
        return (
          <button
            key={o.value}
            type="button"
            title={o.title}
            onClick={() => props.onChange(o.value)}
            style={{
              border: 'none',
              cursor: 'pointer',
              padding: props.size === 'sm' ? '3px 8px' : '4px 11px',
              borderRadius: 4,
              fontSize: props.size === 'sm' ? 10.5 : 11.5,
              fontWeight: active ? 600 : 500,
              background: active ? 'var(--bg-4)' : 'transparent',
              color: active ? 'var(--fg-0)' : 'var(--fg-2)',
              boxShadow: active ? '0 1px 3px rgba(0,0,0,.3)' : 'none',
              transition: 'all .12s',
              whiteSpace: 'nowrap',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Badge(props: { kind: 'ok' | 'warn' | 'bad' | 'info' | 'muted' | 'accent'; children: React.ReactNode }) {
  return <span className={`pill ${props.kind}`}>{props.children}</span>;
}

export function Metric(props: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  tone?: 'ok' | 'warn' | 'bad' | '';
  sub?: React.ReactNode;
}) {
  return (
    <div className="metric">
      <span className="metric-label">{props.label}</span>
      <span className={`metric-value ${props.tone ?? ''}`}>
        {props.value}
        {props.unit && <span className="unit">{props.unit}</span>}
      </span>
      {props.sub && <span style={{ fontSize: 10, color: 'var(--fg-3)' }}>{props.sub}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 模态框                                                              */
/* ------------------------------------------------------------------ */

export function Modal(props: {
  open: boolean;
  title: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
  icon?: React.ReactNode;
}) {
  useEffect(() => {
    if (!props.open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [props.open, props.onClose]);
  if (!props.open) return null;
  return createPortal(
    <div
      className="modal-back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className={`modal ${props.wide ? 'wide' : ''}`}>
        <div className="modal-head">
          {props.icon}
          <span className="modal-title">{props.title}</span>
          <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={props.onClose}>
            关闭
          </button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-foot">{props.footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* 数值输入（带步进/滑条混合）                                          */
/* ------------------------------------------------------------------ */

export function NumberInput(props: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  suffix?: string;
  width?: number;
}) {
  const [draft, setDraft] = useState(String(props.value));
  useEffect(() => setDraft(String(props.value)), [props.value]);
  const commit = () => {
    const v = Number(draft);
    if (Number.isFinite(v)) {
      props.onChange(Math.min(props.max, Math.max(props.min, v)));
    } else {
      setDraft(String(props.value));
    }
  };
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <input
        className="input mono"
        style={{ width: props.width ?? 66, height: 26, textAlign: 'right', fontSize: 11.5 }}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit();
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {props.suffix && <span style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>{props.suffix}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 弹层提示                                                            */
/* ------------------------------------------------------------------ */

export function Tooltip(props: { text: string; children: React.ReactNode; side?: 'top' | 'bottom' }) {
  const [show, setShow] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  return (
    <>
      <span
        ref={ref}
        onMouseEnter={() => {
          setShow(true);
          const r = ref.current?.getBoundingClientRect();
          if (r) setPos({ x: r.left + r.width / 2, y: props.side === 'bottom' ? r.bottom + 6 : r.top - 6 });
        }}
        onMouseLeave={() => setShow(false)}
        style={{ display: 'inline-flex' }}
      >
        {props.children}
      </span>
      {show &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              left: pos.x,
              top: pos.y,
              transform: props.side === 'bottom' ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
              background: 'var(--bg-4)',
              border: '1px solid var(--line-3)',
              color: 'var(--fg-0)',
              padding: '4px 8px',
              borderRadius: 5,
              fontSize: 10.5,
              maxWidth: 280,
              zIndex: 1200,
              pointerEvents: 'none',
              lineHeight: 1.5,
              boxShadow: '0 6px 18px rgba(0,0,0,.4)',
            }}
          >
            {props.text}
          </div>,
          document.body,
        )}
    </>
  );
}
