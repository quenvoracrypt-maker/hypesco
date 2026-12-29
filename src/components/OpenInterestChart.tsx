import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type Time,
} from 'lightweight-charts';
import { Activity, Layers, ShieldAlert } from 'lucide-react';
import {
  connectHyperliquidWS,
  fmtPx,
  getAllDexWallets,
  getCandles,
  getFundingHistory,
  getLeaderboard,
  pc,
  short,
  usd,
  type Market,
  type PerpDex,
  type TradeItem,
} from '../api';

interface OpenInterestChartProps {
  coin: string;
  market?: Market;
  markets?: Market[];
  dexs?: PerpDex[];
  trades: TradeItem[];
  midPrice: number;
  onInspectWallet?: (addr: string) => void;
}

interface LiveOiTick {
  timeSec: number;
  oiUsd: number;
  oiContracts: number;
  fundingApr: number;
  sweepBuyUsd: number;
  sweepSellUsd: number;
}

interface WhaleLiqLevel {
  address: string;
  displayName: string | null;
  side: 'LONG' | 'SHORT';
  notionalUsd: number;
  liqPx: number;
  distPct: number;
}

export function OpenInterestChart({
  coin,
  market,
  dexs = [],
  trades,
  midPrice,
  onInspectWallet,
}: OpenInterestChartProps) {
  const [mode, setMode] = useState<'live' | 'history' | 'liq'>('live');
  const [oiTicks, setOiTicks] = useState<LiveOiTick[]>([]);
  const [liveCtx, setLiveCtx] = useState<{
    oiContracts: number;
    oiUsd: number;
    funding1h: number;
    fundingApr: number;
    premiumPct: number;
    dayVolUsd: number;
  } | null>(null);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');

  // 7d Historical Funding + Volume (Leverage Cycle)
  const [histData, setHistData] = useState<
    Array<{ timeSec: number; fundingApr: number; premiumPct: number; volumeUsd: number }>
  >([]);
  const [histLoading, setHistLoading] = useState(false);

  // On-Chain Whale Liquidation Clusters (scanned on demand or on tab switch)
  const [liqLevels, setLiqLevels] = useState<WhaleLiqLevel[]>([]);
  const [liqLoading, setLiqLoading] = useState(false);
  const [liqScannedCoin, setLiqScannedCoin] = useState<string>('');

  const liveChartEl = useRef<HTMLDivElement>(null);
  const histChartEl = useRef<HTMLDivElement>(null);
  const sweepWindowRef = useRef<{ buyUsd: number; sellUsd: number }>({ buyUsd: 0, sellUsd: 0 });
  const seenTidsRef = useRef<Set<number>>(new Set());

  // Reset per-coin live stream buffers on coin switch
  useEffect(() => {
    setOiTicks([]);
    setLiveCtx(null);
    sweepWindowRef.current = { buyUsd: 0, sellUsd: 0 };
    seenTidsRef.current.clear();
  }, [coin]);

  // Seed initial OI point from current live market snapshot
  useEffect(() => {
    if (!market || market.oi <= 0) return;
    setOiTicks(prev => {
      if (prev.length > 0) return prev;
      const nowSec = Math.floor(Date.now() / 1000);
      const contracts = market.px > 0 ? market.oi / market.px : 0;
      return [
        {
          timeSec: nowSec,
          oiUsd: market.oi,
          oiContracts: contracts,
          fundingApr: market.fundingApr,
          sweepBuyUsd: 0,
          sweepSellUsd: 0,
        },
      ];
    });
  }, [market?.coin, market?.oi, market?.px, market?.fundingApr]);

  // Accumulate large aggressive sweep/liquidation-style prints from live WS trades (>= $10K prints)
  useEffect(() => {
    for (const tr of trades) {
      if (seenTidsRef.current.has(tr.tid)) continue;
      seenTidsRef.current.add(tr.tid);
      if (seenTidsRef.current.size > 400) {
        const first = seenTidsRef.current.values().next().value;
        if (first !== undefined) seenTidsRef.current.delete(first);
      }
      const ntl = +tr.px * +tr.sz;
      if (!Number.isFinite(ntl) || ntl < 5000) continue;
      if (tr.side === 'B') sweepWindowRef.current.buyUsd += ntl;
      else sweepWindowRef.current.sellUsd += ntl;
    }
  }, [trades]);

  const midPriceRef = useRef(midPrice);
  midPriceRef.current = midPrice;

  // Live Hyperliquid WebSocket activeAssetCtx subscription for real-time OI + funding ticks
  useEffect(() => {
    const disconnect = connectHyperliquidWS(
      [{ type: 'activeAssetCtx', coin }],
      (channel, data) => {
        if (channel !== 'activeAssetCtx' || !data?.ctx) return;
        const c = data.ctx;
        const px = +(c.markPx || c.oraclePx || midPriceRef.current || 0);
        const oiContracts = +(c.openInterest || 0);
        const oiUsd = oiContracts * px;
        const funding1h = +(c.funding || 0) * 100;
        const fundingApr = funding1h * 24 * 365;
        const premiumPct = +(c.premium || 0) * 100;
        const dayVolUsd = +(c.dayNtlVlm || 0);

        setLiveCtx({ oiContracts, oiUsd, funding1h, fundingApr, premiumPct, dayVolUsd });

        const nowSec = Math.floor(Date.now() / 1000);
        const buySweep = sweepWindowRef.current.buyUsd;
        const sellSweep = sweepWindowRef.current.sellUsd;
        sweepWindowRef.current = { buyUsd: 0, sellUsd: 0 };

        setOiTicks(prev => {
          const last = prev[prev.length - 1];
          if (last && last.timeSec === nowSec) {
            const updated = [...prev];
            updated[updated.length - 1] = {
              timeSec: nowSec,
              oiUsd,
              oiContracts,
              fundingApr,
              sweepBuyUsd: last.sweepBuyUsd + buySweep,
              sweepSellUsd: last.sweepSellUsd + sellSweep,
            };
            return updated;
          }
          const next = [
            ...prev,
            {
              timeSec: nowSec,
              oiUsd,
              oiContracts,
              fundingApr,
              sweepBuyUsd: buySweep,
              sweepSellUsd: sellSweep,
            },
          ];
          return next.length > 180 ? next.slice(next.length - 180) : next;
        });
      },
      setWsStatus
    );

    return () => disconnect();
  }, [coin]);

  // Fetch 7-day hourly Funding + Contract Volume for Leverage Cycle chart
  useEffect(() => {
    if (mode !== 'history') return;
    let active = true;
    setHistLoading(true);
    Promise.all([getFundingHistory(coin, 7), getCandles(coin, '1h', 7)])
      .then(([funding, candles]) => {
        if (!active) return;
        const candleVolByHour = new Map<number, number>();
        for (const c of candles || []) {
          const hr = Math.floor(c.t / 3600000) * 3600;
          candleVolByHour.set(hr, +c.v * +c.c);
        }
        const byHr = new Map<
          number,
          { timeSec: number; fundingApr: number; premiumPct: number; volumeUsd: number }
        >();
        for (const f of funding || []) {
          const hr = Math.floor(f.time / 3600000) * 3600;
          byHr.set(hr, {
            timeSec: hr,
            fundingApr: +f.fundingRate * 100 * 24 * 365,
            premiumPct: +f.premium * 100,
            volumeUsd: candleVolByHour.get(hr) || 0,
          });
        }
        setHistData(Array.from(byHr.values()).sort((a, b) => a.timeSec - b.timeSec));
      })
      .catch(() => {
        if (active) setHistData([]);
      })
      .finally(() => {
        if (active) setHistLoading(false);
      });

    return () => {
      active = false;
    };
  }, [coin, mode]);

  // Scan top Hyperliquid Leaderboard whales for real on-chain Liquidation Prices on this coin
  const scanWhaleLiquidations = async () => {
    setLiqLoading(true);
    try {
      const lb = await getLeaderboard();
      const top = (lb || []).filter((r: any) => +r.accountValue >= 250000).slice(0, 14);
      const results = await Promise.allSettled(
        top.map(async (r: any) => {
          const wallets = await getAllDexWallets(r.ethAddress, dexs);
          const found: WhaleLiqLevel[] = [];
          for (const w of wallets) {
            for (const p of w.positions) {
              if (p.coin !== coin || !p.liquidationPx) continue;
              const liqPx = +p.liquidationPx;
              if (!Number.isFinite(liqPx) || liqPx <= 0) continue;
              const szi = +p.szi;
              const distPct = midPrice > 0 ? ((liqPx - midPrice) / midPrice) * 100 : 0;
              found.push({
                address: r.ethAddress,
                displayName: r.displayName || null,
                side: szi > 0 ? 'LONG' : 'SHORT',
                notionalUsd: Math.abs(+p.positionValue || szi * midPrice),
                liqPx,
                distPct,
              });
            }
          }
          return found;
        })
      );

      const all: WhaleLiqLevel[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled') all.push(...r.value);
      }
      setLiqLevels(all.sort((a, b) => Math.abs(a.distPct) - Math.abs(b.distPct)));
      setLiqScannedCoin(coin);
    } finally {
      setLiqLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'liq' && liqScannedCoin !== coin && !liqLoading) {
      scanWhaleLiquidations();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, coin]);

  // Render Live OI & Sweep/Liquidation Pressure Chart (Lightweight Charts)
  useEffect(() => {
    if (mode !== 'live') return;
    const container = liveChartEl.current;
    if (!container || oiTicks.length === 0) return;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: 195,
      layout: {
        background: { type: ColorType.Solid, color: '#07090d' },
        textColor: '#94a3b8',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(255,255,255,0.04)' },
        horzLines: { color: 'rgba(255,255,255,0.04)' },
      },
      rightPriceScale: {
        borderColor: 'rgba(255,255,255,0.08)',
        scaleMargins: { top: 0.1, bottom: 0.28 },
      },
      timeScale: {
        timeVisible: true,
        secondsVisible: true,
        borderColor: 'rgba(255,255,255,0.08)',
      },
    });

    const oiSeries = chart.addSeries(AreaSeries, {
      lineColor: '#38bdf8',
      lineWidth: 2,
      topColor: 'rgba(56, 189, 248, 0.24)',
      bottomColor: 'rgba(56, 189, 248, 0.0)',
      priceFormat: { type: 'custom', formatter: (v: number) => usd(v) },
    });

    const sweepSeries = chart.addSeries(HistogramSeries, {
      priceScaleId: 'sweep',
      priceFormat: { type: 'custom', formatter: (v: number) => usd(v) },
    });
    chart.priceScale('sweep').applyOptions({
      scaleMargins: { top: 0.72, bottom: 0 },
    });

    oiSeries.setData(oiTicks.map(t => ({ time: t.timeSec as Time, value: t.oiUsd })));
    sweepSeries.setData(
      oiTicks.map(t => {
        const net = t.sweepBuyUsd - t.sweepSellUsd;
        const tot = t.sweepBuyUsd + t.sweepSellUsd;
        return {
          time: t.timeSec as Time,
          value: tot,
          color: net >= 0 ? 'rgba(52, 211, 153, 0.75)' : 'rgba(251, 113, 133, 0.75)',
        };
      })
    );
    chart.timeScale().fitContent();

    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          chart.applyOptions({ width: entry.contentRect.width });
        }
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [mode, oiTicks]);

  // Render 7d Funding APR + Hourly Leverage Volume Chart
  useEffect(() => {
    if (mode !== 'history') return;
    const container = histChartEl.current;
    if (!container || histData.length === 0) return;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: 195,
      layout: {
        background: { type: ColorType.Solid, color: '#07090d' },
        textColor: '#94a3b8',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(255,255,255,0.04)' },
        horzLines: { color: 'rgba(255,255,255,0.04)' },
      },
      rightPriceScale: {
        borderColor: 'rgba(255,255,255,0.08)',
        scaleMargins: { top: 0.12, bottom: 0.28 },
      },
      timeScale: {
        timeVisible: true,
        borderColor: 'rgba(255,255,255,0.08)',
      },
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceScaleId: 'vol',
      priceFormat: { type: 'custom', formatter: (v: number) => usd(v) },
    });
    chart.priceScale('vol').applyOptions({
      scaleMargins: { top: 0.72, bottom: 0 },
    });

    const fundSeries = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 2,
      priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(1)}%` },
    });

    volSeries.setData(
      histData.map(d => ({
        time: d.timeSec as Time,
        value: d.volumeUsd,
        color: d.fundingApr >= 0 ? 'rgba(16, 185, 129, 0.45)' : 'rgba(244, 63, 94, 0.45)',
      }))
    );
    fundSeries.setData(histData.map(d => ({ time: d.timeSec as Time, value: d.fundingApr })));
    chart.timeScale().fitContent();

    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          chart.applyOptions({ width: entry.contentRect.width });
        }
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [mode, histData]);

  const currentOiUsd = liveCtx?.oiUsd ?? market?.oi ?? 0;
  const currentOiContracts =
    liveCtx?.oiContracts ?? (market && market.px > 0 ? market.oi / market.px : 0);
  const currentFundingApr = liveCtx?.fundingApr ?? market?.fundingApr ?? 0;
  const currentDayVol = liveCtx?.dayVolUsd ?? market?.vol ?? 0;
  const volOiRatio = currentOiUsd > 0 ? currentDayVol / currentOiUsd : 0;

  const sessionStats = useMemo(() => {
    const firstOi = oiTicks[0]?.oiUsd || currentOiUsd;
    const deltaOiUsd = currentOiUsd - firstOi;
    const deltaOiPct = firstOi > 0 ? (deltaOiUsd / firstOi) * 100 : 0;
    let totalBuySweep = 0;
    let totalSellSweep = 0;
    for (const t of oiTicks) {
      totalBuySweep += t.sweepBuyUsd;
      totalSellSweep += t.sweepSellUsd;
    }

    let regime = 'Balanced Positioning';
    if (deltaOiUsd > 0 && currentFundingApr > 5) regime = 'Long Leverage Buildup';
    else if (deltaOiUsd > 0 && currentFundingApr < -5) regime = 'Short Leverage Buildup';
    else if (deltaOiUsd < 0 && totalSellSweep > totalBuySweep) regime = 'Long Deleveraging / Flush';
    else if (deltaOiUsd < 0 && totalBuySweep > totalSellSweep) regime = 'Short Covering / Squeeze';

    return { deltaOiUsd, deltaOiPct, totalBuySweep, totalSellSweep, regime };
  }, [oiTicks, currentOiUsd, currentFundingApr]);

  return (
    <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
            <Activity size={13} className="text-sky-400" />
            <span>Open Interest &amp; Leverage Buildup</span>
          </span>
          <span className="text-[11px] text-slate-400 tabular">
            {wsStatus === 'live' ? `activeAssetCtx Live (${oiTicks.length} ticks)` : 'Connecting stream…'}
          </span>
          <span className="text-[11px] font-medium text-sky-300">{sessionStats.regime}</span>
        </div>

        <div className="inline-flex rounded-md bg-white/[0.03] border border-white/[0.06] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setMode('live')}
            className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap ${
              mode === 'live' ? 'bg-sky-400/15 text-sky-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Live OI &amp; Sweeps
          </button>
          <button
            type="button"
            onClick={() => setMode('history')}
            className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap ${
              mode === 'history' ? 'bg-amber-400/15 text-amber-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            7d Funding &amp; Vol
          </button>
          <button
            type="button"
            onClick={() => setMode('liq')}
            className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap ${
              mode === 'liq' ? 'bg-rose-400/15 text-rose-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Whale Liq Levels
          </button>
        </div>
      </div>

      {/* Live OI & Leverage Telemetry Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular">
        <div className="rounded-lg bg-white/[0.025] border border-white/[0.07] px-3 py-2">
          <div className="text-[11px] text-slate-400">Open Interest</div>
          <div className="text-sm font-semibold text-white mt-0.5">{usd(currentOiUsd)}</div>
          <div className="text-[11px] text-slate-500">
            {currentOiContracts.toLocaleString('en-US', { maximumFractionDigits: 1 })} contracts
          </div>
        </div>

        <div className="rounded-lg bg-white/[0.025] border border-white/[0.07] px-3 py-2">
          <div className="text-[11px] text-slate-400">Session Δ OI</div>
          <div className={`text-sm font-semibold mt-0.5 ${pc(sessionStats.deltaOiUsd)}`}>
            {sessionStats.deltaOiUsd >= 0 ? '+' : ''}{usd(sessionStats.deltaOiUsd)}
          </div>
          <div className="text-[11px] text-slate-500">
            {sessionStats.deltaOiPct >= 0 ? '+' : ''}{sessionStats.deltaOiPct.toFixed(3)}% since open
          </div>
        </div>

        <div className="rounded-lg bg-white/[0.025] border border-white/[0.07] px-3 py-2">
          <div className="text-[11px] text-slate-400">Aggressive Sweeps (≥$5K)</div>
          <div className="text-sm font-semibold text-white mt-0.5">
            <span className="text-emerald-400">{usd(sessionStats.totalBuySweep)}</span>
            <span className="text-slate-600 mx-1">/</span>
            <span className="text-rose-400">{usd(sessionStats.totalSellSweep)}</span>
          </div>
          <div className="text-[11px] text-slate-500">Buy squeezes vs Sell flushes</div>
        </div>

        <div className="rounded-lg bg-white/[0.025] border border-white/[0.07] px-3 py-2">
          <div className="text-[11px] text-slate-400">Vol/OI &amp; Funding APR</div>
          <div className={`text-sm font-semibold mt-0.5 ${pc(currentFundingApr)}`}>
            {currentFundingApr >= 0 ? '+' : ''}{currentFundingApr.toFixed(1)}% APR
          </div>
          <div className="text-[11px] text-slate-500">Turnover {volOiRatio.toFixed(2)}x · 24h {usd(currentDayVol)}</div>
        </div>
      </div>

      {/* Chart Area */}
      {mode === 'live' ? (
        <div className="rounded-lg border border-white/[0.08] bg-[#07090d] p-2">
          {oiTicks.length === 0 ? (
            <div className="h-[195px] flex items-center justify-center text-xs text-slate-500">
              Waiting for live Hyperliquid activeAssetCtx OI stream…
            </div>
          ) : (
            <div ref={liveChartEl} className="w-full h-[195px]" />
          )}
        </div>
      ) : mode === 'history' ? (
        <div className="rounded-lg border border-white/[0.08] bg-[#07090d] p-2">
          {histLoading ? (
            <div className="h-[195px] flex items-center justify-center text-xs text-slate-500">
              Loading 7d hourly Hyperliquid funding &amp; leverage volume…
            </div>
          ) : histData.length === 0 ? (
            <div className="h-[195px] flex items-center justify-center text-xs text-slate-500">
              No 7-day funding history returned for {coin}.
            </div>
          ) : (
            <div ref={histChartEl} className="w-full h-[195px]" />
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-white/[0.08] bg-[#07090d] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <ShieldAlert size={13} className="text-rose-400" />
              <span>On-Chain Top Whale Liquidation Clusters ({coin})</span>
            </span>
            <button
              type="button"
              onClick={scanWhaleLiquidations}
              disabled={liqLoading}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-white/[0.08] text-[11px] text-slate-300 hover:bg-white/[0.05] disabled:opacity-50"
            >
              <Layers size={11} />
              <span>{liqLoading ? 'Scanning L1 Wallets…' : 'Rescan Whale Liqs'}</span>
            </button>
          </div>

          {liqLoading && liqLevels.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Querying live clearinghouseState across top leaderboard whales for {coin}…
            </div>
          ) : liqLevels.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No top-14 leaderboard whales currently hold an exposed liquidation price on {coin}.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-48">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-white/[0.06]">
                    <th>Whale</th>
                    <th>Side</th>
                    <th className="text-right">Notional</th>
                    <th className="text-right">Liq Price</th>
                    <th className="text-right">Dist from Mid</th>
                  </tr>
                </thead>
                <tbody>
                  {liqLevels.map((l, idx) => (
                    <tr key={`${l.address}-${idx}`} className="hover:bg-white/[0.03]">
                      <td>
                        {onInspectWallet ? (
                          <button
                            type="button"
                            onClick={() => onInspectWallet(l.address)}
                            className="text-xs text-slate-200 hover:text-emerald-300 underline decoration-white/15 underline-offset-2"
                          >
                            {l.displayName || short(l.address)}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-200">{l.displayName || short(l.address)}</span>
                        )}
                      </td>
                      <td className={`text-xs font-semibold ${l.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {l.side}
                      </td>
                      <td className="text-right tabular text-xs text-slate-200">{usd(l.notionalUsd)}</td>
                      <td className="text-right tabular text-xs font-semibold text-amber-300">{fmtPx(l.liqPx)}</td>
                      <td className={`text-right tabular text-xs ${l.distPct >= 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                        {l.distPct >= 0 ? '+' : ''}{l.distPct.toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
