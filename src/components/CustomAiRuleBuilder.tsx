import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Database,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Sliders,
  Trash2,
} from 'lucide-react';
import {
  getCandles,
  getFundingHistory,
  usd,
  type Market,
  type WhaleConcentrationSummary,
} from '../api';
import {
  AI_MODEL_PRESETS,
  AI_RULE_METRIC_META,
  DEFAULT_AI_WEIGHTS,
  DEFAULT_CUSTOM_AI_RULES,
  evaluateCustomAiRules,
  extractRuleMetrics,
  parseCandles,
  trainOnChainAiModel,
  type AiRuleEffect,
  type AiRuleMetric,
  type AiRuleOperator,
  type CustomAiRule,
  type CustomAiWeights,
  type LocalAiSettings,
  type OnChainTrainedModel,
  type OrderflowSnapshot,
  type ParsedCandle,
  type RsiDivergenceSignal,
} from '../indicators';

interface CustomAiRuleBuilderProps {
  coin: string;
  tf: string;
  lang: 'id' | 'en';
  candles: ParsedCandle[];
  midPrice: number;
  market?: Market;
  orderflow: OrderflowSnapshot;
  rsi: number | null;
  adx: number | null;
  ema20: number | null;
  divergence: RsiDivergenceSignal | null;
  whaleSummary: WhaleConcentrationSummary | null;
  weights: CustomAiWeights;
  onChangeWeights: (next: CustomAiWeights) => void;
  rules: CustomAiRule[];
  onChangeRules: (next: CustomAiRule[]) => void;
  localSettings: LocalAiSettings;
  trainedModels: Record<string, OnChainTrainedModel>;
  onSaveTrainedModel: (model: OnChainTrainedModel) => void;
  onOpenSettings: () => void;
}

const WEIGHT_LABELS: Array<{
  key: keyof CustomAiWeights;
  labelId: string;
  labelEn: string;
}> = [
  { key: 'orderflow', labelId: 'Orderbook L2', labelEn: 'L2 Orderbook' },
  { key: 'funding', labelId: 'Funding & Basis', labelEn: 'Funding & Basis' },
  { key: 'whales', labelId: 'Whale L1 Flow', labelEn: 'L1 Whale Flow' },
  { key: 'divergence', labelId: 'RSI Divergence', labelEn: 'RSI Divergence' },
  { key: 'trend', labelId: 'Tren & ROE', labelEn: 'Trend & ROE' },
  { key: 'quant', labelId: 'Metode Quant SMA', labelEn: 'Quant SMA Method' },
];

