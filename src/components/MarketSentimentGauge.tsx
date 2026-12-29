import { useMemo } from 'react';
import { Activity, BarChart3, TrendingDown, TrendingUp } from 'lucide-react';
import { pc, usd, type Market } from '../api';
import { computeGlobalMarketSentiment } from '../indicators';

interface MarketSentimentGaugeProps {
  markets: Market[];
  activeMarket?: Market;
  selectedCoin: string;
  wsStatus: 'connecting' | 'live' | 'reconnecting';
}

export function MarketSentimentGauge({
  markets,
  activeMarket,
  selectedCoin,
  wsStatus,
}: MarketSentimentGaugeProps) {
  const sentiment = useMemo(() => computeGlobalMarketSentiment(markets), [markets]);

  // Semi-circular SVG gauge geometry (180 deg arc from left to right)
  const score = sentiment.sentimentScore;
  const angleRad = Math.PI - (score / 100) * Math.PI;
  const cx = 56;
  const cy = 50;
  const r = 38;
  const nx = cx + (r - 6) * Math.cos(angleRad);
  const ny = cy - (r - 6) * Math.sin(angleRad);

  const toneClass =
    score >= 57
      ? 'text-emerald-400'
      : score <= 43
      ? 'text-rose-400'
      : 'text-amber-300';

  const badgeClass =
    score >= 57
      ? 'bg-emerald-400/12 text-emerald-300 border-emerald-400/30'
      : score <= 43
      ? 'bg-rose-400/12 text-rose-300 border-rose-400/30'
      : 'bg-amber-400/12 text-amber-300 border-amber-400/30';

  return (
    <section
      aria-label="Live Hyperliquid Market Sentiment and Long Short Ratio"
      className="surface px-3.5 py-2.5 flex flex-wrap lg:flex-nowrap items-center justify-between gap-4"
    >
      {/* 1. Semi-Circular Sentiment Dial */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="relative w-[112px] h-[60px] shrink-0">
          <svg viewBox="0 0 112 60" className="w-full h-full overflow-visible">
            <defs>
              <linearGradient id="hsSentimentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#f23645" />
                <stop offset="50%" stopColor="#f59e0b" />
                <stop offset="100%" stopColor="#089981" />
              </linearGradient>
            </defs>
            {/* Background track */}
            <path
              d="M 18 50 A 38 38 0 0 1 94 50"
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="7"
              strokeLinecap="round"
            />
            {/* Colored arc */}
            <path
              d="M 18 50 A 38 38 0 0 1 94 50"
              fill="none"
              stroke="url(#hsSentimentGrad)"
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={`${(score / 100) * 119.4} 119.4`}
            />
            {/* Needle */}
            <line
              x1={cx}
              y1={cy}
              x2={nx}
              y2={ny}
              stroke="#f8fafc"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <circle cx={cx} cy={cy} r="3.2" fill="#f8fafc" />
          </svg>
          <div className="absolute inset-x-0 bottom-0 text-center text-[10px] font-bold tabular text-slate-400 leading-none">
            {score}/100
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium text-slate-400">
              Hyperliquid Sentiment
            </span>
            <span
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${badgeClass}`}
            >
              {sentiment.sentimentLabel}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-400 tabular">
            <span className={`font-semibold ${toneClass}`}>
              {sentiment.oiWeightedFundingApr >= 0 ? '+' : ''}
              {sentiment.oiWeightedFundingApr.toFixed(1)}% OI-Wtd APR
            </span>
            <span className="text-slate-600">·</span>
            <span>
              {wsStatus === 'live' ? 'WS Live' : wsStatus === 'reconnecting' ? 'Reconnecting' : 'Syncing'} ({sentiment.activeCount} Perps)
            </span>
          </div>
        </div>
      </div>

      {/* 2. OI-Weighted Long / Short Pressure Ratio Split Bar */}
      <div className="flex-1 min-w-[230px] max-w-md space-y-1.5">
        <div className="flex items-center justify-between text-xs tabular">
          <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
            <TrendingUp size={12} />
            <span>Long {sentiment.longPct.toFixed(1)}%</span>
          </span>
          <span className="text-[11px] font-semibold text-white">
            L/S Ratio {sentiment.longShortRatio.toFixed(2)}x
          </span>
          <span className="inline-flex items-center gap-1 font-semibold text-rose-400">
            <span>Short {sentiment.shortPct.toFixed(1)}%</span>
            <TrendingDown size={12} />
          </span>
        </div>

        <div className="h-2 w-full rounded-full bg-rose-500/35 overflow-hidden flex border border-white/[0.06]">
          <div
            className="h-full bg-emerald-400 transition-all duration-300"
            style={{ width: `${Math.max(4, Math.min(96, sentiment.longPct))}%` }}
          />
          <div
            className="h-full bg-rose-500 transition-all duration-300"
            style={{ width: `${Math.max(4, Math.min(96, sentiment.shortPct))}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-[10px] text-slate-500 tabular">
          <span>OI-Weighted Funding &amp; Basis Skew</span>
          <span>
            Basis {sentiment.oiWeightedPremiumPct >= 0 ? '+' : ''}
            {sentiment.oiWeightedPremiumPct.toFixed(3)}%
          </span>
        </div>
      </div>

      {/* 3. Live Aggregate OI, Volume, Breadth & Active Perp Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-5 text-xs tabular shrink-0">
        <div>
          <div className="text-[10px] text-slate-400 flex items-center gap-1">
            <BarChart3 size={10} className="text-sky-400" />
            <span>Total Open Interest</span>
          </div>
          <div className="text-sm font-semibold text-white mt-0.5">
            {usd(sentiment.totalOiUsd)}
          </div>
        </div>

        <div>
          <div className="text-[10px] text-slate-400">24h Perp Volume</div>
          <div className="text-sm font-semibold text-white mt-0.5">
            {usd(sentiment.totalVolUsd)}
          </div>
        </div>

        <div>
          <div className="text-[10px] text-slate-400">24h Breadth</div>
          <div className="text-sm font-semibold mt-0.5">
            <span className="text-emerald-400">{sentiment.advancingCount}↑</span>
            <span className="text-slate-600 mx-1">/</span>
            <span className="text-rose-400">{sentiment.decliningCount}↓</span>
            <span className="text-[11px] font-normal text-slate-400 ml-1">
              ({sentiment.breadthPct.toFixed(0)}%)
            </span>
          </div>
        </div>

        <div>
          <div className="text-[10px] text-slate-400 flex items-center gap-1">
            <Activity size={10} className="text-emerald-400" />
            <span>{selectedCoin} Funding / OI</span>
          </div>
          <div className="text-sm font-semibold mt-0.5">
            {activeMarket ? (
              <>
                <span className={pc(activeMarket.fundingApr)}>
                  {activeMarket.fundingApr >= 0 ? '+' : ''}
                  {activeMarket.fundingApr.toFixed(1)}%
                </span>
                <span className="text-[11px] font-normal text-slate-400 ml-1.5">
                  {usd(activeMarket.oi)}
                </span>
              </>
            ) : (
              <span className="text-slate-500">—</span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
