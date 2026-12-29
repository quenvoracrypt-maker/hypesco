import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Pause, Play, Trash2 } from 'lucide-react';
import {
  connectHyperliquidWS,
  explorerTxUrl,
  fmtPx,
  pc,
  short,
  tradeUrl,
  usd,
  type Market,
  type PerpDex,
  type TradeItem,
} from '../api';
import { useLocal } from '../hooks';

interface WhaleAlertsProps {
  markets: Market[];
  dexs: PerpDex[];
  onInspectWallet: (addr: string) => void;
  onPickCoin: (coin: string) => void;
  onInspectTx?: (hash: string) => void;
}

interface AlertTrade extends TradeItem {
  notional: number;
  dexLabel: string;
}

export function WhaleAlerts({ markets, dexs, onInspectWallet, onPickCoin, onInspectTx }: WhaleAlertsProps) {
  const [dexFilter, setDexFilter] = useState<string>('ALL');
  const [minUsd, setMinUsd] = useLocal<number>('hs_whale_min_usd', 25000);
  const [sideFilter, setSideFilter] = useState<'all' | 'B' | 'A'>('all');
  const [paused, setPaused] = useState(false);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [alerts, setAlerts] = useState<AlertTrade[]>([]);

  // Select top 18 highest-volume active markets in the chosen DEX scope for live WS monitoring
  const monitoredCoins = useMemo(() => {
    return markets
      .filter(m => dexFilter === 'ALL' || m.dex === dexFilter)
      .sort((a, b) => b.vol - a.vol)
      .slice(0, 18)
      .map(m => m.coin);
  }, [markets, dexFilter]);

  const marketLookup = useMemo(() => {
    const map = new Map<string, Market>();
    for (const m of markets) map.set(m.coin, m);
    return map;
  }, [markets]);

  const monitoredKey = monitoredCoins.join(',');
  const monitoredCoinsRef = useRef(monitoredCoins);
  const marketLookupRef = useRef(marketLookup);
  monitoredCoinsRef.current = monitoredCoins;
  marketLookupRef.current = marketLookup;

  useEffect(() => {
    const coinsToWatch = monitoredCoinsRef.current;
    if (!coinsToWatch.length || paused) return;

    const subs = coinsToWatch.map(coin => ({ type: 'trades', coin }));
    const disconnect = connectHyperliquidWS(
      subs,
      (channel, data) => {
        if (channel !== 'trades' || !Array.isArray(data)) return;
        const incoming: AlertTrade[] = [];
        for (const tr of data as TradeItem[]) {
          const ntl = +tr.px * +tr.sz;
          if (ntl < minUsd) continue;
          const m = marketLookupRef.current.get(tr.coin);
          incoming.push({
            ...tr,
            notional: ntl,
            dexLabel: m?.dexLabel || (tr.coin.includes(':') ? tr.coin.split(':')[0] : 'Core'),
          });
        }
        if (incoming.length) {
          setAlerts(prev => {
            const seen = new Set(prev.map(p => p.tid));
            const fresh = incoming.filter(i => !seen.has(i.tid)).sort((a, b) => b.time - a.time);
            return [...fresh, ...prev].slice(0, 100);
          });
        }
      },
      setWsStatus
    );

    return () => disconnect();
  }, [monitoredKey, minUsd, paused]);

  const visibleAlerts = useMemo(() => {
    return alerts.filter(a => sideFilter === 'all' || a.side === sideFilter);
  }, [alerts, sideFilter]);

  const stats = useMemo(() => {
    let buyUsd = 0;
    let sellUsd = 0;
    let largest = 0;
    for (const a of visibleAlerts) {
      if (a.side === 'B') buyUsd += a.notional;
      else sellUsd += a.notional;
      if (a.notional > largest) largest = a.notional;
    }
    return { buyUsd, sellUsd, netDelta: buyUsd - sellUsd, largest };
  }, [visibleAlerts]);

  return (
    <div className="surface overflow-hidden">
      {/* Header & Controls */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-white">Real-Time WebSocket Whale & Volume Alerts</h3>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  paused ? 'bg-slate-500' : wsStatus === 'live' ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span>
                {paused ? 'Paused' : wsStatus === 'live' ? `Streaming top ${monitoredCoins.length} markets` : 'Connecting'}
              </span>
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Live large-notional executions across Core & HIP-3 Perp DEXes · Click buyer/seller to inspect wallet
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* DEX Filter */}
          <select
            value={dexFilter}
            onChange={e => setDexFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-[#0d1118] border border-white/[0.08] text-slate-200 focus:outline-none focus:border-emerald-400/50"
          >
            <option value="ALL">All Active DEXs</option>
            {dexs.map(d => (
              <option key={d.name || 'core'} value={d.name}>
                {d.name ? `${d.fullName} (${d.name})` : 'Core Perps'}
              </option>
            ))}
          </select>

          {/* Min Threshold */}
          <select
            value={minUsd}
            onChange={e => setMinUsd(+e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-[#0d1118] border border-white/[0.08] text-slate-200 tabular focus:outline-none focus:border-emerald-400/50"
          >
            <option value={10000}>Min $10K</option>
            <option value={25000}>Min $25K</option>
            <option value={50000}>Min $50K</option>
            <option value={100000}>Min $100K</option>
            <option value={250000}>Min $250K</option>
          </select>

          {/* Side Filter */}
          <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.06]">
            {(
              [
                ['all', 'All'],
                ['B', 'Buys'],
                ['A', 'Sells'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setSideFilter(id)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  sideFilter === id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            onClick={() => setPaused(p => !p)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs border border-white/[0.08] text-slate-300 hover:bg-white/[0.05] transition-colors"
          >
            {paused ? <Play size={12} /> : <Pause size={12} />}
            <span>{paused ? 'Resume' : 'Pause'}</span>
          </button>

          <button
            onClick={() => setAlerts([])}
            title="Clear feed"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs border border-white/[0.08] text-slate-400 hover:text-slate-200 hover:bg-white/[0.05] transition-colors"
          >
            <Trash2 size={12} />
            <span>Clear</span>
          </button>
        </div>
      </div>

      {/* Live Whale Flow Summary */}
      <div className="px-4 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center gap-x-6 gap-y-1 text-xs tabular">
        <span className="text-slate-400">
          Whale Buy Flow: <strong className="text-emerald-400">{usd(stats.buyUsd)}</strong>
        </span>
        <span className="text-slate-400">
          Whale Sell Flow: <strong className="text-rose-400">{usd(stats.sellUsd)}</strong>
        </span>
        <span className="text-slate-400">
          Net Whale Delta:{' '}
          <strong className={pc(stats.netDelta)}>
            {stats.netDelta >= 0 ? '+' : ''}{usd(stats.netDelta)}
          </strong>
        </span>
        <span className="text-slate-400">
          Largest Print: <strong className="text-amber-300">{stats.largest > 0 ? usd(stats.largest) : '—'}</strong>
        </span>
      </div>

      {/* Live Stream Table */}
      <div className="overflow-x-auto max-h-[360px]">
        <table className="w-full">
          <thead className="sticky top-0 bg-[#0d1118] z-10">
            <tr className="border-b border-white/[0.06]">
              <th>Time</th>
              <th>Market</th>
              <th>DEX</th>
              <th>Side</th>
              <th className="text-right">Price</th>
              <th className="text-right">Size</th>
              <th className="text-right">Notional</th>
              <th>Buyer / Seller</th>
              <th className="text-right">L1 Tx</th>
              <th className="text-right">Trade</th>
            </tr>
          </thead>
          <tbody>
            {visibleAlerts.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-10 text-center text-xs text-slate-500">
                  Listening for live trades ≥ {usd(minUsd)} across {monitoredCoins.length} active markets…
                </td>
              </tr>
            ) : (
              visibleAlerts.map(a => {
                const buyer = a.users?.[0];
                const seller = a.users?.[1];
                return (
                  <tr
                    key={a.tid}
                    onClick={() => onPickCoin(a.coin)}
                    className="hover:bg-white/[0.03] cursor-pointer"
                  >
                    <td className="text-xs text-slate-400 tabular">
                      {new Date(a.time).toLocaleTimeString()}
                    </td>
                    <td className="font-semibold text-white">{a.coin}</td>
                    <td className="text-xs text-slate-400">{a.dexLabel}</td>
                    <td className={`font-medium text-xs ${a.side === 'B' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {a.side === 'B' ? 'BUY' : 'SELL'}
                    </td>
                    <td className="text-right tabular text-slate-200">{fmtPx(+a.px)}</td>
                    <td className="text-right tabular text-slate-300">{(+a.sz).toFixed(3)}</td>
                    <td className="text-right tabular font-semibold text-amber-300">{usd(a.notional)}</td>
                    <td className="text-xs tabular" onClick={e => e.stopPropagation()}>
                      <div className="flex items-center gap-1.5 text-slate-400">
                        {buyer ? (
                          <button
                            onClick={() => onInspectWallet(buyer)}
                            className="hover:text-emerald-300 underline decoration-white/15 underline-offset-2"
                            title={`Inspect buyer ${buyer}`}
                          >
                            {short(buyer)}
                          </button>
                        ) : (
                          <span>—</span>
                        )}
                        <span className="text-slate-600">/</span>
                        {seller ? (
                          <button
                            onClick={() => onInspectWallet(seller)}
                            className="hover:text-rose-300 underline decoration-white/15 underline-offset-2"
                            title={`Inspect seller ${seller}`}
                          >
                            {short(seller)}
                          </button>
                        ) : (
                          <span>—</span>
                        )}
                      </div>
                    </td>
                    <td className="text-right text-xs tabular" onClick={e => e.stopPropagation()}>
                      {a.hash ? (
                        <div className="inline-flex items-center gap-1.5">
                          {onInspectTx ? (
                            <button
                              type="button"
                              onClick={() => onInspectTx(a.hash!)}
                              className="text-emerald-400 hover:text-emerald-300 underline decoration-white/20 underline-offset-2"
                              title="Verify on-chain L1 block & action"
                            >
                              {short(a.hash)}
                            </button>
                          ) : (
                            <span className="text-slate-400">{short(a.hash)}</span>
                          )}
                          <a
                            href={explorerTxUrl(a.hash)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-slate-400 hover:text-white"
                            title="Open in Hyperliquid Explorer"
                          >
                            <ArrowUpRight size={11} />
                          </a>
                        </div>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="text-right" onClick={e => e.stopPropagation()}>
                      <a
                        href={tradeUrl(a.coin)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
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
  );
}
