import type { RawDailyCandle } from './btc4yBacktest';

export type StrategyCategory = 'Trend' | 'Breakout' | 'MeanRev' | 'Momentum' | 'Adaptive';
export type ArenaExecMode = 'compound' | 'strict_sl_be_tp';
export type ArenaDirection = 'long_only' | 'long_short';
export type ArenaHorizon = '1d_4y' | '1d_2y' | '4h_180d' | '1h_60d';

export interface ArenaConfig {
  equityUsd: number;
  leverage: number; // 1 | 2 | 3 | 5
  allocationPct: number; // 25 | 50 | 95
  execMode: ArenaExecMode;
  direction: ArenaDirection;
  slRoePct: number; // default 10
  tpRoePct: number; // default 20
  beTriggerRoePct: number; // default 10
  feeRoundTripPct: number; // default 0.09%
  barsPerYear: number;
}

export interface StrategyMeta {
  id: string;
  name: string;
  category: StrategyCategory;
  shortDesc: string;
}

export interface ArenaEquityPoint {
  ts: number;
  date: string;
  equity: number;
}

export interface StrategyBacktestResult {
  id: string;
  name: string;
  category: StrategyCategory;
  shortDesc: string;
  initialEquity: number;
  finalEquity: number;
  totalReturnPct: number;
  buyHoldReturnPct: number;
  alphaVsMarketPct: number;
  beatsMarket: boolean;
  maxDrawdownPct: number;
  sharpeRatio: number;
  calmarRatio: number;
  winRatePct: number;
  profitFactor: number;
  totalTrades: number;
  tpCount: number;
  beCount: number;
  slCount: number;
  signalExitCount: number;
  avgHoldBars: number;
  exposurePct: number;
  broto1Score: number;
  oos: OosValidationResult;
  curve: ArenaEquityPoint[];
}

export interface OosValidationResult {
  inSampleReturnPct: number;
  outOfSampleReturnPct: number;
  oosBuyHoldReturnPct: number;
  oosAlphaVsMarketPct: number;
  oosSharpeRatio: number;
  oosMaxDrawdownPct: number;
  oosBeatsMarket: boolean;
  isRobust: boolean;
}

export interface ChampionStrategyBinding {
  strategyId: string;
  strategyName: string;
  coin: string;
  horizon: ArenaHorizon;
  execMode: ArenaExecMode;
  direction: ArenaDirection;
  leverage: number;
  allocationPct: number;
  totalReturnPct: number;
  alphaVsMarketPct: number;
  oosReturnPct: number;
  oosBeatsMarket: boolean;
  savedAtMs: number;
}

export interface LiveChampionSignal {
  strategyId: string;
  strategyName: string;
  signal: 'LONG' | 'SHORT' | 'FLAT';
  rawDir: -1 | 0 | 1;
  lastClose: number;
  barTimeMs: number;
  reason: string;
}

export const CHAMPION_STORAGE_KEY = 'hs_broto1_champion_v1';

