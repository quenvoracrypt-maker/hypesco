import { useEffect, useMemo, useRef, useState } from 'react';
import { createChart, HistogramSeries, ColorType, type Time } from 'lightweight-charts';
import { ArrowUpRight } from 'lucide-react';
import {
  getFundingHistory,
  getPredictedFundings,
  pc,
  tradeUrl,
  usd,
  type Market,
  type PerpDex,
} from '../api';
import { usePoll } from '../hooks';
import { CrossDexArbitrage } from './CrossDexArbitrage';
import { FundingHeatmap } from './FundingHeatmap';

interface FundingAnalyticsProps {
  coin: string;
  markets: Market[];
  dexs: PerpDex[];
  onPickCoin: (coin: string) => void;
  onOpenTerminal?: (coin: string) => void;
}

export function FundingAnalytics({ coin, markets, dexs, onPickCoin, onOpenTerminal }: FundingAnalyticsProps) {
  const chartEl = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');

  const { data: history, loading: histLoading } = usePoll(
    () => getFundingHistory(coin, 7),
    60000,
    [coin]
  );

  const { data: predicted, loading: predLoading, error: predError } = usePoll(
    getPredictedFundings,
    30000,
    []
  );

  useEffect(() => {
    const container = chartEl.current;
    if (!container || !history?.length) return;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: 240,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#94a3b8',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255,255,255,0.04)' },
        horzLines: { color: 'rgba(255,255,255,0.04)' },
      },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.08)' },
      timeScale: { timeVisible: true, borderColor: 'rgba(255,255,255,0.08)' },
    });

    const series = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(4)}%` },
    });

    // Deduplicate timestamps cleanly in ascending order
    const byTime = new Map<number, number>();
    for (const item of history) {
      byTime.set(Math.floor(item.time / 1000), +item.fundingRate * 100);
    }
    const points = Array.from(byTime.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([t, val]) => ({
        time: t as Time,
        value: val,
        color: val >= 0 ? '#34d399' : '#fb7185',
      }));

    series.setData(points);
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
  }, [history]);

  const fundingSummary = useMemo(() => {
    if (!history?.length) return null;
    const rates = history.map(h => +h.fundingRate * 100);
    const avg = rates.reduce((a, b) => a + b, 0) / rates.length;
    const latest = rates[rates.length - 1];
    const min = Math.min(...rates);
    const max = Math.max(...rates);
    return { avg, avgApr: avg * 24 * 365, latest, min, max };
  }, [history]);

  const topExtremes = useMemo(() => {
    return [...markets]
      .filter(m => m.oi > 100000)
      .sort((a, b) => Math.abs(b.fundingApr) - Math.abs(a.fundingApr))
      .slice(0, 14);
  }, [markets]);

  const filteredPredicted = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (predicted || [])
      .filter(r => !q || r.coin.toLowerCase().includes(q))
      .slice(0, 40);
  }, [predicted, search]);

  return (
    <div className="space-y-4">
      <FundingHeatmap
        markets={markets}
        dexs={dexs}
        selectedCoin={coin}
        onPickCoin={onPickCoin}
        onOpenTerminal={onOpenTerminal}
      />

      <CrossDexArbitrage
        markets={markets}
        dexs={dexs}
        onPickCoin={onPickCoin}
        onOpenTerminal={onOpenTerminal}
      />

      {/* 7-Day Historical Funding Chart for Selected Market */}
      <div className="surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
          <div>
            <h3 className="text-base font-semibold text-white">
              {coin} 7-Day Hourly Funding History
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Positive funding means longs pay shorts · Negative means shorts pay longs
            </p>
          </div>
          {fundingSummary && (
            <div className="flex flex-wrap items-center gap-6 text-xs">
              <div>
                <span className="text-slate-400">7d Avg 1h</span>
                <div className={`text-sm font-semibold tabular ${pc(fundingSummary.avg)}`}>
                  {fundingSummary.avg >= 0 ? '+' : ''}{fundingSummary.avg.toFixed(4)}%
                </div>
              </div>
              <div>
                <span className="text-slate-400">7d Avg APR</span>
                <div className={`text-sm font-semibold tabular ${pc(fundingSummary.avgApr)}`}>
                  {fundingSummary.avgApr >= 0 ? '+' : ''}{fundingSummary.avgApr.toFixed(1)}%
                </div>
              </div>
              <div>
                <span className="text-slate-400">Range (1h)</span>
                <div className="text-sm tabular text-slate-200">
                  {fundingSummary.min.toFixed(4)}% to {fundingSummary.max.toFixed(4)}%
                </div>
              </div>
            </div>
          )}
        </div>

        {histLoading && !history?.length ? (
          <div className="h-[240px] flex items-center justify-center text-xs text-slate-500">
            Loading historical funding data…
          </div>
        ) : !history?.length ? (
          <div className="h-[240px] flex items-center justify-center text-xs text-slate-500">
            No funding history available for {coin}.
          </div>
        ) : (
          <div ref={chartEl} className="w-full h-[240px]" />
        )}
      </div>

      {/* Split Grid: Cross-Venue Arbitrage vs All-DEX Funding Extremes */}
      <div className="grid xl:grid-cols-2 gap-4">
        {/* Cross-Venue Predicted Funding Arbitrage */}
        <div className="surface overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Cross-Venue Funding Arbitrage</h3>
              <p className="text-xs text-slate-400">
                Predicted APR: Hyperliquid (1h) vs Binance & Bybit
              </p>
            </div>
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Filter ticker…"
              className="px-3 py-1.5 w-40 rounded-lg text-xs bg-white/[0.03] border border-white/[0.08] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
            />
          </div>

          {predError && <p className="px-4 py-3 text-xs text-rose-400">{predError}</p>}

          <div className="overflow-x-auto max-h-[440px]">
            <table className="w-full">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th>Coin</th>
                  <th className="text-right">HL APR</th>
                  <th className="text-right">Binance APR</th>
                  <th className="text-right">Bybit APR</th>
                  <th className="text-right">Max Spread</th>
                  <th className="text-right">Trade</th>
                </tr>
              </thead>
              <tbody>
                {predLoading && !filteredPredicted.length ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Loading cross-venue rates…
                    </td>
                  </tr>
                ) : (
                  filteredPredicted.map(row => (
                    <tr
                      key={row.coin}
                      onClick={() => onPickCoin(row.coin)}
                      className="hover:bg-white/[0.03] cursor-pointer"
                    >
                      <td className="font-semibold text-white">{row.coin}</td>
                      <td className={`text-right tabular ${row.hlApr !== null ? pc(row.hlApr) : 'text-slate-500'}`}>
                        {row.hlApr !== null ? `${row.hlApr.toFixed(1)}%` : '—'}
                      </td>
                      <td className={`text-right tabular ${row.binApr !== null ? pc(row.binApr) : 'text-slate-500'}`}>
                        {row.binApr !== null ? `${row.binApr.toFixed(1)}%` : '—'}
                      </td>
                      <td className={`text-right tabular ${row.bybitApr !== null ? pc(row.bybitApr) : 'text-slate-500'}`}>
                        {row.bybitApr !== null ? `${row.bybitApr.toFixed(1)}%` : '—'}
                      </td>
                      <td className="text-right tabular font-medium text-amber-300">
                        {row.bestSpreadApr.toFixed(1)}%
                      </td>
                      <td className="text-right" onClick={e => e.stopPropagation()}>
                        <a
                          href={tradeUrl(row.coin)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
                        >
                          <span>Trade</span>
                          <ArrowUpRight size={12} />
                        </a>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* All-Perp-DEX Funding & Basis Extremes */}
        <div className="surface overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08]">
            <h3 className="text-sm font-semibold text-white">Perp DEX Funding & Basis Extremes</h3>
            <p className="text-xs text-slate-400">
              Highest annualized funding rates across Core & HIP-3 Perp DEX markets (OI &gt; $100K)
            </p>
          </div>
          <div className="overflow-x-auto max-h-[440px]">
            <table className="w-full">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th>Market</th>
                  <th>DEX</th>
                  <th className="text-right">1h Funding</th>
                  <th className="text-right">APR</th>
                  <th className="text-right">Basis</th>
                  <th className="text-right">OI</th>
                </tr>
              </thead>
              <tbody>
                {topExtremes.map(m => (
                  <tr
                    key={m.coin}
                    onClick={() => onPickCoin(m.coin)}
                    className="hover:bg-white/[0.03] cursor-pointer"
                  >
                    <td className="font-semibold text-white">{m.coin}</td>
                    <td className="text-xs text-slate-400">{m.dexLabel}</td>
                    <td className={`text-right tabular ${pc(m.funding)}`}>
                      {m.funding >= 0 ? '+' : ''}{m.funding.toFixed(4)}%
                    </td>
                    <td className={`text-right tabular font-medium ${pc(m.fundingApr)}`}>
                      {m.fundingApr >= 0 ? '+' : ''}{m.fundingApr.toFixed(1)}%
                    </td>
                    <td className={`text-right tabular ${pc(m.premium)}`}>
                      {m.premium >= 0 ? '+' : ''}{m.premium.toFixed(3)}%
                    </td>
                    <td className="text-right tabular text-slate-300">{usd(m.oi)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
