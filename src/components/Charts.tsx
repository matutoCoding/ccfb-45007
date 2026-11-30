// 纯 SVG 曲线图：TVI 传递曲线、补偿 LUT、梯尺偏差
interface Series {
  label: string;
  color: string;
  points: { x: number; y: number }[];
  dashed?: boolean;
}

export function LineChart({
  series,
  width = 520,
  height = 320,
  xLabel,
  yLabel,
  yPercent = true,
  band,
}: {
  series: Series[];
  width?: number;
  height?: number;
  xLabel?: string;
  yLabel?: string;
  yPercent?: boolean;
  band?: { lo: number; hi: number; label?: string };
}) {
  const padL = 56;
  const padR = 16;
  const padT = 18;
  const padB = 44;
  const iw = width - padL - padR;
  const ih = height - padT - padB;
  const X = (x: number) => padL + x * iw;
  const Y = (y: number) => padT + (1 - y) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto' }}>
      {/* 网格与坐标 */}
      {ticks.map((t) => (
        <g key={t}>
          <line x1={X(t)} y1={padT} x2={X(t)} y2={padT + ih} stroke="#2b3848" strokeWidth={1} />
          <line x1={padL} y1={Y(t)} x2={padL + iw} y2={Y(t)} stroke="#2b3848" strokeWidth={1} />
          <text x={X(t)} y={padT + ih + 18} fill="#93a1b0" fontSize={11} textAnchor="middle">
            {Math.round(t * 100)}
          </text>
          <text x={padL - 8} y={Y(t) + 4} fill="#93a1b0" fontSize={11} textAnchor="end">
            {Math.round(t * 100)}
          </text>
        </g>
      ))}
      {/* 容差带 */}
      {band && (
        <rect
          x={padL}
          y={Y(band.hi)}
          width={iw}
          height={Y(band.lo) - Y(band.hi)}
          fill="rgba(52,211,153,0.10)"
          stroke="rgba(52,211,153,0.35)"
          strokeDasharray="4 3"
        />
      )}
      {/* 对角线（理想 y=x） */}
      <line x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(1)} stroke="#475569" strokeWidth={1.2} strokeDasharray="6 4" />
      {/* 数据线 */}
      {series.map((s) => (
        <polyline
          key={s.label}
          points={s.points.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}
          fill="none"
          stroke={s.color}
          strokeWidth={2.2}
          strokeDasharray={s.dashed ? '6 4' : undefined}
        />
      ))}
      {series.map((s) =>
        s.points.map((p, i) => <circle key={`${s.label}-${i}`} cx={X(p.x)} cy={Y(p.y)} r={2.6} fill={s.color} />),
      )}
      {/* 图例 */}
      {series.map((s, i) => (
        <g key={`lg-${s.label}`} transform={`translate(${padL + i * 150}, ${height - 12})`}>
          <line x1={0} y1={0} x2={18} y2={0} stroke={s.color} strokeWidth={2.4} strokeDasharray={s.dashed ? '5 3' : undefined} />
          <text x={24} y={4} fill="#cbd5e1" fontSize={11}>
            {s.label}
          </text>
        </g>
      ))}
      {xLabel && (
        <text x={padL + iw / 2} y={height - 26} fill="#93a1b0" fontSize={12} textAnchor="middle">
          {xLabel}
        </text>
      )}
      {yLabel && (
        <text x={14} y={padT + ih / 2} fill="#93a1b0" fontSize={12} textAnchor="middle" transform={`rotate(-90 14 ${padT + ih / 2})`}>
          {yLabel}
        </text>
      )}
      {yPercent && <text x={6} y={padT + 8} fill="#64748b" fontSize={10}>%</text>}
    </svg>
  );
}

/** 误差柱状图：灰梯尺每级偏差 */
export function ErrorBars({
  values,
  width = 520,
  height = 200,
  threshold = 0.02,
}: {
  values: { target: number; error: number }[];
  width?: number;
  height?: number;
  threshold?: number;
}) {
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 36;
  const iw = width - padL - padR;
  const ih = height - padT - padB;
  const maxE = Math.max(threshold * 1.6, ...values.map((v) => Math.abs(v.error))) * 1.1;
  const Y = (e: number) => padT + (1 - (e + maxE) / (2 * maxE)) * ih;
  const zeroY = Y(0);
  const bw = iw / values.length;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto' }}>
      <line x1={padL} y1={zeroY} x2={padL + iw} y2={zeroY} stroke="#64748b" strokeWidth={1} />
      <line x1={padL} y1={Y(threshold)} x2={padL + iw} y2={Y(threshold)} stroke="#34d399" strokeWidth={1.2} strokeDasharray="5 4" />
      <line x1={padL} y1={Y(-threshold)} x2={padL + iw} y2={Y(-threshold)} stroke="#34d399" strokeWidth={1.2} strokeDasharray="5 4" />
      <text x={padL + iw} y={Y(threshold) - 4} fill="#34d399" fontSize={10} textAnchor="end">
        ±{(threshold * 100).toFixed(0)}% 容差
      </text>
      {values.map((v, i) => {
        const h = Math.abs(Y(v.error) - zeroY);
        const over = Math.abs(v.error) > threshold;
        return (
          <g key={i}>
            <rect
              x={padL + i * bw + bw * 0.2}
              y={v.error >= 0 ? Y(v.error) : zeroY}
              width={bw * 0.6}
              height={Math.max(1, h)}
              fill={over ? '#f87171' : '#38bdf8'}
              rx={2}
            />
            <text x={padL + i * bw + bw / 2} y={padT + ih + 16} fill="#93a1b0" fontSize={10} textAnchor="middle">
              {Math.round(v.target * 100)}
            </text>
          </g>
        );
      })}
      <text x={14} y={padT + ih / 2} fill="#93a1b0" fontSize={11} textAnchor="middle" transform={`rotate(-90 14 ${padT + ih / 2})`}>
        偏差
      </text>
    </svg>
  );
}
