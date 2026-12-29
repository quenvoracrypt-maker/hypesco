import type { FundingHistoryItem, Market } from './api';
import {
  computeEMA,
  computeMACD,
  computeRSISeries,
  type CustomAiWeights,
  type OnChainTrainedModel,
  type ParsedCandle,
} from './indicators';

export type MlActivation = 'relu' | 'tanh' | 'gelu';

export interface PyTorchMlSimConfig {
  hiddenSize: 4 | 8 | 16 | 32;
  activation: MlActivation;
  epochs: number;
  learningRate: number;
  l2Decay: number;
  dropoutRate: number;
  lookbackDays: 14 | 30 | 60 | 90 | 180;
  trainSplitPct: number;
  horizonBars: number;
  longThresholdPct: number;
  shortThresholdPct: number;
  allowShort: boolean;
  requireSmaConfluence: boolean;
  feeBps: number;
  slippageBps?: number;
  useRegimeFilter?: boolean;
  autoRunOnChange: boolean;
}

export const DEFAULT_PYTORCH_ML_SIM_CONFIG: PyTorchMlSimConfig = {
  hiddenSize: 8,
  activation: 'relu',
  epochs: 120,
  learningRate: 0.08,
  l2Decay: 0.01,
  dropoutRate: 0.1,
  lookbackDays: 30,
  trainSplitPct: 70,
  horizonBars: 6,
  longThresholdPct: 62,
  shortThresholdPct: 38,
  allowShort: true,
  requireSmaConfluence: false,
  feeBps: 4.5,
  slippageBps: 2.0,
  useRegimeFilter: false,
  autoRunOnChange: true,
};

export interface MlLossPoint {
  epoch: number;
  trainLoss: number;
  valLoss: number;
  valAccPct: number;
}

export interface MlEquityPoint {
  idx: number;
  timeMs: number;
  dateStr: string;
  price: number;
  mlProbPct: number;
  smaSignal: 0 | 1;
  position: -1 | 0 | 1; // shifted 1 bar forward (no look-ahead bias)
  cumMarket: number;
  cumStrategy: number;
  drawdownPct: number;
  event: 'LONG' | 'SHORT' | 'EXIT' | null;
}

export interface MlSimulatedTrade {
  id: number;
  side: 'LONG' | 'SHORT';
  entryDate: string;
  exitDate: string;
  entryPx: number;
  exitPx: number;
  entryProbPct: number;
  barsHeld: number;
  netReturnPct: number;
}

export interface MlFeatureImportance {
  id: keyof CustomAiWeights;
  label: string;
  weightPct: number;
  signedCoef: number;
}

export interface WalkForwardFoldResult {
  fold: number;
  trainSamples: number;
  valSamples: number;
  valAccPct: number;
  valReturnPct: number;
  valWinRatePct: number;
}

export interface PyTorchMlBacktestResult {
  coin: string;
  tf: string;
  config: PyTorchMlSimConfig;
  shortWindow: number;
  longWindow: number;
  totalSamples: number;
  trainSamples: number;
  oosSamples: number;
  oosStartDate: string;
  oosEndDate: string;
  trainAccuracyPct: number;
  oosAccuracyPct: number;
  oosStrategyReturnPct: number;
  oosMarketReturnPct: number;
  oosSmaOnlyReturnPct: number;
  oosAlphaPct: number;
  oosSharpe: number;
  oosMaxDrawdownPct: number;
  oosWinRatePct: number;
  oosProfitFactor: number;
  tradeCount: number;
  timeInMarketPct: number;
  latestProbPct: number;
  latestSignal: 'LONG' | 'SHORT' | 'CASH';
  effectiveCostBps: number;
  overfittingGapPct: number;
  overfittingLevel: 'rendah' | 'sedang' | 'tinggi';
  overfittingVerdict: string;
  walkForwardFolds: WalkForwardFoldResult[];
  walkForwardAvgAccPct: number;
  walkForwardAvgReturnPct: number;
  walkForwardConsistencyPct: number;
  lossCurve: MlLossPoint[];
  equityCurve: MlEquityPoint[];
  trades: MlSimulatedTrade[];
  featureImportance: MlFeatureImportance[];
  learnedWeights: CustomAiWeights;
  featureCoefficients: Record<keyof CustomAiWeights, number>;
  elapsedMs: number;
}

function formatUtcDate(ms: number, tf: string): string {
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  if (tf === '1d') return `${yyyy}-${mm}-${dd}`;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function activate(z: number, fn: MlActivation): number {
  if (fn === 'tanh') return Math.tanh(Math.max(-10, Math.min(10, z)));
  if (fn === 'gelu') {
    const c = Math.max(-10, Math.min(10, z));
    return 0.5 * c * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (c + 0.044715 * c * c * c)));
  }
  return z > 0 ? z : 0; // ReLU
}

function activateDeriv(z: number, out: number, fn: MlActivation): number {
  if (fn === 'tanh') return 1 - out * out;
  if (fn === 'gelu') {
    const c = Math.max(-10, Math.min(10, z));
    const inner = Math.sqrt(2 / Math.PI) * (c + 0.044715 * c * c * c);
    const th = Math.tanh(inner);
    const sech2 = 1 - th * th;
    const dInner = Math.sqrt(2 / Math.PI) * (1 + 3 * 0.044715 * c * c);
    return 0.5 * (1 + th) + 0.5 * c * sech2 * dInner;
  }
  return z > 0 ? 1 : 0;
}

function sigmoid(z: number): number {
  const clamped = Math.max(-15, Math.min(15, z));
  return 1 / (1 + Math.exp(-clamped));
}

// Deterministic PRNG so identical hyperparameters + data produce reproducible simulations
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RawFeatureBar {
  barIdx: number;
  timeMs: number;
  close: number;
  smaSignal: 0 | 1;
  emaSpreadPct: number;
  x: [number, number, number, number, number, number];
  y: number; // 1 if future horizon return > 0 else 0
  hasLabel: boolean;
}

