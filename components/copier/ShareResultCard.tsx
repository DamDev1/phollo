'use client';

import React from 'react';

export type ShareProfitPeriod = 'today' | 'week' | 'month';

export interface ShareResultCardProps {
  period: ShareProfitPeriod;
  dateLabel: string;
  profitPercent: number;
  profitUsd: number;
  curveValues: number[];
  showDollarAmount: boolean;
  showLeader: boolean;
  leaderName: string | null;
  extraLeadersCount?: number;
  qrDataUrl: string;
  /** Optional className for sizing the preview wrapper while keeping 4:5 ratio. */
  className?: string;
}

function getInitials(name: string): string {
  const parts = (name || 'PH').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0] || 'PH').slice(0, 2).toUpperCase();
}

function formatSignedPercent(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded = Math.abs(safe).toFixed(1);
  return safe < 0 ? `-${rounded}%` : `+${rounded}%`;
}

function formatSignedUsd(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return safe < 0 ? `-$${abs}` : `+$${abs}`;
}

function buildCardCurve(values: number[]): {
  linePath: string;
  areaPath: string;
  endX: number;
  endY: number;
} {
  const width = 336;
  const height = 86;
  const padTop = 10;
  const padBottom = 10;
  const usableH = height - padTop - padBottom;

  const pts = values.length >= 2 ? values : [0, values[0] ?? 0];
  const minVal = Math.min(...pts, 0);
  const maxVal = Math.max(...pts, 0);
  const span = maxVal - minVal;

  const coords = pts.map((v, i) => {
    const x = (i / Math.max(1, pts.length - 1)) * width;
    const norm = span > 0.001 ? (v - minVal) / span : 0.48;
    const y = padTop + (1 - norm) * usableH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = coords
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
    .join(' ');
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L ${last.x} ${height} L 0 ${height} Z`;

  return { linePath, areaPath, endX: last.x, endY: last.y };
}

export function ShareResultCard({
  period,
  dateLabel,
  profitPercent,
  profitUsd,
  curveValues,
  showDollarAmount,
  showLeader,
  leaderName,
  extraLeadersCount = 0,
  qrDataUrl,
  className = '',
}: ShareResultCardProps) {
  const periodLabel =
    period === 'today'
      ? 'Profit today'
      : period === 'week'
        ? 'Profit this week'
        : 'Profit this month';

  const curve = buildCardCurve(curveValues);
  const isNegative = profitUsd < 0 || profitPercent < 0;
  const displayLeader =
    leaderName && extraLeadersCount > 0
      ? `${leaderName} +${extraLeadersCount}`
      : leaderName;

  return (
    <div
      className={`relative flex aspect-[4/5] w-full flex-col justify-between overflow-hidden rounded-[26px] bg-[#0B5D3B] p-6 text-white select-none ${className}`}
      style={{
        backgroundColor: '#0B5D3B',
        color: '#FFFFFF',
      }}
    >
      {/* Top-right subtle ambient circle matching Phollo card design */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-14 -top-14 size-48 rounded-full"
        style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)' }}
      />

      {/* Top Row: Phollo wordmark + Date */}
      <div className="relative z-10 flex items-center justify-between gap-3">
        <span className="font-display text-[26px] font-extrabold leading-none tracking-tight text-white">
          Phollo<span style={{ color: '#FFCF33' }}>.</span>
        </span>
        <span
          className="font-mono-nums text-[13px] font-semibold"
          style={{ color: 'rgba(255, 255, 255, 0.86)' }}
        >
          {dateLabel}
        </span>
      </div>

      {/* Main Profit Metric Block */}
      <div className="relative z-10 mt-5">
        <p
          className="text-[15px] font-semibold tracking-tight"
          style={{ color: 'rgba(255, 255, 255, 0.88)' }}
        >
          {periodLabel}
        </p>

        <p
          className="mt-1.5 font-display text-[62px] font-extrabold leading-[0.95] tracking-[-0.03em] text-white"
          style={{ fontVariantNumeric: 'tabular-nums lining-nums' }}
        >
          {formatSignedPercent(profitPercent)}
        </p>

        <div className="mt-2.5 min-h-[32px]">
          {showDollarAmount ? (
            <p
              className="font-display text-[28px] font-extrabold leading-none tracking-tight"
              style={{
                color: isNegative ? '#FCA5A5' : '#FFCF33',
                fontVariantNumeric: 'tabular-nums lining-nums',
              }}
            >
              {formatSignedUsd(profitUsd)}
            </p>
          ) : (
            <p
              className="text-[17px] font-bold leading-snug tracking-tight"
              style={{ color: 'rgba(255, 255, 255, 0.72)' }}
            >
              Amount hidden
            </p>
          )}
        </div>
      </div>

      {/* Profit Curve SVG */}
      <div className="relative z-10 my-4">
        <svg
          viewBox="0 0 336 86"
          className="h-[82px] w-full overflow-visible"
          preserveAspectRatio="none"
          role="img"
          aria-label={`${periodLabel} trend chart`}
        >
          {[14, 38, 62, 85].map((y) => (
            <line
              key={y}
              x1="0"
              y1={y}
              x2="336"
              y2={y}
              stroke="rgba(255, 255, 255, 0.14)"
              strokeWidth="1"
            />
          ))}

          <path d={curve.areaPath} fill="rgba(255, 207, 51, 0.14)" />
          <path
            d={curve.linePath}
            fill="none"
            stroke="#FFCF33"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx={curve.endX} cy={curve.endY} r="5.5" fill="#FFCF33" />
        </svg>
      </div>

      {/* Copying Leader Chip (optional via user switch) */}
      <div className="relative z-10 min-h-[46px] flex items-center">
        {showLeader && displayLeader ? (
          <div
            className="inline-flex max-w-full items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4"
            style={{ backgroundColor: 'rgba(6, 54, 34, 0.72)' }}
          >
            <span
              className="flex size-8 shrink-0 items-center justify-center rounded-full font-display text-xs font-extrabold"
              style={{ backgroundColor: '#FFCF33', color: '#10201A' }}
            >
              {getInitials(leaderName || 'PH')}
            </span>
            <span className="truncate text-[13.5px] leading-none">
              <span style={{ color: 'rgba(255, 255, 255, 0.78)' }}>
                Copying{' '}
              </span>
              <strong className="font-extrabold text-white">
                {displayLeader}
              </strong>
            </span>
          </div>
        ) : (
          <div aria-hidden="true" className="h-[44px]" />
        )}
      </div>

      {/* Footer: Permanent Risk Warning + Real Invite QR Code */}
      <div className="relative z-10 mt-4 flex items-end justify-between gap-3">
        <div className="min-w-0 pb-0.5">
          <p className="text-[13.5px] font-extrabold leading-snug text-white">
            Copy real traders, automatically.
          </p>
          <p
            className="mt-1 text-[11.5px] font-medium leading-snug"
            style={{ color: 'rgba(255, 255, 255, 0.82)' }}
          >
            Scan to join. Trading has risk.
          </p>
        </div>

        <div
          className="flex size-[74px] shrink-0 items-center justify-center overflow-hidden rounded-[14px] bg-white p-1.5 shadow-sm"
          style={{ backgroundColor: '#FFFFFF' }}
        >
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt="QR code to join Phollo"
              width={62}
              height={62}
              className="size-full object-contain"
            />
          ) : (
            <div className="size-full rounded-lg bg-[#EFE9DA]" />
          )}
        </div>
      </div>
    </div>
  );
}
