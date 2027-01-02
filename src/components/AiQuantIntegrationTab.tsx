import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bell,
  BellOff,
  Bot,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  ExternalLink,
  Loader2,
  Play,
  Power,
  RefreshCw,
  Send,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  fmtPx,
  getBook,
  getCandles,
  getFundingHistory,
  getRecentTrades,
  tradeUrl,
  type L2BookData,
  type Market,
  type TradeItem,
  type WhaleConcentrationSummary,
} from '../api';
import {
  computePyTorchWeightHash,
  connectEvmWallet,
  encodeAutoTradeCalldata,
  EVM_CHAIN_PRESETS,
  isValidEvmAddress,
  publishAiOracleTx,
  readWalletOnChainInfo,
  SOLIDITY_AUTO_TRADER_SOURCE,
  SOLIDITY_ORACLE_SOURCE,
  submitAutomatedWeb3Order,
  switchWalletChain,
  txExplorerUrl,
  type OracleConsensusReceipt,
} from '../blockchainOracle';
import { useLocal } from '../hooks';
import {
  computeATR,
  computeAutoTradeSetup,
  computeEMA,
  computeGlobalMarketSentiment,
  computeLatestQuantSmaMetrics,
  computeMACD,
  computeOrderflow,
  computeRSI,
  computeTrendAnalysis,
  computeTrendTimeline,
  DEFAULT_AI_WEIGHTS,
  DEFAULT_CUSTOM_AI_RULES,
  DEFAULT_LOCAL_AI_SETTINGS,
  detectRsiDivergences,
  parseCandles,
  synthesizeCustomAiAnalysis,
  trainOnChainAiModel,
  type CustomAiRule,
  type CustomAiWeights,
  type LocalAiSettings,
  type OnChainTrainedModel,
  type ParsedCandle,
} from '../indicators';
import { runSmaCrossoverBacktest } from '../quantBacktest';
import { PyTorchMlBacktestModule } from './PyTorchMlBacktestModule';
import { QuantSmaBacktestPanel } from './QuantSmaBacktestPanel';
import { MultiCoinAiScanner } from './MultiCoinAiScanner';
import { PaperTradingAnalytics } from './PaperTradingAnalytics';
import { DailyRiskGuardCard, type DailyGuardLockState } from './DailyRiskGuardCard';
import {
  CloudSyncAndWeeklyReviewCard,
  type CloudSyncStatus,
} from './CloudSyncAndWeeklyReviewCard';
import {
  ENTRY_REASON_TAG_LIST,
  ENTRY_REASON_TAG_META,
  saveUserTradingStateToCloud,
  syncPaperTradeAndAlertSnapshot,
  upsertPaperTradeToCloud,
  type EntryReasonTag,
  type SyncedTradingSettings,
} from '../userCloudSync';
import { ALERT_SOUND_KEY, playAlertChime, type AlertRule } from '../alertsStore';
import { BrotoDualAiPanel, type ThreeAiGateStatus } from './BrotoDualAiPanel';
import { Btc4YearBacktestCard } from './Btc4YearBacktestCard';
import { Broto1StrategyArena } from './Broto1StrategyArena';
import {
  evaluateChampionLiveSignal,
  loadSavedChampion,
  type ChampionStrategyBinding,
} from '../broto1StrategyArena';
import type { BrotoLiveInput } from '../brotoDualAi';

interface AiQuantIntegrationTabProps {
  coin: string;
  markets: Market[];
  whaleSummary: WhaleConcentrationSummary | null;
  onPickCoin: (coin: string) => void;
  lang: 'id' | 'en';
  freezeWeb3Execution?: boolean;
  uiMode?: 'beginner' | 'pro';
  onSwitchUiMode?: (mode: 'beginner' | 'pro') => void;
  userEmail?: string | null;
  userUid?: string | null;
  userVerified?: boolean;
  starred?: string[];
  alertRules?: AlertRule[];
  alertSoundEnabled?: boolean;
  onReplaceStarred?: (next: string[]) => void;
  onReplaceAlertRules?: (next: AlertRule[]) => void;
  onReplaceAlertSound?: (next: boolean) => void;
  onSignInGoogle?: () => void;
  authBusy?: boolean;
}

export interface AutoExecutionOrder {
  id: string;
  coin: string;
  tf: string;
  side: 'LONG' | 'SHORT';
  mode: 'AUTO_FUSION' | 'MANUAL_FUSION';
  status: 'OPEN' | 'CLOSED';
  closeReason?: 'TP_HIT' | 'SL_HIT' | 'MAX_DD_HIT' | 'SMA_EXIT' | 'MANUAL';
  entryPx: number;
  exitPx?: number;
  slPx: number;
  tpPx: number;
  leverage: number;
  sizeTokens: number;
  notionalUsd: number;
  marginUsd: number;
  pytorchScore: number;
  smaSignal: 0 | 1;
  smaWindowLabel: string;
  quantAlphaPct: number;
  openedAtMs: number;
  closedAtMs?: number;
  realizedPnlUsd?: number;
  realizedRoePct?: number;
  entryTag?: EntryReasonTag;
  journalNote?: string;
  oracleTxHash?: string;
  orderTxHash?: string;
  web3ChainId?: number;
  web3GasUsed?: string;
  breakevenLocked?: boolean;
  originalSlPx?: number;
}

interface AutomationConfig {
  armed: boolean;
  minPyTorchScore: number;
  requirePositiveAlpha: boolean;
  allowShortOnCash: boolean;
  autoCloseOnExitSignal: boolean;
  autoBroadcastOracle: boolean;
  autoWeb3Execute: boolean;
  web3ContractMode: 'auto_trader' | 'ai_oracle';
  equityUsd: number;
  riskPct: number;
  maxDrawdownRoePct: number;
  targetRoePct: number;
  maxOpenPositions: number;
  dailyGuardEnabled?: boolean;
  dailyLossLimitPct?: number;
  maxDailyConsecutiveLosses?: number;
  autoBreakevenEnabled?: boolean;
  breakevenTriggerRoePct?: number;
}

const DEFAULT_AUTOMATION_CONFIG: AutomationConfig = {
  armed: false,
  minPyTorchScore: 70,
  requirePositiveAlpha: false,
  allowShortOnCash: true,
  autoCloseOnExitSignal: true,
  autoBroadcastOracle: false,
  autoWeb3Execute: false,
  web3ContractMode: 'auto_trader',
  equityUsd: 5000,
  riskPct: 1,
  maxDrawdownRoePct: 10,
  targetRoePct: 20,
  maxOpenPositions: 3,
  dailyGuardEnabled: true,
  dailyLossLimitPct: 5,
  maxDailyConsecutiveLosses: 3,
  autoBreakevenEnabled: true,
  breakevenTriggerRoePct: 10,
};

