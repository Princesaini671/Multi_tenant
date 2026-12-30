import React, { useState } from 'react';
import { formatCurrency } from '../lib/formatters';

export interface FinancialSeriesPoint {
  label: string;
  revenue: number;
  expenses: number;
  profit: number;
}

interface Props {
  data: FinancialSeriesPoint[];
  currency: string;
}

export const FinancialChart: React.FC<Props> = ({ data, currency }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
        No financial periods available for the selected range.
      </div>
    );
  }

  const maxVal = Math.max(
    100,
    ...data.map((d) => Math.max(d.revenue, d.expenses))
  );

  const chartH = 210;
  const chartW = 720;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const groupW = plotW / data.length;
  const barW = Math.min(22, Math.max(8, groupW * 0.28));

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="relative">
      <div className="flex items-center justify-end gap-5 mb-3 text-xs text-slate-600 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block" />
          Verified Revenue
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-slate-400 dark:bg-slate-600 inline-block" />
          Operating Expenses
        </span>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${chartW} ${chartH}`}
          className="w-full h-60 min-w-[480px]"
          role="img"
          aria-label="Revenue versus expenses chart"
        >
          {ticks.map((t) => {
            const y = padT + plotH - t * plotH;
            const val = Math.round(maxVal * t);
            return (
              <g key={t}>
                <line
                  x1={padL}
                  y1={y}
                  x2={chartW - padR}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeDasharray={t === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
                >
                  {val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : val}
                </text>
              </g>
            );
          })}

          {data.map((pt, idx) => {
            const cx = padL + idx * groupW + groupW / 2;
            const revH = (pt.revenue / maxVal) * plotH;
            const expH = (pt.expenses / maxVal) * plotH;
            const revY = padT + plotH - revH;
            const expY = padT + plotH - expH;
            const isHover = hoveredIdx === idx;

            return (
              <g
                key={pt.label}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                {isHover && (
                  <rect
                    x={padL + idx * groupW + 2}
                    y={padT}
                    width={Math.max(groupW - 4, 1)}
                    height={plotH}
                    className="fill-slate-100 dark:fill-slate-800/60"
                    rx={4}
                  />
                )}
                <rect
                  x={cx - barW - 2}
                  y={revY}
                  width={barW}
                  height={Math.max(revH, 1)}
                  rx={3}
                  className="fill-blue-600 dark:fill-blue-500 transition-opacity"
                  opacity={hoveredIdx !== null && !isHover ? 0.65 : 1}
                />
                <rect
                  x={cx + 2}
                  y={expY}
                  width={barW}
                  height={Math.max(expH, 1)}
                  rx={3}
                  className="fill-slate-400 dark:fill-slate-600 transition-opacity"
                  opacity={hoveredIdx !== null && !isHover ? 0.65 : 1}
                />
                <text
                  x={cx}
                  y={chartH - 10}
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-medium"
                >
                  {pt.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {hoveredIdx !== null && data[hoveredIdx] && (
        <div className="mt-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-4 text-xs">
          <span className="font-semibold text-slate-900 dark:text-white">
            {data[hoveredIdx].label}
          </span>
          <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
            <span className="text-blue-700 dark:text-blue-400">
              Revenue: {formatCurrency(data[hoveredIdx].revenue, currency)}
            </span>
            <span className="text-slate-600 dark:text-slate-300">
              Expenses: {formatCurrency(data[hoveredIdx].expenses, currency)}
            </span>
            <span
              className={
                data[hoveredIdx].profit >= 0
                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                  : 'text-red-700 dark:text-red-400 font-semibold'
              }
            >
              Net Profit: {formatCurrency(data[hoveredIdx].profit, currency)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