export function loadSavedChampion(): ChampionStrategyBinding | null {
  try {
    const raw = window.localStorage.getItem(CHAMPION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ChampionStrategyBinding;
    return parsed && typeof parsed.strategyId === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveChampionBinding(binding: ChampionStrategyBinding): void {
  try {
    window.localStorage.setItem(CHAMPION_STORAGE_KEY, JSON.stringify(binding));
  } catch {
    // ignore storage errors
  }
}

export function clearSavedChampion(): void {
  try {
    window.localStorage.removeItem(CHAMPION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export interface ArenaRunResult {
  coin: string;
  horizon: ArenaHorizon;
  interval: string;
  barsCount: number;
  startDate: string;
  endDate: string;
  splitDate: string;
  splitIndex: number;
  oosBuyHoldReturnPct: number;
  oosBuyHoldMaxDrawdownPct: number;
  startPx: number;
  endPx: number;
  initialEquity: number;
  buyHoldFinalEquity: number;
  buyHoldReturnPct: number;
  buyHoldMaxDrawdownPct: number;
  buyHoldCurve: ArenaEquityPoint[];
  strategies: StrategyBacktestResult[]; // sorted by totalReturnPct desc by default
  bestReturn: StrategyBacktestResult;
  bestAlpha: StrategyBacktestResult;
  bestSharpe: StrategyBacktestResult;
  bestOos: StrategyBacktestResult;
  beatMarketCount: number;
  robustCount: number;
  verdictSummary: string;
  computedAtMs: number;
}

const HORIZON_SPEC: Record<
  ArenaHorizon,
  { interval: '1d' | '4h' | '1h'; days: number; barsPerYear: number; label: string }
> = {
  '1d_4y': { interval: '1d', days: 4 * 365, barsPerYear: 365, label: '1D · 4 Thn' },
  '1d_2y': { interval: '1d', days: 2 * 365, barsPerYear: 365, label: '1D · 2 Thn' },
  '4h_180d': { interval: '4h', days: 180, barsPerYear: 365 * 6, label: '4H · 180 Hari' },
  '1h_60d': { interval: '1h', days: 60, barsPerYear: 365 * 24, label: '1H · 60 Hari' },
};

export function getHorizonMeta(horizon: ArenaHorizon) {
  return HORIZON_SPEC[horizon];
}

export const ARENA_STRATEGIES: StrategyMeta[] = [
  // Trend Following (6)
  { id: 'ema_9_21', name: 'EMA 9/21 Cross', category: 'Trend', shortDesc: 'Cross cepat EMA 9 vs EMA 21' },
  { id: 'ema_21_55', name: 'EMA 21/55 Swing', category: 'Trend', shortDesc: 'Swing trend menengah EMA 21/55' },
  { id: 'sma_10_30', name: 'SMA 10/30 Classic', category: 'Trend', shortDesc: 'Crossover klasik quant HyperScope' },
  { id: 'sma_50_200', name: 'SMA 50/200 Golden Cross', category: 'Trend', shortDesc: 'Filter siklus makro Golden/Death Cross' },
  { id: 'triple_ema', name: 'Triple EMA 8/21/55', category: 'Trend', shortDesc: 'Konfirmasi pita 3-EMA sejajar penuh' },
  { id: 'supertrend', name: 'SuperTrend (ATR 10, 3x)', category: 'Trend', shortDesc: 'Trailing stop adaptif berbasis ATR' },
  // Breakout & Volatility (5)
  { id: 'donchian_20_10', name: 'Donchian 20/10 Turtle', category: 'Breakout', shortDesc: 'Breakout 20-bar, exit 10-bar Turtle' },
  { id: 'donchian_55_20', name: 'Donchian 55/20 Macro', category: 'Breakout', shortDesc: 'Breakout gelombang besar 55-bar' },
  { id: 'bb_breakout', name: 'Bollinger Breakout (20, 2σ)', category: 'Breakout', shortDesc: 'Ekspansi volatilitas menembus pita luar' },
  { id: 'keltner_breakout', name: 'Keltner Breakout (20, 1.5x)', category: 'Breakout', shortDesc: 'Momentum breakout kanal ATR' },
  { id: 'nr7_squeeze', name: 'NR7 Volatility Squeeze', category: 'Breakout', shortDesc: 'Breakout pasca range tersempit 7 bar' },
  // Mean Reversion (4)
  { id: 'rsi_14_mr', name: 'RSI(14) Mean Reversion', category: 'MeanRev', shortDesc: 'Beli oversold <30, keluar midline 55' },
  { id: 'rsi_2_connors', name: 'RSI(2) Connors + SMA200', category: 'MeanRev', shortDesc: 'Pullback cepat searah tren makro' },
  { id: 'bb_fade', name: 'Bollinger Band Bounce (20, 2σ)', category: 'MeanRev', shortDesc: 'Bounce dari pita ekstrem ke SMA20' },
  { id: 'zscore_20', name: 'Z-Score 20 Reversion', category: 'MeanRev', shortDesc: 'Fading deviasi ekstrem |Z| > 2.0' },
  // Momentum & Oscillators (3)
  { id: 'macd_cross', name: 'MACD (12,26,9) Cross', category: 'Momentum', shortDesc: 'Persilangan MACD dan signal line' },
  { id: 'roc_14', name: 'ROC(14) Momentum', category: 'Momentum', shortDesc: 'Laju perubahan harga ±4% regime' },
  { id: 'stoch_14_3', name: 'Stochastic (14,3) Cross', category: 'Momentum', shortDesc: 'Cross %K/%D di area jenuh + filter EMA50' },
  // Adaptive / Quant Hybrids (3)
  { id: 'adx_ema200', name: 'ADX(14) + EMA200 Regime', category: 'Adaptive', shortDesc: 'Entry hanya saat ADX > 22 searah makro' },
  { id: 'vwap_cross', name: 'VWAP(20) Cross', category: 'Adaptive', shortDesc: 'Harga silang rolling VWAP(20) berbasis volume' },
  { id: 'broto1_alpha', name: 'broto1 Dual-Mode Alpha', category: 'Adaptive', shortDesc: 'Hybrid SuperTrend + ADX + dip-buy adaptif' },
];

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function fmtDateLabel(ms: number, interval: string): string {
  const d = new Date(ms);
  const iso = d.toISOString();
  return interval === '1d' ? iso.slice(0, 10) : iso.slice(5, 16).replace('T', ' ');
}

export async function fetchArenaCandles(
  coin: string,
  horizon: ArenaHorizon
): Promise<RawDailyCandle[]> {
  const spec = HORIZON_SPEC[horizon];
  const endTime = Date.now();
  const startTime = endTime - spec.days * 24 * 3600 * 1000;
  const resp = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'candleSnapshot',
      req: { coin, interval: spec.interval, startTime, endTime },
    }),
  });
  if (!resp.ok) {
    throw new Error(`Gagal memuat data historis ${coin} (${spec.interval}) — HTTP ${resp.status}`);
  }
  const raw = await resp.json();
  if (!Array.isArray(raw) || raw.length < 80) {
    throw new Error(`Data candle historis ${coin} (${spec.label}) tidak mencukupi (minimal 80 bar).`);
  }
  const cleaned: RawDailyCandle[] = raw
    .map((d: Record<string, unknown>) => ({
      t: Number(d.t),
      o: Number(d.o),
      h: Number(d.h),
      l: Number(d.l),
      c: Number(d.c),
      v: Number(d.v || 0),
    }))
    .filter(c => Number.isFinite(c.t) && c.o > 0 && c.h > 0 && c.l > 0 && c.c > 0)
    .sort((a, b) => a.t - b.t);

  // Deduplicate by timestamp
  const dedup: RawDailyCandle[] = [];
  for (const c of cleaned) {
    if (!dedup.length || dedup[dedup.length - 1].t !== c.t) dedup.push(c);
  }
  if (dedup.length < 80) {
    throw new Error(`Candle valid untuk ${coin} kurang dari 80 bar.`);
  }
  return dedup;
}

// ---------- Precomputed Indicator Arrays (Zero Lookahead) ----------
interface PrecomputedIndicators {
  c: number[];
  h: number[];
  l: number[];
  o: number[];
  v: number[];
  sma10: number[];
  sma20: number[];
  sma30: number[];
  sma50: number[];
  sma200: number[];
  ema8: number[];
  ema9: number[];
  ema12: number[];
  ema20: number[];
  ema21: number[];
  ema26: number[];
  ema50: number[];
  ema55: number[];
  ema200: number[];
  std20: number[];
  atr10: number[];
  atr14: number[];
  atr20: number[];
  rsi2: number[];
  rsi14: number[];
  macdLine: number[];
  macdSignal: number[];
  adx14: number[];
  superTrendDir: number[]; // 1 bull, -1 bear
  vwma20: number[];
  vwma50: number[];
  vwap20: number[];
  stochK: number[];
  stochD: number[];
  roc14: number[];
  donHigh20: number[];
  donLow20: number[];
  donHigh10: number[];
  donLow10: number[];
  donHigh55: number[];
  donLow55: number[];
  nr7: boolean[];
}

function calcSma(arr: number[], period: number): number[] {
  const out = new Array<number>(arr.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i];
    if (i >= period) sum -= arr[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function calcStd(arr: number[], sma: number[], period: number): number[] {
  const out = new Array<number>(arr.length).fill(NaN);
  for (let i = period - 1; i < arr.length; i++) {
    const mean = sma[i];
    if (!Number.isFinite(mean)) continue;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = arr[j] - mean;
      sq += d * d;
    }
    out[i] = Math.sqrt(sq / period);
  }
  return out;
}

function calcEma(arr: number[], period: number): number[] {
  const out = new Array<number>(arr.length).fill(NaN);
  const k = 2 / (period + 1);
  let prev = NaN;
  for (let i = 0; i < arr.length; i++) {
    const val = arr[i];
    if (!Number.isFinite(val)) {
      out[i] = prev;
      continue;
    }
    if (!Number.isFinite(prev)) {
      prev = val;
    } else {
      prev = val * k + prev * (1 - k);
    }
    out[i] = prev;
  }
  return out;
}

function calcAtr(h: number[], l: number[], c: number[], period: number): number[] {
  const n = c.length;
  const tr = new Array<number>(n).fill(0);
  tr[0] = h[0] - l[0];
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
  }
  const out = new Array<number>(n).fill(NaN);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (i < period) {
      sum += tr[i];
      if (i === period - 1) out[i] = sum / period;
    } else {
      out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
    }
  }
  return out;
}

function calcRsi(c: number[], period: number): number[] {
  const n = c.length;
  const out = new Array<number>(n).fill(50);
  if (n <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = c[i] - c[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const diff = c[i] - c[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcAdx(h: number[], l: number[], c: number[], period = 14): number[] {
  const n = c.length;
  const out = new Array<number>(n).fill(0);
  if (n < period * 2 + 2) return out;
  const plusDm = new Array<number>(n).fill(0);
  const minusDm = new Array<number>(n).fill(0);
  const tr = new Array<number>(n).fill(0);

  for (let i = 1; i < n; i++) {
    const up = h[i] - h[i - 1];
    const down = l[i - 1] - l[i];
    plusDm[i] = up > down && up > 0 ? up : 0;
    minusDm[i] = down > up && down > 0 ? down : 0;
    tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
  }

  let smTr = 0;
  let smPlus = 0;
  let smMinus = 0;
  for (let i = 1; i <= period; i++) {
    smTr += tr[i];
    smPlus += plusDm[i];
    smMinus += minusDm[i];
  }
  const dx = new Array<number>(n).fill(0);
  for (let i = period; i < n; i++) {
    if (i > period) {
      smTr = smTr - smTr / period + tr[i];
      smPlus = smPlus - smPlus / period + plusDm[i];
      smMinus = smMinus - smMinus / period + minusDm[i];
    }
    const pdi = smTr > 0 ? (100 * smPlus) / smTr : 0;
    const mdi = smTr > 0 ? (100 * smMinus) / smTr : 0;
    const denom = pdi + mdi;
    dx[i] = denom > 0 ? (100 * Math.abs(pdi - mdi)) / denom : 0;
  }

  let adxSum = 0;
  for (let i = period; i < period * 2; i++) adxSum += dx[i];
  out[period * 2 - 1] = adxSum / period;
  for (let i = period * 2; i < n; i++) {
    out[i] = (out[i - 1] * (period - 1) + dx[i]) / period;
  }
  return out;
}

function calcSuperTrend(h: number[], l: number[], c: number[], atr: number[], mult = 3): number[] {
  const n = c.length;
  const dir = new Array<number>(n).fill(1);
  const finalUpper = new Array<number>(n).fill(0);
  const finalLower = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(atr[i])) {
      finalUpper[i] = h[i];
      finalLower[i] = l[i];
      dir[i] = 1;
      continue;
    }
    const hl2 = (h[i] + l[i]) / 2;
    const basicUpper = hl2 + mult * atr[i];
    const basicLower = hl2 - mult * atr[i];
    if (i === 0 || !Number.isFinite(atr[i - 1])) {
      finalUpper[i] = basicUpper;
      finalLower[i] = basicLower;
      dir[i] = 1;
      continue;
    }
    finalUpper[i] =
      basicUpper < finalUpper[i - 1] || c[i - 1] > finalUpper[i - 1]
        ? basicUpper
        : finalUpper[i - 1];
    finalLower[i] =
      basicLower > finalLower[i - 1] || c[i - 1] < finalLower[i - 1]
        ? basicLower
        : finalLower[i - 1];

    if (dir[i - 1] === 1 && c[i] < finalLower[i]) dir[i] = -1;
    else if (dir[i - 1] === -1 && c[i] > finalUpper[i]) dir[i] = 1;
    else dir[i] = dir[i - 1];
  }
  return dir;
}

function calcVwma(c: number[], v: number[], period: number): number[] {
  const n = c.length;
  const out = new Array<number>(n).fill(NaN);
  let pvSum = 0;
  let vSum = 0;
  for (let i = 0; i < n; i++) {
    const vol = Math.max(0.0001, v[i]);
    pvSum += c[i] * vol;
    vSum += vol;
    if (i >= period) {
      const oldVol = Math.max(0.0001, v[i - period]);
      pvSum -= c[i - period] * oldVol;
      vSum -= oldVol;
    }
    if (i >= period - 1 && vSum > 0) out[i] = pvSum / vSum;
  }
  return out;
}

function calcRollingHigh(arr: number[], period: number): number[] {
  const out = new Array<number>(arr.length).fill(NaN);
  for (let i = period; i < arr.length; i++) {
    let mx = -Infinity;
    for (let j = i - period; j < i; j++) if (arr[j] > mx) mx = arr[j];
    out[i] = mx;
  }
  return out;
}

function calcRollingLow(arr: number[], period: number): number[] {
  const out = new Array<number>(arr.length).fill(NaN);
  for (let i = period; i < arr.length; i++) {
    let mn = Infinity;
    for (let j = i - period; j < i; j++) if (arr[j] < mn) mn = arr[j];
    out[i] = mn;
  }
  return out;
}

function precomputeIndicators(candles: RawDailyCandle[]): PrecomputedIndicators {
  const o = candles.map(x => x.o);
  const h = candles.map(x => x.h);
  const l = candles.map(x => x.l);
  const c = candles.map(x => x.c);
  const v = candles.map(x => x.v);
  const n = c.length;

  const sma10 = calcSma(c, 10);
  const sma20 = calcSma(c, 20);
  const sma30 = calcSma(c, 30);
  const sma50 = calcSma(c, 50);
  const sma200 = calcSma(c, 200);
  const ema8 = calcEma(c, 8);
  const ema9 = calcEma(c, 9);
  const ema12 = calcEma(c, 12);
  const ema20 = calcEma(c, 20);
  const ema21 = calcEma(c, 21);
  const ema26 = calcEma(c, 26);
  const ema50 = calcEma(c, 50);
  const ema55 = calcEma(c, 55);
  const ema200 = calcEma(c, 200);
  const std20 = calcStd(c, sma20, 20);
  const atr10 = calcAtr(h, l, c, 10);
  const atr14 = calcAtr(h, l, c, 14);
  const atr20 = calcAtr(h, l, c, 20);
  const rsi2 = calcRsi(c, 2);
  const rsi14 = calcRsi(c, 14);

  const macdLine = ema12.map((x, i) => (Number.isFinite(x) && Number.isFinite(ema26[i]) ? x - ema26[i] : 0));
  const macdSignal = calcEma(macdLine, 9);
  const adx14 = calcAdx(h, l, c, 14);
  const superTrendDir = calcSuperTrend(h, l, c, atr10, 3);
  const vwma20 = calcVwma(c, v, 20);
  const vwma50 = calcVwma(c, v, 50);
  const typicalPx = c.map((close, i) => (h[i] + l[i] + close) / 3);
  const vwap20 = calcVwma(typicalPx, v, 20);

  const stochK = new Array<number>(n).fill(50);
  for (let i = 13; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - 13; j <= i; j++) {
      if (h[j] > hh) hh = h[j];
      if (l[j] < ll) ll = l[j];
    }
    stochK[i] = hh > ll ? ((c[i] - ll) / (hh - ll)) * 100 : 50;
  }
  const stochD = calcSma(stochK, 3);
  const roc14 = c.map((x, i) => (i >= 14 && c[i - 14] > 0 ? ((x - c[i - 14]) / c[i - 14]) * 100 : 0));

  const donHigh20 = calcRollingHigh(h, 20);
  const donLow20 = calcRollingLow(l, 20);
  const donHigh10 = calcRollingHigh(h, 10);
  const donLow10 = calcRollingLow(l, 10);
  const donHigh55 = calcRollingHigh(h, 55);
  const donLow55 = calcRollingLow(l, 55);

  const nr7 = new Array<boolean>(n).fill(false);
  for (let i = 6; i < n; i++) {
    const rNow = h[i] - l[i];
    let isMin = true;
    for (let j = i - 6; j < i; j++) {
      if (h[j] - l[j] <= rNow) {
        isMin = false;
        break;
      }
    }
    nr7[i] = isMin;
  }

  return {
    c,
    h,
    l,
    o,
    v,
    sma10,
    sma20,
    sma30,
    sma50,
    sma200,
    ema8,
    ema9,
    ema12,
    ema20,
    ema21,
    ema26,
    ema50,
    ema55,
    ema200,
    std20,
    atr10,
    atr14,
    atr20,
    rsi2,
    rsi14,
    macdLine,
    macdSignal,
    adx14,
    superTrendDir,
    vwma20,
    vwma50,
    vwap20,
    stochK,
    stochD,
    roc14,
    donHigh20,
    donLow20,
    donHigh10,
    donLow10,
    donHigh55,
    donLow55,
    nr7,
  };
}

// Target position at bar i (evaluated strictly from close of bar i): 1 = LONG, -1 = SHORT, 0 = FLAT
function buildTargetSignals(id: string, ind: PrecomputedIndicators, n: number): number[] {
  const sig = new Array<number>(n).fill(0);
  let state = 0;

  for (let i = 0; i < n; i++) {
    const px = ind.c[i];
    switch (id) {
      case 'ema_9_21':
        if (i >= 21) state = ind.ema9[i] > ind.ema21[i] ? 1 : -1;
        break;
      case 'ema_21_55':
        if (i >= 55) state = ind.ema21[i] > ind.ema55[i] ? 1 : -1;
        break;
      case 'sma_10_30':
        if (Number.isFinite(ind.sma10[i]) && Number.isFinite(ind.sma30[i])) {
          state = ind.sma10[i] > ind.sma30[i] ? 1 : -1;
        }
        break;
      case 'sma_50_200': {
        const refSlow = Number.isFinite(ind.sma200[i]) ? ind.sma200[i] : ind.ema200[i];
        if (Number.isFinite(ind.sma50[i]) && Number.isFinite(refSlow) && i >= 60) {
          state = ind.sma50[i] > refSlow ? 1 : -1;
        }
        break;
      }
      case 'triple_ema':
        if (i >= 55) {
          if (ind.ema8[i] > ind.ema21[i] && ind.ema21[i] > ind.ema55[i]) state = 1;
          else if (ind.ema8[i] < ind.ema21[i] && ind.ema21[i] < ind.ema55[i]) state = -1;
          else state = 0;
        }
        break;
      case 'supertrend':
        if (i >= 15) state = ind.superTrendDir[i] === 1 ? 1 : -1;
        break;
      case 'donchian_20_10':
        if (i >= 21 && Number.isFinite(ind.donHigh20[i]) && Number.isFinite(ind.donLow20[i])) {
          if (px > ind.donHigh20[i]) state = 1;
          else if (px < ind.donLow20[i]) state = -1;
          else if (state === 1 && px < ind.donLow10[i]) state = 0;
          else if (state === -1 && px > ind.donHigh10[i]) state = 0;
        }
        break;
      case 'donchian_55_20':
        if (i >= 56 && Number.isFinite(ind.donHigh55[i]) && Number.isFinite(ind.donLow55[i])) {
          if (px > ind.donHigh55[i]) state = 1;
          else if (px < ind.donLow55[i]) state = -1;
          else if (state === 1 && px < ind.donLow20[i]) state = 0;
          else if (state === -1 && px > ind.donHigh20[i]) state = 0;
        }
        break;
      case 'bb_breakout':
        if (Number.isFinite(ind.sma20[i]) && Number.isFinite(ind.std20[i])) {
          const upper = ind.sma20[i] + 2 * ind.std20[i];
          const lower = ind.sma20[i] - 2 * ind.std20[i];
          if (px > upper) state = 1;
          else if (px < lower) state = -1;
          else if (state === 1 && px < ind.sma20[i]) state = 0;
          else if (state === -1 && px > ind.sma20[i]) state = 0;
        }
        break;
      case 'keltner_breakout':
        if (Number.isFinite(ind.ema20[i]) && Number.isFinite(ind.atr20[i])) {
          const upper = ind.ema20[i] + 1.5 * ind.atr20[i];
          const lower = ind.ema20[i] - 1.5 * ind.atr20[i];
          if (px > upper) state = 1;
          else if (px < lower) state = -1;
          else if (state === 1 && px < ind.ema20[i]) state = 0;
          else if (state === -1 && px > ind.ema20[i]) state = 0;
        }
        break;
      case 'nr7_squeeze':
        if (i >= 22 && Number.isFinite(ind.ema21[i])) {
          if (ind.nr7[i - 1]) {
            if (px > ind.h[i - 1] && px > ind.ema21[i]) state = 1;
            else if (px < ind.l[i - 1] && px < ind.ema21[i]) state = -1;
          } else if (state === 1 && px < ind.ema21[i]) {
            state = 0;
          } else if (state === -1 && px > ind.ema21[i]) {
            state = 0;
          }
        }
        break;
      case 'rsi_14_mr':
        if (i >= 15) {
          if (ind.rsi14[i] < 32) state = 1;
          else if (ind.rsi14[i] > 72) state = -1;
          else if (state === 1 && ind.rsi14[i] >= 58) state = 0;
          else if (state === -1 && ind.rsi14[i] <= 44) state = 0;
        }
        break;
      case 'rsi_2_connors':
        if (i >= 50 && Number.isFinite(ind.ema200[i])) {
          if (px > ind.ema200[i] && ind.rsi2[i] < 15) state = 1;
          else if (px < ind.ema200[i] && ind.rsi2[i] > 88) state = -1;
          else if (state === 1 && (ind.rsi2[i] > 72 || px > ind.ema8[i])) state = 0;
          else if (state === -1 && (ind.rsi2[i] < 28 || px < ind.ema8[i])) state = 0;
        }
        break;
      case 'bb_fade':
        if (Number.isFinite(ind.sma20[i]) && Number.isFinite(ind.std20[i])) {
          const upper = ind.sma20[i] + 2 * ind.std20[i];
          const lower = ind.sma20[i] - 2 * ind.std20[i];
          if (px < lower) state = 1;
          else if (px > upper) state = -1;
          else if (state === 1 && px >= ind.sma20[i]) state = 0;
          else if (state === -1 && px <= ind.sma20[i]) state = 0;
        }
        break;
      case 'zscore_20':
        if (Number.isFinite(ind.sma20[i]) && Number.isFinite(ind.std20[i]) && ind.std20[i] > 0) {
          const z = (px - ind.sma20[i]) / ind.std20[i];
          if (z < -1.9) state = 1;
          else if (z > 2.1) state = -1;
          else if (state === 1 && z >= 0.25) state = 0;
          else if (state === -1 && z <= -0.25) state = 0;
        }
        break;
      case 'macd_cross':
        if (i >= 35) {
          state = ind.macdLine[i] > ind.macdSignal[i] ? 1 : -1;
        }
        break;
      case 'roc_14':
        if (i >= 15) {
          if (ind.roc14[i] > 4) state = 1;
          else if (ind.roc14[i] < -4) state = -1;
          else if (state === 1 && ind.roc14[i] < -1.5) state = 0;
          else if (state === -1 && ind.roc14[i] > 1.5) state = 0;
        }
        break;
      case 'stoch_14_3':
        if (i >= 50 && Number.isFinite(ind.stochD[i])) {
          const crossUp = ind.stochK[i] > ind.stochD[i] && ind.stochK[i - 1] <= ind.stochD[i - 1];
          const crossDn = ind.stochK[i] < ind.stochD[i] && ind.stochK[i - 1] >= ind.stochD[i - 1];
          if (crossUp && ind.stochK[i] < 45 && px >= ind.ema50[i] * 0.96) state = 1;
          else if (crossDn && ind.stochK[i] > 60 && px <= ind.ema50[i] * 1.04) state = -1;
          else if (state === 1 && ind.stochK[i] > 85 && crossDn) state = 0;
          else if (state === -1 && ind.stochK[i] < 15 && crossUp) state = 0;
        }
        break;
      case 'adx_ema200':
        if (i >= 50) {
          const adx = ind.adx14[i];
          if (adx > 22) {
            if (px > ind.ema200[i] && ind.ema21[i] > ind.ema55[i]) state = 1;
            else if (px < ind.ema200[i] && ind.ema21[i] < ind.ema55[i]) state = -1;
          } else if (
            (state === 1 && px < ind.ema55[i]) ||
            (state === -1 && px > ind.ema55[i])
          ) {
            state = 0;
          }
        }
        break;
      case 'vwap_cross':
        if (i >= 21 && Number.isFinite(ind.vwap20[i]) && Number.isFinite(ind.vwap20[i - 1])) {
          const prevC = ind.c[i - 1];
          const prevV = ind.vwap20[i - 1];
          const curV = ind.vwap20[i];
          if (px > curV && prevC <= prevV) state = 1;
          else if (px < curV && prevC >= prevV) state = -1;
          else if (px > curV * 1.004) state = 1;
          else if (px < curV * 0.996) state = -1;
        }
        break;
      case 'broto1_alpha': {
        // Dual-mode adaptive alpha: rides strong macro & SuperTrend waves,
        // enters early pullbacks in bull regimes, and avoids choppy bear bleed.
        if (i >= 55) {
          const bullMacro = px > ind.ema55[i] || ind.ema21[i] > ind.ema55[i];
          const strongTrend = ind.adx14[i] >= 18;
          const stBull = ind.superTrendDir[i] === 1;
          const dipEntry =
            bullMacro &&
            (ind.rsi14[i] < 42 || (Number.isFinite(ind.sma20[i]) && px < ind.sma20[i] * 0.985)) &&
            ind.rsi2[i] < 25;
          const macdBull = ind.macdLine[i] >= ind.macdSignal[i];

          if (stBull && (bullMacro || macdBull)) {
            state = 1;
          } else if (dipEntry) {
            state = 1;
          } else if (!stBull && !bullMacro && strongTrend && !macdBull) {
            state = -1;
          } else if (state === 1 && !stBull && px < ind.ema21[i]) {
            state = 0;
          } else if (state === -1 && (stBull || px > ind.ema21[i])) {
            state = 0;
          }
        }
        break;
      }
      default:
        state = 0;
    }
    sig[i] = state;
  }
  return sig;
}

function downsampleCurve(curve: ArenaEquityPoint[], maxPts = 220): ArenaEquityPoint[] {
  if (curve.length <= maxPts) return curve;
  const step = Math.ceil(curve.length / maxPts);
  const out: ArenaEquityPoint[] = [];
  for (let i = 0; i < curve.length; i += step) out.push(curve[i]);
  if (out[out.length - 1].ts !== curve[curve.length - 1].ts) {
    out.push(curve[curve.length - 1]);
  }
  return out;
}

function simulateStrategy(
  meta: StrategyMeta,
  candles: RawDailyCandle[],
  targetRaw: number[],
  cfg: ArenaConfig,
  buyHoldReturnPct: number,
  interval: string,
  splitIdx: number,
  oosBuyHoldReturnPct: number,
  oosBuyHoldMaxDdPct: number
): StrategyBacktestResult {
  const n = candles.length;
  const lev = clamp(cfg.leverage, 1, 20);
  const alloc = clamp(cfg.allocationPct, 5, 100) / 100;
  const feeRate = clamp(cfg.feeRoundTripPct, 0, 1) / 100; // round-trip % on notional
  const halfFee = feeRate / 2;

  const slMove = clamp(cfg.slRoePct, 1, 80) / 100 / lev;
  const tpMove = clamp(cfg.tpRoePct, 2, 300) / 100 / lev;
  const beMove = clamp(cfg.beTriggerRoePct, 1, 150) / 100 / lev;

  let equity = cfg.equityUsd;
  let peakEquity = equity;
  let maxDdPct = 0;

  let posSide: 0 | 1 | -1 = 0;
  let entryPx = 0;
  let marginUsd = 0;
  let notionalUsd = 0;
  let slPx = 0;
  let tpPx = 0;
  let beArmed = false;
  let entryBar = 0;

  let grossWin = 0;
  let grossLoss = 0;
  let winTrades = 0;
  let totalTrades = 0;
  let tpCount = 0;
  let beCount = 0;
  let slCount = 0;
  let signalExitCount = 0;
  let totalHoldBars = 0;
  let barsInMarket = 0;

  const equitySeries: ArenaEquityPoint[] = [];
  const barReturns: number[] = [];
  let prevBarEq = equity;

  const closePosition = (exitPx: number, reason: 'TP' | 'BE' | 'SL' | 'SIG', barIdx: number) => {
    if (posSide === 0 || entryPx <= 0) return;
    const priceMovePct = ((exitPx - entryPx) / entryPx) * posSide;
    const grossPnl = notionalUsd * priceMovePct;
    const exitFee = notionalUsd * halfFee;
    const netPnl = grossPnl - exitFee;
    equity = Math.max(0, equity + netPnl);
    totalTrades += 1;
    totalHoldBars += Math.max(1, barIdx - entryBar);
    if (netPnl > 0) {
      winTrades += 1;
      grossWin += netPnl;
    } else {
      grossLoss += Math.abs(netPnl);
    }
    if (reason === 'TP') tpCount += 1;
    else if (reason === 'BE') beCount += 1;
    else if (reason === 'SL') slCount += 1;
    else signalExitCount += 1;

    posSide = 0;
    entryPx = 0;
    marginUsd = 0;
    notionalUsd = 0;
    beArmed = false;
  };

  const openPosition = (side: 1 | -1, px: number, barIdx: number) => {
    if (equity <= 1 || px <= 0) return;
    marginUsd = equity * alloc;
    notionalUsd = marginUsd * lev;
    const entryFee = notionalUsd * halfFee;
    equity = Math.max(0, equity - entryFee);
    posSide = side;
    entryPx = px;
    entryBar = barIdx;
    beArmed = false;
    slPx = side === 1 ? px * (1 - slMove) : px * (1 + slMove);
    tpPx = side === 1 ? px * (1 + tpMove) : Math.max(0.00001, px * (1 - tpMove));
  };

  for (let i = 0; i < n; i++) {
    const bar = candles[i];
    // Strict zero-lookahead: act on signal computed at previous bar close
    const desiredRaw = i > 0 ? targetRaw[i - 1] : 0;
    const desired: 0 | 1 | -1 =
      cfg.direction === 'long_only'
        ? desiredRaw === 1
          ? 1
          : 0
        : desiredRaw === 1
        ? 1
        : desiredRaw === -1
        ? -1
        : 0;

    // 1. If in strict SL/BE/TP mode, check intrabar stops first
    if (posSide !== 0 && cfg.execMode === 'strict_sl_be_tp') {
      const bePx = posSide === 1 ? entryPx * (1 + beMove) : entryPx * (1 - beMove);
      if (posSide === 1) {
        if (bar.l <= slPx) {
          closePosition(slPx, beArmed ? 'BE' : 'SL', i);
        } else {
          if (!beArmed && bar.h >= bePx) {
            beArmed = true;
            slPx = entryPx;
          }
          if (bar.h >= tpPx) {
            closePosition(tpPx, 'TP', i);
          }
        }
      } else {
        if (bar.h >= slPx) {
          closePosition(slPx, beArmed ? 'BE' : 'SL', i);
        } else {
          if (!beArmed && bar.l <= bePx) {
            beArmed = true;
            slPx = entryPx;
          }
          if (bar.l <= tpPx) {
            closePosition(tpPx, 'TP', i);
          }
        }
      }
    }

    // 2. Reconcile open position with previous-bar signal at current bar open
    if (cfg.execMode === 'compound') {
      if (posSide !== 0 && desired !== posSide) {
        closePosition(bar.o, 'SIG', i);
      }
      if (posSide === 0 && desired !== 0) {
        openPosition(desired, bar.o, i);
      }
    } else if (posSide === 0 && desired !== 0) {
      openPosition(desired, bar.o, i);
    }

    // 3. Mark-to-market equity at bar close
    let mtmEq = equity;
    if (posSide !== 0) {
      barsInMarket += 1;
      const unreal = notionalUsd * (((bar.c - entryPx) / entryPx) * posSide);
      mtmEq = Math.max(0, equity + unreal);
    }

    if (mtmEq > peakEquity) peakEquity = mtmEq;
    if (peakEquity > 0) {
      const dd = ((peakEquity - mtmEq) / peakEquity) * 100;
      if (dd > maxDdPct) maxDdPct = dd;
    }

    if (prevBarEq > 0) {
      barReturns.push((mtmEq - prevBarEq) / prevBarEq);
    }
    prevBarEq = mtmEq;

    equitySeries.push({
      ts: bar.t,
      date: fmtDateLabel(bar.t, interval),
      equity: +mtmEq.toFixed(2),
    });
  }

  // Close open position at last bar close for accurate final stats
  if (posSide !== 0) {
    closePosition(candles[n - 1].c, 'SIG', n - 1);
    equitySeries[equitySeries.length - 1].equity = +equity.toFixed(2);
  }

  const totalReturnPct = ((equity - cfg.equityUsd) / cfg.equityUsd) * 100;
  const alphaVsMarketPct = totalReturnPct - buyHoldReturnPct;
  const winRatePct = totalTrades > 0 ? (winTrades / totalTrades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0;
  const avgHoldBars = totalTrades > 0 ? totalHoldBars / totalTrades : 0;
  const exposurePct = n > 0 ? (barsInMarket / n) * 100 : 0;

  let sharpeRatio = 0;
  if (barReturns.length > 5) {
    const mean = barReturns.reduce((s, r) => s + r, 0) / barReturns.length;
    const variance =
      barReturns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / barReturns.length;
    const std = Math.sqrt(variance);
    if (std > 1e-9) {
      sharpeRatio = (mean / std) * Math.sqrt(cfg.barsPerYear);
    }
  }
  const calmarRatio = maxDdPct > 0.5 ? totalReturnPct / maxDdPct : totalReturnPct > 0 ? 9.99 : 0;

  // broto1 Composite Alpha Score (rewards beating market, high Sharpe, controlled drawdown)
  const alphaComponent = clamp(50 + alphaVsMarketPct * 0.25, 0, 100);
  const sharpeComponent = clamp(sharpeRatio * 30, 0, 100);
  const ddComponent = clamp(100 - maxDdPct * 1.25, 0, 100);
  const broto1Score = Math.round(alphaComponent * 0.5 + sharpeComponent * 0.3 + ddComponent * 0.2);

  // Out-of-Sample 70/30 validation directly from causal bar-by-bar equity curve
  const safeSplit = Math.max(10, Math.min(equitySeries.length - 10, splitIdx));
  const isStartEq = equitySeries[0]?.equity || cfg.equityUsd;
  const splitEq = equitySeries[safeSplit]?.equity || cfg.equityUsd;
  const finalEq = equitySeries[equitySeries.length - 1]?.equity || equity;
  const inSampleReturnPct = isStartEq > 0 ? ((splitEq - isStartEq) / isStartEq) * 100 : 0;
  const outOfSampleReturnPct = splitEq > 0 ? ((finalEq - splitEq) / splitEq) * 100 : 0;
  const oosAlphaVsMarketPct = outOfSampleReturnPct - oosBuyHoldReturnPct;

  let oosPeak = splitEq;
  let oosMaxDd = 0;
  const oosBarRets: number[] = [];
  for (let i = safeSplit + 1; i < equitySeries.length; i++) {
    const eq = equitySeries[i].equity;
    const prev = equitySeries[i - 1].equity;
    if (eq > oosPeak) oosPeak = eq;
    if (oosPeak > 0) {
      const dd = ((oosPeak - eq) / oosPeak) * 100;
      if (dd > oosMaxDd) oosMaxDd = dd;
    }
    if (prev > 0) oosBarRets.push((eq - prev) / prev);
  }
  let oosSharpe = 0;
  if (oosBarRets.length > 5) {
    const m = oosBarRets.reduce((s, r) => s + r, 0) / oosBarRets.length;
    const v = oosBarRets.reduce((s, r) => s + (r - m) * (r - m), 0) / oosBarRets.length;
    const sd = Math.sqrt(v);
    if (sd > 1e-9) oosSharpe = (m / sd) * Math.sqrt(cfg.barsPerYear);
  }
  const oosBeatsMarket = outOfSampleReturnPct > oosBuyHoldReturnPct;
  const isRobust =
    outOfSampleReturnPct > 0 &&
    oosMaxDd <= Math.max(25, oosBuyHoldMaxDdPct * 1.15) &&
    (oosBeatsMarket || oosSharpe >= 0.55);

  const oos: OosValidationResult = {
    inSampleReturnPct: +inSampleReturnPct.toFixed(2),
    outOfSampleReturnPct: +outOfSampleReturnPct.toFixed(2),
    oosBuyHoldReturnPct: +oosBuyHoldReturnPct.toFixed(2),
    oosAlphaVsMarketPct: +oosAlphaVsMarketPct.toFixed(2),
    oosSharpeRatio: +oosSharpe.toFixed(2),
    oosMaxDrawdownPct: +oosMaxDd.toFixed(2),
    oosBeatsMarket,
    isRobust,
  };

  return {
    id: meta.id,
    name: meta.name,
    category: meta.category,
    shortDesc: meta.shortDesc,
    initialEquity: cfg.equityUsd,
    finalEquity: +equity.toFixed(2),
    totalReturnPct: +totalReturnPct.toFixed(2),
    buyHoldReturnPct: +buyHoldReturnPct.toFixed(2),
    alphaVsMarketPct: +alphaVsMarketPct.toFixed(2),
    beatsMarket: totalReturnPct > buyHoldReturnPct,
    maxDrawdownPct: +maxDdPct.toFixed(2),
    sharpeRatio: +sharpeRatio.toFixed(2),
    calmarRatio: +calmarRatio.toFixed(2),
    winRatePct: +winRatePct.toFixed(1),
    profitFactor: +Math.min(9.99, profitFactor).toFixed(2),
    totalTrades,
    tpCount,
    beCount,
    slCount,
    signalExitCount,
    avgHoldBars: +avgHoldBars.toFixed(1),
    exposurePct: +exposurePct.toFixed(1),
    broto1Score,
    oos,
    curve: downsampleCurve(equitySeries),
  };
}

export function runBroto1StrategyArena(
  coin: string,
  horizon: ArenaHorizon,
  candles: RawDailyCandle[],
  partialCfg: Omit<ArenaConfig, 'barsPerYear'>
): ArenaRunResult {
  const spec = HORIZON_SPEC[horizon];
  const cfg: ArenaConfig = { ...partialCfg, barsPerYear: spec.barsPerYear };
  const startPx = candles[0].c;
  const endPx = candles[candles.length - 1].c;
  const buyHoldReturnPct = ((endPx - startPx) / startPx) * 100;
  const buyHoldFinalEquity = cfg.equityUsd * (1 + buyHoldReturnPct / 100);

  const splitIdx = Math.floor(candles.length * 0.7);
  const splitPx = candles[splitIdx].c;
  const oosBuyHoldReturnPct = splitPx > 0 ? ((endPx - splitPx) / splitPx) * 100 : 0;

  let bhPeak = cfg.equityUsd;
  let bhMaxDd = 0;
  let oosBhPeak = splitPx;
  let oosBhMaxDd = 0;
  const buyHoldSeries: ArenaEquityPoint[] = candles.map((bar, idx) => {
    const eq = cfg.equityUsd * (bar.c / startPx);
    if (eq > bhPeak) bhPeak = eq;
    if (bhPeak > 0) {
      const dd = ((bhPeak - eq) / bhPeak) * 100;
      if (dd > bhMaxDd) bhMaxDd = dd;
    }
    if (idx >= splitIdx) {
      if (bar.c > oosBhPeak) oosBhPeak = bar.c;
      if (oosBhPeak > 0) {
        const dd = ((oosBhPeak - bar.c) / oosBhPeak) * 100;
        if (dd > oosBhMaxDd) oosBhMaxDd = dd;
      }
    }
    return { ts: bar.t, date: fmtDateLabel(bar.t, spec.interval), equity: +eq.toFixed(2) };
  });

  const ind = precomputeIndicators(candles);
  const strategies = ARENA_STRATEGIES.map(meta => {
    const sig = buildTargetSignals(meta.id, ind, candles.length);
    return simulateStrategy(
      meta,
      candles,
      sig,
      cfg,
      buyHoldReturnPct,
      spec.interval,
      splitIdx,
      oosBuyHoldReturnPct,
      oosBhMaxDd
    );
  });

  const byReturn = [...strategies].sort((a, b) => b.totalReturnPct - a.totalReturnPct);
  const bySharpe = [...strategies].sort((a, b) => b.sharpeRatio - a.sharpeRatio);
  const byOos = [...strategies].sort(
    (a, b) => b.oos.outOfSampleReturnPct - a.oos.outOfSampleReturnPct
  );
  const bestReturn = byReturn[0];
  const bestAlpha = byReturn[0];
  const bestSharpe = bySharpe[0];
  const bestOos = byOos[0];
  const beatMarketCount = strategies.filter(s => s.beatsMarket).length;
  const robustCount = strategies.filter(s => s.oos.isRobust).length;

  const verdictSummary = bestReturn.beatsMarket
    ? `broto1 menemukan ${beatMarketCount}/21 strategi mengalahkan market ${coin} (B&H ${buyHoldReturnPct >= 0 ? '+' : ''}${buyHoldReturnPct.toFixed(1)}%) & ${robustCount}/21 lulus uji Out-of-Sample 70/30 (ROBUST). Juara profit: ${bestReturn.name} (${bestReturn.totalReturnPct >= 0 ? '+' : ''}${bestReturn.totalReturnPct.toFixed(1)}%, OOS 30%: ${bestReturn.oos.outOfSampleReturnPct >= 0 ? '+' : ''}${bestReturn.oos.outOfSampleReturnPct.toFixed(1)}%, DD ${bestReturn.maxDrawdownPct.toFixed(1)}%).`
    : `Pada konfigurasi ${cfg.execMode === 'compound' ? 'Compound' : `Ketat SL-${cfg.slRoePct}%/BE+${cfg.beTriggerRoePct}%/TP+${cfg.tpRoePct}%`} (${cfg.direction === 'long_only' ? 'Long Only' : 'Long & Short'}, ${cfg.leverage}x), terbaik: ${bestReturn.name} (${bestReturn.totalReturnPct >= 0 ? '+' : ''}${bestReturn.totalReturnPct.toFixed(1)}%, OOS 30%: ${bestReturn.oos.outOfSampleReturnPct >= 0 ? '+' : ''}${bestReturn.oos.outOfSampleReturnPct.toFixed(1)}%). ${robustCount}/21 strategi ROBUST di uji OOS.`;

  return {
    coin,
    horizon,
    interval: spec.interval,
    barsCount: candles.length,
    startDate: fmtDateLabel(candles[0].t, spec.interval),
    endDate: fmtDateLabel(candles[candles.length - 1].t, spec.interval),
    splitDate: fmtDateLabel(candles[splitIdx].t, spec.interval),
    splitIndex: splitIdx,
    oosBuyHoldReturnPct: +oosBuyHoldReturnPct.toFixed(2),
    oosBuyHoldMaxDrawdownPct: +oosBhMaxDd.toFixed(2),
    startPx,
    endPx,
    initialEquity: cfg.equityUsd,
    buyHoldFinalEquity: +buyHoldFinalEquity.toFixed(2),
    buyHoldReturnPct: +buyHoldReturnPct.toFixed(2),
    buyHoldMaxDrawdownPct: +bhMaxDd.toFixed(2),
    buyHoldCurve: downsampleCurve(buyHoldSeries),
    strategies: byReturn,
    bestReturn,
    bestAlpha,
    bestSharpe,
    bestOos,
    beatMarketCount,
    robustCount,
    verdictSummary,
    computedAtMs: Date.now(),
  };
}

/**
 * Parallelized runner for all 21 strategies using Promise.all + 70/30 OOS validation.
 */
export async function runBroto1StrategyArenaParallel(
  coin: string,
  horizon: ArenaHorizon,
  candles: RawDailyCandle[],
  partialCfg: Omit<ArenaConfig, 'barsPerYear'>,
  onProgress?: (completed: number, total: number, lastName: string) => void
): Promise<ArenaRunResult> {
  const spec = HORIZON_SPEC[horizon];
  const cfg: ArenaConfig = { ...partialCfg, barsPerYear: spec.barsPerYear };
  const startPx = candles[0].c;
  const endPx = candles[candles.length - 1].c;
  const buyHoldReturnPct = ((endPx - startPx) / startPx) * 100;
  const buyHoldFinalEquity = cfg.equityUsd * (1 + buyHoldReturnPct / 100);

  const splitIdx = Math.floor(candles.length * 0.7);
  const splitPx = candles[splitIdx].c;
  const oosBuyHoldReturnPct = splitPx > 0 ? ((endPx - splitPx) / splitPx) * 100 : 0;

  let bhPeak = cfg.equityUsd;
  let bhMaxDd = 0;
  let oosBhPeak = splitPx;
  let oosBhMaxDd = 0;
  const buyHoldSeries: ArenaEquityPoint[] = candles.map((bar, idx) => {
    const eq = cfg.equityUsd * (bar.c / startPx);
    if (eq > bhPeak) bhPeak = eq;
    if (bhPeak > 0) {
      const dd = ((bhPeak - eq) / bhPeak) * 100;
      if (dd > bhMaxDd) bhMaxDd = dd;
    }
    if (idx >= splitIdx) {
      if (bar.c > oosBhPeak) oosBhPeak = bar.c;
      if (oosBhPeak > 0) {
        const dd = ((oosBhPeak - bar.c) / oosBhPeak) * 100;
        if (dd > oosBhMaxDd) oosBhMaxDd = dd;
      }
    }
    return { ts: bar.t, date: fmtDateLabel(bar.t, spec.interval), equity: +eq.toFixed(2) };
  });

  const ind = precomputeIndicators(candles);
  let done = 0;
  const total = ARENA_STRATEGIES.length;

  const strategies = await Promise.all(
    ARENA_STRATEGIES.map(
      (meta, idx) =>
        new Promise<StrategyBacktestResult>(resolve => {
          window.setTimeout(() => {
            const sig = buildTargetSignals(meta.id, ind, candles.length);
            const res = simulateStrategy(
              meta,
              candles,
              sig,
              cfg,
              buyHoldReturnPct,
              spec.interval,
              splitIdx,
              oosBuyHoldReturnPct,
              oosBhMaxDd
            );
            done += 1;
            onProgress?.(done, total, meta.name);
            resolve(res);
          }, idx % 3 === 0 ? 0 : 1);
        })
    )
  );

  const byReturn = [...strategies].sort((a, b) => b.totalReturnPct - a.totalReturnPct);
  const bySharpe = [...strategies].sort((a, b) => b.sharpeRatio - a.sharpeRatio);
  const byOos = [...strategies].sort(
    (a, b) => b.oos.outOfSampleReturnPct - a.oos.outOfSampleReturnPct
  );
  const bestReturn = byReturn[0];
  const bestAlpha = byReturn[0];
  const bestSharpe = bySharpe[0];
  const bestOos = byOos[0];
  const beatMarketCount = strategies.filter(s => s.beatsMarket).length;
  const robustCount = strategies.filter(s => s.oos.isRobust).length;

  const verdictSummary = bestReturn.beatsMarket
    ? `broto1 menguji paralel ${strategies.length} strategi: ${beatMarketCount}/21 kalahkan market ${coin} (B&H ${buyHoldReturnPct >= 0 ? '+' : ''}${buyHoldReturnPct.toFixed(1)}%) & ${robustCount}/21 lulus uji Out-of-Sample 70/30. Juara: ${bestReturn.name} (${bestReturn.totalReturnPct >= 0 ? '+' : ''}${bestReturn.totalReturnPct.toFixed(1)}%, OOS 30%: ${bestReturn.oos.outOfSampleReturnPct >= 0 ? '+' : ''}${bestReturn.oos.outOfSampleReturnPct.toFixed(1)}%, Sharpe ${bestReturn.sharpeRatio.toFixed(2)}, DD ${bestReturn.maxDrawdownPct.toFixed(1)}%).`
    : `Pada konfigurasi ${cfg.execMode === 'compound' ? 'Compound' : `Ketat SL-${cfg.slRoePct}%/BE+${cfg.beTriggerRoePct}%/TP+${cfg.tpRoePct}%`} (${cfg.direction === 'long_only' ? 'Long Only' : 'Long & Short'}, ${cfg.leverage}x), terbaik: ${bestReturn.name} (${bestReturn.totalReturnPct >= 0 ? '+' : ''}${bestReturn.totalReturnPct.toFixed(1)}%, OOS 30%: ${bestReturn.oos.outOfSampleReturnPct >= 0 ? '+' : ''}${bestReturn.oos.outOfSampleReturnPct.toFixed(1)}%). ${robustCount}/21 strategi ROBUST di uji OOS.`;

  return {
    coin,
    horizon,
    interval: spec.interval,
    barsCount: candles.length,
    startDate: fmtDateLabel(candles[0].t, spec.interval),
    endDate: fmtDateLabel(candles[candles.length - 1].t, spec.interval),
    splitDate: fmtDateLabel(candles[splitIdx].t, spec.interval),
    splitIndex: splitIdx,
    oosBuyHoldReturnPct: +oosBuyHoldReturnPct.toFixed(2),
    oosBuyHoldMaxDrawdownPct: +oosBhMaxDd.toFixed(2),
    startPx,
    endPx,
    initialEquity: cfg.equityUsd,
    buyHoldFinalEquity: +buyHoldFinalEquity.toFixed(2),
    buyHoldReturnPct: +buyHoldReturnPct.toFixed(2),
    buyHoldMaxDrawdownPct: +bhMaxDd.toFixed(2),
    buyHoldCurve: downsampleCurve(buyHoldSeries),
    strategies: byReturn,
    bestReturn,
    bestAlpha,
    bestSharpe,
    bestOos,
    beatMarketCount,
    robustCount,
    verdictSummary,
    computedAtMs: Date.now(),
  };
}

/**
 * Evaluates the live real-time direction of the locked broto1 champion strategy
 * on the active coin's live Hyperliquid candles (used as mandatory Gate 4).
 */
export function evaluateChampionLiveSignal(
  strategyId: string,
  candles: Array<{ rawTimeMs?: number; t?: number; open?: number; o?: number; high?: number; h?: number; low?: number; l?: number; close?: number; c?: number; volume?: number; v?: number }>,
  direction: ArenaDirection = 'long_only'
): LiveChampionSignal {
  const meta = ARENA_STRATEGIES.find(s => s.id === strategyId) ?? ARENA_STRATEGIES[0];
  const normalized: RawDailyCandle[] = candles
    .map(bar => ({
      t: Number(bar.rawTimeMs ?? bar.t ?? 0),
      o: Number(bar.open ?? bar.o ?? 0),
      h: Number(bar.high ?? bar.h ?? 0),
      l: Number(bar.low ?? bar.l ?? 0),
      c: Number(bar.close ?? bar.c ?? 0),
      v: Number(bar.volume ?? bar.v ?? 0),
    }))
    .filter(c => c.o > 0 && c.h > 0 && c.l > 0 && c.c > 0);

  if (normalized.length < 30) {
    return {
      strategyId: meta.id,
      strategyName: meta.name,
      signal: 'FLAT',
      rawDir: 0,
      lastClose: normalized[normalized.length - 1]?.c ?? 0,
      barTimeMs: normalized[normalized.length - 1]?.t ?? 0,
      reason: 'Candle live belum cukup untuk menghitung sinyal juara.',
    };
  }

  const ind = precomputeIndicators(normalized);
  const sigArr = buildTargetSignals(meta.id, ind, normalized.length);
  const raw = sigArr[sigArr.length - 1] ?? 0;
  const effectiveDir: -1 | 0 | 1 =
    direction === 'long_only' ? (raw === 1 ? 1 : 0) : raw === 1 ? 1 : raw === -1 ? -1 : 0;
  const signal: LiveChampionSignal['signal'] =
    effectiveDir === 1 ? 'LONG' : effectiveDir === -1 ? 'SHORT' : 'FLAT';
  const last = normalized[normalized.length - 1];

  return {
    strategyId: meta.id,
    strategyName: meta.name,
    signal,
    rawDir: effectiveDir,
    lastClose: last.c,
    barTimeMs: last.t,
    reason:
      signal === 'FLAT'
        ? `${meta.name} menyarankan TUNGGU/FLAT${direction === 'long_only' && raw === -1 ? ' (mode Long Only)' : ''}.`
        : `${meta.name} aktif memberi sinyal ${signal} pada close $${last.c.toLocaleString('en-US', { maximumFractionDigits: 4 })}.`,
  };
}
