import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  Check,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { RawDailyCandle } from '../btc4yBacktest';
import {
  clearSavedChampion,
  fetchArenaCandles,
  getHorizonMeta,
  loadSavedChampion,
  runBroto1StrategyArenaParallel,
  saveChampionBinding,
  type ArenaDirection,
  type ArenaExecMode,
  type ArenaHorizon,
  type ArenaRunResult,
  type ChampionStrategyBinding,
  type StrategyBacktestResult,
  type StrategyCategory,
} from '../broto1StrategyArena';

type SortKey = 'return' | 'oos' | 'score' | 'sharpe' | 'winrate' | 'dd' | 'pf';
type ChartViewMode = 'all21' | 'top3';
type ChartScaleMode = 'pct' | 'usd';
type CompareMetricKey = 'return' | 'winrate' | 'sharpe' | 'dd';

interface Broto1StrategyArenaProps {
  defaultCoin?: string;
  liveBtcPx?: number;
  initialEquityUsd?: number;
  slRoePct?: number;
  tpRoePct?: number;
  beTriggerRoePct?: number;
  isId?: boolean;
  onChampionChange?: (champ: ChampionStrategyBinding | null) => void;
}

// Distinct readable palette for overlaying all 21 equity curves simultaneously
const PALETTE_21 = [
  '#34d399', // #1 champion emerald
  '#F5C451', // #2 runner-up amber
  '#38bdf8', // #3 sky
  '#a78bfa',
  '#fb7185',
  '#2dd4bf',
  '#60a5fa',
  '#f472b6',
  '#4ade80',
  '#facc15',
  '#c084fc',
  '#fb923c',
  '#22d3ee',
  '#f87171',
  '#a3e635',
  '#818cf8',
  '#e879f9',
  '#fdba74',
  '#67e8f9',
  '#fca5a5',
  '#94a3b8',
];

