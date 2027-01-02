import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchBtc4YearDailyCandles,
  runBtc4YearThreeAiSimulation,
  type Btc4yBacktestResult,
  type Btc4yConfig,
  type RawDailyCandle,
} from '../btc4yBacktest';

interface Btc4YearBacktestCardProps {
  initialEquityUsd?: number;
  slRoePct?: number;
  tpRoePct?: number;
  beTriggerRoePct?: number;
  isId?: boolean;
}

function fmtUsd(val: number): string {
  const sign = val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPx(px: number): string {
  return `$${px.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function Btc4YearBacktestCard({
  initialEquityUsd = 10000,
  slRoePct = 10,
  tpRoePct = 20,
  beTriggerRoePct = 10,
  isId = true,
}: Btc4YearBacktestCardProps) {
  const [candles, setCandles] = useState<RawDailyCandle[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Btc4yBacktestResult | null>(null);

  const [leverage, setLeverage] = useState(5);
  const [fastSlow, setFastSlow] = useState<'10/30' | '14/42' | '20/50'>('10/30');
  const [riskMode, setRiskMode] = useState<Btc4yConfig['riskMode']>('balanced');

  const runSim = useCallback(
    (source: RawDailyCandle[]) => {
      const [fast, slow] = fastSlow.split('/').map(Number);
      const res = runBtc4YearThreeAiSimulation(source, {
        equityUsd: Math.max(100, initialEquityUsd),
        leverage,
        fastWindow: fast || 10,
        slowWindow: slow || 30,
        slRoePct,
        tpRoePct,
        beTriggerRoePct,
        riskMode,
        feeRoundTripPct: 0.09,
      });
      setResult(res);
    },
    [beTriggerRoePct, fastSlow, initialEquityUsd, leverage, riskMode, slRoePct, tpRoePct]
  );

  const loadAndRun = useCallback(
    async (forceRefetch = false) => {
      if (!forceRefetch && candles && candles.length >= 60) {
        runSim(candles);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const fetched = await fetchBtc4YearDailyCandles();
        setCandles(fetched);
        runSim(fetched);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat data historis BTC 4 tahun dari Hyperliquid.'
        );
      } finally {
        setLoading(false);
      }
    },
    [candles, runSim]
  );

  // Auto-run once on mount so the user immediately sees the real 4-year BTC test
  useEffect(() => {
    void loadAndRun(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-run simulation instantly when user tweaks controls (no extra fetch!)
  useEffect(() => {
    if (candles && candles.length >= 60) {
      runSim(candles);
    }
  }, [candles, runSim]);

  return (
    <div className="rounded-xl border border-sky-400/25 bg-[#0b0f17] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] bg-[#080b12] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-400/35 flex items-center justify-center text-sky-300 shrink-0">
            <BarChart3 size={16} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-white tracking-tight">
                {isId
                  ? 'Uji Historis BTC 4 Tahun — 3-Gate (PyTorch + broto1 + broto2)'
                  : '4-Year BTC Backtest — 3-Gate (PyTorch + broto1 + broto2)'}
              </h3>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                SL -{slRoePct}% · BE +{beTriggerRoePct}% · TP +{tpRoePct}%
              </span>
              {result && (
                <span className="text-[10px] font-mono text-slate-400">
                  {result.barsCount.toLocaleString('id-ID')} hari ({result.startDate} → {result.endDate})
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Simulasi zero-lookahead langsung dari candle harian BTC real Hyperliquid L1 (fee 0.09% round-trip).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <select
            aria-label="Leverage simulasi"
            value={leverage}
            onChange={e => setLeverage(Number(e.target.value))}
            className="px-2 py-1.5 rounded-lg bg-[#05070c] border border-white/[0.1] text-white font-mono"
          >
            {[2, 3, 5, 7, 10].map(v => (
              <option key={v} value={v}>
                Lev {v}x
              </option>
            ))}
          </select>

          <select
            aria-label="SMA Window"
            value={fastSlow}
            onChange={e => setFastSlow(e.target.value as '10/30' | '14/42' | '20/50')}
            className="px-2 py-1.5 rounded-lg bg-[#05070c] border border-white/[0.1] text-white font-mono"
          >
            <option value="10/30">SMA 10/30</option>
            <option value="14/42">SMA 14/42</option>
            <option value="20/50">SMA 20/50</option>
          </select>

          <select
            aria-label="Mode Risiko broto2"
            value={riskMode}
            onChange={e => setRiskMode(e.target.value as Btc4yConfig['riskMode'])}
            className="px-2 py-1.5 rounded-lg bg-[#05070c] border border-white/[0.1] text-[#F5C451] font-mono"
          >
            <option value="conservative">Konservatif</option>
            <option value="balanced">Seimbang</option>
            <option value="aggressive">Agresif</option>
          </select>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAndRun(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold bg-sky-400 hover:bg-sky-300 text-slate-950 disabled:opacity-50 transition-colors"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : result ? <RefreshCw size={12} /> : <Play size={12} />}
            <span>{loading ? 'Memuat...' : 'Uji Ulang 4 Thn'}</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {error && (
          <div className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading && !result ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 size={16} className="animate-spin text-sky-400" />
            <span>Mengambil 1.460+ candle harian BTC real &amp; menjalankan simulasi 3-Gate...</span>
          </div>
        ) : result ? (
          <>
            {/* KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-[11px] font-mono">
              <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase font-sans">Return 3-Gate</div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    result.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {result.totalReturnPct >= 0 ? '+' : ''}
                  {result.totalReturnPct.toFixed(1)}%
                </div>
                <div className="text-[9px] text-slate-400">{fmtUsd(result.finalEquity)}</div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase font-sans">Max Drawdown</div>
                <div className="text-base font-bold mt-0.5 text-rose-300">
                  -{result.maxDrawdownPct.toFixed(1)}%
                </div>
                <div className="text-[9px] text-slate-400">B&amp;H: +{result.buyHoldReturnPct.toFixed(0)}%</div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase font-sans">Win Rate</div>
                <div className="text-base font-bold mt-0.5 text-sky-300">
                  {result.winRatePct.toFixed(1)}%
                </div>
                <div className="text-[9px] text-slate-400">PF {result.profitFactor.toFixed(2)}</div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase font-sans">Total Trade</div>
                <div className="text-base font-bold mt-0.5 text-white">{result.totalTrades}</div>
                <div className="text-[9px] text-slate-400">
                  0.5x: {result.sizeDownTrades}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-2.5">
                <div className="text-[9px] text-slate-500 uppercase font-sans">TP / BE / SL</div>
                <div className="text-xs font-bold mt-1.5 flex items-center gap-1.5">
                  <span className="text-emerald-400">{result.tpCount}TP</span>
                  <span className="text-[#F5C451]">{result.beCount}BE</span>
                  <span className="text-rose-400">{result.slCount}SL</span>
                </div>
                <div className="text-[9px] text-slate-400 mt-0.5">
                  Exp: {fmtUsd(result.expectancyUsd)}/tr
                </div>
              </div>

              <div className="rounded-lg border border-amber-400/20 bg-amber-500/[0.04] p-2.5">
                <div className="text-[9px] text-[#F5C451] uppercase font-sans inline-flex items-center gap-1">
                  <ShieldCheck size={10} />
                  Veto broto2
                </div>
                <div className="text-base font-bold mt-0.5 text-[#F5C451]">
                  {result.vetoedSignals}
                </div>
                <div className="text-[9px] text-slate-400">Sinyal ditahan</div>
              </div>
            </div>

            {/* Equity Curve Chart */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] mb-2">
                <span className="font-semibold text-white inline-flex items-center gap-1.5">
                  <Activity size={12} className="text-emerald-400" />
                  Kurva Ekuitas 4 Tahun: 3-Gate vs SMA Biasa vs BTC Buy &amp; Hold
                </span>
                <div className="flex items-center gap-3 text-[10px] font-mono">
                  <span className="text-emerald-400">● 3-Gate ({fmtUsd(result.finalEquity)})</span>
                  <span className="text-[#F5C451]">● SMA ({result.smaOnlyReturnPct >= 0 ? '+' : ''}{result.smaOnlyReturnPct.toFixed(0)}%)</span>
                  <span className="text-sky-400">● BTC B&amp;H ({result.buyHoldReturnPct >= 0 ? '+' : ''}{result.buyHoldReturnPct.toFixed(0)}%)</span>
                </div>
              </div>
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={result.curve}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 9, fill: '#64748b' }}
                      minTickGap={45}
                    />
                    <YAxis
                      tick={{ fontSize: 9, fill: '#64748b' }}
                      tickFormatter={v => `$${Math.round(v / 1000)}k`}
                      width={42}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0b0f17',
                        borderColor: 'rgba(255,255,255,0.14)',
                        borderRadius: '8px',
                        fontSize: '11px',
                      }}
                      formatter={(val: unknown) => [fmtUsd(Number(val)), '']}
                    />
                    <Line
                      type="monotone"
                      dataKey="strategyEq"
                      name="3-Gate (SL10/BE10/TP20)"
                      stroke="#34d399"
                      strokeWidth={2.2}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="smaOnlyEq"
                      name="SMA Biasa (1x)"
                      stroke="#F5C451"
                      strokeWidth={1.4}
                      strokeDasharray="4 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="buyHoldEq"
                      name="BTC Buy & Hold"
                      stroke="#38bdf8"
                      strokeWidth={1.4}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Simulated Trade Log */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-hidden">
              <div className="px-3 py-2 border-b border-white/[0.07] flex items-center justify-between text-[11px]">
                <span className="font-semibold text-white">
                  Riwayat Simulasi Trade BTC 4 Tahun (Terbaru di atas)
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  BTC {fmtPx(result.startPx)} → {fmtPx(result.endPx)}
                </span>
              </div>
              <div className="overflow-x-auto max-h-[210px] overflow-y-auto">
                <table className="w-full text-[11px] font-mono">
                  <thead className="bg-[#05070c] text-slate-500 text-[9px] uppercase sticky top-0">
                    <tr>
                      <th className="py-1.5 px-2.5 text-left">#</th>
                      <th className="py-1.5 px-2.5 text-left">Tanggal</th>
                      <th className="py-1.5 px-2.5 text-left">Arah</th>
                      <th className="py-1.5 px-2.5 text-right">Entry</th>
                      <th className="py-1.5 px-2.5 text-right">Exit</th>
                      <th className="py-1.5 px-2.5 text-center">Alasan</th>
                      <th className="py-1.5 px-2.5 text-right">3-Gate</th>
                      <th className="py-1.5 px-2.5 text-right">ROE</th>
                      <th className="py-1.5 px-2.5 text-right">PnL ($)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {result.trades.slice(0, 60).map(tr => (
                      <tr key={tr.id} className="hover:bg-white/[0.02]">
                        <td className="py-1.5 px-2.5 text-slate-500">{tr.id}</td>
                        <td className="py-1.5 px-2.5 text-slate-300 whitespace-nowrap">
                          {new Date(tr.entryTimeMs).toISOString().slice(0, 10)} →{' '}
                          {new Date(tr.exitTimeMs).toISOString().slice(5, 10)}
                        </td>
                        <td className="py-1.5 px-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-0.5 font-bold ${
                              tr.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {tr.side === 'LONG' ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                            {tr.side} {tr.sizeMultiplier}x
                          </span>
                        </td>
                        <td className="py-1.5 px-2.5 text-right text-slate-200">{fmtPx(tr.entryPx)}</td>
                        <td className="py-1.5 px-2.5 text-right text-slate-200">{fmtPx(tr.exitPx)}</td>
                        <td className="py-1.5 px-2.5 text-center">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                              tr.exitReason === 'TP_HIT'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : tr.exitReason === 'BE_HIT'
                                ? 'bg-amber-400/20 text-[#F5C451]'
                                : tr.exitReason === 'SL_HIT'
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-sky-500/20 text-sky-300'
                            }`}
                          >
                            {tr.exitReason}
                          </span>
                        </td>
                        <td className="py-1.5 px-2.5 text-right text-slate-400 whitespace-nowrap">
                          {tr.pytorchScore}/{tr.broto1Score}/{tr.broto2Safety}
                        </td>
                        <td
                          className={`py-1.5 px-2.5 text-right font-bold ${
                            tr.roePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {tr.roePct >= 0 ? '+' : ''}
                          {tr.roePct.toFixed(1)}%
                        </td>
                        <td
                          className={`py-1.5 px-2.5 text-right font-bold ${
                            tr.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {tr.pnlUsd >= 0 ? '+' : ''}
                          {fmtUsd(tr.pnlUsd)}
                        </td>
                      </tr>
                    ))}
                    {result.trades.length === 0 && (
                      <tr>
                        <td colSpan={9} className="py-6 text-center text-slate-500">
                          Tidak ada trade yang lolos seluruh 3 gate pada konfigurasi ini.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
