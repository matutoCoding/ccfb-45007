import React, { useMemo } from 'react';
import type { TonePoint, TargetSpec } from '../../model/types';
import { targetTone } from '../../sim/physics';

/**
 * 网点曲线图：输入面积 (X) → 印出面积 (Y)
 *  · 灰虚线：线性（无扩大）
 *  · 青虚线：目标曲线
 *  · 橙实线：实测响应（补偿前）
 *  · 绿实线：补偿后响应
 *  · 底部条带：增益量（百分点）
 */
export function ToneCurveChart(props: {
  width?: number;
  height?: number;
  target: TargetSpec;
  measured?: TonePoint[];
  verified?: TonePoint[];
  lut?: number[];
  hoverTone?: number | null;
  onHover?: (t: number | null) => void;
  showLut?: boolean;
}) {
  const W = props.width ?? 420;
  const H = props.height ?? 300;
  const padL = 34;
  const padR = 12;
  const padT = 14;
  const padB = 40;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const x = (t: number) => padL + t * innerW;
  const y = (t: number) => padT + (1 - t) * innerH;

  const path = (pts: TonePoint[] | undefined): string => {
    if (!pts || pts.length === 0) return '';
    return pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`)
      .join(' ');
  };

  const targetPath = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i <= 100; i++) {
      const t = i / 100;
      pts.push(`${i === 0 ? 'M' : 'L'}${x(t).toFixed(1)},${y(targetTone(props.target, t)).toFixed(1)}`);
    }
    return pts.join(' ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.target, W, H]);

  const lutPath = useMemo(() => {
    if (!props.lut || !props.showLut) return '';
    const pts: string[] = [];
    for (let i = 0; i <= 100; i++) {
      const t = i / 100;
      pts.push(`${i === 0 ? 'M' : 'L'}${x(t).toFixed(1)},${y(props.lut[Math.round(t * 255)] ?? t).toFixed(1)}`);
    }
    return pts.join(' ');
  }, [props.lut, props.showLut, W, H]);

  // 网格
  const grid = [0, 0.25, 0.5, 0.75, 1];

  // 增益条带
  const bandY = padT + innerH + 6;
  const bandH = 14;
  const gainMax = 30;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      style={{ display: 'block', width: '100%', height: 'auto', overflow: 'visible' }}
      onMouseMove={(e) => {
        if (!props.onHover) return;
        const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        const px = e.clientX - rect.left;
        const t = Math.max(0, Math.min(1, (px - padL) / innerW));
        props.onHover(t);
      }}
      onMouseLeave={() => props.onHover?.(null)}
    >
      {/* 网格 */}
      {grid.map((g) => (
        <g key={`g${g}`}>
          <line x1={x(g)} y1={padT} x2={x(g)} y2={padT + innerH} stroke="var(--line-1)" strokeWidth={1} />
          <line x1={padL} y1={y(g)} x2={padL + innerW} y2={y(g)} stroke="var(--line-1)" strokeWidth={1} />
          <text x={x(g)} y={padT + innerH + 13} fill="var(--fg-3)" fontSize={9} fontFamily="var(--mono)" textAnchor="middle">
            {Math.round(g * 100)}
          </text>
          <text x={padL - 6} y={y(g) + 3} fill="var(--fg-3)" fontSize={9} fontFamily="var(--mono)" textAnchor="end">
            {Math.round(g * 100)}
          </text>
        </g>
      ))}

      {/* 轴标签 */}
      <text x={padL + innerW / 2} y={H - 6} fill="var(--fg-3)" fontSize={9.5} textAnchor="middle">
        制版网点面积 (%)
      </text>
      <text transform={`translate(9,${padT + innerH / 2}) rotate(-90)`} fill="var(--fg-3)" fontSize={9.5} textAnchor="middle">
        印出面积 (%)
      </text>

      {/* 对角参考 */}
      <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="var(--line-3)" strokeWidth={1} strokeDasharray="3 3" />

      {/* 目标 */}
      <path d={targetPath} fill="none" stroke="var(--cyan)" strokeWidth={1.5} strokeDasharray="5 3" opacity={0.85} />

      {/* LUT 曲线 */}
      {lutPath && <path d={lutPath} fill="none" stroke="var(--violet)" strokeWidth={1.3} strokeDasharray="2 2" opacity={0.8} />}

      {/* 实测 */}
      <path d={path(props.measured)} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" />
      {props.measured?.map((p) => (
        <circle key={`m${p.x}`} cx={x(p.x)} cy={y(p.y)} r={2.1} fill="var(--accent)" />
      ))}

      {/* 补偿后 */}
      <path d={path(props.verified)} fill="none" stroke="var(--green)" strokeWidth={2} strokeLinejoin="round" />
      {props.verified?.map((p) => (
        <circle key={`v${p.x}`} cx={x(p.x)} cy={y(p.y)} r={2.1} fill="var(--green)" />
      ))}

      {/* 悬停十字 */}
      {props.hoverTone != null && (
        <g>
          <line
            x1={x(props.hoverTone)}
            y1={padT}
            x2={x(props.hoverTone)}
            y2={padT + innerH}
            stroke="var(--fg-3)"
            strokeWidth={1}
            strokeDasharray="2 2"
          />
        </g>
      )}

      {/* 增益条带：实测扩大 (百分点) */}
      <g>
        <rect x={padL} y={bandY} width={innerW} height={bandH} fill="var(--bg-0)" stroke="var(--line-1)" />
        {props.measured && props.measured.length > 1 && (
          <path
            d={
              `M${x(props.measured[0].x)},${bandY + bandH} ` +
              props.measured
                .map((p) => {
                  const g = Math.min(1, Math.max(0, (p.y - p.x) * 100 / gainMax));
                  return `L${x(p.x).toFixed(1)},${(bandY + bandH - g * (bandH - 2)).toFixed(1)}`;
                })
                .join(' ') +
              ` L${x(props.measured[props.measured.length - 1].x)},${bandY + bandH} Z`
            }
            fill="rgba(255,138,61,0.35)"
            stroke="var(--accent)"
            strokeWidth={1}
          />
        )}
        <text x={padL - 6} y={bandY + bandH / 2 + 3} fill="var(--fg-3)" fontSize={8} fontFamily="var(--mono)" textAnchor="end">
          扩大
        </text>
        <text x={padL + innerW + 3} y={bandY + 7} fill="var(--fg-3)" fontSize={7.5} fontFamily="var(--mono)">
          {gainMax}%
        </text>
      </g>
    </svg>
  );
}

/** 图例 */
export function CurveLegend() {
  const items = [
    { c: 'var(--accent)', label: '实测（补偿前）', dash: false },
    { c: 'var(--green)', label: '补偿后', dash: false },
    { c: 'var(--cyan)', label: '目标', dash: true },
    { c: 'var(--violet)', label: '补偿 LUT', dash: true },
  ];
  return (
    <div className="row wrap" style={{ gap: 14, fontSize: 10.5, color: 'var(--fg-2)' }}>
      {items.map((i) => (
        <span key={i.label} className="row" style={{ gap: 5 }}>
          <svg width={16} height={6}>
            <line x1={0} y1={3} x2={16} y2={3} stroke={i.c} strokeWidth={2} strokeDasharray={i.dash ? '3 2' : undefined} />
          </svg>
          {i.label}
        </span>
      ))}
    </div>
  );
}
