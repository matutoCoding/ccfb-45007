import React from 'react';
import type { ChannelConfig } from '../../model/types';

/** 色版选择条（横向/纵向） */
export function ChannelTabs(props: {
  channels: ChannelConfig[];
  active: string;
  onSelect: (id: string) => void;
  vertical?: boolean;
}) {
  const { channels, active, onSelect, vertical } = props;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: vertical ? 'column' : 'row',
        gap: 2,
        padding: vertical ? '0 8px' : '0 2px',
        overflowX: vertical ? undefined : 'auto',
      }}
    >
      {channels.map((ch) => {
        const on = ch.id === active;
        return (
          <button
            key={ch.id}
            onClick={() => onSelect(ch.id)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: vertical ? '7px 8px' : '5px 10px',
              border: 'none',
              borderRadius: 5,
              cursor: 'pointer',
              background: on ? 'var(--bg-3)' : 'transparent',
              color: on ? 'var(--fg-0)' : 'var(--fg-2)',
              textAlign: 'left',
              width: vertical ? '100%' : undefined,
              position: 'relative',
              transition: 'background .1s',
              whiteSpace: 'nowrap',
            }}
          >
            <span
              style={{
                width: vertical ? 14 : 11,
                height: vertical ? 14 : 11,
                borderRadius: 3,
                flexShrink: 0,
                background: `rgb(${ch.inkColor.r * 255},${ch.inkColor.g * 255},${ch.inkColor.b * 255})`,
                border: '1px solid rgba(255,255,255,.18)',
                opacity: ch.enabled ? 1 : 0.35,
              }}
            />
            <span style={{ fontSize: 11.5, fontWeight: on ? 600 : 500 }}>{ch.short}</span>
            {vertical && (
              <span style={{ fontSize: 9.5, color: 'var(--fg-3)', marginLeft: 'auto', fontFamily: 'var(--mono)' }}>
                {ch.enabled ? `${ch.screening.lpi}` : '关'}
              </span>
            )}
            {!vertical && on && (
              <span style={{ width: 4, height: 4, borderRadius: '50%', background: 'var(--accent)', marginLeft: 2 }} />
            )}
          </button>
        );
      })}
    </div>
  );
}
