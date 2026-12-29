import { useMemo, useState } from 'react';
import { ArrowUpRight, Search } from 'lucide-react';
import { fmtPx, pc, tradeUrl, usd, type Market, type PerpDex } from '../api';

interface FundingHeatmapProps {
  markets: Market[];
  dexs: PerpDex[];
  selectedCoin: string;
  onPickCoin: (coin: string) => void;
  onOpenTerminal?: (coin: string) => void;
}

type ColorMode = 'funding' | 'funding1h' | 'chg' | 'basis';
type SizeBy = 'oi' | 'vol';
type LayoutMode = 'treemap' | 'byDex';

export function FundingHeatmap({
  markets,
  dexs,
  selectedCoin,
  onPickCoin,
  onOpenTerminal,
}: FundingHeatmapProps) {
  const [dexFilter, setDexFilter] = useState<string>('ALL');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('treemap');
  const [colorMode, setColorMode] = useState<ColorMode>('funding');
  const [sizeBy, setSizeBy] = useState<SizeBy>('oi');
  const [limit, setLimit] = useState<number>(64);
  const [query, setQuery] = useState('');
  const [hoveredCoin, setHoveredCoin] = useState<string | null>(null);

  const totalScopeOi = useMemo(() => {
    return markets
      .filter(m => dexFilter === 'ALL' || m.dex === dexFilter)
      .reduce((s, m) => s + m.oi, 0);
  }, [markets, dexFilter]);

  const tiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return markets
      .filter(m => {
        if (dexFilter !== 'ALL' && m.dex !== dexFilter) return false;
        if (q && !m.coin.toLowerCase().includes(q) && !m.dexLabel.toLowerCase().includes(q)) return false;
        return m[sizeBy] > 0;
      })
      .sort((a, b) => b[sizeBy] - a[sizeBy])
      .slice(0, limit);
  }, [markets, dexFilter, query, sizeBy, limit]);

  const maxSize = useMemo(() => Math.max(...tiles.map(t => t[sizeBy]), 1), [tiles, sizeBy]);

  const inspectedMarket = useMemo(() => {
    const target = hoveredCoin || selectedCoin;
    return markets.find(m => m.coin === target) || tiles[0] || null;
  }, [hoveredCoin, selectedCoin, markets, tiles]);

  const groupedByDex = useMemo(() => {
    const activeDexs = dexs.filter(d => d.name === '' || markets.some(m => m.dex === d.name));
    return activeDexs
      .filter(d => dexFilter === 'ALL' || d.name === dexFilter)
      .map(d => {
        const q = query.trim().toLowerCase();
        const items = markets
          .filter(m => m.dex === d.name && m[sizeBy] > 0)
          .filter(m => !q || m.coin.toLowerCase().includes(q))
          .sort((a, b) => b[sizeBy] - a[sizeBy]);
        const dexOi = items.reduce((s, m) => s + m.oi, 0);
        const dexVol = items.reduce((s, m) => s + m.vol, 0);
        const weightedFundingApr =
          dexOi > 0 ? items.reduce((s, m) => s + m.fundingApr * m.oi, 0) / dexOi : 0;
        return {
          dex: d,
          items: items.slice(0, limit),
          totalCount: items.length,
          dexOi,
          dexVol,
          weightedFundingApr,
        };
      })
      .filter(g => g.items.length > 0);
  }, [dexs, markets, dexFilter, query, sizeBy, limit]);

  const getTileStyle = (m: Market) => {
    let val = 0;
    let scale = 1;
    if (colorMode === 'funding' || colorMode === 'funding1h') {
      val = m.fundingApr;
      scale = 50;
    } else if (colorMode === 'chg') {
      val = m.chg;
      scale = 8;
    } else {
      val = m.premium;
      scale = 0.25;
    }

    const intensity = Math.min(0.45, Math.max(0.06, (Math.abs(val) / scale) * 0.39 + 0.06));
    if (val >= 0) {
      return {
        backgroundColor: `rgba(52, 211, 153, ${intensity.toFixed(3)})`,
        borderColor: m.coin === selectedCoin ? 'rgba(52, 211, 153, 0.95)' : 'rgba(52, 211, 153, 0.25)',
      };
    }
    return {
      backgroundColor: `rgba(251, 113, 133, ${intensity.toFixed(3)})`,
      borderColor: m.coin === selectedCoin ? 'rgba(251, 113, 133, 0.95)' : 'rgba(251, 113, 133, 0.25)',
    };
  };

  const renderTile = (m: Market, spanClass: string) => {
    const metricVal =
      colorMode === 'funding'
        ? m.fundingApr
        : colorMode === 'funding1h'
        ? m.funding
        : colorMode === 'chg'
        ? m.chg
        : m.premium;

    const metricText =
      colorMode === 'funding'
        ? `${m.fundingApr >= 0 ? '+' : ''}${m.fundingApr.toFixed(1)}%`
        : colorMode === 'funding1h'
        ? `${m.funding >= 0 ? '+' : ''}${m.funding.toFixed(4)}%`
        : colorMode === 'chg'
        ? `${m.chg >= 0 ? '+' : ''}${m.chg.toFixed(2)}%`
        : `${m.premium >= 0 ? '+' : ''}${m.premium.toFixed(3)}%`;

    return (
      <button
        key={m.coin}
        onMouseEnter={() => setHoveredCoin(m.coin)}
        onClick={() => onPickCoin(m.coin)}
        style={getTileStyle(m)}
        className={`${spanClass} rounded-lg border p-2.5 text-left flex flex-col justify-between transition-transform duration-150 hover:scale-[1.015] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400`}
      >
        <div className="flex items-start justify-between gap-1">
          <span className="text-xs font-semibold text-white truncate">{m.coin}</span>
          <span className="text-[10px] text-slate-300/80 shrink-0">{m.dex || 'core'}</span>
        </div>

        <div className="mt-1">
          <div className={`text-sm font-semibold tabular ${pc(metricVal)}`}>{metricText}</div>
          <div className="text-[11px] text-slate-300/80 tabular flex items-center justify-between gap-1 mt-0.5">
            <span>{fmtPx(m.px)}</span>
            <span>{usd(m[sizeBy])}</span>
          </div>
        </div>
      </button>
    );
  };

  return (
    <div className="surface p-4 space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white">
            Hyperliquid Perp DEX Funding & Open Interest Heatmap
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Interactive live map across all active Perp DEXes · Hover or click any tile to inspect & trade
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Filter ticker…"
              className="pl-7 pr-2.5 py-1.5 w-36 rounded-lg text-xs bg-white/[0.03] border border-white/[0.08] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
            />
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.03] border border-white/[0.06]">
            <button
              onClick={() => setLayoutMode('treemap')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                layoutMode === 'treemap' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Unified Grid
            </button>
            <button
              onClick={() => setLayoutMode('byDex')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                layoutMode === 'byDex' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Grouped by DEX
            </button>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.03] border border-white/[0.06]">
            {(
              [
                ['funding', 'APR'],
                ['funding1h', '1h Fund'],
                ['chg', '24h'],
                ['basis', 'Basis'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setColorMode(id)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  colorMode === id ? 'bg-emerald-400/15 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.03] border border-white/[0.06]">
            <button
              onClick={() => setSizeBy('oi')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                sizeBy === 'oi' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Size: OI
            </button>
            <button
              onClick={() => setSizeBy('vol')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                sizeBy === 'vol' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Size: Vol
            </button>
          </div>

          <select
            value={limit}
            onChange={e => setLimit(+e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-[#07090d] border border-white/[0.08] text-slate-300 tabular focus:outline-none focus:border-emerald-400/50"
          >
            <option value={48}>Top 48</option>
            <option value={96}>Top 96</option>
            <option value={400}>All Active</option>
          </select>
        </div>
      </div>

      {/* DEX Filter Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          onClick={() => setDexFilter('ALL')}
          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
            dexFilter === 'ALL'
              ? 'bg-emerald-400/15 text-emerald-300 border border-emerald-400/30'
              : 'bg-white/[0.03] text-slate-400 hover:text-slate-200 border border-white/[0.06]'
          }`}
        >
          All DEXs
        </button>
        {dexs.map(d => (
          <button
            key={d.name || 'core'}
            onClick={() => setDexFilter(d.name)}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              dexFilter === d.name
                ? 'bg-emerald-400/15 text-emerald-300 border border-emerald-400/30'
                : 'bg-white/[0.03] text-slate-400 hover:text-slate-200 border border-white/[0.06]'
            }`}
          >
            {d.name ? `${d.fullName} (${d.name})` : 'Core Perps'}
          </button>
        ))}
      </div>

      {/* Live Hover / Selected Inspector Bar */}
      {inspectedMarket && (
        <div className="rounded-lg bg-white/[0.02] border border-white/[0.08] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs">
            <div>
              <span className="font-semibold text-sm text-white">{inspectedMarket.coin}</span>
              <span className="text-slate-400 ml-2">{inspectedMarket.dexLabel}</span>
            </div>
            <div>
              <span className="text-slate-500">Mark </span>
              <span className="tabular text-white font-medium">{fmtPx(inspectedMarket.px)}</span>
            </div>
            <div>
              <span className="text-slate-500">OI </span>
              <span className="tabular text-white font-medium">{usd(inspectedMarket.oi)}</span>
              {totalScopeOi > 0 && (
                <span className="text-slate-500 ml-1 tabular">
                  ({((inspectedMarket.oi / totalScopeOi) * 100).toFixed(1)}%)
                </span>
              )}
            </div>
            <div>
              <span className="text-slate-500">24h Vol </span>
              <span className="tabular text-slate-200">{usd(inspectedMarket.vol)}</span>
            </div>
            <div>
              <span className="text-slate-500">1h / 8h / APR </span>
              <span className={`tabular font-medium ${pc(inspectedMarket.funding)}`}>
                {inspectedMarket.funding >= 0 ? '+' : ''}{inspectedMarket.funding.toFixed(4)}% /{' '}
                {(inspectedMarket.funding * 8).toFixed(4)}% / {inspectedMarket.fundingApr.toFixed(1)}%
              </span>
            </div>
            <div>
              <span className="text-slate-500">Basis </span>
              <span className={`tabular ${pc(inspectedMarket.premium)}`}>
                {inspectedMarket.premium >= 0 ? '+' : ''}{inspectedMarket.premium.toFixed(3)}%
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenTerminal && (
              <button
                onClick={() => onOpenTerminal(inspectedMarket.coin)}
                className="px-2.5 py-1.5 rounded-md text-xs font-medium border border-white/[0.1] text-slate-200 hover:bg-white/[0.06] transition-colors"
              >
                Open Terminal
              </button>
            )}
            <a
              href={tradeUrl(inspectedMarket.coin)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-400/25 transition-colors"
            >
              <span>Trade</span>
              <ArrowUpRight size={12} />
            </a>
          </div>
        </div>
      )}

      {/* Heatmap Body */}
      {layoutMode === 'treemap' ? (
        tiles.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            No active markets match the selected filter.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
            {tiles.map((m, idx) => {
              const ratio = m[sizeBy] / maxSize;
              const spanClass =
                idx < 2 && ratio > 0.35
                  ? 'col-span-2 row-span-2 min-h-[124px]'
                  : idx < 6 && ratio > 0.1
                  ? 'col-span-2 min-h-[78px]'
                  : 'min-h-[78px]';
              return renderTile(m, spanClass);
            })}
          </div>
        )
      ) : (
        <div className="space-y-4">
          {groupedByDex.map(group => {
            const localMax = Math.max(...group.items.map(i => i[sizeBy]), 1);
            return (
              <div key={group.dex.name || 'core'} className="rounded-lg border border-white/[0.07] bg-white/[0.015] p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">
                      {group.dex.name ? `${group.dex.fullName} (${group.dex.name})` : 'Core Perps'}
                    </span>
                    <span className="text-slate-500 tabular">{group.totalCount} active markets</span>
                  </div>
                  <div className="flex items-center gap-4 tabular text-slate-400">
                    <span>Total OI: <strong className="text-white">{usd(group.dexOi)}</strong></span>
                    <span>24h Vol: <strong className="text-slate-200">{usd(group.dexVol)}</strong></span>
                    <span>
                      OI-Weighted APR:{' '}
                      <strong className={pc(group.weightedFundingApr)}>
                        {group.weightedFundingApr >= 0 ? '+' : ''}{group.weightedFundingApr.toFixed(1)}%
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                  {group.items.map((m, idx) => {
                    const ratio = m[sizeBy] / localMax;
                    const spanClass =
                      idx < 2 && ratio > 0.35
                        ? 'col-span-2 min-h-[82px]'
                        : 'min-h-[74px]';
                    return renderTile(m, spanClass);
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
