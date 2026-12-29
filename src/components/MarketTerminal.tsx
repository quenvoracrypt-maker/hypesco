import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  createSeriesMarkers,
  AreaSeries,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  ColorType,
  LineStyle,
  PriceScaleMode,
  type IChartApi,
  type IPaneApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
} from 'lightweight-charts';
import {
  Activity,
  ArrowUpRight,
  BarChart2,
  Calculator,
  Camera,
  CandlestickChart,
  ChevronDown,
  ChevronsRight,
  Crosshair,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  Pencil,
  Percent,
  RotateCcw,
  Ruler,
  Search,
  Square,
  Sun,
  Trash2,
  TrendingUp,
  Type,
  Unlock,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  connectHyperliquidWS,
  fmtPx,
  getBook,
  getCandles,
  getRecentTrades,
  pc,
  tradeUrl,
  usd,
  type L2BookData,
  type Market,
  type PerpDex,
  type TradeItem,
  type WhaleConcentrationSummary,
} from '../api';
import {
  computeADX,
  computeATR,
  computeAutoTradeSetup,
  computeBollingerBands,
  computeEMA,
  computeGlobalMarketSentiment,
  computeHeikinAshi,
  computeMACD,
  computeOrderflow,
  computeRSI,
  computeRSISeries,
  computeSessionVWAP,
  computeSwingLevels,
  computeTrendAnalysis,
  computeTrendTimeline,
  DEFAULT_AI_WEIGHTS,
  DEFAULT_CUSTOM_AI_RULES,
  DEFAULT_LOCAL_AI_SETTINGS,
  detectRsiDivergences,
  parseCandles,
  synthesizeCustomAiAnalysis,
  type CustomAiRule,
  type CustomAiWeights,
  type LocalAiSettings,
  type OnChainTrainedModel,
  type ParsedCandle,
  type TrendRegime,
  type TrendReversalEvent,
} from '../indicators';
import {
  loadCoinChartState,
  saveCoinChartState,
  type ChartDrawing,
  type ChartStyle,
  type DrawingTool,
  type SavedCoinChartState,
} from '../chartTypes';
import { useLocal } from '../hooks';
import type { OracleConsensusReceipt } from '../blockchainOracle';
import { ChartDrawingLayer } from './ChartDrawingLayer';
import { AiExecutiveSummaryWidget } from './AiExecutiveSummaryWidget';
import { CustomAiRuleBuilder } from './CustomAiRuleBuilder';
import { LocalAiSettingsModal } from './LocalAiSettingsModal';
import { OpenInterestChart } from './OpenInterestChart';
import { OrderbookPanel } from './OrderbookPanel';
import { OrderbookLiquidityHeatmap } from './OrderbookLiquidityHeatmap';
import { RsiDivergenceScanner } from './RsiDivergenceScanner';
import { SignalAnalysisPanel } from './SignalAnalysisPanel';
import { TradeJournalExport, type JournalEntry } from './TradeJournalExport';

const AiOracleConsensusFeed = lazy(() =>
  import('./AiOracleConsensusFeed').then(m => ({ default: m.AiOracleConsensusFeed }))
);
const DecentralizedAiStakingDashboard = lazy(() =>
  import('./DecentralizedAiStakingDashboard').then(m => ({
    default: m.DecentralizedAiStakingDashboard,
  }))
);
const FederatedOraclePanel = lazy(() =>
  import('./FederatedOraclePanel').then(m => ({ default: m.FederatedOraclePanel }))
);
const QuantSmaBacktestPanel = lazy(() =>
  import('./QuantSmaBacktestPanel').then(m => ({ default: m.QuantSmaBacktestPanel }))
);
const SmartContractTrainingBridge = lazy(() =>
  import('./SmartContractTrainingBridge').then(m => ({ default: m.SmartContractTrainingBridge }))
);

interface MarketTerminalProps {
  coin: string;
  market?: Market;
  markets?: Market[];
  dexs?: PerpDex[];
  whaleSummary?: WhaleConcentrationSummary | null;
  whaleLoading?: boolean;
  onPickCoin?: (coin: string) => void;
  onInspectWallet: (addr: string) => void;
  onInspectTx?: (hash: string) => void;
  uiMode?: 'beginner' | 'pro';
  onSwitchUiMode?: (mode: 'beginner' | 'pro') => void;
  freezeWeb3Execution?: boolean;
}

const TIMEFRAMES = [
  { id: '1m', label: '1m', days: 1, sec: 60 },
  { id: '5m', label: '5m', days: 3, sec: 300 },
  { id: '15m', label: '15m', days: 7, sec: 900 },
  { id: '1h', label: '1h', days: 14, sec: 3600 },
  { id: '4h', label: '4h', days: 30, sec: 14400 },
  { id: '1d', label: '1D', days: 90, sec: 86400 },
] as const;

const CHART_STYLES: Array<{ id: ChartStyle; label: string; desc: string }> = [
  { id: 'candles', label: 'Candles', desc: 'Standard OHLC candlesticks' },
  { id: 'hollow', label: 'Hollow Candles', desc: 'Hollow bullish bodies' },
  { id: 'heikin', label: 'Heikin Ashi', desc: 'Smoothed trend candles' },
  { id: 'line', label: 'Line', desc: 'Clean close price line' },
  { id: 'area', label: 'Area', desc: 'Close price with gradient fill' },
];

const DRAWING_TOOLS: Array<{ id: DrawingTool; label: string; icon: typeof Crosshair }> = [
  { id: 'cursor', label: 'Crosshair (Esc)', icon: Crosshair },
  { id: 'trendline', label: 'Trend Line', icon: TrendingUp },
  { id: 'ray', label: 'Ray', icon: ArrowUpRight },
  { id: 'hline', label: 'Horizontal Line', icon: Minus },
  { id: 'fib', label: 'Fib Retracement', icon: Percent },
  { id: 'brush', label: 'Brush', icon: Pencil },
  { id: 'text', label: 'Text Note', icon: Type },
  { id: 'range', label: 'Price Range', icon: Square },
  { id: 'measure', label: 'Measure Ruler', icon: Ruler },
];

const INDICATOR_ITEMS = [
  { key: 'ema' as const, label: 'EMA 20 / 50', group: 'Trend', desc: 'Fast & slow trend moving averages' },
  { key: 'ribbon' as const, label: 'EMA Ribbon (8–89)', group: 'Trend', desc: '6 Fibonacci exponential moving averages' },
  { key: 'vwap' as const, label: 'Session VWAP', group: 'Volume', desc: 'Daily UTC volume-weighted average price' },
  { key: 'bb' as const, label: 'Bollinger Bands (20, 2)', group: 'Volatility', desc: '2-sigma upper & lower volatility bands' },
  { key: 'vol' as const, label: 'Volume Histogram', group: 'Volume', desc: 'Per-bar Hyperliquid contract volume' },
  { key: 'rsi' as const, label: 'RSI (14)', group: 'Oscillator Pane', desc: 'Relative Strength Index with 70/30 guides' },
  { key: 'macd' as const, label: 'MACD (12, 26, 9)', group: 'Oscillator Pane', desc: 'Moving Average Convergence Divergence' },
  { key: 'signals' as const, label: 'Trend Reversal Markers', group: 'Signals', desc: 'Qualified Long/Short arrow markers' },
];

const RANGE_PRESETS = [
  { id: '1D', days: 1, minTf: '15m' as const },
  { id: '5D', days: 5, minTf: '1h' as const },
  { id: '1M', days: 30, minTf: '4h' as const },
  { id: '3M', days: 90, minTf: '1d' as const },
  { id: '6M', days: 180, minTf: '1d' as const },
  { id: 'All', days: 365, minTf: '1d' as const },
] as const;

function fmtVolCompact(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  return v.toFixed(2);
}

function getUtcClock(): string {
  const now = new Date();
  return `${now.toISOString().slice(11, 19)} UTC`;
}

