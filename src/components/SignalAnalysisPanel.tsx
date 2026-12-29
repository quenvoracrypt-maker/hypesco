import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  Lock,
  PauseCircle,
  ShieldAlert,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { fmtPx, usd } from '../api';
import type { AutoTradeSetup, TrendAnalysis, TrendReversalEvent } from '../indicators';

interface SignalAnalysisPanelProps {
  coin: string;
  tf: string;
  analysis: TrendAnalysis;
  autoPlan: AutoTradeSetup;
  autoSetupEnabled: boolean;
  onToggleAutoSetup: () => void;
  liveReversalAlert: TrendReversalEvent | null;
  onDismissReversal: () => void;
  onSyncAutoToPlanner: () => void;
}

export function SignalAnalysisPanel({
  coin,
  tf,
  analysis,
  autoPlan,
  autoSetupEnabled,
  onToggleAutoSetup,
  liveReversalAlert,
  onDismissReversal,
  onSyncAutoToPlanner,
}: SignalAnalysisPanelProps) {
  const isActive = autoPlan.status === 'ACTIVE' && autoPlan.side !== null;
  const isLong = autoPlan.side === 'LONG';
  const isShort = autoPlan.side === 'SHORT';

  return (
    <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-3">
      {/* Real-time Qualified Trend Notification Strip */}
      {liveReversalAlert && isActive && (
        <div
          className={`rounded-lg px-3 py-2 border flex items-center justify-between gap-3 text-xs ${
            liveReversalAlert.direction === 'LONG'
              ? 'bg-emerald-400/10 border-emerald-400/35 text-emerald-200'
              : 'bg-rose-400/10 border-rose-400/35 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <BellRing size={14} className="shrink-0" />
            <span>
              <strong>QUALIFIED TREND SIGNAL ({tf}):</strong> {coin} layak{' '}
              <strong>{liveReversalAlert.direction}</strong> (trend terkonfirmasi) @{' '}
              {fmtPx(liveReversalAlert.price)}
            </span>
          </div>
          <button
            onClick={onDismissReversal}
            className="p-0.5 rounded hover:bg-white/10 transition-colors"
            title="Dismiss alert"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Header: Trend Status + Auto-Setup Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-semibold text-white">
            Rekomendasi Setup Otomatis {coin} ({tf})
          </span>

          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold ${
              isLong
                ? 'bg-emerald-400/15 text-emerald-300 border border-emerald-400/30'
                : isShort
                ? 'bg-rose-400/15 text-rose-300 border border-rose-400/30'
                : 'bg-white/[0.06] text-slate-300 border border-white/[0.1]'
            }`}
          >
            {isLong && <ArrowUpRight size={13} />}
            {isShort && <ArrowDownRight size={13} />}
            {!isActive && <PauseCircle size={13} />}
            <span>
              {isLong
                ? 'PELUANG BELI (LONG)'
                : isShort
                ? 'PELUANG JUAL (SHORT)'
                : 'PASAR DATAR · TUNGGU DULU'}
            </span>
          </span>

          {autoPlan.adx && (
            <span
              className="text-[11px] text-slate-400 tabular"
              title="ADX mengukur kekuatan tren harga (di atas 22 berarti tren sedang kuat)"
            >
              Kekuatan Tren ADX(14):{' '}
              <strong
                className={
                  autoPlan.adx.adx >= 22
                    ? 'text-emerald-300'
                    : autoPlan.adx.adx >= 18
                    ? 'text-amber-300'
                    : 'text-slate-400'
                }
              >
                {autoPlan.adx.adx.toFixed(1)}
              </strong>{' '}
              <span className="text-slate-500">
                (+DI {autoPlan.adx.plusDI.toFixed(0)} / -DI {autoPlan.adx.minusDI.toFixed(0)})
              </span>
            </span>
          )}

          {isActive && (
            <span className="text-[11px] text-slate-400 tabular">
              Skor Tren:{' '}
              <strong className="text-white">{autoPlan.confidenceScore}/100</strong>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleAutoSetup}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
              autoSetupEnabled
                ? 'bg-emerald-400/15 border-emerald-400/35 text-emerald-300 hover:bg-emerald-400/20'
                : 'bg-white/[0.03] border-white/[0.1] text-slate-400 hover:text-slate-200'
            }`}
          >
            {autoSetupEnabled ? <Sparkles size={12} /> : <Lock size={12} />}
            <span>{autoSetupEnabled ? 'Auto-Setup: AKTIF' : 'Auto-Setup: Manual'}</span>
          </button>

          {isActive && !autoSetupEnabled && (
            <button
              type="button"
              onClick={onSyncAutoToPlanner}
              className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                isLong
                  ? 'bg-emerald-400/10 border-emerald-400/30 text-emerald-300 hover:bg-emerald-400/20'
                  : 'bg-rose-400/10 border-rose-400/30 text-rose-300 hover:bg-rose-400/20'
              }`}
            >
              Pakai Setup {autoPlan.side}
            </button>
          )}
        </div>
      </div>

      {/* Sideways Gate OR Active Data-Driven Setup Plan */}
      {!isActive ? (
        <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-3.5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <PauseCircle size={14} className="text-amber-400 shrink-0" />
              <span>Pasar Sedang Bergerak Datar (Sideways) — Lebih Aman Menunggu</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {autoPlan.sidewaysReason}
            </p>
          </div>
          {autoPlan.backtest.trades > 0 && (
            <div className="text-right text-[11px] text-slate-400 tabular shrink-0">
              <div>
                Uji Historis ({tf}):{' '}
                <strong className="text-slate-200">
                  {autoPlan.backtest.winRatePct.toFixed(0)}% Menang
                </strong>{' '}
                ({autoPlan.backtest.wins}/{autoPlan.backtest.trades})
              </div>
              <div>
                Rata-Rata Hasil:{' '}
                <strong
                  className={
                    autoPlan.backtest.expectancyR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }
                >
                  {autoPlan.backtest.expectancyR >= 0 ? '+' : ''}
                  {autoPlan.backtest.expectancyR.toFixed(2)}R/trade
                </strong>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div
          className={`rounded-lg border p-3 space-y-2.5 ${
            isLong
              ? 'border-emerald-400/25 bg-emerald-400/[0.04]'
              : 'border-rose-400/25 bg-rose-400/[0.04]'
          }`}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
            {/* 1. Precision Entry Card */}
            <div className="rounded-md bg-[#0b0f17]/80 border border-white/[0.07] p-2.5 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400 flex items-center gap-1">
                  <Target size={12} className="text-sky-400" />
                  <span>
                    {autoPlan.entryType === 'PULLBACK_LIMIT'
                      ? 'Area Masuk (Tunggu Koreksi)'
                      : 'Area Masuk (Siap Eksekusi)'}
                  </span>
                </span>
                <span
                  className={`font-semibold tabular ${
                    isLong ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {autoPlan.distFromMidPct >= 0 ? '+' : ''}
                  {autoPlan.distFromMidPct.toFixed(2)}% dr pasar
                </span>
              </div>
              <div className="text-sm font-semibold text-white tabular">
                {fmtPx(autoPlan.entryPrice)}
              </div>
              <div className="text-[11px] text-slate-400 leading-snug">
                {autoPlan.entryRationale}
              </div>
            </div>

            {/* 2. Structural Stop Loss Card */}
            <div className="rounded-md bg-[#0b0f17]/80 border border-white/[0.07] p-2.5 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400 flex items-center gap-1">
                  <ShieldAlert size={12} className="text-rose-400" />
                  <span>Batas Rugi Aman (Stop Loss)</span>
                </span>
                <span className="text-rose-400 font-semibold tabular">
                  -{autoPlan.slPct.toFixed(2)}% (-{autoPlan.riskRoePct.toFixed(1)}% ROE)
                </span>
              </div>
              <div className="text-sm font-semibold text-rose-300 tabular">
                {fmtPx(autoPlan.slPrice)}
              </div>
              <div className="text-[11px] text-slate-400 leading-snug">
                {autoPlan.slRationale} · Maks DD -{autoPlan.maxDrawdownRoePct}% ROE ({usd(autoPlan.maxRiskUsd)})
              </div>
            </div>

            {/* 3. Minimum 25% ROE Take Profit Card */}
            <div className="rounded-md bg-[#0b0f17]/80 border border-white/[0.07] p-2.5 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400 flex items-center gap-1">
                  <CheckCircle2 size={12} className="text-emerald-400" />
                  <span>Target Untung ({autoPlan.rr.toFixed(2)}x Risiko)</span>
                </span>
                <span className="text-emerald-300 font-semibold tabular">
                  +{autoPlan.expectedRoePct.toFixed(1)}% ROE @ {autoPlan.recommendedLev}x
                </span>
              </div>
              <div className="text-sm font-semibold text-emerald-300 tabular">
                {fmtPx(autoPlan.tpPrice)}
              </div>
              <div className="text-[11px] text-slate-400 leading-snug">
                Jarak +{autoPlan.tpPct.toFixed(2)}% · Est. Untung{' '}
                <strong className="text-emerald-300">{usd(autoPlan.targetProfitUsd)}</strong>{' '}
                {autoPlan.meetsMin25Roe
                  ? `(Target +${autoPlan.targetRoePct}% tercapai)`
                  : '(Dibatasi maks lev)'}
              </div>
            </div>

            {/* 4. Data Backtest & Expectancy Card */}
            <div className="rounded-md bg-[#0b0f17]/80 border border-white/[0.07] p-2.5 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400 flex items-center gap-1">
                  <Activity size={12} className="text-violet-400" />
                  <span>Bukti Uji Historis ({tf})</span>
                </span>
                <span
                  className={`font-semibold tabular ${
                    autoPlan.backtest.expectancyR >= 0 ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {autoPlan.backtest.trades > 0
                    ? `EV ${autoPlan.backtest.expectancyR >= 0 ? '+' : ''}${autoPlan.backtest.expectancyR.toFixed(2)}R`
                    : 'Tren Live'}
                </span>
              </div>
              <div className="text-sm font-semibold text-white tabular">
                {autoPlan.backtest.trades > 0
                  ? `${autoPlan.backtest.winRatePct.toFixed(1)}% Menang (${autoPlan.backtest.wins}/${autoPlan.backtest.trades})`
                  : `${autoPlan.confidenceScore}/100 Skor Tren`}
              </div>
              <div className="text-[11px] text-slate-400 leading-snug tabular">
                {autoPlan.backtest.trades > 0
                  ? `Faktor Profit ${autoPlan.backtest.profitFactor.toFixed(2)}x · Jaminan ${usd(autoPlan.marginUsd)}`
                  : `Jaminan ${usd(autoPlan.marginUsd)} · Ukuran ${autoPlan.sizeTokens.toFixed(3)} ${coin}`}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4 Objective Trend Structure Factor Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {analysis.factors.map(f => (
          <div
            key={f.name}
            className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2 flex flex-col justify-between gap-1"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-300">{f.name}</span>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                  f.vote === 'LONG'
                    ? 'bg-emerald-400/15 text-emerald-300'
                    : f.vote === 'SHORT'
                    ? 'bg-rose-400/15 text-rose-300'
                    : 'bg-white/[0.06] text-slate-400'
                }`}
              >
                {f.vote}
              </span>
            </div>
            <div className="text-xs font-medium tabular text-white">{f.reading}</div>
            <div className="text-[11px] text-slate-500 leading-snug">{f.detail}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