function getLocalDayKey(ms = Date.now()): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtUsd(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(2)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

function fmtClock(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function AiQuantIntegrationTab({
  coin,
  markets,
  whaleSummary,
  onPickCoin,
  lang,
  freezeWeb3Execution = false,
  uiMode = 'pro',
  onSwitchUiMode,
  userEmail = null,
  userUid = null,
  userVerified = false,
  starred = [],
  alertRules = [],
  alertSoundEnabled = true,
  onReplaceStarred,
  onReplaceAlertRules,
  onReplaceAlertSound,
  onSignInGoogle,
  authBusy = false,
}: AiQuantIntegrationTabProps) {
  const isId = lang === 'id';

  const [tf, setTf] = useLocal<'15m' | '1h' | '4h' | '1d'>('hs_aiquant_tf_v1', '1h');
  const [aiWeights] = useLocal<CustomAiWeights>('hs_custom_ai_weights_v1', DEFAULT_AI_WEIGHTS);
  const [localSettings, setLocalSettings] = useLocal<LocalAiSettings>(
    'hs_local_ai_settings_v1',
    DEFAULT_LOCAL_AI_SETTINGS
  );
  const [customRules] = useLocal<CustomAiRule[]>('hs_custom_ai_rules_v1', DEFAULT_CUSTOM_AI_RULES);
  const [trainedModels, setTrainedModels] = useLocal<Record<string, OnChainTrainedModel>>(
    'hs_trained_onchain_models_v1',
    {}
  );
  const [selectedChainId, setSelectedChainId] = useLocal<number>('hs_oracle_chain_id_v1', 80002);
  const [contractAddress, setContractAddress] = useLocal<string>('hs_oracle_contract_v1', '');
  const [, setOracleReceipts] = useLocal<OracleConsensusReceipt[]>('hs_oracle_receipts_v1', []);

  const [autoCfg, setAutoCfg] = useLocal<AutomationConfig>(
    'hs_ai_quant_autocfg_v2',
    DEFAULT_AUTOMATION_CONFIG
  );
  const [executions, setExecutions] = useLocal<AutoExecutionOrder[]>(
    'hs_ai_quant_executions_v1',
    []
  );
  const [guardLock, setGuardLock] = useLocal<DailyGuardLockState | null>(
    'hs_daily_guard_lock_v1',
    null
  );
  const [guardResetAtMs, setGuardResetAtMs] = useLocal<Record<string, number>>(
    'hs_daily_guard_reset_v1',
    {}
  );
  const [todayKey, setTodayKey] = useState<string>(() => getLocalDayKey());
  const isGuardLockedToday = Boolean(guardLock && guardLock.dayKey === todayKey);

  const [defaultEntryTag, setDefaultEntryTag] = useLocal<EntryReasonTag>(
    'hs_default_entry_tag_v1',
    'FUSION_AI'
  );
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('local');
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [cloudHydratedUid, setCloudHydratedUid] = useState<string | null>(null);

  const lastAutoSyncUidRef = useRef<string | null>(null);
  const syncedTradeSigMapRef = useRef<Map<string, string>>(new Map());
  const syncedSettingsSigRef = useRef<string>('');
  const syncLatestStateRef = useRef<{
    autoCfg: AutomationConfig;
    executions: AutoExecutionOrder[];
    starred: string[];
    alertRules: AlertRule[];
    alertSoundEnabled: boolean;
  }>({
    autoCfg,
    executions,
    starred,
    alertRules,
    alertSoundEnabled,
  });
  syncLatestStateRef.current = {
    autoCfg,
    executions,
    starred,
    alertRules,
    alertSoundEnabled,
  };

  useEffect(() => {
    const id = window.setInterval(() => {
      const nextKey = getLocalDayKey();
      setTodayKey(prev => (prev === nextKey ? prev : nextKey));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const [candles, setCandles] = useState<ParsedCandle[]>([]);
  const [book, setBook] = useState<L2BookData | null>(null);
  const [trades, setTrades] = useState<TradeItem[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [trainingBusy, setTrainingBusy] = useState(false);
  const [oracleBusy, setOracleBusy] = useState(false);
  const [web3Busy, setWeb3Busy] = useState(false);
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletAddress, setWalletAddress] = useState<string>('');
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletBalance, setWalletBalance] = useState<string>('');
  const [showSolidityDrawer, setShowSolidityDrawer] = useState(false);
  const [copiedSolidity, setCopiedSolidity] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string; txHash?: string } | null>(
    null
  );

  const lastTriggeredBarRef = useRef<string>('');
  const autoWeb3BusyRef = useRef<boolean>(false);

  const shortWindow = localSettings.quantShortWindow ?? 20;
  const longWindow = localSettings.quantLongWindow ?? 50;

  const updateSmaWindows = (nextShort: number, nextLong: number) => {
    const cleanS = Math.max(2, Math.floor(nextShort));
    const cleanL = Math.max(cleanS + 1, Math.floor(nextLong));
    setLocalSettings(prev => ({
      ...prev,
      quantShortWindow: cleanS,
      quantLongWindow: cleanL,
    }));
  };

  const activeMarket = useMemo(
    () => markets.find(m => m.coin === coin),
    [markets, coin]
  );

  const coinOptions = useMemo(() => {
    const base = markets.slice(0, 45).map(m => m.coin);
    return Array.from(new Set([coin, 'BTC', 'ETH', 'SOL', 'HYPE', ...base]));
  }, [markets, coin]);

  const activePreset = useMemo(
    () => EVM_CHAIN_PRESETS.find(c => c.chainId === selectedChainId) || EVM_CHAIN_PRESETS[0],
    [selectedChainId]
  );

  const loadMarketData = useCallback(async () => {
    setLoadingFeed(true);
    setFeedError(null);
    const lookbackDays = tf === '15m' ? 7 : tf === '1h' ? 21 : tf === '4h' ? 45 : 180;
    try {
      const [cRes, bRes, tRes] = await Promise.allSettled([
        getCandles(coin, tf, lookbackDays),
        getBook(coin, 5),
        getRecentTrades(coin),
      ]);
      const parsed =
        cRes.status === 'fulfilled' && Array.isArray(cRes.value)
          ? parseCandles(cRes.value)
          : [];
      setCandles(parsed);
      setBook(bRes.status === 'fulfilled' ? bRes.value : null);
      setTrades(tRes.status === 'fulfilled' && Array.isArray(tRes.value) ? tRes.value : []);
    } catch (err) {
      setFeedError(
        err instanceof Error ? err.message : 'Gagal memuat feed market Hyperliquid.'
      );
    } finally {
      setLoadingFeed(false);
    }
  }, [coin, tf]);

  useEffect(() => {
    void loadMarketData();
    const id = window.setInterval(() => {
      void loadMarketData();
    }, 20000);
    return () => clearInterval(id);
  }, [loadMarketData]);

  const handleConnectWeb3Wallet = async () => {
    setWalletBusy(true);
    setNotice(null);
    try {
      const conn = await connectEvmWallet();
      setWalletAddress(conn.address);
      setWalletChainId(conn.chainId);
      const info = await readWalletOnChainInfo(
        activePreset.rpcUrl,
        conn.address,
        activePreset.currencySymbol
      ).catch(() => null);
      if (info) {
        setWalletBalance(`${info.balanceNative} ${info.currencySymbol}`);
      }
      setNotice({
        type: 'ok',
        text: isId
          ? `Wallet Web3 terhubung (${conn.address.slice(0, 6)}...${conn.address.slice(-4)}) pada Chain ID ${conn.chainId}.`
          : `Connected Web3 wallet (${conn.address.slice(0, 6)}...${conn.address.slice(-4)}) on Chain ID ${conn.chainId}.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghubungkan wallet Web3.',
      });
    } finally {
      setWalletBusy(false);
    }
  };

  const handleSwitchTargetChain = async () => {
    setWalletBusy(true);
    setNotice(null);
    try {
      await switchWalletChain(activePreset);
      setWalletChainId(activePreset.chainId);
      if (walletAddress) {
        const info = await readWalletOnChainInfo(
          activePreset.rpcUrl,
          walletAddress,
          activePreset.currencySymbol
        ).catch(() => null);
        if (info) setWalletBalance(`${info.balanceNative} ${info.currencySymbol}`);
      }
      setNotice({
        type: 'ok',
        text: isId
          ? `Jaringan wallet berpindah ke ${activePreset.name} (${activePreset.chainId}).`
          : `Switched wallet network to ${activePreset.name}.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal berpindah jaringan.',
      });
    } finally {
      setWalletBusy(false);
    }
  };

  const currentModel = trainedModels[`${coin}:${tf}`] || null;

  // Train PyTorch-compatible 6-feature logistic model on live Hyperliquid L1 candles + funding + whales
  const handleTrainPyTorchModel = useCallback(async () => {
    setTrainingBusy(true);
    setNotice(null);
    try {
      const days = tf === '1d' ? 180 : Math.max(21, localSettings.trainingLookbackDays || 21);
      const [cRes, fRes] = await Promise.allSettled([
        getCandles(coin, tf, days),
        getFundingHistory(coin, Math.min(30, days)),
      ]);
      const trainCandles =
        cRes.status === 'fulfilled' && Array.isArray(cRes.value)
          ? parseCandles(cRes.value)
          : candles;
      const fundingHistory =
        fRes.status === 'fulfilled' && Array.isArray(fRes.value) ? fRes.value : [];

      const coinWhale = whaleSummary?.byCoin?.[coin];
      const whaleCoinSkewPct =
        coinWhale && coinWhale.totalUsd > 0
          ? ((coinWhale.longUsd - coinWhale.shortUsd) / coinWhale.totalUsd) * 100
          : null;

      const model = trainOnChainAiModel({
        coin,
        tf,
        candles: trainCandles.length >= candles.length ? trainCandles : candles,
        fundingHistory,
        market: activeMarket,
        whaleCoinSkewPct,
        horizonBars: localSettings.trainingHorizonBars || 8,
        epochs: 100,
        learningRate: 0.14,
        quantShortWindow: shortWindow,
        quantLongWindow: longWindow,
      });
      if (!model) {
        throw new Error(
          isId
            ? `Data candle ${coin} (${tf}) belum cukup untuk melatih model (perlu >= ${Math.max(90, longWindow + 25)} bar).`
            : `Not enough ${coin} (${tf}) candle bars for training.`
        );
      }
      setTrainedModels(prev => ({
        ...prev,
        [`${model.coin}:${model.tf}`]: model,
      }));
      setNotice({
        type: 'ok',
        text: isId
          ? `Model PyTorch ${coin} (${tf}) terlatih: Akurasi Val ${model.validationAccuracyPct}% · PF ${model.profitFactor} · Quant Alpha ${model.quantAlphaPct ?? 0}%.`
          : `Trained PyTorch model for ${coin} (${tf}): Val Acc ${model.validationAccuracyPct}% · PF ${model.profitFactor}.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal melatih model PyTorch.',
      });
    } finally {
      setTrainingBusy(false);
    }
  }, [
    coin,
    tf,
    candles,
    activeMarket,
    whaleSummary,
    localSettings.trainingLookbackDays,
    localSettings.trainingHorizonBars,
    shortWindow,
    longWindow,
    setTrainedModels,
    isId,
  ]);

  // Compute Live PyTorch + 6-Pillar AI Analysis + Quant Backtest + Trade Plan
  const fusion = useMemo(() => {
    const bids = book?.levels?.[0] || [];
    const asks = book?.levels?.[1] || [];
    const bestBid = bids[0] ? +bids[0].px : null;
    const bestAsk = asks[0] ? +asks[0].px : null;
    const lastClose = candles.length ? candles[candles.length - 1].close : activeMarket?.px || 0;
    const midPrice =
      bestBid && bestAsk ? (bestBid + bestAsk) / 2 : activeMarket?.px || lastClose || 0;

    const ema20 = computeEMA(candles, 20);
    const lastEma20 = ema20.length ? ema20[ema20.length - 1].value : null;
    const rsi = computeRSI(candles, 14);
    const macd = computeMACD(candles, 12, 26, 9);
    const lastHist = macd.histogram.length ? macd.histogram[macd.histogram.length - 1].value : null;
    const atrInfo = computeATR(candles, 14);
    const orderflow = computeOrderflow(book, trades);
    const timeline = computeTrendTimeline(candles);
    const analysis = computeTrendAnalysis(candles, activeMarket, timeline);
    const rsiDiv = detectRsiDivergences(candles, 14, 32);
    const globalSentiment = computeGlobalMarketSentiment(markets);

    const maxDdRoe = Math.max(0.5, autoCfg.maxDrawdownRoePct ?? 10);
    const tpTargetRoe = Math.max(1, autoCfg.targetRoePct ?? 20);

    const autoPlan = computeAutoTradeSetup({
      candles,
      market: activeMarket,
      timeline,
      analysis,
      book,
      trades,
      equity: autoCfg.equityUsd,
      riskPct: autoCfg.riskPct,
      minRoePct: tpTargetRoe,
      maxDrawdownRoePct: maxDdRoe,
    });

    const effectiveWeights = currentModel?.learnedWeights || aiWeights;
    const aiSummary = synthesizeCustomAiAnalysis({
      coin,
      tf,
      midPrice,
      market: activeMarket,
      markets,
      globalSentiment,
      analysis,
      autoPlan,
      orderflow,
      book,
      rsi,
      macdHist: lastHist,
      ema20Value: lastEma20,
      divergence: rsiDiv.latest,
      whaleSummary,
      weights: effectiveWeights,
      localSettings,
      customRules,
      candles,
      trainedModel: currentModel,
      targetRoePct: autoCfg.targetRoePct,
      planNetRoePct: autoPlan.expectedRoePct,
      planRr: autoPlan.rr,
      planLev: autoPlan.recommendedLev,
      slSafeBeforeLiq: true,
    });

    // Direct PyTorch logistic probability readout using trained feature coefficients
    const qStats = computeLatestQuantSmaMetrics(candles, shortWindow, longWindow);
    const smaBacktest = runSmaCrossoverBacktest(candles, {
      coin,
      interval: tf,
      shortWindow,
      longWindow,
      feeBps: 4.5,
    });

    // Blend live 6-pillar PyTorch score & sigmoid score
    const coefs = currentModel?.featureCoefficients ?? {
      orderflow: (effectiveWeights.orderflow || 18) / 100,
      funding: (effectiveWeights.funding || 17) / 100,
      whales: (effectiveWeights.whales || 18) / 100,
      divergence: (effectiveWeights.divergence || 16) / 100,
      trend: (effectiveWeights.trend || 16) / 100,
      quant: (effectiveWeights.quant ?? 15) / 100,
    };

    let linearZ = 0;
    for (const p of aiSummary.pillars) {
      const normalizedFeature = p.maxAbs > 0 ? p.score / p.maxAbs : 0; // -1..+1
      const c = coefs[p.id] ?? 0.16;
      linearZ += normalizedFeature * Math.abs(c) * 3.1;
    }
    const pytorchSigmoidPct = Math.round((1 / (1 + Math.exp(-linearZ))) * 100);
    const combinedPyTorchScore = Math.round(aiSummary.bullishScore * 0.55 + pytorchSigmoidPct * 0.45);

    // Gate Logic: PyTorch Model Score + Quant Moving Average Strategy
    const bullGate = autoCfg.minPyTorchScore;
    const bearGate = 100 - autoCfg.minPyTorchScore;
    const alphaPass =
      !autoCfg.requirePositiveAlpha || (smaBacktest ? smaBacktest.alphaPct > 0 : false);

    let fusionSide: 'LONG' | 'SHORT' | null = null;
    let gateReason = '';

    if (candles.length < longWindow + 5 || midPrice <= 0) {
      gateReason = isId
        ? `Sedang mengumpulkan minimal ${longWindow + 5} data candle untuk membaca tren rata-rata (${shortWindow}/${longWindow}).`
        : `Awaiting ${longWindow + 5} candles for SMA(${shortWindow}/${longWindow}).`;
    } else if (combinedPyTorchScore >= bullGate && qStats.signal === 1 && alphaPass) {
      fusionSide = 'LONG';
      gateReason = isId
        ? `AI PyTorch (${combinedPyTorchScore}/100) & tren jangka pendek/panjang (${shortWindow}/${longWindow}) kompak menunjukkan peluang NAIK (LONG).`
        : `Full Confluence: PyTorch ${combinedPyTorchScore}/100 ≥ ${bullGate} + Quant SMA(${shortWindow}/${longWindow}) = 1 (LONG).`;
    } else if (
      autoCfg.allowShortOnCash &&
      combinedPyTorchScore <= bearGate &&
      qStats.signal === 0 &&
      qStats.spreadPct < -0.1 &&
      alphaPass
    ) {
      fusionSide = 'SHORT';
      gateReason = isId
        ? `AI PyTorch (${combinedPyTorchScore}/100) & tren harga (${shortWindow}/${longWindow}, selisih ${qStats.spreadPct.toFixed(2)}%) sama-sama mengarah TURUN (SHORT).`
        : `Bearish Confluence: PyTorch ${combinedPyTorchScore}/100 ≤ ${bearGate} + Quant SMA = 0 (Spread ${qStats.spreadPct.toFixed(2)}%).`;
    } else {
      const missing: string[] = [];
      if (combinedPyTorchScore < bullGate && combinedPyTorchScore > bearGate) {
        missing.push(
          isId
            ? `Keyakinan AI masih netral (${combinedPyTorchScore}/100 — butuh ≥${bullGate} untuk Beli atau ≤${bearGate} untuk Jual)`
            : `PyTorch score ${combinedPyTorchScore} in neutral band`
        );
      }
      if (combinedPyTorchScore >= bullGate && qStats.signal !== 1) {
        missing.push(
          isId
            ? `Tren rata-rata (${shortWindow}/${longWindow}) masih menyarankan tahan dulu`
            : `SMA(${shortWindow}/${longWindow}) is still 0 (CASH)`
        );
      }
      if (!alphaPass) {
        missing.push(
          isId
            ? `Hasil uji historis strategi (${smaBacktest?.alphaPct.toFixed(1) ?? '0'}%) belum mengalahkan hold biasa`
            : `Backtest Alpha is not positive`
        );
      }
      gateReason = missing.join(' · ') || (isId ? 'Menunggu arah AI dan tren searah agar lebih aman.' : 'Waiting for signal confluence.');
    }

    // Build concrete Entry / SL / TP execution ticket enforcing max drawdown & TP ROE per trade
    const fallbackSide: 'LONG' | 'SHORT' = fusionSide || (combinedPyTorchScore >= 50 ? 'LONG' : 'SHORT');
    const atr = atrInfo?.atr && atrInfo.atr > 0 ? atrInfo.atr : midPrice * 0.015;
    const entryPx =
      fallbackSide === 'LONG' ? bestAsk || midPrice : bestBid || midPrice;
    const rawSlDist = atr * 1.5;
    const rawSlPct = entryPx > 0 ? (rawSlDist / entryPx) * 100 : 1.5;
    const maxLev = activeMarket?.maxLev || 50;
    const ddLevCeiling = Math.max(1, Math.min(maxLev, Math.floor(maxDdRoe / Math.max(0.25, rawSlPct))));
    const leverage =
      autoPlan.status === 'ACTIVE' && autoPlan.side === fallbackSide
        ? Math.max(1, Math.min(ddLevCeiling, autoPlan.recommendedLev))
        : ddLevCeiling;

    // Hard cap Stop Loss so per-trade ROE loss never exceeds maxDrawdownRoePct (default 10%)
    const maxAllowedSlDist = entryPx * ((maxDdRoe / 100) / Math.max(1, leverage));
    const slDist = rawSlDist > 0 ? Math.min(rawSlDist, maxAllowedSlDist) : maxAllowedSlDist;
    const slPx =
      fallbackSide === 'LONG' ? Math.max(0.00001, entryPx - slDist) : entryPx + slDist;

    // Calibrate Take Profit directly to targetRoePct (default 20% ROE per trade)
    const tpDist = entryPx * ((tpTargetRoe / 100) / Math.max(1, leverage));
    const tpPx =
      fallbackSide === 'LONG' ? entryPx + tpDist : Math.max(0.00001, entryPx - tpDist);

    const slPct = entryPx > 0 ? (slDist / entryPx) * 100 : 0;
    const tpPct = entryPx > 0 ? (tpDist / entryPx) * 100 : 0;
    const riskRoePct = slPct * leverage;
    const expectedRoePct = tpPct * leverage;

    const riskUsd = Math.max(1, autoCfg.equityUsd * (autoCfg.riskPct / 100));
    const sizeTokens = slDist > 0 ? riskUsd / slDist : 0;
    const notionalUsd = sizeTokens * entryPx;
    const marginUsd = leverage > 0 ? notionalUsd / leverage : notionalUsd;

    return {
      midPrice,
      bestBid,
      bestAsk,
      aiSummary,
      pytorchSigmoidPct,
      combinedPyTorchScore,
      effectiveWeights,
      qStats,
      smaBacktest,
      fusionSide,
      gateReason,
      ticket: {
        side: fallbackSide,
        entryPx,
        slPx,
        tpPx,
        slPct,
        tpPct,
        leverage,
        sizeTokens,
        notionalUsd,
        marginUsd,
        riskRoePct,
        expectedRoePct,
        rr: slDist > 0 ? tpDist / slDist : tpTargetRoe / maxDdRoe,
      },
      latestBarMs: candles.length ? candles[candles.length - 1].rawTimeMs : 0,
    };
  }, [
    book,
    candles,
    activeMarket,
    trades,
    markets,
    autoCfg,
    currentModel,
    aiWeights,
    coin,
    tf,
    whaleSummary,
    localSettings,
    customRules,
    shortWindow,
    longWindow,
    isId,
  ]);

  const weightHash = useMemo(
    () =>
      computePyTorchWeightHash(
        fusion.effectiveWeights,
        currentModel?.featureCoefficients ?? null
      ),
    [fusion.effectiveWeights, currentModel]
  );

  const previewCalldata = useMemo(
    () =>
      encodeAutoTradeCalldata({
        contractMode: autoCfg.web3ContractMode ?? 'auto_trader',
        coin,
        side: fusion.ticket.side,
        leverage: fusion.ticket.leverage,
        entryPx: fusion.ticket.entryPx || 1,
        slPx: fusion.ticket.slPx || 1,
        tpPx: fusion.ticket.tpPx || 1,
        pytorchScore: fusion.combinedPyTorchScore,
        smaSignal: fusion.qStats.signal,
      }),
    [
      autoCfg.web3ContractMode,
      coin,
      fusion.ticket.side,
      fusion.ticket.leverage,
      fusion.ticket.entryPx,
      fusion.ticket.slPx,
      fusion.ticket.tpPx,
      fusion.combinedPyTorchScore,
      fusion.qStats.signal,
    ]
  );

  // Execute a Fusion Order (automated Web3 Solidity + Paper Ledger)
  const executeFusionOrder = useCallback(
    async (
      mode: 'AUTO_FUSION' | 'MANUAL_FUSION',
      forcedSide?: 'LONG' | 'SHORT',
      forceOnChainSubmit = false,
      opts?: { sizeMultiplier?: 0.5 | 1; journalNote?: string; is3AiAuto?: boolean }
    ) => {
      const execSide = forcedSide || fusion.fusionSide || fusion.ticket.side;
      if (!fusion.ticket.entryPx || fusion.ticket.entryPx <= 0) return;

      if (mode === 'AUTO_FUSION' && isGuardLockedToday) {
        return;
      }

      if (mode === 'AUTO_FUSION' && !opts?.is3AiAuto) {
        return;
      }

      const openCount = executions.filter(e => e.status === 'OPEN').length;
      if (mode === 'AUTO_FUSION' && openCount >= autoCfg.maxOpenPositions) {
        return;
      }

      // Avoid duplicate open position on the same coin + direction
      const dupOpen = executions.some(
        e => e.status === 'OPEN' && e.coin === coin && e.side === execSide
      );
      if (mode === 'AUTO_FUSION' && dupOpen) return;

      const mult = opts?.sizeMultiplier === 0.5 ? 0.5 : 1;
      const safeNote = opts?.journalNote ? String(opts.journalNote).slice(0, 200) : undefined;

      const order: AutoExecutionOrder = {
        id: `exec-${coin}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        coin,
        tf,
        side: execSide,
        mode,
        status: 'OPEN',
        entryPx: fusion.ticket.entryPx,
        slPx: fusion.ticket.slPx,
        tpPx: fusion.ticket.tpPx,
        leverage: fusion.ticket.leverage,
        sizeTokens: fusion.ticket.sizeTokens * mult,
        notionalUsd: fusion.ticket.notionalUsd * mult,
        marginUsd: fusion.ticket.marginUsd * mult,
        pytorchScore: fusion.combinedPyTorchScore,
        smaSignal: fusion.qStats.signal,
        smaWindowLabel: `${shortWindow}/${longWindow}`,
        quantAlphaPct: fusion.smaBacktest?.alphaPct ?? 0,
        openedAtMs: Date.now(),
        entryTag: mode === 'AUTO_FUSION' ? 'FUSION_AI' : defaultEntryTag,
        ...(safeNote ? { journalNote: safeNote } : {}),
      };

      setExecutions(prev => [order, ...prev].slice(0, 100));
      const modeLabel = opts?.is3AiAuto
        ? isId
          ? '[AUTO 3-AI]'
          : '[3-AI AUTO]'
        : mode === 'AUTO_FUSION'
        ? isId
          ? '[OTOMATIS]'
          : '[AUTO]'
        : '[MANUAL]';
      setNotice({
        type: 'ok',
        text: isId
          ? `${modeLabel} Order ${execSide === 'LONG' ? 'Beli (LONG)' : 'Jual (SHORT)'} ${coin} (${mult}x) dicatat di $${fmtPx(order.entryPx)} (lev ${order.leverage}x · SL -${autoCfg.maxDrawdownRoePct ?? 10}% · BE +${autoCfg.breakevenTriggerRoePct ?? 10}% · TP +${autoCfg.targetRoePct ?? 20}%).`
          : `${modeLabel} Executed ${execSide} ${coin} (${mult}x) @ $${fmtPx(order.entryPx)} (${order.leverage}x).`,
      });

      const shouldSubmitWeb3Order =
        !freezeWeb3Execution &&
        (forceOnChainSubmit || (mode === 'AUTO_FUSION' && autoCfg.autoWeb3Execute)) &&
        isValidEvmAddress(contractAddress);

      if (forceOnChainSubmit && freezeWeb3Execution) {
        setNotice({
          type: 'err',
          text: isId
            ? 'Eksekusi Smart Contract Web3 sedang dibekukan sementara oleh Developer demi keamanan.'
            : 'On-chain Web3 execution is temporarily frozen by the Developer for safety.',
        });
      }

      if (shouldSubmitWeb3Order && !autoWeb3BusyRef.current) {
        autoWeb3BusyRef.current = true;
        setWeb3Busy(true);
        try {
          const txRes = await submitAutomatedWeb3Order({
            contractAddress,
            targetChainId: selectedChainId,
            contractMode: autoCfg.web3ContractMode ?? 'auto_trader',
            coin,
            side: execSide,
            leverage: order.leverage,
            entryPx: order.entryPx,
            slPx: order.slPx,
            tpPx: order.tpPx,
            pytorchScore: order.pytorchScore,
            smaSignal: order.smaSignal,
            autoSwitchChain: true,
          });
          setWalletAddress(txRes.operator);
          setWalletChainId(selectedChainId);

          setExecutions(prev =>
            prev.map(item =>
              item.id === order.id
                ? {
                    ...item,
                    orderTxHash: txRes.txHash,
                    web3ChainId: selectedChainId,
                    web3GasUsed: txRes.gasUsed,
                  }
                : item
            )
          );

          setOracleReceipts(prev => {
            const receipt: OracleConsensusReceipt = {
              id: `tx-${txRes.txHash}`,
              source: 'onchain-tx',
              chainId: selectedChainId,
              contractAddress: contractAddress.trim(),
              txHash: txRes.txHash,
              blockNumber: txRes.blockNumber,
              timestampMs: txRes.timestampMs,
              coin,
              score: order.pytorchScore,
              statusText: `${coin}:${execSide} (${txRes.functionName})`.slice(0, 64),
              operator: txRes.operator,
              gasUsed: txRes.gasUsed,
              gasPriceGwei: txRes.gasPriceGwei,
              txFeeNative: txRes.txFeeNative,
              currencySymbol: activePreset.currencySymbol,
              sigR: txRes.sigR,
              sigS: txRes.sigS,
              sigV: txRes.sigV,
              weightHash,
            };
            return [receipt, ...prev].slice(0, 50);
          });

          setNotice({
            type: 'ok',
            txHash: txRes.txHash,
            text: isId
              ? `Order ${execSide} ${coin} berhasil dikirim ke Smart Contract (${txRes.functionName}) pada blok #${txRes.blockNumber}!`
              : `On-chain ${execSide} ${coin} order confirmed in block #${txRes.blockNumber}!`,
          });
        } catch (err) {
          setNotice({
            type: 'err',
            text:
              err instanceof Error
                ? `Order lokal tercatat, tetapi kirim transaksi Web3 gagal: ${err.message}`
                : 'On-chain Web3 order submission failed.',
          });
        } finally {
          autoWeb3BusyRef.current = false;
          setWeb3Busy(false);
        }
      } else if (autoCfg.autoBroadcastOracle && isValidEvmAddress(contractAddress)) {
        setOracleBusy(true);
        try {
          const statusText = `${coin}:${execSide}_PY${order.pytorchScore}`.slice(0, 64);
          const res = await publishAiOracleTx({
            contractAddress,
            targetChainId: selectedChainId,
            score: order.pytorchScore,
            statusText,
            currencySymbol: activePreset.currencySymbol,
          });
          setOracleReceipts(prev => {
            const receipt: OracleConsensusReceipt = {
              id: `tx-${res.txHash}`,
              source: 'onchain-tx',
              chainId: selectedChainId,
              contractAddress: contractAddress.trim(),
              txHash: res.txHash,
              blockNumber: res.blockNumber,
              timestampMs: res.timestampMs,
              coin,
              score: order.pytorchScore,
              statusText,
              operator: res.operator,
              gasUsed: res.gasUsed,
              gasPriceGwei: res.gasPriceGwei,
              txFeeNative: res.txFeeNative,
              currencySymbol: activePreset.currencySymbol,
              sigR: res.sigR,
              sigS: res.sigS,
              sigV: res.sigV,
              weightHash,
            };
            return [receipt, ...prev].slice(0, 50);
          });
          setExecutions(prev =>
            prev.map(item =>
              item.id === order.id ? { ...item, oracleTxHash: res.txHash } : item
            )
          );
          setNotice({
            type: 'ok',
            txHash: res.txHash,
            text: isId
              ? `Eksekusi ${execSide} ${coin} tercatat di AIOracle blok #${res.blockNumber}!`
              : `Recorded ${execSide} ${coin} execution to AIOracle block #${res.blockNumber}.`,
          });
        } catch (err) {
          setNotice({
            type: 'err',
            text:
              err instanceof Error
                ? `Eksekusi tercatat lokal, tapi broadcast AIOracle gagal: ${err.message}`
                : 'AIOracle broadcast failed.',
          });
        } finally {
          setOracleBusy(false);
        }
      }
    },
    [
      fusion,
      executions,
      autoCfg.maxOpenPositions,
      autoCfg.autoBroadcastOracle,
      autoCfg.autoWeb3Execute,
      autoCfg.web3ContractMode,
      coin,
      tf,
      shortWindow,
      longWindow,
      setExecutions,
      isId,
      contractAddress,
      selectedChainId,
      activePreset.currencySymbol,
      setOracleReceipts,
      weightHash,
      freezeWeb3Execution,
      isGuardLockedToday,
      defaultEntryTag,
    ]
  );

  const executeFusionOrderRef = useRef(executeFusionOrder);
  executeFusionOrderRef.current = executeFusionOrder;
  const fusionRef = useRef(fusion);
  fusionRef.current = fusion;
  const breakevenNotifiedRef = useRef<Set<string>>(new Set());

  // Strict 3-Gate + Gate 4 (Locked 21-Strategy Champion) Verification
  const [threeAiStatus, setThreeAiStatus] = useState<ThreeAiGateStatus | null>(null);
  const [lockedChampion, setLockedChampion] = useState<ChampionStrategyBinding | null>(() =>
    loadSavedChampion()
  );
  const [soundNotifyOn, setSoundNotifyOn] = useState<boolean>(() => {
    try {
      const v = window.localStorage.getItem('hs_3ai_notify_sound_v1');
      return v === null ? true : v === '1';
    } catch {
      return true;
    }
  });
  const [browserNotifyOn, setBrowserNotifyOn] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('hs_3ai_notify_browser_v1') === '1';
    } catch {
      return false;
    }
  });

  const liveChampionSignal = useMemo(() => {
    if (!lockedChampion) return null;
    return evaluateChampionLiveSignal(
      lockedChampion.strategyId,
      candles,
      lockedChampion.direction
    );
  }, [lockedChampion, candles]);

  const strict3AiGate = useMemo(() => {
    const matched =
      threeAiStatus && threeAiStatus.coin === coin && threeAiStatus.tf === tf
        ? threeAiStatus
        : null;
    const gate1PyTorch = Boolean(fusion.fusionSide && matched?.gate1PyTorch);
    const gate2Broto1 = Boolean(matched?.gate2Broto1);
    const gate3Broto2 = Boolean(matched?.gate3Broto2);
    const championActive = Boolean(lockedChampion);
    const gate4Champion =
      !championActive ||
      Boolean(fusion.fusionSide && liveChampionSignal?.signal === fusion.fusionSide);

    const verifiedSide: 'LONG' | 'SHORT' | null =
      fusion.fusionSide &&
      matched &&
      matched.allGatesPass &&
      matched.action === fusion.fusionSide &&
      gate4Champion
        ? fusion.fusionSide
        : null;
    const sizeMultiplier: 0.5 | 1 =
      verifiedSide && matched?.sizeMultiplier === 0.5 ? 0.5 : 1;

    return {
      matched,
      gate1PyTorch,
      gate2Broto1,
      gate3Broto2,
      championActive,
      gate4Champion,
      championName: lockedChampion?.strategyName ?? '',
      championSignal: liveChampionSignal?.signal ?? 'FLAT',
      allPass: Boolean(verifiedSide),
      verifiedSide,
      sizeMultiplier,
      broto1Score: matched?.broto1Score ?? 50,
      broto2RiskScore: matched?.broto2RiskScore ?? 50,
      verdict: matched?.verdict ?? 'VETO',
    };
  }, [threeAiStatus, coin, tf, fusion.fusionSide, lockedChampion, liveChampionSignal]);

  const strict3AiRef = useRef(strict3AiGate);
  strict3AiRef.current = strict3AiGate;

  // Toggle sound & browser notifications (persisted in localStorage)
  const toggleSoundNotify = () => {
    setSoundNotifyOn(prev => {
      const next = !prev;
      try {
        window.localStorage.setItem('hs_3ai_notify_sound_v1', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      if (next) playAlertChime('up');
      return next;
    });
  };

  const toggleBrowserNotify = async () => {
    if (browserNotifyOn) {
      setBrowserNotifyOn(false);
      try {
        window.localStorage.setItem('hs_3ai_notify_browser_v1', '0');
      } catch {
        // ignore
      }
      return;
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotice({
        type: 'err',
        text: 'Browser ini belum mendukung notifikasi desktop — gunakan notifikasi suara.',
      });
      return;
    }
    try {
      const perm =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      if (perm === 'granted') {
        setBrowserNotifyOn(true);
        window.localStorage.setItem('hs_3ai_notify_browser_v1', '1');
        new Notification('HyperScope 3-AI + Juara Aktif', {
          body: `Notifikasi siap berbunyi saat semua gate ${coin} lolos.`,
        });
      } else {
        setNotice({
          type: 'err',
          text: 'Izin notifikasi browser ditolak. Aktifkan izin di pengaturan browser atau pakai suara.',
        });
      }
    } catch {
      setNotice({
        type: 'err',
        text: 'Tidak bisa meminta izin notifikasi browser di iframe ini — suara tetap aktif.',
      });
    }
  };

  const sendTest3AiNotification = () => {
    if (soundNotifyOn) playAlertChime('up');
    if (
      browserNotifyOn &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(`HyperScope · Tes Notif (${coin})`, {
          body: `Semua gate siap dipantau · SL -${autoCfg.maxDrawdownRoePct ?? 10}% / BE +${autoCfg.breakevenTriggerRoePct ?? 10}% / TP +${autoCfg.targetRoePct ?? 20}%.`,
        });
      } catch {
        // ignore
      }
    }
    setNotice({
      type: 'ok',
      text: `Tes notifikasi selesai (Suara: ${soundNotifyOn ? 'ON' : 'OFF'}, Browser: ${browserNotifyOn ? 'ON' : 'OFF'}).`,
    });
  };

  // Fire sound & browser notification ONCE per newly verified bar/signal when ALL gates pass
  const lastNotifiedKeyRef = useRef<string>('');
  useEffect(() => {
    if (!strict3AiGate.verifiedSide || !fusion.latestBarMs) return;
    const key = `${coin}:${tf}:${fusion.latestBarMs}:${strict3AiGate.verifiedSide}:${strict3AiGate.championName}`;
    if (lastNotifiedKeyRef.current === key) return;
    lastNotifiedKeyRef.current = key;

    const side = strict3AiGate.verifiedSide;
    if (soundNotifyOn) {
      playAlertChime(side === 'LONG' ? 'up' : 'down');
    }
    if (
      browserNotifyOn &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(`HyperScope · SINYAL ${side} ${coin} SIAP!`, {
          body: `${strict3AiGate.championActive ? `Juara ${strict3AiGate.championName} (${strict3AiGate.championSignal}) + ` : ''}PyTorch + broto1 (${strict3AiGate.broto1Score}) + broto2 (${strict3AiGate.verdict}) | SL-${autoCfg.maxDrawdownRoePct ?? 10}% BE+${autoCfg.breakevenTriggerRoePct ?? 10}% TP+${autoCfg.targetRoePct ?? 20}%`,
        });
      } catch {
        // ignore
      }
    }
  }, [
    strict3AiGate.verifiedSide,
    strict3AiGate.championActive,
    strict3AiGate.championName,
    strict3AiGate.championSignal,
    strict3AiGate.broto1Score,
    strict3AiGate.verdict,
    fusion.latestBarMs,
    coin,
    tf,
    soundNotifyOn,
    browserNotifyOn,
    autoCfg.maxDrawdownRoePct,
    autoCfg.breakevenTriggerRoePct,
    autoCfg.targetRoePct,
  ]);

  // Live Automated Trade Execution & Auto-Close Monitor (runs when live WebSocket markets or fusion signals update)
  useEffect(() => {
    if (!markets.length) return;
    const pxMap = new Map<string, number>();
    for (const m of markets) {
      if (m.px > 0) pxMap.set(m.coin, m.px);
    }

    const curFusion = fusionRef.current;

    // 1. Check existing OPEN positions for live TP / SL / Max Drawdown / SMA Exit auto-close
    setExecutions(prev => {
      if (!prev.length) return prev;
      let changed = false;
      const next = prev.map(pos => {
        if (pos.status !== 'OPEN') return pos;
        const livePx = pxMap.get(pos.coin);
        if (!livePx || livePx <= 0) return pos;

        let closeReason: AutoExecutionOrder['closeReason'] | null = null;
        let fillPx = livePx;

        const dirCheck = pos.side === 'LONG' ? 1 : -1;
        const liveGrossPnl = dirCheck * (livePx - pos.entryPx) * pos.sizeTokens;
        const liveRoePct = pos.marginUsd > 0 ? (liveGrossPnl / pos.marginUsd) * 100 : 0;
        const ddCapPct = Math.max(0.5, autoCfg.maxDrawdownRoePct ?? 10);
        const beEnabled = autoCfg.autoBreakevenEnabled !== false;
        const beTriggerPct = Math.max(1, autoCfg.breakevenTriggerRoePct ?? 10);

        let curPos = pos;
        // Auto-lock Stop-Loss to Breakeven (entry price) once profit reaches trigger % (e.g. +10% ROE)
        if (
          beEnabled &&
          !curPos.breakevenLocked &&
          liveRoePct >= beTriggerPct &&
          ((curPos.side === 'LONG' && curPos.slPx < curPos.entryPx) ||
            (curPos.side === 'SHORT' && curPos.slPx > curPos.entryPx))
        ) {
          changed = true;
          curPos = {
            ...curPos,
            originalSlPx: curPos.originalSlPx ?? curPos.slPx,
            slPx: curPos.entryPx,
            breakevenLocked: true,
          };
          if (!breakevenNotifiedRef.current.has(curPos.id)) {
            breakevenNotifiedRef.current.add(curPos.id);
            const notifyCoin = curPos.coin;
            const notifyEntry = curPos.entryPx;
            const notifyRoe = liveRoePct;
            window.setTimeout(() => {
              setNotice({
                type: 'ok',
                text: isId
                  ? `[BREAKEVEN] Profit ${notifyCoin} menyentuh +${notifyRoe.toFixed(1)}% ROE — SL otomatis digeser ke harga entry $${fmtPx(notifyEntry)} untuk mengamankan modal.`
                  : `[BREAKEVEN] ${notifyCoin} hit +${notifyRoe.toFixed(1)}% ROE — SL moved to entry $${fmtPx(notifyEntry)}.`,
              });
            }, 0);
          }
        }

        if (liveRoePct <= -ddCapPct) {
          closeReason = 'MAX_DD_HIT';
          fillPx = livePx;
        } else if (curPos.side === 'LONG') {
          if (livePx >= curPos.tpPx) {
            closeReason = 'TP_HIT';
            fillPx = curPos.tpPx;
          } else if (livePx <= curPos.slPx) {
            closeReason = 'SL_HIT';
            fillPx = curPos.slPx;
          } else if (
            autoCfg.armed &&
            autoCfg.autoCloseOnExitSignal &&
            curPos.coin === coin &&
            curFusion.qStats.signal === 0 &&
            curFusion.combinedPyTorchScore < Math.max(45, autoCfg.minPyTorchScore - 15)
          ) {
            closeReason = 'SMA_EXIT';
            fillPx = livePx;
          }
        } else {
          if (livePx <= curPos.tpPx) {
            closeReason = 'TP_HIT';
            fillPx = curPos.tpPx;
          } else if (livePx >= curPos.slPx) {
            closeReason = 'SL_HIT';
            fillPx = curPos.slPx;
          } else if (
            autoCfg.armed &&
            autoCfg.autoCloseOnExitSignal &&
            curPos.coin === coin &&
            curFusion.qStats.signal === 1 &&
            curFusion.combinedPyTorchScore >= autoCfg.minPyTorchScore
          ) {
            closeReason = 'SMA_EXIT';
            fillPx = livePx;
          }
        }

        if (!closeReason) return curPos;
        changed = true;
        const dir = curPos.side === 'LONG' ? 1 : -1;
        const grossPnl = dir * (fillPx - curPos.entryPx) * curPos.sizeTokens;
        const feeUsd = curPos.notionalUsd * 0.0009;
        const netPnl = grossPnl - feeUsd;
        const roePct = curPos.marginUsd > 0 ? (netPnl / curPos.marginUsd) * 100 : 0;

        return {
          ...curPos,
          status: 'CLOSED' as const,
          closeReason,
          exitPx: fillPx,
          closedAtMs: Date.now(),
          realizedPnlUsd: +netPnl.toFixed(2),
          realizedRoePct: +roePct.toFixed(2),
        };
      });
      return changed ? next : prev;
    });

    // 2. Auto-open new trade ONLY when Armed, Guard unlocked, and ALL 3 GATES (PyTorch + broto1 + broto2) strictly pass
    const s3 = strict3AiRef.current;
    if (!isGuardLockedToday && autoCfg.armed && s3.verifiedSide && curFusion.latestBarMs > 0) {
      const triggerKey = `${coin}:${tf}:${curFusion.latestBarMs}:${s3.verifiedSide}`;
      if (lastTriggeredBarRef.current !== triggerKey) {
        lastTriggeredBarRef.current = triggerKey;
        const note = `[3-GATE AUTO] PyTorch · broto1 (${s3.broto1Score}) · broto2 ${s3.verdict} ${s3.sizeMultiplier}x | SL-${autoCfg.maxDrawdownRoePct ?? 10}% BE+${autoCfg.breakevenTriggerRoePct ?? 10}% TP+${autoCfg.targetRoePct ?? 20}%`;
        void executeFusionOrderRef.current('AUTO_FUSION', s3.verifiedSide, false, {
          sizeMultiplier: s3.sizeMultiplier,
          journalNote: note,
          is3AiAuto: true,
        });
      }
    }
  }, [
    markets,
    setExecutions,
    isGuardLockedToday,
    isId,
    autoCfg.armed,
    autoCfg.autoCloseOnExitSignal,
    autoCfg.minPyTorchScore,
    autoCfg.maxDrawdownRoePct,
    autoCfg.targetRoePct,
    autoCfg.autoBreakevenEnabled,
    autoCfg.breakevenTriggerRoePct,
    coin,
    tf,
    fusion.fusionSide,
    fusion.latestBarMs,
    fusion.qStats.signal,
    fusion.combinedPyTorchScore,
    strict3AiGate.verifiedSide,
  ]);

  const handleClosePosition = (pos: AutoExecutionOrder) => {
    const livePx = markets.find(m => m.coin === pos.coin)?.px || pos.entryPx;
    const dir = pos.side === 'LONG' ? 1 : -1;
    const grossPnl = dir * (livePx - pos.entryPx) * pos.sizeTokens;
    const netPnl = grossPnl - pos.notionalUsd * 0.0009;
    const roePct = pos.marginUsd > 0 ? (netPnl / pos.marginUsd) * 100 : 0;
    setExecutions(prev =>
      prev.map(item =>
        item.id === pos.id
          ? {
              ...item,
              status: 'CLOSED',
              closeReason: 'MANUAL',
              exitPx: livePx,
              closedAtMs: Date.now(),
              realizedPnlUsd: +netPnl.toFixed(2),
              realizedRoePct: +roePct.toFixed(2),
            }
          : item
      )
    );
  };

  const handleBroadcastOracleOnly = async () => {
    if (freezeWeb3Execution) {
      setNotice({
        type: 'err',
        text: isId
          ? 'Broadcast AIOracle Web3 sedang dibekukan sementara oleh Developer.'
          : 'AIOracle Web3 broadcast is temporarily frozen by the Developer.',
      });
      return;
    }
    if (!isValidEvmAddress(contractAddress)) {
      setNotice({
        type: 'err',
        text: isId
          ? 'Atur alamat Smart Contract AIOracle (0x...) di tab Trading Terminal terlebih dahulu.'
          : 'Set a valid AIOracle contract address in the Trading Terminal first.',
      });
      return;
    }
    setOracleBusy(true);
    setNotice(null);
    try {
      const statusText = fusion.fusionSide
        ? `${coin}:${fusion.fusionSide}_SMA${shortWindow}_${longWindow}`.slice(0, 64)
        : fusion.combinedPyTorchScore >= 70
        ? 'DISETUJUI'
        : 'DITOLAK';
      const res = await publishAiOracleTx({
        contractAddress,
        targetChainId: selectedChainId,
        score: fusion.combinedPyTorchScore,
        statusText,
        currencySymbol: activePreset.currencySymbol,
      });
      setOracleReceipts(prev => {
        const receipt: OracleConsensusReceipt = {
          id: `tx-${res.txHash}`,
          source: 'onchain-tx',
          chainId: selectedChainId,
          contractAddress: contractAddress.trim(),
          txHash: res.txHash,
          blockNumber: res.blockNumber,
          timestampMs: res.timestampMs,
          coin,
          score: fusion.combinedPyTorchScore,
          statusText,
          operator: res.operator,
          gasUsed: res.gasUsed,
          gasPriceGwei: res.gasPriceGwei,
          txFeeNative: res.txFeeNative,
          currencySymbol: activePreset.currencySymbol,
          sigR: res.sigR,
          sigS: res.sigS,
          sigV: res.sigV,
          weightHash,
        };
        return [receipt, ...prev].slice(0, 50);
      });
      setNotice({
        type: 'ok',
        txHash: res.txHash,
        text: isId
          ? `Skor PyTorch+Quant (${fusion.combinedPyTorchScore}/100 · ${statusText}) tercatat di AIOracle blok #${res.blockNumber}!`
          : `PyTorch+Quant score (${fusion.combinedPyTorchScore}/100) confirmed in block #${res.blockNumber}.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Broadcast ke AIOracle gagal.',
      });
    } finally {
      setOracleBusy(false);
    }
  };

  // Portfolio KPI summary for Automated Execution Ledger
  const ledgerStats = useMemo(() => {
    const pxMap = new Map<string, number>();
    for (const m of markets) {
      if (m.px > 0) pxMap.set(m.coin, m.px);
    }
    let openCount = 0;
    let closedCount = 0;
    let wins = 0;
    let realizedPnl = 0;
    let unrealizedPnl = 0;

    for (const p of executions) {
      if (p.status === 'OPEN') {
        openCount++;
        const mark = pxMap.get(p.coin) || p.entryPx;
        const dir = p.side === 'LONG' ? 1 : -1;
        unrealizedPnl += dir * (mark - p.entryPx) * p.sizeTokens;
      } else {
        closedCount++;
        const pnl = p.realizedPnlUsd ?? 0;
        realizedPnl += pnl;
        if (pnl > 0) wins++;
      }
    }
    return {
      openCount,
      closedCount,
      winRatePct: closedCount > 0 ? (wins / closedCount) * 100 : 0,
      realizedPnl,
      unrealizedPnl,
      totalPnl: realizedPnl + unrealizedPnl,
    };
  }, [executions, markets]);

  const dailyGuardEnabled = autoCfg.dailyGuardEnabled ?? true;
  const dailyLossLimitPct = autoCfg.dailyLossLimitPct ?? 5;
  const maxDailyConsecutiveLosses = autoCfg.maxDailyConsecutiveLosses ?? 3;
  const dailyLossLimitUsd = Math.max(
    10,
    (Math.max(50, autoCfg.equityUsd) * Math.max(1, dailyLossLimitPct)) / 100
  );
  const todayResetAtMs = guardResetAtMs[todayKey] ?? 0;

  const dailyRisk = useMemo(() => {
    const pxMap = new Map<string, number>();
    for (const m of markets) {
      if (m.px > 0) pxMap.set(m.coin, m.px);
    }

    let todayRealizedPnlUsd = 0;
    let openUnrealizedPnlUsd = 0;
    const todayClosedChrono: Array<{ ts: number; pnl: number }> = [];

    for (const p of executions) {
      if (p.status === 'OPEN') {
        const mark = pxMap.get(p.coin) || p.entryPx;
        const dir = p.side === 'LONG' ? 1 : -1;
        openUnrealizedPnlUsd += dir * (mark - p.entryPx) * p.sizeTokens;
      } else {
        const ts = p.closedAtMs ?? p.openedAtMs;
        if (getLocalDayKey(ts) === todayKey && ts >= todayResetAtMs) {
          const pnl = p.realizedPnlUsd ?? 0;
          todayRealizedPnlUsd += pnl;
          todayClosedChrono.push({ ts, pnl });
        }
      }
    }

    todayClosedChrono.sort((a, b) => a.ts - b.ts);
    let todayLossStreak = 0;
    for (let i = todayClosedChrono.length - 1; i >= 0; i--) {
      if (todayClosedChrono[i].pnl < 0) todayLossStreak++;
      else break;
    }

    const totalPnlUsd = todayRealizedPnlUsd + openUnrealizedPnlUsd;
    return {
      todayRealizedPnlUsd: +todayRealizedPnlUsd.toFixed(2),
      openUnrealizedPnlUsd: +openUnrealizedPnlUsd.toFixed(2),
      totalPnlUsd: +totalPnlUsd.toFixed(2),
      todayTradesCount: todayClosedChrono.length,
      todayLossStreak,
    };
  }, [executions, markets, todayKey, todayResetAtMs]);

  const brotoInput = useMemo<BrotoLiveInput>(() => {
    const bids = book?.levels?.[0] ?? [];
    const asks = book?.levels?.[1] ?? [];
    const bidVolTop = bids.slice(0, 10).reduce((s, lv) => s + Number(lv.px) * Number(lv.sz), 0);
    const askVolTop = asks.slice(0, 10).reduce((s, lv) => s + Number(lv.px) * Number(lv.sz), 0);

    const coinWhale = whaleSummary?.byCoin?.[coin];
    const whaleBias =
      coinWhale && coinWhale.totalUsd > 0
        ? Math.max(-1, Math.min(1, coinWhale.netUsd / coinWhale.totalUsd))
        : whaleSummary && whaleSummary.totalNotionalUsd > 0
        ? Math.max(
            -1,
            Math.min(
              1,
              (whaleSummary.longNotionalUsd - whaleSummary.shortNotionalUsd) /
                whaleSummary.totalNotionalUsd
            )
          )
        : 0;

    const recentClosedTrades = executions
      .filter(ex => ex.status === 'CLOSED')
      .slice(0, 12)
      .map(ex => ({
        side: ex.side,
        closeReason: ex.closeReason,
        realizedRoePct: ex.realizedRoePct,
        pytorchScore: ex.pytorchScore,
        smaSignal: ex.smaSignal,
      }));

    return {
      coin,
      tf,
      midPrice: fusion.midPrice,
      pytorchScore: fusion.combinedPyTorchScore,
      smaSignal: fusion.qStats.signal === 1 ? 1 : 0,
      alphaPct: fusion.smaBacktest?.alphaPct ?? 0,
      bestBid: fusion.bestBid ?? fusion.midPrice,
      bestAsk: fusion.bestAsk ?? fusion.midPrice,
      bidVolTop,
      askVolTop,
      fundingAprPct: activeMarket?.fundingApr ?? 0,
      whaleBias,
      closes: candles.map(c => c.close),
      maxDdRoePct: autoCfg.maxDrawdownRoePct ?? 10,
      targetTpRoePct: autoCfg.targetRoePct ?? 20,
      breakevenRoePct: autoCfg.breakevenTriggerRoePct ?? 10,
      recentClosedTrades,
      recentLossStreak: dailyRisk.todayLossStreak,
      pytorchOnline: fusion.midPrice > 0 && candles.length >= 5 && Number.isFinite(fusion.combinedPyTorchScore),
      pytorchSigmoidPct: fusion.pytorchSigmoidPct,
      pytorchFusionSide: fusion.fusionSide,
      pytorchGateReason: fusion.gateReason,
      pytorchWeightHash: weightHash,
    };
  }, [
    coin,
    tf,
    book,
    whaleSummary,
    executions,
    fusion.midPrice,
    fusion.combinedPyTorchScore,
    fusion.pytorchSigmoidPct,
    fusion.fusionSide,
    fusion.gateReason,
    fusion.qStats.signal,
    fusion.smaBacktest?.alphaPct,
    fusion.bestBid,
    fusion.bestAsk,
    weightHash,
    activeMarket?.fundingApr,
    candles,
    autoCfg.maxDrawdownRoePct,
    autoCfg.targetRoePct,
    autoCfg.breakevenTriggerRoePct,
    dailyRisk.todayLossStreak,
  ]);

  useEffect(() => {
    if (!dailyGuardEnabled || isGuardLockedToday) return;

    let reason: DailyGuardLockState['reason'] | null = null;
    let message = '';

    if (dailyRisk.totalPnlUsd <= -dailyLossLimitUsd) {
      reason = 'LOSS_LIMIT';
      message = isId
        ? `Rugi harian (${fmtUsd(dailyRisk.totalPnlUsd)}) mencapai batas maksimal -${dailyLossLimitPct}% (${fmtUsd(-dailyLossLimitUsd)}). Auto-Execute dihentikan hingga besok atau reset manual.`
        : `Daily loss (${fmtUsd(dailyRisk.totalPnlUsd)}) hit the -${dailyLossLimitPct}% cap (${fmtUsd(-dailyLossLimitUsd)}). Auto-Execute stopped until tomorrow or manual reset.`;
    } else if (
      maxDailyConsecutiveLosses > 0 &&
      dailyRisk.todayLossStreak >= maxDailyConsecutiveLosses
    ) {
      reason = 'CONSECUTIVE_LOSSES';
      message = isId
        ? `Terjadi ${dailyRisk.todayLossStreak} trade kalah beruntun hari ini (batas: ${maxDailyConsecutiveLosses}). Auto-Execute dihentikan otomatis agar emosi & modal tetap aman.`
        : `${dailyRisk.todayLossStreak} consecutive losing trades today (cap: ${maxDailyConsecutiveLosses}). Auto-Execute halted to protect capital.`;
    }

    if (!reason) return;

    setGuardLock({
      dayKey: todayKey,
      reason,
      message,
      triggeredAtMs: Date.now(),
      pnlAtLockUsd: dailyRisk.totalPnlUsd,
      lossStreakAtLock: dailyRisk.todayLossStreak,
    });
    setAutoCfg(prev => (prev.armed ? { ...prev, armed: false } : prev));
    setNotice({ type: 'err', text: message });

    try {
      const soundPref =
        typeof window !== 'undefined' ? window.localStorage.getItem(ALERT_SOUND_KEY) : null;
      if (soundPref !== 'false') {
        playAlertChime('down');
      }
    } catch {
      // ignore audio errors
    }
  }, [
    dailyGuardEnabled,
    isGuardLockedToday,
    dailyRisk.totalPnlUsd,
    dailyRisk.todayLossStreak,
    dailyLossLimitUsd,
    dailyLossLimitPct,
    maxDailyConsecutiveLosses,
    todayKey,
    isId,
    setGuardLock,
    setAutoCfg,
  ]);

  const handleUnlockGuardToday = useCallback(() => {
    setGuardLock(null);
    setGuardResetAtMs(prev => ({ ...prev, [todayKey]: Date.now() }));
    setNotice({
      type: 'ok',
      text: isId
        ? `Kuota Daily Risk Guard hari ini (${todayKey}) berhasil di-reset & kunci dibuka. Kamu bisa mengaktifkan Auto-Execute kembali jika siap.`
        : `Daily Risk Guard quota for ${todayKey} reset and unlocked.`,
    });
  }, [setGuardLock, setGuardResetAtMs, todayKey, isId]);

  const handleUpdateTradeMeta = useCallback(
    (tradeId: string, patch: { entryTag?: EntryReasonTag; journalNote?: string }) => {
      setExecutions(prev =>
        prev.map(item =>
          item.id === tradeId
            ? {
                ...item,
                ...(patch.entryTag !== undefined ? { entryTag: patch.entryTag } : {}),
                ...(patch.journalNote !== undefined
                  ? { journalNote: patch.journalNote.trim().slice(0, 200) }
                  : {}),
              }
            : item
        )
      );
    },
    [setExecutions]
  );

  const runCloudSyncNow = useCallback(async () => {
    if (!userUid || !userVerified) return;
    setCloudSyncStatus('syncing');
    setCloudSyncError(null);
    try {
      const latest = syncLatestStateRef.current;
      const settingsPayload: SyncedTradingSettings = {
        starred: latest.starred,
        alertSoundEnabled: latest.alertSoundEnabled,
        equityUsd: latest.autoCfg.equityUsd,
        dailyGuardEnabled: latest.autoCfg.dailyGuardEnabled ?? true,
        dailyLossLimitPct: latest.autoCfg.dailyLossLimitPct ?? 5,
        maxDailyConsecutiveLosses: latest.autoCfg.maxDailyConsecutiveLosses ?? 3,
        maxDrawdownRoePct: latest.autoCfg.maxDrawdownRoePct ?? 10,
        targetRoePct: latest.autoCfg.targetRoePct ?? 20,
        updatedAtMs: Date.now(),
      };
      const { mergedSettings, mergedAlerts, mergedTrades } =
        await syncPaperTradeAndAlertSnapshot({
          settings: settingsPayload,
          localAlerts: latest.alertRules,
          localTrades: latest.executions,
        });

      const nextSigMap = new Map<string, string>();
      for (const t of mergedTrades) {
        nextSigMap.set(
          t.id,
          `${t.status}:${t.closedAtMs ?? 0}:${t.entryTag ?? ''}:${t.journalNote ?? ''}`
        );
      }
      syncedTradeSigMapRef.current = nextSigMap;
      syncedSettingsSigRef.current = JSON.stringify({
        starred: mergedSettings.starred,
        alertSoundEnabled: mergedSettings.alertSoundEnabled,
        equityUsd: mergedSettings.equityUsd,
        dailyGuardEnabled: mergedSettings.dailyGuardEnabled,
        dailyLossLimitPct: mergedSettings.dailyLossLimitPct,
        maxDailyConsecutiveLosses: mergedSettings.maxDailyConsecutiveLosses,
        maxDrawdownRoePct: mergedSettings.maxDrawdownRoePct,
        targetRoePct: mergedSettings.targetRoePct,
      });

      const localMetaById = new Map(
        latest.executions.map(e => [
          e.id,
          {
            oracleTxHash: e.oracleTxHash,
            orderTxHash: e.orderTxHash,
            web3ChainId: e.web3ChainId,
            web3GasUsed: e.web3GasUsed,
            breakevenLocked: e.breakevenLocked,
            originalSlPx: e.originalSlPx,
          },
        ])
      );
      setExecutions(
        mergedTrades.map(t => ({
          ...t,
          ...(localMetaById.get(t.id) ?? {}),
        })) as AutoExecutionOrder[]
      );
      setAutoCfg(prev => ({
        ...prev,
        equityUsd: mergedSettings.equityUsd,
        dailyGuardEnabled: mergedSettings.dailyGuardEnabled,
        dailyLossLimitPct: mergedSettings.dailyLossLimitPct,
        maxDailyConsecutiveLosses: mergedSettings.maxDailyConsecutiveLosses,
        maxDrawdownRoePct: mergedSettings.maxDrawdownRoePct,
        targetRoePct: mergedSettings.targetRoePct,
      }));
      onReplaceStarred?.(mergedSettings.starred);
      onReplaceAlertRules?.(mergedAlerts);
      onReplaceAlertSound?.(mergedSettings.alertSoundEnabled);

      setCloudHydratedUid(userUid);
      setLastSyncedAtMs(Date.now());
      setCloudSyncStatus('synced');
    } catch (err) {
      setCloudSyncStatus('error');
      const msg = err instanceof Error ? err.message : 'Gagal terhubung ke Firestore';
      setCloudSyncError(msg.length > 140 ? msg.slice(0, 140) + '...' : msg);
    }
  }, [
    userUid,
    userVerified,
    setExecutions,
    setAutoCfg,
    onReplaceStarred,
    onReplaceAlertRules,
    onReplaceAlertSound,
  ]);

  // Auto-sync once per verified login session
  useEffect(() => {
    if (!userUid || !userVerified) {
      lastAutoSyncUidRef.current = null;
      setCloudHydratedUid(null);
      setCloudSyncStatus('local');
      setCloudSyncError(null);
      return;
    }
    if (lastAutoSyncUidRef.current === userUid) return;
    lastAutoSyncUidRef.current = userUid;
    void runCloudSyncNow();
  }, [userUid, userVerified, runCloudSyncNow]);

  // Debounced incremental trade sync (new, closed, tag/note edited)
  const tradeSyncSig = useMemo(
    () =>
      executions
        .slice(0, 50)
        .map(t => `${t.id}=${t.status}:${t.closedAtMs ?? 0}:${t.entryTag ?? ''}:${t.journalNote ?? ''}`)
        .join('|'),
    [executions]
  );

  useEffect(() => {
    if (!userUid || !userVerified || cloudHydratedUid !== userUid) return;
    const timer = window.setTimeout(() => {
      const changed = syncLatestStateRef.current.executions
        .slice(0, 50)
        .filter(t => {
          const sig = `${t.status}:${t.closedAtMs ?? 0}:${t.entryTag ?? ''}:${t.journalNote ?? ''}`;
          return syncedTradeSigMapRef.current.get(t.id) !== sig;
        })
        .slice(0, 10);
      if (!changed.length) return;
      for (const t of changed) {
        const sig = `${t.status}:${t.closedAtMs ?? 0}:${t.entryTag ?? ''}:${t.journalNote ?? ''}`;
        syncedTradeSigMapRef.current.set(t.id, sig);
      }
      void Promise.all(changed.map(t => upsertPaperTradeToCloud(t)))
        .then(() => {
          setLastSyncedAtMs(Date.now());
          setCloudSyncStatus('synced');
          setCloudSyncError(null);
        })
        .catch(err => {
          for (const t of changed) {
            syncedTradeSigMapRef.current.delete(t.id);
          }
          setCloudSyncStatus('error');
          const msg = err instanceof Error ? err.message : 'Gagal menyimpan trade ke cloud';
          setCloudSyncError(msg.length > 140 ? msg.slice(0, 140) + '...' : msg);
        });
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [userUid, userVerified, cloudHydratedUid, tradeSyncSig]);

  // Debounced settings & watchlist sync
  const settingsSyncSig = useMemo(
    () =>
      JSON.stringify({
        starred,
        alertSoundEnabled,
        equityUsd: autoCfg.equityUsd,
        dailyGuardEnabled: autoCfg.dailyGuardEnabled ?? true,
        dailyLossLimitPct: autoCfg.dailyLossLimitPct ?? 5,
        maxDailyConsecutiveLosses: autoCfg.maxDailyConsecutiveLosses ?? 3,
        maxDrawdownRoePct: autoCfg.maxDrawdownRoePct ?? 10,
        targetRoePct: autoCfg.targetRoePct ?? 20,
      }),
    [
      starred,
      alertSoundEnabled,
      autoCfg.equityUsd,
      autoCfg.dailyGuardEnabled,
      autoCfg.dailyLossLimitPct,
      autoCfg.maxDailyConsecutiveLosses,
      autoCfg.maxDrawdownRoePct,
      autoCfg.targetRoePct,
    ]
  );

  useEffect(() => {
    if (!userUid || !userVerified || cloudHydratedUid !== userUid) return;
    if (settingsSyncSig === syncedSettingsSigRef.current) return;
    const timer = window.setTimeout(() => {
      const latest = syncLatestStateRef.current;
      syncedSettingsSigRef.current = settingsSyncSig;
      void saveUserTradingStateToCloud({
        starred: latest.starred,
        alertSoundEnabled: latest.alertSoundEnabled,
        equityUsd: latest.autoCfg.equityUsd,
        dailyGuardEnabled: latest.autoCfg.dailyGuardEnabled ?? true,
        dailyLossLimitPct: latest.autoCfg.dailyLossLimitPct ?? 5,
        maxDailyConsecutiveLosses: latest.autoCfg.maxDailyConsecutiveLosses ?? 3,
        maxDrawdownRoePct: latest.autoCfg.maxDrawdownRoePct ?? 10,
        targetRoePct: latest.autoCfg.targetRoePct ?? 20,
        updatedAtMs: Date.now(),
      })
        .then(() => {
          setLastSyncedAtMs(Date.now());
          setCloudSyncStatus('synced');
          setCloudSyncError(null);
        })
        .catch(() => {
          setCloudSyncStatus('error');
        });
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [userUid, userVerified, cloudHydratedUid, settingsSyncSig]);

  return (
    <div className="space-y-4">
      {/* 0. Multi-Coin AI Opportunity Scanner & Ranking Table */}
      <MultiCoinAiScanner
        markets={markets}
        activeCoin={coin}
        shortWindow={shortWindow}
        longWindow={longWindow}
        onPickCoin={onPickCoin}
        lang={lang}
        uiMode={uiMode}
      />

      {/* 0b. Daily Loss Limit & Auto-Execute Circuit Breaker */}
      <DailyRiskGuardCard
        dayKey={todayKey}
        enabled={dailyGuardEnabled}
        onToggleEnabled={next => setAutoCfg(prev => ({ ...prev, dailyGuardEnabled: next }))}
        equityUsd={autoCfg.equityUsd}
        dailyLossLimitPct={dailyLossLimitPct}
        onChangeLossLimitPct={pct => setAutoCfg(prev => ({ ...prev, dailyLossLimitPct: pct }))}
        maxConsecutiveLosses={maxDailyConsecutiveLosses}
        onChangeMaxConsecutiveLosses={count =>
          setAutoCfg(prev => ({ ...prev, maxDailyConsecutiveLosses: count }))
        }
        todayRealizedPnlUsd={dailyRisk.todayRealizedPnlUsd}
        openUnrealizedPnlUsd={dailyRisk.openUnrealizedPnlUsd}
        todayTradesCount={dailyRisk.todayTradesCount}
        todayLossStreak={dailyRisk.todayLossStreak}
        perTradeMaxDdPct={autoCfg.maxDrawdownRoePct ?? 10}
        perTradeTpPct={autoCfg.targetRoePct ?? 20}
        lockState={guardLock}
        autoArmed={autoCfg.armed}
        onUnlockToday={handleUnlockGuardToday}
      />

      {/* 0c. Cross-Device Cloud Sync & Weekly Evaluation Review */}
      <CloudSyncAndWeeklyReviewCard
        executions={executions}
        userEmail={userEmail}
        userVerified={userVerified}
        syncStatus={cloudSyncStatus}
        lastSyncedAtMs={lastSyncedAtMs}
        syncError={cloudSyncError}
        onSignInGoogle={() => onSignInGoogle?.()}
        onManualSync={() => void runCloudSyncNow()}
        authBusy={authBusy}
      />

      {/* 0d. Auto-Learn 3-AI: AI PyTorch (Execution) <-> broto1 <-> broto2 */}
      <BrotoDualAiPanel
        input={brotoInput}
        isId={isId}
        guardLocked={isGuardLockedToday}
        openPositionsCount={executions.filter(e => e.status === 'OPEN').length}
        maxOpenPositions={autoCfg.maxOpenPositions}
        hasOpenLong={executions.some(e => e.status === 'OPEN' && e.coin === coin && e.side === 'LONG')}
        hasOpenShort={executions.some(e => e.status === 'OPEN' && e.coin === coin && e.side === 'SHORT')}
        onApplyConsensus={(side, sizeMultiplier, note) =>
          void executeFusionOrder('MANUAL_FUSION', side, false, {
            sizeMultiplier,
            journalNote: note,
            is3AiAuto: true,
          })
        }
        onAutoExecute3Ai={(side, sizeMultiplier, note) =>
          void executeFusionOrder('AUTO_FUSION', side, false, {
            sizeMultiplier,
            journalNote: note,
            is3AiAuto: true,
          })
        }
        onThreeAiStatusChange={setThreeAiStatus}
        championGate={
          lockedChampion
            ? {
                active: true,
                strategyName: lockedChampion.strategyName,
                signal: liveChampionSignal?.signal ?? 'FLAT',
                aligned: strict3AiGate.gate4Champion,
              }
            : undefined
        }
      />

      {/* 0e. Real 4-Year BTC Historical 3-Gate Paper Trading Simulation */}
      <Btc4YearBacktestCard
        initialEquityUsd={autoCfg.equityUsd}
        slRoePct={autoCfg.maxDrawdownRoePct ?? 10}
        tpRoePct={autoCfg.targetRoePct ?? 20}
        beTriggerRoePct={autoCfg.breakevenTriggerRoePct ?? 10}
        isId={isId}
      />

      {/* 0f. broto1 21-Strategy Tournament (Beat The Market + 70/30 OOS + Gate 4 Lock) */}
      <Broto1StrategyArena
        defaultCoin={coin}
        liveBtcPx={markets.find(m => m.coin === 'BTC')?.px ?? 0}
        initialEquityUsd={autoCfg.equityUsd}
        slRoePct={autoCfg.maxDrawdownRoePct ?? 10}
        tpRoePct={autoCfg.targetRoePct ?? 20}
        beTriggerRoePct={autoCfg.breakevenTriggerRoePct ?? 10}
        isId={isId}
        onChampionChange={setLockedChampion}
      />

      {/* 1. AI & Quantitative Signal Integration Cockpit */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
        {/* Header Bar */}
        <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#080b12]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-400/12 border border-emerald-400/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Bot size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white tracking-tight">
                {isId
                  ? 'Integrasi Sinyal AI PyTorch + Strategi Quant SMA (Live Auto-Execution)'
                  : 'AI PyTorch + Quantitative Moving Average Signal Integration'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {isId
                  ? 'Menggabungkan skor probabilitas PyTorch 6-fitur on-chain dengan sinyal SMA Crossover ter-backtest untuk eksekusi otomatis live'
                  : 'Fuses 6-feature PyTorch neural scoring with backtested SMA Crossover strategy signals for live automated trade execution'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={coin}
              onChange={e => onPickCoin(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-white font-semibold focus:outline-none focus:border-emerald-400/50"
            >
              {coinOptions.map(c => (
                <option key={c} value={c} className="bg-[#0b0f17]">
                  {c}-PERP
                </option>
              ))}
            </select>

            <div className="inline-flex p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.08]">
              {(['15m', '1h', '4h', '1d'] as const).map(item => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setTf(item)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    tf === item
                      ? 'bg-[#2962ff]/25 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                if (!autoCfg.armed && isGuardLockedToday) {
                  setNotice({
                    type: 'err',
                    text: isId
                      ? 'Auto-Execute sedang terkunci oleh Daily Risk Guard hari ini. Klik "Reset & Buka Kunci" di panel proteksi jika ingin melanjutkan.'
                      : 'Auto-Execute is locked by Daily Risk Guard today. Click Reset & Unlock to continue.',
                  });
                  return;
                }
                setAutoCfg(prev => ({ ...prev, armed: !prev.armed }));
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                isGuardLockedToday
                  ? 'bg-rose-500/15 text-rose-200 border-rose-500/45 hover:bg-rose-500/25'
                  : autoCfg.armed
                  ? 'bg-emerald-400/20 text-emerald-200 border-emerald-400/50 hover:bg-emerald-400/30'
                  : 'bg-white/[0.04] text-slate-300 border-white/[0.1] hover:bg-white/[0.08]'
              }`}
            >
              <Power
                size={13}
                className={
                  isGuardLockedToday
                    ? 'text-rose-300'
                    : autoCfg.armed
                    ? 'text-emerald-400'
                    : 'text-slate-400'
                }
              />
              <span>
                {isGuardLockedToday
                  ? isId
                    ? 'TERKUNCI (RISK GUARD)'
                    : 'LOCKED (RISK GUARD)'
                  : autoCfg.armed
                  ? isId
                    ? 'AUTO-EXECUTE ARMED'
                    : 'AUTO-EXECUTE ARMED'
                  : isId
                  ? 'Arm Auto-Execute'
                  : 'Arm Auto-Execute'}
              </span>
            </button>

            <button
              type="button"
              disabled={loadingFeed}
              onClick={() => void loadMarketData()}
              title="Refresh L1 Feed"
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-slate-300 disabled:opacity-45"
            >
              <RefreshCw size={13} className={loadingFeed ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {feedError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {feedError}
            </div>
          )}

          {freezeWeb3Execution && (
            <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-200 flex items-center gap-2">
              <ShieldAlert size={14} className="text-amber-300 shrink-0" />
              <span>
                {isId
                  ? 'Mode Keamanan Web3 Aktif: Eksekusi Smart Contract & kirim transaksi AIOracle dibekukan sementara oleh Developer. Simulasi paper & analisa tetap berjalan.'
                  : 'Web3 Safety Freeze Active: Smart Contract order submission and AIOracle broadcasts are paused by the Developer.'}
              </span>
            </div>
          )}

          {isId && (
            <div className="rounded-lg border border-sky-400/20 bg-sky-500/[0.04] px-3.5 py-2.5 text-[11px] text-slate-300 leading-relaxed">
              <strong className="text-sky-300">Cara Membaca Panel Ini (Untuk Pemula &amp; Pro):</strong>{' '}
              <strong>Skor AI PyTorch</strong> (0–100) menggabungkan data orderbook, <strong>Funding APR</strong> (biaya tahunan antar posisi Long/Short), pergerakan whale, dan <strong>RSI(14)</strong> (tenaga beli/jual).{' '}
              <strong>Tren SMA</strong> membandingkan harga rata-rata pendek vs panjang — order otomatis hanya muncul jika skor AI dan arah tren SMA kompak searah.
            </div>
          )}

          {/* Dual Engine Split: Left = PyTorch Model Scoring | Right = Quant SMA Strategy */}
          <div className="grid lg:grid-cols-2 gap-4">
            {/* Left: PyTorch 6-Feature Neural / Logistic Scoring */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cpu size={15} className="text-emerald-400" />
                  <span className="text-xs font-semibold text-white">
                    {isId
                      ? `Skor Model PyTorch On-Chain (${coin} · ${tf})`
                      : `PyTorch On-Chain Model Score (${coin} · ${tf})`}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={trainingBusy || candles.length < 95}
                  onClick={() => void handleTrainPyTorchModel()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold bg-[#2962ff]/20 text-[#8cb4ff] border border-[#2962ff]/40 hover:bg-[#2962ff]/30 disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  {trainingBusy ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <Zap size={11} />
                  )}
                  <span>{isId ? 'Train PyTorch L1' : 'Train PyTorch L1'}</span>
                </button>
              </div>

              {/* Main PyTorch Score Readout */}
              <div className="grid grid-cols-3 gap-2.5 text-xs tabular-nums">
                <div className="rounded bg-white/[0.03] border border-white/[0.06] p-2.5">
                  <div className="text-[11px] text-slate-400">
                    {isId ? 'Skor Peluang AI' : 'PyTorch Score'}
                  </div>
                  <div
                    className={`text-xl font-bold mt-0.5 ${
                      fusion.combinedPyTorchScore >= autoCfg.minPyTorchScore
                        ? 'text-emerald-400'
                        : fusion.combinedPyTorchScore <= 100 - autoCfg.minPyTorchScore
                        ? 'text-rose-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {fusion.combinedPyTorchScore}
                    <span className="text-xs font-normal text-slate-500">/100</span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {isId ? `Prob. Naik: ${fusion.pytorchSigmoidPct}%` : `Sigmoid: ${fusion.pytorchSigmoidPct}%`}
                  </div>
                </div>

                <div className="rounded bg-white/[0.03] border border-white/[0.06] p-2.5">
                  <div className="text-[11px] text-slate-400">
                    {isId ? 'Keputusan AI' : 'AIOracle Gate'}
                  </div>
                  <div
                    className={`text-sm font-bold mt-1 ${
                      fusion.combinedPyTorchScore >= autoCfg.minPyTorchScore
                        ? 'text-emerald-300'
                        : fusion.combinedPyTorchScore <= 100 - autoCfg.minPyTorchScore
                        ? 'text-rose-300'
                        : 'text-amber-200'
                    }`}
                  >
                    {fusion.combinedPyTorchScore >= autoCfg.minPyTorchScore
                      ? isId
                        ? 'LAYAK BELI'
                        : 'DISETUJUI'
                      : fusion.combinedPyTorchScore <= 100 - autoCfg.minPyTorchScore
                      ? isId
                        ? 'ARAH TURUN'
                        : 'SHORT BIAS'
                      : isId
                      ? 'TAHAN DULU'
                      : 'WAIT'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {isId ? `Batas aman ≥${autoCfg.minPyTorchScore}` : `Gate ≥${autoCfg.minPyTorchScore}`}
                  </div>
                </div>

                <div className="rounded bg-white/[0.03] border border-white/[0.06] p-2.5">
                  <div className="text-[11px] text-slate-400">
                    {isId ? 'Akurasi Uji L1' : 'L1 Model Validation'}
                  </div>
                  <div className="text-base font-bold text-[#7aa7ff] mt-0.5">
                    {currentModel ? `${currentModel.validationAccuracyPct}%` : isId ? 'Bawaan' : 'Heuristic'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {currentModel
                      ? `PF ${currentModel.profitFactor} · ${currentModel.sampleBars} bar`
                      : isId
                      ? 'Klik Train PyTorch'
                      : 'Click Train PyTorch'}
                  </div>
                </div>
              </div>

              {/* 6-Feature Tensor Contributions */}
              <div className="space-y-1.5">
                {fusion.aiSummary.pillars.map(p => {
                  const ratio = p.maxAbs > 0 ? p.score / p.maxAbs : 0;
                  const pctWidth = Math.min(100, Math.round(Math.abs(ratio) * 100));
                  return (
                    <div key={p.id} className="grid grid-cols-[120px_1fr_54px] items-center gap-2 text-[11px]">
                      <span className="text-slate-300 truncate">
                        {isId ? p.labelId : p.label}
                      </span>
                      <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            p.score > 0
                              ? 'bg-emerald-400'
                              : p.score < 0
                              ? 'bg-rose-400'
                              : 'bg-slate-500'
                          }`}
                          style={{ width: `${pctWidth}%` }}
                        />
                      </div>
                      <span
                        className={`text-right font-mono tabular-nums ${
                          p.score > 0
                            ? 'text-emerald-400'
                            : p.score < 0
                            ? 'text-rose-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {p.score >= 0 ? '+' : ''}
                        {p.score}/{p.maxAbs}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Quant Moving Average Backtest Strategy */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity size={15} className="text-[#7aa7ff]" />
                  <span className="text-xs font-semibold text-white">
                    {isId
                      ? `Strategi Tren Rata-Rata SMA(${shortWindow}/${longWindow}) · ${tf}`
                      : `Quant Moving Average Strategy SMA(${shortWindow}/${longWindow})`}
                  </span>
                </div>
                <div className="flex items-center gap-1 text-[10px]">
                  {(
                    [
                      [9, 21, '9/21'],
                      [20, 50, '20/50'],
                      [50, 200, '50/200'],
                    ] as const
                  ).map(([s, l, lbl]) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => updateSmaWindows(s, l)}
                      className={`px-2 py-0.5 rounded border transition-colors ${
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

              {/* Interactive Sliders synced with Full Backtest Panel below */}
              <div className="grid grid-cols-2 gap-3 text-xs tabular-nums">
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">{isId ? 'Garis Cepat (Short)' : 'SMA_Short'}</span>
                    <span className="font-mono font-semibold text-emerald-400">
                      {shortWindow} bar
                    </span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={80}
                    value={shortWindow}
                    onChange={e => updateSmaWindows(Number(e.target.value), longWindow)}
                    className="w-full h-1.5 accent-emerald-400 cursor-pointer"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">{isId ? 'Garis Lambat (Long)' : 'SMA_Long'}</span>
                    <span className="font-mono font-semibold text-[#7aa7ff]">
                      {longWindow} bar
                    </span>
                  </div>
                  <input
                    type="range"
                    min={Math.max(5, shortWindow + 1)}
                    max={250}
                    value={longWindow}
                    onChange={e => updateSmaWindows(shortWindow, Number(e.target.value))}
                    className="w-full h-1.5 accent-[#7aa7ff] cursor-pointer"
                  />
                </div>
              </div>

              {/* Live Moving Average Metrics & Backtest Edge */}
              <div className="grid grid-cols-3 gap-2.5 text-xs tabular-nums">
                <div className="rounded bg-white/[0.03] border border-white/[0.06] p-2.5">
                  <div className="text-[11px] text-slate-400">
                    {isId ? 'Arah Tren SMA' : 'SMA Signal'}
                  </div>
                  <div
                    className={`text-base font-bold mt-0.5 ${
                      fusion.qStats.signal === 1 ? 'text-emerald-400' : 'text-slate-300'
                    }`}
                  >
                    {fusion.qStats.signal === 1
                      ? isId
                        ? 'NAIK (LONG)'
                        : '1 · LONG'
                      : isId
                      ? 'TUNGGU (CASH)'
                      : '0 · CASH'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {isId ? 'Selisih' : 'Spread'} {fusion.qStats.spreadPct >= 0 ? '+' : ''}
                    {fusion.qStats.spreadPct.toFixed(2)}%
                  </div>
                </div>

                <div className="rounded bg-white/[0.03] border border-white/[0.06] p-2.5">
                  <div className="text-[11px] text-slate-400">
                    {isId ? 'Hasil Uji Strategi' : 'Strategy Return'}
                  </div>
                  <div
                    className={`text-base font-bold mt-0.5 ${
                      (fusion.smaBacktest?.totalStrategyReturnPct ?? 0) >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {fusion.smaBacktest
                      ? `${fusion.smaBacktest.totalStrategyReturnPct >= 0 ? '+' : ''}${fusion.smaBacktest.totalStrategyReturnPct.toFixed(1)}%`
                      : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {isId ? 'Hold Biasa' : 'Mkt'}{' '}
                    {fusion.smaBacktest
                      ? `${fusion.smaBacktest.totalMarketReturnPct >= 0 ? '+' : ''}${fusion.smaBacktest.totalMarketReturnPct.toFixed(1)}%`
                      : '—'}
                  </div>
                </div>

                <div className="rounded bg-white/[0.03] border border-white/[0.06] p-2.5">
                  <div className="text-[11px] text-slate-400">
                    {isId ? 'Keunggulan (Alpha)' : 'Alpha & Sharpe'}
                  </div>
                  <div
                    className={`text-base font-bold mt-0.5 ${
                      (fusion.smaBacktest?.alphaPct ?? 0) >= 0
                        ? 'text-emerald-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {fusion.smaBacktest
                      ? `${fusion.smaBacktest.alphaPct >= 0 ? '+' : ''}${fusion.smaBacktest.alphaPct.toFixed(1)}%`
                      : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Sharpe {fusion.smaBacktest ? fusion.smaBacktest.sharpeStrategy.toFixed(2) : '—'} ·{' '}
                    {fusion.smaBacktest ? `${fusion.smaBacktest.winRatePct.toFixed(0)}% Menang` : '—'}
                  </div>
                </div>
              </div>

              <div className="rounded bg-white/[0.025] border border-white/[0.06] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                <span className="text-slate-400">
                  SMA_{shortWindow}:{' '}
                  <strong className="text-emerald-300 font-mono">
                    {fusion.qStats.smaShort ? `$${fmtPx(fusion.qStats.smaShort)}` : '—'}
                  </strong>{' '}
                  · SMA_{longWindow}:{' '}
                  <strong className="text-[#7aa7ff] font-mono">
                    {fusion.qStats.smaLong ? `$${fmtPx(fusion.qStats.smaLong)}` : '—'}
                  </strong>
                </span>
                <span className="text-slate-400">
                  Max DD {fusion.smaBacktest ? `${fusion.smaBacktest.strategyMaxDrawdownPct.toFixed(1)}%` : '—'} ·{' '}
                  {fusion.smaBacktest?.evaluatedBars ?? candles.length} bars
                </span>
              </div>
            </div>
          </div>

          {/* 2. Combined Fusion Decision Bar + Risk Parameters + Execution Buttons */}
          <div className="rounded-lg border border-white/[0.09] bg-[#080b12] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {strict3AiGate.verifiedSide === 'LONG' ? (
                  <TrendingUp size={18} className="text-emerald-400 shrink-0" />
                ) : strict3AiGate.verifiedSide === 'SHORT' ? (
                  <TrendingDown size={18} className="text-rose-400 shrink-0" />
                ) : (
                  <ShieldAlert size={18} className="text-amber-300 shrink-0" />
                )}
                <div className="space-y-1">
                  <div className="text-xs font-bold text-white flex flex-wrap items-center gap-2">
                    <span>
                      {strict3AiGate.verifiedSide
                        ? isId
                          ? `LULUS 3-GATE · PELUANG ${strict3AiGate.verifiedSide === 'LONG' ? 'BELI (LONG)' : 'JUAL (SHORT)'} ${coin} (${strict3AiGate.sizeMultiplier}x)`
                          : `3-GATE VERIFIED · ${strict3AiGate.verifiedSide} ${coin} (${strict3AiGate.sizeMultiplier}x)`
                        : isId
                        ? `BELUM LULUS 3-GATE — DISARANKAN TUNGGU (${coin})`
                        : `AWAITING ALL 3 GATES (PYTORCH + BROTO1 + BROTO2) (${coin})`}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                      ${fmtPx(fusion.midPrice)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                    <span
                      className={`px-1.5 py-0.5 rounded border ${
                        strict3AiGate.gate1PyTorch
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                          : 'bg-white/[0.04] text-slate-400 border-white/[0.1]'
                      }`}
                    >
                      {strict3AiGate.gate1PyTorch ? '✓' : '✗'} PyTorch
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border ${
                        strict3AiGate.gate2Broto1
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                          : 'bg-white/[0.04] text-slate-400 border-white/[0.1]'
                      }`}
                    >
                      {strict3AiGate.gate2Broto1 ? '✓' : '✗'} broto1 ({strict3AiGate.broto1Score})
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border ${
                        strict3AiGate.gate3Broto2
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                          : 'bg-white/[0.04] text-slate-400 border-white/[0.1]'
                      }`}
                    >
                      {strict3AiGate.gate3Broto2 ? '✓' : '✗'} broto2 ({strict3AiGate.verdict})
                    </span>
                    {strict3AiGate.championActive && (
                      <span
                        className={`px-1.5 py-0.5 rounded border ${
                          strict3AiGate.gate4Champion
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                            : 'bg-amber-400/15 text-[#F5C451] border-amber-400/35'
                        }`}
                      >
                        {strict3AiGate.gate4Champion ? '✓' : '✗'} Juara: {strict3AiGate.championName.split('(')[0].trim()} → {strict3AiGate.championSignal}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={toggleSoundNotify}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border transition-colors ${
                        soundNotifyOn
                          ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                          : 'bg-white/[0.04] text-slate-500 border-white/[0.1]'
                      }`}
                      title="Bunyikan suara saat semua gate 3-AI siap entry"
                    >
                      {soundNotifyOn ? <Volume2 size={10} /> : <VolumeX size={10} />}
                      Suara
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleBrowserNotify()}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border transition-colors ${
                        browserNotifyOn
                          ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                          : 'bg-white/[0.04] text-slate-500 border-white/[0.1]'
                      }`}
                      title="Kirim notifikasi desktop browser saat semua gate 3-AI siap entry"
                    >
                      {browserNotifyOn ? <Bell size={10} /> : <BellOff size={10} />}
                      Browser
                    </button>
                    <button
                      type="button"
                      onClick={sendTest3AiNotification}
                      className="px-1.5 py-0.5 rounded border bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 border-white/[0.1]"
                    >
                      Tes Notif
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {strict3AiGate.verifiedSide
                      ? `${fusion.gateReason} · Proteksi ketat SL -${autoCfg.maxDrawdownRoePct ?? 10}% / Auto BE +${autoCfg.breakevenTriggerRoePct ?? 10}% / TP +${autoCfg.targetRoePct ?? 20}%.`
                      : fusion.fusionSide
                      ? strict3AiGate.championActive && !strict3AiGate.gate4Champion
                        ? isId
                          ? `PyTorch memberi sinyal ${fusion.fusionSide}, tetapi Gate 4 (${strict3AiGate.championName}) masih ${strict3AiGate.championSignal}. Entry dikunci sampai searah juara.`
                          : `PyTorch signaled ${fusion.fusionSide}, blocked by Gate 4 (${strict3AiGate.championName}: ${strict3AiGate.championSignal}).`
                        : isId
                        ? `PyTorch memberi sinyal ${fusion.fusionSide}, tetapi belum lulus verifikasi penuh broto1 & broto2. Tunggu semua gate sepakat.`
                        : `PyTorch signaled ${fusion.fusionSide}, awaiting full broto1 & broto2 confirmation.`
                      : fusion.gateReason}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  aria-label="Tag alasan entry"
                  value={defaultEntryTag}
                  onChange={e => setDefaultEntryTag(e.target.value as EntryReasonTag)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#080b12] border border-white/[0.12] text-slate-200 text-[11px] font-medium focus:outline-none focus:border-emerald-400/50"
                >
                  {ENTRY_REASON_TAG_LIST.map(tag => (
                    <option key={tag} value={tag} className="bg-[#0b0f17]">
                      Tag: {ENTRY_REASON_TAG_META[tag].shortLabel}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={!fusion.ticket.entryPx}
                  onClick={() =>
                    strict3AiGate.verifiedSide
                      ? void executeFusionOrder('MANUAL_FUSION', strict3AiGate.verifiedSide, false, {
                          sizeMultiplier: strict3AiGate.sizeMultiplier,
                          journalNote: `[3-GATE MANUAL] PyTorch · broto1 (${strict3AiGate.broto1Score}) · broto2 ${strict3AiGate.verdict} ${strict3AiGate.sizeMultiplier}x`,
                          is3AiAuto: true,
                        })
                      : void executeFusionOrder('MANUAL_FUSION')
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                    strict3AiGate.verifiedSide === 'SHORT'
                      ? 'bg-rose-500/20 text-rose-200 border-rose-500/40 hover:bg-rose-500/30'
                      : strict3AiGate.verifiedSide === 'LONG'
                      ? 'bg-emerald-400/20 text-emerald-200 border-emerald-400/40 hover:bg-emerald-400/30'
                      : 'bg-white/[0.05] text-slate-300 border-white/[0.12] hover:bg-white/[0.1]'
                  }`}
                >
                  <Play size={13} />
                  <span>
                    {strict3AiGate.verifiedSide
                      ? `Execute ${strict3AiGate.verifiedSide} (${coin}) · ${strict3AiGate.sizeMultiplier}x`
                      : isId
                      ? `Simulasi Manual (${fusion.ticket.side})`
                      : `Paper Manual (${fusion.ticket.side})`}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={freezeWeb3Execution || web3Busy || !fusion.ticket.entryPx || !isValidEvmAddress(contractAddress)}
                  onClick={() =>
                    void executeFusionOrder('MANUAL_FUSION', fusion.fusionSide || fusion.ticket.side, true)
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-amber-400/20 text-amber-200 border border-amber-400/45 hover:bg-amber-400/30 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                >
                  {web3Busy ? <Loader2 size={13} className="animate-spin" /> : <Wallet size={13} />}
                  <span>{freezeWeb3Execution ? 'Web3 Dibekukan' : isId ? 'Submit Order Web3' : 'Submit Web3 Order'}</span>
                </button>

                <button
                  type="button"
                  disabled={freezeWeb3Execution || oracleBusy || !isValidEvmAddress(contractAddress)}
                  onClick={() => void handleBroadcastOracleOnly()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-[#2962ff]/20 text-[#8cb4ff] border border-[#2962ff]/40 hover:bg-[#2962ff]/30 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                >
                  {oracleBusy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                  <span>{freezeWeb3Execution ? 'Oracle Dibekukan' : isId ? 'Kirim ke AIOracle' : 'Push AIOracle'}</span>
                </button>

                <a
                  href={tradeUrl(coin)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.08] transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Hyperliquid</span>
                  <ArrowUpRight size={13} />
                </a>
              </div>
            </div>

            {/* Web3 / Solidity Automated Trade Execution Trigger Panel */}
            <div className="rounded-lg border border-amber-400/25 bg-amber-400/[0.03] p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wallet size={14} className="text-amber-300 shrink-0" />
                  <span className="font-semibold text-white">
                    {isId
                      ? 'Trigger Eksekusi Order Web3 / Solidity Otomatis'
                      : 'Web3 / Solidity Automated Order Execution Trigger'}
                  </span>
                  {walletAddress ? (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-400/15 text-emerald-300 border border-emerald-400/35">
                      {walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}
                      {walletBalance ? ` · ${walletBalance}` : ''}
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-400">
                      {isId ? 'Wallet belum terhubung' : 'Wallet disconnected'}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={walletBusy}
                    onClick={() => void handleConnectWeb3Wallet()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold bg-amber-400/20 hover:bg-amber-400/30 text-amber-200 border border-amber-400/45 transition-colors"
                  >
                    {walletBusy ? <Loader2 size={11} className="animate-spin" /> : <Wallet size={11} />}
                    <span>{walletAddress ? 'Reconnect Wallet' : 'Connect Wallet'}</span>
                  </button>

                  {walletAddress && walletChainId !== selectedChainId && (
                    <button
                      type="button"
                      disabled={walletBusy}
                      onClick={() => void handleSwitchTargetChain()}
                      className="px-2.5 py-1 rounded text-[11px] font-semibold bg-rose-500/20 text-rose-200 border border-rose-500/40 hover:bg-rose-500/30"
                    >
                      Switch ke Chain {selectedChainId}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowSolidityDrawer(v => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 border border-white/[0.1]"
                  >
                    <Code2 size={11} />
                    <span>{showSolidityDrawer ? 'Tutup Solidity' : 'Lihat Kontrak Solidity'}</span>
                  </button>
                </div>
              </div>

              <div className="grid sm:grid-cols-12 gap-2 items-end">
                <label className="sm:col-span-3 block">
                  <span className="text-[10px] text-slate-400 block mb-1">Jaringan EVM Target</span>
                  <select
                    value={selectedChainId}
                    onChange={e => setSelectedChainId(Number(e.target.value))}
                    className="w-full px-2 py-1.5 rounded bg-[#0b0f17] border border-white/[0.08] text-white text-[11px]"
                  >
                    {EVM_CHAIN_PRESETS.map(p => (
                      <option key={p.chainId} value={p.chainId} className="bg-[#0b0f17]">
                        {p.name} ({p.chainId})
                      </option>
                    ))}
                  </select>
                </label>

                <div className="sm:col-span-5">
                  <span className="text-[10px] text-slate-400 block mb-1">
                    Alamat Smart Contract (AutoTrader / AIOracle)
                  </span>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      value={contractAddress}
                      onChange={e => setContractAddress(e.target.value)}
                      placeholder="0x... alamat kontrak terdeploy"
                      className="w-full pl-2.5 pr-7 py-1.5 rounded bg-[#0b0f17] border border-white/[0.08] text-white font-mono text-[11px] focus:outline-none focus:border-amber-300/50"
                    />
                    {contractAddress && (
                      <button
                        type="button"
                        onClick={() => setContractAddress('')}
                        title="Hapus alamat kontrak"
                        className="absolute right-1.5 p-0.5 rounded text-slate-400 hover:text-white"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </div>

                <label className="sm:col-span-2 block">
                  <span className="text-[10px] text-slate-400 block mb-1">Fungsi Kontrak</span>
                  <select
                    value={autoCfg.web3ContractMode ?? 'auto_trader'}
                    onChange={e =>
                      setAutoCfg(prev => ({
                        ...prev,
                        web3ContractMode: e.target.value as 'auto_trader' | 'ai_oracle',
                      }))
                    }
                    className="w-full px-2 py-1.5 rounded bg-[#0b0f17] border border-white/[0.08] text-white text-[11px]"
                  >
                    <option value="auto_trader" className="bg-[#0b0f17]">
                      AutoTrader Order
                    </option>
                    <option value="ai_oracle" className="bg-[#0b0f17]">
                      AIOracle Signal
                    </option>
                  </select>
                </label>

                <label className="sm:col-span-2 flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-white/[0.04] border border-white/[0.08] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(autoCfg.autoWeb3Execute)}
                    onChange={e =>
                      setAutoCfg(prev => ({ ...prev, autoWeb3Execute: e.target.checked }))
                    }
                    className="accent-amber-400"
                  />
                  <span className="text-[11px] font-medium text-amber-200 leading-tight">
                    Auto-Submit Web3
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400 font-mono bg-[#060910] rounded px-2.5 py-1.5 border border-white/[0.05]">
                <span className="truncate">
                  Calldata ({previewCalldata.functionName}): {previewCalldata.calldataHex.slice(0, 42)}...
                </span>
                <span className="text-slate-300 shrink-0">
                  Args: {previewCalldata.summaryArgs}
                </span>
              </div>

              {showSolidityDrawer && (
                <div className="rounded-lg border border-white/[0.1] bg-[#060910] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-white">
                      {autoCfg.web3ContractMode === 'ai_oracle'
                        ? 'AIOracle.sol (Update Skor & Keputusan)'
                        : 'HyperScopeAutoTrader.sol (Eksekusi Order On-Chain)'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(
                          autoCfg.web3ContractMode === 'ai_oracle'
                            ? SOLIDITY_ORACLE_SOURCE
                            : SOLIDITY_AUTO_TRADER_SOURCE
                        );
                        setCopiedSolidity(true);
                        window.setTimeout(() => setCopiedSolidity(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-slate-200"
                    >
                      {copiedSolidity ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                      <span>{copiedSolidity ? 'Tersalin' : 'Salin Solidity'}</span>
                    </button>
                  </div>
                  <pre className="text-[10px] text-slate-300 font-mono overflow-x-auto max-h-48 leading-relaxed">
                    {autoCfg.web3ContractMode === 'ai_oracle'
                      ? SOLIDITY_ORACLE_SOURCE
                      : SOLIDITY_AUTO_TRADER_SOURCE}
                  </pre>
                </div>
              )}
            </div>

            {/* Execution Config Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs border-t border-white/[0.06] pt-3">
              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">
                  Min PyTorch Score ({autoCfg.minPyTorchScore})
                </span>
                <input
                  type="range"
                  min={50}
                  max={90}
                  value={autoCfg.minPyTorchScore}
                  onChange={e =>
                    setAutoCfg(prev => ({ ...prev, minPyTorchScore: Number(e.target.value) }))
                  }
                  className="w-full h-1.5 accent-emerald-400 mt-1.5 cursor-pointer"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Equity ($)</span>
                <input
                  type="number"
                  min={50}
                  value={autoCfg.equityUsd}
                  onChange={e =>
                    setAutoCfg(prev => ({
                      ...prev,
                      equityUsd: Math.max(50, Number(e.target.value) || 5000),
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white tabular-nums focus:outline-none focus:border-emerald-400/50"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Risk / Trade (%)</span>
                <input
                  type="number"
                  min={0.1}
                  max={10}
                  step={0.25}
                  value={autoCfg.riskPct}
                  onChange={e =>
                    setAutoCfg(prev => ({
                      ...prev,
                      riskPct: Math.max(0.1, Number(e.target.value) || 1),
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white tabular-nums focus:outline-none focus:border-emerald-400/50"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-rose-400 block mb-1 font-medium">
                  Maks Drawdown (%)
                </span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  step={1}
                  value={autoCfg.maxDrawdownRoePct ?? 10}
                  onChange={e =>
                    setAutoCfg(prev => ({
                      ...prev,
                      maxDrawdownRoePct: Math.max(1, Math.min(50, Number(e.target.value) || 10)),
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-rose-500/35 text-rose-200 tabular-nums focus:outline-none focus:border-rose-400"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-emerald-400 block mb-1 font-medium">
                  Take Profit (%)
                </span>
                <input
                  type="number"
                  min={2}
                  max={200}
                  step={1}
                  value={autoCfg.targetRoePct ?? 20}
                  onChange={e =>
                    setAutoCfg(prev => ({
                      ...prev,
                      targetRoePct: Math.max(2, Math.min(200, Number(e.target.value) || 20)),
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-emerald-500/35 text-emerald-200 tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </label>

              <div className="col-span-2 flex flex-wrap items-center gap-2 pt-2 sm:pt-4">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoCfg.requirePositiveAlpha}
                    onChange={e =>
                      setAutoCfg(prev => ({ ...prev, requirePositiveAlpha: e.target.checked }))
                    }
                    className="accent-emerald-400"
                  />
                  <span>{isId ? 'Wajib Alpha > 0%' : 'Require Alpha > 0%'}</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoCfg.autoCloseOnExitSignal}
                    onChange={e =>
                      setAutoCfg(prev => ({ ...prev, autoCloseOnExitSignal: e.target.checked }))
                    }
                    className="accent-emerald-400"
                  />
                  <span>{isId ? 'Auto-Close TP/SL/Exit' : 'Auto-Close TP/SL/Exit'}</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoCfg.allowShortOnCash}
                    onChange={e =>
                      setAutoCfg(prev => ({ ...prev, allowShortOnCash: e.target.checked }))
                    }
                    className="accent-emerald-400"
                  />
                  <span>{isId ? 'Short saat SMA 0' : 'Short on Cash Signal'}</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoCfg.autoBreakevenEnabled !== false}
                    onChange={e =>
                      setAutoCfg(prev => ({ ...prev, autoBreakevenEnabled: e.target.checked }))
                    }
                    className="accent-amber-400"
                  />
                  <span>
                    {isId
                      ? `Auto BE SL @ +${autoCfg.breakevenTriggerRoePct ?? 10}%`
                      : `Auto BE SL @ +${autoCfg.breakevenTriggerRoePct ?? 10}%`}
                  </span>
                </label>
                {autoCfg.autoBreakevenEnabled !== false && (
                  <input
                    type="number"
                    aria-label="Trigger profit Breakeven (%)"
                    min={1}
                    max={100}
                    step={1}
                    value={autoCfg.breakevenTriggerRoePct ?? 10}
                    onChange={e =>
                      setAutoCfg(prev => ({
                        ...prev,
                        breakevenTriggerRoePct: Math.max(
                          1,
                          Math.min(100, Number(e.target.value) || 10)
                        ),
                      }))
                    }
                    className="w-14 px-1.5 py-0.5 rounded bg-white/[0.04] border border-amber-400/35 text-[11px] text-amber-200 tabular-nums focus:outline-none focus:border-amber-400"
                  />
                )}
              </div>
            </div>

            {/* Live Computed Execution Ticket Preview */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] tabular-nums bg-white/[0.02] border border-white/[0.05] rounded-lg px-3 py-2">
              <div>
                <span className="text-slate-400">Preview Side & Lev: </span>
                <strong
                  className={
                    fusion.ticket.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                  }
                >
                  {fusion.ticket.side} {fusion.ticket.leverage}x
                </strong>
              </div>
              <div>
                <span className="text-slate-400">Entry: </span>
                <strong className="text-white font-mono">${fmtPx(fusion.ticket.entryPx)}</strong>
              </div>
              <div>
                <span className="text-slate-400">SL (-{fusion.ticket.riskRoePct.toFixed(1)}% / Maks -{autoCfg.maxDrawdownRoePct ?? 10}%): </span>
                <strong className="text-rose-400 font-mono">${fmtPx(fusion.ticket.slPx)}</strong>
              </div>
              <div>
                <span className="text-slate-400">TP (+{fusion.ticket.expectedRoePct.toFixed(1)}% ROE · {fusion.ticket.rr.toFixed(2)}R): </span>
                <strong className="text-emerald-400 font-mono">${fmtPx(fusion.ticket.tpPx)}</strong>
              </div>
              <div>
                <span className="text-slate-400">Notional / Margin: </span>
                <strong className="text-white">
                  {fmtUsd(fusion.ticket.notionalUsd)} ({fmtUsd(fusion.ticket.marginUsd)})
                </strong>
              </div>
            </div>
          </div>

          {notice && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border flex flex-wrap items-center justify-between gap-2 ${
                notice.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              <span>{notice.text}</span>
              {notice.txHash && txExplorerUrl(activePreset, notice.txHash) && (
                <a
                  href={txExplorerUrl(activePreset, notice.txHash)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 underline font-medium"
                >
                  <span>Explorer</span>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          )}

          {/* 3. Live Automated Trade Execution Ledger (Real-Time WebSocket Mark-to-Market) */}
          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-white">
                <CheckCircle2 size={14} className="text-emerald-400" />
                <span>
                  {isId
                    ? 'Ledger Eksekusi Otomatis Live (Mark-to-Market Real-Time)'
                    : 'Live Automated Execution Ledger (Real-Time Mark-to-Market)'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] tabular-nums text-slate-400">
                <span>
                  Open: <strong className="text-white">{ledgerStats.openCount}</strong>
                </span>
                <span>
                  Closed: <strong className="text-white">{ledgerStats.closedCount}</strong> (
                  {ledgerStats.winRatePct.toFixed(0)}% win)
                </span>
                <span>
                  Total PnL:{' '}
                  <strong
                    className={
                      ledgerStats.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    {ledgerStats.totalPnl >= 0 ? '+' : ''}
                    {fmtUsd(ledgerStats.totalPnl)}
                  </strong>
                </span>
                {executions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setExecutions([])}
                    className="text-slate-400 hover:text-rose-300 transition-colors"
                  >
                    {isId ? 'Bersihkan' : 'Clear'}
                  </button>
                )}
              </div>
            </div>

            {executions.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-400">
                {isId
                  ? 'Belum ada eksekusi tercatat. Aktifkan "Arm Auto-Execute" di atas atau klik "Execute / Paper Execute" untuk menguji konfluensi PyTorch + Quant SMA dengan harga WebSocket Hyperliquid live.'
                  : 'No executions recorded yet. Enable "Arm Auto-Execute" or click "Execute" to test live PyTorch + Quant SMA confluence against real Hyperliquid L1 prices.'}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-[11px] text-slate-400 bg-white/[0.02] border-b border-white/[0.06] sticky top-0">
                    <tr>
                      <th className="py-2 px-3 font-medium">Waktu / Koin</th>
                      <th className="py-2 px-2 font-medium">Sinyal Trigger</th>
                      <th className="py-2 px-2 font-medium text-right">Entry → Mark/Exit</th>
                      <th className="py-2 px-2 font-medium text-right">SL / TP</th>
                      <th className="py-2 px-2 font-medium text-right">PnL / ROE</th>
                      <th className="py-2 px-3 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] tabular-nums">
                    {executions.map(pos => {
                      const liveMark =
                        markets.find(m => m.coin === pos.coin)?.px || pos.entryPx;
                      const refPx = pos.status === 'CLOSED' ? pos.exitPx || liveMark : liveMark;
                      const dir = pos.side === 'LONG' ? 1 : -1;
                      const livePnl =
                        pos.status === 'CLOSED'
                          ? pos.realizedPnlUsd ?? 0
                          : dir * (refPx - pos.entryPx) * pos.sizeTokens;
                      const liveRoe =
                        pos.status === 'CLOSED'
                          ? pos.realizedRoePct ?? 0
                          : pos.marginUsd > 0
                          ? (livePnl / pos.marginUsd) * 100
                          : 0;

                      return (
                        <tr key={pos.id} className="hover:bg-white/[0.02]">
                          <td className="py-2 px-3">
                            <div className="font-semibold text-white flex items-center gap-1.5">
                              <span
                                className={
                                  pos.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                                }
                              >
                                {pos.side}
                              </span>
                              <span>{pos.coin}</span>
                              <span className="text-[10px] text-slate-400 font-normal">
                                {pos.leverage}x · {fmtUsd(pos.notionalUsd)}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1.5">
                              <span>
                                {fmtClock(pos.openedAtMs)} · {pos.mode} ({pos.tf})
                              </span>
                              {(pos.orderTxHash || pos.oracleTxHash) && (
                                <a
                                  href={
                                    txExplorerUrl(
                                      EVM_CHAIN_PRESETS.find(
                                        c => c.chainId === (pos.web3ChainId || selectedChainId)
                                      ),
                                      pos.orderTxHash || pos.oracleTxHash || ''
                                    ) || '#'
                                  }
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-amber-300 hover:underline font-mono"
                                >
                                  <span>
                                    Web3:{(pos.orderTxHash || pos.oracleTxHash || '').slice(0, 8)}...
                                  </span>
                                  <ExternalLink size={9} />
                                </a>
                              )}
                            </div>
                          </td>

                          <td className="py-2 px-2 text-[11px] min-w-[175px]">
                            <div className="text-slate-200">
                              PyTorch <strong className="text-emerald-400">{pos.pytorchScore}</strong> ·
                              SMA({pos.smaWindowLabel})={pos.smaSignal}
                            </div>
                            <div className="text-[10px] text-slate-500 mb-1">
                              Backtest Alpha {pos.quantAlphaPct >= 0 ? '+' : ''}
                              {pos.quantAlphaPct.toFixed(1)}%
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                              <select
                                aria-label="Edit tag alasan entry"
                                value={pos.entryTag ?? (pos.mode === 'AUTO_FUSION' ? 'FUSION_AI' : 'MANUAL')}
                                onChange={e =>
                                  handleUpdateTradeMeta(pos.id, {
                                    entryTag: e.target.value as EntryReasonTag,
                                  })
                                }
                                className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.1] text-[10px] text-slate-200 focus:outline-none focus:border-emerald-400/50"
                              >
                                {ENTRY_REASON_TAG_LIST.map(tag => (
                                  <option key={tag} value={tag} className="bg-[#0b0f17]">
                                    {ENTRY_REASON_TAG_META[tag].shortLabel}
                                  </option>
                                ))}
                              </select>
                              <input
                                key={pos.journalNote ?? ''}
                                type="text"
                                defaultValue={pos.journalNote ?? ''}
                                placeholder="Catatan..."
                                maxLength={200}
                                onBlur={e => {
                                  if (e.target.value.trim() !== (pos.journalNote ?? '')) {
                                    handleUpdateTradeMeta(pos.id, { journalNote: e.target.value });
                                  }
                                }}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    (e.target as HTMLInputElement).blur();
                                  }
                                }}
                                className="w-24 sm:w-28 px-1.5 py-0.5 rounded bg-white/[0.03] border border-white/[0.08] text-[10px] text-slate-300 placeholder:text-slate-600 focus:outline-none focus:border-sky-400/50"
                              />
                            </div>
                          </td>

                          <td className="py-2 px-2 text-right font-mono text-[11px]">
                            <div className="text-slate-300">${fmtPx(pos.entryPx)}</div>
                            <div className="text-white font-semibold">${fmtPx(refPx)}</div>
                          </td>

                          <td className="py-2 px-2 text-right font-mono text-[11px]">
                            <div className={pos.breakevenLocked ? 'text-amber-300' : 'text-rose-400'}>
                              ${fmtPx(pos.slPx)}
                              {pos.breakevenLocked && (
                                <span
                                  title="Stop-Loss otomatis dikunci di harga entry (Breakeven)"
                                  className="ml-1 text-[9px] font-bold px-1 py-0.2 rounded bg-amber-400/20 text-amber-300 border border-amber-400/40"
                                >
                                  BE
                                </span>
                              )}
                            </div>
                            <div className="text-emerald-400">${fmtPx(pos.tpPx)}</div>
                          </td>

                          <td
                            className={`py-2 px-2 text-right font-semibold ${
                              livePnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            <div>
                              {livePnl >= 0 ? '+' : ''}
                              {fmtUsd(livePnl)}
                            </div>
                            <div className="text-[10px] font-mono">
                              {liveRoe >= 0 ? '+' : ''}
                              {liveRoe.toFixed(1)}% ROE
                            </div>
                          </td>

                          <td className="py-2 px-3 text-right">
                            {pos.status === 'OPEN' ? (
                              <button
                                type="button"
                                onClick={() => handleClosePosition(pos)}
                                className="px-2.5 py-1 rounded text-[11px] font-medium bg-white/[0.06] hover:bg-rose-500/20 text-slate-200 hover:text-rose-300 transition-colors"
                              >
                                Close
                              </button>
                            ) : (
                              <span
                                className={`text-[11px] font-mono ${
                                  pos.breakevenLocked && pos.closeReason === 'SL_HIT'
                                    ? 'text-amber-300'
                                    : 'text-slate-400'
                                }`}
                              >
                                {pos.breakevenLocked && pos.closeReason === 'SL_HIT'
                                  ? 'BE_LOCK_HIT'
                                  : pos.closeReason || 'CLOSED'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3b. Paper Trading Equity Curve, PnL per Coin & CSV Export */}
      <PaperTradingAnalytics
        executions={executions}
        markets={markets}
        baseEquityUsd={autoCfg.equityUsd}
        uiMode={uiMode}
        targetRoePct={autoCfg.targetRoePct ?? 20}
        maxDrawdownRoePct={autoCfg.maxDrawdownRoePct ?? 10}
      />

      {/* 4. Automated PyTorch ML Backtest Simulator (Customizable Neural Hyperparameters) */}
      <PyTorchMlBacktestModule
        coin={coin}
        tf={tf}
        activeMarket={activeMarket}
        whaleSummary={whaleSummary}
        shortWindow={shortWindow}
        longWindow={longWindow}
        onChangeWindows={updateSmaWindows}
        lang={lang}
        uiMode={uiMode}
        onApplyTrainedModel={model => {
          setTrainedModels(prev => ({
            ...prev,
            [`${model.coin}:${model.tf}`]: model,
          }));
          setNotice({
            type: 'ok',
            text: isId
              ? `Model simulasi PyTorch ${model.coin} (${model.tf}) aktif di Live Scoring Engine (Val Acc ${model.validationAccuracyPct}% · PF ${model.profitFactor}).`
              : `Simulated PyTorch model for ${model.coin} (${model.tf}) applied to Live Scoring Engine (Val Acc ${model.validationAccuracyPct}% · PF ${model.profitFactor}).`,
          });
        }}
      />

      {/* 5. Synchronized Historical Moving Average Strategy Backtester */}
      {uiMode === 'pro' ? (
        <QuantSmaBacktestPanel
          coin={coin}
          markets={markets}
          lang={lang}
          externalShortWindow={shortWindow}
          externalLongWindow={longWindow}
          onChangeWindows={updateSmaWindows}
        />
      ) : (
        <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <div className="font-semibold text-white">
              Backtest SMA Historis &amp; Skrip Python Lanjutan (Mode Pro)
            </div>
            <p className="text-[11px] text-slate-400">
              Sedang berada di Mode Pemula agar fokus ke sinyal utama &amp; evaluasi AI. Aktifkan Mode Pro kapan saja untuk membuka backtester SMA lengkap.
            </p>
          </div>
          {onSwitchUiMode && (
            <button
              type="button"
              onClick={() => onSwitchUiMode('pro')}
              className="px-3.5 py-2 rounded-lg font-semibold bg-[#2962ff]/20 hover:bg-[#2962ff]/30 text-[#8cb4ff] border border-[#2962ff]/40 transition-colors whitespace-nowrap"
            >
              Buka Mode Pro
            </button>
          )}
        </div>
      )}
    </div>
  );
}
