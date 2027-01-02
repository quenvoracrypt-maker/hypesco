export interface RawDailyCandle {
  t: number; // open ms
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface Btc4yConfig {
  equityUsd: number;
  leverage: number;
  fastWindow: number;
  slowWindow: number;
  slRoePct: number; // default 10
  tpRoePct: number; // default 20
  beTriggerRoePct: number; // default 10
  riskMode: 'conservative' | 'balanced' | 'aggressive';
  feeRoundTripPct: number; // default 0.09%
}

export interface Btc4ySimTrade {
  id: number;
  side: 'LONG' | 'SHORT';
  sizeMultiplier: 0.5 | 1;
  entryTimeMs: number;
  exitTimeMs: number;
  entryPx: number;
  exitPx: number;
  slPx: number;
  tpPx: number;
  beTriggered: boolean;
  exitReason: 'TP_HIT' | 'BE_HIT' | 'SL_HIT' | 'EOD';
  roePct: number;
  pnlUsd: number;
  equityAfter: number;
  pytorchScore: number;
  broto1Score: number;
  broto2Safety: number;
}

export interface Btc4yEquityPoint {
  date: string;
  ts: number;
  price: number;
  strategyEq: number;
  smaOnlyEq: number;
  buyHoldEq: number;
}

export interface Btc4yBacktestResult {
  coin: string;
  barsCount: number;
  startDate: string;
  endDate: string;
  startPx: number;
  endPx: number;
  initialEquity: number;
  finalEquity: number;
  totalReturnPct: number;
  buyHoldReturnPct: number;
  smaOnlyReturnPct: number;
  alphaVsBuyHoldPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  expectancyUsd: number;
  totalTrades: number;
  tpCount: number;
  beCount: number;
  slCount: number;
  eodCount: number;
  vetoedSignals: number;
  sizeDownTrades: number;
  curve: Btc4yEquityPoint[];
  trades: Btc4ySimTrade[];
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-clamp(x, -12, 12)));
}

function fmtIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Fetches real 4-year daily BTC historical candles directly from Hyperliquid L1 info API.
 */
export async function fetchBtc4YearDailyCandles(): Promise<RawDailyCandle[]> {
  const endTime = Date.now();
  const startTime = endTime - 4 * 365 * 24 * 3600 * 1000;
  const resp = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'candleSnapshot',
      req: { coin: 'BTC', interval: '1d', startTime, endTime },
    }),
  });
  if (!resp.ok) {
    throw new Error(`Gagal mengambil candle historis BTC (HTTP ${resp.status})`);
  }
  const data = await resp.json();
  if (!Array.isArray(data) || data.length < 60) {
    throw new Error('Data candle historis 4 tahun BTC tidak mencukupi.');
  }
  return data
    .map((d: Record<string, unknown>) => ({
      t: Number(d.t),
      o: Number(d.o),
      h: Number(d.h),
      l: Number(d.l),
      c: Number(d.c),
      v: Number(d.v || 0),
    }))
    .filter(c => Number.isFinite(c.t) && c.c > 0 && c.h >= c.l)
    .sort((a, b) => a.t - b.t);
}

function calcSma(closes: number[], idx: number, period: number): number {
  if (idx + 1 < period) return closes[idx];
  let sum = 0;
  for (let i = idx - period + 1; i <= idx; i++) sum += closes[i];
  return sum / period;
}