function extractCausalFeatures(params: {
  candles: ParsedCandle[];
  fundingHistory: FundingHistoryItem[];
  market?: Market;
  whaleCoinSkewPct?: number | null;
  horizonBars: number;
  shortWindow: number;
  longWindow: number;
}): RawFeatureBar[] {
  const {
    candles,
    fundingHistory,
    market,
    whaleCoinSkewPct = null,
    horizonBars,
    shortWindow,
    longWindow,
  } = params;

  const shortW = Math.max(2, Math.floor(shortWindow));
  const longW = Math.max(shortW + 1, Math.floor(longWindow));
  if (candles.length < Math.max(60, longW + 15)) return [];

  const ema20 = computeEMA(candles, 20);
  const ema50 = computeEMA(candles, 50);
  const rsiSeries = computeRSISeries(candles, 14);
  const macd = computeMACD(candles, 12, 26, 9);

  const ema20ByTime = new Map<number, number>(ema20.map(p => [p.time as number, p.value]));
  const ema50ByTime = new Map<number, number>(ema50.map(p => [p.time as number, p.value]));
  const rsiByTime = new Map<number, number>(rsiSeries.map(p => [p.time as number, p.value]));
  const histByTime = new Map<number, number>(macd.histogram.map(p => [p.time as number, p.value]));

  const prefix = new Float64Array(candles.length + 1);
  for (let i = 0; i < candles.length; i++) prefix[i + 1] = prefix[i] + candles[i].close;

  const sortedFunding = [...fundingHistory]
    .map(f => ({
      time: f.time,
      apr: +f.fundingRate * 100 * 24 * 365,
      premPct: +f.premium * 100,
    }))
    .sort((a, b) => a.time - b.time);

  const out: RawFeatureBar[] = [];
  let fPtr = 0;
  const startBar = Math.max(52, longW);

  for (let i = startBar; i < candles.length; i++) {
    const c = candles[i];
    const tSec = c.time as number;
    const e20 = ema20ByTime.get(tSec);
    const e50 = ema50ByTime.get(tSec);
    const rsi = rsiByTime.get(tSec);
    const hist = histByTime.get(tSec);
    if (e20 === undefined || e50 === undefined || rsi === undefined || hist === undefined) {
      continue;
    }

    while (fPtr + 1 < sortedFunding.length && sortedFunding[fPtr + 1].time <= c.rawTimeMs) {
      fPtr++;
    }
    const fRec = sortedFunding[fPtr];

    const range = Math.max(1e-9, c.high - c.low);
    const bodyRatio = (c.close - c.open) / range;
    let volSum = 0;
    for (let k = Math.max(0, i - 19); k <= i; k++) volSum += candles[k].volume;
    const avgVol = Math.max(1e-9, volSum / 20);
    const relVol = Math.min(2.4, c.volume / avgVol);
    const fOrderflow = Math.max(-1, Math.min(1, bodyRatio * (0.65 + relVol * 0.25)));

    let fFunding = 0;
    if (fRec) {
      const aprNorm = Math.max(-1, Math.min(1, (fRec.apr - 10.95) / 55));
      const premNorm = Math.max(-1, Math.min(1, fRec.premPct / 0.15));
      fFunding = Math.max(-1, Math.min(1, aprNorm * 0.65 + premNorm * 0.35));
    } else if (market) {
      fFunding = Math.max(-1, Math.min(1, (market.fundingApr - 10.95) / 55));
    }

    const prev5Close = candles[Math.max(0, i - 5)].close;
    const mom5 = prev5Close > 0 ? ((c.close - prev5Close) / prev5Close) * 100 : 0;
    const liveWhaleAnchor = whaleCoinSkewPct !== null ? (whaleCoinSkewPct / 100) * 0.2 : 0;
    const fWhales = Math.max(
      -1,
      Math.min(1, (mom5 / 3) * 0.55 + (relVol - 1) * Math.sign(bodyRatio || 1) * 0.35 + liveWhaleAnchor)
    );

    const rsiCentered = (rsi - 50) / 30;
    const histNorm = c.close > 0 ? Math.max(-1, Math.min(1, (hist / c.close) * 400)) : 0;
    const fDivergence = Math.max(-1, Math.min(1, rsiCentered * 0.6 + histNorm * 0.4));

    const emaSpreadPct = e50 > 0 ? ((e20 - e50) / e50) * 100 : 0;
    const pxAbove20 = e20 > 0 ? ((c.close - e20) / e20) * 100 : 0;
    const fTrend = Math.max(-1, Math.min(1, emaSpreadPct * 0.45 + pxAbove20 * 0.35));

    const smaS = (prefix[i + 1] - prefix[i + 1 - shortW]) / shortW;
    const smaL = (prefix[i + 1] - prefix[i + 1 - longW]) / longW;
    const smaSpreadPct = smaL > 0 ? ((smaS - smaL) / smaL) * 100 : 0;
    const smaSignal: 0 | 1 = smaS > smaL ? 1 : 0;
    const fQuant = Math.max(-1, Math.min(1, (smaSignal === 1 ? 0.35 : -0.35) + (smaSpreadPct / 2.5) * 0.65));

    const hasLabel = i + horizonBars < candles.length;
    const fwdClose = hasLabel ? candles[i + horizonBars].close : c.close;
    const fwdRet = c.close > 0 ? (fwdClose - c.close) / c.close : 0;

    out.push({
      barIdx: i,
      timeMs: c.rawTimeMs,
      close: c.close,
      smaSignal,
      emaSpreadPct,
      x: [fOrderflow, fFunding, fWhales, fDivergence, fTrend, fQuant],
      y: fwdRet > 0 ? 1 : 0,
      hasLabel,
    });
  }

  return out;
}

