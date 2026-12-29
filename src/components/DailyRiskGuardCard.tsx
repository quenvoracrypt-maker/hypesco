import {
  AlertTriangle,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';

export interface DailyGuardLockState {
  dayKey: string;
  reason: 'LOSS_LIMIT' | 'CONSECUTIVE_LOSSES';
  message: string;
  triggeredAtMs: number;
  pnlAtLockUsd: number;
  lossStreakAtLock: number;
}

interface DailyRiskGuardCardProps {
  dayKey: string;
  enabled: boolean;
  onToggleEnabled: (next: boolean) => void;
  equityUsd: number;
  dailyLossLimitPct: number;
  onChangeLossLimitPct: (pct: number) => void;
  maxConsecutiveLosses: number;
  onChangeMaxConsecutiveLosses: (count: number) => void;
  todayRealizedPnlUsd: number;
  openUnrealizedPnlUsd: number;
  todayTradesCount: number;
  todayLossStreak: number;
  perTradeMaxDdPct: number;
  perTradeTpPct: number;
  lockState: DailyGuardLockState | null;
  autoArmed: boolean;
  onUnlockToday: () => void;
}

function fmtSignedUsd(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  const abs = Math.abs(v);
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(2)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

export function DailyRiskGuardCard({
  dayKey,
  enabled,
  onToggleEnabled,
  equityUsd,
  dailyLossLimitPct,
  onChangeLossLimitPct,
  maxConsecutiveLosses,
  onChangeMaxConsecutiveLosses,
  todayRealizedPnlUsd,
  openUnrealizedPnlUsd,
  todayTradesCount,
  todayLossStreak,
  perTradeMaxDdPct,
  perTradeTpPct,
  lockState,
  autoArmed,
  onUnlockToday,
}: DailyRiskGuardCardProps) {
  const limitUsd = Math.max(10, (Math.max(50, equityUsd) * Math.max(1, dailyLossLimitPct)) / 100);
  const totalTodayPnl = todayRealizedPnlUsd + openUnrealizedPnlUsd;
  const currentLossUsd = totalTodayPnl < 0 ? Math.abs(totalTodayPnl) : 0;
  const usedPct = Math.min(100, (currentLossUsd / limitUsd) * 100);
  const remainingUsd = Math.max(0, limitUsd - currentLossUsd);
  const targetRr = perTradeMaxDdPct > 0 ? perTradeTpPct / perTradeMaxDdPct : 2;

  const isLocked = Boolean(lockState && lockState.dayKey === dayKey);
  const isWarning = !isLocked && enabled && usedPct >= 65;

  const barColor = isLocked
    ? 'bg-rose-500'
    : usedPct >= 85
    ? 'bg-rose-400'
    : usedPct >= 60
    ? 'bg-amber-400'
    : 'bg-emerald-400';

  const borderClass = isLocked
    ? 'border-rose-500/50 bg-rose-500/[0.06]'
    : isWarning
    ? 'border-amber-400/40 bg-amber-400/[0.04]'
    : 'border-white/[0.08] bg-[#0b0f17]';

  return (
    <div className={`rounded-xl border overflow-hidden transition-colors ${borderClass}`}>
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-white/[0.07] bg-[#080b12]/80 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
              isLocked
                ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                : isWarning
                ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                : 'bg-emerald-400/15 border-emerald-400/35 text-emerald-400'
            }`}
          >
            {isLocked ? (
              <Lock size={14} />
            ) : isWarning ? (
              <ShieldAlert size={14} />
            ) : (
              <ShieldCheck size={14} />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs sm:text-sm font-semibold text-white tracking-tight">
                Proteksi Batas Rugi Harian (Daily Risk Guard)
              </h3>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                  isLocked
                    ? 'bg-rose-500/20 text-rose-200 border-rose-500/45'
                    : !enabled
                    ? 'bg-white/[0.06] text-slate-400 border-white/[0.1]'
                    : isWarning
                    ? 'bg-amber-400/15 text-amber-200 border-amber-400/40'
                    : 'bg-emerald-400/15 text-emerald-200 border-emerald-400/35'
                }`}
              >
                {isLocked
                  ? 'TERKUNCI'
                  : !enabled
                  ? 'NONAKTIF'
                  : isWarning
                  ? 'WASPADA'
                  : 'AMAN'}
              </span>
              <span className="text-[10px] text-slate-400 font-mono hidden sm:inline">
                Aturan per trade: SL -{perTradeMaxDdPct}% / TP +{perTradeTpPct}% (R:R 1:{targetRr.toFixed(1)})
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {isLocked
                ? 'Auto-Execute dihentikan otomatis demi melindungi modalmu hari ini.'
                : `Tanggal aktif ${dayKey} · Otomatis menghentikan Auto-Execute & memberi alert jika batas tercapai.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/[0.09] cursor-pointer select-none text-[11px] text-slate-200">
            <input
              type="checkbox"
              checked={enabled}
              onChange={e => onToggleEnabled(e.target.checked)}
              className="accent-emerald-400"
            />
            <span>Guard Aktif</span>
          </label>

          {isLocked && (
            <button
              type="button"
              onClick={onUnlockToday}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] font-semibold bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 border border-amber-400/45 transition-colors whitespace-nowrap"
            >
              <Unlock size={12} />
              <span>Reset &amp; Buka Kunci</span>
            </button>
          )}
        </div>
      </div>

      {/* Lock Banner */}
      {isLocked && lockState && (
        <div className="px-4 py-2.5 bg-rose-500/15 border-b border-rose-500/35 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-100">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle size={15} className="text-rose-300 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-semibold text-rose-200">
                Auto-Execute Dihentikan Otomatis ({new Date(lockState.triggeredAtMs).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })})
              </div>
              <div className="text-[11px] text-rose-100/90">{lockState.message}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onUnlockToday}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-200 hover:underline shrink-0"
          >
            <RotateCcw size={11} />
            <span>Reset Kuota Hari Ini</span>
          </button>
        </div>
      )}

      {/* Body Grid */}
      <div className="p-3.5 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
        {/* Progress Meter */}
        <div className="lg:col-span-6 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
            <span className="text-slate-300">
              PnL Hari Ini:{' '}
              <strong
                className={
                  totalTodayPnl > 0
                    ? 'text-emerald-400'
                    : totalTodayPnl < 0
                    ? 'text-rose-400'
                    : 'text-slate-200'
                }
              >
                {fmtSignedUsd(totalTodayPnl)}
              </strong>{' '}
              <span className="text-slate-500">
                (Realisasi {fmtSignedUsd(todayRealizedPnlUsd)} · Open {fmtSignedUsd(openUnrealizedPnlUsd)})
              </span>
            </span>
            <span className="text-slate-400">
              Terpakai <strong className="text-white">{usedPct.toFixed(0)}%</strong> / Batas -${limitUsd.toFixed(0)}
            </span>
          </div>

          <div className="h-2 w-full rounded-full bg-white/[0.07] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${barColor}`}
              style={{ width: `${usedPct}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400 tabular-nums">
            <span>
              Sisa kuota rugi:{' '}
              <strong className={remainingUsd <= limitUsd * 0.2 ? 'text-rose-300' : 'text-emerald-300'}>
                ${remainingUsd.toFixed(2)}
              </strong>
            </span>
            <span>
              {todayTradesCount} trade ditutup hari ini · Streak kalah:{' '}
              <strong
                className={
                  maxConsecutiveLosses > 0 && todayLossStreak >= maxConsecutiveLosses
                    ? 'text-rose-300'
                    : 'text-slate-200'
                }
              >
                {todayLossStreak}
                {maxConsecutiveLosses > 0 ? ` / ${maxConsecutiveLosses}` : ''}
              </strong>{' '}
              · Auto:{' '}
              <strong className={autoArmed ? 'text-emerald-300' : 'text-slate-400'}>
                {autoArmed ? 'ARMED' : 'OFF'}
              </strong>
            </span>
          </div>
        </div>

        {/* Editable Daily Limit Controls */}
        <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs tabular-nums">
          <label className="block">
            <span className="text-[10px] text-rose-300 block mb-1 font-medium">
              Batas Rugi Harian (%)
            </span>
            <input
              type="number"
              min={1}
              max={50}
              step={0.5}
              value={dailyLossLimitPct}
              onChange={e =>
                onChangeLossLimitPct(
                  Math.max(1, Math.min(50, Number(e.target.value) || 5))
                )
              }
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#080b12] border border-rose-500/35 text-rose-100 focus:outline-none focus:border-rose-400"
            />
          </label>

          <label className="block">
            <span className="text-[10px] text-amber-300 block mb-1 font-medium">
              Maks Kalah Beruntun
            </span>
            <input
              type="number"
              min={0}
              max={10}
              step={1}
              value={maxConsecutiveLosses}
              onChange={e =>
                onChangeMaxConsecutiveLosses(
                  Math.max(0, Math.min(10, Math.floor(Number(e.target.value) || 0)))
                )
              }
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#080b12] border border-amber-400/30 text-amber-100 focus:outline-none focus:border-amber-300"
            />
          </label>

          <div className="col-span-2 sm:col-span-1 rounded-lg bg-[#080b12] border border-white/[0.07] px-2.5 py-1.5 flex flex-col justify-center">
            <span className="text-[10px] text-slate-400">Nominal Batas</span>
            <span className="text-sm font-bold text-rose-300">-${limitUsd.toFixed(0)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
