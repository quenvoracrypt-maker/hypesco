import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, RefreshCw, Star } from 'lucide-react';
import {
  explorerAddressUrl,
  fmtPx,
  getAllDexWallets,
  getFills,
  getLeaderboard,
  pc,
  short,
  tradeUrl,
  usd,
  type ClearinghousePosition,
  type Market,
  type PerpDex,
} from '../api';
import { useLocal, usePoll } from '../hooks';

interface WhaleCopySignalsProps {
  markets: Market[];
  dexs: PerpDex[];
  onInspectWallet: (addr: string) => void;
  onPickCoin: (coin: string) => void;
}

interface WhaleEdgeStats {
  totalClosed: number;
  wins: number;
  losses: number;
  winRate: number; // 0..1
  avgWin: number;
  avgLoss: number;
  payoffB: number; // avgWin / avgLoss
  rawKelly: number; // uncapped f* in 0..1
  hasSample: boolean;
}

interface ActiveCopySignal {
  id: string;
  address: string;
  displayName: string | null;
  isFollowed: boolean;
  accountValue: number;
  whaleWeekRoiPct: number;
  coin: string;
  dexLabel: string;
  side: 'LONG' | 'SHORT';
  entryPx: number;
  livePx: number;
  whaleNotional: number;
  whaleMargin: number;
  whaleLev: number;
  maxLev: number;
  whaleUpnl: number;
  whaleRoePct: number;
  whaleAllocPct: number;
  edge: WhaleEdgeStats;
  fullKellyPct: number; // capped 0..100
  scaledKellyPct: number; // user fractional kelly * alloc
  copyMarginUsd: number;
  copyNotionalUsd: number;
  copyTokens: number;
  status: 'STRONG COPY' | 'MODERATE' | 'LOW SAMPLE' | 'NO EDGE';
}

function computeWhaleEdge(fills: any[]): WhaleEdgeStats {
  const closed = (fills || []).filter((f: any) => Number.isFinite(+f.closedPnl) && +f.closedPnl !== 0);
  let wins = 0;
  let losses = 0;
  let sumWin = 0;
  let sumLoss = 0;

  for (const f of closed) {
    const pnl = +f.closedPnl;
    if (pnl > 0) {
      wins++;
      sumWin += pnl;
    } else if (pnl < 0) {
      losses++;
      sumLoss += Math.abs(pnl);
    }
  }

  const totalClosed = wins + losses;
  const hasSample = totalClosed >= 5 && wins > 0 && losses > 0;
  const winRate = totalClosed > 0 ? wins / totalClosed : 0;
  const avgWin = wins > 0 ? sumWin / wins : 0;
  const avgLoss = losses > 0 ? Math.max(1e-6, sumLoss / losses) : 0;
  const payoffB = hasSample ? Math.min(8, avgWin / avgLoss) : losses > 0 ? avgWin / avgLoss : 0;

  if (hasSample) {
    const rawKelly = Math.max(0, winRate - (1 - winRate) / payoffB);
    return { totalClosed, wins, losses, winRate, avgWin, avgLoss, payoffB, rawKelly, hasSample: true };
  }

  // Strictly empirical: do not fabricate priors when fewer than 5 closed on-chain fills exist
  return {
    totalClosed,
    wins,
    losses,
    winRate,
    avgWin,
    avgLoss,
    payoffB,
    rawKelly: 0,
    hasSample: false,
  };
}