export function runPyTorchMlBacktest(params: {
  coin: string;
  tf: string;
  candles: ParsedCandle[];
  fundingHistory: FundingHistoryItem[];
  market?: Market;
  whaleCoinSkewPct?: number | null;
  config: PyTorchMlSimConfig;
  shortWindow: number;
  longWindow: number;
}): PyTorchMlBacktestResult | null {
  const t0 = performance.now();
  const {
    coin,
    tf,
    candles,
    fundingHistory,
    market,
    whaleCoinSkewPct = null,
    config,
    shortWindow,
    longWindow,
  } = params;

  const bars = extractCausalFeatures({
    candles,
    fundingHistory,
    market,
    whaleCoinSkewPct,
    horizonBars: config.horizonBars,
    shortWindow,
    longWindow,
  });

  const labeledBars = bars.filter(b => b.hasLabel);
  if (labeledBars.length < 40 || bars.length < 45) return null;

  const splitFrac = Math.max(0.45, Math.min(0.85, config.trainSplitPct / 100));
  const trainCount = Math.max(25, Math.floor(labeledBars.length * splitFrac));
  if (bars.length - trainCount < 12) return null;

  const trainRows = labeledBars.slice(0, trainCount);
  // Out-of-sample rows include unlabeled tail bars up to the very latest live candle for live inference,
  // while equity simulation evaluates bar-to-bar close returns across all OOS bars.
  const oosBars = bars.slice(trainCount);
  const oosLabeled = labeledBars.slice(trainCount);

  // Strictly causal feature z-score standardization using TRAIN statistics only
  const F = 6;
  const mean = new Float64Array(F);
  const std = new Float64Array(F);
  for (const r of trainRows) {
    for (let j = 0; j < F; j++) mean[j] += r.x[j];
  }
  for (let j = 0; j < F; j++) mean[j] /= trainRows.length;

  for (const r of trainRows) {
    for (let j = 0; j < F; j++) {
      const d = r.x[j] - mean[j];
      std[j] += d * d;
    }
  }
  for (let j = 0; j < F; j++) {
    std[j] = Math.max(0.12, Math.sqrt(std[j] / Math.max(1, trainRows.length - 1)));
  }

  const normalize = (x: readonly number[]): number[] => {
    const res = new Array<number>(F);
    for (let j = 0; j < F; j++) {
      res[j] = Math.max(-3.5, Math.min(3.5, (x[j] - mean[j]) / std[j]));
    }
    return res;
  };

  const trainNorm = trainRows.map(r => ({ x: normalize(r.x), y: r.y }));
  const valNorm = (oosLabeled.length >= 6 ? oosLabeled : trainRows.slice(-10)).map(r => ({
    x: normalize(r.x),
    y: r.y,
  }));

  // Initialize PyTorch CustomAI 2-layer MLP: Linear(6 -> H) -> Activation -> Dropout -> Linear(H -> 1) -> Sigmoid
  const H = config.hiddenSize;
  const rng = mulberry32(42 + H * 13 + config.horizonBars * 7);
  const xavierScale1 = Math.sqrt(2 / (F + H));
  const xavierScale2 = Math.sqrt(1 / (H + 1));

  // W1: [H][F], b1: [H], W2: [H], b2: scalar
  const W1: number[][] = Array.from({ length: H }, () =>
    Array.from({ length: F }, () => (rng() * 2 - 1) * xavierScale1)
  );
  const b1: number[] = new Array(H).fill(0);
  const W2: number[] = Array.from({ length: H }, () => (rng() * 2 - 1) * xavierScale2);
  let b2 = 0;

  // Momentum buffers (SGD + momentum 0.85 for smooth convergence)
  const vW1: number[][] = Array.from({ length: H }, () => new Array(F).fill(0));
  const vb1: number[] = new Array(H).fill(0);
  const vW2: number[] = new Array(H).fill(0);
  let vb2 = 0;
  const momentum = 0.82;

  const evalLossAndAcc = (dataset: Array<{ x: number[]; y: number }>) => {
    let loss = 0;
    let correct = 0;
    for (const row of dataset) {
      let z2 = b2;
      for (let h = 0; h < H; h++) {
        let z1 = b1[h];
        const w1h = W1[h];
        for (let j = 0; j < F; j++) z1 += w1h[j] * row.x[j];
        const a1 = activate(z1, config.activation);
        z2 += W2[h] * a1;
      }
      const p = sigmoid(z2);
      loss += -(
        row.y * Math.log(Math.max(1e-7, p)) +
        (1 - row.y) * Math.log(Math.max(1e-7, 1 - p))
      );
      if ((p >= 0.5 ? 1 : 0) === row.y) correct++;
    }
    return {
      loss: dataset.length > 0 ? loss / dataset.length : 0,
      accPct: dataset.length > 0 ? (correct / dataset.length) * 100 : 50,
    };
  };

  const lossCurve: MlLossPoint[] = [];
  const totalEpochs = Math.max(10, Math.min(400, Math.round(config.epochs)));
  const checkpointStep = Math.max(1, Math.floor(totalEpochs / 16));
  const keepProb = Math.max(0.5, 1 - config.dropoutRate);

  for (let epoch = 0; epoch < totalEpochs; epoch++) {
    const gW1: number[][] = Array.from({ length: H }, () => new Array(F).fill(0));
    const gb1: number[] = new Array(H).fill(0);
    const gW2: number[] = new Array(H).fill(0);
    let gb2 = 0;
    let trainLossSum = 0;

    const z1Buf = new Float64Array(H);
    const a1Buf = new Float64Array(H);
    const maskBuf = new Float64Array(H);

    for (const row of trainNorm) {
      // Forward pass with inverted dropout
      let z2 = b2;
      for (let h = 0; h < H; h++) {
        let z1 = b1[h];
        const w1h = W1[h];
        for (let j = 0; j < F; j++) z1 += w1h[j] * row.x[j];
        const act = activate(z1, config.activation);
        const keep = config.dropoutRate <= 0.001 || rng() < keepProb ? 1 / keepProb : 0;
        z1Buf[h] = z1;
        a1Buf[h] = act * keep;
        maskBuf[h] = keep;
        z2 += W2[h] * a1Buf[h];
      }

      const pred = sigmoid(z2);
      const err = pred - row.y; // dL/dz2 for BCEWithLogits
      trainLossSum += -(
        row.y * Math.log(Math.max(1e-7, pred)) +
        (1 - row.y) * Math.log(Math.max(1e-7, 1 - pred))
      );

      // Backpropagation
      gb2 += err;
      for (let h = 0; h < H; h++) {
        gW2[h] += err * a1Buf[h];
        if (maskBuf[h] === 0) continue;
        const da1 = err * W2[h] * maskBuf[h];
        const dz1 = da1 * activateDeriv(z1Buf[h], a1Buf[h] / maskBuf[h], config.activation);
        gb1[h] += dz1;
        const gw1h = gW1[h];
        for (let j = 0; j < F; j++) {
          gw1h[j] += dz1 * row.x[j];
        }
      }
    }

    const n = trainNorm.length;
    const lr = config.learningRate;
    const l2 = config.l2Decay;

    const clipGrad = (g: number) => Math.max(-2.5, Math.min(2.5, g));

    vb2 = momentum * vb2 - lr * clipGrad(gb2 / n);
    b2 += vb2;

    for (let h = 0; h < H; h++) {
      const grad2 = clipGrad(gW2[h] / n + l2 * W2[h]);
      vW2[h] = momentum * vW2[h] - lr * grad2;
      W2[h] += vW2[h];

      const gradB1 = clipGrad(gb1[h] / n);
      vb1[h] = momentum * vb1[h] - lr * gradB1;
      b1[h] += vb1[h];

      for (let j = 0; j < F; j++) {
        const grad1 = clipGrad(gW1[h][j] / n + l2 * W1[h][j]);
        vW1[h][j] = momentum * vW1[h][j] - lr * grad1;
        W1[h][j] += vW1[h][j];
      }
    }

    if (epoch % checkpointStep === 0 || epoch === totalEpochs - 1) {
      const valEval = evalLossAndAcc(valNorm);
      lossCurve.push({
        epoch: epoch + 1,
        trainLoss: +(trainLossSum / n).toFixed(4),
        valLoss: +valEval.loss.toFixed(4),
        valAccPct: +valEval.accPct.toFixed(1),
      });
    }
  }

  const finalTrainEval = evalLossAndAcc(trainNorm);
  const finalOosEval = evalLossAndAcc(valNorm);

  const predictProbPct = (rawX: readonly number[]): number => {
    const x = normalize(rawX);
    let z2 = b2;
    for (let h = 0; h < H; h++) {
      let z1 = b1[h];
      const w1h = W1[h];
      for (let j = 0; j < F; j++) z1 += w1h[j] * x[j];
      z2 += W2[h] * activate(z1, config.activation);
    }
    return +(sigmoid(z2) * 100).toFixed(2);
  };

  // Run Out-of-Sample Bar-by-Bar Backtest (Position[t] = Signal[t-1], zero look-ahead)
  const slippageBps = Math.max(0, config.slippageBps ?? 2.0);
  const effectiveCostBps = Math.max(0, config.feeBps) + slippageBps;
  const feeRate = effectiveCostBps / 10_000;
  const useRegime = Boolean(config.useRegimeFilter);
  const probs = oosBars.map(b => predictProbPct(b.x));
  const rawSignals: Array<-1 | 0 | 1> = oosBars.map((b, idx) => {
    const p = probs[idx];
    if (p >= config.longThresholdPct) {
      if (config.requireSmaConfluence && b.smaSignal !== 1) return 0;
      if (useRegime && b.emaSpreadPct < -0.4) return 0;
      return 1;
    }
    if (config.allowShort && p <= config.shortThresholdPct) {
      if (config.requireSmaConfluence && b.smaSignal !== 0) return 0;
      if (useRegime && b.emaSpreadPct > 0.4) return 0;
      return -1;
    }
    return 0;
  });

  const equityCurve: MlEquityPoint[] = [];
  const trades: MlSimulatedTrade[] = [];
  let cumMarket = 1.0;
  let cumStrategy = 1.0;
  let peakStrategy = 1.0;
  let maxDd = 0;
  let activeBars = 0;
  let prevPos: -1 | 0 | 1 = 0;

  let activeTrade: {
    id: number;
    side: 'LONG' | 'SHORT';
    entryDate: string;
    entryPx: number;
    entryEquity: number;
    entryProbPct: number;
    entryBarIdx: number;
  } | null = null;
  let nextTradeId = 1;

  const stratReturns: number[] = [];

  for (let i = 0; i < oosBars.length; i++) {
    const bar = oosBars[i];
    const pos: -1 | 0 | 1 = i === 0 ? 0 : rawSignals[i - 1];
    const prevPx = i === 0 ? bar.close : oosBars[i - 1].close;
    const mktRet = i === 0 || prevPx <= 0 ? 0 : (bar.close - prevPx) / prevPx;

    let event: MlEquityPoint['event'] = null;
    const turnover = Math.abs(pos - prevPos);
    if (i > 0 && pos !== prevPos) {
      if (activeTrade) {
        const netRetPct =
          activeTrade.entryEquity > 0
            ? ((cumStrategy * (1 - feeRate) - activeTrade.entryEquity) / activeTrade.entryEquity) *
              100
            : 0;
        trades.push({
          id: activeTrade.id,
          side: activeTrade.side,
          entryDate: activeTrade.entryDate,
          exitDate: formatUtcDate(bar.timeMs, tf),
          entryPx: activeTrade.entryPx,
          exitPx: bar.close,
          entryProbPct: activeTrade.entryProbPct,
          barsHeld: i - activeTrade.entryBarIdx,
          netReturnPct: +netRetPct.toFixed(2),
        });
        activeTrade = null;
      }

      if (pos === 1) {
        event = 'LONG';
        activeTrade = {
          id: nextTradeId++,
          side: 'LONG',
          entryDate: formatUtcDate(bar.timeMs, tf),
          entryPx: bar.close,
          entryEquity: cumStrategy,
          entryProbPct: probs[i - 1],
          entryBarIdx: i,
        };
      } else if (pos === -1) {
        event = 'SHORT';
        activeTrade = {
          id: nextTradeId++,
          side: 'SHORT',
          entryDate: formatUtcDate(bar.timeMs, tf),
          entryPx: bar.close,
          entryEquity: cumStrategy,
          entryProbPct: probs[i - 1],
          entryBarIdx: i,
        };
      } else {
        event = 'EXIT';
      }
    }

    const stratRet = i === 0 ? 0 : mktRet * pos - turnover * feeRate;
    if (i > 0) {
      cumMarket *= 1 + mktRet;
      cumStrategy *= 1 + stratRet;
      stratReturns.push(stratRet);
    }
    if (pos !== 0) activeBars++;
    if (cumStrategy > peakStrategy) peakStrategy = cumStrategy;
    const ddPct = peakStrategy > 0 ? ((cumStrategy - peakStrategy) / peakStrategy) * 100 : 0;
    if (ddPct < maxDd) maxDd = ddPct;

    equityCurve.push({
      idx: i,
      timeMs: bar.timeMs,
      dateStr: formatUtcDate(bar.timeMs, tf),
      price: bar.close,
      mlProbPct: probs[i],
      smaSignal: bar.smaSignal,
      position: pos,
      cumMarket,
      cumStrategy,
      drawdownPct: ddPct,
      event,
    });

    prevPos = pos;
  }

  // Mark-to-market open trade at end of OOS simulation
  if (activeTrade) {
    const lastBar = oosBars[oosBars.length - 1];
    const netRetPct =
      activeTrade.entryEquity > 0
        ? ((cumStrategy - activeTrade.entryEquity) / activeTrade.entryEquity) * 100
        : 0;
    trades.push({
      id: activeTrade.id,
      side: activeTrade.side,
      entryDate: activeTrade.entryDate,
      exitDate: `${formatUtcDate(lastBar.timeMs, tf)} (Open)`,
      entryPx: activeTrade.entryPx,
      exitPx: lastBar.close,
      entryProbPct: activeTrade.entryProbPct,
      barsHeld: oosBars.length - 1 - activeTrade.entryBarIdx,
      netReturnPct: +netRetPct.toFixed(2),
    });
  }

  const barsPerYear =
    tf === '1h' ? 24 * 365 : tf === '4h' ? 6 * 365 : tf === '15m' ? 96 * 365 : 365;
  const meanR = stratReturns.length
    ? stratReturns.reduce((a, b) => a + b, 0) / stratReturns.length
    : 0;
  const varR =
    stratReturns.length > 1
      ? stratReturns.reduce((a, b) => a + (b - meanR) * (b - meanR), 0) / (stratReturns.length - 1)
      : 0;
  const stdR = Math.sqrt(varR);
  const oosSharpe = stdR > 1e-12 ? (meanR / stdR) * Math.sqrt(barsPerYear) : 0;

  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  for (const t of trades) {
    if (t.netReturnPct > 0) {
      wins++;
      grossWin += t.netReturnPct;
    } else {
      grossLoss += Math.abs(t.netReturnPct);
    }
  }
  const oosWinRatePct = trades.length > 0 ? (wins / trades.length) * 100 : 0;
  const oosProfitFactor =
    grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 4.0 : 1.0;

  // Compute effective signed & magnitude importance per input feature across hidden units
  const featureIds: Array<{ id: keyof CustomAiWeights; label: string }> = [
    { id: 'orderflow', label: 'Orderflow' },
    { id: 'funding', label: 'Funding & Basis' },
    { id: 'whales', label: 'Whales & Flow' },
    { id: 'divergence', label: 'RSI & MACD' },
    { id: 'trend', label: 'Trend EMA' },
    { id: 'quant', label: `Quant SMA(${shortWindow}/${longWindow})` },
  ];

  const signedRaw = new Array<number>(F).fill(0);
  const magRaw = new Array<number>(F).fill(0);
  for (let j = 0; j < F; j++) {
    let signedSum = 0;
    let magSum = 0;
    for (let h = 0; h < H; h++) {
      signedSum += W1[h][j] * W2[h];
      magSum += Math.abs(W1[h][j] * W2[h]);
    }
    signedRaw[j] = signedSum;
    magRaw[j] = Math.max(0.05, magSum);
  }
  const magTotal = magRaw.reduce((a, b) => a + b, 0) || 1;

  const wOrderflow = Math.max(5, Math.round((magRaw[0] / magTotal) * 100));
  const wFunding = Math.max(5, Math.round((magRaw[1] / magTotal) * 100));
  const wWhales = Math.max(5, Math.round((magRaw[2] / magTotal) * 100));
  const wDivergence = Math.max(5, Math.round((magRaw[3] / magTotal) * 100));
  const wTrend = Math.max(5, Math.round((magRaw[4] / magTotal) * 100));
  const wQuant = Math.max(5, 100 - (wOrderflow + wFunding + wWhales + wDivergence + wTrend));

  const weightArr = [wOrderflow, wFunding, wWhales, wDivergence, wTrend, wQuant];
  const featureImportance: MlFeatureImportance[] = featureIds.map((f, idx) => ({
    id: f.id,
    label: f.label,
    weightPct: weightArr[idx],
    signedCoef: +signedRaw[idx].toFixed(3),
  }));

  const oosStrategyReturnPct = (cumStrategy - 1) * 100;
  const oosMarketReturnPct = (cumMarket - 1) * 100;

  // Benchmark: SMA-Only Out-of-Sample return using identical fees & slippage
  let cumSmaOnly = 1.0;
  let prevSmaPos: 0 | 1 = 0;
  for (let i = 1; i < oosBars.length; i++) {
    const prevPx = oosBars[i - 1].close;
    const mktRet = prevPx > 0 ? (oosBars[i].close - prevPx) / prevPx : 0;
    const smaPos: 0 | 1 = oosBars[i - 1].smaSignal;
    const smaTurn = Math.abs(smaPos - prevSmaPos);
    cumSmaOnly *= 1 + (mktRet * smaPos - smaTurn * feeRate);
    prevSmaPos = smaPos;
  }
  const oosSmaOnlyReturnPct = (cumSmaOnly - 1) * 100;

  // Overfitting Gap Diagnostic (Train vs OOS accuracy)
  const overfittingGapPct = +(finalTrainEval.accPct - finalOosEval.accPct).toFixed(1);
  const overfittingLevel: 'rendah' | 'sedang' | 'tinggi' =
    overfittingGapPct > 16 ? 'tinggi' : overfittingGapPct > 8 ? 'sedang' : 'rendah';
  const overfittingVerdict =
    overfittingLevel === 'tinggi'
      ? `Risiko overfitting tinggi (selisih +${overfittingGapPct}%): model terlalu menghafal data lama. Kurangi Hidden Layer/Epochs atau naikkan L2 Decay.`
      : overfittingLevel === 'sedang'
      ? `Risiko overfitting sedang (selisih +${overfittingGapPct}%): pantau konsistensi fold Walk-Forward sebelum dipakai live.`
      : `Model cukup stabil (selisih ${overfittingGapPct >= 0 ? '+' : ''}${overfittingGapPct}%): kemampuan generalisasi data baru tergolong sehat.`;

  // 3-Fold Expanding Walk-Forward Validation (lightweight linear/MLP probe on chronological slices)
  const walkForwardFolds: WalkForwardFoldResult[] = [];
  const foldSlices: Array<[number, number]> = [
    [0.42, 0.62],
    [0.58, 0.78],
    [0.74, 0.96],
  ];
  const wfEpochs = Math.min(45, Math.max(25, Math.floor(totalEpochs * 0.4)));
  for (let fIdx = 0; fIdx < foldSlices.length; fIdx++) {
    const [trEndFrac, vaEndFrac] = foldSlices[fIdx];
    const fTrainEnd = Math.floor(labeledBars.length * trEndFrac);
    const fValEnd = Math.floor(labeledBars.length * vaEndFrac);
    const fTrain = labeledBars.slice(0, fTrainEnd);
    const fVal = labeledBars.slice(fTrainEnd, fValEnd);
    if (fTrain.length < 18 || fVal.length < 8) continue;

    // Fit fold mean/std strictly on fold train set
    const fm = new Float64Array(F);
    const fs = new Float64Array(F);
    for (const r of fTrain) for (let j = 0; j < F; j++) fm[j] += r.x[j];
    for (let j = 0; j < F; j++) fm[j] /= fTrain.length;
    for (const r of fTrain) {
      for (let j = 0; j < F; j++) {
        const d = r.x[j] - fm[j];
        fs[j] += d * d;
      }
    }
    for (let j = 0; j < F; j++) fs[j] = Math.max(0.12, Math.sqrt(fs[j] / Math.max(1, fTrain.length - 1)));
    const fNorm = (x: readonly number[]) =>
      x.map((v, j) => Math.max(-3.5, Math.min(3.5, (v - fm[j]) / fs[j])));

    // Fast regularized logistic perceptron on same causal features to verify directional stability across regimes
    const fRng = mulberry32(99 + fIdx * 31);
    const fw = Array.from({ length: F }, () => (fRng() * 2 - 1) * 0.15);
    let fb = 0;
    const fTrainN = fTrain.map(r => ({ x: fNorm(r.x), y: r.y }));
    for (let ep = 0; ep < wfEpochs; ep++) {
      const gw = new Float64Array(F);
      let gb = 0;
      for (const row of fTrainN) {
        let z = fb;
        for (let j = 0; j < F; j++) z += fw[j] * row.x[j];
        const e = sigmoid(z) - row.y;
        gb += e;
        for (let j = 0; j < F; j++) gw[j] += e * row.x[j];
      }
      fb -= config.learningRate * (gb / fTrainN.length);
      for (let j = 0; j < F; j++) {
        fw[j] -= config.learningRate * (gw[j] / fTrainN.length + config.l2Decay * fw[j]);
      }
    }

    let fCorrect = 0;
    let fEq = 1.0;
    let fPrevPos: -1 | 0 | 1 = 0;
    let fWins = 0;
    let fTrades = 0;
    for (let i = 0; i < fVal.length; i++) {
      const nx = fNorm(fVal[i].x);
      let z = fb;
      for (let j = 0; j < F; j++) z += fw[j] * nx[j];
      const pPct = sigmoid(z) * 100;
      if ((pPct >= 50 ? 1 : 0) === fVal[i].y) fCorrect++;
      const sig: -1 | 0 | 1 =
        pPct >= config.longThresholdPct
          ? 1
          : config.allowShort && pPct <= config.shortThresholdPct
          ? -1
          : 0;
      if (i > 0) {
        const prevClose = fVal[i - 1].close;
        const rMkt = prevClose > 0 ? (fVal[i].close - prevClose) / prevClose : 0;
        const turn = Math.abs(sig - fPrevPos);
        const rStrat = rMkt * fPrevPos - turn * feeRate;
        fEq *= 1 + rStrat;
        if (fPrevPos !== 0) {
          fTrades++;
          if (rStrat > 0) fWins++;
        }
      }
      fPrevPos = sig;
    }

    walkForwardFolds.push({
      fold: walkForwardFolds.length + 1,
      trainSamples: fTrain.length,
      valSamples: fVal.length,
      valAccPct: +((fCorrect / fVal.length) * 100).toFixed(1),
      valReturnPct: +((fEq - 1) * 100).toFixed(2),
      valWinRatePct: fTrades > 0 ? +((fWins / fTrades) * 100).toFixed(0) : 0,
    });
  }

  const walkForwardAvgAccPct = walkForwardFolds.length
    ? +(
        walkForwardFolds.reduce((s, f) => s + f.valAccPct, 0) / walkForwardFolds.length
      ).toFixed(1)
    : +finalOosEval.accPct.toFixed(1);
  const walkForwardAvgReturnPct = walkForwardFolds.length
    ? +(
        walkForwardFolds.reduce((s, f) => s + f.valReturnPct, 0) / walkForwardFolds.length
      ).toFixed(2)
    : +oosStrategyReturnPct.toFixed(2);
  const positiveFolds = walkForwardFolds.filter(f => f.valAccPct >= 50 || f.valReturnPct >= 0).length;
  const walkForwardConsistencyPct = walkForwardFolds.length
    ? Math.round((positiveFolds / walkForwardFolds.length) * 100)
    : 0;

  const latestSignalRaw = rawSignals[rawSignals.length - 1];
  const latestSignal: 'LONG' | 'SHORT' | 'CASH' =
    latestSignalRaw === 1 ? 'LONG' : latestSignalRaw === -1 ? 'SHORT' : 'CASH';

  return {
    coin,
    tf,
    config,
    shortWindow,
    longWindow,
    totalSamples: bars.length,
    trainSamples: trainRows.length,
    oosSamples: oosBars.length,
    oosStartDate: equityCurve[0]?.dateStr ?? '—',
    oosEndDate: equityCurve[equityCurve.length - 1]?.dateStr ?? '—',
    trainAccuracyPct: +finalTrainEval.accPct.toFixed(1),
    oosAccuracyPct: +finalOosEval.accPct.toFixed(1),
    oosStrategyReturnPct: +oosStrategyReturnPct.toFixed(2),
    oosMarketReturnPct: +oosMarketReturnPct.toFixed(2),
    oosSmaOnlyReturnPct: +oosSmaOnlyReturnPct.toFixed(2),
    oosAlphaPct: +(oosStrategyReturnPct - oosMarketReturnPct).toFixed(2),
    oosSharpe: +oosSharpe.toFixed(2),
    oosMaxDrawdownPct: +maxDd.toFixed(2),
    oosWinRatePct: +oosWinRatePct.toFixed(1),
    oosProfitFactor: +Math.min(9.99, oosProfitFactor).toFixed(2),
    tradeCount: trades.length,
    timeInMarketPct: oosBars.length ? +((activeBars / oosBars.length) * 100).toFixed(1) : 0,
    latestProbPct: probs[probs.length - 1] ?? 50,
    latestSignal,
    effectiveCostBps: +effectiveCostBps.toFixed(1),
    overfittingGapPct,
    overfittingLevel,
    overfittingVerdict,
    walkForwardFolds,
    walkForwardAvgAccPct,
    walkForwardAvgReturnPct,
    walkForwardConsistencyPct,
    lossCurve,
    equityCurve,
    trades: [...trades].reverse(),
    featureImportance,
    learnedWeights: {
      orderflow: wOrderflow,
      funding: wFunding,
      whales: wWhales,
      divergence: wDivergence,
      trend: wTrend,
      quant: wQuant,
    },
    featureCoefficients: {
      orderflow: +signedRaw[0].toFixed(3),
      funding: +signedRaw[1].toFixed(3),
      whales: +signedRaw[2].toFixed(3),
      divergence: +signedRaw[3].toFixed(3),
      trend: +signedRaw[4].toFixed(3),
      quant: +signedRaw[5].toFixed(3),
    },
    elapsedMs: +(performance.now() - t0).toFixed(1),
  };
}

