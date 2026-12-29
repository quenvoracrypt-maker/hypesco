import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Download, TrendingDown, TrendingUp } from 'lucide-react';
import type { Market } from '../api';
import type { AutoExecutionOrder } from './AiQuantIntegrationTab';

interface PaperTradingAnalyticsProps {
  executions: AutoExecutionOrder[];
  markets: Market[];
  baseEquityUsd: number;
  targetRoePct?: number;
  maxDrawdownRoePct?: number;
  uiMode?: 'beginner' | 'pro';
}

function fmtUsdSigned(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  const abs = Math.abs(v);
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(2)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

function csvCell(val: string | number | undefined): string {
  const str = val === undefined || val === null ? '' : String(val);
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function PaperTradingAnalytics({
  executions,
  markets,
  baseEquityUsd,
  targetRoePct = 20,
  maxDrawdownRoePct = 10,
  uiMode = 'beginner',
}: PaperTradingAnalyticsProps) {
  const [chartView, setChartView] = useState<'equity' | 'coin'>('equity');

  const stats = useMemo(() => {
    const pxMap = new Map<string, number>();
    for (const m of markets) {
      if (m.px > 0) pxMap.set(m.coin, m.px);
    }

    const closed = [...executions]
      .filter(p => p.status === 'CLOSED')
      .sort((a, b) => (a.closedAtMs ?? a.openedAtMs) - (b.closedAtMs ?? b.openedAtMs));

    const open = executions.filter(p => p.status === 'OPEN');

    let unrealizedPnl = 0;
    for (const p of open) {
      const mark = pxMap.get(p.coin) || p.entryPx;
      const dir = p.side === 'LONG' ? 1 : -1;
      unrealizedPnl += dir * (mark - p.entryPx) * p.sizeTokens;
    }

    let runningEquity = Math.max(100, baseEquityUsd || 5000);
    let peakEquity = runningEquity;
    let maxDrawdownPct = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let winCount = 0;
    let lossCount = 0;
    let realizedPnl = 0;

    const coinMap = new Map<string, { coin: string; pnl: number; trades: number; wins: number }>();

    const equityCurve: Array<{
      label: string;
      equity: number;
      pnl: number;
      coin: string;
      side: string;
    }> = [
      {
        label: 'Awal',
        equity: +runningEquity.toFixed(2),
        pnl: 0,
        coin: 'Modal Awal',
        side: '-',
      },
    ];

    let curWinRun = 0;
    let curLossRun = 0;
    let maxWinStreak = 0;
    let maxLossStreak = 0;
    let lastOutcome: 'WIN' | 'LOSS' | 'NONE' = 'NONE';
    let tpHitCount = 0;
    let slHitCount = 0;
    let maxDdHitCount = 0;
    let otherExitCount = 0;

    for (let idx = 0; idx < closed.length; idx++) {
      const p = closed[idx];
      const pnl = p.realizedPnlUsd ?? 0;
      realizedPnl += pnl;
      runningEquity += pnl;
      if (runningEquity > peakEquity) peakEquity = runningEquity;
      const ddPct = peakEquity > 0 ? ((peakEquity - runningEquity) / peakEquity) * 100 : 0;
      if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

      if (pnl > 0) {
        grossWin += pnl;
        winCount++;
        curWinRun++;
        curLossRun = 0;
        if (curWinRun > maxWinStreak) maxWinStreak = curWinRun;
        lastOutcome = 'WIN';
      } else if (pnl < 0) {
        grossLoss += Math.abs(pnl);
        lossCount++;
        curLossRun++;
        curWinRun = 0;
        if (curLossRun > maxLossStreak) maxLossStreak = curLossRun;
        lastOutcome = 'LOSS';
      }

      if (p.closeReason === 'TP_HIT') tpHitCount++;
      else if (p.closeReason === 'MAX_DD_HIT') maxDdHitCount++;
      else if (p.closeReason === 'SL_HIT') slHitCount++;
      else otherExitCount++;

      const prev = coinMap.get(p.coin) ?? { coin: p.coin, pnl: 0, trades: 0, wins: 0 };
      prev.pnl += pnl;
      prev.trades += 1;
      if (pnl > 0) prev.wins += 1;
      coinMap.set(p.coin, prev);

      const d = new Date(p.closedAtMs ?? p.openedAtMs);
      const label = `#${idx + 1} ${d.toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
      })}`;

      equityCurve.push({
        label,
        equity: +runningEquity.toFixed(2),
        pnl: +pnl.toFixed(2),
        coin: p.coin,
        side: p.side,
      });
    }

    const coinBreakdown = Array.from(coinMap.values())
      .map(c => ({
        coin: c.coin,
        pnl: +c.pnl.toFixed(2),
        trades: c.trades,
        winRate: c.trades > 0 ? +((c.wins / c.trades) * 100).toFixed(1) : 0,
      }))
      .sort((a, b) => b.pnl - a.pnl);

    const closedCount = closed.length;
    const winRatePct = closedCount > 0 ? (winCount / closedCount) * 100 : 0;
    const winProb = closedCount > 0 ? winCount / closedCount : 0;
    const lossProb = closedCount > 0 ? lossCount / closedCount : 0;
    const avgWin = winCount > 0 ? grossWin / winCount : 0;
    const avgLoss = lossCount > 0 ? grossLoss / lossCount : 0;
    const profitFactor =
      grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0;
    const netReturnPct = baseEquityUsd > 0 ? (realizedPnl / baseEquityUsd) * 100 : 0;

    // Risk & Expectancy metrics
    const expectancyUsd = closedCount > 0 ? winProb * avgWin - lossProb * avgLoss : 0;
    const expectancyR = avgLoss > 0 ? expectancyUsd / avgLoss : 0;
    const actualRr = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? 9.99 : 0;
    const targetRr = maxDrawdownRoePct > 0 ? targetRoePct / maxDrawdownRoePct : 2;
    const breakevenWinRatePct = targetRr > 0 ? (1 / (1 + targetRr)) * 100 : 50;
    const actualBreakevenPct = actualRr > 0 ? (1 / (1 + actualRr)) * 100 : breakevenWinRatePct;
    const currentStreakCount = lastOutcome === 'WIN' ? curWinRun : lastOutcome === 'LOSS' ? curLossRun : 0;

    return {
      closedCount,
      openCount: open.length,
      realizedPnl,
      unrealizedPnl,
      netReturnPct,
      winCount,
      lossCount,
      winRatePct,
      avgWin,
      avgLoss,
      profitFactor,
      maxDrawdownPct,
      finalEquity: runningEquity,
      equityCurve,
      coinBreakdown,
      bestCoin: coinBreakdown[0] ?? null,
      expectancyUsd,
      expectancyR,
      actualRr,
      targetRr,
      breakevenWinRatePct,
      actualBreakevenPct,
      currentStreak: { kind: lastOutcome, count: currentStreakCount },
      maxWinStreak,
      maxLossStreak,
      exitCounts: {
        tpHitCount,
        slHitCount,
        maxDdHitCount,
        otherExitCount,
      },
    };
  }, [executions, markets, baseEquityUsd, targetRoePct, maxDrawdownRoePct]);

  const handleExportCsv = () => {
    if (!executions.length) return;
    const headers = [
      'id',
      'coin',
      'timeframe',
      'side',
      'mode',
      'status',
      'close_reason',
      'entry_px',
      'exit_px',
      'sl_px',
      'tp_px',
      'leverage',
      'size_tokens',
      'notional_usd',
      'margin_usd',
      'pytorch_score',
      'sma_signal',
      'sma_window',
      'realized_pnl_usd',
      'realized_roe_pct',
      'entry_tag',
      'journal_note',
      'opened_at_iso',
      'closed_at_iso',
      'order_tx_hash',
    ];
    const lines = [
      headers.join(','),
      ...executions.map(p =>
        [
          csvCell(p.id),
          csvCell(p.coin),
          csvCell(p.tf),
          csvCell(p.side),
          csvCell(p.mode),
          csvCell(p.status),
          csvCell(p.closeReason),
          csvCell(p.entryPx),
          csvCell(p.exitPx),
          csvCell(p.slPx),
          csvCell(p.tpPx),
          csvCell(p.leverage),
          csvCell(p.sizeTokens),
          csvCell(p.notionalUsd),
          csvCell(p.marginUsd),
          csvCell(p.pytorchScore),
          csvCell(p.smaSignal),
          csvCell(p.smaWindowLabel),
          csvCell(p.realizedPnlUsd),
          csvCell(p.realizedRoePct),
          csvCell(p.entryTag),
          csvCell(p.journalNote),
          csvCell(new Date(p.openedAtMs).toISOString()),
          csvCell(p.closedAtMs ? new Date(p.closedAtMs).toISOString() : ''),
          csvCell(p.orderTxHash),
        ].join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const a = document.createElement('a');
    a.href = url;
    a.download = `hyperscope-paper-journal-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] bg-[#080b12] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-400/15 border border-emerald-400/35 flex items-center justify-center text-emerald-400 shrink-0">
            <BarChart3 size={16} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white tracking-tight">
              Grafik Performa &amp; Statistik Jurnal Paper Trading
            </h3>
            <p className="text-[11px] text-slate-400">
              Dihitung otomatis dari riwayat eksekusi lokal browser (tanpa login).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setChartView('equity')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                chartView === 'equity'
                  ? 'bg-emerald-500/20 text-emerald-200'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Kurva Modal
            </button>
            <button
              type="button"
              onClick={() => setChartView('coin')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                chartView === 'coin'
                  ? 'bg-sky-500/20 text-sky-200'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              PnL per Koin
            </button>
          </div>

          <button
            type="button"
            disabled={!executions.length}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-white/[0.05] hover:bg-emerald-500/20 text-slate-200 hover:text-emerald-200 border border-white/[0.09] disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Download size={13} />
            <span>Ekspor CSV</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* KPI Summary Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs tabular-nums">
          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">PnL Terealisasi</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                stats.realizedPnl > 0
                  ? 'text-emerald-400'
                  : stats.realizedPnl < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
              }`}
            >
              {fmtUsdSigned(stats.realizedPnl)}
            </div>
            <div className="text-[10px] text-slate-500">
              {stats.netReturnPct >= 0 ? '+' : ''}
              {stats.netReturnPct.toFixed(2)}% modal awal
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">PnL Berjalan (Open)</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                stats.unrealizedPnl > 0
                  ? 'text-emerald-400'
                  : stats.unrealizedPnl < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
              }`}
            >
              {fmtUsdSigned(stats.unrealizedPnl)}
            </div>
            <div className="text-[10px] text-slate-500">{stats.openCount} posisi aktif</div>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">Win Rate</div>
            <div className="text-sm font-bold text-white mt-0.5">
              {stats.winRatePct.toFixed(1)}%
            </div>
            <div className="text-[10px] text-slate-500">
              {stats.winCount} menang / {stats.lossCount} kalah
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">Profit Factor</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                stats.profitFactor >= 1.5
                  ? 'text-emerald-400'
                  : stats.profitFactor >= 1
                  ? 'text-amber-300'
                  : 'text-slate-300'
              }`}
            >
              {stats.closedCount > 0 ? stats.profitFactor.toFixed(2) : '—'}
            </div>
            <div className="text-[10px] text-slate-500">Target sehat ≥ 1.50</div>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">Max Drawdown</div>
            <div className="text-sm font-bold text-rose-300 mt-0.5">
              -{stats.maxDrawdownPct.toFixed(2)}%
            </div>
            <div className="text-[10px] text-slate-500">Penurunan terdalam</div>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">Rata-rata W / L</div>
            <div className="text-[12px] font-bold text-white mt-0.5">
              <span className="text-emerald-400">+${stats.avgWin.toFixed(1)}</span>
              <span className="text-slate-500 mx-1">/</span>
              <span className="text-rose-400">-${stats.avgLoss.toFixed(1)}</span>
            </div>
            <div className="text-[10px] text-slate-500 truncate">
              {stats.bestCoin
                ? `Top: ${stats.bestCoin.coin} (${fmtUsdSigned(stats.bestCoin.pnl)})`
                : 'Belum ada trade'}
            </div>
          </div>
        </div>

        {/* Advanced Risk Metrics Row: Expectancy, Win/Loss Streak, R:R Comparison & Breakeven */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs tabular-nums">
          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">Expectancy / Trade (EV)</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                stats.expectancyUsd > 0
                  ? 'text-emerald-400'
                  : stats.expectancyUsd < 0
                  ? 'text-rose-400'
                  : 'text-slate-300'
              }`}
            >
              {stats.closedCount > 0 ? (
                <>
                  {fmtUsdSigned(stats.expectancyUsd)}{' '}
                  {stats.avgLoss > 0 && (
                    <span className="text-[11px] font-medium text-slate-400">
                      ({stats.expectancyR >= 0 ? '+' : ''}
                      {stats.expectancyR.toFixed(2)}R)
                    </span>
                  )}
                </>
              ) : (
                '—'
              )}
            </div>
            <div className="text-[10px] text-slate-500">
              {stats.closedCount > 0
                ? stats.expectancyUsd > 0
                  ? 'Rata-rata tiap trade untung'
                  : 'Evaluasi entry atau perketat SL'
                : 'Menunggu riwayat trade'}
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">Streak Menang / Kalah</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                stats.currentStreak.kind === 'WIN'
                  ? 'text-emerald-400'
                  : stats.currentStreak.kind === 'LOSS'
                  ? 'text-rose-400'
                  : 'text-slate-300'
              }`}
            >
              {stats.currentStreak.kind === 'WIN'
                ? `${stats.currentStreak.count}× Menang`
                : stats.currentStreak.kind === 'LOSS'
                ? `${stats.currentStreak.count}× Kalah`
                : 'Belum ada'}
            </div>
            <div className="text-[10px] text-slate-500">
              Rekor W: <strong className="text-emerald-300">{stats.maxWinStreak}×</strong> · Rekor L:{' '}
              <strong className="text-rose-300">{stats.maxLossStreak}×</strong>
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">Rasio Risiko (Aktual vs Target)</div>
            <div className="text-sm font-bold text-white mt-0.5">
              <span
                className={
                  stats.closedCount > 0 && stats.actualRr >= stats.targetRr
                    ? 'text-emerald-400'
                    : stats.closedCount > 0 && stats.actualRr >= 1
                    ? 'text-amber-300'
                    : 'text-slate-300'
                }
              >
                {stats.closedCount > 0 ? `1:${stats.actualRr.toFixed(2)}` : '—'}
              </span>
              <span className="text-[11px] font-normal text-slate-400">
                {' '}
                / target 1:{stats.targetRr.toFixed(1)}
              </span>
            </div>
            <div className="text-[10px] text-slate-500">
              Aturan: SL -{maxDrawdownRoePct}% · TP +{targetRoePct}% ROE
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-2.5">
            <div className="text-[10px] text-slate-400">Win Rate vs Batas Impas</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                stats.closedCount === 0
                  ? 'text-slate-300'
                  : stats.winRatePct >= stats.breakevenWinRatePct
                  ? 'text-emerald-400'
                  : 'text-amber-300'
              }`}
            >
              {stats.closedCount > 0
                ? `${stats.winRatePct.toFixed(1)}% vs ${stats.breakevenWinRatePct.toFixed(1)}%`
                : `Impas ${stats.breakevenWinRatePct.toFixed(1)}%`}
            </div>
            <div className="text-[10px] text-slate-500">
              TP {stats.exitCounts.tpHitCount} · MaxDD {stats.exitCounts.maxDdHitCount} · SL{' '}
              {stats.exitCounts.slHitCount} · Lain {stats.exitCounts.otherExitCount}
            </div>
          </div>
        </div>

        {uiMode === 'beginner' && (
          <div className="rounded-lg border border-sky-400/20 bg-sky-500/[0.04] px-3 py-2 text-[11px] text-slate-300 leading-relaxed">
            <strong className="text-sky-300">Tips Pemula:</strong> Dengan target{' '}
            <strong>SL -{maxDrawdownRoePct}% / TP +{targetRoePct}%</strong> (rasio 1:{stats.targetRr.toFixed(1)}), kamu hanya butuh{' '}
            <strong>Win Rate &gt; {stats.breakevenWinRatePct.toFixed(1)}%</strong> agar strategi impas sebelum fee.{' '}
            <strong>Expectancy (EV)</strong> positif artinya sistemmu menguntungkan dalam jangka panjang.
          </div>
        )}

        {/* Interactive Chart Area */}
        {stats.closedCount === 0 ? (
          <div className="rounded-xl border border-white/[0.07] bg-[#080b12] px-4 py-10 text-center space-y-1.5">
            <div className="text-xs font-semibold text-white">
              Belum ada trade paper yang ditutup untuk digambarkan.
            </div>
            <p className="text-[11px] text-slate-400 max-w-md mx-auto">
              Jalankan eksekusi manual atau aktifkan Auto-Execute di panel atas — setelah posisi menyentuh TP, SL, atau ditutup manual, kurva modal &amp; grafik PnL per koin akan otomatis muncul di sini.
            </p>
          </div>
        ) : chartView === 'equity' ? (
          <div className="h-[240px] sm:h-[260px] w-full rounded-lg border border-white/[0.06] bg-[#080b12] p-2.5">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={stats.equityCurve} margin={{ top: 10, right: 12, left: 4, bottom: 4 }}>
                <defs>
                  <linearGradient id="hsEquityGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor={stats.realizedPnl >= 0 ? '#10b981' : '#f43f5e'}
                      stopOpacity={0.35}
                    />
                    <stop
                      offset="95%"
                      stopColor={stats.realizedPnl >= 0 ? '#10b981' : '#f43f5e'}
                      stopOpacity={0.02}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#94a3b8', fontSize: 10 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                />
                <YAxis
                  tick={{ fill: '#94a3b8', fontSize: 10 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  tickFormatter={v => `$${Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 })}`}
                  width={62}
                  domain={['auto', 'auto']}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b0f17',
                    borderColor: 'rgba(255,255,255,0.12)',
                    borderRadius: '8px',
                    fontSize: '11px',
                  }}
                  formatter={(val: unknown, _name, item) => {
                    const eq = Number(val);
                    const p = item?.payload as { pnl?: number; coin?: string; side?: string };
                    return [
                      `$${eq.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${p?.coin ?? ''} ${p?.side ?? ''} ${fmtUsdSigned(p?.pnl ?? 0)})`,
                      'Saldo',
                    ];
                  }}
                />
                <ReferenceLine
                  y={baseEquityUsd}
                  stroke="rgba(148,163,184,0.45)"
                  strokeDasharray="4 4"
                />
                <Area
                  type="monotone"
                  dataKey="equity"
                  stroke={stats.realizedPnl >= 0 ? '#10b981' : '#f43f5e'}
                  strokeWidth={2}
                  fill="url(#hsEquityGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="h-[240px] sm:h-[260px] w-full rounded-lg border border-white/[0.06] bg-[#080b12] p-2.5">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.coinBreakdown} margin={{ top: 10, right: 12, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis
                  dataKey="coin"
                  tick={{ fill: '#cbd5e1', fontSize: 10 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                />
                <YAxis
                  tick={{ fill: '#94a3b8', fontSize: 10 }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  tickFormatter={v => `$${v}`}
                  width={56}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b0f17',
                    borderColor: 'rgba(255,255,255,0.12)',
                    borderRadius: '8px',
                    fontSize: '11px',
                  }}
                  formatter={(val: unknown, _name, item) => {
                    const p = item?.payload as { trades?: number; winRate?: number };
                    return [
                      `${fmtUsdSigned(Number(val))} (${p?.trades ?? 0} trade · WR ${p?.winRate ?? 0}%)`,
                      'Total PnL',
                    ];
                  }}
                />
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                <Bar dataKey="pnl" radius={[4, 4, 0, 0]}>
                  {stats.coinBreakdown.map(entry => (
                    <Cell
                      key={entry.coin}
                      fill={entry.pnl >= 0 ? '#10b981' : '#f43f5e'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Quick direction footer */}
        {stats.closedCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              {stats.realizedPnl >= 0 ? (
                <TrendingUp size={13} className="text-emerald-400" />
              ) : (
                <TrendingDown size={13} className="text-rose-400" />
              )}
              <span>
                Saldo simulasi akhir:{' '}
                <strong className="text-white">
                  ${stats.finalEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </strong>{' '}
                dari modal awal ${baseEquityUsd.toLocaleString('en-US')}
              </span>
            </span>
            <span>Total {stats.closedCount} trade selesai</span>
          </div>
        )}
      </div>
    </div>
  );
}
