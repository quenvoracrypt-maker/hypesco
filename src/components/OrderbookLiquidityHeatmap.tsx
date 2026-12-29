import { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Flame, Layers } from 'lucide-react';
import { fmtPx, usd, type L2BookData } from '../api';

interface OrderbookLiquidityHeatmapProps {
  coin: string;
  displayCoin: string;
  book: L2BookData | null;
  midPrice: number;
  nSigFigs: number;
  onChangeSigFigs: (sig: number) => void;
  onSelectEntry: (px: number, side?: 'long' | 'short') => void;
  onSelectSl?: (px: number) => void;
}

interface HeatLevel {
  side: 'bid' | 'ask';
  px: number;
  sz: number;
  ntl: number;
  cumNtl: number;
  orders: number;
  heat: number; // 0..1 relative to max level notional
  distPct: number;
  isWall: boolean;
}

interface DepthTickSnapshot {
  ts: number;
  mid: number;
  levels: Array<{ px: number; ntl: number; side: 'bid' | 'ask' }>;
}

export function OrderbookLiquidityHeatmap({
  coin,
  displayCoin,
  book,
  midPrice,
  nSigFigs,
  onChangeSigFigs,
  onSelectEntry,
  onSelectSl,
}: OrderbookLiquidityHeatmapProps) {
  const [viewMode, setViewMode] = useState<'ladder' | 'depth' | 'time'>('ladder');
  const [hoveredLevel, setHoveredLevel] = useState<HeatLevel | null>(null);
  const [history, setHistory] = useState<DepthTickSnapshot[]>([]);
  const lastRecordedTimeRef = useRef<number>(0);

  // Reset rolling L2 heatmap buffer when coin or aggregation changes
  useEffect(() => {
    setHistory([]);
    lastRecordedTimeRef.current = 0;
  }, [coin, nSigFigs]);

  // Capture live WebSocket l2Book snapshots (strictly real-time WS frames)
  useEffect(() => {
    if (!book?.levels || !midPrice) return;
    const bookTime = book.time || Date.now();
    if (bookTime - lastRecordedTimeRef.current < 850) return;
    lastRecordedTimeRef.current = bookTime;

    const bids = (book.levels[0] || []).slice(0, 14).map(l => ({
      px: +l.px,
      ntl: +l.px * +l.sz,
      side: 'bid' as const,
    }));
    const asks = (book.levels[1] || []).slice(0, 14).map(l => ({
      px: +l.px,
      ntl: +l.px * +l.sz,
      side: 'ask' as const,
    }));

    setHistory(prev => {
      const next = [...prev, { ts: bookTime, mid: midPrice, levels: [...asks, ...bids] }];
      return next.length > 48 ? next.slice(next.length - 48) : next;
    });
  }, [book, midPrice]);

  const {
    askLevels,
    bidLevels,
    maxLevelNtl,
    totalBidNtl,
    totalAskNtl,
    strongestBidWall,
    strongestAskWall,
    maxCumNtl,
  } = useMemo(() => {
    const rawBids = (book?.levels?.[0] || []).slice(0, 16);
    const rawAsks = (book?.levels?.[1] || []).slice(0, 16);

    const bidNtls = rawBids.map(l => +l.px * +l.sz);
    const askNtls = rawAsks.map(l => +l.px * +l.sz);
    const allNtls = [...bidNtls, ...askNtls].filter(n => n > 0).sort((a, b) => a - b);
    const maxLvl = allNtls.length ? allNtls[allNtls.length - 1] : 1;
    const medianLvl = allNtls.length ? allNtls[Math.floor(allNtls.length / 2)] : 0;
    const wallThreshold = Math.max(medianLvl * 2.1, maxLvl * 0.42);

    let cumBid = 0;
    const builtBids: HeatLevel[] = rawBids.map(l => {
      const px = +l.px;
      const sz = +l.sz;
      const ntl = px * sz;
      cumBid += ntl;
      return {
        side: 'bid',
        px,
        sz,
        ntl,
        cumNtl: cumBid,
        orders: l.n,
        heat: Math.min(1, ntl / maxLvl),
        distPct: midPrice > 0 ? ((px - midPrice) / midPrice) * 100 : 0,
        isWall: ntl >= wallThreshold && ntl > 0,
      };
    });

    let cumAsk = 0;
    const builtAsksAsc: HeatLevel[] = rawAsks.map(l => {
      const px = +l.px;
      const sz = +l.sz;
      const ntl = px * sz;
      cumAsk += ntl;
      return {
        side: 'ask',
        px,
        sz,
        ntl,
        cumNtl: cumAsk,
        orders: l.n,
        heat: Math.min(1, ntl / maxLvl),
        distPct: midPrice > 0 ? ((px - midPrice) / midPrice) * 100 : 0,
        isWall: ntl >= wallThreshold && ntl > 0,
      };
    });

    const bestBidWall = [...builtBids].sort((a, b) => b.ntl - a.ntl)[0] || null;
    const bestAskWall = [...builtAsksAsc].sort((a, b) => b.ntl - a.ntl)[0] || null;

    return {
      askLevels: builtAsksAsc,
      bidLevels: builtBids,
      maxLevelNtl: maxLvl,
      totalBidNtl: cumBid,
      totalAskNtl: cumAsk,
      strongestBidWall: bestBidWall,
      strongestAskWall: bestAskWall,
      maxCumNtl: Math.max(cumBid, cumAsk, 1),
    };
  }, [book, midPrice]);

  // Thermal color scale from dark slate -> teal/emerald (bids) or amber/crimson (asks)
  const getHeatBg = (side: 'bid' | 'ask', heat: number) => {
    const intensity = Math.max(0.08, Math.min(0.95, Math.pow(heat, 0.72)));
    if (side === 'bid') {
      if (heat >= 0.75) return `rgba(16, 185, 129, ${(0.45 + intensity * 0.45).toFixed(2)})`;
      if (heat >= 0.4) return `rgba(20, 184, 166, ${(0.25 + intensity * 0.45).toFixed(2)})`;
      return `rgba(56, 189, 248, ${(0.1 + intensity * 0.35).toFixed(2)})`;
    }
    if (heat >= 0.75) return `rgba(244, 63, 94, ${(0.45 + intensity * 0.45).toFixed(2)})`;
    if (heat >= 0.4) return `rgba(245, 158, 11, ${(0.25 + intensity * 0.45).toFixed(2)})`;
    return `rgba(251, 113, 133, ${(0.1 + intensity * 0.35).toFixed(2)})`;
  };

  const bidShare =
    totalBidNtl + totalAskNtl > 0 ? (totalBidNtl / (totalBidNtl + totalAskNtl)) * 100 : 50;

  // Time-Heatmap price grid derived strictly from live l2Book snapshots
  const timeGrid = useMemo(() => {
    if (!history.length) return null;
    const allPrices: number[] = [];
    let maxSnapNtl = 1;
    for (const snap of history) {
      for (const lvl of snap.levels) {
        allPrices.push(lvl.px);
        if (lvl.ntl > maxSnapNtl) maxSnapNtl = lvl.ntl;
      }
    }
    if (!allPrices.length) return null;
    const minPx = Math.min(...allPrices);
    const maxPx = Math.max(...allPrices);
    const span = Math.max(1e-9, maxPx - minPx);
    const rows = 20;
    const step = span / rows;

    const buckets = Array.from({ length: rows }, (_, rIdx) => {
      const low = maxPx - (rIdx + 1) * step;
      const high = maxPx - rIdx * step;
      const midBucket = (low + high) / 2;
      const cells = history.map(snap => {
        let bidSum = 0;
        let askSum = 0;
        for (const lvl of snap.levels) {
          const match =
            rIdx === rows - 1
              ? lvl.px >= low - 1e-12 && lvl.px <= high + 1e-12
              : lvl.px > low && lvl.px <= high + 1e-12;
          if (match) {
            if (lvl.side === 'bid') bidSum += lvl.ntl;
            else askSum += lvl.ntl;
          }
        }
        const dominant = bidSum >= askSum ? 'bid' : 'ask';
        const val = Math.max(bidSum, askSum);
        return { val, side: dominant as 'bid' | 'ask', heat: Math.min(1, val / maxSnapNtl) };
      });
      return { low, high, midBucket, cells };
    });

    return { buckets, maxSnapNtl };
  }, [history]);

  // SVG Depth Curve points
  const depthSvg = useMemo(() => {
    const w = 600;
    const h = 150;
    const half = w / 2;
    const bidPts = bidLevels.map((b, i) => {
      const x = half - 6 - ((i + 1) / Math.max(1, bidLevels.length)) * (half - 16);
      const y = h - 18 - (b.cumNtl / maxCumNtl) * (h - 32);
      return { x, y, lvl: b };
    });
    const askPts = askLevels.map((a, i) => {
      const x = half + 6 + ((i + 1) / Math.max(1, askLevels.length)) * (half - 16);
      const y = h - 18 - (a.cumNtl / maxCumNtl) * (h - 32);
      return { x, y, lvl: a };
    });

    const bidPath = bidPts.length
      ? `M ${half - 6} ${h - 18} ` +
        bidPts.map(p => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') +
        ` L ${bidPts[bidPts.length - 1].x.toFixed(1)} ${h - 18} Z`
      : '';
    const askPath = askPts.length
      ? `M ${half + 6} ${h - 18} ` +
        askPts.map(p => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') +
        ` L ${askPts[askPts.length - 1].x.toFixed(1)} ${h - 18} Z`
      : '';

    return { w, h, half, bidPts, askPts, bidPath, askPath };
  }, [bidLevels, askLevels, maxCumNtl]);

  return (
    <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-3">
      {/* Header & View Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
            <Flame size={13} className="text-amber-300" />
            <span>L2 Liquidity Wall Heatmap</span>
          </span>
          <span className="text-[11px] text-slate-400 tabular">
            {usd(totalBidNtl)} Bids vs {usd(totalAskNtl)} Asks ({bidShare.toFixed(0)}% Bid)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={nSigFigs}
            onChange={e => onChangeSigFigs(+e.target.value)}
            title="Hyperliquid L2 aggregation precision"
            className="px-2 py-1 rounded text-[11px] bg-[#07090d] border border-white/[0.08] text-slate-300 tabular focus:outline-none focus:border-emerald-400/50"
          >
            <option value={5}>5 sig</option>
            <option value={4}>4 sig</option>
            <option value={3}>3 sig</option>
            <option value={2}>2 sig</option>
          </select>

          <div className="inline-flex rounded-md bg-white/[0.03] border border-white/[0.06] p-0.5 text-[11px]">
            {(
              [
                ['ladder', 'Wall Heatmap'],
                ['depth', 'Depth Curve'],
                ['time', `Live Matrix (${history.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setViewMode(id)}
                className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  viewMode === id
                    ? 'bg-emerald-400/15 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Strongest Liquidity Walls Strip (1-click Entry / SL targeting) */}
      {(strongestBidWall || strongestAskWall) && (
        <div className="grid sm:grid-cols-2 gap-2 text-xs">
          {strongestBidWall && (
            <div className="rounded-lg bg-emerald-500/[0.06] border border-emerald-400/20 px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-emerald-300 font-medium">
                  Top Bid Support Wall ({strongestBidWall.distPct.toFixed(2)}%)
                </div>
                <div className="tabular text-white font-semibold truncate">
                  {fmtPx(strongestBidWall.px)} · {usd(strongestBidWall.ntl)}{' '}
                  <span className="text-xs font-normal text-slate-400">
                    ({strongestBidWall.orders} orders)
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectEntry(strongestBidWall.px, 'long')}
                  className="px-2 py-1 rounded text-[11px] font-medium bg-emerald-400/15 text-emerald-300 hover:bg-emerald-400/25 transition-colors"
                >
                  Long Entry
                </button>
                {onSelectSl && (
                  <button
                    type="button"
                    onClick={() => onSelectSl(strongestBidWall.px)}
                    className="px-2 py-1 rounded text-[11px] font-medium bg-white/[0.05] text-slate-300 hover:bg-white/[0.1] transition-colors"
                  >
                    SL
                  </button>
                )}
              </div>
            </div>
          )}

          {strongestAskWall && (
            <div className="rounded-lg bg-rose-500/[0.06] border border-rose-400/20 px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-rose-300 font-medium">
                  Top Ask Resistance Wall (+{strongestAskWall.distPct.toFixed(2)}%)
                </div>
                <div className="tabular text-white font-semibold truncate">
                  {fmtPx(strongestAskWall.px)} · {usd(strongestAskWall.ntl)}{' '}
                  <span className="text-xs font-normal text-slate-400">
                    ({strongestAskWall.orders} orders)
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectEntry(strongestAskWall.px, 'short')}
                  className="px-2 py-1 rounded text-[11px] font-medium bg-rose-400/15 text-rose-300 hover:bg-rose-400/25 transition-colors"
                >
                  Short Entry
                </button>
                {onSelectSl && (
                  <button
                    type="button"
                    onClick={() => onSelectSl(strongestAskWall.px)}
                    className="px-2 py-1 rounded text-[11px] font-medium bg-white/[0.05] text-slate-300 hover:bg-white/[0.1] transition-colors"
                  >
                    SL
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Active Body */}
      {!book?.levels ? (
        <div className="py-8 text-center text-xs text-slate-500">
          Streaming live Hyperliquid L2 depth for {coin}…
        </div>
      ) : viewMode === 'ladder' ? (
        <div className="rounded-lg border border-white/[0.08] bg-[#07090d] p-2.5 space-y-2">
          <div className="grid md:grid-cols-2 gap-3">
            {/* Bid Support Heatmap */}
            <div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5 px-1">
                <span>Bid Liquidity Concentration</span>
                <span className="tabular">Click level to set Entry</span>
              </div>
              <div className="space-y-1">
                {bidLevels.slice(0, 12).map((lvl, idx) => (
                  <button
                    key={`hb-${idx}`}
                    type="button"
                    onMouseEnter={() => setHoveredLevel(lvl)}
                    onMouseLeave={() => setHoveredLevel(null)}
                    onClick={() => onSelectEntry(lvl.px, 'long')}
                    className="w-full relative rounded overflow-hidden px-2 py-1 flex items-center justify-between text-[11px] tabular border border-white/[0.04] hover:border-emerald-400/40 transition-colors"
                  >
                    <div
                      className="absolute inset-y-0 left-0 pointer-events-none transition-all duration-150"
                      style={{
                        width: `${Math.max(4, lvl.heat * 100)}%`,
                        backgroundColor: getHeatBg('bid', lvl.heat),
                      }}
                    />
                    <span className="relative flex items-center gap-1.5 font-medium text-emerald-300">
                      <span>{fmtPx(lvl.px)}</span>
                      {lvl.isWall && (
                        <span className="text-[9px] font-bold px-1 rounded bg-emerald-400/20 text-emerald-200">
                          WALL
                        </span>
                      )}
                    </span>
                    <span className="relative text-slate-200">
                      {usd(lvl.ntl)}{' '}
                      <span className="text-slate-400">
                        ({lvl.sz.toFixed(2)} {displayCoin})
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Ask Resistance Heatmap */}
            <div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5 px-1">
                <span>Ask Liquidity Concentration</span>
                <span className="tabular">Peak {usd(maxLevelNtl)}</span>
              </div>
              <div className="space-y-1">
                {askLevels.slice(0, 12).map((lvl, idx) => (
                  <button
                    key={`ha-${idx}`}
                    type="button"
                    onMouseEnter={() => setHoveredLevel(lvl)}
                    onMouseLeave={() => setHoveredLevel(null)}
                    onClick={() => onSelectEntry(lvl.px, 'short')}
                    className="w-full relative rounded overflow-hidden px-2 py-1 flex items-center justify-between text-[11px] tabular border border-white/[0.04] hover:border-rose-400/40 transition-colors"
                  >
                    <div
                      className="absolute inset-y-0 left-0 pointer-events-none transition-all duration-150"
                      style={{
                        width: `${Math.max(4, lvl.heat * 100)}%`,
                        backgroundColor: getHeatBg('ask', lvl.heat),
                      }}
                    />
                    <span className="relative flex items-center gap-1.5 font-medium text-rose-300">
                      <span>{fmtPx(lvl.px)}</span>
                      {lvl.isWall && (
                        <span className="text-[9px] font-bold px-1 rounded bg-rose-400/20 text-rose-200">
                          WALL
                        </span>
                      )}
                    </span>
                    <span className="relative text-slate-200">
                      {usd(lvl.ntl)}{' '}
                      <span className="text-slate-400">
                        ({lvl.sz.toFixed(2)} {displayCoin})
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {hoveredLevel && (
            <div className="px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] tabular text-slate-300">
              <span>
                <strong className={hoveredLevel.side === 'bid' ? 'text-emerald-300' : 'text-rose-300'}>
                  {hoveredLevel.side.toUpperCase()} @ {fmtPx(hoveredLevel.px)}
                </strong>{' '}
                ({hoveredLevel.distPct >= 0 ? '+' : ''}{hoveredLevel.distPct.toFixed(3)}% from mid)
              </span>
              <span>
                Resting: <strong className="text-white">{usd(hoveredLevel.ntl)}</strong> · Cum:{' '}
                <strong className="text-white">{usd(hoveredLevel.cumNtl)}</strong> · {hoveredLevel.orders} resting orders
              </span>
            </div>
          )}
        </div>
      ) : viewMode === 'depth' ? (
        <div className="rounded-lg border border-white/[0.08] bg-[#07090d] p-3">
          <svg
            viewBox={`0 0 ${depthSvg.w} ${depthSvg.h}`}
            className="w-full h-[165px] overflow-visible"
            role="img"
            aria-label="Live L2 Cumulative Depth Chart"
          >
            {/* Mid divider */}
            <line
              x1={depthSvg.half}
              y1={8}
              x2={depthSvg.half}
              y2={depthSvg.h - 18}
              stroke="rgba(255,255,255,0.16)"
              strokeDasharray="3 3"
            />
            <text
              x={depthSvg.half}
              y={depthSvg.h - 4}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              Mid {fmtPx(midPrice)}
            </text>

            {depthSvg.bidPath && (
              <path d={depthSvg.bidPath} fill="rgba(16, 185, 129, 0.22)" stroke="#10b981" strokeWidth="1.75" />
            )}
            {depthSvg.askPath && (
              <path d={depthSvg.askPath} fill="rgba(244, 63, 94, 0.22)" stroke="#f43f5e" strokeWidth="1.75" />
            )}

            {/* Wall highlight dots */}
            {depthSvg.bidPts
              .filter(p => p.lvl.isWall)
              .map((p, i) => (
                <g key={`bw-${i}`} className="cursor-pointer" onClick={() => onSelectEntry(p.lvl.px, 'long')}>
                  <circle cx={p.x} cy={p.y} r="4.5" fill="#34d399" stroke="#07090d" strokeWidth="1.5" />
                  <text
                    x={p.x}
                    y={Math.max(12, p.y - 8)}
                    textAnchor="middle"
                    fill="#6ee7b7"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {fmtPx(p.lvl.px)} ({usd(p.lvl.ntl)})
                  </text>
                </g>
              ))}
            {depthSvg.askPts
              .filter(p => p.lvl.isWall)
              .map((p, i) => (
                <g key={`aw-${i}`} className="cursor-pointer" onClick={() => onSelectEntry(p.lvl.px, 'short')}>
                  <circle cx={p.x} cy={p.y} r="4.5" fill="#fb7185" stroke="#07090d" strokeWidth="1.5" />
                  <text
                    x={p.x}
                    y={Math.max(12, p.y - 8)}
                    textAnchor="middle"
                    fill="#fda4af"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {fmtPx(p.lvl.px)} ({usd(p.lvl.ntl)})
                  </text>
                </g>
              ))}
          </svg>
        </div>
      ) : (
        <div className="rounded-lg border border-white/[0.08] bg-[#07090d] p-2.5 space-y-2">
          {!timeGrid ? (
            <div className="py-6 text-center text-xs text-slate-500">
              Capturing live Hyperliquid L2 orderbook ticks…
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Layers size={12} />
                  <span>Rolling L2 Liquidity Persistence ({history.length} live WS snapshots)</span>
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="text-rose-300">■ Ask Wall</span>
                  <span className="text-emerald-300">■ Bid Wall</span>
                </span>
              </div>

              <div className="space-y-[2px]">
                {timeGrid.buckets.map((row, rIdx) => (
                  <div key={rIdx} className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onSelectEntry(row.midBucket, row.midBucket >= midPrice ? 'short' : 'long')
                      }
                      className="text-left text-[10px] tabular text-slate-400 hover:text-white truncate"
                      title="Click to populate Entry at this price bucket"
                    >
                      {fmtPx(row.midBucket)}
                    </button>
                    <div
                      className="grid gap-[1px] h-3"
                      style={{ gridTemplateColumns: `repeat(${history.length}, minmax(0, 1fr))` }}
                    >
                      {row.cells.map((cell, cIdx) => (
                        <div
                          key={cIdx}
                          className="h-full rounded-[1px]"
                          style={{
                            backgroundColor:
                              cell.val > 0
                                ? getHeatBg(cell.side, cell.heat)
                                : 'rgba(255,255,255,0.025)',
                          }}
                          title={`${fmtPx(row.midBucket)}: ${usd(cell.val)} (${cell.side.toUpperCase()})`}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between text-[10px] text-slate-500 tabular pt-0.5">
                <span>Oldest ({new Date(history[0].ts).toLocaleTimeString()})</span>
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <Crosshair size={10} />
                  <span>Click any price axis row to snap Entry</span>
                </span>
                <span>Latest ({new Date(history[history.length - 1].ts).toLocaleTimeString()})</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
