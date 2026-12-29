import { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Cloud,
  CloudOff,
  Loader2,
  LogIn,
  RefreshCw,
  Tag,
} from 'lucide-react';
import {
  ENTRY_REASON_TAG_LIST,
  ENTRY_REASON_TAG_META,
  type EntryReasonTag,
} from '../userCloudSync';
import type { AutoExecutionOrder } from './AiQuantIntegrationTab';

export type CloudSyncStatus = 'local' | 'syncing' | 'synced' | 'error';

interface CloudSyncAndWeeklyReviewCardProps {
  executions: AutoExecutionOrder[];
  userEmail: string | null;
  userVerified: boolean;
  syncStatus: CloudSyncStatus;
  lastSyncedAtMs: number | null;
  syncError: string | null;
  onSignInGoogle: () => void;
  onManualSync: () => void;
  authBusy?: boolean;
}

function fmtSignedUsd(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  const abs = Math.abs(v);
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(2)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function CloudSyncAndWeeklyReviewCard({
  executions,
  userEmail,
  userVerified,
  syncStatus,
  lastSyncedAtMs,
  syncError,
  onSignInGoogle,
  onManualSync,
  authBusy = false,
}: CloudSyncAndWeeklyReviewCardProps) {
  const [scope, setScope] = useState<'7d' | 'all'>('7d');

  const review = useMemo(() => {
    const now = Date.now();
    const weekStart = now - SEVEN_DAYS_MS;
    const prevWeekStart = now - SEVEN_DAYS_MS * 2;

    const closed = executions.filter(e => e.status === 'CLOSED');
    const thisWeek = closed.filter(e => (e.closedAtMs ?? e.openedAtMs) >= weekStart);
    const prevWeek = closed.filter(e => {
      const ts = e.closedAtMs ?? e.openedAtMs;
      return ts >= prevWeekStart && ts < weekStart;
    });

    const weekPnl = thisWeek.reduce((sum, t) => sum + (t.realizedPnlUsd ?? 0), 0);
    const prevWeekPnl = prevWeek.reduce((sum, t) => sum + (t.realizedPnlUsd ?? 0), 0);
    const deltaPnl = weekPnl - prevWeekPnl;

    const weekWins = thisWeek.filter(t => (t.realizedPnlUsd ?? 0) > 0).length;
    const weekWinRate = thisWeek.length > 0 ? (weekWins / thisWeek.length) * 100 : 0;

    let tpCount = 0;
    let slCount = 0;
    let maxDdCount = 0;
    for (const t of thisWeek) {
      if (t.closeReason === 'TP_HIT') tpCount++;
      else if (t.closeReason === 'SL_HIT') slCount++;
      else if (t.closeReason === 'MAX_DD_HIT') maxDdCount++;
    }

    const activePool = scope === '7d' ? thisWeek : closed;
    const tagMap = new Map<
      EntryReasonTag,
      { tag: EntryReasonTag; count: number; wins: number; pnl: number }
    >();

    for (const t of activePool) {
      const tag: EntryReasonTag = t.entryTag ?? (t.mode === 'AUTO_FUSION' ? 'FUSION_AI' : 'MANUAL');
      const prev = tagMap.get(tag) ?? { tag, count: 0, wins: 0, pnl: 0 };
      const pnl = t.realizedPnlUsd ?? 0;
      prev.count += 1;
      if (pnl > 0) prev.wins += 1;
      prev.pnl += pnl;
      tagMap.set(tag, prev);
    }

    const tagRows = ENTRY_REASON_TAG_LIST.map(tag => {
      const row = tagMap.get(tag);
      return {
        tag,
        count: row?.count ?? 0,
        wins: row?.wins ?? 0,
        winRate: row && row.count > 0 ? (row.wins / row.count) * 100 : 0,
        pnl: +(row?.pnl ?? 0).toFixed(2),
      };
    })
      .filter(r => r.count > 0)
      .sort((a, b) => b.pnl - a.pnl);

    const bestTag = tagRows[0] ?? null;
    const maxAbsTagPnl = Math.max(1, ...tagRows.map(r => Math.abs(r.pnl)));
    const taggedCount = closed.filter(t => Boolean(t.entryTag)).length;

    return {
      totalClosed: closed.length,
      weekTrades: thisWeek.length,
      prevWeekTrades: prevWeek.length,
      weekPnl: +weekPnl.toFixed(2),
      prevWeekPnl: +prevWeekPnl.toFixed(2),
      deltaPnl: +deltaPnl.toFixed(2),
      weekWins,
      weekWinRate,
      tpCount,
      slCount,
      maxDdCount,
      tagRows,
      bestTag,
      maxAbsTagPnl,
      taggedCount,
    };
  }, [executions, scope]);

  const statusBadge =
    !userEmail || !userVerified ? (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-white/[0.06] text-slate-300 border border-white/[0.1]">
        <CloudOff size={10} />
        <span>Mode Lokal</span>
      </span>
    ) : syncStatus === 'syncing' ? (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-sky-400/15 text-sky-300 border border-sky-400/35">
        <Loader2 size={10} className="animate-spin" />
        <span>Menyinkronkan...</span>
      </span>
    ) : syncStatus === 'error' ? (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/35">
        <CloudOff size={10} />
        <span>Offline / Gagal</span>
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-400/15 text-emerald-300 border border-emerald-400/35">
        <CheckCircle2 size={10} />
        <span>Cloud Aktif</span>
      </span>
    );

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
      {/* Header / Cloud Sync Bar */}
      <div className="px-4 py-2.5 border-b border-white/[0.07] bg-[#080b12]/85 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-sky-400/15 border border-sky-400/35 text-sky-300 flex items-center justify-center shrink-0">
            <Cloud size={14} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs sm:text-sm font-semibold text-white tracking-tight">
                Evaluasi Mingguan, Tag Entry &amp; Cloud Sync
              </h3>
              {statusBadge}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {userEmail && userVerified
                ? `Tersinkron ke ${userEmail} (Jurnal, Tag, Watchlist, Alert & Risk Guard)${
                    lastSyncedAtMs
                      ? ` · ${new Date(lastSyncedAtMs).toLocaleTimeString('id-ID', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : ''
                  }`
                : 'Data tersimpan aman offline di browser. Masuk Google untuk sinkron lintas perangkat.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          {!userEmail ? (
            <button
              type="button"
              disabled={authBusy}
              onClick={onSignInGoogle}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-[#2962ff]/20 hover:bg-[#2962ff]/30 text-[#9fc0ff] border border-[#2962ff]/45 transition-colors disabled:opacity-50"
            >
              {authBusy ? <Loader2 size={12} className="animate-spin" /> : <LogIn size={12} />}
              <span>Masuk Google</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={syncStatus === 'syncing' || !userVerified}
              onClick={onManualSync}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.1] transition-colors disabled:opacity-45"
            >
              <RefreshCw size={12} className={syncStatus === 'syncing' ? 'animate-spin' : ''} />
              <span>Sinkron Sekarang</span>
            </button>
          )}
        </div>
      </div>

      {syncError && (
        <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/25 text-[11px] text-rose-200">
          Sinkronisasi tertunda (data lokal tetap aman): {syncError}
        </div>
      )}

      {/* Body */}
      <div className="p-3.5 space-y-3">
        {/* 4 Compact Weekly KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 tabular-nums">
          <div className="rounded-lg bg-[#080b12] border border-white/[0.07] p-2.5">
            <div className="flex items-center gap-1 text-[10px] text-slate-400">
              <Calendar size={10} />
              <span>PnL 7 Hari</span>
            </div>
            <div
              className={`text-base font-bold mt-0.5 ${
                review.weekPnl > 0
                  ? 'text-emerald-400'
                  : review.weekPnl < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
              }`}
            >
              {fmtSignedUsd(review.weekPnl)}
            </div>
            <div className="text-[10px] text-slate-500">
              vs 7h lalu:{' '}
              <span
                className={
                  review.deltaPnl > 0
                    ? 'text-emerald-300'
                    : review.deltaPnl < 0
                    ? 'text-rose-300'
                    : 'text-slate-400'
                }
              >
                {fmtSignedUsd(review.deltaPnl)}
              </span>
            </div>
          </div>

          <div className="rounded-lg bg-[#080b12] border border-white/[0.07] p-2.5">
            <div className="text-[10px] text-slate-400">Win Rate 7 Hari</div>
            <div className="text-base font-bold text-white mt-0.5">
              {review.weekTrades > 0 ? `${review.weekWinRate.toFixed(0)}%` : '—'}
            </div>
            <div className="text-[10px] text-slate-500">
              {review.weekWins} menang / {review.weekTrades} ditutup
            </div>
          </div>

          <div className="rounded-lg bg-[#080b12] border border-white/[0.07] p-2.5">
            <div className="text-[10px] text-slate-400">Disiplin Exit (7 Hari)</div>
            <div className="text-sm font-bold text-white mt-1 flex flex-wrap items-center gap-x-2">
              <span className="text-emerald-300">TP {review.tpCount}</span>
              <span className="text-rose-300">SL {review.slCount}</span>
              <span className="text-amber-300">DD {review.maxDdCount}</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {review.taggedCount}/{review.totalClosed} trade sudah diberi tag
            </div>
          </div>

          <div className="rounded-lg bg-[#080b12] border border-white/[0.07] p-2.5">
            <div className="flex items-center gap-1 text-[10px] text-slate-400">
              <Tag size={10} />
              <span>Setup Terbaik</span>
            </div>
            {review.bestTag ? (
              <>
                <div className="text-sm font-bold text-white mt-0.5 truncate">
                  {ENTRY_REASON_TAG_META[review.bestTag.tag].shortLabel}
                </div>
                <div
                  className={`text-[10px] ${
                    review.bestTag.pnl >= 0 ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {fmtSignedUsd(review.bestTag.pnl)} · {review.bestTag.winRate.toFixed(0)}% WR
                </div>
              </>
            ) : (
              <>
                <div className="text-sm font-bold text-slate-400 mt-0.5">Belum ada</div>
                <div className="text-[10px] text-slate-500">Pilih tag saat entry / di tabel</div>
              </>
            )}
          </div>
        </div>

        {/* Breakdown per Entry Reason Tag */}
        <div className="rounded-lg bg-[#080b12] border border-white/[0.07] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="text-[11px] font-semibold text-slate-200">
              Performa per Tag Alasan Entry
            </div>
            <div className="inline-flex p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-[10px]">
              <button
                type="button"
                onClick={() => setScope('7d')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  scope === '7d' ? 'bg-[#2962ff]/30 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                7 Hari
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  scope === 'all' ? 'bg-[#2962ff]/30 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Semua
              </button>
            </div>
          </div>

          {review.tagRows.length === 0 ? (
            <p className="text-[11px] text-slate-500 py-1">
              Belum ada trade tertutup pada periode ini. Beri tag alasan entry di cockpit atau tabel jurnal agar evaluasi mingguan otomatis muncul.
            </p>
          ) : (
            <div className="space-y-2">
              {review.tagRows.map(row => {
                const meta = ENTRY_REASON_TAG_META[row.tag];
                const barPct = Math.min(100, (Math.abs(row.pnl) / review.maxAbsTagPnl) * 100);
                return (
                  <div
                    key={row.tag}
                    className="grid grid-cols-12 items-center gap-2 text-[11px] tabular-nums"
                  >
                    <div className="col-span-5 sm:col-span-4 flex items-center gap-1.5 min-w-0">
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border shrink-0 ${meta.colorClass}`}
                      >
                        {meta.shortLabel}
                      </span>
                      <span className="text-slate-400 truncate hidden sm:inline">
                        {row.count} trade · {row.winRate.toFixed(0)}%
                      </span>
                    </div>
                    <div className="col-span-4 sm:col-span-5 h-2 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          row.pnl >= 0 ? 'bg-emerald-400' : 'bg-rose-400'
                        }`}
                        style={{ width: `${Math.max(4, barPct)}%` }}
                      />
                    </div>
                    <div
                      className={`col-span-3 text-right font-semibold ${
                        row.pnl > 0
                          ? 'text-emerald-400'
                          : row.pnl < 0
                          ? 'text-rose-400'
                          : 'text-slate-300'
                      }`}
                    >
                      {fmtSignedUsd(row.pnl)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