export function CustomAiRuleBuilder({
  coin,
  tf,
  lang,
  candles,
  midPrice,
  market,
  orderflow,
  rsi,
  adx,
  ema20,
  divergence,
  whaleSummary,
  weights,
  onChangeWeights,
  rules,
  onChangeRules,
  localSettings,
  trainedModels,
  onSaveTrainedModel,
  onOpenSettings,
}: CustomAiRuleBuilderProps) {
  const isId = lang === 'id';
  const [activeView, setActiveView] = useState<'trainer' | 'rules'>('trainer');
  const [training, setTraining] = useState(false);
  const [trainError, setTrainError] = useState<string | null>(null);

  // New rule draft state
  const [newName, setNewName] = useState('');
  const [newMetric, setNewMetric] = useState<AiRuleMetric>('fundingApr');
  const [newOperator, setNewOperator] = useState<AiRuleOperator>('>');
  const [newValue, setNewValue] = useState<number>(50);
  const [newEffect, setNewEffect] = useState<AiRuleEffect>('BOOST_SHORT');
  const [newPoints, setNewPoints] = useState<number>(12);

  const modelKey = `${coin}:${tf}`;
  const currentModel = trainedModels[modelKey] || null;

  const liveMetrics = useMemo(
    () =>
      extractRuleMetrics({
        midPrice,
        market,
        orderflow,
        rsi,
        adx,
        ema20,
        divergence,
        whaleSummary,
        coin,
      }),
    [midPrice, market, orderflow, rsi, adx, ema20, divergence, whaleSummary, coin]
  );

  const ruleEval = useMemo(
    () => evaluateCustomAiRules(rules, liveMetrics),
    [rules, liveMetrics]
  );

  const normalizedWeights = useMemo(() => {
    const qRaw = Math.max(1, weights.quant ?? 15);
    const sum =
      Math.max(1, weights.orderflow) +
      Math.max(1, weights.funding) +
      Math.max(1, weights.whales) +
      Math.max(1, weights.divergence) +
      Math.max(1, weights.trend) +
      qRaw;
    const wOrder = Math.round((Math.max(1, weights.orderflow) / sum) * 100);
    const wFund = Math.round((Math.max(1, weights.funding) / sum) * 100);
    const wWhale = Math.round((Math.max(1, weights.whales) / sum) * 100);
    const wDiv = Math.round((Math.max(1, weights.divergence) / sum) * 100);
    const wTrend = Math.round((Math.max(1, weights.trend) / sum) * 100);
    const wQuant = Math.max(1, 100 - (wOrder + wFund + wWhale + wDiv + wTrend));
    return {
      orderflow: wOrder,
      funding: wFund,
      whales: wWhale,
      divergence: wDiv,
      trend: wTrend,
      quant: wQuant,
    };
  }, [weights]);

  const activePresetId = useMemo(() => {
    const match = AI_MODEL_PRESETS.find(
      p =>
        p.weights.orderflow === weights.orderflow &&
        p.weights.funding === weights.funding &&
        p.weights.whales === weights.whales &&
        p.weights.divergence === weights.divergence &&
        p.weights.trend === weights.trend &&
        (p.weights.quant ?? 15) === (weights.quant ?? 15)
    );
    return match ? match.id : 'CUSTOM';
  }, [weights]);

  const handleTrainOnChain = async () => {
    setTraining(true);
    setTrainError(null);
    try {
      const days = localSettings.trainingLookbackDays || 21;
      const [histCandlesRes, fundingHistRes] = await Promise.allSettled([
        getCandles(coin, tf, days),
        getFundingHistory(coin, days),
      ]);

      const fetchedCandles =
        histCandlesRes.status === 'fulfilled' && Array.isArray(histCandlesRes.value)
          ? parseCandles(histCandlesRes.value)
          : candles;
      const trainingCandles = fetchedCandles.length >= candles.length ? fetchedCandles : candles;

      const fundingHistory =
        fundingHistRes.status === 'fulfilled' && Array.isArray(fundingHistRes.value)
          ? fundingHistRes.value
          : [];

      const coinWhale = whaleSummary?.byCoin?.[coin];
      const whaleSkew =
        coinWhale && coinWhale.totalUsd > 0
          ? ((coinWhale.longUsd - coinWhale.shortUsd) / coinWhale.totalUsd) * 100
          : null;

      const model = trainOnChainAiModel({
        coin,
        tf,
        candles: trainingCandles,
        fundingHistory,
        market,
        whaleCoinSkewPct: whaleSkew,
        horizonBars: localSettings.trainingHorizonBars || 8,
        epochs: 95,
        quantShortWindow: localSettings.quantShortWindow ?? 20,
        quantLongWindow: localSettings.quantLongWindow ?? 50,
      });

      if (!model) {
        throw new Error(
          isId
            ? `Data candle L1 ${coin} (${trainingCandles.length} bar) belum cukup untuk melatih model (min 100 bar).`
            : `Insufficient L1 history for ${coin} (${trainingCandles.length} bars, need 100+).`
        );
      }

      onSaveTrainedModel(model);
      onChangeWeights(model.learnedWeights);
    } catch (err: unknown) {
      setTrainError(
        err instanceof Error ? err.message : 'Failed to train AI on Hyperliquid L1 data.'
      );
    } finally {
      setTraining(false);
    }
  };

  const handleAddRule = () => {
    const meta = AI_RULE_METRIC_META[newMetric];
    const autoName = `${isId ? meta.labelId : meta.labelEn} ${newOperator} ${newValue}${meta.unit}`;
    const created: CustomAiRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: newName.trim() || autoName,
      enabled: true,
      metric: newMetric,
      operator: newOperator,
      value: Number.isFinite(newValue) ? newValue : 0,
      effect: newEffect,
      points: Math.max(1, Math.min(40, Math.round(newPoints || 10))),
    };
    onChangeRules([created, ...rules]);
    setNewName('');
  };

  const lossPointsSvg = useMemo(() => {
    const curve = currentModel?.lossCurve || [];
    if (curve.length < 2) return '';
    const min = Math.min(...curve);
    const max = Math.max(...curve);
    const span = Math.max(1e-4, max - min);
    return curve
      .map((val, idx) => {
        const x = (idx / (curve.length - 1)) * 180;
        const y = 38 - ((val - min) / span) * 30;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [currentModel]);

  return (
    <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-3">
      {/* Header + Segmented View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Cpu size={15} className="text-emerald-400 shrink-0" />
            <h3 className="text-xs font-semibold text-white truncate">
              {isId
                ? `Trainer AI On-Chain & Builder Aturan Lokal (${coin} · ${tf})`
                : `On-Chain AI Trainer & Custom Rule Builder (${coin} · ${tf})`}
            </h3>
          </div>
          <p className="text-[11px] text-slate-400">
            {isId
              ? 'Latih bobot model langsung dari histori blockchain Hyperliquid L1 + atur aturan heuristik lokal.'
              : 'Train weights directly from Hyperliquid L1 on-chain history and author local heuristic rules.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#07090d] border border-white/[0.08] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveView('trainer')}
              className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'trainer'
                  ? 'bg-emerald-400/20 text-emerald-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {isId ? 'Training AI On-Chain' : 'On-Chain AI Trainer'}
            </button>
            <button
              type="button"
              onClick={() => setActiveView('rules')}
              className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'rules'
                  ? 'bg-emerald-400/20 text-emerald-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {isId ? `Rule & Bobot (${rules.filter(r => r.enabled).length})` : `Rules & Weights (${rules.filter(r => r.enabled).length})`}
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            <Sliders size={12} />
            <span>{isId ? 'Pengaturan AI' : 'AI Settings'}</span>
          </button>
        </div>
      </div>

      {/* VIEW 1: On-Chain AI Trainer */}
      {activeView === 'trainer' && (
        <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400 tabular">
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <Database size={12} className="text-emerald-400" />
                <span>
                  L1 Feed: <strong className="text-white">{candles.length}</strong> candles
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Horizon: <strong className="text-white">{localSettings.trainingHorizonBars} bars</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Lookback: <strong className="text-white">{localSettings.trainingLookbackDays}d</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Whale Sample:{' '}
                <strong className="text-white">
                  {whaleSummary ? `${usd(whaleSummary.totalNotionalUsd)} (${whaleSummary.activeWhalesWithPositions} wallets)` : 'Syncing…'}
                </strong>
              </span>
            </div>

            <button
              type="button"
              disabled={training}
              onClick={handleTrainOnChain}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {training ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
              <span>
                {training
                  ? isId
                    ? 'Melatih Model L1…'
                    : 'Training on L1 Data…'
                  : isId
                  ? `Latih AI dengan Data L1 ${coin}`
                  : `Train AI on ${coin} L1 History`}
              </span>
            </button>
          </div>

          {trainError && (
            <div className="rounded-lg border border-rose-400/30 bg-rose-400/[0.08] px-3 py-2 text-xs text-rose-200">
              {trainError}
            </div>
          )}

          {!currentModel ? (
            <div className="py-6 text-center space-y-2">
              <p className="text-xs text-slate-300 max-w-xl mx-auto leading-relaxed">
                {isId
                  ? `Belum ada model terlatih untuk ${coin} (${tf}). Klik "Latih AI dengan Data L1 ${coin}" untuk mengambil histori candle & funding rate Hyperliquid L1, menjalankan optimasi regresi logistik (70% train / 30% validasi out-of-sample), dan mengkalibrasi bobot model otomatis.`
                  : `No trained on-chain model saved for ${coin} (${tf}) yet. Click "Train AI on ${coin} L1 History" to ingest Hyperliquid L1 candles & funding history, run chronological 70/30 out-of-sample logistic regression, and learn optimal weights locally.`}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Top Trained Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3 tabular">
                <div className="rounded-lg bg-[#07090d] border border-white/[0.07] p-2.5">
                  <div className="text-[11px] text-slate-400">
                    {isId ? 'Akurasi Validasi (OOS)' : 'Out-of-Sample Acc'}
                  </div>
                  <div className="text-base font-bold text-emerald-400 mt-0.5">
                    {currentModel.validationAccuracyPct.toFixed(1)}%
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Train {currentModel.trainAccuracyPct.toFixed(1)}% ({currentModel.trainSamples}/{currentModel.valSamples})
                  </div>
                </div>

                <div className="rounded-lg bg-[#07090d] border border-white/[0.07] p-2.5">
                  <div className="text-[11px] text-slate-400">
                    {isId ? 'Win Rate & Profit Factor' : 'OOS Win Rate & PF'}
                  </div>
                  <div className="text-base font-bold text-white mt-0.5">
                    {currentModel.winRatePct.toFixed(1)}% · {currentModel.profitFactor.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {currentModel.horizonBars}-bar forward eval
                  </div>
                </div>

                <div className="rounded-lg bg-[#07090d] border border-white/[0.07] p-2.5">
                  <div className="text-[11px] text-slate-400">
                    {isId ? 'Sampel On-Chain' : 'On-Chain Dataset'}
                  </div>
                  <div className="text-base font-bold text-white mt-0.5">
                    {currentModel.sampleBars} bars
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {currentModel.fundingSamplesUsed} funding ticks
                  </div>
                </div>

                {/* Mini Loss Convergence Curve */}
                <div className="rounded-lg bg-[#07090d] border border-white/[0.07] p-2.5 col-span-2 sm:col-span-1 lg:col-span-2 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-slate-400">
                      {isId ? 'Konvergensi Loss' : 'Gradient Loss Curve'}
                    </div>
                    <div className="text-xs font-semibold text-emerald-300 mt-0.5">
                      {currentModel.lossCurve[0]?.toFixed(3)} →{' '}
                      {currentModel.lossCurve[currentModel.lossCurve.length - 1]?.toFixed(3)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {new Date(currentModel.trainedAt).toLocaleTimeString()}
                    </div>
                  </div>
                  {lossPointsSvg && (
                    <svg
                      viewBox="0 0 180 42"
                      className="w-28 h-10 shrink-0"
                      aria-label="Training loss convergence"
                    >
                      <polyline
                        fill="none"
                        stroke="#34d399"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={lossPointsSvg}
                      />
                    </svg>
                  )}
                </div>
              </div>

              {/* Learned On-Chain Feature Coefficients & Weights */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-slate-200">
                  {isId
                    ? 'Bobot & Koefisien Fitur Hasil Training On-Chain'
                    : 'Learned On-Chain Feature Weights & Directional Coefficients'}
                </div>
                <button
                  type="button"
                  onClick={() => onChangeWeights(currentModel.learnedWeights)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-emerald-400/15 hover:bg-emerald-400/25 border border-emerald-400/35 text-emerald-300 transition-colors"
                >
                  <CheckCircle2 size={11} />
                  <span>{isId ? 'Terapkan Bobot Model Terlatih' : 'Apply Trained Weights'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 tabular">
                {WEIGHT_LABELS.map(item => {
                  const weightPct = currentModel.learnedWeights[item.key] ?? 15;
                  const coef = currentModel.featureCoefficients[item.key] ?? 0;
                  return (
                    <div
                      key={item.key}
                      className="rounded-lg bg-[#07090d] border border-white/[0.07] p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-300 font-medium truncate">
                          {isId ? item.labelId : item.labelEn}
                        </span>
                        <span className="font-bold text-white shrink-0">{weightPct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden">
                        <div
                          className={`h-full ${coef >= 0 ? 'bg-emerald-400' : 'bg-rose-400'}`}
                          style={{ width: `${Math.min(100, Math.max(8, weightPct * 2))}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-slate-500">Coef</span>
                        <span className={coef >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {coef >= 0 ? '+' : ''}
                          {coef.toFixed(3)} ({coef >= 0 ? 'Pro' : 'Contrarian'})
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {currentModel.quantStrategyReturnPct !== undefined && (
                <div className="rounded-lg bg-[#07090d] border border-white/[0.07] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular">
                  <span className="text-slate-400">
                    {isId ? 'Evaluasi Metode Quant SMA pada Dataset Training:' : 'Quant SMA Backtest on Training Window:'}
                  </span>
                  <span className="text-slate-200">
                    Strat{' '}
                    <strong className={currentModel.quantStrategyReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {currentModel.quantStrategyReturnPct >= 0 ? '+' : ''}
                      {currentModel.quantStrategyReturnPct}%
                    </strong>{' '}
                    · Market{' '}
                    <strong>
                      {(currentModel.quantMarketReturnPct ?? 0) >= 0 ? '+' : ''}
                      {currentModel.quantMarketReturnPct ?? 0}%
                    </strong>{' '}
                    · Alpha{' '}
                    <strong className={(currentModel.quantAlphaPct ?? 0) >= 0 ? 'text-emerald-300' : 'text-amber-300'}>
                      {(currentModel.quantAlphaPct ?? 0) >= 0 ? '+' : ''}
                      {currentModel.quantAlphaPct ?? 0}%
                    </strong>
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: Local Heuristic Rule Builder + Indicator Weightings */}
      {activeView === 'rules' && (
        <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-4 space-y-4 text-xs">
          {/* Indicator & On-Chain Pillar Weightings */}
          <div className="space-y-2.5 pb-3 border-b border-white/[0.06]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">
                {isId ? 'Pembobotan Indikator & Data On-Chain (100%)' : 'Indicator & On-Chain Weightings (100%)'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {AI_MODEL_PRESETS.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onChangeWeights({ ...p.weights })}
                    className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
                      activePresetId === p.id
                        ? 'bg-emerald-400/20 border-emerald-400/40 text-emerald-200'
                        : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:bg-white/[0.07]'
                    }`}
                  >
                    {isId ? p.labelId : p.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => onChangeWeights({ ...DEFAULT_AI_WEIGHTS })}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-white/[0.08] text-slate-400 hover:text-white"
                >
                  <RotateCcw size={10} />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 tabular">
              {WEIGHT_LABELS.map(item => (
                <label
                  key={item.key}
                  className="rounded-lg bg-[#07090d] border border-white/[0.07] p-2.5 space-y-1.5 block"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-300 font-medium truncate">
                      {isId ? item.labelId : item.labelEn}
                    </span>
                    <span className="font-bold text-emerald-300 shrink-0">
                      {normalizedWeights[item.key]}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={60}
                    step={5}
                    value={weights[item.key] ?? 15}
                    onChange={e =>
                      onChangeWeights({ ...weights, [item.key]: +e.target.value })
                    }
                    className="w-full h-1 accent-emerald-400 cursor-pointer"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Add Custom Local Heuristic Rule Bar */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">
                {isId ? 'Tambah Aturan Heuristik Lokal Baru' : 'Define New Local Heuristic Rule'}
              </span>
              <button
                type="button"
                onClick={() => onChangeRules([...DEFAULT_CUSTOM_AI_RULES])}
                className="text-[11px] text-slate-400 hover:text-white underline"
              >
                {isId ? 'Pulihkan Rule Bawaan' : 'Restore Default Rules'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.4fr_1.4fr_0.55fr_0.75fr_1fr_0.65fr_auto] gap-2 items-center tabular">
              <input
                type="text"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder={isId ? 'Nama rule (opsional)…' : 'Rule name (optional)…'}
                className="bg-[#07090d] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
              />

              <select
                value={newMetric}
                onChange={e => setNewMetric(e.target.value as AiRuleMetric)}
                className="bg-[#07090d] border border-white/[0.08] rounded-lg px-2 py-1.5 text-slate-200 focus:outline-none"
              >
                {(Object.keys(AI_RULE_METRIC_META) as AiRuleMetric[]).map(k => (
                  <option key={k} value={k} className="bg-[#0b0f17]">
                    [{AI_RULE_METRIC_META[k].category}] {isId ? AI_RULE_METRIC_META[k].labelId : AI_RULE_METRIC_META[k].labelEn}
                  </option>
                ))}
              </select>

              <select
                value={newOperator}
                onChange={e => setNewOperator(e.target.value as AiRuleOperator)}
                className="bg-[#07090d] border border-white/[0.08] rounded-lg px-2 py-1.5 text-white focus:outline-none"
              >
                {(['>', '>=', '<', '<=', '=='] as AiRuleOperator[]).map(op => (
                  <option key={op} value={op} className="bg-[#0b0f17]">
                    {op}
                  </option>
                ))}
              </select>

              <input
                type="number"
                step="any"
                value={newValue}
                onChange={e => setNewValue(+e.target.value)}
                aria-label="Rule threshold value"
                className="bg-[#07090d] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-emerald-400/50"
              />

              <select
                value={newEffect}
                onChange={e => setNewEffect(e.target.value as AiRuleEffect)}
                className="bg-[#07090d] border border-white/[0.08] rounded-lg px-2 py-1.5 text-slate-200 focus:outline-none"
              >
                <option value="BOOST_LONG" className="bg-[#0b0f17]">
                  {isId ? '+ Skor LONG' : 'Boost LONG'}
                </option>
                <option value="BOOST_SHORT" className="bg-[#0b0f17]">
                  {isId ? '+ Skor SHORT' : 'Boost SHORT'}
                </option>
                <option value="FORCE_WAIT" className="bg-[#0b0f17]">
                  {isId ? 'Tahan (Guard)' : 'Force Wait'}
                </option>
              </select>

              <input
                type="number"
                min={1}
                max={40}
                value={newPoints}
                onChange={e => setNewPoints(+e.target.value)}
                title="Score delta impact"
                aria-label="Rule score impact"
                className="bg-[#07090d] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-emerald-400/50"
              />

              <button
                type="button"
                onClick={handleAddRule}
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus size={13} />
                <span>{isId ? 'Tambah' : 'Add'}</span>
              </button>
            </div>
          </div>

          {/* Active Rules Evaluation Table */}
          <div className="rounded-lg border border-white/[0.07] bg-[#07090d] divide-y divide-white/[0.06]">
            {ruleEval.evaluated.length === 0 ? (
              <div className="p-4 text-center text-slate-500">
                {isId ? 'Belum ada aturan heuristik lokal.' : 'No local heuristic rules configured.'}
              </div>
            ) : (
              ruleEval.evaluated.map(({ rule, actualValue, matched, signedDelta }) => {
                const meta = AI_RULE_METRIC_META[rule.metric];
                return (
                  <div
                    key={rule.id}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular hover:bg-white/[0.02]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={() =>
                          onChangeRules(
                            rules.map(r => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r))
                          )
                        }
                        aria-label={`Toggle ${rule.name}`}
                        className="accent-emerald-400 cursor-pointer shrink-0"
                      />
                      <div className="min-w-0">
                        <div className={`font-medium truncate ${rule.enabled ? 'text-white' : 'text-slate-500 line-through'}`}>
                          {rule.name}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {isId ? meta.labelId : meta.labelEn} {rule.operator} {rule.value}
                          {meta.unit} · Live:{' '}
                          <strong className="text-slate-200">
                            {actualValue.toFixed(2)}
                            {meta.unit}
                          </strong>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className={`font-semibold ${
                          !rule.enabled
                            ? 'text-slate-500'
                            : matched
                            ? rule.effect === 'BOOST_LONG'
                              ? 'text-emerald-400'
                              : rule.effect === 'BOOST_SHORT'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                            : 'text-slate-500'
                        }`}
                      >
                        {!rule.enabled
                          ? 'OFF'
                          : matched
                          ? rule.effect === 'FORCE_WAIT'
                            ? 'TRIGGERED · WAIT'
                            : `MATCHED (${signedDelta >= 0 ? '+' : ''}${signedDelta} pts)`
                          : `IDLE (${rule.effect === 'BOOST_LONG' ? `+${rule.points}` : rule.effect === 'BOOST_SHORT' ? `-${rule.points}` : 'WAIT'})`}
                      </span>

                      <button
                        type="button"
                        onClick={() => onChangeRules(rules.filter(r => r.id !== rule.id))}
                        title="Delete rule"
                        className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-400/10 transition-colors"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
