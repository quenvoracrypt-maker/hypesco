import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Crown,
  Fuel,
  Loader2,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import {
  explorerAddressUrl,
  explorerTxUrl,
  fmtPx,
  getDevHypeWalletSnapshot,
  short,
  usd,
  type DevHypeWalletSnapshot,
} from '../api';
import { OWNER_DEV_HYPE_ADDRESS } from '../forumChat';

interface DevHypeWalletMonitorCardProps {
  compact?: boolean;
  onInspectAddress?: (addr: string) => void;
  active?: boolean;
}

function fmtRelativeTime(ms: number): string {
  if (!ms) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}d lalu`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}j lalu`;
  return new Date(ms).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
}

function fmtGasGwei(gwei: number): string {
  if (!Number.isFinite(gwei) || gwei <= 0) return '0 Gwei';
  if (gwei < 0.01) return `${gwei.toFixed(4)} Gwei`;
  if (gwei < 1) return `${gwei.toFixed(3)} Gwei`;
  return `${gwei.toFixed(2)} Gwei`;
}

function fmtTokenAmt(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (v >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return v.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

export function DevHypeWalletMonitorCard({
  compact = false,
  onInspectAddress,
  active = true,
}: DevHypeWalletMonitorCardProps) {
  const [snap, setSnap] = useState<DevHypeWalletSnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const next = await getDevHypeWalletSnapshot(OWNER_DEV_HYPE_ADDRESS);
      setSnap(next);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void loadSnapshot();
    const timer = window.setInterval(() => {
      void loadSnapshot();
    }, 20000);
    return () => window.clearInterval(timer);
  }, [active, loadSnapshot]);

  const spotHype = snap?.spotBalances.find(b => b.coin === 'HYPE')?.total ?? 0;
  const spotUsdc = snap?.spotBalances.find(b => b.coin === 'USDC')?.total ?? 0;

  return (
    <div className="rounded-xl border border-amber-400/35 bg-[#0c0f15] overflow-hidden">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.07] bg-amber-400/[0.05] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Crown size={14} className="text-[#F5C451] shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-bold text-[#F5C451]">
                Monitor On-Chain Wallet DEV (HYPE)
              </span>
              <span className="text-[10px] font-mono text-slate-400">
                Chain {snap?.chainId ?? 999}
              </span>
              {snap && (
                <span className="text-[10px] font-mono text-emerald-300">
                  {snap.evmOk ? `${snap.latencyMs}ms` : 'RPC err'}
                </span>
              )}
            </div>
            <div className="text-[10px] font-mono text-slate-400 truncate">
              {OWNER_DEV_HYPE_ADDRESS}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onInspectAddress && (
            <button
              type="button"
              onClick={() => onInspectAddress(OWNER_DEV_HYPE_ADDRESS)}
              className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-amber-400/15 hover:bg-amber-400/25 text-[#F5C451] border border-amber-400/40 transition-colors whitespace-nowrap"
            >
              Lacak L1
            </button>
          )}
          <a
            href={`https://purrsec.com/address/${OWNER_DEV_HYPE_ADDRESS}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-medium bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 border border-white/[0.09] transition-colors whitespace-nowrap"
          >
            <span>Purrsec</span>
            <ArrowUpRight size={10} />
          </a>
          <a
            href={explorerAddressUrl(OWNER_DEV_HYPE_ADDRESS)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-medium bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 border border-white/[0.09] transition-colors whitespace-nowrap"
          >
            <span>HL L1</span>
            <ArrowUpRight size={10} />
          </a>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSnapshot()}
            title="Segarkan data on-chain"
            className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 border border-white/[0.09] transition-colors disabled:opacity-50"
          >
            {loading ? (
              <Loader2 size={12} className="animate-spin text-amber-300" />
            ) : (
              <RefreshCw size={12} />
            )}
          </button>
        </div>
      </div>

      {/* Live Metrics Grid */}
      <div className="p-3 space-y-3">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 tabular-nums">
          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] px-3 py-2">
            <div className="flex items-center gap-1 text-[10px] text-slate-400">
              <Wallet size={11} className="text-[#F5C451]" />
              <span>Saldo HYPE (HyperEVM)</span>
            </div>
            <div className="text-sm font-bold text-white mt-0.5">
              {snap ? (snap.evmOk ? `${fmtTokenAmt(snap.hypeBalance)} HYPE` : '—') : 'Memuat…'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {snap?.evmOk ? `Nonce: ${snap.txCount} tx` : snap?.evmError || 'Menghubungkan RPC…'}
            </div>
          </div>

          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] px-3 py-2">
            <div className="flex items-center gap-1 text-[10px] text-slate-400">
              <Fuel size={11} className="text-emerald-400" />
              <span>Gas &amp; Blok HyperEVM</span>
            </div>
            <div className="text-sm font-bold text-emerald-300 mt-0.5">
              {snap ? (snap.evmOk ? fmtGasGwei(snap.gasPriceGwei) : '—') : 'Memuat…'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {snap?.evmOk ? `Blok #${snap.blockNumber.toLocaleString('en-US')}` : 'Menunggu blok…'}
            </div>
          </div>

          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] px-3 py-2">
            <div className="flex items-center gap-1 text-[10px] text-slate-400">
              <Activity size={11} className="text-sky-400" />
              <span>Ekuitas Perp L1</span>
            </div>
            <div className="text-sm font-bold text-white mt-0.5">
              {snap ? (snap.l1Ok ? usd(snap.perpAccountValue) : '—') : 'Memuat…'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {snap?.l1Ok ? (
                <>
                  {snap.perpOpenPositions} posisi · uPnL{' '}
                  <span
                    className={
                      snap.perpUnrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    {snap.perpUnrealizedPnl >= 0 ? '+' : ''}
                    {usd(snap.perpUnrealizedPnl)}
                  </span>
                </>
              ) : (
                snap?.l1Error || 'Memeriksa L1…'
              )}
            </div>
          </div>

          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] px-3 py-2">
            <div className="text-[10px] text-slate-400">Saldo Spot L1</div>
            <div className="text-sm font-bold text-white mt-0.5">
              {snap ? (snap.l1Ok ? `${fmtTokenAmt(spotHype)} HYPE` : '—') : 'Memuat…'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {snap?.l1Ok
                ? `USDC: ${fmtTokenAmt(spotUsdc)} · ${snap.spotBalances.length} aset`
                : 'Memeriksa spot…'}
            </div>
          </div>
        </div>

        {/* Non-compact extra: Spot balances list */}
        {!compact && snap?.l1Ok && snap.spotBalances.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[10px] text-slate-500 mr-1">Spot L1:</span>
            {snap.spotBalances.map(b => (
              <span
                key={b.coin}
                className="px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] font-mono text-[10px] text-slate-200 tabular-nums"
              >
                {b.coin}: <strong className="text-white">{fmtTokenAmt(b.total)}</strong>
              </span>
            ))}
          </div>
        )}

        {/* Recent L1 Fills */}
        {snap?.l1Ok && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span className="font-semibold text-slate-300">
                Aktivitas Fill Hyperliquid L1 Terbaru
              </span>
              <span>
                Update {snap.fetchedAtMs ? fmtRelativeTime(snap.fetchedAtMs) : '—'} · auto 20d
              </span>
            </div>

            {snap.recentFills.length === 0 ? (
              <div className="text-[11px] text-slate-500 px-2.5 py-2 rounded-lg bg-white/[0.02] border border-white/[0.05]">
                Belum ada riwayat fill perp/spot pada alamat {short(OWNER_DEV_HYPE_ADDRESS)} di Hyperliquid L1.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-white/[0.06]">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="bg-white/[0.02] border-b border-white/[0.06] text-slate-400">
                      <th className="py-1.5 px-2.5 text-left font-medium">Aset</th>
                      <th className="py-1.5 px-2 text-left font-medium">Arah</th>
                      <th className="py-1.5 px-2 text-right font-medium">Harga</th>
                      <th className="py-1.5 px-2 text-right font-medium">Ukuran</th>
                      <th className="py-1.5 px-2 text-right font-medium">PnL</th>
                      <th className="py-1.5 px-2.5 text-right font-medium">Waktu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04] tabular-nums">
                    {snap.recentFills.slice(0, compact ? 3 : 6).map((f, idx) => (
                      <tr key={`${f.hash}-${idx}`} className="hover:bg-white/[0.02]">
                        <td className="py-1.5 px-2.5 font-semibold text-white">{f.coin}</td>
                        <td
                          className={`py-1.5 px-2 font-mono font-semibold ${
                            f.side === 'B' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {f.side === 'B' ? 'BELI' : 'JUAL'}
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono text-slate-200">
                          ${fmtPx(f.px)}
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono text-slate-300">
                          {fmtTokenAmt(f.sz)}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right font-mono ${
                            f.closedPnl > 0
                              ? 'text-emerald-400'
                              : f.closedPnl < 0
                              ? 'text-rose-400'
                              : 'text-slate-500'
                          }`}
                        >
                          {f.closedPnl === 0 ? '—' : `${f.closedPnl > 0 ? '+' : ''}${usd(f.closedPnl)}`}
                        </td>
                        <td className="py-1.5 px-2.5 text-right text-slate-400 whitespace-nowrap">
                          {f.hash ? (
                            <a
                              href={explorerTxUrl(f.hash)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 hover:text-emerald-300"
                            >
                              <span>{fmtRelativeTime(f.time)}</span>
                              <ArrowUpRight size={10} />
                            </a>
                          ) : (
                            fmtRelativeTime(f.time)
                          )}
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
    </div>
  );
}