export function WhaleCopySignals({
  markets,
  dexs,
  onInspectWallet,
  onPickCoin,
}: WhaleCopySignalsProps) {
  const { data: leaderboard, loading: lbLoading } = usePoll(getLeaderboard, 0, []);
  const [follow] = useLocal<string[]>('hs_follow', []);
  const [bankroll, setBankroll] = useLocal<number>('hs_kelly_bankroll', 5000);
  const [kellyMult, setKellyMult] = useLocal<number>('hs_kelly_mult', 0.5);
  const [maxSingleCapPct, setMaxSingleCapPct] = useLocal<number>('hs_kelly_cap', 20);
  const [scope, setScope] = useState<'all' | 'positive' | 'followed'>('all');

  const [scanning, setScanning] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [rawSignals, setRawSignals] = useState<
    Array<{
      address: string;
      displayName: string | null;
      isFollowed: boolean;
      accountValue: number;
      weekRoi: number;
      edge: WhaleEdgeStats;
      positions: Array<ClearinghousePosition & { dexLabel: string; dexEquity: number }>;
    }>
  >([]);

  const marketMap = useMemo(() => {
    const map = new Map<string, Market>();
    for (const m of markets) map.set(m.coin, m);
    return map;
  }, [markets]);

  // Pick top 8 active profitable whales + any followed whales
  const targetWhales = useMemo(() => {
    const followedSet = new Set(follow.map(a => a.toLowerCase()));
    const list: Array<{ address: string; displayName: string | null; accountValue: number; weekRoi: number }> = [];
    const seen = new Set<string>();

    // Always prioritize followed whales from leaderboard first
    for (const r of leaderboard || []) {
      const addr = (r.ethAddress || '').toLowerCase();
      if (!addr || !followedSet.has(addr) || seen.has(addr)) continue;
      seen.add(addr);
      const perf = Object.fromEntries(r.windowPerformances || []);
      const weekRoi = +(perf.week?.roi || perf.day?.roi || 0);
      list.push({
        address: r.ethAddress,
        displayName: r.displayName || null,
        accountValue: +r.accountValue || 0,
        weekRoi,
      });
    }

    // Add followed addresses not on leaderboard
    for (const addr of follow) {
      if (!seen.has(addr.toLowerCase())) {
        seen.add(addr.toLowerCase());
        list.push({ address: addr, displayName: null, accountValue: 0, weekRoi: 0 });
      }
    }

    // Fill remaining slots up to 8 with highest-PnL active whales (accountValue >= $250K)
    const ranked = [...(leaderboard || [])]
      .filter(r => +r.accountValue >= 250000)
      .map(r => {
        const perf = Object.fromEntries(r.windowPerformances || []);
        const dayPnl = +(perf.day?.pnl || 0);
        const weekPnl = +(perf.week?.pnl || 0);
        const weekRoi = +(perf.week?.roi || perf.day?.roi || 0);
        return { r, score: dayPnl + weekPnl * 0.4, weekRoi };
      })
      .sort((a, b) => b.score - a.score);

    for (const item of ranked) {
      if (list.length >= 8) break;
      const addr = (item.r.ethAddress || '').toLowerCase();
      if (!addr || seen.has(addr)) continue;
      seen.add(addr);
      list.push({
        address: item.r.ethAddress,
        displayName: item.r.displayName || null,
        accountValue: +item.r.accountValue || 0,
        weekRoi: item.weekRoi,
      });
    }

    return list;
  }, [leaderboard, follow]);

  const scanWhales = useCallback(async () => {
    if (!targetWhales.length) return;
    setScanning(true);
    try {
      const results = await Promise.allSettled(
        targetWhales.map(async w => {
          const [wallets, fills] = await Promise.all([
            getAllDexWallets(w.address, dexs),
            getFills(w.address),
          ]);
          const totalEquity = wallets.reduce((s, d) => s + d.accountValue, 0) || w.accountValue;
          const positions = wallets.flatMap(d =>
            d.positions.map(p => ({
              ...p,
              dexLabel: d.dexLabel,
              dexEquity: d.accountValue || totalEquity,
            }))
          );
          const edge = computeWhaleEdge(fills);
          return {
            address: w.address,
            displayName: w.displayName,
            isFollowed: follow.some(f => f.toLowerCase() === w.address.toLowerCase()),
            accountValue: totalEquity,
            weekRoi: w.weekRoi,
            edge,
            positions,
          };
        })
      );

      const ok = results
        .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled')
        .map(r => r.value);
      setRawSignals(ok);
      setLastUpdated(Date.now());
    } finally {
      setScanning(false);
    }
  }, [targetWhales, dexs, follow]);

  useEffect(() => {
    scanWhales();
    const id = window.setInterval(scanWhales, 30000);
    return () => clearInterval(id);
  }, [scanWhales]);

  const signals: ActiveCopySignal[] = useMemo(() => {
    const out: ActiveCopySignal[] = [];

    for (const w of rawSignals) {
      for (const p of w.positions) {
        const szi = +p.szi;
        if (!szi) continue;

        const m = marketMap.get(p.coin);
        const livePx = m?.px || +p.entryPx || 0;
        const whaleNotional = Math.abs(+p.positionValue || szi * livePx);
        const whaleMargin = Math.max(0, +p.marginUsed || whaleNotional / Math.max(1, p.leverage?.value || 1));
        const whaleLev = p.leverage?.value || (whaleMargin > 0 ? whaleNotional / whaleMargin : 1);
        const whaleAllocPct = w.accountValue > 0 ? Math.min(100, (whaleMargin / w.accountValue) * 100) : 10;

        // Kelly Criterion f* = p - (1 - p) / b
        const fullKellyPct = Math.min(100, w.edge.rawKelly * 100);
        // Fractional Kelly weighted gently by user cap
        const scaledKellyPct = Math.min(maxSingleCapPct, fullKellyPct * kellyMult);
        const copyMarginUsd = bankroll * (scaledKellyPct / 100);
        const maxLev = m?.maxLev || 50;
        const copyLev = Math.min(maxLev, Math.max(1, Math.round(whaleLev)));
        const copyNotionalUsd = copyMarginUsd * copyLev;
        const copyTokens = livePx > 0 ? copyNotionalUsd / livePx : 0;

        let status: ActiveCopySignal['status'] = 'NO EDGE';
        if (fullKellyPct <= 0) {
          status = 'NO EDGE';
        } else if (!w.edge.hasSample) {
          status = 'LOW SAMPLE';
        } else if (fullKellyPct >= 8 && +p.unrealizedPnl >= 0) {
          status = 'STRONG COPY';
        } else {
          status = 'MODERATE';
        }

        out.push({
          id: `${w.address}-${p.coin}`,
          address: w.address,
          displayName: w.displayName,
          isFollowed: w.isFollowed,
          accountValue: w.accountValue,
          whaleWeekRoiPct: w.weekRoi * 100,
          coin: p.coin,
          dexLabel: p.dexLabel,
          side: szi > 0 ? 'LONG' : 'SHORT',
          entryPx: +p.entryPx || livePx,
          livePx,
          whaleNotional,
          whaleMargin,
          whaleLev,
          maxLev,
          whaleUpnl: +p.unrealizedPnl || 0,
          whaleRoePct: (+p.returnOnEquity || 0) * 100,
          whaleAllocPct,
          edge: w.edge,
          fullKellyPct,
          scaledKellyPct,
          copyMarginUsd,
          copyNotionalUsd,
          copyTokens,
          status,
        });
      }
    }

    return out
      .filter(s => {
        if (scope === 'positive') return s.fullKellyPct > 0;
        if (scope === 'followed') return s.isFollowed;
        return true;
      })
      .sort((a, b) => {
        if (a.fullKellyPct !== b.fullKellyPct) return b.fullKellyPct - a.fullKellyPct;
        return b.whaleNotional - a.whaleNotional;
      });
  }, [rawSignals, marketMap, bankroll, kellyMult, maxSingleCapPct, scope]);

  // Aggregate multi-whale consensus per coin + side
  const consensus = useMemo(() => {
    const groups = new Map<
      string,
      { coin: string; side: 'LONG' | 'SHORT'; count: number; totalNotional: number; avgKellyPct: number }
    >();
    for (const s of signals) {
      if (s.fullKellyPct <= 0) continue;
      const key = `${s.coin}:${s.side}`;
      const existing = groups.get(key) || {
        coin: s.coin,
        side: s.side,
        count: 0,
        totalNotional: 0,
        avgKellyPct: 0,
      };
      existing.count += 1;
      existing.totalNotional += s.whaleNotional;
      existing.avgKellyPct =
        (existing.avgKellyPct * (existing.count - 1) + s.scaledKellyPct) / existing.count;
      groups.set(key, existing);
    }
    return Array.from(groups.values())
      .sort((a, b) => b.count - a.count || b.totalNotional - a.totalNotional)
      .slice(0, 6);
  }, [signals]);

  return (
    <div className="surface overflow-hidden">
      {/* Header & Kelly Controls */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-white">
              Whale Copy-Trading Signal Tracker (Kelly Criterion)
            </h3>
            <span className="text-xs text-slate-400 tabular">
              {scanning ? 'Syncing wallets…' : `${rawSignals.length} whales tracked`}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Live open whale positions across Core & HIP-3 DEXs ·{' '}
            <span className="tabular text-slate-300">f* = p − (1 − p) / b</span> from empirical closed fills
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-400">
            <span>Bankroll ($)</span>
            <input
              type="number"
              min={100}
              step={100}
              value={bankroll}
              onChange={e => setBankroll(Math.max(0, +e.target.value))}
              className="w-24 px-2 py-1 rounded-md text-xs bg-white/[0.03] border border-white/[0.08] text-white tabular focus:outline-none focus:border-emerald-400/50"
            />
          </label>

          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.06] text-xs">
            {[
              [0.25, '0.25x Kelly'],
              [0.5, '0.5x Kelly'],
              [1, '1.0x Full'],
            ].map(([mult, label]) => (
              <button
                key={mult}
                onClick={() => setKellyMult(mult as number)}
                className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  kellyMult === mult ? 'bg-emerald-400/15 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            value={maxSingleCapPct}
            onChange={e => setMaxSingleCapPct(+e.target.value)}
            className="px-2.5 py-1 rounded-lg text-xs bg-[#0d1118] border border-white/[0.08] text-slate-200 tabular focus:outline-none focus:border-emerald-400/50"
            title="Maximum capital % per copy signal"
          >
            <option value={10}>Cap 10% / trade</option>
            <option value={20}>Cap 20% / trade</option>
            <option value={35}>Cap 35% / trade</option>
            <option value={100}>Uncapped</option>
          </select>

          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.06] text-xs">
            {(
              [
                ['all', 'All'],
                ['positive', 'Edge > 0'],
                ['followed', 'Followed'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setScope(id)}
                className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  scope === id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            onClick={scanWhales}
            disabled={scanning}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border border-white/[0.08] text-slate-300 hover:bg-white/[0.05] disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={12} className={scanning ? 'animate-spin' : ''} />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* Multi-Whale Consensus Strip */}
      {consensus.length > 0 && (
        <div className="px-4 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400 mr-1">Active Consensus:</span>
          {consensus.map(c => (
            <button
              key={`${c.coin}-${c.side}`}
              onClick={() => onPickCoin(c.coin)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.03] border border-white/[0.07] hover:bg-white/[0.07] transition-colors tabular"
            >
              <span className={c.side === 'LONG' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                {c.side}
              </span>
              <span className="font-semibold text-white">{c.coin}</span>
              <span className="text-slate-400">
                {c.count}w · {usd(c.totalNotional)} · Kelly {c.avgKellyPct.toFixed(1)}%
              </span>
            </button>
          ))}
          {lastUpdated && (
            <span className="ml-auto text-[11px] text-slate-500 tabular">
              Updated {new Date(lastUpdated).toLocaleTimeString()}
            </span>
          )}
        </div>
      )}

      {/* Copy-Trading Kelly Table */}
      <div className="overflow-x-auto max-h-[420px]">
        <table className="w-full">
          <thead className="sticky top-0 bg-[#0d1118] z-10">
            <tr className="border-b border-white/[0.06]">
              <th>Whale</th>
              <th>Market</th>
              <th>Signal</th>
              <th className="text-right">Entry / Mark</th>
              <th className="text-right">Whale Pos</th>
              <th className="text-right">Win% / Payoff (b)</th>
              <th className="text-right">Full f*</th>
              <th className="text-right">Copy Margin ({kellyMult}x)</th>
              <th className="text-right">Copy Size</th>
              <th className="text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {(lbLoading || scanning) && signals.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-10 text-center text-xs text-slate-500">
                  Scanning live leaderboard & followed whale positions across Hyperliquid…
                </td>
              </tr>
            ) : signals.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-10 text-center text-xs text-slate-500">
                  No active whale positions match your current filter. Star traders in Leaderboard below to monitor them.
                </td>
              </tr>
            ) : (
              signals.map(s => (
                <tr
                  key={s.id}
                  onClick={() => onPickCoin(s.coin)}
                  className="hover:bg-white/[0.03] cursor-pointer"
                >
                  <td onClick={e => e.stopPropagation()}>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => onInspectWallet(s.address)}
                        className="text-left group"
                      >
                        <div className="flex items-center gap-1 font-medium text-white group-hover:text-emerald-300">
                          {s.isFollowed && <Star size={11} className="fill-amber-300 text-amber-300 shrink-0" />}
                          <span className="truncate max-w-[125px]">{s.displayName || short(s.address)}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 tabular">
                          Eq {usd(s.accountValue)}
                        </div>
                      </button>
                      <a
                        href={explorerAddressUrl(s.address)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Verify ${s.address} on Hyperliquid L1 Explorer`}
                        className="text-slate-500 hover:text-emerald-300 shrink-0"
                      >
                        <ArrowUpRight size={12} />
                      </a>
                    </div>
                  </td>

                  <td>
                    <div className="font-semibold text-white">{s.coin}</div>
                    <div className="text-[11px] text-slate-500">{s.dexLabel}</div>
                  </td>

                  <td>
                    <div
                      className={`font-semibold text-xs ${
                        s.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {s.side} {s.whaleLev.toFixed(0)}x
                    </div>
                    <div
                      className={`text-[10px] font-medium ${
                        s.status === 'STRONG COPY'
                          ? 'text-emerald-300'
                          : s.status === 'MODERATE'
                          ? 'text-sky-300'
                          : s.status === 'LOW SAMPLE'
                          ? 'text-amber-300'
                          : 'text-slate-500'
                      }`}
                    >
                      {s.status}
                    </div>
                  </td>

                  <td className="text-right tabular">
                    <div className="text-slate-200">{fmtPx(s.entryPx)}</div>
                    <div className="text-[11px] text-slate-500">Mark {fmtPx(s.livePx)}</div>
                  </td>

                  <td className="text-right tabular">
                    <div className="text-slate-200">{usd(s.whaleNotional)}</div>
                    <div className={`text-[11px] ${pc(s.whaleUpnl)}`}>
                      {s.whaleUpnl >= 0 ? '+' : ''}{usd(s.whaleUpnl)} ({s.whaleRoePct >= 0 ? '+' : ''}{s.whaleRoePct.toFixed(1)}%)
                    </div>
                  </td>

                  <td className="text-right tabular">
                    <div className="text-slate-200">
                      {s.edge.totalClosed > 0
                        ? `${(s.edge.winRate * 100).toFixed(1)}% · ${s.edge.payoffB.toFixed(2)}x`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {s.edge.hasSample ? `${s.edge.totalClosed} closed fills` : `${s.edge.totalClosed}/5 fills`}
                    </div>
                  </td>

                  <td className="text-right tabular">
                    <span className={s.fullKellyPct > 0 ? 'text-emerald-400 font-medium' : 'text-slate-500'}>
                      {s.fullKellyPct.toFixed(1)}%
                    </span>
                  </td>

                  <td className="text-right tabular">
                    <div className="font-semibold text-white">
                      {s.scaledKellyPct > 0 ? usd(s.copyMarginUsd) : '$0.00'}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {s.scaledKellyPct.toFixed(1)}% equity
                    </div>
                  </td>

                  <td className="text-right tabular">
                    <div className="text-slate-200 font-medium">
                      {s.copyNotionalUsd > 0 ? usd(s.copyNotionalUsd) : '—'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {s.copyTokens > 0 ? `${s.copyTokens.toFixed(3)} ${mSymbol(s.coin)}` : 'Skip'}
                    </div>
                  </td>

                  <td className="text-right" onClick={e => e.stopPropagation()}>
                    <a
                      href={tradeUrl(s.coin)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300"
                    >
                      <span>Copy</span>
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
  );
}

function mSymbol(coin: string) {
  return coin.includes(':') ? coin.split(':')[1] : coin;
}
