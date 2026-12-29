import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Brain,
  Check,
  Code2,
  Copy,
  Layers,
  Loader2,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fmtPx,
  getCandlesRange,
  getFundingHistory,
  type FundingHistoryItem,
  type Market,
  type WhaleConcentrationSummary,
} from '../api';
import { useLocal } from '../hooks';
import {
  parseCandles,
  type OnChainTrainedModel,
  type ParsedCandle,
} from '../indicators';
import {
  autoTunePyTorchMlConfig,
  buildOnChainModelFromSimulation,
  buildPyTorchMlBacktestScript,
  DEFAULT_PYTORCH_ML_SIM_CONFIG,
  runPyTorchMlBacktest,
  type MlActivation,
  type PyTorchMlBacktestResult,
  type PyTorchMlSimConfig,
} from '../pytorchMlBacktest';

interface PyTorchMlBacktestModuleProps {
  coin: string;
  tf: '15m' | '1h' | '4h' | '1d';
  activeMarket?: Market;
  whaleSummary: WhaleConcentrationSummary | null;
  shortWindow: number;
  longWindow: number;
  onChangeWindows?: (shortW: number, longW: number) => void;
  lang: 'id' | 'en';
  uiMode?: 'beginner' | 'pro';
  onApplyTrainedModel: (model: OnChainTrainedModel) => void;
}

