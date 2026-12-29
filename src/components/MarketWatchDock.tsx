import { useMemo, useState } from 'react';
import { Search, Star } from 'lucide-react';
import { fmtPx, pc, usd, type Market, type PerpDex } from '../api';
import { computeMarketOpportunity } from '../indicators';
import { useLocal } from '../hooks';

interface MarketWatchDockProps {
  dexs: PerpDex[];
  selectedDex: string;
  onSelectDex: (dex: string) => void;
  markets: Market[];
  selectedCoin: string;
  onPickCoin: (coin: string) => void;
  wsStatus: 'connecting' | 'live' | 'reconnecting';
  starred?: string[];
  onToggleStar?: (coin: string) => void;
}

type DockSort = 'vol' | 'chg' | 'turnover' | 'funding';

export function MarketWatchDock({
  dexs,
  selectedDex,
  onSelectDex,
  markets,
  selectedCoin,
  onPickCoin,
  wsStatus,
  starred: externalStarred,
  onToggleStar: externalToggleStar,
}: MarketWatchDockProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<DockSort>('vol');
  const [signalFilter, setSignalFilter] = useState<'ALL' | 'LONG' | 'SHORT' | 'NEW'>('ALL');
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [localStarred, setLocalStarred] = useLocal<string[]>('hs_starred_coins', [
    'BTC',
    'ETH',
    'SOL',
    'HYPE',
    'xyz:XYZ100',
    'xyz:GOLD',
  ]);
  const starred = externalStarred ?? localStarred;

  const dexCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of markets) {
      map.set(m.dex, (map.get(m.dex) || 0) + 1);
    }
    return map;
  }, [markets]);

  const coreXyzCount = useMemo(
    () => markets.filter(m => m.dex === '' || m.dex === 'xyz').length,
    [markets]
  );

  const newCount = useMemo(() => markets.filter(m => m.isNew).length, [markets]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return markets
      .filter(m => {
        if (selectedDex === 'CORE_XYZ') {
          if (m.dex !== '' && m.dex !== 'xyz') return false;
        } else if (selectedDex !== 'ALL' && m.dex !== selectedDex) {
          return false;
        }
        if (onlyStarred && !starred.includes(m.coin)) return false;
        if (signalFilter === 'NEW') {
          if (!m.isNew) return false;
        } else if (signalFilter !== 'ALL' && computeMarketOpportunity(m).bias !== signalFilter) {
          return false;
        }
        if (q && !m.coin.toLowerCase().includes(q) && !m.dexLabel.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.isNew && !b.isNew && signalFilter === 'NEW') return b.assetIndex - a.assetIndex;
        if (sort === 'chg' || sort === 'funding') return Math.abs(b[sort]) - Math.abs(a[sort]);
        return b[sort] - a[sort];
      });
  }, [markets, selectedDex, onlyStarred, starred, signalFilter, query, sort]);

  const toggleStar = (coin: string) => {
    if (externalToggleStar) {
      externalToggleStar(coin);
    } else {
      setLocalStarred(prev => (prev.includes(coin) ? prev.filter(c => c !== coin) : [...prev, coin]));
    }
  };

  return (
    <aside className="surface flex flex-col h-[700px] lg:h-[780px] overflow-hidden min-w-0 w-full">
      {/* Header + Live Status */}
      <div className="px-3 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-white">
          All Perps ({rows.length})
        </span>
        <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              wsStatus === 'live' ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span>{wsStatus === 'live' ? 'Live Feed' : 'Syncing'}</span>
        </span>
      </div>

      {/* Per-DEX Filter Bar */}
      <div className="px-2.5 py-2 border-b border-white/[0.08] flex flex-wrap gap-1">
        <button
          onClick={() => onSelectDex('ALL')}
          className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
            selectedDex === 'ALL'
              ? 'bg-emerald-400/15 text-emerald-300'
              : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
          }`}
        >
          All · {markets.length}
        </button>
        <button
          onClick={() => onSelectDex('CORE_XYZ')}
          className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
            selectedDex === 'CORE_XYZ'
              ? 'bg-emerald-400/15 text-emerald-300'
              : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
          }`}
          title="1:1 Core + Trade.xyz Hyperliquid Perpetuals"
        >
          Core+XYZ · {coreXyzCount}
        </button>
        {dexs.map(d => {
          const count = dexCounts.get(d.name) ?? 0;
          if (d.name !== '' && count === 0) return null;
          const active = selectedDex === d.name;
          return (
            <button
              key={d.name || 'core'}
              onClick={() => onSelectDex(d.name)}
              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-emerald-400/15 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
              }`}
            >
              {d.name ? d.name : 'Core'} · {count}
            </button>
          );
        })}
      </div>

      {/* Search + Sort */}
      <div className="p-2.5 border-b border-white/[0.08] space-y-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search perp (BTC, xyz:GOLD, io:OAI)…"
              className="w-full pl-8 pr-2.5 py-1.5 rounded-md text-xs bg-white/[0.03] border border-white/[0.08] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
            />
          </div>
          <button
            onClick={() => setOnlyStarred(v => !v)}
            title="Filter watchlist"
            className={`p-1.5 rounded-md border transition-colors ${
              onlyStarred
                ? 'bg-amber-400/15 border-amber-400/30 text-amber-300'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
          >
            <Star size={13} className={onlyStarred ? 'fill-amber-300' : ''} />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 p-0.5 rounded-md bg-white/[0.03] border border-white/[0.06]">
          {(
            [
              ['vol', 'Vol'],
              ['chg', '24h'],
              ['turnover', 'Vol/OI'],
              ['funding', 'Fund'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setSort(id)}
              className={`py-1 rounded text-[11px] font-medium transition-colors ${
                sort === id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-4 gap-1 p-0.5 rounded-md bg-white/[0.03] border border-white/[0.06]">
          {(
            [
              ['ALL', 'All'],
              ['LONG', 'Uptrend'],
              ['SHORT', 'Down'],
              ['NEW', `NEW (${newCount})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setSignalFilter(id)}
              className={`py-1 rounded text-[11px] font-medium transition-colors ${
                signalFilter === id
                  ? id === 'LONG'
                    ? 'bg-emerald-400/15 text-emerald-300'
                    : id === 'SHORT'
                    ? 'bg-rose-400/15 text-rose-300'
                    : id === 'NEW'
                    ? 'bg-amber-400/20 text-amber-300'
                    : 'bg-white/10 text-white'
                  : id === 'NEW' && newCount > 0
                  ? 'text-amber-300/80 hover:text-amber-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable All-Perp List */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04]">
        {rows.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-slate-500">
            No perp markets match your filter.
          </div>
        ) : (
          rows.map(m => {
            const active = m.coin === selectedCoin;
            const isStarred = starred.includes(m.coin);
            const sig = computeMarketOpportunity(m);
            return (
              <div
                key={m.coin}
                onClick={() => onPickCoin(m.coin)}
                className={`px-3 py-2 cursor-pointer transition-colors flex items-center justify-between gap-2 ${
                  active ? 'bg-emerald-400/[0.09]' : 'hover:bg-white/[0.03]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      toggleStar(m.coin);
                    }}
                    className="shrink-0"
                  >
                    <Star
                      size={12}
                      className={isStarred ? 'fill-amber-300 text-amber-300' : 'text-slate-600 hover:text-slate-300'}
                    />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-white truncate">{m.coin}</span>
                      {m.isNew && (
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 border border-amber-400/50 shrink-0">
                          NEW
                        </span>
                      )}
                      {sig.bias !== 'NEUTRAL' && (
                        <span
                          className={`text-[9px] font-semibold px-1 py-0.2 rounded ${
                            sig.bias === 'LONG'
                              ? 'bg-emerald-400/15 text-emerald-300'
                              : 'bg-rose-400/15 text-rose-300'
                          }`}
                        >
                          {sig.bias === 'LONG' ? 'L' : 'S'}
                        </span>
                      )}
                      <span className="text-[10px] text-slate-500 tabular">{m.maxLev}x</span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate tabular">
                      {m.dexLabel} · Vol {usd(m.vol)}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0 tabular">
                  <div className="text-xs font-medium text-slate-100">{fmtPx(m.px)}</div>
                  <div className={`text-[11px] ${pc(m.chg)}`}>
                    {m.chg >= 0 ? '+' : ''}{m.chg.toFixed(2)}%
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