export function buildOnChainModelFromSimulation(
  res: PyTorchMlBacktestResult,
  fundingSamplesUsed: number,
  whaleBiasInjected: boolean
): OnChainTrainedModel {
  return {
    id: `sim-pytorch-${res.coin}-${res.tf}-${Date.now()}`,
    coin: res.coin,
    tf: res.tf,
    trainedAt: Date.now(),
    horizonBars: res.config.horizonBars,
    sampleBars: res.totalSamples,
    trainSamples: res.trainSamples,
    valSamples: res.oosSamples,
    fundingSamplesUsed,
    whaleBiasInjected,
    trainAccuracyPct: res.trainAccuracyPct,
    validationAccuracyPct: res.oosAccuracyPct,
    winRatePct: res.oosWinRatePct,
    profitFactor: res.oosProfitFactor,
    learnedWeights: res.learnedWeights,
    featureCoefficients: res.featureCoefficients,
    quantStrategyReturnPct: res.oosStrategyReturnPct,
    quantMarketReturnPct: res.oosMarketReturnPct,
    quantAlphaPct: res.oosAlphaPct,
    lossCurve: res.lossCurve.map(l => l.valLoss),
  };
}

export interface AutoTuneCandidate {
  config: PyTorchMlSimConfig;
  result: PyTorchMlBacktestResult;
}