export function PyTorchMlBacktestModule({
  coin,
  tf,
  activeMarket,
  whaleSummary,
  shortWindow,
  longWindow,
  onChangeWindows,
  lang,
  uiMode = 'pro',
  onApplyTrainedModel,
}: PyTorchMlBacktestModuleProps) {
  const isId = lang === 'id';

  const [cfg, setCfg] = useLocal<PyTorchMlSimConfig>(
    'hs_pytorch_ml_sim_cfg_v1',
    DEFAULT_PYTORCH_ML_SIM_CONFIG
  );

  const [candles, setCandles] = useState<ParsedCandle[]>([]);
  const [fundingHistory, setFundingHistory] = useState<FundingHistoryItem[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [simBusy, setSimBusy] = useState(false);
  const [tuneBusy, setTuneBusy] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [result, setResult] = useState<PyTorchMlBacktestResult | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [showAdvancedControls, setShowAdvancedControls] = useState(uiMode === 'pro');

  useEffect(() => {
    setShowAdvancedControls(uiMode === 'pro');
  }, [uiMode]);

  const [chartMode, setChartMode] = useState<'return' | 'drawdown'>('return');
  const [bottomTab, setBottomTab] = useState<'trades' | 'python'>('trades');
  const [copiedCode, setCopiedCode] = useState(false);

  const autoDebounceRef = useRef<number | null>(null);

  const whaleCoinSkewPct = useMemo(() => {
    const w = whaleSummary?.byCoin?.[coin];
    if (!w || w.totalUsd <= 0) return null;
    return ((w.longUsd - w.shortUsd) / w.totalUsd) * 100;
  }, [whaleSummary, coin]);

  const fetchHistoricalDataset = useCallback(async () => {
    setLoadingData(true);
    setDataError(null);
    try {
      const effectiveDays =
        tf === '1d'
          ? Math.max(120, cfg.lookbackDays)
          : tf === '4h'
          ? Math.max(45, cfg.lookbackDays)
          : tf === '15m'
          ? Math.min(30, cfg.lookbackDays)
          : cfg.lookbackDays;

      const endMs = Date.now();
      const startMs = endMs - effectiveDays * 24 * 3600 * 1000;

      const [cRes, fRes] = await Promise.allSettled([
        getCandlesRange(coin, tf, startMs, endMs),
        getFundingHistory(coin, Math.min(45, effectiveDays)),
      ]);

      const parsed =
        cRes.status === 'fulfilled' && Array.isArray(cRes.value)
          ? parseCandles(cRes.value)
          : [];
      const funding =
        fRes.status === 'fulfilled' && Array.isArray(fRes.value) ? fRes.value : [];

      if (parsed.length < Math.max(85, longWindow + 25)) {
        throw new Error(
          isId
            ? `Data historis ${coin} (${tf}) hanya ${parsed.length} bar — coba perbesar Lookback atau perkecil SMA_Long.`
            : `Only ${parsed.length} bars loaded for ${coin} (${tf}) — increase lookback or reduce SMA_Long.`
        );
      }
      setCandles(parsed);
      setFundingHistory(funding);
    } catch (err) {
      setCandles([]);
      setDataError(
        err instanceof Error ? err.message : 'Gagal mengambil data historis Hyperliquid.'
      );
    } finally {
      setLoadingData(false);
    }
  }, [coin, tf, cfg.lookbackDays, longWindow, isId]);

  useEffect(() => {
    void fetchHistoricalDataset();
  }, [fetchHistoricalDataset]);

  const activeMarketRef = useRef(activeMarket);
  activeMarketRef.current = activeMarket;

  const executeSimulation = useCallback(
    (overrideCfg?: PyTorchMlSimConfig) => {
      if (candles.length < Math.max(70, longWindow + 20)) return;
      setSimBusy(true);
      try {
        const res = runPyTorchMlBacktest({
          coin,
          tf,
          candles,
          fundingHistory,
          market: activeMarketRef.current,
          whaleCoinSkewPct,
          config: overrideCfg || cfg,
          shortWindow,
          longWindow,
        });
        if (res) {
          setResult(res);
          setDataError(null);
        } else {
          setDataError(
            isId
              ? 'Sampel berlabel tidak cukup untuk split & horizon saat ini.'
              : 'Not enough labeled samples for the current split/horizon settings.'
          );
        }
      } finally {
        setSimBusy(false);
      }
    },
    [
      candles,
      longWindow,
      coin,
      tf,
      fundingHistory,
      whaleCoinSkewPct,
      cfg,
      shortWindow,
      isId,
    ]
  );

  // Automatically re-run simulation when dataset loads or when autoRunOnChange is enabled
  useEffect(() => {
    if (!candles.length) return;
    if (!cfg.autoRunOnChange && result !== null) return;
    if (autoDebounceRef.current) window.clearTimeout(autoDebounceRef.current);
    autoDebounceRef.current = window.setTimeout(() => {
      executeSimulation();
    }, 180);
    return () => {
      if (autoDebounceRef.current) window.clearTimeout(autoDebounceRef.current);
    };
  }, [candles, cfg, shortWindow, longWindow, executeSimulation]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAutoTune = () => {
    if (candles.length < Math.max(70, longWindow + 20)) return;
    setTuneBusy(true);
    setStatusBanner(null);
    window.setTimeout(() => {
      try {
        const tuned = autoTunePyTorchMlConfig({
          coin,
          tf,
          candles,
          fundingHistory,
          market: activeMarket,
          whaleCoinSkewPct,
          baseConfig: cfg,
          shortWindow,
          longWindow,
        });
        if (tuned) {
          setCfg(tuned.best.config);
          setResult(tuned.best.result);
          setStatusBanner(
            isId
              ? `Auto-Tune selesai (${tuned.testedCount} kombinasi diuji): Hidden=${tuned.best.config.hiddenSize}, LR=${tuned.best.config.learningRate}, Gate=${tuned.best.config.longThresholdPct}% → OOS Sharpe ${tuned.best.result.oosSharpe} · Alpha ${tuned.best.result.oosAlphaPct >= 0 ? '+' : ''}${tuned.best.result.oosAlphaPct}%.`
              : `Auto-Tune complete (${tuned.testedCount} configs): Hidden=${tuned.best.config.hiddenSize}, LR=${tuned.best.config.learningRate}, Gate=${tuned.best.config.longThresholdPct}% → OOS Sharpe ${tuned.best.result.oosSharpe}.`
          );
        }
      } finally {
        setTuneBusy(false);
      }
    }, 20);
  };

  const handleApplyToLive = () => {
    if (!result) return;
    const model = buildOnChainModelFromSimulation(
      result,
      fundingHistory.length,
      whaleCoinSkewPct !== null
    );
    onApplyTrainedModel(model);
    setStatusBanner(
      isId
        ? `Bobot PyTorch hasil simulasi (${coin} · ${tf}, Val Acc ${result.oosAccuracyPct}%) diterapkan ke Live Scoring Engine!`
        : `Applied simulated PyTorch weights (${coin} · ${tf}, Val Acc ${result.oosAccuracyPct}%) to the Live Scoring Engine!`
    );
  };

  const pyScript = useMemo(
    () =>
      buildPyTorchMlBacktestScript({
        coin,
        tf,
        cfg,
        shortWindow,
        longWindow,
      }),
    [coin, tf, cfg, shortWindow, longWindow]
  );

  const handleCopyPython = async () => {
    try {
      await navigator.clipboard.writeText(pyScript);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  // Prepare Recharts datasets for interactive performance visualization
  const chartData = useMemo(() => {
    if (!result || result.equityCurve.length === 0) return [];
    return result.equityCurve.map(p => {
      const strategyPct = +((p.cumStrategy - 1) * 100).toFixed(2);
      const marketPct = +((p.cumMarket - 1) * 100).toFixed(2);
      return {
        dateStr: p.dateStr,
        shortDate: p.dateStr.length > 10 ? p.dateStr.slice(5) : p.dateStr.slice(2),
        price: p.price,
        strategyPct,
        marketPct,
        alphaPct: +(strategyPct - marketPct).toFixed(2),
        drawdownPct: +p.drawdownPct.toFixed(2),
        mlProbPct: +p.mlProbPct.toFixed(1),
        positionLabel: p.position === 1 ? 'LONG' : p.position === -1 ? 'SHORT' : 'CASH',
        smaSignal: p.smaSignal,
      };
    });
  }, [result]);

  const featureChartData = useMemo(() => {
    if (!result) return [];
    return result.featureImportance.map(f => ({
      name: f.label.replace(' & ', '/'),
      weightPct: f.weightPct,
      signedCoef: f.signedCoef,
      direction: f.signedCoef >= 0 ? 'Bullish' : 'Bearish',
    }));
  }, [result]);

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
      {/* Header Bar */}
      <div className="px-4 py-3 border-b border-white/[0.08] bg-[#080b12] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#2962ff]/15 border border-[#2962ff]/35 flex items-center justify-center text-[#7aa7ff] shrink-0">
            <Brain size={16} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white tracking-tight flex items-center gap-2">
              <span>
                {isId
                  ? `Simulator Backtest Otomatis PyTorch ML (${coin} · ${tf})`
                  : `Automated PyTorch ML Backtest Simulator (${coin} · ${tf})`}
              </span>
              {result && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-300 border border-white/[0.08]">
                  6→{cfg.hiddenSize}→1 · {cfg.activation.toUpperCase()} · {result.elapsedMs}ms
                </span>
              )}
            </h3>
            <p className="text-[11px] text-slate-400">
              {isId
                ? 'Latih jaringan saraf PyTorch (MLP 2-Layer) & uji Walk-Forward Out-of-Sample otomatis tanpa look-ahead bias'
                : 'Customize 2-layer PyTorch neural hyperparameters and run chronological out-of-sample walk-forward backtests'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={cfg.lookbackDays}
            onChange={e =>
              setCfg(prev => ({
                ...prev,
                lookbackDays: Number(e.target.value) as PyTorchMlSimConfig['lookbackDays'],
              }))
            }
            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-slate-200 focus:outline-none focus:border-[#7aa7ff]/50"
          >
            <option value={14} className="bg-[#0b0f17]">Lookback 14d</option>
            <option value={30} className="bg-[#0b0f17]">Lookback 30d</option>
            <option value={60} className="bg-[#0b0f17]">Lookback 60d</option>
            <option value={90} className="bg-[#0b0f17]">Lookback 90d</option>
            <option value={180} className="bg-[#0b0f17]">Lookback 180d</option>
          </select>

          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-[11px] text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={cfg.autoRunOnChange}
              onChange={e => setCfg(prev => ({ ...prev, autoRunOnChange: e.target.checked }))}
              className="accent-emerald-400"
            />
            <span>Auto-Run</span>
          </label>

          <button
            type="button"
            disabled={loadingData || tuneBusy || candles.length < 70}
            onClick={handleAutoTune}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-semibold bg-amber-400/15 text-amber-200 border border-amber-400/35 hover:bg-amber-400/25 disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            {tuneBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            <span>{isId ? 'Auto-Tune Grid' : 'Auto-Tune Grid'}</span>
          </button>

          <button
            type="button"
            disabled={loadingData || simBusy || candles.length < 70}
            onClick={() => executeSimulation()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-[#2962ff]/25 text-white border border-[#2962ff]/45 hover:bg-[#2962ff]/35 disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            {loadingData || simBusy ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Play size={13} />
            )}
            <span>{isId ? 'Simulasi Ulang' : 'Run Simulation'}</span>
          </button>

          <button
            type="button"
            disabled={!result}
            onClick={handleApplyToLive}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-semibold bg-emerald-400/15 text-emerald-200 border border-emerald-400/35 hover:bg-emerald-400/25 disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            <Upload size={13} />
            <span>{isId ? 'Terapkan ke Live AI' : 'Apply to Live AI'}</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {!showAdvancedControls ? (
          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-300">
              {isId
                ? `Mode Pemula aktif: Parameter lanjutan PyTorch disembunyikan agar tampilan ringkas (SMA ${shortWindow}/${longWindow}, Fee+Slippage ${result?.effectiveCostBps ?? cfg.feeBps + (cfg.slippageBps ?? 2)} bps).`
                : `Beginner mode: advanced PyTorch controls collapsed.`}
            </span>
            <button
              type="button"
              onClick={() => setShowAdvancedControls(true)}
              className="px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[#8cb4ff] font-semibold"
            >
              {isId ? 'Buka Pengaturan Parameter' : 'Expand Controls'}
            </button>
          </div>
        ) : (
        <>
        {/* 1. Customizable PyTorch ML Hyperparameters Panel */}
        <div className="grid md:grid-cols-3 gap-3">
          {/* Col A: PyTorch Network Architecture */}
          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-white">
              <span className="flex items-center gap-1.5">
                <Layers size={13} className="text-[#7aa7ff]" />
                {isId ? 'Arsitektur PyTorch MLP' : 'PyTorch MLP Architecture'}
              </span>
              <button
                type="button"
                onClick={() => setCfg(DEFAULT_PYTORCH_ML_SIM_CONFIG)}
                title="Reset Default"
                className="text-[10px] text-slate-400 hover:text-white inline-flex items-center gap-1"
              >
                <RotateCcw size={10} />
                Reset
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div>
                <span className="text-slate-400 block mb-1">Hidden Layer (H)</span>
                <div className="grid grid-cols-4 gap-1">
                  {([4, 8, 16, 32] as const).map(h => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setCfg(prev => ({ ...prev, hiddenSize: h }))}
                      className={`py-1 rounded border font-mono transition-colors ${
                        cfg.hiddenSize === h
                          ? 'bg-[#2962ff]/25 border-[#2962ff]/50 text-white font-semibold'
                          : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="text-slate-400 block mb-1">Activation</span>
                <div className="grid grid-cols-3 gap-1">
                  {(['relu', 'gelu', 'tanh'] as MlActivation[]).map(fn => (
                    <button
                      key={fn}
                      type="button"
                      onClick={() => setCfg(prev => ({ ...prev, activation: fn }))}
                      className={`py-1 rounded border uppercase text-[10px] transition-colors ${
                        cfg.activation === fn
                          ? 'bg-emerald-400/20 border-emerald-400/45 text-emerald-300 font-semibold'
                          : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {fn}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[11px] tabular-nums">
              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>Dropout</span>
                  <span className="text-slate-200 font-mono">{cfg.dropoutRate.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.4}
                  step={0.05}
                  value={cfg.dropoutRate}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, dropoutRate: Number(e.target.value) }))
                  }
                  className="w-full h-1.5 accent-[#7aa7ff] mt-1 cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>L2 Decay</span>
                  <span className="text-slate-200 font-mono">{cfg.l2Decay.toFixed(3)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.05}
                  step={0.005}
                  value={cfg.l2Decay}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, l2Decay: Number(e.target.value) }))
                  }
                  className="w-full h-1.5 accent-[#7aa7ff] mt-1 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Col B: Optimizer & Walk-Forward Split */}
          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <Sliders size={13} className="text-emerald-400" />
              <span>{isId ? 'Optimasi & Walk-Forward Split' : 'Optimizer & Walk-Forward'}</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[11px] tabular-nums">
              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>Epochs</span>
                  <span className="text-emerald-300 font-mono">{cfg.epochs}</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={300}
                  step={10}
                  value={cfg.epochs}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, epochs: Number(e.target.value) }))
                  }
                  className="w-full h-1.5 accent-emerald-400 mt-1 cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>Learning Rate</span>
                  <span className="text-emerald-300 font-mono">{cfg.learningRate.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.01}
                  max={0.25}
                  step={0.01}
                  value={cfg.learningRate}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, learningRate: Number(e.target.value) }))
                  }
                  className="w-full h-1.5 accent-emerald-400 mt-1 cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>Train / OOS Split</span>
                  <span className="text-slate-200 font-mono">
                    {cfg.trainSplitPct}/{100 - cfg.trainSplitPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={85}
                  step={5}
                  value={cfg.trainSplitPct}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, trainSplitPct: Number(e.target.value) }))
                  }
                  className="w-full h-1.5 accent-[#7aa7ff] mt-1 cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>Target Horizon</span>
                  <span className="text-slate-200 font-mono">{cfg.horizonBars} bars</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={24}
                  step={1}
                  value={cfg.horizonBars}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, horizonBars: Number(e.target.value) }))
                  }
                  className="w-full h-1.5 accent-[#7aa7ff] mt-1 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Col C: Inference Gate & Backtest Rules */}
          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <Activity size={13} className="text-amber-300" />
              <span>{isId ? 'Gate Probabilitas & Fee Simulasi' : 'Probability Gate & Fees'}</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[11px] tabular-nums">
              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>Long Prob ≥</span>
                  <span className="text-emerald-400 font-mono">{cfg.longThresholdPct}%</span>
                </div>
                <input
                  type="range"
                  min={52}
                  max={82}
                  step={1}
                  value={cfg.longThresholdPct}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, longThresholdPct: Number(e.target.value) }))
                  }
                  className="w-full h-1.5 accent-emerald-400 mt-1 cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>Short Prob ≤</span>
                  <span className="text-rose-400 font-mono">{cfg.shortThresholdPct}%</span>
                </div>
                <input
                  type="range"
                  min={18}
                  max={48}
                  step={1}
                  value={cfg.shortThresholdPct}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, shortThresholdPct: Number(e.target.value) }))
                  }
                  className="w-full h-1.5 accent-rose-400 mt-1 cursor-pointer"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5 items-center text-[11px] tabular-nums pt-0.5">
              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>Taker Fee</span>
                  <span className="text-slate-200 font-mono">{cfg.feeBps} bps</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={15}
                  step={0.5}
                  value={cfg.feeBps}
                  onChange={e => setCfg(prev => ({ ...prev, feeBps: Number(e.target.value) }))}
                  className="w-full h-1.5 accent-amber-300 mt-1 cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-slate-400">
                  <span>Slippage Realistis</span>
                  <span className="text-amber-300 font-mono">{(cfg.slippageBps ?? 2).toFixed(1)} bps</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={15}
                  step={0.5}
                  value={cfg.slippageBps ?? 2}
                  onChange={e => setCfg(prev => ({ ...prev, slippageBps: Number(e.target.value) }))}
                  className="w-full h-1.5 accent-amber-300 mt-1 cursor-pointer"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] pt-0.5">
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={cfg.allowShort}
                  onChange={e => setCfg(prev => ({ ...prev, allowShort: e.target.checked }))}
                  className="accent-rose-400"
                />
                <span>{isId ? 'Izinkan Short' : 'Allow Short'}</span>
              </label>
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={cfg.requireSmaConfluence}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, requireSmaConfluence: e.target.checked }))
                  }
                  className="accent-emerald-400"
                />
                <span>Filter SMA({shortWindow}/{longWindow})</span>
              </label>
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.useRegimeFilter)}
                  onChange={e =>
                    setCfg(prev => ({ ...prev, useRegimeFilter: e.target.checked }))
                  }
                  className="accent-[#7aa7ff]"
                />
                <span>{isId ? 'Filter Rezim EMA' : 'EMA Regime Filter'}</span>
              </label>
            </div>
          </div>
        </div>

        {/* 1B. Interactive Moving Average Short & Long Window Sliders for PyTorch Quant Feature */}
        <div className="rounded-lg border border-white/[0.08] bg-[#080b12] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-white shrink-0">
            <Activity size={13} className="text-[#7aa7ff]" />
            <span>
              {isId
                ? `Parameter Moving Average Fitur PyTorch: SMA(${shortWindow}/${longWindow})`
                : `PyTorch Moving Average Feature Windows: SMA(${shortWindow}/${longWindow})`}
            </span>
          </div>

          <div className="flex-1 min-w-[260px] grid sm:grid-cols-2 gap-4 text-[11px] tabular-nums">
            <label className="block">
              <div className="flex justify-between text-slate-400 mb-1">
                <span>MA Short Window</span>
                <span className="font-mono font-semibold text-emerald-400">
                  {shortWindow} bar
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={80}
                step={1}
                value={shortWindow}
                onChange={e => {
                  const nextS = Math.max(2, Number(e.target.value));
                  const nextL = longWindow <= nextS ? nextS + 5 : longWindow;
                  onChangeWindows?.(nextS, nextL);
                }}
                className="w-full h-1.5 accent-emerald-400 cursor-pointer"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-slate-400 mb-1">
                <span>MA Long Window</span>
                <span className="font-mono font-semibold text-[#7aa7ff]">
                  {longWindow} bar
                </span>
              </div>
              <input
                type="range"
                min={Math.max(5, shortWindow + 1)}
                max={250}
                step={1}
                value={longWindow}
                onChange={e => {
                  const nextL = Math.max(shortWindow + 1, Number(e.target.value));
                  onChangeWindows?.(shortWindow, nextL);
                }}
                className="w-full h-1.5 accent-[#7aa7ff] cursor-pointer"
              />
            </label>
          </div>

          <div className="flex items-center gap-1 text-[10px] shrink-0">
            {(
              [
                [9, 21, '9/21'],
                [20, 50, '20/50'],
                [50, 120, '50/120'],
              ] as const
            ).map(([s, l, lbl]) => (
              <button
                key={lbl}
                type="button"
                onClick={() => onChangeWindows?.(s, l)}
                className={`px-2 py-1 rounded border transition-colors ${
                  shortWindow === s && longWindow === l
                    ? 'bg-emerald-400/20 border-emerald-400/40 text-emerald-300 font-semibold'
                    : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        </>
        )}

        {statusBanner && (
          <div className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-xs text-emerald-200">
            {statusBanner}
          </div>
        )}

        {dataError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {dataError}
          </div>
        )}

        {/* 2. Out-of-Sample Simulation Results */}
        {result && (
          <>
            {/* KPI Row */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs tabular-nums">
              <div
                className="rounded-lg bg-[#080b12] border border-white/[0.08] p-2.5"
                title="Hasil uji pada data baru di luar data latihan (Out-of-Sample)"
              >
                <div className="text-[11px] text-slate-400">
                  {isId ? 'Hasil Uji ML (Data Baru)' : 'OOS ML Return'}
                </div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    result.oosStrategyReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {result.oosStrategyReturnPct >= 0 ? '+' : ''}
                  {result.oosStrategyReturnPct.toFixed(2)}%
                </div>
                <div className="text-[10px] text-slate-500">
                  {isId ? 'Hold Biasa' : 'Mkt'} {result.oosMarketReturnPct >= 0 ? '+' : ''}
                  {result.oosMarketReturnPct.toFixed(2)}%
                </div>
              </div>

              <div
                className="rounded-lg bg-[#080b12] border border-white/[0.08] p-2.5"
                title="Selisih keunggulan strategi AI dibanding sekadar beli dan simpan (Hold)"
              >
                <div className="text-[11px] text-slate-400">
                  {isId ? 'Keunggulan (Alpha)' : 'OOS Alpha'}
                </div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    result.oosAlphaPct >= 0 ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {result.oosAlphaPct >= 0 ? '+' : ''}
                  {result.oosAlphaPct.toFixed(2)}%
                </div>
                <div className="text-[10px] text-slate-500">
                  {result.oosSamples} {isId ? 'bar uji baru' : 'OOS bars'}
                </div>
              </div>

              <div
                className="rounded-lg bg-[#080b12] border border-white/[0.08] p-2.5"
                title="Sharpe = kestabilan untung dibanding risiko; Max DD = penurunan modal terdalam"
              >
                <div className="text-[11px] text-slate-400">
                  {isId ? 'Kestabilan (Sharpe / DD)' : 'Sharpe / Max DD'}
                </div>
                <div className="text-base font-bold text-[#7aa7ff] mt-0.5">
                  {result.oosSharpe.toFixed(2)}
                </div>
                <div className="text-[10px] text-rose-400">
                  {isId ? 'Turun Maks' : 'DD'} {result.oosMaxDrawdownPct.toFixed(2)}%
                </div>
              </div>

              <div
                className="rounded-lg bg-[#080b12] border border-white/[0.08] p-2.5"
                title="Persentase transaksi untung & Profit Factor (total untung dibagi total rugi)"
              >
                <div className="text-[11px] text-slate-400">
                  {isId ? 'Tingkat Menang / PF' : 'Win Rate / PF'}
                </div>
                <div className="text-base font-bold text-white mt-0.5">
                  {result.oosWinRatePct.toFixed(0)}%{' '}
                  <span className="text-xs font-normal text-slate-400">
                    ({result.oosProfitFactor.toFixed(2)})
                  </span>
                </div>
                <div className="text-[10px] text-slate-500">
                  {result.tradeCount} {isId ? 'transaksi' : 'trades'} · {result.timeInMarketPct}%{' '}
                  {isId ? 'aktif' : 'active'}
                </div>
              </div>

              <div className="rounded-lg bg-[#080b12] border border-white/[0.08] p-2.5">
                <div className="text-[11px] text-slate-400">
                  {isId ? 'Akurasi Latih → Uji' : 'Akurasi Train → OOS'}
                </div>
                <div className="text-base font-bold text-emerald-300 mt-0.5">
                  {result.oosAccuracyPct}%
                </div>
                <div className="text-[10px] text-slate-500">
                  {isId ? 'Latih' : 'Train'} {result.trainAccuracyPct}% ({result.trainSamples}b)
                </div>
              </div>

              <div className="rounded-lg bg-[#080b12] border border-white/[0.08] p-2.5">
                <div className="text-[11px] text-slate-400">
                  {isId ? 'Sinyal ML Sekarang' : 'Live ML Tensor'}
                </div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    result.latestSignal === 'LONG'
                      ? 'text-emerald-400'
                      : result.latestSignal === 'SHORT'
                      ? 'text-rose-400'
                      : 'text-amber-300'
                  }`}
                >
                  {result.latestSignal} ({result.latestProbPct.toFixed(1)}%)
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  {result.oosEndDate}
                </div>
              </div>
            </div>

            {/* Overfitting Risk Diagnostic + 3-Fold Walk-Forward Validation + Benchmark Comparison */}
            <div className="grid lg:grid-cols-12 gap-3 text-xs">
              <div
                className={`lg:col-span-5 rounded-lg border p-3 space-y-1.5 ${
                  result.overfittingLevel === 'tinggi'
                    ? 'border-rose-500/40 bg-rose-500/[0.07]'
                    : result.overfittingLevel === 'sedang'
                    ? 'border-amber-400/35 bg-amber-400/[0.06]'
                    : 'border-emerald-400/35 bg-emerald-500/[0.06]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    {isId ? 'Cek Risiko Overfitting (Stabilitas Model)' : 'Overfitting Diagnostic'}
                  </span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold uppercase ${
                      result.overfittingLevel === 'tinggi'
                        ? 'bg-rose-500/25 text-rose-200'
                        : result.overfittingLevel === 'sedang'
                        ? 'bg-amber-400/25 text-amber-200'
                        : 'bg-emerald-400/25 text-emerald-200'
                    }`}
                  >
                    {result.overfittingLevel} ({result.overfittingGapPct >= 0 ? '+' : ''}
                    {result.overfittingGapPct}%)
                  </span>
                </div>
                <p className="text-[11px] text-slate-200 leading-relaxed">
                  {result.overfittingVerdict}
                </p>
                <div className="pt-1 border-t border-white/[0.07] flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-300 tabular-nums">
                  <span>
                    Biaya Efektif: <strong>{result.effectiveCostBps} bps</strong> (Fee + Slippage)
                  </span>
                  <span>
                    Hold Biasa:{' '}
                    <strong className={result.oosMarketReturnPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                      {result.oosMarketReturnPct >= 0 ? '+' : ''}
                      {result.oosMarketReturnPct.toFixed(2)}%
                    </strong>
                  </span>
                  <span>
                    SMA Saja:{' '}
                    <strong className={result.oosSmaOnlyReturnPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                      {result.oosSmaOnlyReturnPct >= 0 ? '+' : ''}
                      {result.oosSmaOnlyReturnPct.toFixed(2)}%
                    </strong>
                  </span>
                  <span>
                    PyTorch ML:{' '}
                    <strong className={result.oosStrategyReturnPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                      {result.oosStrategyReturnPct >= 0 ? '+' : ''}
                      {result.oosStrategyReturnPct.toFixed(2)}%
                    </strong>
                  </span>
                </div>
              </div>

              <div className="lg:col-span-7 rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    {isId ? 'Validasi Walk-Forward 3-Tahap (Uji Konsistensi)' : '3-Fold Walk-Forward Validation'}
                  </span>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300 tabular-nums">
                    <span>
                      Rata Akurasi: <strong className="text-emerald-300">{result.walkForwardAvgAccPct}%</strong>
                    </span>
                    <span>
                      Rata Return:{' '}
                      <strong className={result.walkForwardAvgReturnPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {result.walkForwardAvgReturnPct >= 0 ? '+' : ''}
                        {result.walkForwardAvgReturnPct}%
                      </strong>
                    </span>
                    <span>
                      Konsistensi: <strong className="text-[#8cb4ff]">{result.walkForwardConsistencyPct}%</strong>
                    </span>
                  </div>
                </div>

                {result.walkForwardFolds.length === 0 ? (
                  <div className="text-[11px] text-slate-400">
                    Tambah Lookback agar cukup bar untuk membagi 3 tahap validasi Walk-Forward.
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-3 gap-2 tabular-nums">
                    {result.walkForwardFolds.map(f => (
                      <div
                        key={f.fold}
                        className="rounded-md bg-white/[0.03] border border-white/[0.07] px-2.5 py-2 space-y-0.5"
                      >
                        <div className="flex items-center justify-between text-[10px] text-slate-400">
                          <span className="font-semibold text-slate-200">Tahap #{f.fold}</span>
                          <span>
                            {f.trainSamples}→{f.valSamples} bar
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between">
                          <span className="text-xs font-bold text-white">{f.valAccPct}% akurasi</span>
                          <span
                            className={`text-[11px] font-semibold ${
                              f.valReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {f.valReturnPct >= 0 ? '+' : ''}
                            {f.valReturnPct}%
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500">Win rate bar: {f.valWinRatePct}%</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Dual Visuals (Recharts): Left = Interactive Performance & Drawdown Chart | Right = Loss Curve & Feature Weights */}
            <div className="grid lg:grid-cols-12 gap-3">
              {/* Interactive Recharts Performance Chart */}
              <div className="lg:col-span-8 rounded-lg border border-white/[0.08] bg-[#080b12] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 text-xs">
                  <div>
                    <div className="font-semibold text-white">
                      {chartMode === 'return'
                        ? isId
                          ? `Performa Strategi PyTorch vs Market (${result.oosStartDate} → ${result.oosEndDate})`
                          : `PyTorch Strategy Return vs Market (${result.oosStartDate} → ${result.oosEndDate})`
                        : isId
                        ? `Drawdown & Probabilitas Sinyal ML (${result.oosStartDate} → ${result.oosEndDate})`
                        : `Strategy Drawdown & ML Signal Probability`}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      SMA({shortWindow}/{longWindow}) · Hidden {cfg.hiddenSize} ({cfg.activation.toUpperCase()})
                    </div>
                  </div>

                  <div className="inline-flex p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-[11px]">
                    <button
                      type="button"
                      onClick={() => setChartMode('return')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        chartMode === 'return'
                          ? 'bg-emerald-400/20 text-emerald-300'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Cumulative Return %
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartMode('drawdown')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        chartMode === 'drawdown'
                          ? 'bg-[#2962ff]/25 text-[#8cb4ff]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Drawdown &amp; ML Prob
                    </button>
                  </div>
                </div>

                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {chartMode === 'return' ? (
                      <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                        <defs>
                          <linearGradient id="rechartsPyStratFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#34d399" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="#34d399" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                        <XAxis
                          dataKey="shortDate"
                          tick={{ fill: '#94a3b8', fontSize: 10 }}
                          minTickGap={28}
                          stroke="rgba(255,255,255,0.12)"
                        />
                        <YAxis
                          tick={{ fill: '#94a3b8', fontSize: 10 }}
                          tickFormatter={v => `${v}%`}
                          stroke="rgba(255,255,255,0.12)"
                        />
                        <ReferenceLine y={0} stroke="rgba(255,255,255,0.22)" />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const d = payload[0].payload as (typeof chartData)[number];
                            return (
                              <div className="rounded-lg border border-white/15 bg-[#070b12]/95 px-3 py-2 text-[11px] shadow-xl backdrop-blur-sm space-y-1 tabular-nums">
                                <div className="font-mono text-slate-300 font-semibold">
                                  {d.dateStr} · ${fmtPx(d.price)}
                                </div>
                                <div className="text-emerald-400">
                                  PyTorch ML: <strong>{d.strategyPct >= 0 ? '+' : ''}{d.strategyPct}%</strong>
                                </div>
                                <div className="text-[#7aa7ff]">
                                  Market Hold: <strong>{d.marketPct >= 0 ? '+' : ''}{d.marketPct}%</strong>
                                </div>
                                <div className="text-slate-300">
                                  Alpha: <strong className={d.alphaPct >= 0 ? 'text-emerald-300' : 'text-amber-300'}>{d.alphaPct >= 0 ? '+' : ''}{d.alphaPct}%</strong> · ML Prob: <strong className="text-white">{d.mlProbPct}%</strong> ({d.positionLabel})
                                </div>
                              </div>
                            );
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                        <Area
                          type="monotone"
                          dataKey="strategyPct"
                          name="PyTorch ML Strategy (%)"
                          stroke="#34d399"
                          strokeWidth={2.2}
                          fill="url(#rechartsPyStratFill)"
                          dot={false}
                          activeDot={{ r: 4, fill: '#34d399', stroke: '#080b12' }}
                        />
                        <Line
                          type="monotone"
                          dataKey="marketPct"
                          name="Hold Market (%)"
                          stroke="#7aa7ff"
                          strokeWidth={1.7}
                          strokeDasharray="4 3"
                          dot={false}
                          activeDot={{ r: 3.5, fill: '#7aa7ff', stroke: '#080b12' }}
                        />
                      </ComposedChart>
                    ) : (
                      <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                        <defs>
                          <linearGradient id="rechartsDdFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#fb7185" stopOpacity={0.05} />
                            <stop offset="95%" stopColor="#fb7185" stopOpacity={0.35} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                        <XAxis
                          dataKey="shortDate"
                          tick={{ fill: '#94a3b8', fontSize: 10 }}
                          minTickGap={28}
                          stroke="rgba(255,255,255,0.12)"
                        />
                        <YAxis
                          yAxisId="dd"
                          tick={{ fill: '#fb7185', fontSize: 10 }}
                          tickFormatter={v => `${v}%`}
                          stroke="rgba(255,255,255,0.12)"
                        />
                        <YAxis
                          yAxisId="prob"
                          orientation="right"
                          domain={[0, 100]}
                          tick={{ fill: '#7aa7ff', fontSize: 10 }}
                          tickFormatter={v => `${v}%`}
                          stroke="rgba(255,255,255,0.12)"
                        />
                        <ReferenceLine
                          yAxisId="prob"
                          y={cfg.longThresholdPct}
                          stroke="#34d399"
                          strokeDasharray="3 3"
                        />
                        <ReferenceLine
                          yAxisId="prob"
                          y={cfg.shortThresholdPct}
                          stroke="#fb7185"
                          strokeDasharray="3 3"
                        />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const d = payload[0].payload as (typeof chartData)[number];
                            return (
                              <div className="rounded-lg border border-white/15 bg-[#070b12]/95 px-3 py-2 text-[11px] shadow-xl backdrop-blur-sm space-y-1 tabular-nums">
                                <div className="font-mono text-slate-300 font-semibold">{d.dateStr}</div>
                                <div className="text-rose-400">
                                  Drawdown: <strong>{d.drawdownPct}%</strong>
                                </div>
                                <div className="text-[#7aa7ff]">
                                  ML Signal Prob: <strong>{d.mlProbPct}%</strong> ({d.positionLabel})
                                </div>
                              </div>
                            );
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                        <Area
                          yAxisId="dd"
                          type="monotone"
                          dataKey="drawdownPct"
                          name="Strategy Drawdown (%)"
                          stroke="#fb7185"
                          strokeWidth={1.8}
                          fill="url(#rechartsDdFill)"
                          dot={false}
                        />
                        <Line
                          yAxisId="prob"
                          type="monotone"
                          dataKey="mlProbPct"
                          name="ML Prob (%)"
                          stroke="#7aa7ff"
                          strokeWidth={1.7}
                          dot={false}
                        />
                      </ComposedChart>
                    )}
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Right Column: Recharts BCE Loss Curve + Learned Feature Weights */}
              <div className="lg:col-span-4 space-y-3">
                {/* Recharts BCE Loss & Val Accuracy */}
                <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-semibold text-white">
                      {isId ? 'BCE Loss & Val Acc (Recharts)' : 'BCE Loss & Val Acc'}
                    </span>
                    <span className="text-[10px] text-slate-400">Epoch 1 → {cfg.epochs}</span>
                  </div>
                  <div className="h-32 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={result.lossCurve} margin={{ top: 4, right: 4, left: -22, bottom: 0 }}>
                        <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="2 2" />
                        <XAxis dataKey="epoch" tick={{ fill: '#94a3b8', fontSize: 9 }} />
                        <YAxis yAxisId="loss" tick={{ fill: '#94a3b8', fontSize: 9 }} />
                        <YAxis yAxisId="acc" orientation="right" domain={[30, 100]} hide />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#070b12',
                            border: '1px solid rgba(255,255,255,0.14)',
                            borderRadius: 8,
                            fontSize: 11,
                          }}
                        />
                        <Line
                          yAxisId="loss"
                          type="monotone"
                          dataKey="trainLoss"
                          name="Train Loss"
                          stroke="#7aa7ff"
                          strokeWidth={1.8}
                          dot={false}
                        />
                        <Line
                          yAxisId="loss"
                          type="monotone"
                          dataKey="valLoss"
                          name="Val Loss"
                          stroke="#fcd34d"
                          strokeWidth={1.8}
                          strokeDasharray="3 2"
                          dot={false}
                        />
                        <Line
                          yAxisId="acc"
                          type="monotone"
                          dataKey="valAccPct"
                          name="Val Acc %"
                          stroke="#34d399"
                          strokeWidth={1.5}
                          dot={false}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Recharts Feature Importance */}
                <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3">
                  <div className="text-xs font-semibold text-white mb-1">
                    {isId ? 'Bobot Fitur Terlatih (%)' : 'Learned Feature Weights (%)'}
                  </div>
                  <div className="h-32 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={featureChartData}
                        layout="vertical"
                        margin={{ top: 2, right: 12, left: 10, bottom: 0 }}
                      >
                        <XAxis type="number" hide domain={[0, 45]} />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={96}
                          tick={{ fill: '#cbd5e1', fontSize: 10 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#070b12',
                            border: '1px solid rgba(255,255,255,0.14)',
                            borderRadius: 8,
                            fontSize: 11,
                          }}
                          formatter={(val, _name, item) => [
                            `${val}% (coef ${item?.payload?.signedCoef ?? 0})`,
                            item?.payload?.direction ?? 'Weight',
                          ]}
                        />
                        <Bar dataKey="weightPct" radius={[0, 4, 4, 0]} barSize={10}>
                          {featureChartData.map((entry, idx) => (
                            <Cell
                              key={idx}
                              fill={entry.signedCoef >= 0 ? '#34d399' : '#fb7185'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </div>

            {/* 3. Bottom Switchable: Simulated Trade Log & Exportable PyTorch Script */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-hidden">
              <div className="px-3.5 py-2 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="inline-flex p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setBottomTab('trades')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      bottomTab === 'trades'
                        ? 'bg-[#2962ff]/25 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {isId
                      ? `Log Trade Simulasi (${result.trades.length})`
                      : `Simulated Trades (${result.trades.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBottomTab('python')}
                    className={`px-2.5 py-1 rounded-md font-medium inline-flex items-center gap-1 transition-colors ${
                      bottomTab === 'python'
                        ? 'bg-[#2962ff]/25 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Code2 size={12} />
                    <span>PyTorch Script (.py)</span>
                  </button>
                </div>

                {bottomTab === 'python' && (
                  <button
                    type="button"
                    onClick={() => void handleCopyPython()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.08] text-[11px]"
                  >
                    {copiedCode ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                    <span>{copiedCode ? 'Copied' : 'Copy PyTorch Code'}</span>
                  </button>
                )}
              </div>

              {bottomTab === 'trades' ? (
                result.trades.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    {isId
                      ? 'Tidak ada sinyal masuk pada ambang batas saat ini. Turunkan Long Prob / naikkan Short Prob atau matikan Filter SMA.'
                      : 'No trades triggered under current probability gates. Try relaxing Long/Short thresholds.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-56 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="text-[11px] text-slate-400 bg-white/[0.02] border-b border-white/[0.06] sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-medium"># / Side</th>
                          <th className="py-2 px-2 font-medium">Entry → Exit (UTC)</th>
                          <th className="py-2 px-2 font-medium text-right">Entry → Exit Px</th>
                          <th className="py-2 px-2 font-medium text-right">ML Prob</th>
                          <th className="py-2 px-2 font-medium text-right">Durasi</th>
                          <th className="py-2 px-3 font-medium text-right">Net Return</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] tabular-nums">
                        {result.trades.slice(0, 40).map(t => (
                          <tr key={t.id} className="hover:bg-white/[0.02]">
                            <td className="py-1.5 px-3 font-semibold">
                              <span className="text-slate-500 mr-1.5">#{t.id}</span>
                              <span
                                className={
                                  t.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                                }
                              >
                                {t.side}
                              </span>
                            </td>
                            <td className="py-1.5 px-2 text-[11px] font-mono text-slate-300">
                              {t.entryDate} → {t.exitDate}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-[11px] text-slate-200">
                              ${fmtPx(t.entryPx)} → ${fmtPx(t.exitPx)}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-[#7aa7ff]">
                              {t.entryProbPct.toFixed(1)}%
                            </td>
                            <td className="py-1.5 px-2 text-right text-slate-400">
                              {t.barsHeld} bars
                            </td>
                            <td
                              className={`py-1.5 px-3 text-right font-semibold ${
                                t.netReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {t.netReturnPct >= 0 ? '+' : ''}
                              {t.netReturnPct.toFixed(2)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                <pre className="p-3.5 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-64 leading-relaxed">
                  {pyScript}
                </pre>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
