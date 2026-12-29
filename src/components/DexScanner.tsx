import { useMemo, useState } from 'react';
import { ArrowUpRight, Search, Star } from 'lucide-react';
import { fmtPx, pc, tradeUrl, usd, type Market, type PerpDex } from '../api';
import { computeMarketOpportunity } from '../indicators';
import { useLocal } from '../hooks';

interface DexScannerProps {
  dexs: PerpDex[];
  selectedDex: string;
  onSelectDex: (dex: string) => void;
  markets: Market[];
  loading: boolean;
  error: string;
  selectedCoin: string;
  wsStatus?: 'connecting' | 'live' | 'reconnecting';
  onPickCoin: (coin: string) => void;
}

type SortKey = 'vol' | 'oi' | 'chg' | 'funding' | 'premium' | 'turnover' | 'spread';
type PresetFilter = 'all' | 'new' | 'long' | 'short' | 'liquid' | 'momentum' | 'turnover' | 'highlev' | 'funding';

export function DexScanner({
  dexs,
  selectedDex,
  onSelectDex,
  markets,
  loading,
  error,
  selectedCoin,
  wsStatus = 'connecting',
  onPickCoin,
}: DexScannerProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('vol');
  const [preset, setPreset] = useState<PresetFilter>('all');
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [starred, setStarred] = useLocal<string[]>('hs_starred_coins', [
    'BTC',
    'ETH',
    'SOL',
    'HYPE',
    'xyz:XYZ100',
    'xyz:GOLD',
  ]);

  // Per-DEX summary breakdown across all active Hyperliquid Perp DEXes
  const dexSummaries = useMemo(() => {
    return dexs
      .map(d => {
        const subset = markets.filter(m => m.dex === d.name);
        let vol = 0;
        let oi = 0;
        for (const m of subset) {
          vol += m.vol;
          oi += m.oi;
        }
        return {
          dex: d.name,
          label: d.name ? d.fullName : 'Core Perps',
          count: subset.length,
          vol,
          oi,
        };
      })
      .filter(s => s.dex === '' || s.count > 0);
  }, [dexs, markets]);

  const coreXyzMarkets = useMemo(
    () => markets.filter(m => m.dex === '' || m.dex === 'xyz'),
    [markets]
  );

  const newListingsCount = useMemo(() => markets.filter(m => m.isNew).length, [markets]);

  const filteredMarkets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return markets
      .filter(m => {
        if (selectedDex === 'CORE_XYZ') {
          if (m.dex !== '' && m.dex !== 'xyz') return false;
        } else if (selectedDex !== 'ALL' && m.dex !== selectedDex) {
          return false;
        }
        if (onlyStarred && !starred.includes(m.coin)) return false;
        if (preset === 'new' && !m.isNew) return false;
        if (preset === 'long' && computeMarketOpportunity(m).bias !== 'LONG') return false;
        if (preset === 'short' && computeMarketOpportunity(m).bias !== 'SHORT') return false;
        if (preset === 'liquid' && m.vol < 1_000_000) return false;
        if (preset === 'momentum' && Math.abs(m.chg) < 3) return false;
        if (preset === 'turnover' && m.turnover < 1) return false;
        if (preset === 'highlev' && m.maxLev < 20) return false;
        if (preset === 'funding' && Math.abs(m.fundingApr) < 25) return false;
        if (q && !m.coin.toLowerCase().includes(q) && !m.dexLabel.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (sort === 'spread') {
          const sA = a.impactSpreadBps ?? 999999;
          const sB = b.impactSpreadBps ?? 999999;
          return sA - sB;
        }
        if (sort === 'chg' || sort === 'funding' || sort === 'premium') {
          return Math.abs(b[sort]) - Math.abs(a[sort]);
        }
        return b[sort] - a[sort];
      });
  }, [markets, selectedDex, onlyStarred, starred, preset, query, sort]);

  const toggleStar = (coin: string) => {
    setStarred(prev => (prev.includes(coin) ? prev.filter(c => c !== coin) : [...prev, coin]));
  };

  return (
    <div className="space-y-4">
      {/* Per-DEX Breakdown Cards (Interactive) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <button
          onClick={() => onSelectDex('ALL')}
          className={`surface px-4 py-3 text-left transition-colors ${
            selectedDex === 'ALL' ? 'border-emerald-400/50 bg-emerald-400/[0.06]' : 'hover:bg-white/[0.03]'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>All Active DEXs</span>
            <span className={`h-1.5 w-1.5 rounded-full ${wsStatus === 'live' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          </div>
          <div className="text-lg font-semibold tabular text-white mt-1">
            {markets.length} Perps
          </div>
          <div className="text-xs text-slate-500 tabular mt-0.5">
            Vol {usd(markets.reduce((s, m) => s + m.vol, 0))}
          </div>
        </button>

        <button
          onClick={() => onSelectDex('CORE_XYZ')}
          className={`surface px-4 py-3 text-left transition-colors ${
            selectedDex === 'CORE_XYZ' ? 'border-emerald-400/50 bg-emerald-400/[0.06]' : 'hover:bg-white/[0.03]'
          }`}
        >
          <div className="text-xs text-slate-400 truncate">Core + XYZ (1:1)</div>
          <div className="text-lg font-semibold tabular text-white mt-1">
            {coreXyzMarkets.length} Perps
          </div>
          <div className="text-xs text-slate-500 tabular mt-0.5">
            Vol {usd(coreXyzMarkets.reduce((s, m) => s + m.vol, 0))}
          </div>
        </button>

        {dexSummaries.map(s => {
          const active = selectedDex === s.dex;
          return (
            <button
              key={s.dex || 'core'}
              onClick={() => onSelectDex(s.dex)}
              className={`surface px-4 py-3 text-left transition-colors ${
                active ? 'border-emerald-400/50 bg-emerald-400/[0.06]' : 'hover:bg-white/[0.03]'
              }`}
            >
              <div className="text-xs text-slate-400 truncate">
                {s.label} {s.dex ? `(${s.dex})` : ''}
              </div>
              <div className="text-lg font-semibold tabular text-white mt-1">
                {s.count} Perps
              </div>
              <div className="text-xs text-slate-500 tabular mt-0.5">
                Vol {usd(s.vol)} · OI {usd(s.oi)}
              </div>
            </button>
          );
        })}
      </div>

      {/* Full All-Perp Screener Table */}
      <div className="surface overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search all 370+ perps (BTC, xyz:GOLD, para:TOTAL2, io:OAI)…"
                className="pl-8 pr-3 py-1.5 w-64 sm:w-80 rounded-lg text-xs bg-white/[0.03] border border-white/[0.08] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
              />
            </div>

            <button
              onClick={() => setOnlyStarred(v => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                onlyStarred
                  ? 'bg-amber-400/10 border-amber-400/30 text-amber-300'
                  : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Star size={12} className={onlyStarred ? 'fill-amber-300' : ''} />
              <span>Watchlist</span>
            </button>

            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white/[0.03] border border-white/[0.06]">
              {(
                [
                  ['all', 'All'],
                  ['new', `NEW (${newListingsCount})`],
                  ['long', 'Uptrend'],
                  ['short', 'Downtrend'],
                  ['liquid', 'Vol > $1M'],
                  ['momentum', 'Mover ≥ 3%'],
                  ['turnover', 'Vol/OI ≥ 1x'],
                  ['highlev', 'Lev ≥ 20x'],
                  ['funding', '|APR| ≥ 25%'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setPreset(id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    preset === id
                      ? id === 'new'
                        ? 'bg-amber-400/20 text-amber-300'
                        : 'bg-emerald-400/15 text-emerald-300'
                      : id === 'new' && newListingsCount > 0
                      ? 'text-amber-300/80 hover:text-amber-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white/[0.03] border border-white/[0.06]">
            {(
              [
                ['vol', 'Volume'],
                ['oi', 'OI'],
                ['turnover', 'Vol/OI'],
                ['chg', '24h'],
                ['funding', 'Funding'],
                ['spread', 'Tightest Spread'],
                ['premium', 'Basis'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setSort(key)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sort === key ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="px-4 py-3 text-xs text-rose-400 border-b border-white/[0.06]">
            {error}
          </div>
        )}

        <div className="px-4 py-2 border-b border-white/[0.06] flex items-center justify-between text-xs text-slate-400">
          <span>
            Showing <strong className="text-white tabular">{filteredMarkets.length}</strong> active perpetual markets
          </span>
          <span>Click any row to open live chart, orderbook, and R:R planner</span>
        </div>

        <div className="overflow-x-auto max-h-[680px]">
          <table className="w-full">
            <thead className="sticky top-0 bg-[#0d1118] z-10">
              <tr className="border-b border-white/[0.08]">
                <th className="w-8"></th>
                <th>Market</th>
                <th>Perp DEX</th>
                <th>Trend</th>
                <th className="text-right">Live Price</th>
                <th className="text-right">24h</th>
                <th className="text-right">24h Volume</th>
                <th className="text-right">Open Interest</th>
                <th className="text-right">Vol/OI</th>
                <th className="text-right">Impact Spread</th>
                <th className="text-right">Funding 1h / APR</th>
                <th className="text-right">Basis</th>
                <th className="text-right">Max Lev</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && filteredMarkets.length === 0 ? (
                Array.from({ length: 10 }).map((_, idx) => (
                  <tr key={idx}>
                    <td colSpan={13} className="py-3 px-4">
                      <div className="h-4 w-full rounded bg-white/[0.04]" />
                    </td>
                  </tr>
                ))
              ) : filteredMarkets.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-slate-400">
                    No perpetual markets match the current filter.
                  </td>
                </tr>
              ) : (
                filteredMarkets.map(m => {
                  const isSelected = m.coin === selectedCoin;
                  const isStarred = starred.includes(m.coin);
                  const sig = computeMarketOpportunity(m);
                  return (
                    <tr
                      key={m.coin}
                      onClick={() => onPickCoin(m.coin)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-emerald-400/[0.07]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <td
                        onClick={e => {
                          e.stopPropagation();
                          toggleStar(m.coin);
                        }}
                      >
                        <Star
                          size={14}
                          className={isStarred ? 'fill-amber-300 text-amber-300' : 'text-slate-600 hover:text-slate-300'}
                        />
                      </td>
                      <td>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="font-semibold text-white">{m.coin}</span>
                          {m.isNew && (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 border border-amber-400/50">
                              NEW
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="text-xs text-slate-400">{m.dexLabel}</td>
                      <td>
                        <span
                          className={`inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            sig.bias === 'LONG'
                              ? 'bg-emerald-400/15 text-emerald-300'
                              : sig.bias === 'SHORT'
                              ? 'bg-rose-400/15 text-rose-300'
                              : 'bg-white/[0.05] text-slate-400'
                          }`}
                        >
                          {sig.label}
                        </span>
                      </td>
                      <td className="text-right tabular text-slate-200">{fmtPx(m.px)}</td>
                      <td className={`text-right tabular font-medium ${pc(m.chg)}`}>
                        {m.chg >= 0 ? '+' : ''}{m.chg.toFixed(2)}%
                      </td>
                      <td className="text-right tabular text-slate-200">{usd(m.vol)}</td>
                      <td className="text-right tabular text-slate-200">{usd(m.oi)}</td>
                      <td className="text-right tabular text-slate-300">
                        {m.turnover > 0 ? `${m.turnover.toFixed(2)}x` : '—'}
                      </td>
                      <td className="text-right tabular text-slate-300">
                        {m.impactSpreadBps !== null ? `${m.impactSpreadBps.toFixed(1)} bps` : '—'}
                      </td>
                      <td className={`text-right tabular ${pc(m.funding)}`}>
                        {m.funding >= 0 ? '+' : ''}{m.funding.toFixed(4)}%
                        <span className="text-slate-500 ml-1.5 text-xs">
                          ({m.fundingApr.toFixed(1)}%)
                        </span>
                      </td>
                      <td className={`text-right tabular ${pc(m.premium)}`}>
                        {m.premium >= 0 ? '+' : ''}{m.premium.toFixed(3)}%
                      </td>
                      <td className="text-right tabular text-slate-400">{m.maxLev}x</td>
                      <td className="text-right" onClick={e => e.stopPropagation()}>
                        <a
                          href={tradeUrl(m.coin)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors"
                        >
                          <span>Trade</span>
                          <ArrowUpRight size={12} />
                        </a>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
