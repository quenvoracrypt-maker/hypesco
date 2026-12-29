import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, BadgeCheck, Crown, Search, Star } from 'lucide-react';
import {
  explorerAddressUrl,
  explorerTxUrl,
  fmtPx,
  getAllDexWallets,
  getFills,
  getLeaderboard,
  pc,
  short,
  tradeUrl,
  usd,
  type PerpDex,
} from '../api';
import { isOwnerDevWallet, OWNER_DEV_HYPE_ADDRESS } from '../forumChat';
import { DevHypeWalletMonitorCard } from './DevHypeWalletMonitorCard';
import { useLocal, usePoll } from '../hooks';

/* ---------- Whale Radar ---------- */
export function WhaleRadar({ onInspect }: { onInspect: (addr: string) => void }) {
  const { data, loading, error } = usePoll(getLeaderboard, 0, []);
  const [win, setWin] = useState<'day' | 'week' | 'month' | 'allTime'>('day');
  const [minEquity, setMinEquity] = useState(100000);
  const [follow, setFollow] = useLocal<string[]>('hs_follow', []);

  const rows = useMemo(() => {
    return (data || [])
      .map(r => {
        const perfMap = Object.fromEntries(r.windowPerformances || []);
        const w = perfMap[win] || { pnl: '0', roi: '0', vlm: '0' };
        return { ...r, w };
      })
      .filter(r => +r.accountValue >= minEquity)
      .sort((a, b) => +b.w.pnl - +a.w.pnl)
      .slice(0, 60);
  }, [data, win, minEquity]);

  return (
    <div className="surface overflow-hidden">
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Hyperliquid Whale Leaderboard</h3>
          <p className="text-xs text-slate-400">
            Click any trader to inspect open positions across Core & HIP-3 Perp DEXes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.03] border border-white/[0.06]">
            {(
              [
                ['day', '24h'],
                ['week', '7d'],
                ['month', '30d'],
                ['allTime', 'All Time'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setWin(id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  win === id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            value={minEquity}
            onChange={e => setMinEquity(+e.target.value)}
            className="px-3 py-1.5 rounded-lg text-xs bg-[#0d1118] border border-white/[0.08] text-slate-200 focus:outline-none focus:border-emerald-400/50"
          >
            <option value={100000}>Min Equity $100K</option>
            <option value={500000}>Min Equity $500K</option>
            <option value={1000000}>Min Equity $1M</option>
            <option value={5000000}>Min Equity $5M</option>
          </select>
        </div>
      </div>

      {error && <p className="px-4 py-3 text-xs text-rose-400">{error}</p>}

      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-white/[0.06]">
              <th className="w-8"></th>
              <th>Trader</th>
              <th className="text-right">Account Value</th>
              <th className="text-right">PnL</th>
              <th className="text-right">ROI</th>
              <th className="text-right">Volume</th>
              <th className="text-right">L1 Explorer</th>
            </tr>
          </thead>
          <tbody>
            {loading && !rows.length ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-slate-500">
                  Loading Hyperliquid leaderboard…
                </td>
              </tr>
            ) : (
              rows.map(r => {
                const isFollowed = follow.includes(r.ethAddress);
                return (
                  <tr
                    key={r.ethAddress}
                    onClick={() => onInspect(r.ethAddress)}
                    className="hover:bg-white/[0.03] cursor-pointer"
                  >
                    <td
                      onClick={e => {
                        e.stopPropagation();
                        setFollow(prev =>
                          prev.includes(r.ethAddress)
                            ? prev.filter(x => x !== r.ethAddress)
                            : [...prev, r.ethAddress]
                        );
                      }}
                    >
                      <Star
                        size={14}
                        className={isFollowed ? 'fill-amber-300 text-amber-300' : 'text-slate-600 hover:text-slate-300'}
                      />
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {isOwnerDevWallet(r.ethAddress) && (
                          <Crown size={12} className="text-[#F5C451] shrink-0" aria-label="Official Developer Wallet" />
                        )}
                        <span
                          className={`font-medium ${
                            isOwnerDevWallet(r.ethAddress) ? 'text-[#F5C451] font-bold' : 'text-white'
                          }`}
                        >
                          {r.displayName || short(r.ethAddress)}
                        </span>
                        {isOwnerDevWallet(r.ethAddress) && (
                          <>
                            <BadgeCheck size={13} className="text-sky-400 fill-sky-500/20 shrink-0" />
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-400/20 text-[#F5C451] border border-amber-400/55">
                              DEV
                            </span>
                          </>
                        )}
                      </div>
                      {r.displayName && (
                        <div className="text-xs text-slate-500 tabular">{short(r.ethAddress)}</div>
                      )}
                    </td>
                    <td className="text-right tabular text-slate-200">{usd(+r.accountValue)}</td>
                    <td className={`text-right tabular font-medium ${pc(+r.w.pnl)}`}>{usd(+r.w.pnl)}</td>
                    <td className={`text-right tabular ${pc(+r.w.roi)}`}>{(+r.w.roi * 100).toFixed(1)}%</td>
                    <td className="text-right tabular text-slate-300">{usd(+r.w.vlm)}</td>
                    <td className="text-right" onClick={e => e.stopPropagation()}>
                      <a
                        href={explorerAddressUrl(r.ethAddress)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-emerald-300"
                      >
                        <span>Explorer</span>
                        <ArrowUpRight size={11} />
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

/* ---------- Multi-DEX Wallet Tracker ---------- */
export function WalletTracker({
  addr,
  setAddr,
  dexs,
  onPickCoin,
  onInspectTx,
}: {
  addr: string;
  setAddr: (a: string) => void;
  dexs: PerpDex[];
  onPickCoin: (coin: string) => void;
  onInspectTx?: (hash: string) => void;
}) {
  const [input, setInput] = useState(addr);
  useEffect(() => setInput(addr), [addr]);

  const valid = /^0x[a-fA-F0-9]{40}$/.test(addr);

  const { data: liveLb } = usePoll(getLeaderboard, 0, []);
  const topLiveWhales = useMemo(() => (liveLb || []).slice(0, 6), [liveLb]);

  const { data: dexWallets, loading, error } = usePoll(
    () => (valid ? getAllDexWallets(addr, dexs) : Promise.resolve(null)),
    15000,
    [addr, dexs.length]
  );

  const { data: fills } = usePoll(
    () => (valid ? getFills(addr) : Promise.resolve([])),
    30000,
    [addr]
  );

  const totals = useMemo(() => {
    if (!dexWallets) return { equity: 0, notional: 0, margin: 0, uPnl: 0 };
    let equity = 0;
    let notional = 0;
    let margin = 0;
    let uPnl = 0;
    for (const w of dexWallets) {
      equity += w.accountValue;
      notional += w.totalNtlPos;
      margin += w.totalMarginUsed;
      for (const p of w.positions) {
        uPnl += +p.unrealizedPnl;
      }
    }
    return { equity, notional, margin, uPnl };
  }, [dexWallets]);

  const allPositions = useMemo(() => {
    if (!dexWallets) return [];
    return dexWallets.flatMap(w =>
      w.positions.map(p => ({
        ...p,
        dexLabel: w.dexLabel,
      }))
    );
  }, [dexWallets]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setAddr(input.trim());
  };

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="surface p-4 flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 min-w-[260px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={input}
            onChange={e => setInput(e.target.value)}
            placeholder="Paste Hyperliquid / EVM wallet address 0x… (read-only across all Perp DEXs)"
            className="w-full pl-9 pr-3 py-2 rounded-lg text-sm bg-white/[0.03] border border-white/[0.08] text-slate-100 placeholder:text-slate-500 tabular focus:outline-none focus:border-emerald-400/50"
          />
        </div>
        <button
          type="submit"
          className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-400 text-slate-950 hover:bg-emerald-300 transition-colors whitespace-nowrap"
        >
          Inspect Wallet
        </button>
        {valid && (
          <a
            href={explorerAddressUrl(addr)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium border border-white/[0.1] text-emerald-300 hover:bg-white/[0.04] transition-colors whitespace-nowrap"
          >
            <span>L1 Explorer</span>
            <ArrowUpRight size={12} />
          </a>
        )}
      </form>

      {valid && isOwnerDevWallet(addr) && (
        <div className="rounded-xl border border-amber-400/45 bg-amber-400/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-400/20 border border-amber-400/45 flex items-center justify-center text-[#F5C451] shrink-0">
              <Crown size={15} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-bold text-[#F5C451]">Official Developer Wallet (HyperEVM / HYPE)</span>
                <BadgeCheck size={13} className="text-sky-400 fill-sky-500/20 shrink-0" />
                <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-400/20 text-[#F5C451] border border-amber-400/55">
                  DEV
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-300 truncate">{OWNER_DEV_HYPE_ADDRESS}</div>
            </div>
          </div>
          <a
            href={`https://purrsec.com/address/${OWNER_DEV_HYPE_ADDRESS}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-400/15 hover:bg-amber-400/25 text-[#F5C451] border border-amber-400/40 transition-colors whitespace-nowrap"
          >
            <span>HyperEVM Explorer</span>
            <ArrowUpRight size={12} />
          </a>
        </div>
      )}

      <DevHypeWalletMonitorCard
        compact={!(valid && isOwnerDevWallet(addr))}
        onInspectAddress={!(valid && isOwnerDevWallet(addr)) ? setAddr : undefined}
      />

      {!valid && (
        <div className="surface p-6 space-y-4">
          <div className="text-center">
            <p className="text-sm text-slate-300">
              Enter a 0x wallet address or select any live Hyperliquid L1 trader below.
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Queries live clearinghouseState &amp; userFills across Core Perps and all active HIP-3 Perp DEX venues.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setAddr(OWNER_DEV_HYPE_ADDRESS)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-400/15 border border-amber-400/45 hover:bg-amber-400/25 text-[#F5C451] transition-colors tabular"
            >
              <Crown size={12} />
              <span>Dev Wallet (HYPE)</span>
              <span className="font-mono text-[10px] text-amber-200/80">{short(OWNER_DEV_HYPE_ADDRESS)}</span>
            </button>
            {topLiveWhales.map((w: any) => (
              <button
                key={w.ethAddress}
                type="button"
                onClick={() => setAddr(w.ethAddress)}
                className="px-3 py-1.5 rounded-lg text-xs bg-white/[0.03] border border-white/[0.08] hover:border-emerald-400/40 hover:bg-white/[0.06] text-slate-200 transition-colors tabular"
              >
                <span className="font-semibold text-white">{w.displayName || short(w.ethAddress)}</span>
                <span className="text-slate-400 ml-1.5">{usd(+w.accountValue)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <p className="text-xs text-rose-400">{error}</p>}

      {valid && loading && !dexWallets && (
        <div className="surface p-8 text-center text-xs text-slate-400">
          Querying clearinghouse state across {dexs.length || 1} Perp DEX venues…
        </div>
      )}

      {valid && dexWallets && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="surface px-4 py-3">
              <div className="text-xs text-slate-400">Combined Account Value</div>
              <div className="text-xl font-semibold tabular text-white mt-1">{usd(totals.equity)}</div>
              <div className="text-xs text-slate-500 mt-0.5">{dexWallets.length} active DEX margin accounts</div>
            </div>
            <div className="surface px-4 py-3">
              <div className="text-xs text-slate-400">Total Position Notional</div>
              <div className="text-xl font-semibold tabular text-white mt-1">{usd(totals.notional)}</div>
              <div className="text-xs text-slate-500 mt-0.5">{allPositions.length} open positions</div>
            </div>
            <div className="surface px-4 py-3">
              <div className="text-xs text-slate-400">Margin Used</div>
              <div className="text-xl font-semibold tabular text-white mt-1">{usd(totals.margin)}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                {totals.equity > 0 ? `${((totals.margin / totals.equity) * 100).toFixed(1)}% utilization` : '—'}
              </div>
            </div>
            <div className="surface px-4 py-3">
              <div className="text-xs text-slate-400">Unrealized PnL</div>
              <div className={`text-xl font-semibold tabular mt-1 ${pc(totals.uPnl)}`}>
                {usd(totals.uPnl)}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Across all open perps</div>
            </div>
          </div>

          {/* Open Positions */}
          <div className="surface overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.08]">
              <h3 className="text-sm font-semibold text-white">Open Perp Positions</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-white/[0.06]">
                    <th>Market</th>
                    <th>DEX</th>
                    <th>Side</th>
                    <th className="text-right">Size</th>
                    <th className="text-right">Entry</th>
                    <th className="text-right">Notional</th>
                    <th className="text-right">uPnL</th>
                    <th className="text-right">Lev</th>
                    <th className="text-right">Liq Price</th>
                    <th className="text-right">Trade</th>
                  </tr>
                </thead>
                <tbody>
                  {allPositions.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-slate-500">
                        No open perpetual positions on Core or HIP-3 Perp DEXes.
                      </td>
                    </tr>
                  ) : (
                    allPositions.map((p, idx) => {
                      const isLong = +p.szi > 0;
                      return (
                        <tr
                          key={`${p.coin}-${idx}`}
                          onClick={() => onPickCoin(p.coin)}
                          className="hover:bg-white/[0.03] cursor-pointer"
                        >
                          <td className="font-semibold text-white">{p.coin}</td>
                          <td className="text-xs text-slate-400">{p.dexLabel}</td>
                          <td className={isLong ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                            {isLong ? 'LONG' : 'SHORT'}
                          </td>
                          <td className="text-right tabular text-slate-200">{Math.abs(+p.szi)}</td>
                          <td className="text-right tabular text-slate-200">{fmtPx(+p.entryPx)}</td>
                          <td className="text-right tabular text-slate-200">{usd(+p.positionValue)}</td>
                          <td className={`text-right tabular font-medium ${pc(+p.unrealizedPnl)}`}>
                            {usd(+p.unrealizedPnl)}
                          </td>
                          <td className="text-right tabular text-slate-300">{p.leverage?.value}x</td>
                          <td className="text-right tabular text-slate-400">
                            {p.liquidationPx ? fmtPx(+p.liquidationPx) : '—'}
                          </td>
                          <td className="text-right" onClick={e => e.stopPropagation()}>
                            <a
                              href={tradeUrl(p.coin)}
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

          {/* Recent Fills */}
          {!!fills?.length && (
            <div className="surface overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.08]">
                <h3 className="text-sm font-semibold text-white">Recent Fills (Last 25)</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-white/[0.06]">
                      <th>Time</th>
                      <th>Market</th>
                      <th>Direction</th>
                      <th className="text-right">Size @ Price</th>
                      <th className="text-right">Closed PnL</th>
                      <th className="text-right">L1 Tx Proof</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fills.slice(0, 25).map((f: any, idx: number) => (
                      <tr
                        key={`${f.tid || idx}`}
                        onClick={() => onPickCoin(f.coin)}
                        className="hover:bg-white/[0.03] cursor-pointer"
                      >
                        <td className="text-xs text-slate-400 tabular">
                          {new Date(f.time).toLocaleString()}
                        </td>
                        <td className="font-semibold text-white">{f.coin}</td>
                        <td className="text-xs text-slate-300">{f.dir}</td>
                        <td className="text-right tabular text-slate-200">
                          {f.sz} @ {fmtPx(+f.px)}
                        </td>
                        <td className={`text-right tabular ${+f.closedPnl ? pc(+f.closedPnl) : 'text-slate-500'}`}>
                          {+f.closedPnl ? usd(+f.closedPnl) : '—'}
                        </td>
                        <td className="text-right tabular text-xs" onClick={e => e.stopPropagation()}>
                          {f.hash ? (
                            <div className="inline-flex items-center gap-2">
                              {onInspectTx ? (
                                <button
                                  type="button"
                                  onClick={() => onInspectTx(f.hash)}
                                  className="text-emerald-400 hover:text-emerald-300 underline decoration-white/20 underline-offset-2"
                                  title="Inspect block & action payload on Hyperliquid L1 RPC"
                                >
                                  {short(f.hash)}
                                </button>
                              ) : (
                                <span className="text-slate-400">{short(f.hash)}</span>
                              )}
                              <a
                                href={explorerTxUrl(f.hash)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-slate-400 hover:text-white"
                                title="Open in app.hyperliquid.xyz/explorer"
                              >
                                <ArrowUpRight size={11} />
                              </a>
                            </div>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