function calcRsi(closes: number[], idx: number, period = 14): number {
  if (idx < period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function calcRealizedVolPct(closes: number[], idx: number, lookback = 14): number {
  const start = Math.max(1, idx - lookback + 1);
  const rets: number[] = [];
  for (let i = start; i <= idx; i++) {
    if (closes[i - 1] > 0) rets.push((closes[i] - closes[i - 1]) / closes[i - 1]);
  }
  if (!rets.length) return 2.0;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
  return clamp(Math.sqrt(variance) * 100, 0.2, 20);
}

/**
 * Zero-lookahead bar-by-bar simulation of the strict 3-Gate model (PyTorch + broto1 + broto2)
 * on real 4-year daily BTC candles with strict -10% SL / +20% TP / +10% Auto Breakeven ROE.
 */
export function runBtc4YearThreeAiSimulation(
  candles: RawDailyCandle[],
  cfg: Btc4yConfig
): Btc4yBacktestResult {
  const closes = candles.map(c => c.c);
  const startIdx = Math.max(cfg.slowWindow + 2, 32);

  const modeShift =
    cfg.riskMode === 'conservative'
      ? { penaltyMult: 1.25, safetyFloor: 50, thresh: 66 }
      : cfg.riskMode === 'aggressive'
      ? { penaltyMult: 0.78, safetyFloor: 38, thresh: 55 }
      : { penaltyMult: 1.0, safetyFloor: 42, thresh: 60 };

  const leverage = clamp(cfg.leverage, 1, 20);
  const slMove = (cfg.slRoePct / 100) / leverage;
  const tpMove = (cfg.tpRoePct / 100) / leverage;
  const beMove = (cfg.beTriggerRoePct / 100) / leverage;
  const roundTripFeeRate = cfg.feeRoundTripPct / 100;

  // Online-learning weights for broto1 (updated strictly from past realized bars & closed trades)
  let wTrend = 0.85;
  let wMom = 0.62;
  let wVol = 0.35;
  let wBias = 0.0;
  const lr = 0.06;

  let equity = cfg.equityUsd;
  let peakEquity = equity;
  let maxDdPct = 0;

  let smaOnlyEq = cfg.equityUsd;
  let smaOnlyPos = false;
  const basePx = closes[startIdx];

  let lossStreak = 0;
  let vetoedSignals = 0;
  let sizeDownTrades = 0;
  let tradeSeq = 0;

  const trades: Btc4ySimTrade[] = [];
  const curve: Btc4yEquityPoint[] = [];

  interface OpenSimPos {
    side: 'LONG' | 'SHORT';
    sizeMultiplier: 0.5 | 1;
    entryTimeMs: number;
    entryPx: number;
    slPx: number;
    origSlPx: number;
    tpPx: number;
    beTriggerPx: number;
    beTriggered: boolean;
    notionalUsd: number;
    marginUsd: number;
    pytorchScore: number;
    broto1Score: number;
    broto2Safety: number;
  }

  let openPos: OpenSimPos | null = null;

  const closeTrade = (pos: OpenSimPos, exitPx: number, exitTimeMs: number, reason: Btc4ySimTrade['exitReason']) => {
    const dir = pos.side === 'LONG' ? 1 : -1;
    const rawMovePct = (exitPx - pos.entryPx) / pos.entryPx;
    const grossPnl = dir * rawMovePct * pos.notionalUsd;
    const feeUsd = pos.notionalUsd * roundTripFeeRate;
    const netPnl = grossPnl - feeUsd;
    const roePct = pos.marginUsd > 0 ? (netPnl / pos.marginUsd) * 100 : 0;

    equity = Math.max(1, equity + netPnl);
    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    if (netPnl < 0) lossStreak += 1;
    else lossStreak = 0;

    // Reinforcement feedback to broto1 weights
    const reward = netPnl >= 0 ? 0.04 : -0.05;
    wTrend = clamp(wTrend + reward * (pos.side === 'LONG' ? 0.5 : -0.5), -1.8, 1.8);

    tradeSeq += 1;
    trades.push({
      id: tradeSeq,
      side: pos.side,
      sizeMultiplier: pos.sizeMultiplier,
      entryTimeMs: pos.entryTimeMs,
      exitTimeMs,
      entryPx: pos.entryPx,
      exitPx,
      slPx: pos.slPx,
      tpPx: pos.tpPx,
      beTriggered: pos.beTriggered,
      exitReason: reason,
      roePct: +roePct.toFixed(2),
      pnlUsd: +netPnl.toFixed(2),
      equityAfter: +equity.toFixed(2),
      pytorchScore: pos.pytorchScore,
      broto1Score: pos.broto1Score,
      broto2Safety: pos.broto2Safety,
    });
  };

  for (let i = startIdx; i < candles.length; i++) {
    const bar = candles[i];
    const prevClose = closes[i - 1];

    // Update SMA-only benchmark (1x unlevered long/cash for fair reference)
    if (smaOnlyPos && prevClose > 0) {
      smaOnlyEq *= bar.c / prevClose;
    }

    // 1. Check active position against today's real OHLC high/low (conservative: SL/BE checked before TP if both touched)
    if (openPos) {
      const p = openPos;
      if (p.side === 'LONG') {
        if (bar.l <= p.slPx) {
          closeTrade(p, p.slPx, bar.t, p.beTriggered ? 'BE_HIT' : 'SL_HIT');
          openPos = null;
        } else {
          if (!p.beTriggered && bar.h >= p.beTriggerPx) {
            p.beTriggered = true;
            p.slPx = p.entryPx; // Lock Stop Loss at exact Breakeven
          }
          if (bar.h >= p.tpPx) {
            closeTrade(p, p.tpPx, bar.t, 'TP_HIT');
            openPos = null;
          }
        }
      } else {
        if (bar.h >= p.slPx) {
          closeTrade(p, p.slPx, bar.t, p.beTriggered ? 'BE_HIT' : 'SL_HIT');
          openPos = null;
        } else {
          if (!p.beTriggered && bar.l <= p.beTriggerPx) {
            p.beTriggered = true;
            p.slPx = p.entryPx; // Lock Stop Loss at exact Breakeven
          }
          if (bar.l <= p.tpPx) {
            closeTrade(p, p.tpPx, bar.t, 'TP_HIT');
            openPos = null;
          }
        }
      }
    }

    // 2. Online SGD step for broto1 using strictly past bar (i - 3 -> i)
    if (i >= startIdx + 3) {
      const pxPast = closes[i - 3];
      const y = bar.c > pxPast ? 1 : 0;
      const fTrendPast = clamp((pxPast - closes[Math.max(0, i - 11)]) / closes[Math.max(0, i - 11)] * 10, -1, 1);
      const fMomPast = clamp((pxPast - closes[Math.max(0, i - 6)]) / closes[Math.max(0, i - 6)] * 15, -1, 1);
      const volPast = calcRealizedVolPct(closes, i - 3, 14);
      const fVolPast = clamp((2.5 - volPast) / 3.0, -1, 1);

      const pred = sigmoid(wTrend * fTrendPast + wMom * fMomPast + wVol * fVolPast + wBias);
      const err = y - pred;
      const l2 = 0.006;
      wTrend = clamp(wTrend + lr * (err * fTrendPast - l2 * wTrend), -1.8, 1.8);
      wMom = clamp(wMom + lr * (err * fMomPast - l2 * wMom), -1.8, 1.8);
      wVol = clamp(wVol + lr * (err * fVolPast - l2 * wVol), -1.8, 1.8);
      wBias = clamp(wBias + lr * 0.25 * err, -0.6, 0.6);
    }

    // 3. Compute Gate 1 (AI PyTorch + Quant SMA), Gate 2 (broto1), Gate 3 (broto2)
    const smaFast = calcSma(closes, i, cfg.fastWindow);
    const smaSlow = calcSma(closes, i, cfg.slowWindow);
    const smaSpreadPct = smaSlow > 0 ? ((smaFast - smaSlow) / smaSlow) * 100 : 0;
    const smaBull = smaFast > smaSlow;
    smaOnlyPos = smaBull;

    const rsi = calcRsi(closes, i, 14);
    const volPct = calcRealizedVolPct(closes, i, 14);
    const rangePct = bar.c > 0 ? ((bar.h - bar.l) / bar.c) * 100 : 0;

    // Gate 1: PyTorch + Quant SMA score (0..100)
    const trendFeat = clamp(smaSpreadPct / 6.0, -1, 1);
    const momFeat = clamp((rsi - 50) / 22.0, -1, 1);
    const volFeat = clamp((2.8 - volPct) / 3.5, -1, 1);
    const barBias = bar.c >= bar.o ? 0.25 : -0.25;
    const pytorchScore = Math.round(
      sigmoid(trendFeat * 1.35 + momFeat * 0.95 + barBias * 0.6 + volFeat * 0.35) * 100
    );

    const gate1Side: 'LONG' | 'SHORT' | null =
      smaBull && pytorchScore >= 58
        ? 'LONG'
        : !smaBull && pytorchScore <= 42 && smaSpreadPct < -0.5
        ? 'SHORT'
        : null;

    // Gate 2: broto1 online logistic model
    const broto1Raw = sigmoid(wTrend * trendFeat + wMom * momFeat + wVol * volFeat + wBias) * 100;
    const broto1Score = Math.round(broto1Raw * 0.65 + pytorchScore * 0.35);
    const gate2Aligned =
      gate1Side === 'LONG'
        ? broto1Score >= 58
        : gate1Side === 'SHORT'
        ? broto1Score <= 42
        : false;

    // Gate 3: broto2 Risk & Regime Critic
    let penalty = 0;
    if (volPct > 3.2) penalty += (volPct - 3.0) * 6.5 * modeShift.penaltyMult;
    if (rangePct > 7.5) penalty += 14 * modeShift.penaltyMult;
    if (lossStreak >= 2) penalty += lossStreak * 6 * modeShift.penaltyMult;
    if ((gate1Side === 'LONG' && rsi > 76) || (gate1Side === 'SHORT' && rsi < 24)) {
      penalty += 18 * modeShift.penaltyMult;
    }
    const broto2Safety = Math.round(clamp(100 - penalty, 5, 100));
    const conviction = Math.round(clamp(Math.abs(broto1Score - 50) * 1.1 + broto2Safety * 0.45, 0, 100));

    if (!openPos && gate1Side && gate2Aligned) {
      if (broto2Safety < modeShift.safetyFloor || conviction < modeShift.thresh - 8) {
        vetoedSignals += 1;
      } else {
        const sizeMultiplier: 0.5 | 1 =
          broto2Safety < 68 || conviction < modeShift.thresh ? 0.5 : 1;
        if (sizeMultiplier === 0.5) sizeDownTrades += 1;

        // Allocate fixed 25% of current equity as margin per trade (capped tightly for realistic drawdown)
        const marginUsd = equity * 0.25 * sizeMultiplier;
        const notionalUsd = marginUsd * leverage;
        const entryPx = bar.c;
        const slPx = gate1Side === 'LONG' ? entryPx * (1 - slMove) : entryPx * (1 + slMove);
        const tpPx = gate1Side === 'LONG' ? entryPx * (1 + tpMove) : entryPx * (1 - tpMove);
        const beTriggerPx =
          gate1Side === 'LONG' ? entryPx * (1 + beMove) : entryPx * (1 - beMove);

        openPos = {
          side: gate1Side,
          sizeMultiplier,
          entryTimeMs: bar.t,
          entryPx,
          slPx,
          origSlPx: slPx,
          tpPx,
          beTriggerPx,
          beTriggered: false,
          notionalUsd,
          marginUsd,
          pytorchScore,
          broto1Score,
          broto2Safety,
        };
      }
    }

    // Record equity curve (downsample gently every 3 bars + last bar for crisp Recharts perf)
    if (i === startIdx || i === candles.length - 1 || (i - startIdx) % 3 === 0) {
      const unrealized = openPos
        ? (openPos.side === 'LONG' ? 1 : -1) *
          ((bar.c - openPos.entryPx) / openPos.entryPx) *
          openPos.notionalUsd
        : 0;
      const stratEq = Math.max(1, equity + unrealized);
      const bhEq = basePx > 0 ? cfg.equityUsd * (bar.c / basePx) : cfg.equityUsd;
      curve.push({
        date: fmtIsoDate(bar.t),
        ts: bar.t,
        price: +bar.c.toFixed(2),
        strategyEq: +stratEq.toFixed(2),
        smaOnlyEq: +smaOnlyEq.toFixed(2),
        buyHoldEq: +bhEq.toFixed(2),
      });
    }
  }

  // Close remaining open trade at End-of-Data
  if (openPos) {
    const last = candles[candles.length - 1];
    closeTrade(openPos, last.c, last.t, 'EOD');
  }

  const tpCount = trades.filter(t => t.exitReason === 'TP_HIT').length;
  const beCount = trades.filter(t => t.exitReason === 'BE_HIT').length;
  const slCount = trades.filter(t => t.exitReason === 'SL_HIT').length;
  const eodCount = trades.filter(t => t.exitReason === 'EOD').length;
  const winTrades = trades.filter(t => t.pnlUsd > 0);
  const lossTrades = trades.filter(t => t.pnlUsd < 0);
  const grossWin = winTrades.reduce((s, t) => s + t.pnlUsd, 0);
  const grossLoss = Math.abs(lossTrades.reduce((s, t) => s + t.pnlUsd, 0));

  const totalReturnPct = ((equity - cfg.equityUsd) / cfg.equityUsd) * 100;
  const buyHoldReturnPct =
    basePx > 0 ? ((closes[closes.length - 1] - basePx) / basePx) * 100 : 0;
  const smaOnlyReturnPct = ((smaOnlyEq - cfg.equityUsd) / cfg.equityUsd) * 100;

  return {
    coin: 'BTC',
    barsCount: candles.length,
    startDate: fmtIsoDate(candles[startIdx].t),
    endDate: fmtIsoDate(candles[candles.length - 1].t),
    startPx: basePx,
    endPx: closes[closes.length - 1],
    initialEquity: cfg.equityUsd,
    finalEquity: +equity.toFixed(2),
    totalReturnPct: +totalReturnPct.toFixed(2),
    buyHoldReturnPct: +buyHoldReturnPct.toFixed(2),
    smaOnlyReturnPct: +smaOnlyReturnPct.toFixed(2),
    alphaVsBuyHoldPct: +(totalReturnPct - buyHoldReturnPct).toFixed(2),
    maxDrawdownPct: +maxDdPct.toFixed(2),
    winRatePct: trades.length > 0 ? +((winTrades.length / trades.length) * 100).toFixed(1) : 0,
    profitFactor: grossLoss > 0 ? +(grossWin / grossLoss).toFixed(2) : grossWin > 0 ? 9.99 : 0,
    expectancyUsd: trades.length > 0 ? +((equity - cfg.equityUsd) / trades.length).toFixed(2) : 0,
    totalTrades: trades.length,
    tpCount,
    beCount,
    slCount,
    eodCount,
    vetoedSignals,
    sizeDownTrades,
    curve,
    trades: [...trades].reverse(),
  };
}
