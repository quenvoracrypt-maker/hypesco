import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Layers } from 'lucide-react';
import { fmtPx, usd, type L2BookData } from '../api';

interface OrderBookVolumeChartProps {
  coin: string;
  book: L2BookData | null;
  loading?: boolean;
}

interface ChartPoint {
  priceLabel: string;
  px: number;
  side: 'bid' | 'ask';
  bidVol: number;
  askVol: number;
  bidCum: number | null;
  askCum: number | null;
  sz: number;
  notionalUsd: number;
  orders: number;
  distPct: number;
  isWall: boolean;
}

function fmtCompactSize(v: number, coin: string, unit: 'usd' | 'base'): string {
  if (!Number.isFinite(v) || v <= 0) return unit === 'usd' ? '$0' : `0 ${coin}`;
  if (unit === 'usd') return usd(v);
  if (v >= 1000) return `${(v / 1000).toFixed(2)}K ${coin}`;
  if (v >= 1) return `${v.toFixed(2)} ${coin}`;
  return `${v.toFixed(4)} ${coin}`;
}

function fmtAxisTick(v: number, unit: 'usd' | 'base'): string {
  if (!Number.isFinite(v) || v === 0) return '0';
  const prefix = unit === 'usd' ? '$' : '';
  if (v >= 1e6) return `${prefix}${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${prefix}${(v / 1e3).toFixed(0)}K`;
  return `${prefix}${v.toFixed(v < 1 ? 2 : 0)}`;
}