function fmtUsd(val: number): string {
  const sign = val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function fmtPct(val: number, showPlus = true): string {
  const sign = showPlus && val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1)}%`;
}

const CAT_BADGE: Record<StrategyCategory, string> = {
  Trend: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
  Breakout: 'bg-sky-500/15 text-sky-300 border-sky-400/30',
  MeanRev: 'bg-violet-500/15 text-violet-300 border-violet-400/30',
  Momentum: 'bg-amber-400/15 text-[#F5C451] border-amber-400/30',
  Adaptive: 'bg-rose-500/15 text-rose-300 border-rose-400/30',
};

export function Broto1StrategyArena({
  defaultCoin = 'BTC',
  liveBtcPx = 0,
  initialEquityUsd = 10000,
  slRoePct = 10,
  tpRoePct = 20,
  beTriggerRoePct = 10,
  isId = true,
  onChampionChange,
}: Broto1StrategyArenaProps) {
  const coinChoices = useMemo(
    () => Array.from(new Set(['BTC', 'ETH', 'SOL', 'HYPE', defaultCoin])),
    [defaultCoin]
  );

  const [coin, setCoin] = useState<string>('BTC');
  const [horizon, setHorizon] = useState<ArenaHorizon>('1d_4y');
  const [execMode, setExecMode] = useState<ArenaExecMode>('compound');
  const [direction, setDirection] = useState<ArenaDirection>('long_only');
  const [leverage, setLeverage] = useState<number>(2);
  const [allocationPct, setAllocationPct] = useState<number>(95);

  const [chartView, setChartView] = useState<ChartViewMode>('all21');
  const [chartScale, setChartScale] = useState<ChartScaleMode>('pct');
  const [compareMetric, setCompareMetric] = useState<CompareMetricKey>('return');

  const [catFilter, setCatFilter] = useState<'ALL' | StrategyCategory>('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('return');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const [candlesCache, setCandlesCache] = useState<Record<string, RawDailyCandle[]>>({});
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; lastName: string }>({
    done: 0,
    total: 21,
    lastName: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ArenaRunResult | null>(null);
  const [savedChampion, setSavedChampion] = useState<ChampionStrategyBinding | null>(() => loadSavedChampion());
  const [justSaved, setJustSaved] = useState(false);

  const cacheKey = `${coin}:${horizon}`;
  const btcCacheKey = `BTC:${horizon}`;

  const evaluate = useCallback(
    async (bars: RawDailyCandle[], targetCoin: string, targetHorizon: ArenaHorizon) => {
      setProgress({ done: 0, total: 21, lastName: 'Menghitung indikator...' });
      const res = await runBroto1StrategyArenaParallel(
        targetCoin,
        targetHorizon,
        bars,
        {
          equityUsd: Math.max(100, initialEquityUsd),
          leverage,
          allocationPct,
          execMode,
          direction,
          slRoePct,
          tpRoePct,
          beTriggerRoePct,
          feeRoundTripPct: 0.09,
        },
        (done, total, lastName) => {
          setProgress({ done, total, lastName });
        }
      );
      setResult(res);
      setSelectedId(prev =>
        prev && res.strategies.some(s => s.id === prev) ? prev : res.bestReturn.id
      );
    },
    [allocationPct, beTriggerRoePct, direction, execMode, initialEquityUsd, leverage, slRoePct, tpRoePct]
  );

  const fetchAndRun = useCallback(
    async (force = false) => {
      const cached = candlesCache[cacheKey];
      const hasBtc = coin === 'BTC' || Boolean(candlesCache[btcCacheKey]);
      if (!force && cached && cached.length >= 80 && hasBtc) {
        await evaluate(cached, coin, horizon);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const jobs: Promise<void>[] = [];
        let targetBars: RawDailyCandle[] = cached ?? [];
        if (force || !cached || cached.length < 80) {
          jobs.push(
            fetchArenaCandles(coin, horizon).then(bars => {
              targetBars = bars;
              setCandlesCache(prev => ({ ...prev, [cacheKey]: bars }));
            })
          );
        }
        if (coin !== 'BTC' && (force || !candlesCache[btcCacheKey])) {
          jobs.push(
            fetchArenaCandles('BTC', horizon).then(btcBars => {
              setCandlesCache(prev => ({ ...prev, [btcCacheKey]: btcBars }));
            })
          );
        }
        await Promise.all(jobs);
        if (targetBars.length >= 80) {
          await evaluate(targetBars, coin, horizon);
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat candle historis dari Hyperliquid.'
        );
      } finally {
        setLoading(false);
      }
    },
    [btcCacheKey, cacheKey, candlesCache, coin, evaluate, horizon]
  );

  // Auto-load & evaluate whenever coin/horizon changes (uses cache if present)
  useEffect(() => {
    void fetchAndRun(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coin, horizon]);

  // Re-evaluate in parallel from cached candles when strategy execution controls change
  useEffect(() => {
    const cached = candlesCache[cacheKey];
    if (cached && cached.length >= 80) {
      void evaluate(cached, coin, horizon);
    }
  }, [cacheKey, candlesCache, coin, evaluate, horizon]);

  const applyPreset = (preset: 'spot_beat' | 'aggr_2x' | 'strict') => {
    if (preset === 'spot_beat') {
      setExecMode('compound');
      setDirection('long_only');
      setLeverage(1);
      setAllocationPct(95);
    } else if (preset === 'aggr_2x') {
      setExecMode('compound');
      setDirection('long_only');
      setLeverage(2);
      setAllocationPct(95);
    } else {
      setExecMode('strict_sl_be_tp');
      setDirection('long_short');
      setLeverage(5);
      setAllocationPct(25);
    }
  };

  const handleSaveChampion = (strat: StrategyBacktestResult) => {
    if (!result) return;
    const payload: ChampionStrategyBinding = {
      strategyId: strat.id,
      strategyName: strat.name,
      coin: result.coin,
      horizon: result.horizon,
      execMode,
      direction,
      leverage,
      allocationPct,
      totalReturnPct: strat.totalReturnPct,
      alphaVsMarketPct: strat.alphaVsMarketPct,
      oosReturnPct: strat.oos.outOfSampleReturnPct,
      oosBeatsMarket: strat.oos.oosBeatsMarket,
      savedAtMs: Date.now(),
    };
    setSavedChampion(payload);
    saveChampionBinding(payload);
    onChampionChange?.(payload);
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 1800);
  };

  const handleClearChampion = () => {
    setSavedChampion(null);
    clearSavedChampion();
    onChampionChange?.(null);
  };

  const filteredSorted = useMemo(() => {
    if (!result) return [];
    const list =
      catFilter === 'ALL'
        ? [...result.strategies]
        : result.strategies.filter(s => s.category === catFilter);
    list.sort((a, b) => {
      switch (sortBy) {
        case 'oos':
          return b.oos.outOfSampleReturnPct - a.oos.outOfSampleReturnPct;
        case 'score':
          return b.broto1Score - a.broto1Score;
        case 'sharpe':
          return b.sharpeRatio - a.sharpeRatio;
        case 'winrate':
          return b.winRatePct - a.winRatePct;
        case 'dd':
          return a.maxDrawdownPct - b.maxDrawdownPct;
        case 'pf':
          return b.profitFactor - a.profitFactor;
        case 'return':
        default:
          return b.totalReturnPct - a.totalReturnPct;
      }
    });
    return list;
  }, [catFilter, result, sortBy]);

  const champion = result?.bestReturn ?? null;
  const runnerUp = result?.strategies[1] ?? null;
  const thirdPlace = result?.strategies[2] ?? null;
  const activeFocusId = hoveredId ?? selectedId;
  const selectedStrat = useMemo(
    () => result?.strategies.find(s => s.id === selectedId) ?? champion,
    [champion, result, selectedId]
  );

  // Live BTC benchmark equity & return synced with real-time WebSocket BTC tick
  const btcBenchmarkInfo = useMemo(() => {
    if (!result) return null;
    const initEq = result.initialEquity;
    const rawBtc = coin === 'BTC' ? candlesCache[cacheKey] : candlesCache[btcCacheKey];
    if (!rawBtc || rawBtc.length < 2) {
      const livePx = coin === 'BTC' && liveBtcPx > 0 ? liveBtcPx : result.endPx;
      const retPct = ((livePx - result.startPx) / result.startPx) * 100;
      return {
        label: coin === 'BTC' ? 'BTC Market (Live)' : `${coin} Market`,
        returnPct: retPct,
        livePx,
        tsMap: null as Map<number, number> | null,
        startPx: result.startPx,
        maxDdPct: result.buyHoldMaxDrawdownPct,
      };
    }

    const startPx = rawBtc[0].c;
    const livePx = liveBtcPx > 0 ? liveBtcPx : rawBtc[rawBtc.length - 1].c;
    const tsMap = new Map<number, number>();
    let peak = initEq;
    let maxDd = 0;
    for (let i = 0; i < rawBtc.length; i++) {
      const px = i === rawBtc.length - 1 && liveBtcPx > 0 ? liveBtcPx : rawBtc[i].c;
      const eq = initEq * (px / startPx);
      tsMap.set(rawBtc[i].t, eq);
      if (eq > peak) peak = eq;
      if (peak > 0) {
        const dd = ((peak - eq) / peak) * 100;
        if (dd > maxDd) maxDd = dd;
      }
    }
    return {
      label: liveBtcPx > 0 ? 'BTC Benchmark (Live WS)' : 'BTC Benchmark',
      returnPct: ((livePx - startPx) / startPx) * 100,
      livePx,
      tsMap,
      startPx,
      maxDdPct: maxDd,
    };
  }, [btcCacheKey, cacheKey, candlesCache, coin, liveBtcPx, result]);

  // Build unified Recharts dataset with all 21 strategies + live BTC benchmark
  const chartData = useMemo(() => {
    if (!result || !champion) return [];
    const initEq = result.initialEquity;
    const len = result.buyHoldCurve.length;
    const rows: Array<Record<string, number | string>> = [];

    const toVal = (eq: number) =>
      chartScale === 'pct' ? +(((eq - initEq) / initEq) * 100).toFixed(2) : +eq.toFixed(2);

    for (let i = 0; i < len; i++) {
      const bhPt = result.buyHoldCurve[i];
      const row: Record<string, number | string> = {
        date: bhPt.date,
      };
      // BTC Benchmark curve (live-tick synced on final point!)
      let btcEq = bhPt.equity;
      if (btcBenchmarkInfo?.tsMap && btcBenchmarkInfo.tsMap.has(bhPt.ts)) {
        btcEq = btcBenchmarkInfo.tsMap.get(bhPt.ts) as number;
      } else if (i === len - 1 && coin === 'BTC' && liveBtcPx > 0) {
        btcEq = initEq * (liveBtcPx / result.startPx);
      }
      row.btcBench = toVal(btcEq);

      for (const s of result.strategies) {
        const pt = s.curve[i];
        row[s.id] = toVal(pt?.equity ?? bhPt.equity);
      }
      rows.push(row);
    }
    return rows;
  }, [btcBenchmarkInfo, champion, chartScale, coin, liveBtcPx, result]);

  // Which lines to render on the main Recharts equity curve
  const renderedStrategies = useMemo(() => {
    if (!result) return [];
    if (chartView === 'all21') return result.strategies;
    const picks = [champion, runnerUp, thirdPlace, selectedStrat].filter(
      (s): s is StrategyBacktestResult => Boolean(s)
    );
    const seen = new Set<string>();
    return picks.filter(s => {
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }, [champion, chartView, result, runnerUp, selectedStrat, thirdPlace]);

  // BarChart comparison across all 21 strategies
  const barChartData = useMemo(() => {
    if (!result) return [];
    const arr = [...result.strategies];
    arr.sort((a, b) => {
      if (compareMetric === 'winrate') return b.winRatePct - a.winRatePct;
      if (compareMetric === 'sharpe') return b.sharpeRatio - a.sharpeRatio;
      if (compareMetric === 'dd') return a.maxDrawdownPct - b.maxDrawdownPct;
      return b.totalReturnPct - a.totalReturnPct;
    });
    return arr.map(s => ({
      id: s.id,
      shortName: s.name.split('(')[0].trim().slice(0, 14),
      fullName: s.name,
      val:
        compareMetric === 'winrate'
          ? s.winRatePct
          : compareMetric === 'sharpe'
          ? s.sharpeRatio
          : compareMetric === 'dd'
          ? s.maxDrawdownPct
          : s.totalReturnPct,
      beats: s.beatsMarket,
    }));
  }, [compareMetric, result]);

  const refLineVal =
    compareMetric === 'return'
      ? btcBenchmarkInfo?.returnPct ?? result?.buyHoldReturnPct ?? 0
      : compareMetric === 'dd'
      ? btcBenchmarkInfo?.maxDdPct ?? result?.buyHoldMaxDrawdownPct ?? 0
      : compareMetric === 'sharpe'
      ? 1.0
      : 50;

  return (
    <div className="rounded-xl border border-emerald-400/25 bg-[#0b0f17] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] bg-[#080b12] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-400/20 to-sky-400/20 border border-emerald-400/35 flex items-center justify-center text-emerald-300 shrink-0">
            <Trophy size={16} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-white tracking-tight">
                {isId
                  ? 'broto1 · Backtest Paralel 21 Strategi vs Market BTC'
                  : 'broto1 · Parallel 21-Strategy Backtest vs BTC Market'}
              </h3>
              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                <Layers size={10} />
                {progress.done}/{progress.total} selesai
              </span>
              {result && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-400/30">
                  {result.coin} · {getHorizonMeta(result.horizon).label} · {result.barsCount} bar
                </span>
              )}
              {liveBtcPx > 0 && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-amber-200 border border-amber-400/30">
                  BTC Live: ${liveBtcPx.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                </span>
              )}
              {savedChampion && (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-400/15 text-[#F5C451] border border-amber-400/30">
                  <Award size={10} />
                  Juara: {savedChampion.strategyName} ({savedChampion.coin})
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {isId
                ? 'Uji paralel 21 strategi (Mean Reversion, Momentum Breakout, VWAP Cross, Bollinger Band Bounce, SuperTrend, dll.) tanpa lookahead bias.'
                : 'Parallel zero-lookahead evaluation of 21 strategies (Mean Reversion, Momentum Breakout, VWAP Cross, Bollinger Band Bounce, SuperTrend, etc.).'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => applyPreset('spot_beat')}
            className="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-400/35 transition-colors"
            title="Mode 1x Spot Long Only untuk membuktikan strategi bisa kalahkan market tanpa leverage"
          >
            1x Spot Beat Market
          </button>
          <button
            type="button"
            onClick={() => applyPreset('aggr_2x')}
            className="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-400/35 transition-colors"
          >
            Compound 2x
          </button>
          <button
            type="button"
            onClick={() => applyPreset('strict')}
            className="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold bg-amber-400/15 hover:bg-amber-400/25 text-[#F5C451] border border-amber-400/35 transition-colors"
          >
            Ketat SL-{slRoePct}/BE+{beTriggerRoePct}/TP+{tpRoePct}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchAndRun(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-400 hover:bg-emerald-300 text-slate-950 disabled:opacity-50 transition-colors"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            <span>Uji Paralel 21</span>
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="px-4 py-2.5 border-b border-white/[0.06] bg-[#080b12]/60 flex flex-wrap items-center gap-2 text-[11px]">
        <select
          aria-label="Pilih koin turnamen"
          value={coin}
          onChange={e => setCoin(e.target.value)}
          className="px-2 py-1 rounded-md bg-[#05070c] border border-white/[0.12] text-white font-mono"
        >
          {coinChoices.map(c => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          aria-label="Periode historis"
          value={horizon}
          onChange={e => setHorizon(e.target.value as ArenaHorizon)}
          className="px-2 py-1 rounded-md bg-[#05070c] border border-white/[0.12] text-slate-200 font-mono"
        >
          <option value="1d_4y">1D · 4 Tahun</option>
          <option value="1d_2y">1D · 2 Tahun</option>
          <option value="4h_180d">4H · 180 Hari</option>
          <option value="1h_60d">1H · 60 Hari</option>
        </select>

        <div className="inline-flex rounded-md bg-[#05070c] border border-white/[0.1] p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => setExecMode('compound')}
            className={`px-2 py-0.5 rounded font-semibold transition-colors ${
              execMode === 'compound' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            Compound Bebas
          </button>
          <button
            type="button"
            onClick={() => setExecMode('strict_sl_be_tp')}
            className={`px-2 py-0.5 rounded font-semibold transition-colors ${
              execMode === 'strict_sl_be_tp'
                ? 'bg-amber-400/20 text-[#F5C451]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            SL-{slRoePct}/BE+{beTriggerRoePct}/TP+{tpRoePct}
          </button>
        </div>

        <div className="inline-flex rounded-md bg-[#05070c] border border-white/[0.1] p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => setDirection('long_only')}
            className={`px-2 py-0.5 rounded font-semibold transition-colors ${
              direction === 'long_only' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            Long Only
          </button>
          <button
            type="button"
            onClick={() => setDirection('long_short')}
            className={`px-2 py-0.5 rounded font-semibold transition-colors ${
              direction === 'long_short' ? 'bg-rose-500/20 text-rose-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            Long & Short
          </button>
        </div>

        <label className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400">
          Lev
          <select
            value={leverage}
            onChange={e => setLeverage(Number(e.target.value))}
            className="px-1.5 py-1 rounded-md bg-[#05070c] border border-white/[0.12] text-white"
          >
            <option value={1}>1x</option>
            <option value={2}>2x</option>
            <option value={3}>3x</option>
            <option value={5}>5x</option>
          </select>
        </label>

        <label className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400">
          Alokasi
          <select
            value={allocationPct}
            onChange={e => setAllocationPct(Number(e.target.value))}
            className="px-1.5 py-1 rounded-md bg-[#05070c] border border-white/[0.12] text-white"
          >
            <option value={25}>25%</option>
            <option value={50}>50%</option>
            <option value={95}>95%</option>
          </select>
        </label>
      </div>

      <div className="p-4 space-y-4">
        {error && (
          <div className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading && !result && (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 size={22} className="animate-spin text-emerald-400" />
            <span>
              broto1 menguji paralel {progress.done}/{progress.total} strategi ({progress.lastName || coin})...
            </span>
          </div>
        )}

        {result && champion && (
          <>
            {/* broto1 Champion Verdict Banner */}
            <div
              className={`rounded-xl border px-3.5 py-3 flex flex-wrap items-center justify-between gap-3 ${
                champion.beatsMarket
                  ? 'border-emerald-400/40 bg-gradient-to-r from-emerald-500/[0.12] via-[#080b12] to-sky-500/[0.06]'
                  : 'border-amber-400/35 bg-amber-500/[0.06]'
              }`}
            >
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                      champion.beatsMarket
                        ? 'bg-emerald-400 text-slate-950 border-emerald-300'
                        : 'bg-amber-400/20 text-[#F5C451] border-amber-400/40'
                    }`}
                  >
                    <Trophy size={10} />
                    {champion.beatsMarket ? 'KALAHKAN MARKET ✓' : 'DI BAWAH MARKET'}
                  </span>
                  <span className="text-sm font-bold text-white">{champion.name}</span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${CAT_BADGE[champion.category]}`}
                  >
                    {champion.category}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">
                    {result.startDate} → {result.endDate}
                  </span>
                </div>
                <p className="text-[11px] text-slate-200 leading-relaxed">
                  {result.verdictSummary}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSaveChampion(selectedStrat ?? champion)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-amber-400 hover:bg-amber-300 text-slate-950 transition-colors"
                >
                  {justSaved ? <Check size={12} /> : <Zap size={12} />}
                  <span>
                    {justSaved
                      ? 'Terhubung ke Gate!'
                      : `Kunci ${selectedStrat && selectedStrat.id !== champion.id ? selectedStrat.name.split('(')[0].trim() : 'Juara'} ke Gate Live`}
                  </span>
                </button>
                {savedChampion && (
                  <button
                    type="button"
                    onClick={handleClearChampion}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[10px] font-semibold bg-white/[0.06] hover:bg-rose-500/20 text-slate-300 hover:text-rose-200 border border-white/[0.12] transition-colors"
                    title="Lepas kunci strategi juara dari Gate 4"
                  >
                    <X size={11} />
                    <span>Lepas Kunci</span>
                  </button>
                )}
              </div>
            </div>

            {/* KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2 font-mono">
              <div className="rounded-lg border border-emerald-400/25 bg-[#080b12] px-3 py-2">
                <div className="text-[9px] text-slate-500 uppercase">Profit Juara</div>
                <div
                  className={`text-sm font-black mt-0.5 ${
                    champion.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {fmtPct(champion.totalReturnPct)}
                </div>
                <div className="text-[9px] text-slate-400">{fmtUsd(champion.finalEquity)}</div>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-[#080b12] px-3 py-2">
                <div className="text-[9px] text-slate-500 uppercase">
                  {btcBenchmarkInfo?.label ?? 'Benchmark BTC'}
                </div>
                <div className="text-sm font-black text-slate-200 mt-0.5">
                  {fmtPct(btcBenchmarkInfo?.returnPct ?? result.buyHoldReturnPct)}
                </div>
                <div className="text-[9px] text-slate-400">
                  DD {(btcBenchmarkInfo?.maxDdPct ?? result.buyHoldMaxDrawdownPct).toFixed(1)}%
                </div>
              </div>
              <div className="rounded-lg border border-sky-400/25 bg-[#080b12] px-3 py-2">
                <div className="text-[9px] text-slate-500 uppercase">Alpha vs Market</div>
                <div
                  className={`text-sm font-black mt-0.5 ${
                    champion.alphaVsMarketPct >= 0 ? 'text-sky-300' : 'text-rose-400'
                  }`}
                >
                  {fmtPct(champion.alphaVsMarketPct)}
                </div>
                <div className="text-[9px] text-slate-400">Win Rate {champion.winRatePct.toFixed(1)}%</div>
              </div>
              <div className="rounded-lg border border-amber-400/25 bg-[#080b12] px-3 py-2">
                <div className="text-[9px] text-slate-500 uppercase">Kalahkan Market</div>
                <div className="text-sm font-black text-[#F5C451] mt-0.5">
                  {result.beatMarketCount}/{result.strategies.length}
                </div>
                <div className="text-[9px] text-slate-400">Strategi Menang</div>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-[#080b12] px-3 py-2">
                <div className="text-[9px] text-slate-500 uppercase">Max DD Juara</div>
                <div className="text-sm font-black text-white mt-0.5">
                  {champion.maxDrawdownPct.toFixed(1)}%
                </div>
                <div className="text-[9px] text-slate-400">
                  {champion.maxDrawdownPct < result.buyHoldMaxDrawdownPct
                    ? 'Lebih aman dari B&H'
                    : 'Di atas DD B&H'}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-[#080b12] px-3 py-2">
                <div className="text-[9px] text-slate-500 uppercase">Sharpe Terbaik</div>
                <div className="text-sm font-black text-emerald-300 mt-0.5">
                  {result.bestSharpe.sharpeRatio.toFixed(2)}
                </div>
                <div className="text-[9px] text-slate-400 truncate">
                  {result.bestSharpe.name}
                </div>
              </div>
            </div>

            {/* Interactive Recharts Cumulative Equity Comparison: ALL 21 Strategies vs Live BTC Benchmark */}
            <div className="rounded-xl border border-white/[0.08] bg-[#080b12] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 font-semibold text-white">
                  <BarChart3 size={13} className="text-emerald-400" />
                  <span>
                    {chartView === 'all21'
                      ? 'Kurva Ekuitas Kumulatif: Semua 21 Strategi broto1 vs Benchmark BTC'
                      : 'Kurva Ekuitas Kumulatif: Top 3 + Pilihan vs Benchmark BTC'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <div className="inline-flex rounded-md bg-[#05070c] border border-white/[0.1] p-0.5">
                    <button
                      type="button"
                      onClick={() => setChartView('all21')}
                      className={`px-2 py-0.5 rounded font-semibold transition-colors ${
                        chartView === 'all21'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Semua 21
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartView('top3')}
                      className={`px-2 py-0.5 rounded font-semibold transition-colors ${
                        chartView === 'top3'
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Top 3 + Pilihan
                    </button>
                  </div>

                  <div className="inline-flex rounded-md bg-[#05070c] border border-white/[0.1] p-0.5">
                    <button
                      type="button"
                      onClick={() => setChartScale('pct')}
                      className={`px-2 py-0.5 rounded font-semibold transition-colors ${
                        chartScale === 'pct'
                          ? 'bg-amber-400/20 text-[#F5C451]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      % Kumulatif
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartScale('usd')}
                      className={`px-2 py-0.5 rounded font-semibold transition-colors ${
                        chartScale === 'usd'
                          ? 'bg-amber-400/20 text-[#F5C451]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Ekuitas ($)
                    </button>
                  </div>
                </div>
              </div>

              <div className="h-[290px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 9, fill: '#64748b' }}
                      minTickGap={36}
                    />
                    <YAxis
                      tick={{ fontSize: 9, fill: '#64748b' }}
                      tickFormatter={v =>
                        chartScale === 'pct'
                          ? `${Number(v) >= 0 ? '+' : ''}${Math.round(Number(v))}%`
                          : `$${Math.round(Number(v) / 1000)}k`
                      }
                      width={52}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0b0f17',
                        borderColor: 'rgba(255,255,255,0.16)',
                        borderRadius: '8px',
                        fontSize: '10px',
                        maxHeight: '280px',
                        overflowY: 'auto',
                      }}
                      itemSorter={item => -Number(item.value ?? 0)}
                      formatter={(val: unknown, name: unknown) => [
                        chartScale === 'pct'
                          ? fmtPct(Number(val ?? 0))
                          : fmtUsd(Number(val ?? 0)),
                        String(name ?? ''),
                      ]}
                    />

                    {/* All 21 (or Top 3 + selected) strategy lines */}
                    {renderedStrategies.map(s => {
                      const rankIdx = result.strategies.findIndex(item => item.id === s.id);
                      const color = PALETTE_21[rankIdx % PALETTE_21.length];
                      const isFocused = activeFocusId === s.id;
                      const isTop3 = rankIdx < 3;
                      const opacity =
                        chartView === 'top3'
                          ? isFocused || !hoveredId
                            ? 1
                            : 0.35
                          : isFocused
                          ? 1
                          : hoveredId
                          ? 0.14
                          : isTop3
                          ? 0.92
                          : 0.34;
                      const strokeWidth = isFocused ? 3 : isTop3 ? 2 : 1.1;

                      return (
                        <Line
                          key={s.id}
                          type="monotone"
                          dataKey={s.id}
                          name={`#${rankIdx + 1} ${s.name}`}
                          stroke={color}
                          strokeOpacity={opacity}
                          strokeWidth={strokeWidth}
                          dot={false}
                          isAnimationActive={false}
                        />
                      );
                    })}

                    {/* 70/30 Out-of-Sample Split Marker */}
                    <ReferenceLine
                      x={result.splitDate}
                      stroke="#F5C451"
                      strokeDasharray="4 4"
                      strokeWidth={1.5}
                      label={{
                        value: '70/30 OOS →',
                        position: 'insideTopRight',
                        fill: '#F5C451',
                        fontSize: 9,
                      }}
                    />

                    {/* Live BTC Market Benchmark Line (always bold dashed on top) */}
                    <Line
                      type="monotone"
                      dataKey="btcBench"
                      name={btcBenchmarkInfo?.label ?? 'Benchmark Market BTC'}
                      stroke="#f8fafc"
                      strokeDasharray="6 4"
                      strokeWidth={2.2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {/* Interactive Legend Chips for Hover/Click Spotlight */}
              <div className="flex flex-wrap gap-1 pt-0.5">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono bg-white/[0.08] text-white border border-white/25">
                  <span className="w-2.5 border-t-2 border-dashed border-white inline-block" />
                  {btcBenchmarkInfo?.label ?? 'BTC Benchmark'} (
                  {fmtPct(btcBenchmarkInfo?.returnPct ?? result.buyHoldReturnPct)})
                </span>
                {result.strategies.map((s, idx) => {
                  const color = PALETTE_21[idx % PALETTE_21.length];
                  const isSel = selectedStrat?.id === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onMouseEnter={() => setHoveredId(s.id)}
                      onMouseLeave={() => setHoveredId(null)}
                      onClick={() => setSelectedId(s.id)}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono border transition-colors ${
                        isSel
                          ? 'bg-sky-500/20 text-white border-sky-400/50'
                          : 'bg-[#05070c] text-slate-300 border-white/[0.08] hover:border-white/25'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span>#{idx + 1}</span>
                      <span className="max-w-[92px] truncate">{s.name.split('(')[0].trim()}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Parallel Metric Comparison BarChart (Win Rate / Sharpe / Max DD / Return) */}
            <div className="rounded-xl border border-white/[0.08] bg-[#080b12] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-white">
                  Perbandingan Metrik 21 Strategi
                </span>
                <div className="flex flex-wrap gap-1 text-[10px]">
                  {(
                    [
                      ['return', 'Return % vs BTC'],
                      ['winrate', 'Win Rate %'],
                      ['sharpe', 'Sharpe Ratio'],
                      ['dd', 'Max Drawdown %'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setCompareMetric(key)}
                      className={`px-2 py-0.5 rounded font-semibold border transition-colors ${
                        compareMetric === key
                          ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                          : 'bg-[#05070c] text-slate-400 border-white/[0.08] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barChartData} margin={{ top: 8, right: 8, left: 0, bottom: 26 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                    <XAxis
                      dataKey="shortName"
                      tick={{ fontSize: 8.5, fill: '#94a3b8' }}
                      angle={-32}
                      textAnchor="end"
                      interval={0}
                      height={48}
                    />
                    <YAxis
                      tick={{ fontSize: 9, fill: '#64748b' }}
                      width={42}
                      tickFormatter={v =>
                        compareMetric === 'sharpe'
                          ? Number(v).toFixed(1)
                          : `${Math.round(Number(v))}%`
                      }
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0b0f17',
                        borderColor: 'rgba(255,255,255,0.16)',
                        borderRadius: '8px',
                        fontSize: '11px',
                      }}
                      labelFormatter={(_label, payload) =>
                        String(payload?.[0]?.payload?.fullName ?? '')
                      }
                      formatter={(val: unknown) => [
                        compareMetric === 'sharpe'
                          ? Number(val ?? 0).toFixed(2)
                          : `${Number(val ?? 0).toFixed(1)}%`,
                        compareMetric === 'return'
                          ? 'Return'
                          : compareMetric === 'winrate'
                          ? 'Win Rate'
                          : compareMetric === 'sharpe'
                          ? 'Sharpe'
                          : 'Max DD',
                      ]}
                    />
                    <ReferenceLine
                      y={refLineVal}
                      stroke="#f8fafc"
                      strokeDasharray="4 4"
                      strokeWidth={1.3}
                    />
                    <Bar
                      dataKey="val"
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                      onClick={d => {
                        const id = (d as { id?: string })?.id;
                        if (id) setSelectedId(id);
                      }}
                    >
                      {barChartData.map(entry => {
                        const isSel = selectedStrat?.id === entry.id;
                        const fill =
                          compareMetric === 'dd'
                            ? entry.val <= refLineVal
                              ? '#34d399'
                              : '#fb7185'
                            : compareMetric === 'return'
                            ? entry.beats
                              ? '#34d399'
                              : entry.val >= 0
                              ? '#38bdf8'
                              : '#fb7185'
                            : compareMetric === 'sharpe'
                            ? entry.val >= 1
                              ? '#34d399'
                              : entry.val >= 0.5
                              ? '#F5C451'
                              : '#94a3b8'
                            : entry.val >= 50
                            ? '#34d399'
                            : '#F5C451';
                        return (
                          <Cell
                            key={entry.id}
                            fill={fill}
                            fillOpacity={isSel ? 1 : 0.78}
                            stroke={isSel ? '#ffffff' : 'none'}
                            strokeWidth={isSel ? 1.5 : 0}
                            className="cursor-pointer"
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Selected Strategy Detail Strip */}
            {selectedStrat && (
              <div className="rounded-lg border border-sky-400/25 bg-sky-500/[0.04] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
                <div className="flex flex-wrap items-center gap-2">
                  <Activity size={12} className="text-sky-400" />
                  <span className="text-white font-bold">{selectedStrat.name}</span>
                  <span className="text-slate-400">{selectedStrat.shortDesc}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-slate-300">
                  <span>Skor broto1: <strong className="text-emerald-300">{selectedStrat.broto1Score}</strong></span>
                  <span>Eksposur: <strong className="text-white">{selectedStrat.exposurePct.toFixed(0)}%</strong></span>
                  <span>Avg Hold: <strong className="text-white">{selectedStrat.avgHoldBars} bar</strong></span>
                  <span>
                    Exit: <strong className="text-emerald-300">TP {selectedStrat.tpCount}</strong> ·{' '}
                    <strong className="text-[#F5C451]">BE {selectedStrat.beCount}</strong> ·{' '}
                    <strong className="text-rose-300">SL {selectedStrat.slCount}</strong> ·{' '}
                    <strong className="text-slate-200">Sig {selectedStrat.signalExitCount}</strong>
                  </span>
                </div>
              </div>
            )}

            {/* Filter & Sort Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ['ALL', 'Semua (21)'],
                    ['Trend', 'Trend'],
                    ['Breakout', 'Breakout'],
                    ['MeanRev', 'Mean Rev'],
                    ['Momentum', 'Momentum'],
                    ['Adaptive', 'Adaptive'],
                  ] as const
                ).map(([cat, label]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCatFilter(cat)}
                    className={`px-2 py-1 rounded-md font-semibold border transition-colors ${
                      catFilter === cat
                        ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35'
                        : 'bg-white/[0.03] text-slate-400 border-white/[0.08] hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-1.5 text-slate-400 font-mono">
                Urutkan:
                <select
                  value={sortBy}
                  onChange={e => setSortBy(e.target.value as SortKey)}
                  className="px-2 py-1 rounded-md bg-[#05070c] border border-white/[0.12] text-slate-200"
                >
                  <option value="return">Profit / Alpha Tertinggi</option>
                  <option value="oos">OOS 30% Tertinggi (Anti-Overfit)</option>
                  <option value="score">Skor broto1 Tertinggi</option>
                  <option value="sharpe">Sharpe Tertinggi</option>
                  <option value="dd">Drawdown Terkecil</option>
                  <option value="winrate">Win Rate Tertinggi</option>
                  <option value="pf">Profit Factor Tertinggi</option>
                </select>
              </label>
            </div>

            {/* 21-Strategy Ranked Leaderboard Table */}
            <div className="rounded-xl border border-white/[0.08] bg-[#05070c] overflow-hidden">
              <div className="max-h-[380px] overflow-auto">
                <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                  <thead className="sticky top-0 bg-[#080b12] text-[9px] uppercase text-slate-400 border-b border-white/[0.08] z-10">
                    <tr>
                      <th className="py-2 px-2.5">#</th>
                      <th className="py-2 px-2.5">Strategi</th>
                      <th className="py-2 px-2.5">Kategori</th>
                      <th className="py-2 px-2.5 text-right">Return</th>
                      <th className="py-2 px-2.5 text-right">OOS 30%</th>
                      <th className="py-2 px-2.5 text-right">Alpha vs Mkt</th>
                      <th className="py-2 px-2.5 text-right">Max DD</th>
                      <th className="py-2 px-2.5 text-right">Sharpe</th>
                      <th className="py-2 px-2.5 text-right">Win Rate</th>
                      <th className="py-2 px-2.5 text-right">PF</th>
                      <th className="py-2 px-2.5 text-right">Trade</th>
                      <th className="py-2 px-2.5 text-right">Skor</th>
                      <th className="py-2 px-2.5 text-center">Validasi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSorted.map((s, idx) => {
                      const isSel = selectedStrat?.id === s.id;
                      const isChamp = champion.id === s.id;
                      return (
                        <tr
                          key={s.id}
                          onMouseEnter={() => setHoveredId(s.id)}
                          onMouseLeave={() => setHoveredId(null)}
                          onClick={() => setSelectedId(s.id)}
                          className={`border-b border-white/[0.04] cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-sky-500/[0.12]'
                              : isChamp
                              ? 'bg-emerald-500/[0.06] hover:bg-emerald-500/[0.1]'
                              : 'hover:bg-white/[0.04]'
                          }`}
                        >
                          <td className="py-2 px-2.5 text-slate-400">
                            {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                          </td>
                          <td className="py-2 px-2.5 font-sans">
                            <div className="font-semibold text-white whitespace-nowrap">{s.name}</div>
                            <div className="text-[9px] text-slate-500 truncate max-w-[200px]">
                              {s.shortDesc}
                            </div>
                          </td>
                          <td className="py-2 px-2.5">
                            <span
                              className={`text-[9px] px-1.5 py-0.5 rounded border whitespace-nowrap ${CAT_BADGE[s.category]}`}
                            >
                              {s.category}
                            </span>
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-bold whitespace-nowrap ${
                              s.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {fmtPct(s.totalReturnPct)}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right whitespace-nowrap ${
                              s.oos.outOfSampleReturnPct >= 0 ? 'text-emerald-300' : 'text-rose-400'
                            }`}
                          >
                            {fmtPct(s.oos.outOfSampleReturnPct)}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right whitespace-nowrap ${
                              s.alphaVsMarketPct >= 0 ? 'text-sky-300' : 'text-rose-400/90'
                            }`}
                          >
                            {fmtPct(s.alphaVsMarketPct)}
                          </td>
                          <td className="py-2 px-2.5 text-right text-slate-300 whitespace-nowrap">
                            {s.maxDrawdownPct.toFixed(1)}%
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right whitespace-nowrap ${
                              s.sharpeRatio >= 1
                                ? 'text-emerald-300'
                                : s.sharpeRatio >= 0.5
                                ? 'text-slate-200'
                                : 'text-slate-500'
                            }`}
                          >
                            {s.sharpeRatio.toFixed(2)}
                          </td>
                          <td className="py-2 px-2.5 text-right text-slate-300 whitespace-nowrap">
                            {s.winRatePct.toFixed(1)}%
                          </td>
                          <td className="py-2 px-2.5 text-right text-slate-300 whitespace-nowrap">
                            {s.profitFactor.toFixed(2)}
                          </td>
                          <td className="py-2 px-2.5 text-right text-slate-400 whitespace-nowrap">
                            {s.totalTrades}
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-[#F5C451] whitespace-nowrap">
                            {s.broto1Score}
                          </td>
                          <td className="py-2 px-2.5 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {s.beatsMarket ? (
                                <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/35">
                                  <TrendingUp size={9} /> BEAT
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-white/[0.04] text-slate-500 border border-white/[0.08]">
                                  <ShieldCheck size={9} /> TRAIL
                                </span>
                              )}
                              {s.oos.isRobust ? (
                                <span
                                  className="text-[8px] font-bold px-1 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-400/35"
                                  title="Lulus validasi Out-of-Sample 70/30"
                                >
                                  OOS✓
                                </span>
                              ) : (
                                <span
                                  className="text-[8px] px-1 py-0.5 rounded bg-amber-500/10 text-amber-300/80 border border-amber-400/25"
                                  title="Performa 30% OOS lemah / risiko overfit"
                                >
                                  FIT!
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