function getBarCountdown(tfSec: number): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const rem = Math.max(0, tfSec - (nowSec % tfSec));
  const hrs = Math.floor(rem / 3600);
  const mins = Math.floor((rem % 3600) / 60);
  const secs = rem % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function MarketTerminal({
  coin,
  market,
  markets = [],
  dexs = [],
  whaleSummary = null,
  whaleLoading = false,
  onPickCoin,
  onInspectWallet,
  onInspectTx,
  uiMode = 'pro',
  onSwitchUiMode,
  freezeWeb3Execution = false,
}: MarketTerminalProps) {
  const chartWrapRef = useRef<HTMLDivElement>(null);
  const [chartInstance, setChartInstance] = useState<IChartApi | null>(null);
  const [candleSeriesInstance, setCandleSeriesInstance] = useState<ISeriesApi<'Candlestick'> | null>(null);

  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const areaSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const ema9SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema21SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ribbonRefs = useRef<Array<{ period: number; series: ISeriesApi<'Line'> }>>([]);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbUpperRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowerRef = useRef<ISeriesApi<'Line'> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const rsiPaneRef = useRef<IPaneApi<Time> | null>(null);
  const rsiSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdPaneRef = useRef<IPaneApi<Time> | null>(null);
  const macdHistRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const macdLineRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdSignalRef = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const oracleLineRef = useRef<IPriceLine | null>(null);

  // Per-coin auto-saved chart state (drawings, tf, style, indicators, planner)
  const [coinState, setCoinState] = useState<SavedCoinChartState>(() =>
    loadCoinChartState(coin, market?.maxLev || 50)
  );
  const hydratedCoinRef = useRef<string>(coin);

  useEffect(() => {
    const loaded = loadCoinChartState(coin, market?.maxLev || 50);
    hydratedCoinRef.current = coin;
    setCoinState(loaded);
    setActiveTool('cursor');
  }, [coin]);

  useEffect(() => {
    if (hydratedCoinRef.current !== coin) return;
    saveCoinChartState(coin, coinState);
  }, [coin, coinState]);

  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [magnet, setMagnet] = useLocal<boolean>('hs_tv_magnet', true);
  const [tvTheme, setTvTheme] = useLocal<'light' | 'dark'>('hs_tv_theme_v2', 'dark');
  const [priceScaleMode, setPriceScaleMode] = useLocal<'normal' | 'log' | 'percent'>('hs_tv_scale_mode', 'normal');
  const [showOracleLine, setShowOracleLine] = useLocal<boolean>('hs_tv_oracle_line', true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showSymbolModal, setShowSymbolModal] = useState(false);
  const [symbolQuery, setSymbolQuery] = useState('');
  const [symbolDexFilter, setSymbolDexFilter] = useState('ALL');
  const [showIndicatorsMenu, setShowIndicatorsMenu] = useState(false);
  const [showStyleMenu, setShowStyleMenu] = useState(false);
  const [mainPaneHeight, setMainPaneHeight] = useState<number>(440);
  const [legendExpanded, setLegendExpanded] = useState(true);
  const [activeRange, setActiveRange] = useState<string>('All');
  const [utcClock, setUtcClock] = useState<string>(getUtcClock);
  const [countdown, setCountdown] = useState<string>(() => getBarCountdown(900));
  const [candles, setCandles] = useState<ParsedCandle[]>([]);
  const [book, setBook] = useState<L2BookData | null>(null);
  const [trades, setTrades] = useState<TradeItem[]>([]);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [bookWsStatus, setBookWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [nSigFigs, setNSigFigs] = useLocal<number>('hs_book_sigfigs', 5);
  const [hoverOhlc, setHoverOhlc] = useState<{ o: number; h: number; l: number; c: number; v: number } | null>(null);
  const [chartLoading, setChartLoading] = useState(true);
  const [liveReversalAlert, setLiveReversalAlert] = useState<TrendReversalEvent | null>(null);
  const lastSeenRegimeRef = useRef<{ coinTf: string; regime: TrendRegime } | null>(null);

  const [showPlanner, setShowPlanner] = useLocal<boolean>('hs_show_planner', true);
  const [autoSetupEnabled, setAutoSetupEnabled] = useLocal<boolean>('hs_auto_setup_v1', true);
  const [equity, setEquity] = useLocal<number>('hs_plan_equity', 5000);
  const [riskPct, setRiskPct] = useLocal<number>('hs_plan_risk', 1);
  const [maxDrawdownRoePct, setMaxDrawdownRoePct] = useLocal<number>('hs_plan_max_dd_roe_v1', 10);
  const [targetRoePct, setTargetRoePct] = useLocal<number>('hs_plan_target_roe_v2', 20);
  const [journal, setJournal] = useLocal<JournalEntry[]>('hs_position_journal_v1', []);

  // Self-Hosted On-Chain AI State (Local Settings, Weights, Heuristic Rules, Trained L1 Models)
  const [aiLang, setAiLang] = useLocal<'id' | 'en'>('hs_ai_summary_lang', 'id');
  const [aiWeights, setAiWeights] = useLocal<CustomAiWeights>(
    'hs_custom_ai_weights_v1',
    DEFAULT_AI_WEIGHTS
  );
  const [localAiSettings, setLocalAiSettings] = useLocal<LocalAiSettings>(
    'hs_local_ai_settings_v1',
    DEFAULT_LOCAL_AI_SETTINGS
  );
  const [customAiRules, setCustomAiRules] = useLocal<CustomAiRule[]>(
    'hs_custom_ai_rules_v1',
    DEFAULT_CUSTOM_AI_RULES
  );
  const [trainedModels, setTrainedModels] = useLocal<Record<string, OnChainTrainedModel>>(
    'hs_trained_onchain_models_v1',
    {}
  );
  const [oracleReceipts, setOracleReceipts] = useLocal<OracleConsensusReceipt[]>(
    'hs_oracle_receipts_v1',
    []
  );
  const addOracleReceipt = (receipt: OracleConsensusReceipt) => {
    setOracleReceipts(prev => [receipt, ...prev.filter(item => item.id !== receipt.id)].slice(0, 50));
  };
  const [showLocalAiModal, setShowLocalAiModal] = useState(false);

  const tf = coinState.tf;
  const chartStyle = coinState.chartStyle || 'candles';
  const drawingsHidden = Boolean(coinState.drawingsHidden);
  const drawingsLocked = Boolean(coinState.drawingsLocked);
  const overlays = coinState.overlays;
  const drawings = coinState.drawings;
  const planner = coinState.planner;

  const activeTf = useMemo(() => TIMEFRAMES.find(t => t.id === tf) || TIMEFRAMES[2], [tf]);
  const isLightTv = tvTheme === 'light';
  const baseChartHeight = isFullscreen ? 560 : 450;
  const totalChartHeight = baseChartHeight + (overlays.rsi ? 115 : 0) + (overlays.macd ? 115 : 0);

  // Live UTC Clock & Bar Countdown Timer
  useEffect(() => {
    setCountdown(getBarCountdown(activeTf.sec));
    const id = window.setInterval(() => {
      setUtcClock(getUtcClock());
      setCountdown(getBarCountdown(activeTf.sec));
    }, 1000);
    return () => clearInterval(id);
  }, [activeTf.sec]);

  // TradingView Keyboard Shortcuts (Esc to cancel tool/modals, Ctrl+Z to undo drawing)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape') {
        setShowSymbolModal(false);
        setShowIndicatorsMenu(false);
        setShowStyleMenu(false);
        if (activeTool !== 'cursor') setActiveTool('cursor');
        else if (isFullscreen) setIsFullscreen(false);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !inInput) {
        e.preventDefault();
        setCoinState(prev => ({ ...prev, drawings: prev.drawings.slice(0, -1) }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, isFullscreen]);

  // Clear active reversal toast when switching coin or timeframe
  useEffect(() => {
    setLiveReversalAlert(null);
    lastSeenRegimeRef.current = null;
  }, [coin, tf]);

  // 1. Initialize TradingView Lightweight Chart & Indicator Series
  useEffect(() => {
    const container = chartWrapRef.current;
    if (!container) return;

    setChartLoading(true);
    setHoverOhlc(null);

    const initHeight = baseChartHeight + (overlays.rsi ? 115 : 0) + (overlays.macd ? 115 : 0);
    const chart = createChart(container, {
      width: container.clientWidth,
      height: initHeight,
      layout: {
        background: { type: ColorType.Solid, color: isLightTv ? '#ffffff' : '#0b0f17' },
        textColor: '#787b86',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isLightTv ? '#f0f3fa' : '#1e222d' },
        horzLines: { color: isLightTv ? '#f0f3fa' : '#1e222d' },
      },
      crosshair: {
        mode: 0,
        vertLine: {
          color: isLightTv ? 'rgba(19, 23, 34, 0.25)' : 'rgba(148,163,184,0.35)',
          labelBackgroundColor: isLightTv ? '#131722' : '#2a2e39',
        },
        horzLine: {
          color: isLightTv ? 'rgba(19, 23, 34, 0.25)' : 'rgba(148,163,184,0.35)',
          labelBackgroundColor: isLightTv ? '#131722' : '#2a2e39',
        },
      },
      rightPriceScale: {
        borderColor: isLightTv ? '#e0e3eb' : '#2a2e39',
        scaleMargins: { top: 0.16, bottom: 0.22 },
      },
      timeScale: {
        timeVisible: true,
        secondsVisible: activeTf.sec <= 300,
        borderColor: isLightTv ? '#e0e3eb' : '#2a2e39',
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#089981',
      downColor: '#f23645',
      borderVisible: false,
      wickUpColor: '#089981',
      wickDownColor: '#f23645',
    });

    const areaSeries = chart.addSeries(AreaSeries, {
      lineColor: '#2962ff',
      lineWidth: 2,
      topColor: 'rgba(41, 98, 255, 0.28)',
      bottomColor: 'rgba(41, 98, 255, 0.0)',
      visible: false,
      priceLineVisible: true,
      lastValueVisible: true,
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });

    const ema9Series = chart.addSeries(LineSeries, {
      color: '#2962ff',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const ema21Series = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const ribbonSpecs = [
      { period: 8, color: '#34d399' },
      { period: 13, color: '#22d3ee' },
      { period: 21, color: '#38bdf8' },
      { period: 34, color: '#818cf8' },
      { period: 55, color: '#f59e0b' },
      { period: 89, color: '#fb7185' },
    ];
    const ribbonSeriesList = ribbonSpecs.map(spec => ({
      period: spec.period,
      series: chart.addSeries(LineSeries, {
        color: spec.color,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      }),
    }));

    const vwapSeries = chart.addSeries(LineSeries, {
      color: '#c084fc',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const bbUpper = chart.addSeries(LineSeries, {
      color: 'rgba(120, 123, 134, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const bbLower = chart.addSeries(LineSeries, {
      color: 'rgba(120, 123, 134, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const mainPane = chart.panes()[0];
    mainPane?.setStretchFactor(1000);

    // Sub-Pane 1: RSI(14)
    const rsiPane = chart.addPane(true);
    rsiPane.setStretchFactor(260);
    rsiPane.setVisible(overlays.rsi);
    const rsiSeries = rsiPane.addSeries(LineSeries, {
      color: '#a855f7',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: 'RSI(14)',
    });
    rsiSeries.createPriceLine({
      price: 70,
      color: 'rgba(242, 54, 69, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: '70',
    });
    rsiSeries.createPriceLine({
      price: 30,
      color: 'rgba(8, 153, 129, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: '30',
    });

    // Sub-Pane 2: MACD(12, 26, 9)
    const macdPane = chart.addPane(true);
    macdPane.setStretchFactor(260);
    macdPane.setVisible(overlays.macd);
    const macdHist = macdPane.addSeries(HistogramSeries, {
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const macdLine = macdPane.addSeries(LineSeries, {
      color: '#38bdf8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: true,
      title: 'MACD',
    });
    const macdSignal = macdPane.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    candleSeriesRef.current = candleSeries;
    areaSeriesRef.current = areaSeries;
    markersPluginRef.current = markersPlugin;
    volSeriesRef.current = volSeries;
    ema9SeriesRef.current = ema9Series;
    ema21SeriesRef.current = ema21Series;
    ribbonRefs.current = ribbonSeriesList;
    vwapSeriesRef.current = vwapSeries;
    bbUpperRef.current = bbUpper;
    bbLowerRef.current = bbLower;
    rsiPaneRef.current = rsiPane;
    rsiSeriesRef.current = rsiSeries;
    macdPaneRef.current = macdPane;
    macdHistRef.current = macdHist;
    macdLineRef.current = macdLine;
    macdSignalRef.current = macdSignal;
    priceLinesRef.current = [];
    oracleLineRef.current = null;
    setChartInstance(chart);
    setCandleSeriesInstance(candleSeries);
    requestAnimationFrame(() => {
      try {
        setMainPaneHeight(chart.paneSize(0).height || 430);
      } catch {
        setMainPaneHeight(430);
      }
    });

    let active = true;
    getCandles(coin, activeTf.id, activeTf.days)
      .then(list => {
        if (!active) return;
        const parsed = parseCandles(list);
        setCandles(parsed);
        if (parsed.length) {
          const last = parsed[parsed.length - 1];
          setHoverOhlc({ o: last.open, h: last.high, l: last.low, c: last.close, v: last.volume });
        }
        setChartLoading(false);
        requestAnimationFrame(() => {
          chart.timeScale().fitContent();
          try {
            setMainPaneHeight(chart.paneSize(0).height || 430);
          } catch {
            // ignore
          }
        });
      })
      .catch(() => {
        if (active) setChartLoading(false);
      });

    chart.subscribeCrosshairMove(param => {
      const point = param.seriesData.get(candleSeries) as
        | { open?: number; high?: number; low?: number; close?: number }
        | undefined;
      const areaPoint = param.seriesData.get(areaSeries) as { value?: number } | undefined;
      const vPoint = param.seriesData.get(volSeries) as { value?: number } | undefined;
      if (
        point &&
        point.open !== undefined &&
        point.high !== undefined &&
        point.low !== undefined &&
        point.close !== undefined
      ) {
        setHoverOhlc({
          o: point.open,
          h: point.high,
          l: point.low,
          c: point.close,
          v: vPoint?.value ?? 0,
        });
      } else if (areaPoint && areaPoint.value !== undefined) {
        setHoverOhlc(prev =>
          prev
            ? { ...prev, c: areaPoint.value!, v: vPoint?.value ?? prev.v }
            : { o: areaPoint.value!, h: areaPoint.value!, l: areaPoint.value!, c: areaPoint.value!, v: vPoint?.value ?? 0 }
        );
      }
    });

    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 0) {
          chart.applyOptions({ width: w });
          try {
            const nextH = chart.paneSize(0).height || 430;
            setMainPaneHeight(prev => (prev === nextH ? prev : nextH));
          } catch {
            // ignore
          }
        }
      }
    });
    ro.observe(container);

    return () => {
      active = false;
      candleSeriesRef.current = null;
      areaSeriesRef.current = null;
      markersPluginRef.current = null;
      volSeriesRef.current = null;
      ema9SeriesRef.current = null;
      ema21SeriesRef.current = null;
      ribbonRefs.current = [];
      vwapSeriesRef.current = null;
      bbUpperRef.current = null;
      bbLowerRef.current = null;
      rsiPaneRef.current = null;
      rsiSeriesRef.current = null;
      macdPaneRef.current = null;
      macdHistRef.current = null;
      macdLineRef.current = null;
      macdSignalRef.current = null;
      priceLinesRef.current = [];
      oracleLineRef.current = null;
      setChartInstance(null);
      setCandleSeriesInstance(null);
      ro.disconnect();
      chart.remove();
    };
  }, [coin, activeTf.id, activeTf.days]);

  // 1b. Update TradingView Light/Dark theme + Price Scale Mode (Normal / Log / %)
  useEffect(() => {
    if (!chartInstance) return;
    const mode =
      priceScaleMode === 'log'
        ? PriceScaleMode.Logarithmic
        : priceScaleMode === 'percent'
        ? PriceScaleMode.Percentage
        : PriceScaleMode.Normal;

    chartInstance.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: isLightTv ? '#ffffff' : '#0b0f17' },
        textColor: '#787b86',
      },
      grid: {
        vertLines: { color: isLightTv ? '#f0f3fa' : '#1e222d' },
        horzLines: { color: isLightTv ? '#f0f3fa' : '#1e222d' },
      },
      crosshair: {
        vertLine: {
          color: isLightTv ? 'rgba(19, 23, 34, 0.25)' : 'rgba(148,163,184,0.35)',
          labelBackgroundColor: isLightTv ? '#131722' : '#2a2e39',
        },
        horzLine: {
          color: isLightTv ? 'rgba(19, 23, 34, 0.25)' : 'rgba(148,163,184,0.35)',
          labelBackgroundColor: isLightTv ? '#131722' : '#2a2e39',
        },
      },
      rightPriceScale: {
        mode,
        borderColor: isLightTv ? '#e0e3eb' : '#2a2e39',
      },
      timeScale: { borderColor: isLightTv ? '#e0e3eb' : '#2a2e39' },
    });
  }, [chartInstance, isLightTv, priceScaleMode]);

  // 1c. Toggle RSI & MACD pane visibility and sync chart height + Pane 0 overlay height
  useEffect(() => {
    if (!chartInstance) return;
    rsiPaneRef.current?.setVisible(overlays.rsi);
    macdPaneRef.current?.setVisible(overlays.macd);
    chartInstance.applyOptions({ height: totalChartHeight });
    requestAnimationFrame(() => {
      try {
        const nextH = chartInstance.paneSize(0).height || 430;
        setMainPaneHeight(prev => (prev === nextH ? prev : nextH));
      } catch {
        // ignore
      }
    });
  }, [chartInstance, overlays.rsi, overlays.macd, totalChartHeight]);

  // 1d. Sync Hyperliquid Oracle Price Line on the chart
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    if (oracleLineRef.current) {
      series.removePriceLine(oracleLineRef.current);
      oracleLineRef.current = null;
    }
    if (!showOracleLine || !market?.oraclePx) return;
    oracleLineRef.current = series.createPriceLine({
      price: market.oraclePx,
      color: '#f59e0b',
      lineWidth: 1,
      lineStyle: LineStyle.SparseDotted,
      axisLabelVisible: true,
      title: 'Oracle',
    });
  }, [showOracleLine, market?.oraclePx, candles.length]);

  // 2. Sync candles, Chart Style (Candles/Hollow/Heikin/Line/Area), technical overlays, and markers
  useEffect(() => {
    if (!candleSeriesRef.current || !candles.length) return;

    const isLineOrArea = chartStyle === 'line' || chartStyle === 'area';
    const isHollow = chartStyle === 'hollow';
    const displayCandles = chartStyle === 'heikin' ? computeHeikinAshi(candles) : candles;

    candleSeriesRef.current.applyOptions({
      visible: !isLineOrArea,
      upColor: isHollow ? (isLightTv ? '#ffffff' : '#0b0f17') : '#089981',
      downColor: '#f23645',
      borderVisible: isHollow,
      borderUpColor: '#089981',
      borderDownColor: '#f23645',
      wickUpColor: '#089981',
      wickDownColor: '#f23645',
    });

    areaSeriesRef.current?.applyOptions({
      visible: isLineOrArea,
      lineColor: '#2962ff',
      topColor: chartStyle === 'area' ? 'rgba(41, 98, 255, 0.28)' : 'rgba(41, 98, 255, 0)',
      bottomColor: 'rgba(41, 98, 255, 0)',
    });

    candleSeriesRef.current.setData(
      displayCandles.map(c => ({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    areaSeriesRef.current?.setData(
      isLineOrArea ? candles.map(c => ({ time: c.time, value: c.close })) : []
    );

    volSeriesRef.current?.setData(
      overlays.vol
        ? candles.map(c => ({
            time: c.time,
            value: c.volume,
            color:
              c.close >= c.open
                ? isLightTv
                  ? 'rgba(8, 153, 129, 0.45)'
                  : 'rgba(8, 153, 129, 0.4)'
                : isLightTv
                ? 'rgba(242, 54, 69, 0.45)'
                : 'rgba(242, 54, 69, 0.4)',
          }))
        : []
    );

    ema9SeriesRef.current?.setData(overlays.ema ? computeEMA(candles, 20) : []);
    ema21SeriesRef.current?.setData(overlays.ema ? computeEMA(candles, 50) : []);
    for (const item of ribbonRefs.current) {
      item.series.setData(overlays.ribbon ? computeEMA(candles, item.period) : []);
    }
    vwapSeriesRef.current?.setData(overlays.vwap ? computeSessionVWAP(candles) : []);

    const bb = overlays.bb ? computeBollingerBands(candles, 20, 2) : { upper: [], lower: [] };
    bbUpperRef.current?.setData(bb.upper);
    bbLowerRef.current?.setData(bb.lower);

    rsiSeriesRef.current?.setData(overlays.rsi ? computeRSISeries(candles, 14) : []);
    const macd = overlays.macd
      ? computeMACD(candles, 12, 26, 9)
      : { macdLine: [], signalLine: [], histogram: [] };
    macdHistRef.current?.setData(macd.histogram);
    macdLineRef.current?.setData(macd.macdLine);
    macdSignalRef.current?.setData(macd.signalLine);

    const timeline = computeTrendTimeline(candles);
    const qualified = computeTrendAnalysis(candles, market, timeline);
    markersPluginRef.current?.setMarkers(overlays.signals && !isLineOrArea ? timeline.markers : []);

    const key = `${coin}:${tf}`;
    const prev = lastSeenRegimeRef.current;
    const curRegime: TrendRegime = qualified.qualifiedSide
      ? qualified.qualifiedSide === 'LONG'
        ? 'UPTREND'
        : 'DOWNTREND'
      : 'NEUTRAL';

    if (prev && prev.coinTf === key) {
      if (prev.regime !== curRegime && qualified.qualifiedSide) {
        setLiveReversalAlert({
          time: candles[candles.length - 1].time,
          timeMs: candles[candles.length - 1].rawTimeMs,
          barIndex: candles.length - 1,
          price: candles[candles.length - 1].close,
          direction: qualified.qualifiedSide,
        });
      } else if (curRegime === 'NEUTRAL') {
        setLiveReversalAlert(prevAlert => (prevAlert === null ? prevAlert : null));
      }
    } else if (qualified.qualifiedSide && timeline.lastReversal && timeline.barsSinceReversal <= 1) {
      const nextRev = timeline.lastReversal;
      setLiveReversalAlert(prevAlert =>
        prevAlert && prevAlert.timeMs === nextRev.timeMs && prevAlert.direction === nextRev.direction
          ? prevAlert
          : nextRev
      );
    }
    lastSeenRegimeRef.current = { coinTf: key, regime: curRegime };
  }, [candles, overlays, chartStyle, coin, tf, market, isLightTv]);

  // 3a. Real-time Hyperliquid l2Book snapshot + WebSocket stream with native nSigFigs grouping
  useEffect(() => {
    let active = true;
    setBook(null);

    getBook(coin, nSigFigs)
      .then(b => {
        if (active && b) setBook(b);
      })
      .catch(() => {});

    const disconnectBook = connectHyperliquidWS(
      [{ type: 'l2Book', coin, nSigFigs }],
      (channel, data) => {
        if (!active) return;
        if (channel === 'l2Book' && data?.coin === coin) {
          setBook(data as L2BookData);
        }
      },
      setBookWsStatus
    );

    return () => {
      active = false;
      disconnectBook();
    };
  }, [coin, nSigFigs]);

  // 3b. Bootstrap recent trades + stream live WebSocket trades & candle ticks
  useEffect(() => {
    let active = true;
    setTrades([]);

    getRecentTrades(coin)
      .then(t => {
        if (active && Array.isArray(t)) {
          setTrades([...t].sort((a, b) => b.time - a.time).slice(0, 60));
        }
      })
      .catch(() => {});

    const disconnect = connectHyperliquidWS(
      [
        { type: 'trades', coin },
        { type: 'candle', coin, interval: activeTf.id },
      ],
      (channel, data) => {
        if (!active) return;
        if (channel === 'trades' && Array.isArray(data)) {
          const relevant = data.filter((item: TradeItem) => item.coin === coin);
          if (relevant.length) {
            setTrades(prev => {
              const merged = [...relevant.reverse(), ...prev];
              const seen = new Set<number>();
              const deduped: TradeItem[] = [];
              for (const tr of merged) {
                if (!seen.has(tr.tid)) {
                  seen.add(tr.tid);
                  deduped.push(tr);
                }
                if (deduped.length >= 60) break;
              }
              return deduped;
            });
          }
        } else if (channel === 'candle' && data?.s === coin && data?.i === activeTf.id) {
          const sec = Math.floor(data.t / 1000);
          const nextBar: ParsedCandle = {
            time: sec as Time,
            rawTimeMs: data.t,
            open: +data.o,
            high: +data.h,
            low: +data.l,
            close: +data.c,
            volume: +(data.v || 0),
          };
          setCandles(prev => {
            if (!prev.length) return [nextBar];
            const last = prev[prev.length - 1];
            if ((last.time as number) === sec) {
              const copy = [...prev];
              copy[copy.length - 1] = nextBar;
              return copy;
            }
            if (sec > (last.time as number)) {
              return [...prev, nextBar];
            }
            return prev;
          });
        }
      },
      setWsStatus
    );

    return () => {
      active = false;
      disconnect();
    };
  }, [coin, activeTf.id]);

  // Derived technical signals & orderflow & Quantitative Auto-Setup
  const tech = useMemo(() => {
    const ema20 = computeEMA(candles, 20);
    const ema50 = computeEMA(candles, 50);
    const vwap = computeSessionVWAP(candles);
    const rsi = computeRSI(candles, 14);
    const macd = computeMACD(candles, 12, 26, 9);
    const atrInfo = computeATR(candles, 14);
    const adxInfo = computeADX(candles, 14);
    const swings = computeSwingLevels(candles, 24);
    const lastClose = candles.length ? candles[candles.length - 1].close : market?.px || 0;
    const lastEma20 = ema20.length ? ema20[ema20.length - 1].value : null;
    const lastEma50 = ema50.length ? ema50[ema50.length - 1].value : null;
    const lastVwap = vwap.length ? vwap[vwap.length - 1].value : null;
    const lastMacd = macd.macdLine.length ? macd.macdLine[macd.macdLine.length - 1].value : null;
    const lastMacdSignal = macd.signalLine.length ? macd.signalLine[macd.signalLine.length - 1].value : null;
    const lastMacdHist = macd.histogram.length ? macd.histogram[macd.histogram.length - 1].value : null;

    return {
      rsi,
      adx: adxInfo?.adx ?? null,
      atr: atrInfo?.atr ?? null,
      atrPct: atrInfo?.atrPct ?? null,
      swingHigh: swings?.swingHigh ?? null,
      swingLow: swings?.swingLow ?? null,
      lastClose,
      lastEma20,
      lastEma50,
      lastVwap,
      lastMacd,
      lastMacdSignal,
      lastMacdHist,
    };
  }, [candles, market?.px]);

  const orderflow = useMemo(() => computeOrderflow(book, trades), [book, trades]);
  const timeline = useMemo(() => computeTrendTimeline(candles), [candles]);
  const analysis = useMemo(
    () => computeTrendAnalysis(candles, market, timeline),
    [candles, market, timeline]
  );
  const rsiDivergence = useMemo(() => detectRsiDivergences(candles, 14, 32), [candles]);

  const autoPlan = useMemo(
    () =>
      computeAutoTradeSetup({
        candles,
        market,
        timeline,
        analysis,
        book,
        trades,
        equity,
        riskPct,
        minRoePct: targetRoePct,
        maxDrawdownRoePct,
      }),
    [candles, market, timeline, analysis, book, trades, equity, riskPct, targetRoePct, maxDrawdownRoePct]
  );

  const bids = book?.levels?.[0] || [];
  const asks = book?.levels?.[1] || [];
  const bestBid = bids[0] ? +bids[0].px : null;
  const bestAsk = asks[0] ? +asks[0].px : null;
  const midPrice = bestBid && bestAsk ? (bestBid + bestAsk) / 2 : market?.px || tech.lastClose || 0;
  const spreadAbs = bestBid && bestAsk ? bestAsk - bestBid : 0;
  const spreadBps = midPrice > 0 && spreadAbs > 0 ? (spreadAbs / midPrice) * 10000 : 0;

  const fmtClean = (n: number) => n.toPrecision(6).replace(/\.?0+$/, '');

  const autoStatus = autoPlan.status;
  const autoSide = autoPlan.side;
  const autoEntryStr =
    Number.isFinite(autoPlan.entryPrice) && autoPlan.entryPrice > 0
      ? fmtClean(autoPlan.entryPrice)
      : '';
  const autoSlStr =
    Number.isFinite(autoPlan.slPrice) && autoPlan.slPrice > 0 ? fmtClean(autoPlan.slPrice) : '';
  const autoTpStr =
    Number.isFinite(autoPlan.tpPrice) && autoPlan.tpPrice > 0 ? fmtClean(autoPlan.tpPrice) : '';
  const autoLev = Number.isFinite(autoPlan.recommendedLev) ? autoPlan.recommendedLev : 1;

  // Auto-sync computed Long/Short setup into planner when Auto-Setup is ON and market is NOT sideways
  useEffect(() => {
    if (!autoSetupEnabled || autoStatus !== 'ACTIVE' || !autoSide) return;
    if (!autoEntryStr || !autoSlStr || !autoTpStr) return;
    const nextSide: 'long' | 'short' = autoSide === 'LONG' ? 'long' : 'short';

    setCoinState(prev => {
      if (
        prev.planner.side === nextSide &&
        prev.planner.entry === autoEntryStr &&
        prev.planner.sl === autoSlStr &&
        prev.planner.tp === autoTpStr &&
        prev.planner.leverage === autoLev
      ) {
        return prev;
      }
      return {
        ...prev,
        planner: {
          side: nextSide,
          entry: autoEntryStr,
          sl: autoSlStr,
          tp: autoTpStr,
          leverage: autoLev,
        },
      };
    });
  }, [autoSetupEnabled, coin, autoStatus, autoSide, autoEntryStr, autoSlStr, autoTpStr, autoLev]);

  const side = planner.side;
  const leverage = planner.leverage;
  const liveEntry = planner.entry !== '' ? +planner.entry : midPrice;
  const defaultSl = useMemo(() => {
    if (!liveEntry) return 0;
    const dist = tech.atr ? tech.atr * 1.5 : liveEntry * 0.01;
    return side === 'long' ? Math.max(0.00001, liveEntry - dist) : liveEntry + dist;
  }, [liveEntry, tech.atr, side]);

  const slPx = planner.sl !== '' ? +planner.sl : defaultSl;
  const riskDist = Math.abs(liveEntry - slPx);
  const defaultTp = useMemo(() => {
    if (!liveEntry || !riskDist) return 0;
    return side === 'long' ? liveEntry + riskDist * 2.5 : Math.max(0.00001, liveEntry - riskDist * 2.5);
  }, [liveEntry, riskDist, side]);
  const tpPx = planner.tp !== '' ? +planner.tp : defaultTp;

  const plan = useMemo(() => {
    const maxLevAllowed = market?.maxLev || 50;
    const maxRiskUsd = Math.max(0, equity * (riskPct / 100));
    const slPct = liveEntry > 0 ? (riskDist / liveEntry) * 100 : 0;
    const rewardDist = side === 'long' ? tpPx - liveEntry : liveEntry - tpPx;
    const tpPct = liveEntry > 0 && rewardDist > 0 ? (rewardDist / liveEntry) * 100 : 0;
    const rr = riskDist > 0 && rewardDist > 0 ? rewardDist / riskDist : 0;
    const rawSizeTokens = riskDist > 0 ? maxRiskUsd / riskDist : 0;
    const rawNotionalUsd = rawSizeTokens * liveEntry;
    const rawMarginUsd = leverage > 0 ? rawNotionalUsd / leverage : rawNotionalUsd;

    // Exact leverage & margin required to hit the target minimum ROE (e.g., 25%+)
    const rawMinLevForTarget = tpPct > 0 ? targetRoePct / tpPct : 1;
    const requiredLevForTarget = Math.max(1, Math.ceil(rawMinLevForTarget));
    const clampedRequiredLev = Math.min(maxLevAllowed, requiredLevForTarget);
    const achievableWithMaxLev = tpPct * maxLevAllowed >= targetRoePct;
    const targetMarginUsd = requiredLevForTarget > 0 ? rawNotionalUsd / clampedRequiredLev : rawNotionalUsd;

    // Hyperliquid base taker fee ~0.045% per side (0.09% round trip)
    const roundTripFeeUsd = rawNotionalUsd * 0.0009;
    const grossProfitUsd = rawSizeTokens * Math.max(0, rewardDist);
    const netProfitUsd = grossProfitUsd - roundTripFeeUsd;
    const roePct = tpPct * leverage;
    const netRoePct = rawMarginUsd > 0 ? (netProfitUsd / rawMarginUsd) * 100 : 0;
    const riskRoePct = slPct * leverage;
    const exceedsMaxDrawdown = riskRoePct > maxDrawdownRoePct + 0.05;
    const marginEquityPct = equity > 0 ? (rawMarginUsd / equity) * 100 : 0;
    const estLiq =
      liveEntry > 0 && leverage > 0
        ? side === 'long'
          ? liveEntry * (1 - 0.9 / leverage)
          : liveEntry * (1 + 0.9 / leverage)
        : 0;
    const slSafeBeforeLiq =
      estLiq > 0 && slPx > 0 ? (side === 'long' ? slPx > estLiq : slPx < estLiq) : true;
    const marginExceedsEquity = rawMarginUsd > equity && equity > 0;

    return {
      maxLevAllowed,
      maxRiskUsd,
      slPct,
      tpPct,
      roePct,
      netRoePct,
      riskRoePct,
      exceedsMaxDrawdown,
      rr,
      sizeTokens: rawSizeTokens,
      notionalUsd: rawNotionalUsd,
      marginUsd: rawMarginUsd,
      marginEquityPct,
      targetProfitUsd: grossProfitUsd,
      netProfitUsd,
      roundTripFeeUsd,
      rawMinLevForTarget,
      requiredLevForTarget,
      clampedRequiredLev,
      achievableWithMaxLev,
      targetMarginUsd,
      estLiq,
      slSafeBeforeLiq,
      marginExceedsEquity,
      targetMet: roePct >= targetRoePct && tpPct > 0,
    };
  }, [equity, riskPct, liveEntry, riskDist, tpPx, slPx, side, leverage, targetRoePct, maxDrawdownRoePct, market?.maxLev]);

  const isAutoSidewaysHold = autoSetupEnabled && autoPlan.status === 'SIDEWAYS';

  const globalSentiment = useMemo(() => computeGlobalMarketSentiment(markets), [markets]);
  const liveAiScoreSummary = useMemo(
    () =>
      synthesizeCustomAiAnalysis({
        coin,
        tf,
        midPrice,
        market,
        markets,
        globalSentiment,
        analysis,
        autoPlan,
        orderflow,
        book,
        rsi: tech.rsi,
        macdHist: tech.lastMacdHist,
        ema20Value: tech.lastEma20,
        divergence: rsiDivergence.latest,
        whaleSummary,
        weights: aiWeights,
        localSettings: localAiSettings,
        customRules: customAiRules,
        candles,
        trainedModel: trainedModels[`${coin}:${tf}`] || null,
        targetRoePct,
        planNetRoePct: plan.netRoePct,
        planRr: plan.rr,
        planLev: leverage,
        slSafeBeforeLiq: plan.slSafeBeforeLiq,
      }),
    [
      coin,
      tf,
      midPrice,
      market,
      markets,
      globalSentiment,
      analysis,
      autoPlan,
      orderflow,
      book,
      tech.rsi,
      tech.lastMacdHist,
      tech.lastEma20,
      rsiDivergence.latest,
      whaleSummary,
      aiWeights,
      localAiSettings,
      customAiRules,
      candles,
      trainedModels,
      targetRoePct,
      plan.netRoePct,
      plan.rr,
      leverage,
      plan.slSafeBeforeLiq,
    ]
  );

  // 4. Plot Entry, SL, and TP lines onto Candlestick Chart
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;

    for (const line of priceLinesRef.current) {
      series.removePriceLine(line);
    }
    priceLinesRef.current = [];

    if (!showPlanner || isAutoSidewaysHold || !liveEntry || !slPx || !tpPx) return;

    priceLinesRef.current = [
      series.createPriceLine({
        price: liveEntry,
        color: '#38bdf8',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: autoSetupEnabled ? `AUTO ${side.toUpperCase()}` : 'Entry',
      }),
      series.createPriceLine({
        price: slPx,
        color: '#fb7185',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'SL',
      }),
      series.createPriceLine({
        price: tpPx,
        color: '#34d399',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `TP +${plan.roePct.toFixed(0)}%`,
      }),
    ];
  }, [showPlanner, isAutoSidewaysHold, autoSetupEnabled, side, liveEntry, slPx, tpPx, plan.roePct, candles.length]);

  const updatePlanner = (patch: Partial<SavedCoinChartState['planner']>, manualOverride = true) => {
    if (manualOverride && autoSetupEnabled) {
      setAutoSetupEnabled(false);
    }
    setCoinState(prev => ({
      ...prev,
      planner: { ...prev.planner, ...patch },
    }));
  };

  const syncAutoPlanToPlanner = () => {
    if (autoPlan.status !== 'ACTIVE' || !autoPlan.side) return;
    setShowPlanner(true);
    setAutoSetupEnabled(true);
    setCoinState(prev => ({
      ...prev,
      planner: {
        side: autoPlan.side === 'LONG' ? 'long' : 'short',
        entry: fmtClean(autoPlan.entryPrice),
        sl: fmtClean(autoPlan.slPrice),
        tp: fmtClean(autoPlan.tpPrice),
        leverage: autoPlan.recommendedLev,
      },
    }));
  };

  const applySlPreset = (mode: 'atr1' | 'atr15' | 'swing') => {
    if (!liveEntry) return;
    let nextSl = liveEntry * (side === 'long' ? 0.99 : 1.01);
    if (mode === 'atr1' && tech.atr) {
      nextSl = side === 'long' ? liveEntry - tech.atr : liveEntry + tech.atr;
    } else if (mode === 'atr15' && tech.atr) {
      nextSl = side === 'long' ? liveEntry - tech.atr * 1.5 : liveEntry + tech.atr * 1.5;
    } else if (mode === 'swing' && tech.swingLow && tech.swingHigh) {
      nextSl = side === 'long' ? tech.swingLow : tech.swingHigh;
    }
    const d = Math.abs(liveEntry - nextSl);
    const nextTp = side === 'long' ? liveEntry + d * 2.5 : Math.max(0.00001, liveEntry - d * 2.5);
    updatePlanner({
      entry: fmtClean(liveEntry),
      sl: fmtClean(Math.max(0.00001, nextSl)),
      tp: fmtClean(nextTp),
    });
  };

  const applyTpPreset = (mult: number) => {
    if (!liveEntry || !riskDist) return;
    const nextTp = side === 'long' ? liveEntry + riskDist * mult : Math.max(0.00001, liveEntry - riskDist * mult);
    updatePlanner({
      tp: fmtClean(nextTp),
    });
  };

  const applyMin25RoePreset = () => {
    if (!liveEntry || !leverage) return;
    const moveRatio = (targetRoePct / 100) / leverage;
    const targetDist = liveEntry * moveRatio;
    const nextTp =
      side === 'long' ? liveEntry + targetDist : Math.max(0.00001, liveEntry - targetDist);
    updatePlanner({
      tp: fmtClean(nextTp),
    });
  };

  const applyDrawdownTpPreset = () => {
    if (!liveEntry || !leverage) return;
    const slMoveRatio = (maxDrawdownRoePct / 100) / leverage;
    const tpMoveRatio = (targetRoePct / 100) / leverage;
    const nextSl =
      side === 'long'
        ? Math.max(0.00001, liveEntry * (1 - slMoveRatio))
        : liveEntry * (1 + slMoveRatio);
    const nextTp =
      side === 'long'
        ? liveEntry * (1 + tpMoveRatio)
        : Math.max(0.00001, liveEntry * (1 - tpMoveRatio));
    updatePlanner({
      entry: fmtClean(liveEntry),
      sl: fmtClean(nextSl),
      tp: fmtClean(nextTp),
    });
  };

  const logCurrentSetupToJournal = () => {
    if (!liveEntry || !slPx || !tpPx) return;
    const entry: JournalEntry = {
      id: `j-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      coin,
      dexLabel: market?.dexLabel || 'Core',
      side: side === 'long' ? 'LONG' : 'SHORT',
      mode: autoSetupEnabled ? 'AUTO_QUANT' : 'MANUAL',
      status: 'PLANNED',
      equityUsd: equity,
      riskPct,
      riskUsd: plan.maxRiskUsd,
      leverage,
      minLevForTarget: plan.clampedRequiredLev,
      targetRoePct,
      entryPx: liveEntry,
      slPx,
      tpPx,
      sizeTokens: plan.sizeTokens,
      notionalUsd: plan.notionalUsd,
      marginUsd: plan.marginUsd,
      estLiqPx: plan.estLiq,
      rr: plan.rr,
      projectedRoePct: plan.netRoePct,
      estNetProfitUsd: plan.netProfitUsd,
      realizedPnlUsd: null,
      note: `${tf} ${autoSetupEnabled ? 'Quant Setup' : 'Manual Setup'}`,
    };
    setJournal(prev => [entry, ...prev].slice(0, 200));
  };

  const addDrawing = (d: ChartDrawing) => {
    setCoinState(prev => ({ ...prev, drawings: [...prev.drawings, d] }));
  };

  const deleteDrawing = (id: string) => {
    setCoinState(prev => ({ ...prev, drawings: prev.drawings.filter(item => item.id !== id) }));
  };

  const undoDrawing = () => {
    setCoinState(prev => ({ ...prev, drawings: prev.drawings.slice(0, -1) }));
  };

  const clearDrawings = () => {
    setCoinState(prev => ({ ...prev, drawings: [] }));
  };

  const takeChartSnapshot = () => {
    if (!chartInstance) return;
    try {
      const canvas = chartInstance.takeScreenshot();
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${coin.replace(':', '_')}_${tf}_hyperliquid.png`;
      a.click();
    } catch {
      // ignore canvas errors
    }
  };

  const symbolDexTabs = useMemo(() => {
    const set = new Set<string>();
    for (const m of markets) set.add(m.dex);
    return ['ALL', ...Array.from(set)];
  }, [markets]);

  const filteredSymbols = useMemo(() => {
    const q = symbolQuery.trim().toLowerCase();
    return markets
      .filter(m => {
        if (symbolDexFilter !== 'ALL' && m.dex !== symbolDexFilter) return false;
        if (q && !m.coin.toLowerCase().includes(q) && !m.dexLabel.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.vol - a.vol)
      .slice(0, 80);
  }, [markets, symbolDexFilter, symbolQuery]);

  const activeIndicatorCount = Object.values(overlays).filter(Boolean).length;

  return (
    <section
      className={`surface overflow-hidden min-w-0 w-full ${
        isFullscreen
          ? 'fixed inset-2 z-50 flex flex-col bg-[#07090d] shadow-2xl border-white/15 overflow-y-auto'
          : ''
      }`}
    >
      {/* Market Microstructure Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-2.5 border-b border-white/[0.08]">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-white tracking-tight">{coin}-PERP</h2>
              {market?.isNew && (
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 border border-amber-400/50">
                  NEW
                </span>
              )}
              <span className="text-xs text-slate-400">
                {market?.dexLabel || (coin.includes(':') ? coin.split(':')[0].toUpperCase() : 'Core Perps')}
              </span>
              {market && (
                <>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="text-xs text-slate-400 tabular">{market.maxLev}x max</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    wsStatus === 'live' ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span>{wsStatus === 'live' ? 'Hyperliquid WS Live' : wsStatus === 'connecting' ? 'Connecting stream' : 'Reconnecting'}</span>
              </span>
              {market && (
                <>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="tabular text-slate-300">Next bar {countdown}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pl-0 sm:pl-4 sm:border-l border-white/[0.08]">
            <div>
              <div className="text-[11px] text-slate-400">Live Mid / Mark</div>
              <div className="text-sm font-semibold tabular text-white">
                {midPrice ? fmtPx(midPrice) : market ? fmtPx(market.px) : '—'}
              </div>
            </div>
            {market && (
              <>
                <div>
                  <div className="text-[11px] text-slate-400">Oracle / Basis</div>
                  <div className="text-sm tabular text-slate-200">
                    {fmtPx(market.oraclePx)}{' '}
                    <span className={`text-xs ${pc(market.premium)}`}>
                      ({market.premium >= 0 ? '+' : ''}{market.premium.toFixed(3)}%)
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">24h Change</div>
                  <div className={`text-sm font-medium tabular ${pc(market.chg)}`}>
                    {market.chg >= 0 ? '+' : ''}{market.chg.toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">24h Volume</div>
                  <div className="text-sm tabular text-slate-200">{usd(market.vol)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Open Interest</div>
                  <div className="text-sm tabular text-slate-200">{usd(market.oi)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Funding (1h / APR)</div>
                  <div className={`text-sm tabular ${pc(market.funding)}`}>
                    {market.funding >= 0 ? '+' : ''}{market.funding.toFixed(4)}%{' '}
                    <span className="text-xs text-slate-400">({market.fundingApr.toFixed(1)}%)</span>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <a
          href={tradeUrl(coin)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-400 text-slate-950 hover:bg-emerald-300 transition-colors whitespace-nowrap shrink-0"
        >
          <span>Trade {coin} on Hyperliquid</span>
          <ArrowUpRight size={14} />
        </a>
      </div>

      {/* Main Chart + Orderbook/Tape Split */}
      <div className="grid lg:grid-cols-[minmax(0,1fr)_316px] xl:grid-cols-[minmax(0,1fr)_328px] min-w-0">
        {/* Left: Authentic TradingView Supercharts Workspace + Quant Setup + R:R Planner */}
        <div className="p-3 sm:p-4 border-b lg:border-b-0 lg:border-r border-white/[0.08] flex flex-col min-w-0">
          {/* TradingView Shell Container */}
          <div
            className={`rounded-lg border overflow-visible select-none min-w-0 ${
              isLightTv
                ? 'bg-white text-[#131722] border-[#e0e3eb]'
                : 'bg-[#0b0f17] text-[#d1d4dc] border-white/[0.08]'
            }`}
          >
            {/* Authentic TradingView Top Toolbar */}
            <div
              className={`px-2.5 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 relative z-30 ${
                isLightTv
                  ? 'bg-white border-[#e0e3eb] text-[#131722]'
                  : 'bg-[#0b0f17] border-white/[0.08] text-[#d1d4dc]'
              }`}
            >
              <div className="flex flex-wrap items-center gap-1">
                {/* Symbol Search Trigger (TradingView style) */}
                <button
                  type="button"
                  onClick={() => {
                    setSymbolQuery('');
                    setShowSymbolModal(true);
                    setShowIndicatorsMenu(false);
                    setShowStyleMenu(false);
                  }}
                  title="Search any Hyperliquid Core or HIP-3 Perp"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold transition-colors whitespace-nowrap ${
                    isLightTv ? 'hover:bg-[#f0f3fa] text-[#131722]' : 'hover:bg-white/[0.07] text-white'
                  }`}
                >
                  <Search size={13} className="text-[#787b86]" />
                  <span>{coin}</span>
                </button>

                <div className={`w-px h-4 mx-1 ${isLightTv ? 'bg-[#e0e3eb]' : 'bg-white/[0.1]'}`} />

                {/* Timeframes */}
                <div className="inline-flex items-center gap-0.5">
                  {TIMEFRAMES.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveRange('All');
                        setCoinState(prev => ({ ...prev, tf: item.id }));
                      }}
                      className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                        tf === item.id
                          ? isLightTv
                            ? 'bg-[#e3effd] text-[#2962ff]'
                            : 'bg-[#2962ff]/20 text-[#5b9cf6]'
                          : isLightTv
                          ? 'text-[#131722] hover:bg-[#f0f3fa]'
                          : 'text-[#b2b5be] hover:bg-white/[0.06]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className={`w-px h-4 mx-1 ${isLightTv ? 'bg-[#e0e3eb]' : 'bg-white/[0.1]'}`} />

                {/* Chart Type Selector (Candles / Hollow / Heikin Ashi / Line / Area) */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowStyleMenu(v => !v);
                      setShowIndicatorsMenu(false);
                    }}
                    title="Chart style"
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                      isLightTv ? 'hover:bg-[#f0f3fa] text-[#131722]' : 'hover:bg-white/[0.06] text-[#d1d4dc]'
                    }`}
                  >
                    <CandlestickChart size={14} />
                    <span className="hidden sm:inline">
                      {CHART_STYLES.find(s => s.id === chartStyle)?.label || 'Candles'}
                    </span>
                    <ChevronDown size={12} className="text-[#787b86]" />
                  </button>

                  {showStyleMenu && (
                    <div
                      className={`absolute left-0 top-full mt-1 w-56 rounded-lg border shadow-xl p-1 z-40 ${
                        isLightTv
                          ? 'bg-white border-[#e0e3eb] text-[#131722]'
                          : 'bg-[#131722] border-white/[0.12] text-[#d1d4dc]'
                      }`}
                    >
                      {CHART_STYLES.map(st => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            setCoinState(prev => ({ ...prev, chartStyle: st.id }));
                            setShowStyleMenu(false);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors flex flex-col ${
                            chartStyle === st.id
                              ? 'bg-[#2962ff]/20 text-[#5b9cf6]'
                              : isLightTv
                              ? 'hover:bg-[#f0f3fa]'
                              : 'hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="font-medium">{st.label}</span>
                          <span className="text-[10px] text-[#787b86]">{st.desc}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className={`w-px h-4 mx-1 ${isLightTv ? 'bg-[#e0e3eb]' : 'bg-white/[0.1]'}`} />

                {/* fx Indicators Popover Trigger */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowIndicatorsMenu(v => !v);
                      setShowStyleMenu(false);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                      showIndicatorsMenu
                        ? 'bg-[#2962ff]/20 text-[#5b9cf6]'
                        : isLightTv
                        ? 'hover:bg-[#f0f3fa] text-[#131722]'
                        : 'hover:bg-white/[0.06] text-[#d1d4dc]'
                    }`}
                  >
                    <Activity size={13} />
                    <span>Indicators</span>
                    <span className="text-[10px] text-[#787b86] tabular">({activeIndicatorCount})</span>
                  </button>

                  {showIndicatorsMenu && (
                    <div
                      className={`absolute left-0 top-full mt-1 w-72 rounded-lg border shadow-xl p-2 z-40 space-y-1 ${
                        isLightTv
                          ? 'bg-white border-[#e0e3eb] text-[#131722]'
                          : 'bg-[#131722] border-white/[0.12] text-[#d1d4dc]'
                      }`}
                    >
                      <div className="flex items-center justify-between px-1.5 pb-1 border-b border-white/[0.08]">
                        <span className="text-xs font-semibold">Hyperliquid Chart Indicators</span>
                        <button
                          type="button"
                          onClick={() => setShowIndicatorsMenu(false)}
                          className="text-[#787b86] hover:text-white"
                        >
                          <X size={13} />
                        </button>
                      </div>

                      {INDICATOR_ITEMS.map(item => {
                        const enabled = overlays[item.key];
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() =>
                              setCoinState(prev => ({
                                ...prev,
                                overlays: { ...prev.overlays, [item.key]: !prev.overlays[item.key] },
                              }))
                            }
                            className={`w-full text-left px-2 py-1.5 rounded text-xs flex items-center justify-between gap-2 transition-colors ${
                              enabled
                                ? 'bg-[#2962ff]/15 text-[#5b9cf6]'
                                : isLightTv
                                ? 'hover:bg-[#f0f3fa]'
                                : 'hover:bg-white/[0.05]'
                            }`}
                          >
                            <div>
                              <div className="font-medium">{item.label}</div>
                              <div className="text-[10px] text-[#787b86]">{item.desc}</div>
                            </div>
                            <span className="text-[10px] font-semibold">
                              {enabled ? 'ON' : 'OFF'}
                            </span>
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        onClick={() => setShowOracleLine(v => !v)}
                        className={`w-full text-left px-2 py-1.5 rounded text-xs flex items-center justify-between gap-2 transition-colors ${
                          showOracleLine
                            ? 'bg-amber-400/15 text-amber-300'
                            : isLightTv
                            ? 'hover:bg-[#f0f3fa]'
                            : 'hover:bg-white/[0.05]'
                        }`}
                      >
                        <div>
                          <div className="font-medium">Oracle Price Line</div>
                          <div className="text-[10px] text-[#787b86]">Hyperliquid live oracle mark guide</div>
                        </div>
                        <span className="text-[10px] font-semibold">
                          {showOracleLine ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Quick Replay / Undo Drawing */}
                {drawings.length > 0 && (
                  <button
                    type="button"
                    onClick={undoDrawing}
                    title="Undo last drawing (Ctrl+Z)"
                    className={`p-1.5 rounded transition-colors ${
                      isLightTv ? 'hover:bg-[#f0f3fa] text-[#787b86]' : 'hover:bg-white/[0.06] text-[#787b86] hover:text-white'
                    }`}
                  >
                    <RotateCcw size={13} />
                  </button>
                )}
              </div>

              {/* Right Toolbar: Auto-save status, Theme, Camera Screenshot, Fullscreen, Planner */}
              <div className="flex items-center gap-1.5">
                <span className="hidden xl:inline text-[11px] text-[#787b86] tabular mr-1">
                  Saved · {drawings.length}
                </span>

                <button
                  type="button"
                  onClick={() => setTvTheme(t => (t === 'light' ? 'dark' : 'light'))}
                  title={isLightTv ? 'Switch to Dark canvas' : 'Switch to Light canvas'}
                  className={`p-1.5 rounded transition-colors ${
                    isLightTv ? 'hover:bg-[#f0f3fa] text-[#131722]' : 'hover:bg-white/[0.06] text-[#b2b5be]'
                  }`}
                >
                  {isLightTv ? <Moon size={14} /> : <Sun size={14} />}
                </button>

                <button
                  type="button"
                  onClick={takeChartSnapshot}
                  title="Take chart snapshot (PNG)"
                  className={`p-1.5 rounded transition-colors ${
                    isLightTv ? 'hover:bg-[#f0f3fa] text-[#131722]' : 'hover:bg-white/[0.06] text-[#b2b5be]'
                  }`}
                >
                  <Camera size={14} />
                </button>

                <button
                  type="button"
                  onClick={() => setIsFullscreen(v => !v)}
                  title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen Chart'}
                  className={`p-1.5 rounded transition-colors ${
                    isFullscreen
                      ? 'bg-[#2962ff]/20 text-[#5b9cf6]'
                      : isLightTv
                      ? 'hover:bg-[#f0f3fa] text-[#131722]'
                      : 'hover:bg-white/[0.06] text-[#b2b5be]'
                  }`}
                >
                  {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>

                <button
                  type="button"
                  onClick={() => setShowPlanner(v => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                    showPlanner
                      ? 'bg-emerald-400/15 text-emerald-300'
                      : isLightTv
                      ? 'hover:bg-[#f0f3fa] text-[#787b86]'
                      : 'hover:bg-white/[0.06] text-[#787b86]'
                  }`}
                >
                  <Calculator size={13} />
                  <span className="hidden sm:inline">R:R</span>
                </button>
              </div>
            </div>

            {/* Active Quick-Toggle Indicators Strip (compact TradingView style) */}
            <div
              className={`px-2.5 py-1 border-b flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                isLightTv ? 'border-[#f0f3fa] bg-[#f8fafc]' : 'border-white/[0.05] bg-[#090d14]'
              }`}
            >
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ['ema', 'EMA 20/50'],
                    ['ribbon', 'Ribbon'],
                    ['vwap', 'VWAP'],
                    ['bb', 'BB'],
                    ['vol', 'Vol'],
                    ['rsi', 'RSI'],
                    ['macd', 'MACD'],
                    ['signals', 'Trend Signals'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      setCoinState(prev => ({
                        ...prev,
                        overlays: { ...prev.overlays, [key]: !prev.overlays[key] },
                      }))
                    }
                    className={`px-2 py-0.5 rounded font-medium transition-colors ${
                      overlays[key]
                        ? 'bg-[#2962ff]/18 text-[#5b9cf6]'
                        : 'text-[#787b86] hover:text-[#d1d4dc]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-[11px] tabular text-[#787b86]">
                <span>
                  RSI{' '}
                  <strong
                    className={
                      tech.rsi === null
                        ? 'text-slate-400'
                        : tech.rsi >= 70
                        ? 'text-rose-400'
                        : tech.rsi <= 30
                        ? 'text-emerald-400'
                        : isLightTv
                        ? 'text-[#131722]'
                        : 'text-slate-200'
                    }
                  >
                    {tech.rsi !== null ? tech.rsi.toFixed(1) : '—'}
                  </strong>
                </span>
                <span>
                  ATR{' '}
                  <strong className={isLightTv ? 'text-[#131722]' : 'text-slate-200'}>
                    {tech.atrPct !== null ? `${tech.atrPct.toFixed(2)}%` : '—'}
                  </strong>
                </span>
                {activeTool !== 'cursor' && (
                  <span className="text-amber-400 font-medium">
                    {activeTool === 'hline' || activeTool === 'text'
                      ? 'Click on chart'
                      : activeTool === 'brush'
                      ? 'Hold & drag to draw'
                      : 'Click point A then B'}
                  </span>
                )}
                {chartLoading && <span>Loading…</span>}
              </div>
            </div>

            {/* Body: Left Vertical Drawing Rail + Plot Canvas */}
            <div className="grid grid-cols-[44px_minmax(0,1fr)] min-w-0">
              {/* Left Vertical Drawing Rail (TradingView Style) */}
              <div
                className={`flex flex-col items-center py-2 gap-1 border-r ${
                  isLightTv ? 'bg-white border-[#e0e3eb]' : 'bg-[#0b0f17] border-white/[0.08]'
                }`}
              >
                {DRAWING_TOOLS.map(item => {
                  const Icon = item.icon;
                  const active = activeTool === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      disabled={drawingsLocked && item.id !== 'cursor'}
                      onClick={() => setActiveTool(item.id)}
                      className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                        active
                          ? isLightTv
                            ? 'bg-[#e3effd] text-[#2962ff]'
                            : 'bg-[#2962ff]/20 text-[#5b9cf6]'
                          : drawingsLocked && item.id !== 'cursor'
                          ? 'opacity-35 cursor-not-allowed text-[#787b86]'
                          : isLightTv
                          ? 'text-[#131722]/80 hover:bg-[#f0f3fa]'
                          : 'text-[#b2b5be] hover:bg-white/[0.06]'
                      }`}
                    >
                      <Icon size={15} strokeWidth={1.75} />
                    </button>
                  );
                })}

                <div className={`w-6 h-px my-1 ${isLightTv ? 'bg-[#e0e3eb]' : 'bg-white/[0.08]'}`} />

                <button
                  type="button"
                  title="Fit / Reset Chart Zoom"
                  onClick={() => {
                    setActiveRange('All');
                    chartInstance?.timeScale().fitContent();
                  }}
                  className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                    isLightTv ? 'text-[#131722]/80 hover:bg-[#f0f3fa]' : 'text-[#b2b5be] hover:bg-white/[0.06]'
                  }`}
                >
                  <ZoomIn size={15} strokeWidth={1.75} />
                </button>

                <button
                  type="button"
                  title={magnet ? 'Weak/OHLC Magnet ON' : 'Magnet OFF'}
                  onClick={() => setMagnet(m => !m)}
                  className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                    magnet
                      ? isLightTv
                        ? 'bg-[#e3effd] text-[#2962ff]'
                        : 'bg-[#2962ff]/20 text-[#5b9cf6]'
                      : 'text-[#787b86] hover:bg-white/[0.06]'
                  }`}
                >
                  <Magnet size={15} strokeWidth={1.75} />
                </button>

                <button
                  type="button"
                  title={drawingsLocked ? 'Unlock all drawings' : 'Lock all drawings'}
                  onClick={() =>
                    setCoinState(prev => ({ ...prev, drawingsLocked: !prev.drawingsLocked }))
                  }
                  className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                    drawingsLocked
                      ? 'bg-amber-400/15 text-amber-300'
                      : isLightTv
                      ? 'text-[#787b86] hover:bg-[#f0f3fa]'
                      : 'text-[#787b86] hover:bg-white/[0.06]'
                  }`}
                >
                  {drawingsLocked ? <Lock size={15} strokeWidth={1.75} /> : <Unlock size={15} strokeWidth={1.75} />}
                </button>

                <button
                  type="button"
                  title={drawingsHidden ? 'Show all drawings' : 'Hide all drawings'}
                  onClick={() =>
                    setCoinState(prev => ({ ...prev, drawingsHidden: !prev.drawingsHidden }))
                  }
                  className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                    drawingsHidden
                      ? 'bg-[#2962ff]/20 text-[#5b9cf6]'
                      : isLightTv
                      ? 'text-[#787b86] hover:bg-[#f0f3fa]'
                      : 'text-[#787b86] hover:bg-white/[0.06]'
                  }`}
                >
                  {drawingsHidden ? <EyeOff size={15} strokeWidth={1.75} /> : <Eye size={15} strokeWidth={1.75} />}
                </button>

                {drawings.length > 0 && !drawingsLocked && (
                  <button
                    type="button"
                    title="Remove all drawings"
                    onClick={clearDrawings}
                    className="w-8 h-8 rounded flex items-center justify-center text-[#f23645] hover:bg-[#f23645]/10 transition-colors"
                  >
                    <Trash2 size={15} strokeWidth={1.75} />
                  </button>
                )}
              </div>

              {/* Plot Canvas + Top-Left Live Overlay + Bottom Date-Range Bar */}
              <div className="flex flex-col min-w-0">
                <div
                  className="relative w-full min-w-0 overflow-hidden"
                  style={{ height: `${totalChartHeight}px` }}
                >
                  <div ref={chartWrapRef} className="w-full h-full" />

                  <ChartDrawingLayer
                    chart={chartInstance}
                    series={candleSeriesInstance}
                    candles={candles}
                    tfSeconds={activeTf.sec}
                    tool={activeTool}
                    drawings={drawings}
                    hidden={drawingsHidden}
                    locked={drawingsLocked}
                    magnet={magnet}
                    theme={tvTheme}
                    paneHeight={mainPaneHeight}
                    onAddDrawing={addDrawing}
                    onDeleteDrawing={deleteDrawing}
                    onFinishTool={() => setActiveTool('cursor')}
                  />

                  {/* TradingView Top-Left Overlay: Symbol · TF · DEX + Live OHLC + Instant SELL/BUY Ticket + Legend */}
                  <div className="absolute top-2.5 left-3 right-20 z-20 pointer-events-none flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <span className="w-4 h-4 rounded-full bg-[#f23645] text-white text-[9px] font-bold inline-flex items-center justify-center shrink-0">
                          {(market?.displayCoin || coin).slice(0, 1).toUpperCase()}
                        </span>
                        <span className={isLightTv ? 'text-[#131722]' : 'text-[#e2e8f0]'}>
                          {coin} · {activeTf.label} · Hyperliquid {market?.dexLabel || 'Perp'}
                        </span>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${
                          isLightTv ? 'bg-[#f0f3fa] text-[#131722]' : 'bg-[#1e222d] text-[#d1d4dc]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            wsStatus === 'live' ? 'bg-[#089981]' : 'bg-amber-400'
                          }`}
                        />
                        <span>{wsStatus === 'live' ? 'Real-time' : 'Syncing'}</span>
                      </span>

                      {hoverOhlc && (() => {
                        const diff = hoverOhlc.c - hoverOhlc.o;
                        const pct = hoverOhlc.o > 0 ? (diff / hoverOhlc.o) * 100 : 0;
                        const isUp = diff >= 0;
                        const valCls = isUp ? 'text-[#089981]' : 'text-[#f23645]';
                        return (
                          <div className="flex flex-wrap items-center gap-x-2 text-[11px] tabular">
                            <span>
                              <span className="text-[#787b86]">O</span>{' '}
                              <span className={valCls}>{fmtPx(hoverOhlc.o)}</span>
                            </span>
                            <span>
                              <span className="text-[#787b86]">H</span>{' '}
                              <span className={valCls}>{fmtPx(hoverOhlc.h)}</span>
                            </span>
                            <span>
                              <span className="text-[#787b86]">L</span>{' '}
                              <span className={valCls}>{fmtPx(hoverOhlc.l)}</span>
                            </span>
                            <span>
                              <span className="text-[#787b86]">C</span>{' '}
                              <span className={valCls}>{fmtPx(hoverOhlc.c)}</span>
                            </span>
                            <span className={`${valCls} font-medium`}>
                              {isUp ? '+' : ''}{fmtPx(diff)} ({isUp ? '+' : ''}{pct.toFixed(2)}%)
                            </span>
                          </div>
                        );
                      })()}
                    </div>

                    {legendExpanded && (
                      <>
                        {/* Instant SELL / Spread / BUY Ticket (Live L2 Book) */}
                        <div className="flex items-center gap-2 pointer-events-auto w-fit">
                          <button
                            type="button"
                            onClick={() => {
                              const px = bestBid || midPrice;
                              if (!px) return;
                              setShowPlanner(true);
                              updatePlanner({
                                side: 'short',
                                entry: fmtClean(px),
                              });
                            }}
                            title="Fill R:R Planner as SHORT at live Best Bid"
                            className={`px-2.5 py-0.5 rounded border text-center leading-tight transition-colors tabular ${
                              isLightTv
                                ? 'bg-white/95 border-[#f23645] text-[#f23645] hover:bg-[#fef2f2]'
                                : 'bg-[#131722]/90 border-[#f23645] text-[#f23645] hover:bg-[#f23645]/10'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">
                              {bestBid ? fmtPx(bestBid) : midPrice ? fmtPx(midPrice) : '—'}
                            </div>
                            <div className="text-[9px] font-medium tracking-wide">SELL</div>
                          </button>

                          <span
                            className={`text-[11px] font-medium tabular ${
                              isLightTv ? 'text-[#131722]' : 'text-[#d1d4dc]'
                            }`}
                          >
                            {spreadAbs > 0
                              ? spreadAbs >= 1
                                ? spreadAbs.toFixed(2)
                                : spreadAbs.toPrecision(2)
                              : '0.00'}
                          </span>

                          <button
                            type="button"
                            onClick={() => {
                              const px = bestAsk || midPrice;
                              if (!px) return;
                              setShowPlanner(true);
                              updatePlanner({
                                side: 'long',
                                entry: fmtClean(px),
                              });
                            }}
                            title="Fill R:R Planner as LONG at live Best Ask"
                            className={`px-2.5 py-0.5 rounded border text-center leading-tight transition-colors tabular ${
                              isLightTv
                                ? 'bg-white/95 border-[#2962ff] text-[#2962ff] hover:bg-[#eff6ff]'
                                : 'bg-[#131722]/90 border-[#2962ff] text-[#5b9cf6] hover:bg-[#2962ff]/10'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">
                              {bestAsk ? fmtPx(bestAsk) : midPrice ? fmtPx(midPrice) : '—'}
                            </div>
                            <div className="text-[9px] font-medium tracking-wide">BUY</div>
                          </button>
                        </div>

                        {/* Live Volume + Overlay Legend */}
                        <div className="flex flex-wrap items-center gap-x-3 text-[11px] tabular">
                          <span>
                            <span className={isLightTv ? 'text-[#131722]' : 'text-[#d1d4dc]'}>Vol</span>{' '}
                            <span className="text-[#089981] font-medium">
                              {fmtVolCompact(hoverOhlc?.v ?? (candles.length ? candles[candles.length - 1].volume : 0))}
                            </span>
                          </span>
                          {overlays.ema && tech.lastEma20 && tech.lastEma50 && (
                            <span className="text-[#38bdf8]">
                              EMA 20/50 <span className="text-[#787b86]">{fmtPx(tech.lastEma20)} / {fmtPx(tech.lastEma50)}</span>
                            </span>
                          )}
                          {overlays.ribbon && <span className="text-[#22d3ee]">Ribbon 8–89</span>}
                          {overlays.vwap && tech.lastVwap && (
                            <span className="text-[#c084fc]">VWAP {fmtPx(tech.lastVwap)}</span>
                          )}
                          {overlays.rsi && tech.rsi !== null && (
                            <span className="text-[#a855f7]">RSI {tech.rsi.toFixed(1)}</span>
                          )}
                          {overlays.macd && tech.lastMacd !== null && (
                            <span className="text-[#f59e0b]">
                              MACD {tech.lastMacd.toFixed(2)} / {tech.lastMacdSignal?.toFixed(2) ?? '—'}
                            </span>
                          )}
                        </div>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => setLegendExpanded(v => !v)}
                      className={`pointer-events-auto w-6 h-5 rounded border text-[10px] inline-flex items-center justify-center ${
                        isLightTv
                          ? 'bg-white/90 border-[#e0e3eb] text-[#787b86] hover:text-[#131722]'
                          : 'bg-[#0b0f17]/90 border-white/[0.08] text-[#787b86] hover:text-white'
                      }`}
                      title={legendExpanded ? 'Collapse chart ticket' : 'Expand chart ticket'}
                    >
                      {legendExpanded ? '⌃' : '⌄'}
                    </button>
                  </div>
                </div>

                {/* TradingView Bottom Range Selector + Scale Mode (% / log / auto) + Live UTC Clock */}
                <div
                  className={`px-3 py-1.5 border-t flex flex-wrap items-center justify-between gap-2 text-xs ${
                    isLightTv
                      ? 'bg-white border-[#e0e3eb] text-[#131722]'
                      : 'bg-[#0b0f17] border-white/[0.08] text-[#d1d4dc]'
                  }`}
                >
                  <div className="flex items-center gap-1">
                    {RANGE_PRESETS.map(r => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setActiveRange(r.id);
                          if (r.id === 'All') {
                            chartInstance?.timeScale().fitContent();
                            return;
                          }
                          const lastSec = candles.length
                            ? (candles[candles.length - 1].time as number)
                            : Math.floor(Date.now() / 1000);
                          const firstSec = candles.length ? (candles[0].time as number) : 0;
                          const targetFrom = lastSec - r.days * 86400;
                          if (firstSec > targetFrom && r.minTf !== tf) {
                            setCoinState(prev => ({ ...prev, tf: r.minTf }));
                            return;
                          }
                          chartInstance?.timeScale().setVisibleRange({
                            from: Math.max(firstSec, targetFrom) as Time,
                            to: lastSec as Time,
                          });
                        }}
                        className={`px-2 py-0.5 rounded font-medium transition-colors ${
                          activeRange === r.id
                            ? isLightTv
                              ? 'bg-[#e3effd] text-[#2962ff]'
                              : 'bg-[#2962ff]/20 text-[#5b9cf6]'
                            : isLightTv
                            ? 'text-[#131722] hover:bg-[#f0f3fa]'
                            : 'text-[#b2b5be] hover:bg-[#1e222d]'
                        }`}
                      >
                        {r.id}
                      </button>
                    ))}

                    <button
                      type="button"
                      title="Scroll to latest candle"
                      onClick={() => chartInstance?.timeScale().scrollToRealTime()}
                      className={`p-1 rounded transition-colors ${
                        isLightTv ? 'text-[#787b86] hover:bg-[#f0f3fa]' : 'text-[#787b86] hover:bg-[#1e222d] hover:text-white'
                      }`}
                    >
                      <ChevronsRight size={13} />
                    </button>
                  </div>

                  <div className="flex items-center gap-2.5 text-[11px] tabular">
                    <span className="hidden sm:inline text-[#787b86]">{utcClock}</span>
                    <div className={`w-px h-3.5 ${isLightTv ? 'bg-[#e0e3eb]' : 'bg-white/[0.1]'}`} />
                    <button
                      type="button"
                      title="Toggle Percentage Price Scale"
                      onClick={() => setPriceScaleMode(m => (m === 'percent' ? 'normal' : 'percent'))}
                      className={`px-1.5 py-0.5 rounded font-medium ${
                        priceScaleMode === 'percent'
                          ? 'bg-[#2962ff]/20 text-[#5b9cf6]'
                          : 'text-[#787b86] hover:text-white'
                      }`}
                    >
                      %
                    </button>
                    <button
                      type="button"
                      title="Toggle Logarithmic Price Scale"
                      onClick={() => setPriceScaleMode(m => (m === 'log' ? 'normal' : 'log'))}
                      className={`px-1.5 py-0.5 rounded font-medium ${
                        priceScaleMode === 'log'
                          ? 'bg-[#2962ff]/20 text-[#5b9cf6]'
                          : 'text-[#787b86] hover:text-white'
                      }`}
                    >
                      log
                    </button>
                    <button
                      type="button"
                      title="Auto Fit Price & Time Scale"
                      onClick={() => {
                        setPriceScaleMode('normal');
                        setActiveRange('All');
                        chartInstance?.timeScale().fitContent();
                        chartInstance?.priceScale('right').applyOptions({ autoScale: true });
                      }}
                      className={`px-1.5 py-0.5 rounded font-medium ${
                        priceScaleMode === 'normal' ? 'text-[#5b9cf6]' : 'text-[#787b86] hover:text-white'
                      }`}
                    >
                      auto
                    </button>
                    <span className="font-semibold text-[#787b86] inline-flex items-center gap-1">
                      <BarChart2 size={11} />
                      <span>HL PERP</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Quantitative Auto-Setup & Trend Qualification Engine */}
          <SignalAnalysisPanel
            coin={coin}
            tf={tf}
            analysis={analysis}
            autoPlan={autoPlan}
            autoSetupEnabled={autoSetupEnabled}
            onToggleAutoSetup={() => setAutoSetupEnabled(v => !v)}
            liveReversalAlert={liveReversalAlert}
            onDismissReversal={() => setLiveReversalAlert(null)}
            onSyncAutoToPlanner={syncAutoPlanToPlanner}
          />

          {/* AI Executive Summary Widget (Self-Hosted On-Chain AI) */}
          <AiExecutiveSummaryWidget
            coin={coin}
            tf={tf}
            lang={aiLang}
            onChangeLang={setAiLang}
            midPrice={midPrice}
            market={market}
            markets={markets}
            candles={candles}
            trainedModel={trainedModels[`${coin}:${tf}`] || null}
            analysis={analysis}
            autoPlan={autoPlan}
            orderflow={orderflow}
            book={book}
            rsi={tech.rsi}
            macdHist={tech.lastMacdHist}
            ema20Value={tech.lastEma20}
            divergence={rsiDivergence.latest}
            whaleSummary={whaleSummary}
            whaleLoading={whaleLoading}
            weights={aiWeights}
            localSettings={localAiSettings}
            customRules={customAiRules}
            targetRoePct={targetRoePct}
            planNetRoePct={plan.netRoePct}
            planRr={plan.rr}
            planLev={leverage}
            slSafeBeforeLiq={plan.slSafeBeforeLiq}
            onSyncAutoToPlanner={syncAutoPlanToPlanner}
            onOpenSettings={() => setShowLocalAiModal(true)}
          />

          {/* On-Chain L1 AI Trainer + Custom Heuristic Rule Builder & Indicator Weightings */}
          <CustomAiRuleBuilder
            coin={coin}
            tf={tf}
            lang={aiLang}
            candles={candles}
            midPrice={midPrice}
            market={market}
            orderflow={orderflow}
            rsi={tech.rsi}
            adx={tech.adx}
            ema20={tech.lastEma20}
            divergence={rsiDivergence.latest}
            whaleSummary={whaleSummary}
            weights={aiWeights}
            onChangeWeights={setAiWeights}
            rules={customAiRules}
            onChangeRules={setCustomAiRules}
            localSettings={localAiSettings}
            trainedModels={trainedModels}
            onSaveTrainedModel={model =>
              setTrainedModels(prev => ({
                ...prev,
                [`${model.coin}:${model.tf}`]: model,
              }))
            }
            onOpenSettings={() => setShowLocalAiModal(true)}
          />

          {uiMode === 'pro' ? (
            <Suspense
              fallback={
                <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-6 text-center text-xs text-slate-400">
                  Memuat panel Pro, Federated AI &amp; Web3...
                </div>
              }
            >
              {/* Federated Crowd-Trained Global AI + EVM Blockchain AIOracle + Solidity/PyTorch Export */}
              <FederatedOraclePanel
                coin={coin}
                tf={tf}
                lang={aiLang}
                candles={candles}
                market={market}
                whaleSummary={whaleSummary}
                weights={aiWeights}
                onChangeWeights={setAiWeights}
                localSettings={localAiSettings}
                trainedModels={trainedModels}
                onSaveTrainedModel={model =>
                  setTrainedModels(prev => ({
                    ...prev,
                    [`${model.coin}:${model.tf}`]: model,
                  }))
                }
                liveBullishScore={liveAiScoreSummary.bullishScore}
                liveActionSide={liveAiScoreSummary.actionSide}
                onAddReceipt={addOracleReceipt}
              />

              {/* Real-Time AI Oracle Consensus Feed (Incoming Predictions, Validator Signatures & Gas Receipts) */}
              <AiOracleConsensusFeed
                coin={coin}
                tf={tf}
                lang={aiLang}
                liveBullishScore={liveAiScoreSummary.bullishScore}
                liveActionSide={liveAiScoreSummary.actionSide}
                weights={aiWeights}
                trainedModel={trainedModels[`${coin}:${tf}`] || null}
                receipts={oracleReceipts}
                onAddReceipt={addOracleReceipt}
              />

              {/* On-Chain Decentralized AI Training & Node Staking Dashboard */}
              <DecentralizedAiStakingDashboard
                coin={coin}
                tf={tf}
                lang={aiLang}
                candles={candles}
                market={market}
                whaleSummary={whaleSummary}
                weights={aiWeights}
                localSettings={localAiSettings}
                trainedModels={trainedModels}
                onSaveTrainedModel={model =>
                  setTrainedModels(prev => ({
                    ...prev,
                    [`${model.coin}:${model.tf}`]: model,
                  }))
                }
                liveBullishScore={liveAiScoreSummary.bullishScore}
                liveActionSide={liveAiScoreSummary.actionSide}
                receipts={oracleReceipts}
                onAddReceipt={addOracleReceipt}
              />

              {/* Smart Contract Training Bridge (Auto PyTorch Tensor → ABI Calldata → Polygon Amoy) */}
              <SmartContractTrainingBridge
                coin={coin}
                tf={tf}
                lang={aiLang}
                weights={aiWeights}
                trainedModel={trainedModels[`${coin}:${tf}`] || null}
                liveBullishScore={liveAiScoreSummary.bullishScore}
                liveActionSide={liveAiScoreSummary.actionSide}
                freezeWeb3Execution={freezeWeb3Execution}
                onAddReceipt={addOracleReceipt}
              />

              {/* Quantitative SMA Crossover Backtester (Hyperliquid L1 History + Python Export) */}
              <QuantSmaBacktestPanel coin={coin} markets={markets} lang={aiLang} />
            </Suspense>
          ) : (
            <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1 max-w-2xl">
                <div className="font-semibold text-white">
                  Panel Lanjutan Web3, Polygon Amoy AIOracle &amp; Staking Disembunyikan (Mode Pemula)
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Tampilan Pemula menjaga Trading Terminal tetap ringan &amp; mudah dipahami (grafik, ringkasan AI ramah pemula, dan orderbook). Aktifkan Mode Pro untuk membuka Federated AI, Smart Contract Bridge, Node Staking, dan kode Solidity/calldata.
                </p>
              </div>
              {onSwitchUiMode && (
                <button
                  type="button"
                  onClick={() => onSwitchUiMode('pro')}
                  className="px-3.5 py-2 rounded-lg font-semibold bg-[#2962ff]/20 hover:bg-[#2962ff]/30 text-[#8cb4ff] border border-[#2962ff]/45 transition-colors whitespace-nowrap shrink-0"
                >
                  Aktifkan Mode Pro &amp; Web3
                </button>
              )}
            </div>
          )}

          {/* Visual L2 Orderbook Liquidity Wall Heatmap */}
          <OrderbookLiquidityHeatmap
            coin={coin}
            displayCoin={market?.displayCoin || (coin.includes(':') ? coin.split(':')[1] : coin)}
            book={book}
            midPrice={midPrice}
            nSigFigs={nSigFigs}
            onChangeSigFigs={setNSigFigs}
            onSelectEntry={(px, wallSide) => {
              setShowPlanner(true);
              updatePlanner({
                ...(wallSide ? { side: wallSide } : {}),
                entry: fmtClean(px),
              });
            }}
            onSelectSl={px => {
              setShowPlanner(true);
              updatePlanner({ sl: fmtClean(px) });
            }}
          />

          {/* Position Size & Risk Calculator (25% Min ROE Strategy) */}
          {showPlanner && (
            <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.06]">
                    <button
                      onClick={() => updatePlanner({ side: 'long' })}
                      className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                        side === 'long' ? 'bg-emerald-400/20 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Long Setup
                    </button>
                    <button
                      onClick={() => updatePlanner({ side: 'short' })}
                      className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                        side === 'short' ? 'bg-rose-400/20 text-rose-300' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Short Setup
                    </button>
                  </div>

                  <div className="inline-flex items-center gap-1 text-xs">
                    <span className="text-slate-500 mr-0.5">Maks DD:</span>
                    {[5, 10, 15, 20].map(pct => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setMaxDrawdownRoePct(pct)}
                        className={`px-2 py-1 rounded tabular font-medium transition-colors ${
                          maxDrawdownRoePct === pct
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-white/[0.04] hover:bg-white/[0.08] text-slate-300'
                        }`}
                      >
                        -{pct}%
                      </button>
                    ))}
                  </div>

                  <div className="inline-flex items-center gap-1 text-xs">
                    <span className="text-slate-500 mr-0.5">Target TP:</span>
                    {[20, 25, 35, 50, 100].map(pct => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setTargetRoePct(pct)}
                        className={`px-2 py-1 rounded tabular font-medium transition-colors ${
                          targetRoePct === pct
                            ? 'bg-emerald-400/20 text-emerald-300'
                            : 'bg-white/[0.04] hover:bg-white/[0.08] text-slate-300'
                        }`}
                      >
                        +{pct}%
                      </button>
                    ))}
                  </div>

                  <div className="inline-flex items-center gap-1 text-xs">
                    <button
                      type="button"
                      onClick={applyDrawdownTpPreset}
                      className="px-2 py-1 rounded bg-[#2962ff]/15 hover:bg-[#2962ff]/25 text-[#8cb4ff] border border-[#2962ff]/30 tabular font-semibold transition-colors"
                    >
                      Set SL -{maxDrawdownRoePct}% / TP +{targetRoePct}%
                    </button>
                  </div>

                  <div className="inline-flex items-center gap-1 text-xs">
                    <span className="text-slate-500 mr-0.5">SL:</span>
                    <button
                      onClick={() => applySlPreset('atr1')}
                      className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 transition-colors"
                    >
                      1x ATR
                    </button>
                    <button
                      onClick={() => applySlPreset('atr15')}
                      className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 transition-colors"
                    >
                      1.5x ATR
                    </button>
                    <button
                      onClick={() => applySlPreset('swing')}
                      className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 transition-colors"
                    >
                      Swing {side === 'long' ? 'Low' : 'High'}
                    </button>
                  </div>

                  <div className="inline-flex items-center gap-1 text-xs">
                    <span className="text-slate-500 mr-0.5">TP:</span>
                    {[2, 2.5, 3].map(mult => (
                      <button
                        key={mult}
                        onClick={() => applyTpPreset(mult)}
                        className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 tabular transition-colors"
                      >
                        {mult}R
                      </button>
                    ))}
                    <button
                      onClick={applyMin25RoePreset}
                      className="px-2 py-1 rounded bg-emerald-400/10 hover:bg-emerald-400/20 text-emerald-300 tabular transition-colors"
                    >
                      +{targetRoePct}% ROE TP
                    </button>
                  </div>
                </div>

                <a
                  href={tradeUrl(coin)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300"
                >
                  <span>Execute {coin} ({side.toUpperCase()})</span>
                  <ArrowUpRight size={13} />
                </a>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <label className="block">
                  <span className="text-slate-400 block mb-1">Equity ($)</span>
                  <input
                    type="number"
                    min={10}
                    value={equity}
                    onChange={e => setEquity(Math.max(0, +e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white tabular focus:outline-none focus:border-emerald-400/50"
                  />
                </label>

                <label className="block">
                  <span className="text-slate-400 block mb-1">Risk (%)</span>
                  <input
                    type="number"
                    min={0.1}
                    max={25}
                    step={0.25}
                    value={riskPct}
                    onChange={e => setRiskPct(Math.max(0.1, +e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white tabular focus:outline-none focus:border-emerald-400/50"
                  />
                </label>

                <label className="block">
                  <span className="text-slate-400 block mb-1">Leverage (max {plan.maxLevAllowed}x)</span>
                  <input
                    type="number"
                    min={1}
                    max={plan.maxLevAllowed}
                    value={leverage}
                    onChange={e =>
                      updatePlanner({
                        leverage: Math.max(1, Math.min(plan.maxLevAllowed, +e.target.value)),
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white tabular focus:outline-none focus:border-emerald-400/50"
                  />
                </label>

                <label className="block">
                  <span className="text-slate-400 block mb-1">Entry Price</span>
                  <input
                    type="number"
                    step="any"
                    placeholder={midPrice ? fmtPx(midPrice) : ''}
                    value={planner.entry}
                    onChange={e => updatePlanner({ entry: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white tabular focus:outline-none focus:border-emerald-400/50"
                  />
                </label>

                <label className="block">
                  <span className="text-rose-400 block mb-1">Stop Loss</span>
                  <input
                    type="number"
                    step="any"
                    placeholder={defaultSl ? fmtPx(defaultSl) : ''}
                    value={planner.sl}
                    onChange={e => updatePlanner({ sl: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-rose-400/30 text-white tabular focus:outline-none focus:border-rose-400"
                  />
                </label>

                <label className="block">
                  <span className="text-emerald-400 block mb-1">Take Profit</span>
                  <input
                    type="number"
                    step="any"
                    placeholder={defaultTp ? fmtPx(defaultTp) : ''}
                    value={planner.tp}
                    onChange={e => updatePlanner({ tp: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-emerald-400/30 text-white tabular focus:outline-none focus:border-emerald-400"
                  />
                </label>
              </div>

              {/* Exact Leverage & Margin Requirement Strategy Bar (>=25% Min Profit) */}
              <div className="rounded-lg bg-white/[0.025] border border-white/[0.08] px-3 py-2.5 grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs tabular">
                <div>
                  <div className="text-[11px] text-slate-400">Ukuran Posisi ({riskPct}% Risiko)</div>
                  <div className="text-sm font-semibold text-white mt-0.5">
                    {plan.sizeTokens > 0 ? plan.sizeTokens.toFixed(4) : '0'} {market?.displayCoin || coin}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Nilai Posisi {usd(plan.notionalUsd)} · Maks Rugi {usd(plan.maxRiskUsd)}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-400">Modal Jaminan / Margin ({leverage}x)</div>
                  <div
                    className={`text-sm font-semibold mt-0.5 ${
                      plan.marginExceedsEquity ? 'text-rose-400' : 'text-white'
                    }`}
                  >
                    {usd(plan.marginUsd)}{' '}
                    <span className="text-[11px] font-normal text-slate-400">
                      ({plan.marginEquityPct.toFixed(1)}% saldo)
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {plan.marginExceedsEquity ? 'Melebihi saldo — naikkan lev atau lebarkan SL' : 'Aman di dalam saldo akun'}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-400">
                    Leverage Min untuk ≥{targetRoePct}% ROE
                  </div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span
                      className={`text-sm font-semibold ${
                        plan.achievableWithMaxLev ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {plan.tpPct > 0
                        ? `${plan.rawMinLevForTarget.toFixed(1)}x (${plan.clampedRequiredLev}x)`
                        : '—'}
                    </span>
                    {plan.tpPct > 0 &&
                      plan.achievableWithMaxLev &&
                      leverage !== plan.clampedRequiredLev && (
                        <button
                          type="button"
                          onClick={() => updatePlanner({ leverage: plan.clampedRequiredLev })}
                          className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-400/15 text-emerald-300 hover:bg-emerald-400/25 transition-colors"
                        >
                          Pakai {plan.clampedRequiredLev}x
                        </button>
                      )}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {plan.achievableWithMaxLev
                      ? `Margin Optimal: ${usd(plan.targetMarginUsd)}`
                      : `Target TP +${plan.tpPct.toFixed(2)}% butuh >${plan.maxLevAllowed}x`}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-400">Estimasi Untung Bersih (Potong Fee)</div>
                  <div
                    className={`text-sm font-semibold mt-0.5 ${
                      plan.targetMet ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    +{usd(plan.netProfitUsd)} ({plan.netRoePct >= 0 ? '+' : ''}{plan.netRoePct.toFixed(1)}% ROE)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Kotor {usd(plan.targetProfitUsd)} · Rasio {plan.rr.toFixed(2)}R · Fee {usd(plan.roundTripFeeUsd)}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-400">Titik Likuidasi &amp; Keamanan SL</div>
                  <div className="text-sm font-semibold text-slate-200 mt-0.5">
                    {plan.estLiq ? fmtPx(plan.estLiq) : '—'}
                  </div>
                  <div
                    className={`text-[11px] font-medium ${
                      !plan.slSafeBeforeLiq || plan.exceedsMaxDrawdown
                        ? 'text-rose-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {!plan.slSafeBeforeLiq
                      ? 'Bahaya: Likuidasi lebih dekat dari SL'
                      : plan.exceedsMaxDrawdown
                      ? `Drawdown -${plan.riskRoePct.toFixed(1)}% > batas -${maxDrawdownRoePct}% ROE`
                      : `SL -${plan.riskRoePct.toFixed(1)}% ROE aman (≤ -${maxDrawdownRoePct}%)`}
                  </div>
                  {plan.exceedsMaxDrawdown && (
                    <button
                      type="button"
                      onClick={applyDrawdownTpPreset}
                      className="mt-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 transition-colors"
                    >
                      Kunci SL -{maxDrawdownRoePct}% / TP +{targetRoePct}%
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Open Interest, Aggressive Sweep Pressure & Leverage Buildup */}
          <OpenInterestChart
            coin={coin}
            market={market}
            markets={markets}
            dexs={dexs}
            trades={trades}
            midPrice={midPrice}
            onInspectWallet={onInspectWallet}
          />

          {/* Automated Regular & Hidden RSI Divergence Scanner */}
          <RsiDivergenceScanner
            markets={markets}
            selectedCoin={coin}
            onPickCoin={c => onPickCoin?.(c)}
          />

          {/* Interactive Trade Log, Calculated Entries, Position History & Readable CSV Export */}
          <TradeJournalExport
            coin={coin}
            trades={trades}
            journal={journal}
            onLogCurrentSetup={logCurrentSetupToJournal}
            onUpdateEntry={(id, patch) =>
              setJournal(prev => prev.map(item => (item.id === id ? { ...item, ...patch } : item)))
            }
            onDeleteEntry={id => setJournal(prev => prev.filter(item => item.id !== id))}
            onClearJournal={() => setJournal([])}
            onInspectTx={onInspectTx}
          />
        </div>

        {/* Right: Gap-Free Real-Time Hyperliquid Orderbook + Live Trades */}
        <OrderbookPanel
          coin={coin}
          displayCoin={market?.displayCoin || (coin.includes(':') ? coin.split(':')[1] : coin)}
          book={book}
          trades={trades}
          orderflow={orderflow}
          nSigFigs={nSigFigs}
          onChangeSigFigs={setNSigFigs}
          wsStatus={bookWsStatus}
          midPrice={midPrice}
          spreadAbs={spreadAbs}
          spreadBps={spreadBps}
          onPickPrice={px => {
            setShowPlanner(true);
            updatePlanner({ entry: fmtClean(px) });
          }}
          onInspectWallet={onInspectWallet}
          onInspectTx={onInspectTx}
        />
      </div>

      {/* TradingView-Style Hyperliquid Perp Symbol Search Modal */}
      {showSymbolModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-start justify-center pt-16 px-4"
          onClick={() => setShowSymbolModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-xl border border-white/[0.12] bg-[#0d1118] shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/[0.08] flex items-center gap-3">
              <Search size={16} className="text-slate-400 shrink-0" />
              <input
                autoFocus
                value={symbolQuery}
                onChange={e => setSymbolQuery(e.target.value)}
                placeholder="Search Hyperliquid Perpetuals (BTC, HYPE, xyz:XYZ100, flx:GOLD)…"
                className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowSymbolModal(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-4 py-2 border-b border-white/[0.06] flex flex-wrap gap-1">
              {symbolDexTabs.map(d => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setSymbolDexFilter(d)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    symbolDexFilter === d
                      ? 'bg-[#2962ff]/20 text-[#5b9cf6]'
                      : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  {d === 'ALL' ? 'All DEXs' : d === '' ? 'Core Perps' : d}
                </button>
              ))}
            </div>

            <div className="max-h-96 overflow-y-auto divide-y divide-white/[0.05]">
              {filteredSymbols.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No matching Hyperliquid perpetuals found.
                </div>
              ) : (
                filteredSymbols.map(m => (
                  <button
                    key={m.coin}
                    type="button"
                    onClick={() => {
                      onPickCoin?.(m.coin);
                      setShowSymbolModal(false);
                    }}
                    className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-4 transition-colors ${
                      m.coin === coin ? 'bg-[#2962ff]/12' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-sm font-semibold text-white">{m.coin}</span>
                      {m.isNew && (
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 border border-amber-400/50 shrink-0">
                          NEW
                        </span>
                      )}
                      <span className="text-xs text-slate-400 truncate">
                        Hyperliquid {m.dexLabel} · {m.maxLev}x
                      </span>
                    </div>

                    <div className="flex items-center gap-5 text-xs tabular shrink-0">
                      <span className="text-slate-400">Vol {usd(m.vol)}</span>
                      <span className="text-white font-medium">{fmtPx(m.px)}</span>
                      <span className={`w-16 text-right font-medium ${pc(m.chg)}`}>
                        {m.chg >= 0 ? '+' : ''}{m.chg.toFixed(2)}%
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Local AI Settings Modal (System Prompt, Temperature, Trigger Thresholds & L1 Training Params) */}
      <LocalAiSettingsModal
        open={showLocalAiModal}
        lang={aiLang}
        settings={localAiSettings}
        onSave={setLocalAiSettings}
        onClose={() => setShowLocalAiModal(false)}
      />
    </section>
  );
}
