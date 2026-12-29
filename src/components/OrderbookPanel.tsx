import { useMemo, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import {
  fmtPx,
  pc,
  short,
  tradeUrl,
  usd,
  type L2BookData,
  type TradeItem,
} from '../api';
import type { OrderflowSnapshot } from '../indicators';

interface OrderbookPanelProps {
  coin: string;
  displayCoin: string;
  book: L2BookData | null;
  trades: TradeItem[];
  orderflow: OrderflowSnapshot;
  nSigFigs: number;
  onChangeSigFigs: (sig: number) => void;
  wsStatus: 'connecting' | 'live' | 'reconnecting';
  midPrice: number;
  spreadAbs: number;
  spreadBps: number;
  onPickPrice: (px: number) => void;
  onInspectWallet: (addr: string) => void;
  onInspectTx?: (hash: string) => void;
}

export function OrderbookPanel({
  coin,
  displayCoin,
  book,
  trades,
  orderflow,
  nSigFigs,
  onChangeSigFigs,
  wsStatus,
  midPrice,
  spreadAbs,
  spreadBps,
  onPickPrice,
  onInspectWallet,
  onInspectTx,
}: OrderbookPanelProps) {
  const [unit, setUnit] = useState<'coin' | 'usd'>('coin');

  const rawBids = book?.levels?.[0] || [];
  const rawAsks = book?.levels?.[1] || [];

  // 11 ask levels sorted high -> low so lowest ask sits directly on top of the spread bar
  const asksWithTotal = useMemo(() => {
    const slice = rawAsks.slice(0, 11);
    let cumCoin = 0;
    let cumUsd = 0;
    const enriched = slice.map(lvl => {
      const px = +lvl.px;
      const sz = +lvl.sz;
      const ntl = px * sz;
      cumCoin += sz;
      cumUsd += ntl;
      return { px, sz, ntl, cumCoin, cumUsd, n: lvl.n };
    });
    return enriched.reverse();
  }, [rawAsks]);

  // 11 bid levels sorted high -> low directly below the spread bar
  const bidsWithTotal = useMemo(() => {
    const slice = rawBids.slice(0, 11);
    let cumCoin = 0;
    let cumUsd = 0;
    return slice.map(lvl => {
      const px = +lvl.px;
      const sz = +lvl.sz;
      const ntl = px * sz;
      cumCoin += sz;
      cumUsd += ntl;
      return { px, sz, ntl, cumCoin, cumUsd, n: lvl.n };
    });
  }, [rawBids]);

  const maxCum = useMemo(() => {
    const maxAsk = asksWithTotal.length
      ? unit === 'usd'
        ? asksWithTotal[0].cumUsd
        : asksWithTotal[0].cumCoin
      : 0;
    const maxBid = bidsWithTotal.length
      ? unit === 'usd'
        ? bidsWithTotal[bidsWithTotal.length - 1].cumUsd
        : bidsWithTotal[bidsWithTotal.length - 1].cumCoin
      : 0;
    return Math.max(maxAsk, maxBid, 0.0001);
  }, [asksWithTotal, bidsWithTotal, unit]);

  const bidSharePct =
    orderflow.bidUsd + orderflow.askUsd > 0
      ? (orderflow.bidUsd / (orderflow.bidUsd + orderflow.askUsd)) * 100
      : 50;

  const fmtSz = (sz: number) => {
    if (sz >= 10000) return `${(sz / 1000).toFixed(1)}K`;
    if (sz >= 100) return sz.toFixed(1);
    if (sz >= 10) return sz.toFixed(2);
    return sz.toFixed(3);
  };

  return (
    <div className="flex flex-col min-w-0 w-full overflow-hidden">
      {/* Live Orderflow Imbalance Strip */}
      <div className="px-3 py-2.5 border-b border-white/[0.08] space-y-2 min-w-0">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-slate-400">Book Imbalance (Top 12)</span>
          <span className={`tabular font-semibold ${pc(orderflow.imbalancePct)}`}>
            {orderflow.imbalancePct >= 0 ? '+' : ''}{orderflow.imbalancePct.toFixed(1)}%
          </span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-rose-500/35 overflow-hidden flex">
          <div
            className="h-full bg-emerald-400 transition-all duration-150"
            style={{ width: `${bidSharePct}%` }}
          />
        </div>
        <div className="flex justify-between text-[11px] text-slate-400 tabular">
          <span>Bid {usd(orderflow.bidUsd)}</span>
          <span>Ask {usd(orderflow.askUsd)}</span>
        </div>
      </div>

      {/* Orderbook Header & Hyperliquid Controls */}
      <div className="px-3 py-2 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-1.5 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs font-semibold text-white">Orderbook</span>
          <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                wsStatus === 'live' ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            <span>{wsStatus === 'live' ? 'Live' : 'Sync'}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Native Hyperliquid nSigFigs Grouping */}
          <select
            value={nSigFigs}
            onChange={e => onChangeSigFigs(+e.target.value)}
            title="Price grouping precision (Hyperliquid nSigFigs)"
            className="px-1.5 py-0.5 rounded text-[11px] bg-[#07090d] border border-white/[0.08] text-slate-300 tabular focus:outline-none focus:border-emerald-400/50"
          >
            <option value={5}>5 sig</option>
            <option value={4}>4 sig</option>
            <option value={3}>3 sig</option>
            <option value={2}>2 sig</option>
          </select>

          {/* Unit Toggle: Coin vs USD */}
          <div className="inline-flex rounded bg-white/[0.03] border border-white/[0.06] p-0.5 text-[10px]">
            <button
              onClick={() => setUnit('coin')}
              className={`px-1.5 py-0.5 rounded font-medium transition-colors max-w-[54px] truncate ${
                unit === 'coin' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {displayCoin}
            </button>
            <button
              onClick={() => setUnit('usd')}
              className={`px-1.5 py-0.5 rounded font-medium transition-colors ${
                unit === 'usd' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              USD
            </button>
          </div>
        </div>
      </div>

      {/* Gap-Free Stacked Orderbook */}
      <div className="px-2.5 py-2 border-b border-white/[0.08] min-w-0">
        <div className="grid grid-cols-[minmax(0,1.05fr)_minmax(0,0.9fr)_minmax(0,1fr)] gap-1 text-[11px] text-slate-500 px-1 pb-1">
          <span className="truncate">Price</span>
          <span className="text-right truncate">Size ({unit === 'usd' ? '$' : displayCoin})</span>
          <span className="text-right truncate">Total</span>
        </div>

        {/* Asks flush directly above spread */}
        <div className="space-y-px">
          {asksWithTotal.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">Syncing live asks…</div>
          ) : (
            asksWithTotal.map((row, idx) => {
              const cumVal = unit === 'usd' ? row.cumUsd : row.cumCoin;
              const pct = Math.min(100, (cumVal / maxCum) * 100);
              return (
                <button
                  key={`a-${idx}`}
                  type="button"
                  onClick={() => onPickPrice(row.px)}
                  className="w-full relative grid grid-cols-[minmax(0,1.05fr)_minmax(0,0.9fr)_minmax(0,1fr)] gap-1 items-center py-[3px] px-1 text-xs rounded-sm overflow-hidden tabular hover:bg-white/[0.04] transition-colors text-left"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-rose-500/14 pointer-events-none"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-rose-400 font-medium truncate">{fmtPx(row.px)}</span>
                  <span className="relative text-right text-slate-200 truncate">
                    {unit === 'usd' ? usd(row.ntl) : fmtSz(row.sz)}
                  </span>
                  <span className="relative text-right text-slate-400 truncate">
                    {unit === 'usd' ? usd(row.cumUsd) : fmtSz(row.cumCoin)}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Compact Tight Spread Strip (Zero Dead Space) */}
        <div className="my-1 py-1.5 px-2 rounded bg-white/[0.04] border border-white/[0.07] flex items-center justify-between gap-2 text-xs tabular min-w-0">
          <span className="font-semibold text-white whitespace-nowrap">
            {midPrice ? fmtPx(midPrice) : '—'}
          </span>
          <span className="text-[11px] text-slate-400 truncate">
            Spread {spreadAbs > 0 ? `$${spreadAbs >= 1 ? spreadAbs.toFixed(2) : spreadAbs.toPrecision(2)}` : '—'} · {spreadBps > 0 ? `${spreadBps.toFixed(1)} bps` : '—'}
          </span>
        </div>

        {/* Bids flush directly below spread */}
        <div className="space-y-px">
          {bidsWithTotal.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">Syncing live bids…</div>
          ) : (
            bidsWithTotal.map((row, idx) => {
              const cumVal = unit === 'usd' ? row.cumUsd : row.cumCoin;
              const pct = Math.min(100, (cumVal / maxCum) * 100);
              return (
                <button
                  key={`b-${idx}`}
                  type="button"
                  onClick={() => onPickPrice(row.px)}
                  className="w-full relative grid grid-cols-[minmax(0,1.05fr)_minmax(0,0.9fr)_minmax(0,1fr)] gap-1 items-center py-[3px] px-1 text-xs rounded-sm overflow-hidden tabular hover:bg-white/[0.04] transition-colors text-left"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-emerald-500/14 pointer-events-none"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-emerald-400 font-medium truncate">{fmtPx(row.px)}</span>
                  <span className="relative text-right text-slate-200 truncate">
                    {unit === 'usd' ? usd(row.ntl) : fmtSz(row.sz)}
                  </span>
                  <span className="relative text-right text-slate-400 truncate">
                    {unit === 'usd' ? usd(row.cumUsd) : fmtSz(row.cumCoin)}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Live Trades Tape Directly Below Book (Zero Dead Space) */}
      <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between">
        <span className="text-xs font-semibold text-white">Live Trades</span>
        <span className="text-[11px] tabular text-slate-400">
          Delta{' '}
          <strong className={pc(orderflow.netDeltaUsd)}>
            {orderflow.netDeltaUsd >= 0 ? '+' : ''}{usd(orderflow.netDeltaUsd)}
          </strong>
        </span>
      </div>

      <div className="px-2.5 py-2 max-h-[260px] overflow-y-auto">
        <div className="grid grid-cols-[1fr_auto_auto_auto] gap-2 text-[11px] text-slate-500 px-1 pb-1">
          <span>Price</span>
          <span className="text-right">Size</span>
          <span className="text-right">Value</span>
          <span className="text-right">Wallet</span>
        </div>
        {trades.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">Waiting for live trades…</div>
        ) : (
          <div className="space-y-0.5">
            {trades.slice(0, 18).map(tr => {
              const px = +tr.px;
              const sz = +tr.sz;
              const ntl = px * sz;
              const taker = tr.users?.[0] || tr.users?.[1];
              const isWhale = ntl >= 25000;
              return (
                <div
                  key={tr.tid}
                  className={`grid grid-cols-[1fr_auto_auto_auto] gap-2 items-center text-xs py-0.5 px-1 rounded tabular ${
                    isWhale ? 'bg-white/[0.04]' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onPickPrice(px)}
                    className={`text-left ${tr.side === 'B' ? 'text-emerald-400' : 'text-rose-400'}`}
                  >
                    {fmtPx(px)}
                  </button>
                  <span className="text-right text-slate-200">{fmtSz(sz)}</span>
                  <span className={`text-right ${isWhale ? 'text-amber-300 font-medium' : 'text-slate-400'}`}>
                    {usd(ntl)}
                  </span>
                  <span className="text-right inline-flex items-center justify-end gap-1.5">
                    {taker ? (
                      <button
                        type="button"
                        onClick={() => onInspectWallet(taker)}
                        className="text-slate-400 hover:text-emerald-300 underline decoration-white/15 underline-offset-2"
                        title={`Inspect wallet ${taker}`}
                      >
                        {short(taker)}
                      </button>
                    ) : (
                      <span className="text-slate-600">—</span>
                    )}
                    {tr.hash && onInspectTx && (
                      <button
                        type="button"
                        onClick={() => onInspectTx(tr.hash!)}
                        className="text-[10px] text-emerald-400/80 hover:text-emerald-300"
                        title={`Verify L1 Tx ${tr.hash}`}
                      >
                        Tx
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Direct Official Hyperliquid Trade Sync Footer */}
      <div className="px-3 py-2 border-t border-white/[0.06] flex items-center justify-between text-[11px]">
        <span className="text-slate-500">Hyperliquid L2 Orderbook</span>
        <a
          href={tradeUrl(coin)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-medium"
        >
          <span>Trade {coin}</span>
          <ArrowUpRight size={11} />
        </a>
      </div>
    </div>
  );
}