export function autoTunePyTorchMlConfig(params: {
  coin: string;
  tf: string;
  candles: ParsedCandle[];
  fundingHistory: FundingHistoryItem[];
  market?: Market;
  whaleCoinSkewPct?: number | null;
  baseConfig: PyTorchMlSimConfig;
  shortWindow: number;
  longWindow: number;
}): { best: AutoTuneCandidate; testedCount: number } | null {
  const {
    coin,
    tf,
    candles,
    fundingHistory,
    market,
    whaleCoinSkewPct = null,
    baseConfig,
    shortWindow,
    longWindow,
  } = params;

  const hiddenOpts: Array<4 | 8 | 16> = [4, 8, 16];
  const lrOpts = [0.04, 0.09, 0.16];
  const threshOpts = [56, 62, 68];

  let best: AutoTuneCandidate | null = null;
  let bestScore = -Infinity;
  let testedCount = 0;

  for (const hiddenSize of hiddenOpts) {
    for (const learningRate of lrOpts) {
      for (const longThresholdPct of threshOpts) {
        const candidateCfg: PyTorchMlSimConfig = {
          ...baseConfig,
          hiddenSize,
          learningRate,
          longThresholdPct,
          shortThresholdPct: Math.max(15, 100 - longThresholdPct),
          epochs: Math.min(100, Math.max(60, baseConfig.epochs)),
        };
        const res = runPyTorchMlBacktest({
          coin,
          tf,
          candles,
          fundingHistory,
          market,
          whaleCoinSkewPct,
          config: candidateCfg,
          shortWindow,
          longWindow,
        });
        if (!res) continue;
        testedCount++;
        // Composite objective: OOS Sharpe + Alpha/15 + WinRate bonus - Drawdown penalty (penalize 0 trades)
        const tradePenalty = res.tradeCount < 2 ? -25 : 0;
        const objective =
          res.oosSharpe * 2.2 +
          res.oosAlphaPct * 0.15 +
          (res.oosWinRatePct - 50) * 0.08 +
          res.oosMaxDrawdownPct * 0.1 +
          tradePenalty;

        if (objective > bestScore) {
          bestScore = objective;
          best = { config: candidateCfg, result: res };
        }
      }
    }
  }

  return best ? { best, testedCount } : null;
}