export function OrderBookVolumeChart({
  coin,
  book,
  loading = false,
}: OrderBookVolumeChartProps) {
  const [chartType, setChartType] = useState<'distribution' | 'depth'>('distribution');
  const [unit, setUnit] = useState<'usd' | 'base'>('usd');
  const [depthLevels, setDepthLevels] = useState<10 | 15 | 20>(15);

  const computed = useMemo(() => {
    const rawBids = book?.levels?.[0] ?? [];
    const rawAsks = book?.levels?.[1] ?? [];
    if (!rawBids.length && !rawAsks.length) {
      return null;
    }

    const bids = rawBids
      .slice(0, depthLevels)
      .map(l => ({
        px: Number(l.px || 0),
        sz: Number(l.sz || 0),
        n: Number(l.n || 0),
      }))
      .filter(l => l.px > 0 && l.sz > 0)
      .sort((a, b) => b.px - a.px); // highest bid first

    const asks = rawAsks
      .slice(0, depthLevels)
      .map(l => ({
        px: Number(l.px || 0),
        sz: Number(l.sz || 0),
        n: Number(l.n || 0),
      }))
      .filter(l => l.px > 0 && l.sz > 0)
      .sort((a, b) => a.px - b.px); // lowest ask first

    const bestBid = bids[0]?.px ?? 0;
    const bestAsk = asks[0]?.px ?? 0;
    const midPx = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : bestBid || bestAsk;
    const spreadAbs = bestBid > 0 && bestAsk > 0 ? Math.max(0, bestAsk - bestBid) : 0;
    const spreadBps = midPx > 0 ? (spreadAbs / midPx) * 10000 : 0;

    // Detect largest bid/ask wall levels
    let bidWall = { px: 0, val: 0, sz: 0 };
    let askWall = { px: 0, val: 0, sz: 0 };

    let totalBidVal = 0;
    let totalAskVal = 0;

    const bidPointsDesc: Array<{
      px: number;
      sz: number;
      n: number;
      val: number;
      notional: number;
      cum: number;
    }> = [];
    let cumBid = 0;
    for (const b of bids) {
      const notional = b.px * b.sz;
      const val = unit === 'usd' ? notional : b.sz;
      cumBid += val;
      totalBidVal += val;
      if (val > bidWall.val) bidWall = { px: b.px, val, sz: b.sz };
      bidPointsDesc.push({ px: b.px, sz: b.sz, n: b.n, val, notional, cum: cumBid });
    }

    const askPointsAsc: Array<{
      px: number;
      sz: number;
      n: number;
      val: number;
      notional: number;
      cum: number;
    }> = [];
    let cumAsk = 0;
    for (const a of asks) {
      const notional = a.px * a.sz;
      const val = unit === 'usd' ? notional : a.sz;
      cumAsk += val;
      totalAskVal += val;
      if (val > askWall.val) askWall = { px: a.px, val, sz: a.sz };
      askPointsAsc.push({ px: a.px, sz: a.sz, n: a.n, val, notional, cum: cumAsk });
    }

    // Order ascending by price across the book (low bids -> best bid | best ask -> high asks)
    const points: ChartPoint[] = [];
    for (const b of [...bidPointsDesc].reverse()) {
      points.push({
        priceLabel: fmtPx(b.px),
        px: b.px,
        side: 'bid',
        bidVol: b.val,
        askVol: 0,
        bidCum: b.cum,
        askCum: null,
        sz: b.sz,
        notionalUsd: b.notional,
        orders: b.n,
        distPct: midPx > 0 ? ((b.px - midPx) / midPx) * 100 : 0,
        isWall: bidWall.val > 0 && b.px === bidWall.px,
      });
    }
    for (const a of askPointsAsc) {
      points.push({
        priceLabel: fmtPx(a.px),
        px: a.px,
        side: 'ask',
        bidVol: 0,
        askVol: a.val,
        bidCum: null,
        askCum: a.cum,
        sz: a.sz,
        notionalUsd: a.notional,
        orders: a.n,
        distPct: midPx > 0 ? ((a.px - midPx) / midPx) * 100 : 0,
        isWall: askWall.val > 0 && a.px === askWall.px,
      });
    }

    const totalVal = totalBidVal + totalAskVal;
    const bidSharePct = totalVal > 0 ? (totalBidVal / totalVal) * 100 : 50;
    const askSharePct = totalVal > 0 ? (totalAskVal / totalVal) * 100 : 50;
    const imbalanceRatio =
      totalAskVal > 0 ? totalBidVal / totalAskVal : totalBidVal > 0 ? 9.99 : 1;

    // Closest bid label to mid for a vertical ReferenceLine
    const midBoundaryLabel = bidPointsDesc[0] ? fmtPx(bidPointsDesc[0].px) : undefined;

    return {
      points,
      midPx,
      spreadBps,
      totalBidVal,
      totalAskVal,
      bidSharePct,
      askSharePct,
      imbalanceRatio,
      bidWall,
      askWall,
      midBoundaryLabel,
    };
  }, [book, depthLevels, unit]);

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-4 space-y-3.5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center text-emerald-400 shrink-0">
            <BarChart3 size={14} />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-white flex flex-wrap items-center gap-2">
              <span>Distribusi Volume Order Book L2 ({coin}-PERP)</span>
              {book?.time ? (
                <span className="text-[10px] font-mono font-normal text-slate-400">
                  {new Date(book.time).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              ) : null}
            </h2>
            <p className="text-[11px] text-slate-400">
              Visualisasi real-time kedalaman likuiditas Bid vs Ask dari stream resmi <code className="text-emerald-300">l2Book</code> Hyperliquid.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {/* Chart Mode Toggle */}
          <div className="inline-flex p-0.5 rounded-lg bg-[#080b12] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setChartType('distribution')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                chartType === 'distribution'
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <BarChart3 size={11} />
              <span>Per Level</span>
            </button>
            <button
              type="button"
              onClick={() => setChartType('depth')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                chartType === 'depth'
                  ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Layers size={11} />
              <span>Kumulatif</span>
            </button>
          </div>

          {/* Unit Toggle */}
          <div className="inline-flex p-0.5 rounded-lg bg-[#080b12] border border-white/[0.08]">
            {(['usd', 'base'] as const).map(u => (
              <button
                key={u}
                type="button"
                onClick={() => setUnit(u)}
                className={`px-2 py-1 rounded-md font-mono font-semibold transition-colors ${
                  unit === u
                    ? 'bg-white/10 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {u === 'usd' ? 'USD' : coin}
              </button>
            ))}
          </div>

          {/* Depth Selector */}
          <select
            aria-label="Jumlah level kedalaman order book"
            value={depthLevels}
            onChange={e => setDepthLevels(Number(e.target.value) as 10 | 15 | 20)}
            className="px-2 py-1 rounded-lg bg-[#080b12] border border-white/[0.08] text-slate-200 font-mono focus:outline-none focus:border-emerald-400/50"
          >
            <option value={10} className="bg-[#0b0f17]">10 level</option>
            <option value={15} className="bg-[#0b0f17]">15 level</option>
            <option value={20} className="bg-[#0b0f17]">20 level</option>
          </select>
        </div>
      </div>

      {/* KPI Strip + Bid/Ask Imbalance Bar */}
      {computed && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs tabular-nums">
            <div className="rounded-lg border border-emerald-400/20 bg-emerald-500/[0.05] px-3 py-2">
              <div className="text-[10px] text-emerald-300">Total Likuiditas Bid</div>
              <div className="text-sm font-bold text-white mt-0.5">
                {fmtCompactSize(computed.totalBidVal, coin, unit)}
              </div>
              <div className="text-[10px] text-slate-400">
                Porsi {computed.bidSharePct.toFixed(1)}% · Rasio {computed.imbalanceRatio.toFixed(2)}x
              </div>
            </div>

            <div className="rounded-lg border border-rose-400/20 bg-rose-500/[0.05] px-3 py-2">
              <div className="text-[10px] text-rose-300">Total Likuiditas Ask</div>
              <div className="text-sm font-bold text-white mt-0.5">
                {fmtCompactSize(computed.totalAskVal, coin, unit)}
              </div>
              <div className="text-[10px] text-slate-400">
                Porsi {computed.askSharePct.toFixed(1)}% · Spread {computed.spreadBps.toFixed(2)} bps
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.07] bg-[#080b12] px-3 py-2">
              <div className="text-[10px] text-emerald-300">Bid Wall Terbesar</div>
              <div className="text-sm font-bold text-emerald-300 font-mono mt-0.5">
                ${fmtPx(computed.bidWall.px)}
              </div>
              <div className="text-[10px] text-slate-400">
                {fmtCompactSize(computed.bidWall.val, coin, unit)}
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.07] bg-[#080b12] px-3 py-2">
              <div className="text-[10px] text-rose-300">Ask Wall Terbesar</div>
              <div className="text-sm font-bold text-rose-300 font-mono mt-0.5">
                ${fmtPx(computed.askWall.px)}
              </div>
              <div className="text-[10px] text-slate-400">
                {fmtCompactSize(computed.askWall.val, coin, unit)}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <div className="h-2 w-full rounded-full overflow-hidden flex bg-white/[0.06]">
              <div
                className="bg-emerald-400 transition-all duration-300"
                style={{ width: `${computed.bidSharePct}%` }}
              />
              <div
                className="bg-rose-400 transition-all duration-300"
                style={{ width: `${computed.askSharePct}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] font-mono text-slate-400 tabular-nums">
              <span className="text-emerald-300">BID {computed.bidSharePct.toFixed(1)}%</span>
              <span>Mid: ${fmtPx(computed.midPx)}</span>
              <span className="text-rose-300">ASK {computed.askSharePct.toFixed(1)}%</span>
            </div>
          </div>
        </div>
      )}

      {/* Recharts Visualization */}
      <div className="h-[290px] w-full rounded-lg border border-white/[0.07] bg-[#080b12] p-2">
        {!computed ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-400">
            {loading
              ? `Menghubungkan stream l2Book ${coin}-PERP...`
              : `Menunggu snapshot volume order book ${coin}-PERP...`}
          </div>
        ) : chartType === 'distribution' ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={computed.points}
              margin={{ top: 12, right: 12, left: 4, bottom: 8 }}
              barCategoryGap="10%"
            >
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis
                dataKey="priceLabel"
                tick={{ fill: '#94a3b8', fontSize: 10 }}
                tickLine={false}
                axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <YAxis
                tickFormatter={v => fmtAxisTick(Number(v), unit)}
                tick={{ fill: '#94a3b8', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                width={54}
              />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as ChartPoint;
                  const levelVol = p.side === 'bid' ? p.bidVol : p.askVol;
                  const levelCum = p.side === 'bid' ? p.bidCum ?? 0 : p.askCum ?? 0;
                  return (
                    <div className="rounded-lg border border-white/[0.15] bg-[#060910]/95 px-3 py-2 text-[11px] shadow-xl tabular-nums space-y-1">
                      <div className="flex items-center justify-between gap-4">
                        <span
                          className={`font-bold ${
                            p.side === 'bid' ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {p.side === 'bid' ? 'BID (Beli)' : 'ASK (Jual)'}
                          {p.isWall ? ' · WALL' : ''}
                        </span>
                        <span className="font-mono font-bold text-white">${p.priceLabel}</span>
                      </div>
                      <div className="flex justify-between gap-4 text-slate-300">
                        <span>Volume Level</span>
                        <strong className="text-white">{fmtCompactSize(levelVol, coin, unit)}</strong>
                      </div>
                      <div className="flex justify-between gap-4 text-slate-400">
                        <span>Notional / Size</span>
                        <span>
                          {usd(p.notionalUsd)} ({p.sz.toFixed(4)} {coin})
                        </span>
                      </div>
                      <div className="flex justify-between gap-4 text-slate-400">
                        <span>Kumulatif</span>
                        <span className="text-slate-200">{fmtCompactSize(levelCum, coin, unit)}</span>
                      </div>
                      <div className="flex justify-between gap-4 text-slate-500">
                        <span>Order / Jarak Mid</span>
                        <span>
                          {p.orders} order · {p.distPct >= 0 ? '+' : ''}
                          {p.distPct.toFixed(3)}%
                        </span>
                      </div>
                    </div>
                  );
                }}
              />
              {computed.midBoundaryLabel && (
                <ReferenceLine
                  x={computed.midBoundaryLabel}
                  stroke="#f5c451"
                  strokeDasharray="4 3"
                  strokeOpacity={0.7}
                />
              )}
              <Bar dataKey="bidVol" name="Bid" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                {computed.points.map((entry, idx) => (
                  <Cell
                    key={`bid-${idx}`}
                    fill={entry.isWall ? '#34d399' : '#10b981'}
                    fillOpacity={entry.isWall ? 1 : 0.72}
                  />
                ))}
              </Bar>
              <Bar dataKey="askVol" name="Ask" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                {computed.points.map((entry, idx) => (
                  <Cell
                    key={`ask-${idx}`}
                    fill={entry.isWall ? '#fb7185' : '#f43f5e'}
                    fillOpacity={entry.isWall ? 1 : 0.72}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={computed.points}
              margin={{ top: 12, right: 12, left: 4, bottom: 8 }}
            >
              <defs>
                <linearGradient id="obBidGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.45} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0.04} />
                </linearGradient>
                <linearGradient id="obAskGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.45} />
                  <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.04} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis
                dataKey="priceLabel"
                tick={{ fill: '#94a3b8', fontSize: 10 }}
                tickLine={false}
                axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <YAxis
                tickFormatter={v => fmtAxisTick(Number(v), unit)}
                tick={{ fill: '#94a3b8', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                width={54}
              />
              <Tooltip
                cursor={{ stroke: 'rgba(255,255,255,0.2)', strokeDasharray: '3 3' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as ChartPoint;
                  const levelCum = p.side === 'bid' ? p.bidCum ?? 0 : p.askCum ?? 0;
                  return (
                    <div className="rounded-lg border border-white/[0.15] bg-[#060910]/95 px-3 py-2 text-[11px] shadow-xl tabular-nums space-y-1">
                      <div className="flex items-center justify-between gap-4">
                        <span
                          className={`font-bold ${
                            p.side === 'bid' ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {p.side === 'bid' ? 'Kedalaman BID' : 'Kedalaman ASK'}
                        </span>
                        <span className="font-mono font-bold text-white">${p.priceLabel}</span>
                      </div>
                      <div className="flex justify-between gap-4 text-slate-300">
                        <span>Total Kumulatif</span>
                        <strong className="text-white">{fmtCompactSize(levelCum, coin, unit)}</strong>
                      </div>
                      <div className="flex justify-between gap-4 text-slate-400">
                        <span>Volume Level Ini</span>
                        <span>{usd(p.notionalUsd)} ({p.orders} order)</span>
                      </div>
                      <div className="flex justify-between gap-4 text-slate-500">
                        <span>Jarak dari Mid</span>
                        <span>
                          {p.distPct >= 0 ? '+' : ''}
                          {p.distPct.toFixed(3)}%
                        </span>
                      </div>
                    </div>
                  );
                }}
              />
              {computed.midBoundaryLabel && (
                <ReferenceLine
                  x={computed.midBoundaryLabel}
                  stroke="#f5c451"
                  strokeDasharray="4 3"
                  strokeOpacity={0.7}
                />
              )}
              <Area
                type="stepAfter"
                dataKey="bidCum"
                stroke="#10b981"
                strokeWidth={2}
                fill="url(#obBidGrad)"
                connectNulls={false}
                isAnimationActive={false}
              />
              <Area
                type="stepBefore"
                dataKey="askCum"
                stroke="#f43f5e"
                strokeWidth={2}
                fill="url(#obAskGrad)"
                connectNulls={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