export function buildPyTorchMlBacktestScript(params: {
  coin: string;
  tf: string;
  cfg: PyTorchMlSimConfig;
  shortWindow: number;
  longWindow: number;
}): string {
  const { coin, tf, cfg, shortWindow, longWindow } = params;
  const actClass =
    cfg.activation === 'gelu'
      ? 'nn.GELU()'
      : cfg.activation === 'tanh'
      ? 'nn.Tanh()'
      : 'nn.ReLU()';

  return `import torch
import torch.nn as nn
import numpy as np
import pandas as pd

# ==========================================================
# HyperScope Automated PyTorch ML + Quant Backtest Simulator
# Market: ${coin}-PERP (${tf}) | SMA(${shortWindow}/${longWindow})
# ==========================================================
class CustomQuantAI(nn.Module):
    def __init__(self, in_features=6, hidden_dim=${cfg.hiddenSize}, dropout=${cfg.dropoutRate.toFixed(2)}):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(in_features, hidden_dim),
            ${actClass},
            nn.Dropout(dropout),
            nn.Linear(hidden_dim, 1),
            nn.Sigmoid()
        )

    def forward(self, x):
        return self.net(x)

# 1. Hyperparameters
EPOCHS = ${cfg.epochs}
LR = ${cfg.learningRate}
WEIGHT_DECAY = ${cfg.l2Decay}
TRAIN_SPLIT = ${(cfg.trainSplitPct / 100).toFixed(2)}
HORIZON_BARS = ${cfg.horizonBars}
LONG_THRESHOLD = ${(cfg.longThresholdPct / 100).toFixed(2)}
SHORT_THRESHOLD = ${(cfg.shortThresholdPct / 100).toFixed(2)}
ALLOW_SHORT = ${cfg.allowShort ? 'True' : 'False'}
FEE_RATE = ${(cfg.feeBps / 10000).toFixed(6)}

# 2. Training Loop (Chronological Walk-Forward Split)
model = CustomQuantAI()
optimizer = torch.optim.SGD(model.parameters(), lr=LR, momentum=0.82, weight_decay=WEIGHT_DECAY)
criterion = nn.BCELoss()

def train_and_backtest(X_all: np.ndarray, closes: np.ndarray, y_all: np.ndarray):
    split = int(len(X_all) * TRAIN_SPLIT)
    mean, std = X_all[:split].mean(axis=0), np.maximum(0.12, X_all[:split].std(axis=0))
    X_train = torch.tensor((X_all[:split] - mean) / std, dtype=torch.float32)
    y_train = torch.tensor(y_all[:split].reshape(-1, 1), dtype=torch.float32)
    X_oos = torch.tensor((X_all[split:] - mean) / std, dtype=torch.float32)

    model.train()
    for epoch in range(EPOCHS):
        optimizer.zero_grad()
        pred = model(X_train)
        loss = criterion(pred, y_train)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 2.5)
        optimizer.step()

    model.eval()
    with torch.no_grad():
        probs = model(X_oos).numpy().flatten()

    # Shifted 1-bar signal execution (no look-ahead bias)
    sig = np.where(probs >= LONG_THRESHOLD, 1, np.where(ALLOW_SHORT & (probs <= SHORT_THRESHOLD), -1, 0))
    pos = np.roll(sig, 1); pos[0] = 0
    oos_ret = pd.Series(closes[split:]).pct_change().fillna(0).to_numpy()
    turnover = np.abs(np.diff(pos, prepend=0))
    strat_ret = oos_ret * pos - turnover * FEE_RATE
    cum_strat = np.cumprod(1 + strat_ret)
    print(f"OOS Strategy Return: {(cum_strat[-1] - 1) * 100:.2f}%")
`;
}
