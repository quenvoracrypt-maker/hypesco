import type { SeriesMarker, Time } from 'lightweight-charts';
import type { CandleItem, FundingHistoryItem, L2BookData, Market, TradeItem } from './api';

export interface ParsedCandle {
  time: Time;
  rawTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function parseCandles(list: CandleItem[]): ParsedCandle[] {
  const byTs = new Map<number, ParsedCandle>();
  for (const k of list) {
    const sec = Math.floor(k.t / 1000);
    byTs.set(sec, {
      time: sec as Time,
      rawTimeMs: k.t,
      open: +k.o,
      high: +k.h,
      low: +k.l,
      close: +k.c,
      volume: +(k.v || 0),
    });
  }
  return Array.from(byTs.values()).sort((a, b) => (a.time as number) - (b.time as number));
}

export function computeHeikinAshi(candles: ParsedCandle[]): ParsedCandle[] {
  if (!candles.length) return [];
  const out: ParsedCandle[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen =
      i === 0 ? (c.open + c.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    out.push({
      ...c,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
    });
  }
  return out;
}

export function computeEMA(candles: ParsedCandle[], period: number): Array<{ time: Time; value: number }> {
  if (candles.length < period) return [];
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += candles[i].close;
  }
  let ema = sum / period;
  const out: Array<{ time: Time; value: number }> = [
    { time: candles[period - 1].time, value: ema },
  ];
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time, value: ema });
  }
  return out;
}

export function computeSessionVWAP(candles: ParsedCandle[]): Array<{ time: Time; value: number }> {
  if (!candles.length) return [];
  let currentDay = -1;
  let cumPV = 0;
  let cumV = 0;
  const out: Array<{ time: Time; value: number }> = [];

  for (const c of candles) {
    const day = Math.floor(c.rawTimeMs / 86400000);
    if (day !== currentDay) {
      currentDay = day;
      cumPV = 0;
      cumV = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = c.volume > 0 ? c.volume : 0;
    cumPV += typical * vol;
    cumV += vol;
    out.push({
      time: c.time,
      value: cumV > 0 ? cumPV / cumV : typical,
    });
  }
  return out;
}

export function computeBollingerBands(
  candles: ParsedCandle[],
  period = 20,
  mult = 2
): {
  upper: Array<{ time: Time; value: number }>;
  lower: Array<{ time: Time; value: number }>;
} {
  const upper: Array<{ time: Time; value: number }> = [];
  const lower: Array<{ time: Time; value: number }> = [];
  if (candles.length < period) return { upper, lower };

  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = candles[j].close - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / period);
    upper.push({ time: candles[i].time, value: mean + mult * std });
    lower.push({ time: candles[i].time, value: mean - mult * std });
  }
  return { upper, lower };
}

export function computeRSI(candles: ParsedCandle[], period = 14): number | null {
  if (candles.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function computeRSISeries(
  candles: ParsedCandle[],
  period = 14
): Array<{ time: Time; value: number }> {
  if (candles.length <= period) return [];
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  const calc = (ag: number, al: number) => (al === 0 ? 100 : 100 - 100 / (1 + ag / al));

  const out: Array<{ time: Time; value: number }> = [
    { time: candles[period].time, value: calc(avgGain, avgLoss) },
  ];

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out.push({ time: candles[i].time, value: calc(avgGain, avgLoss) });
  }
  return out;
}

export function computeMACD(
  candles: ParsedCandle[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): {
  macdLine: Array<{ time: Time; value: number }>;
  signalLine: Array<{ time: Time; value: number }>;
  histogram: Array<{ time: Time; value: number; color: string }>;
} {
  const macdLine: Array<{ time: Time; value: number }> = [];
  const signalLine: Array<{ time: Time; value: number }> = [];
  const histogram: Array<{ time: Time; value: number; color: string }> = [];
  if (candles.length < slow + signalPeriod) return { macdLine, signalLine, histogram };

  const emaFast = computeEMA(candles, fast);
  const emaSlow = computeEMA(candles, slow);
  const fastMap = new Map<number, number>();
  for (const pt of emaFast) fastMap.set(pt.time as number, pt.value);

  for (const pt of emaSlow) {
    const fVal = fastMap.get(pt.time as number);
    if (fVal !== undefined) {
      macdLine.push({ time: pt.time, value: fVal - pt.value });
    }
  }

  if (macdLine.length < signalPeriod) return { macdLine, signalLine, histogram };

  const k = 2 / (signalPeriod + 1);
  let sum = 0;
  for (let i = 0; i < signalPeriod; i++) sum += macdLine[i].value;
  let sig = sum / signalPeriod;

  for (let i = signalPeriod - 1; i < macdLine.length; i++) {
    if (i > signalPeriod - 1) {
      sig = macdLine[i].value * k + sig * (1 - k);
    }
    const mVal = macdLine[i].value;
    const hVal = mVal - sig;
    signalLine.push({ time: macdLine[i].time, value: sig });
    histogram.push({
      time: macdLine[i].time,
      value: hVal,
      color: hVal >= 0 ? 'rgba(8, 153, 129, 0.72)' : 'rgba(242, 54, 69, 0.72)',
    });
  }

  return { macdLine, signalLine, histogram };
}

export function computeATR(candles: ParsedCandle[], period = 14): { atr: number; atrPct: number } | null {
  if (candles.length <= period) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trs.push(tr);
  }
  if (trs.length < period) return null;
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  const lastClose = candles[candles.length - 1].close;
  return {
    atr,
    atrPct: lastClose > 0 ? (atr / lastClose) * 100 : 0,
  };
}

export function computeSwingLevels(candles: ParsedCandle[], lookback = 24): { swingHigh: number; swingLow: number } | null {
  if (!candles.length) return null;
  const slice = candles.slice(-lookback);
  let swingHigh = -Infinity;
  let swingLow = Infinity;
  for (const c of slice) {
    if (c.high > swingHigh) swingHigh = c.high;
    if (c.low < swingLow) swingLow = c.low;
  }
  return { swingHigh, swingLow };
}

export interface OrderflowSnapshot {
  bidUsd: number;
  askUsd: number;
  imbalancePct: number;
  takerBuyUsd: number;
  takerSellUsd: number;
  netDeltaUsd: number;
  tradeCount: number;
}

export function computeOrderflow(book: L2BookData | null, trades: TradeItem[]): OrderflowSnapshot {
  const bids = book?.levels?.[0]?.slice(0, 12) || [];
  const asks = book?.levels?.[1]?.slice(0, 12) || [];

  let bidUsd = 0;
  for (const b of bids) bidUsd += +b.px * +b.sz;
  let askUsd = 0;
  for (const a of asks) askUsd += +a.px * +a.sz;

  const totalBook = bidUsd + askUsd;
  const imbalancePct = totalBook > 0 ? ((bidUsd - askUsd) / totalBook) * 100 : 0;

  let takerBuyUsd = 0;
  let takerSellUsd = 0;
  for (const t of trades) {
    const ntl = +t.px * +t.sz;
    if (t.side === 'B') takerBuyUsd += ntl;
    else takerSellUsd += ntl;
  }

  return {
    bidUsd,
    askUsd,
    imbalancePct,
    takerBuyUsd,
    takerSellUsd,
    netDeltaUsd: takerBuyUsd - takerSellUsd,
    tradeCount: trades.length,
  };
}

/* ---------- Strict Trend-Following State Machine (EMA 20/50 + Neutral Deadzone) ---------- */
export type TrendRegime = 'UPTREND' | 'DOWNTREND' | 'NEUTRAL';

export interface TrendReversalEvent {
  time: Time;
  timeMs: number;
  barIndex: number;
  price: number;
  direction: 'LONG' | 'SHORT';
}

export interface TrendTimeline {
  regime: TrendRegime;
  reversals: TrendReversalEvent[];
  lastReversal: TrendReversalEvent | null;
  barsSinceReversal: number;
  markers: SeriesMarker<Time>[];
}

export function computeTrendTimeline(candles: ParsedCandle[]): TrendTimeline {
  if (candles.length < 55) {
    return {
      regime: 'NEUTRAL',
      reversals: [],
      lastReversal: null,
      barsSinceReversal: 0,
      markers: [],
    };
  }

  const ema20 = computeEMA(candles, 20);
  const ema50 = computeEMA(candles, 50);

  const map20 = new Map<number, number>();
  for (const e of ema20) map20.set(e.time as number, e.value);
  const map50 = new Map<number, number>();
  for (const e of ema50) map50.set(e.time as number, e.value);

  let state: TrendRegime = 'NEUTRAL';
  let bullConfirmCount = 0;
  let bearConfirmCount = 0;
  let neutralCount = 0;
  let lastFlipIndex = -999;

  const reversals: TrendReversalEvent[] = [];

  for (let i = 55; i < candles.length; i++) {
    const t = candles[i].time as number;
    const prevT5 = candles[i - 5].time as number;
    const e20 = map20.get(t);
    const e50 = map50.get(t);
    const e50Prev = map50.get(prevT5);
    if (e20 === undefined || e50 === undefined || e50Prev === undefined) continue;

    const close = candles[i].close;
    const spreadPct = ((e20 - e50) / e50) * 100;
    const closeVs50 = ((close - e50) / e50) * 100;
    const slopePct = ((e50 - e50Prev) / e50Prev) * 100;

    // Strict trend qualification thresholds (no choppy micro-crosses)
    const isBullBar = spreadPct > 0.08 && closeVs50 > 0.08 && slopePct >= -0.015;
    const isBearBar = spreadPct < -0.08 && closeVs50 < -0.08 && slopePct <= 0.015;
    const isFlatChop = Math.abs(spreadPct) < 0.045 && Math.abs(closeVs50) < 0.08;

    if (isBullBar) {
      bullConfirmCount++;
      bearConfirmCount = 0;
      neutralCount = 0;
    } else if (isBearBar) {
      bearConfirmCount++;
      bullConfirmCount = 0;
      neutralCount = 0;
    } else if (isFlatChop) {
      neutralCount++;
      bullConfirmCount = 0;
      bearConfirmCount = 0;
    } else {
      bullConfirmCount = Math.max(0, bullConfirmCount - 1);
      bearConfirmCount = Math.max(0, bearConfirmCount - 1);
    }

    // Drop back into NEUTRAL when market truly loses directional structure and goes flat
    if ((state === 'UPTREND' || state === 'DOWNTREND') && neutralCount >= 3) {
      state = 'NEUTRAL';
      continue;
    }

    // Wait at least 6 bars between directional entries/reversals
    const barsSinceFlip = i - lastFlipIndex;
    if (state !== 'UPTREND' && bullConfirmCount >= 2 && barsSinceFlip >= 6) {
      const hadPriorState = lastFlipIndex > 0 || state === 'DOWNTREND' || neutralCount > 0;
      state = 'UPTREND';
      lastFlipIndex = i;
      if (hadPriorState) {
        reversals.push({
          time: candles[i].time,
          timeMs: candles[i].rawTimeMs,
          barIndex: i,
          price: close,
          direction: 'LONG',
        });
      }
    } else if (state !== 'DOWNTREND' && bearConfirmCount >= 2 && barsSinceFlip >= 6) {
      const hadPriorState = lastFlipIndex > 0 || state === 'UPTREND' || neutralCount > 0;
      state = 'DOWNTREND';
      lastFlipIndex = i;
      if (hadPriorState) {
        reversals.push({
          time: candles[i].time,
          timeMs: candles[i].rawTimeMs,
          barIndex: i,
          price: close,
          direction: 'SHORT',
        });
      }
    }
  }

  const markers: SeriesMarker<Time>[] = reversals.slice(-12).map(ev => ({
    time: ev.time,
    position: ev.direction === 'LONG' ? 'belowBar' : 'aboveBar',
    color: ev.direction === 'LONG' ? '#34d399' : '#fb7185',
    shape: ev.direction === 'LONG' ? 'arrowUp' : 'arrowDown',
    text: ev.direction === 'LONG' ? 'TREND LONG' : 'TREND SHORT',
  }));

  const lastReversal = reversals.length ? reversals[reversals.length - 1] : null;
  const barsSinceReversal = lastReversal ? candles.length - 1 - lastReversal.barIndex : 0;

  return {
    regime: state,
    reversals,
    lastReversal,
    barsSinceReversal,
    markers,
  };
}

/* ---------- Strict Trend Qualification Panel (Neutral = NO Long/Short suggestion) ---------- */
export type TrendVerdict = 'QUALIFIED LONG' | 'QUALIFIED SHORT' | 'NEUTRAL · NO TRADE';
export type FactorVote = 'LONG' | 'SHORT' | 'NEUTRAL';

export interface SignalFactor {
  name: string;
  reading: string;
  vote: FactorVote;
  detail: string;
}

export interface TrendAnalysis {
  verdict: TrendVerdict;
  qualifiedSide: 'LONG' | 'SHORT' | null;
  regime: TrendRegime;
  longCount: number;
  shortCount: number;
  neutralCount: number;
  lastReversal: TrendReversalEvent | null;
  barsSinceReversal: number;
  factors: SignalFactor[];
}

export function computeTrendAnalysis(
  candles: ParsedCandle[],
  market: Market | undefined,
  timeline: TrendTimeline
): TrendAnalysis {
  const ema20 = computeEMA(candles, 20);
  const ema50 = computeEMA(candles, 50);
  const vwap = computeSessionVWAP(candles);
  const lastClose = candles.length ? candles[candles.length - 1].close : market?.px || 0;

  const last20 = ema20.length ? ema20[ema20.length - 1].value : null;
  const last50 = ema50.length ? ema50[ema50.length - 1].value : null;
  const prev50 = ema50.length >= 6 ? ema50[ema50.length - 6].value : null;
  const lastVwap = vwap.length ? vwap[vwap.length - 1].value : null;

  const factors: SignalFactor[] = [];

  // 1. EMA 20 / EMA 50 Alignment
  if (last20 !== null && last50 !== null && last50 > 0) {
    const gapPct = ((last20 - last50) / last50) * 100;
    const vote: FactorVote = gapPct > 0.08 ? 'LONG' : gapPct < -0.08 ? 'SHORT' : 'NEUTRAL';
    factors.push({
      name: 'EMA 20 / 50 Structure',
      reading: `${gapPct >= 0 ? '+' : ''}${gapPct.toFixed(2)}% spread`,
      vote,
      detail:
        vote === 'LONG'
          ? 'EMA 20 cleanly above EMA 50 — uptrend intact'
          : vote === 'SHORT'
          ? 'EMA 20 cleanly below EMA 50 — downtrend intact'
          : 'EMA 20 & EMA 50 compressed — sideways / neutral',
    });
  } else {
    factors.push({
      name: 'EMA 20 / 50 Structure',
      reading: 'Loading',
      vote: 'NEUTRAL',
      detail: 'Need 50+ candles for trend baseline',
    });
  }

  // 2. Price vs EMA 50 & EMA 50 Slope
  if (last50 !== null && prev50 !== null && lastClose > 0) {
    const dist50 = ((lastClose - last50) / last50) * 100;
    const slope = ((last50 - prev50) / prev50) * 100;
    const vote: FactorVote =
      dist50 > 0.08 && slope >= -0.015
        ? 'LONG'
        : dist50 < -0.08 && slope <= 0.015
        ? 'SHORT'
        : 'NEUTRAL';
    factors.push({
      name: 'Price vs EMA 50 Trendline',
      reading: `${dist50 >= 0 ? '+' : ''}${dist50.toFixed(2)}% (slope ${slope >= 0 ? '+' : ''}${slope.toFixed(2)}%)`,
      vote,
      detail:
        vote === 'LONG'
          ? 'Price holding above rising/steady EMA 50'
          : vote === 'SHORT'
          ? 'Price rejected below declining/steady EMA 50'
          : 'Price inside EMA 50 neutral zone',
    });
  } else {
    factors.push({
      name: 'Price vs EMA 50 Trendline',
      reading: 'Loading',
      vote: 'NEUTRAL',
      detail: 'Awaiting 50-bar trend baseline',
    });
  }

  // 3. Swing Market Structure (HH/HL vs LH/LL)
  if (candles.length >= 48) {
    const prior = candles.slice(-48, -24);
    const recent = candles.slice(-24);
    const priorHigh = Math.max(...prior.map(c => c.high));
    const priorLow = Math.min(...prior.map(c => c.low));
    const recentHigh = Math.max(...recent.map(c => c.high));
    const recentLow = Math.min(...recent.map(c => c.low));

    let vote: FactorVote = 'NEUTRAL';
    let reading = 'Sideways range';
    let detail = 'No directional breakout beyond prior swing box';
    if (recentHigh > priorHigh && recentLow >= priorLow * 0.999) {
      vote = 'LONG';
      reading = 'HH + HL';
      detail = 'Higher highs and higher lows confirmed';
    } else if (recentLow < priorLow && recentHigh <= priorHigh * 1.001) {
      vote = 'SHORT';
      reading = 'LH + LL';
      detail = 'Lower highs and lower lows confirmed';
    }
    factors.push({ name: 'Swing Structure (HH/HL)', reading, vote, detail });
  } else {
    factors.push({
      name: 'Swing Structure (HH/HL)',
      reading: 'Loading',
      vote: 'NEUTRAL',
      detail: 'Need 48+ bars to compare swings',
    });
  }

  // 4. Session VWAP + 24h Trend Confirmation
  if (lastVwap !== null && lastClose > 0) {
    const vwapDist = ((lastClose - lastVwap) / lastVwap) * 100;
    const chg24 = market?.chg ?? 0;
    const vote: FactorVote =
      vwapDist > 0.08 && chg24 > 0.3
        ? 'LONG'
        : vwapDist < -0.08 && chg24 < -0.3
        ? 'SHORT'
        : 'NEUTRAL';
    factors.push({
      name: 'Session VWAP & 24h Flow',
      reading: `${vwapDist >= 0 ? '+' : ''}${vwapDist.toFixed(2)}% VWAP · ${chg24 >= 0 ? '+' : ''}${chg24.toFixed(2)}% 24h`,
      vote,
      detail:
        vote === 'LONG'
          ? 'Intraday flow aligned above Session VWAP'
          : vote === 'SHORT'
          ? 'Intraday flow aligned below Session VWAP'
          : 'Neutral or mixed intraday flow',
    });
  } else {
    factors.push({
      name: 'Session VWAP & 24h Flow',
      reading: 'Loading',
      vote: 'NEUTRAL',
      detail: 'Awaiting session volume',
    });
  }

  let longCount = 0;
  let shortCount = 0;
  let neutralCount = 0;
  for (const f of factors) {
    if (f.vote === 'LONG') longCount++;
    else if (f.vote === 'SHORT') shortCount++;
    else neutralCount++;
  }

  // STRICT QUALIFICATION: Only suggest LONG or SHORT when trend regime AND >= 3/4 factors align with ZERO opposing factor!
  let verdict: TrendVerdict = 'NEUTRAL · NO TRADE';
  let qualifiedSide: 'LONG' | 'SHORT' | null = null;

  if (timeline.regime === 'UPTREND' && longCount >= 3 && shortCount === 0) {
    verdict = 'QUALIFIED LONG';
    qualifiedSide = 'LONG';
  } else if (timeline.regime === 'DOWNTREND' && shortCount >= 3 && longCount === 0) {
    verdict = 'QUALIFIED SHORT';
    qualifiedSide = 'SHORT';
  }

  return {
    verdict,
    qualifiedSide,
    regime: qualifiedSide ? timeline.regime : 'NEUTRAL',
    longCount,
    shortCount,
    neutralCount,
    lastReversal: timeline.lastReversal,
    barsSinceReversal: timeline.barsSinceReversal,
    factors,
  };
}

/* ---------- Strict Trend-Based Scanner Tag across ALL Perp DEXes ---------- */
export function computeMarketOpportunity(m: Market): {
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  label: string;
} {
  // Never tag low-volume or flat/sideways coins as LONG or SHORT
  if (m.vol < 250000) return { bias: 'NEUTRAL', label: 'NEUTRAL' };
  if (m.chg >= 2.0 && m.px >= m.oraclePx * 0.999) {
    return { bias: 'LONG', label: 'UPTREND' };
  }
  if (m.chg <= -2.0 && m.px <= m.oraclePx * 1.001) {
    return { bias: 'SHORT', label: 'DOWNTREND' };
  }
  return { bias: 'NEUTRAL', label: 'NEUTRAL' };
}

/* ---------- ADX(14) & Quantitative Unbiased Auto-Setup Engine ---------- */
export interface ADXSnapshot {
  adx: number;
  plusDI: number;
  minusDI: number;
}

export function computeADX(candles: ParsedCandle[], period = 14): ADXSnapshot | null {
  if (candles.length < period * 2 + 2) return null;

  const trList: number[] = [];
  const plusDMList: number[] = [];
  const minusDMList: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trList.push(tr);
    plusDMList.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDMList.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }

  let smoothTR = 0;
  let smoothPlusDM = 0;
  let smoothMinusDM = 0;
  for (let i = 0; i < period; i++) {
    smoothTR += trList[i];
    smoothPlusDM += plusDMList[i];
    smoothMinusDM += minusDMList[i];
  }

  const dxList: number[] = [];
  let lastPlusDI = 0;
  let lastMinusDI = 0;

  for (let i = period; i < trList.length; i++) {
    smoothTR = smoothTR - smoothTR / period + trList[i];
    smoothPlusDM = smoothPlusDM - smoothPlusDM / period + plusDMList[i];
    smoothMinusDM = smoothMinusDM - smoothMinusDM / period + minusDMList[i];

    const plusDI = smoothTR > 0 ? (smoothPlusDM / smoothTR) * 100 : 0;
    const minusDI = smoothTR > 0 ? (smoothMinusDM / smoothTR) * 100 : 0;
    const sumDI = plusDI + minusDI;
    const dx = sumDI > 0 ? (Math.abs(plusDI - minusDI) / sumDI) * 100 : 0;
    dxList.push(dx);
    lastPlusDI = plusDI;
    lastMinusDI = minusDI;
  }

  if (dxList.length < period) return null;
  let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxList.length; i++) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }

  return { adx, plusDI: lastPlusDI, minusDI: lastMinusDI };
}

export interface BacktestStats {
  trades: number;
  wins: number;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
}

export function evaluateTrendBacktest(
  candles: ParsedCandle[],
  timeline: TrendTimeline,
  slAtrMult = 1.5,
  rrTarget = 2.5
): BacktestStats {
  if (candles.length < 70 || !timeline.reversals.length) {
    return { trades: 0, wins: 0, winRatePct: 0, profitFactor: 0, expectancyR: 0 };
  }

  // Precompute rolling ATR series for exact bar-by-bar risk sizing (no lookahead)
  const atrByIndex = new Map<number, number>();
  const period = 14;
  let atrSum = 0;
  const trs: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    trs.push(
      Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prev.close),
        Math.abs(cur.low - prev.close)
      )
    );
  }
  for (let i = 1; i <= period; i++) atrSum += trs[i];
  let atr = atrSum / period;
  atrByIndex.set(period, atr);
  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    atrByIndex.set(i, atr);
  }

  let trades = 0;
  let wins = 0;
  let grossWinR = 0;
  let grossLossR = 0;

  for (const ev of timeline.reversals) {
    const idx = ev.barIndex;
    if (idx >= candles.length - 2) continue;
    const barAtr = atrByIndex.get(idx);
    if (!barAtr || barAtr <= 0) continue;

    const entry = candles[idx].close;
    const slDist = barAtr * slAtrMult;
    const tpDist = slDist * rrTarget;
    const sl = ev.direction === 'LONG' ? entry - slDist : entry + slDist;
    const tp = ev.direction === 'LONG' ? entry + tpDist : entry - tpDist;

    let outcome: 'WIN' | 'LOSS' | null = null;
    const maxLookahead = Math.min(candles.length - 1, idx + 48);
    for (let j = idx + 1; j <= maxLookahead; j++) {
      const bar = candles[j];
      if (ev.direction === 'LONG') {
        if (bar.low <= sl) {
          outcome = 'LOSS';
          break;
        }
        if (bar.high >= tp) {
          outcome = 'WIN';
          break;
        }
      } else {
        if (bar.high >= sl) {
          outcome = 'LOSS';
          break;
        }
        if (bar.low <= tp) {
          outcome = 'WIN';
          break;
        }
      }
    }

    if (outcome === 'WIN') {
      trades++;
      wins++;
      grossWinR += rrTarget;
    } else if (outcome === 'LOSS') {
      trades++;
      grossLossR += 1;
    }
  }

  if (trades === 0) {
    return { trades: 0, wins: 0, winRatePct: 0, profitFactor: 0, expectancyR: 0 };
  }

  const winRate = wins / trades;
  const profitFactor = grossLossR > 0 ? grossWinR / grossLossR : grossWinR > 0 ? 9.9 : 0;
  const expectancyR = winRate * rrTarget - (1 - winRate) * 1;

  return {
    trades,
    wins,
    winRatePct: winRate * 100,
    profitFactor,
    expectancyR,
  };
}

export interface AutoTradeSetup {
  status: 'ACTIVE' | 'SIDEWAYS';
  side: 'LONG' | 'SHORT' | null;
  entryType: 'PULLBACK_LIMIT' | 'IMMEDIATE_VALUE' | null;
  entryPrice: number;
  entryRationale: string;
  distFromMidPct: number;
  slPrice: number;
  slPct: number;
  slRationale: string;
  tpPrice: number;
  tpPct: number;
  tpRationale: string;
  rr: number;
  recommendedLev: number;
  expectedRoePct: number;
  riskRoePct: number;
  sizeTokens: number;
  notionalUsd: number;
  marginUsd: number;
  targetProfitUsd: number;
  maxRiskUsd: number;
  confidenceScore: number;
  sidewaysReason: string | null;
  adx: ADXSnapshot | null;
  bbWidthPct: number | null;
  backtest: BacktestStats;
  evPerTradeR: number;
  meetsMin25Roe: boolean;
  targetRoePct: number;
  maxDrawdownRoePct: number;
  meetsMaxDrawdown: boolean;
}

export function computeAutoTradeSetup(params: {
  candles: ParsedCandle[];
  market?: Market;
  timeline: TrendTimeline;
  analysis: TrendAnalysis;
  book: L2BookData | null;
  trades: TradeItem[];
  equity: number;
  riskPct: number;
  minRoePct?: number;
  maxDrawdownRoePct?: number;
}): AutoTradeSetup {
  const {
    candles,
    market,
    timeline,
    analysis,
    book,
    trades,
    equity,
    riskPct,
    minRoePct = 20,
    maxDrawdownRoePct = 10,
  } = params;

  const ema20 = computeEMA(candles, 20);
  const vwap = computeSessionVWAP(candles);
  const bb = computeBollingerBands(candles, 20, 2);
  const rsi = computeRSI(candles, 14);
  const macd = computeMACD(candles, 12, 26, 9);
  const atrInfo = computeATR(candles, 14);
  const adx = computeADX(candles, 14);
  const swings = computeSwingLevels(candles, 24);
  const orderflow = computeOrderflow(book, trades);

  const lastClose = candles.length ? candles[candles.length - 1].close : market?.px || 0;
  const bestBid = book?.levels?.[0]?.[0] ? +book.levels[0][0].px : null;
  const bestAsk = book?.levels?.[1]?.[0] ? +book.levels[1][0].px : null;
  const midPrice = bestBid && bestAsk ? (bestBid + bestAsk) / 2 : market?.px || lastClose || 0;

  const lastEma20 = ema20.length ? ema20[ema20.length - 1].value : midPrice;
  const lastVwap = vwap.length ? vwap[vwap.length - 1].value : midPrice;
  const lastBbU = bb.upper.length ? bb.upper[bb.upper.length - 1].value : null;
  const lastBbL = bb.lower.length ? bb.lower[bb.lower.length - 1].value : null;
  const bbWidthPct =
    lastBbU !== null && lastBbL !== null && midPrice > 0
      ? ((lastBbU - lastBbL) / midPrice) * 100
      : null;

  const lastHist = macd.histogram.length ? macd.histogram[macd.histogram.length - 1].value : null;
  const prevHist = macd.histogram.length >= 2 ? macd.histogram[macd.histogram.length - 2].value : null;

  const backtest = evaluateTrendBacktest(candles, timeline, 1.5, 2.5);

  const emptySideways = (reason: string): AutoTradeSetup => ({
    status: 'SIDEWAYS',
    side: null,
    entryType: null,
    entryPrice: 0,
    entryRationale: '',
    distFromMidPct: 0,
    slPrice: 0,
    slPct: 0,
    slRationale: '',
    tpPrice: 0,
    tpPct: 0,
    tpRationale: '',
    rr: 0,
    recommendedLev: 1,
    expectedRoePct: 0,
    riskRoePct: 0,
    sizeTokens: 0,
    notionalUsd: 0,
    marginUsd: 0,
    targetProfitUsd: 0,
    maxRiskUsd: 0,
    confidenceScore: 0,
    sidewaysReason: reason,
    adx,
    bbWidthPct,
    backtest,
    evPerTradeR: backtest.expectancyR,
    meetsMin25Roe: false,
    targetRoePct: minRoePct,
    maxDrawdownRoePct,
    meetsMaxDrawdown: true,
  });

  if (!midPrice || candles.length < 55 || !atrInfo || atrInfo.atr <= 0) {
    return emptySideways('Menunggu data candle & ATR(14) cukup untuk kalkulasi objektif.');
  }

  // 1. Strict Unbiased Sideways & Chop Detection Gate
  if (!analysis.qualifiedSide) {
    return emptySideways(
      `Market Sideways / Mixed (${analysis.longCount} Long · ${analysis.shortCount} Short · ${analysis.neutralCount} Neutral). Tidak ada konfirmasi tren searah — berdiri di samping.`
    );
  }

  if (adx && adx.adx < 18) {
    return emptySideways(
      `ADX(14) = ${adx.adx.toFixed(1)} (< 18.0 threshold). Kekuatan tren terlalu lemah / ranging — sistem menolak paksa entry.`
    );
  }

  if (bbWidthPct !== null && bbWidthPct < 0.65 && atrInfo.atrPct < 0.14) {
    return emptySideways(
      `Kompresi volatilitas ekstrem (BB Width ${bbWidthPct.toFixed(2)}%, ATR ${atrInfo.atrPct.toFixed(2)}%) — zona choppy sideways.`
    );
  }

  const side = analysis.qualifiedSide;

  if (adx) {
    const diDisagrees =
      (side === 'LONG' && adx.minusDI > adx.plusDI + 4) ||
      (side === 'SHORT' && adx.plusDI > adx.minusDI + 4);
    if (diDisagrees) {
      return emptySideways(
        `DI+ (${adx.plusDI.toFixed(1)}) vs DI- (${adx.minusDI.toFixed(1)}) berlawanan arah dengan struktur EMA — sinyal ditahan karena bias konflik.`
      );
    }
  }

  // 2. Precision Unbiased Entry Calculation (Orderbook Wall + EMA20 + VWAP confluence)
  const atr = atrInfo.atr;
  const extAtr =
    side === 'LONG' ? (midPrice - lastEma20) / atr : (lastEma20 - midPrice) / atr;

  // Find strongest L2 orderbook liquidity cluster within pullback range
  let liquidityAnchor: number | null = null;
  if (side === 'LONG' && book?.levels?.[0]?.length) {
    let bestUsd = 0;
    for (const lvl of book.levels[0].slice(0, 25)) {
      const px = +lvl.px;
      const ntl = px * +lvl.sz;
      if (px <= midPrice * 0.9995 && px >= midPrice - atr * 1.8 && ntl > bestUsd) {
        bestUsd = ntl;
        liquidityAnchor = px;
      }
    }
  } else if (side === 'SHORT' && book?.levels?.[1]?.length) {
    let bestUsd = 0;
    for (const lvl of book.levels[1].slice(0, 25)) {
      const px = +lvl.px;
      const ntl = px * +lvl.sz;
      if (px >= midPrice * 1.0005 && px <= midPrice + atr * 1.8 && ntl > bestUsd) {
        bestUsd = ntl;
        liquidityAnchor = px;
      }
    }
  }

  const needPullback =
    extAtr > 0.75 ||
    (side === 'LONG' && rsi !== null && rsi >= 72) ||
    (side === 'SHORT' && rsi !== null && rsi <= 28);

  let entryType: 'PULLBACK_LIMIT' | 'IMMEDIATE_VALUE' = needPullback
    ? 'PULLBACK_LIMIT'
    : 'IMMEDIATE_VALUE';
  let entryPrice = midPrice;
  let entryRationale = '';

  if (needPullback) {
    const candidates: number[] = [lastEma20];
    if (
      side === 'LONG'
        ? lastVwap < midPrice && lastVwap > midPrice - atr * 2
        : lastVwap > midPrice && lastVwap < midPrice + atr * 2
    ) {
      candidates.push(lastVwap);
    }
    if (liquidityAnchor !== null) candidates.push(liquidityAnchor);

    const avgConfluence = candidates.reduce((a, b) => a + b, 0) / candidates.length;
    if (side === 'LONG') {
      const maxPullback = midPrice - atr * 0.35;
      const minPullback = midPrice - atr * 1.4;
      entryPrice = Math.max(minPullback, Math.min(maxPullback, avgConfluence));
      entryRationale = `Harga overextended (+${extAtr.toFixed(2)} ATR dari EMA20). Limit Buy di zona konfluensi EMA20/VWAP${liquidityAnchor ? ' & L2 Bid Wall' : ''} menghindari FOMO.`;
    } else {
      const minPullback = midPrice + atr * 0.35;
      const maxPullback = midPrice + atr * 1.4;
      entryPrice = Math.min(maxPullback, Math.max(minPullback, avgConfluence));
      entryRationale = `Harga overextended (-${extAtr.toFixed(2)} ATR di bawah EMA20). Limit Sell di zona retest EMA20/VWAP${liquidityAnchor ? ' & L2 Ask Wall' : ''} menghindari chase.`;
    }
  } else {
    if (side === 'LONG') {
      entryPrice = bestAsk || midPrice;
      entryRationale = `Harga di zona value (${extAtr.toFixed(2)} ATR vs EMA20) dengan struktur bullish aktif — siap eksekusi di Best Ask.`;
    } else {
      entryPrice = bestBid || midPrice;
      entryRationale = `Harga di zona value (${extAtr.toFixed(2)} ATR vs EMA20) dengan struktur bearish aktif — siap eksekusi di Best Bid.`;
    }
  }

  const distFromMidPct = midPrice > 0 ? ((entryPrice - midPrice) / midPrice) * 100 : 0;

  // 3. Objective Structural + ATR Stop Loss
  let slPrice: number;
  let slRationale: string;
  if (side === 'LONG') {
    const atrStop = entryPrice - atr * 1.5;
    const structStop = swings ? swings.swingLow - atr * 0.2 : atrStop;
    const rawSl = Math.min(atrStop, structStop);
    slPrice = Math.max(entryPrice - atr * 2.8, Math.min(entryPrice - atr * 0.9, rawSl));
    slPrice = Math.max(0.00001, slPrice);
    slRationale =
      structStop <= atrStop
        ? 'Di bawah Swing Low 24-bar + buffer 0.2x ATR'
        : '1.5x ATR(14) di bawah titik entry';
  } else {
    const atrStop = entryPrice + atr * 1.5;
    const structStop = swings ? swings.swingHigh + atr * 0.2 : atrStop;
    const rawSl = Math.max(atrStop, structStop);
    slPrice = Math.min(entryPrice + atr * 2.8, Math.max(entryPrice + atr * 0.9, rawSl));
    slRationale =
      structStop >= atrStop
        ? 'Di atas Swing High 24-bar + buffer 0.2x ATR'
        : '1.5x ATR(14) di atas titik entry';
  }

  const safeMaxDdRoe = Math.max(0.5, maxDrawdownRoePct);
  const safeTargetRoe = Math.max(1, minRoePct);

  let slDist = Math.abs(entryPrice - slPrice);
  let slPct = entryPrice > 0 ? (slDist / entryPrice) * 100 : 0;

  // 4. Target Profit & Max Drawdown Protection per Trade (default: -10% SL / +20% TP ROE)
  const maxLev = market?.maxLev || 50;
  // Safe leverage ceiling: keep liquidation ~2.5x beyond SL AND keep structural SL within maxDrawdownRoePct
  const safeLiqCeiling = Math.max(1, Math.min(maxLev, Math.floor(42 / Math.max(0.35, slPct))));
  const ddLevCeiling = Math.max(1, Math.min(maxLev, Math.floor(safeMaxDdRoe / Math.max(0.25, slPct))));
  const safeLevCeiling = Math.max(1, Math.min(safeLiqCeiling, ddLevCeiling));

  const baseRr = Math.max(1.5, safeTargetRoe / safeMaxDdRoe);
  const rawMinLevForTarget = slPct > 0 ? Math.ceil(safeTargetRoe / (slPct * Math.max(2, baseRr))) : 1;
  let recommendedLev = Math.max(1, Math.min(safeLevCeiling, Math.max(rawMinLevForTarget, Math.min(5, safeLevCeiling))));

  // Enforce hard per-trade max drawdown cap on Stop Loss
  const maxAllowedSlPct = safeMaxDdRoe / Math.max(1, recommendedLev);
  if (slPct > maxAllowedSlPct && entryPrice > 0) {
    slPct = maxAllowedSlPct;
    slDist = entryPrice * (slPct / 100);
    slPrice =
      side === 'LONG' ? Math.max(0.00001, entryPrice - slDist) : entryPrice + slDist;
    slRationale = `Dibatasi Maks Drawdown -${safeMaxDdRoe}% ROE (${slPct.toFixed(2)}% harga @ ${recommendedLev}x)`;
  }

  // Calibrate Take Profit directly to target ROE (default +20% ROE per trade)
  let tpPct = safeTargetRoe / Math.max(1, recommendedLev);
  let tpDist = entryPrice * (tpPct / 100);
  if (slDist > 0 && tpDist < slDist) {
    tpDist = slDist * baseRr;
    tpPct = entryPrice > 0 ? (tpDist / entryPrice) * 100 : tpPct;
  }

  const tpPrice =
    side === 'LONG' ? entryPrice + tpDist : Math.max(0.00001, entryPrice - tpDist);
  const rr = slDist > 0 ? tpDist / slDist : baseRr;
  const expectedRoePct = tpPct * recommendedLev;
  const riskRoePct = slPct * recommendedLev;
  const meetsMin25Roe = expectedRoePct >= safeTargetRoe - 0.05;
  const meetsMaxDrawdown = riskRoePct <= safeMaxDdRoe + 0.05;

  const tpRationale = `Target TP +${expectedRoePct.toFixed(1)}% ROE (${tpPct.toFixed(2)}% gerak × ${recommendedLev}x · R:R ${rr.toFixed(2)}x)`;

  // 5. Risk-based Position Sizing
  const maxRiskUsd = Math.max(0, equity * (riskPct / 100));
  const sizeTokens = slDist > 0 ? maxRiskUsd / slDist : 0;
  const notionalUsd = sizeTokens * entryPrice;
  const marginUsd = recommendedLev > 0 ? notionalUsd / recommendedLev : notionalUsd;
  const targetProfitUsd = sizeTokens * tpDist;

  // 6. Symmetrical Unbiased Confidence Score (0-100)
  let score = 0;
  const alignedVotes = side === 'LONG' ? analysis.longCount : analysis.shortCount;
  score += alignedVotes >= 4 ? 35 : 27;

  if (adx) {
    if (adx.adx >= 30) score += 20;
    else if (adx.adx >= 24) score += 16;
    else score += 11;
  } else {
    score += 10;
  }

  const flowAligned =
    (side === 'LONG' && (orderflow.imbalancePct > 5 || orderflow.netDeltaUsd > 0)) ||
    (side === 'SHORT' && (orderflow.imbalancePct < -5 || orderflow.netDeltaUsd < 0));
  if (flowAligned) score += 15;
  else if (Math.abs(orderflow.imbalancePct) < 8) score += 8;

  const momentumAligned =
    lastHist !== null &&
    prevHist !== null &&
    ((side === 'LONG' && lastHist > 0 && lastHist >= prevHist * 0.9) ||
      (side === 'SHORT' && lastHist < 0 && lastHist <= prevHist * 0.9));
  if (momentumAligned) score += 15;
  else score += 7;

  if (backtest.trades >= 3 && backtest.expectancyR > 0.2) score += 15;
  else if (backtest.trades >= 2 && backtest.expectancyR > 0) score += 10;
  else if (backtest.trades === 0) score += 8;

  return {
    status: 'ACTIVE',
    side,
    entryType,
    entryPrice,
    entryRationale,
    distFromMidPct,
    slPrice,
    slPct,
    slRationale,
    tpPrice,
    tpPct,
    tpRationale,
    rr,
    recommendedLev,
    expectedRoePct,
    riskRoePct,
    sizeTokens,
    notionalUsd,
    marginUsd,
    targetProfitUsd,
    maxRiskUsd,
    confidenceScore: Math.min(100, Math.round(score)),
    sidewaysReason: null,
    adx,
    bbWidthPct,
    backtest,
    evPerTradeR: backtest.expectancyR,
    meetsMin25Roe,
    targetRoePct: safeTargetRoe,
    maxDrawdownRoePct: safeMaxDdRoe,
    meetsMaxDrawdown,
  };
}

/* ---------- RSI(14) Regular & Hidden Divergence Detection ---------- */
export type DivergenceKind =
  | 'REGULAR_BULLISH'
  | 'REGULAR_BEARISH'
  | 'HIDDEN_BULLISH'
  | 'HIDDEN_BEARISH';

export interface RsiDivergenceSignal {
  kind: DivergenceKind;
  bias: 'BULLISH' | 'BEARISH';
  category: 'REGULAR' | 'HIDDEN';
  label: string;
  barIndex1: number;
  barIndex2: number;
  time1Ms: number;
  time2Ms: number;
  barsAgo: number;
  price1: number;
  price2: number;
  rsi1: number;
  rsi2: number;
  currentRsi: number;
  strength: number; // 0..100
}

export function detectRsiDivergences(
  candles: ParsedCandle[],
  period = 14,
  maxAgeBars = 32
): { latest: RsiDivergenceSignal | null; signals: RsiDivergenceSignal[]; currentRsi: number | null } {
  if (candles.length < period + 20) {
    return { latest: null, signals: [], currentRsi: computeRSI(candles, period) };
  }

  const rsiSeries = computeRSISeries(candles, period);
  if (rsiSeries.length < 18) {
    return { latest: null, signals: [], currentRsi: null };
  }

  const rsiByBar = new Map<number, number>();
  const timeToIndex = new Map<number, number>();
  for (let i = 0; i < candles.length; i++) {
    timeToIndex.set(candles[i].time as number, i);
  }
  for (const pt of rsiSeries) {
    const idx = timeToIndex.get(pt.time as number);
    if (idx !== undefined) rsiByBar.set(idx, pt.value);
  }

  const currentRsi = rsiSeries[rsiSeries.length - 1].value;
  const lb = 3;
  const pivotLows: number[] = [];
  const pivotHighs: number[] = [];

  for (let i = period + lb; i < candles.length - 2; i++) {
    const r = rsiByBar.get(i);
    if (r === undefined) continue;

    let isLow = true;
    let isHigh = true;
    for (let k = i - lb; k <= i + Math.min(lb, candles.length - 1 - i); k++) {
      if (k === i) continue;
      if (candles[k].low <= candles[i].low) isLow = false;
      if (candles[k].high >= candles[i].high) isHigh = false;
    }
    if (isLow) pivotLows.push(i);
    if (isHigh) pivotHighs.push(i);
  }

  const signals: RsiDivergenceSignal[] = [];
  const lastIdx = candles.length - 1;

  // Check consecutive / recent pivot low pairs for Bullish Divergences
  for (let p = Math.max(1, pivotLows.length - 6); p < pivotLows.length; p++) {
    const i2 = pivotLows[p];
    const barsAgo = lastIdx - i2;
    if (barsAgo > maxAgeBars) continue;

    for (let q = p - 1; q >= Math.max(0, p - 3); q--) {
      const i1 = pivotLows[q];
      if (i2 - i1 < 4 || i2 - i1 > 55) continue;
      const r1 = rsiByBar.get(i1);
      const r2 = rsiByBar.get(i2);
      if (r1 === undefined || r2 === undefined) continue;

      const p1 = candles[i1].low;
      const p2 = candles[i2].low;
      const rsiDiff = r2 - r1;
      const pxPct = p1 > 0 ? ((p2 - p1) / p1) * 100 : 0;

      // Regular Bullish: Price Lower Low + RSI Higher Low
      if (p2 < p1 * 0.9992 && r2 > r1 + 2.0 && Math.min(r1, r2) <= 46) {
        const zoneBonus = Math.min(r1, r2) <= 32 ? 22 : 10;
        const freshBonus = Math.max(0, 24 - barsAgo);
        const strength = Math.min(
          100,
          Math.round(35 + Math.min(25, rsiDiff * 2.2) + Math.min(15, Math.abs(pxPct) * 3) + zoneBonus + freshBonus * 0.4)
        );
        signals.push({
          kind: 'REGULAR_BULLISH',
          bias: 'BULLISH',
          category: 'REGULAR',
          label: 'Regular Bullish Div',
          barIndex1: i1,
          barIndex2: i2,
          time1Ms: candles[i1].rawTimeMs,
          time2Ms: candles[i2].rawTimeMs,
          barsAgo,
          price1: p1,
          price2: p2,
          rsi1: r1,
          rsi2: r2,
          currentRsi,
          strength,
        });
        break;
      }

      // Hidden Bullish: Price Higher Low + RSI Lower Low (trend continuation)
      if (p2 > p1 * 1.0008 && r2 < r1 - 2.0 && r2 <= 58) {
        const absDiff = Math.abs(rsiDiff);
        const freshBonus = Math.max(0, 24 - barsAgo);
        const strength = Math.min(
          100,
          Math.round(32 + Math.min(25, absDiff * 2.0) + Math.min(18, pxPct * 3) + freshBonus * 0.45)
        );
        signals.push({
          kind: 'HIDDEN_BULLISH',
          bias: 'BULLISH',
          category: 'HIDDEN',
          label: 'Hidden Bullish Div',
          barIndex1: i1,
          barIndex2: i2,
          time1Ms: candles[i1].rawTimeMs,
          time2Ms: candles[i2].rawTimeMs,
          barsAgo,
          price1: p1,
          price2: p2,
          rsi1: r1,
          rsi2: r2,
          currentRsi,
          strength,
        });
        break;
      }
    }
  }

  // Check consecutive / recent pivot high pairs for Bearish Divergences
  for (let p = Math.max(1, pivotHighs.length - 6); p < pivotHighs.length; p++) {
    const i2 = pivotHighs[p];
    const barsAgo = lastIdx - i2;
    if (barsAgo > maxAgeBars) continue;

    for (let q = p - 1; q >= Math.max(0, p - 3); q--) {
      const i1 = pivotHighs[q];
      if (i2 - i1 < 4 || i2 - i1 > 55) continue;
      const r1 = rsiByBar.get(i1);
      const r2 = rsiByBar.get(i2);
      if (r1 === undefined || r2 === undefined) continue;

      const p1 = candles[i1].high;
      const p2 = candles[i2].high;
      const rsiDiff = r1 - r2;
      const pxPct = p1 > 0 ? ((p2 - p1) / p1) * 100 : 0;

      // Regular Bearish: Price Higher High + RSI Lower High
      if (p2 > p1 * 1.0008 && r2 < r1 - 2.0 && Math.max(r1, r2) >= 54) {
        const zoneBonus = Math.max(r1, r2) >= 68 ? 22 : 10;
        const freshBonus = Math.max(0, 24 - barsAgo);
        const strength = Math.min(
          100,
          Math.round(35 + Math.min(25, rsiDiff * 2.2) + Math.min(15, pxPct * 3) + zoneBonus + freshBonus * 0.4)
        );
        signals.push({
          kind: 'REGULAR_BEARISH',
          bias: 'BEARISH',
          category: 'REGULAR',
          label: 'Regular Bearish Div',
          barIndex1: i1,
          barIndex2: i2,
          time1Ms: candles[i1].rawTimeMs,
          time2Ms: candles[i2].rawTimeMs,
          barsAgo,
          price1: p1,
          price2: p2,
          rsi1: r1,
          rsi2: r2,
          currentRsi,
          strength,
        });
        break;
      }

      // Hidden Bearish: Price Lower High + RSI Higher High (downtrend continuation)
      if (p2 < p1 * 0.9992 && r2 > r1 + 2.0 && r2 >= 42) {
        const absDiff = Math.abs(rsiDiff);
        const freshBonus = Math.max(0, 24 - barsAgo);
        const strength = Math.min(
          100,
          Math.round(32 + Math.min(25, absDiff * 2.0) + Math.min(18, Math.abs(pxPct) * 3) + freshBonus * 0.45)
        );
        signals.push({
          kind: 'HIDDEN_BEARISH',
          bias: 'BEARISH',
          category: 'HIDDEN',
          label: 'Hidden Bearish Div',
          barIndex1: i1,
          barIndex2: i2,
          time1Ms: candles[i1].rawTimeMs,
          time2Ms: candles[i2].rawTimeMs,
          barsAgo,
          price1: p1,
          price2: p2,
          rsi1: r1,
          rsi2: r2,
          currentRsi,
          strength,
        });
        break;
      }
    }
  }

  signals.sort((a, b) => a.barsAgo - b.barsAgo || b.strength - a.strength);
  return {
    latest: signals[0] || null,
    signals,
    currentRsi,
  };
}

/* ---------- Global Hyperliquid Market Sentiment & OI-Weighted L/S Pressure ---------- */
export interface GlobalMarketSentiment {
  sentimentScore: number; // 0 (Extreme Bear) .. 100 (Extreme Bull/Greed)
  sentimentLabel: 'EXTREME BEAR' | 'BEARISH' | 'NEUTRAL' | 'BULLISH' | 'EXTREME GREED';
  longPct: number; // Implied OI-weighted Long pressure %
  shortPct: number; // Implied OI-weighted Short pressure %
  longShortRatio: number; // longPct / shortPct
  totalOiUsd: number;
  totalVolUsd: number;
  oiWeightedFundingApr: number;
  oiWeightedPremiumPct: number;
  advancingCount: number;
  decliningCount: number;
  breadthPct: number;
  activeCount: number;
}

export function computeGlobalMarketSentiment(markets: Market[]): GlobalMarketSentiment {
  if (!markets.length) {
    return {
      sentimentScore: 50,
      sentimentLabel: 'NEUTRAL',
      longPct: 50,
      shortPct: 50,
      longShortRatio: 1,
      totalOiUsd: 0,
      totalVolUsd: 0,
      oiWeightedFundingApr: 0,
      oiWeightedPremiumPct: 0,
      advancingCount: 0,
      decliningCount: 0,
      breadthPct: 50,
      activeCount: 0,
    };
  }

  let totalOiUsd = 0;
  let totalVolUsd = 0;
  let weightedFundingApr = 0;
  let weightedPremium = 0;
  let longPressureOi = 0;
  let shortPressureOi = 0;
  let advancingCount = 0;
  let decliningCount = 0;

  for (const m of markets) {
    const oi = m.oi > 0 ? m.oi : 0;
    const vol = m.vol > 0 ? m.vol : 0;
    totalOiUsd += oi;
    totalVolUsd += vol;

    if (m.chg > 0.15) advancingCount++;
    else if (m.chg < -0.15) decliningCount++;

    if (oi <= 0) continue;

    weightedFundingApr += m.fundingApr * oi;
    weightedPremium += m.premium * oi;

    // Combine Hyperliquid 1h funding APR & mark-oracle basis premium to quantify Long vs Short tilt per OI dollar
    const aprClamped = Math.max(-80, Math.min(80, m.fundingApr));
    const premClamped = Math.max(-0.5, Math.min(0.5, m.premium));
    // Neutral baseline funding on HL is ~10.95% APR (0.00125%/hr); excess above/below signals net taker positioning
    const fundingTilt = (aprClamped - 10.95) / 55;
    const premTilt = premClamped * 1.4;
    const chgTilt = Math.max(-1, Math.min(1, m.chg / 10)) * 0.25;
    const combinedTilt = Math.max(-0.85, Math.min(0.85, fundingTilt * 0.65 + premTilt * 0.2 + chgTilt));

    const longShare = 0.5 + combinedTilt * 0.35;
    longPressureOi += oi * longShare;
    shortPressureOi += oi * (1 - longShare);
  }

  const denomOi = longPressureOi + shortPressureOi;
  const longPct = denomOi > 0 ? (longPressureOi / denomOi) * 100 : 50;
  const shortPct = 100 - longPct;
  const longShortRatio = shortPct > 0.1 ? longPct / shortPct : 9.99;

  const oiWeightedFundingApr = totalOiUsd > 0 ? weightedFundingApr / totalOiUsd : 0;
  const oiWeightedPremiumPct = totalOiUsd > 0 ? weightedPremium / totalOiUsd : 0;

  const totalDirectional = advancingCount + decliningCount;
  const breadthPct = totalDirectional > 0 ? (advancingCount / totalDirectional) * 100 : 50;

  // Composite 0..100 Sentiment Score from OI-weighted L/S pressure, breadth, and basis premium
  const rawScore =
    50 +
    (longPct - 50) * 1.35 +
    (breadthPct - 50) * 0.45 +
    Math.max(-12, Math.min(12, oiWeightedPremiumPct * 80));
  const sentimentScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  const sentimentLabel: GlobalMarketSentiment['sentimentLabel'] =
    sentimentScore >= 72
      ? 'EXTREME GREED'
      : sentimentScore >= 57
      ? 'BULLISH'
      : sentimentScore <= 28
      ? 'EXTREME BEAR'
      : sentimentScore <= 43
      ? 'BEARISH'
      : 'NEUTRAL';

  return {
    sentimentScore,
    sentimentLabel,
    longPct,
    shortPct,
    longShortRatio,
    totalOiUsd,
    totalVolUsd,
    oiWeightedFundingApr,
    oiWeightedPremiumPct,
    advancingCount,
    decliningCount,
    breadthPct,
    activeCount: markets.length,
  };
}

/* ---------- HyperScope In-House AI Multi-Factor Synthesizer ("AI Buatan Sendiri") ---------- */
export type AiVerdict =
  | 'STRONG_LONG'
  | 'LONG_BIAS'
  | 'NEUTRAL_WAIT'
  | 'SHORT_BIAS'
  | 'STRONG_SHORT';

export interface LocalAiSettings {
  systemPrompt: string;
  temperature: number; // 0.0 (Deterministic Quant) .. 1.0 (Adaptive Exploratory)
  strongSignalThreshold: number; // Net score >= threshold for STRONG_LONG/SHORT
  biasThreshold: number; // Net score >= threshold for LONG/SHORT_BIAS
  minConfidencePct: number; // Minimum confidence % to recommend entry
  minWhaleUsdThreshold: number; // Min on-chain whale USD notional to count as high-conviction
  fundingExtremeApr: number; // Annualized APR threshold for funding squeeze / exhaustion
  l2ImbalanceThresholdPct: number; // L2 orderbook imbalance % trigger
  trainingHorizonBars: number; // Forward bars for L1 on-chain AI training labels
  trainingLookbackDays: number; // Historical L1 days fetched for training
  quantShortWindow?: number; // Quantitative SMA Short rolling window (default 20)
  quantLongWindow?: number; // Quantitative SMA Long rolling window (default 50)
}

export const SYSTEM_PROMPT_TEMPLATES: Array<{
  id: string;
  labelId: string;
  labelEn: string;
  prompt: string;
}> = [
  {
    id: 'ONCHAIN_QUANT',
    labelId: 'On-Chain Quant Ketat',
    labelEn: 'Strict On-Chain Quant',
    prompt:
      'Prioritaskan data on-chain Hyperliquid L1 (konsentrasi whale, funding basis, kedalaman L2) & metode Quant SMA Crossover anti look-ahead bias untuk target minimal 25% ROE.',
  },
  {
    id: 'CONTRARIAN_SQUEEZE',
    labelId: 'Pemburu Short/Long Squeeze',
    labelEn: 'Contrarian Squeeze Hunter',
    prompt:
      'Cari ketimpangan funding ekstrem dan akumulasi posisi whale berlawanan arah dengan konfirmasi RSI divergence dan dinding likuiditas L2.',
  },
  {
    id: 'CAPITAL_SHIELD',
    labelId: 'Konservatif & Proteksi Modal',
    labelEn: 'Conservative Capital Shield',
    prompt:
      'Tolak setup berisiko di zona sideways. Hanya rekomendasikan entry jika likuiditas L2 mendukung, jarak Stop Loss aman dari likuidasi, dan probabilitas searah tinggi.',
  },
];

export const DEFAULT_LOCAL_AI_SETTINGS: LocalAiSettings = {
  systemPrompt: SYSTEM_PROMPT_TEMPLATES[0].prompt,
  temperature: 0.25,
  strongSignalThreshold: 36,
  biasThreshold: 12,
  minConfidencePct: 50,
  minWhaleUsdThreshold: 250000,
  fundingExtremeApr: 65,
  l2ImbalanceThresholdPct: 12,
  trainingHorizonBars: 8,
  trainingLookbackDays: 21,
  quantShortWindow: 20,
  quantLongWindow: 50,
};

export type AiRuleMetric =
  | 'whaleLongPct'
  | 'whaleCoinSkewPct'
  | 'fundingApr'
  | 'markOraclePremiumPct'
  | 'oiMillionUsd'
  | 'l2ImbalancePct'
  | 'netTakerDeltaK'
  | 'rsi14'
  | 'adx14'
  | 'ema20DistPct'
  | 'divergenceBias'
  | 'quantSmaSpreadPct'
  | 'quantSmaSignal';

export type AiRuleOperator = '>' | '<' | '>=' | '<=' | '==';
export type AiRuleEffect = 'BOOST_LONG' | 'BOOST_SHORT' | 'FORCE_WAIT';

export interface CustomAiRule {
  id: string;
  name: string;
  enabled: boolean;
  metric: AiRuleMetric;
  operator: AiRuleOperator;
  value: number;
  effect: AiRuleEffect;
  points: number; // absolute score impact (0..40)
}

export const AI_RULE_METRIC_META: Record<
  AiRuleMetric,
  { labelId: string; labelEn: string; unit: string; category: 'On-Chain' | 'Microstructure' | 'Technical' | 'Quant' }
> = {
  whaleLongPct: { labelId: 'Whale Global Long %', labelEn: 'Global Whale Long %', unit: '%', category: 'On-Chain' },
  whaleCoinSkewPct: { labelId: 'Skew Whale Koin (%)', labelEn: 'Coin Whale Skew %', unit: '%', category: 'On-Chain' },
  fundingApr: { labelId: 'Funding Rate APR', labelEn: 'Funding Rate APR', unit: '%', category: 'On-Chain' },
  markOraclePremiumPct: { labelId: 'Basis Mark vs Oracle', labelEn: 'Mark/Oracle Premium', unit: '%', category: 'On-Chain' },
  oiMillionUsd: { labelId: 'Open Interest ($M)', labelEn: 'Open Interest ($M)', unit: 'M', category: 'On-Chain' },
  l2ImbalancePct: { labelId: 'Imbalance Book L2', labelEn: 'L2 Book Imbalance', unit: '%', category: 'Microstructure' },
  netTakerDeltaK: { labelId: 'Net Taker Delta ($K)', labelEn: 'Net Taker Delta ($K)', unit: 'K', category: 'Microstructure' },
  rsi14: { labelId: 'RSI (14)', labelEn: 'RSI (14)', unit: '', category: 'Technical' },
  adx14: { labelId: 'ADX (14) Tren', labelEn: 'ADX (14) Strength', unit: '', category: 'Technical' },
  ema20DistPct: { labelId: 'Jarak Harga vs EMA20', labelEn: 'EMA20 Distance %', unit: '%', category: 'Technical' },
  divergenceBias: { labelId: 'RSI Divergence (-1/0/+1)', labelEn: 'RSI Divergence (-1/0/+1)', unit: '', category: 'Technical' },
  quantSmaSpreadPct: { labelId: 'Spread SMA Short/Long (%)', labelEn: 'Quant SMA Spread %', unit: '%', category: 'Quant' },
  quantSmaSignal: { labelId: 'Sinyal Quant SMA (1/0)', labelEn: 'Quant SMA Signal (1/0)', unit: '', category: 'Quant' },
};

export const DEFAULT_CUSTOM_AI_RULES: CustomAiRule[] = [
  {
    id: 'rule-whale-bull',
    name: 'Whale On-Chain Dominan Long',
    enabled: true,
    metric: 'whaleCoinSkewPct',
    operator: '>=',
    value: 20,
    effect: 'BOOST_LONG',
    points: 14,
  },
  {
    id: 'rule-funding-squeeze',
    name: 'Funding Ekstrem Overheated (Kontrarian)',
    enabled: true,
    metric: 'fundingApr',
    operator: '>',
    value: 75,
    effect: 'BOOST_SHORT',
    points: 12,
  },
  {
    id: 'rule-rsi-oversold-l2',
    name: 'L2 Bid Wall Kuat + Imbalance',
    enabled: true,
    metric: 'l2ImbalancePct',
    operator: '>=',
    value: 15,
    effect: 'BOOST_LONG',
    points: 10,
  },
  {
    id: 'rule-adx-chop-guard',
    name: 'Filter Chop ADX Lemah',
    enabled: false,
    metric: 'adx14',
    operator: '<',
    value: 16,
    effect: 'FORCE_WAIT',
    points: 15,
  },
];

export interface EvaluatedCustomRule {
  rule: CustomAiRule;
  actualValue: number;
  matched: boolean;
  signedDelta: number;
}

export function computeLatestQuantSmaMetrics(
  candles: ParsedCandle[] | undefined,
  shortWindow = 20,
  longWindow = 50
): {
  shortWindow: number;
  longWindow: number;
  smaShort: number | null;
  smaLong: number | null;
  spreadPct: number;
  signal: 0 | 1;
  shiftedPosition: 0 | 1;
  strategyReturnPct: number | null;
  marketReturnPct: number | null;
  alphaPct: number | null;
} {
  const shortW = Math.max(2, Math.floor(shortWindow));
  const longW = Math.max(shortW + 1, Math.floor(longWindow));
  if (!candles || candles.length < longW + 2) {
    return {
      shortWindow: shortW,
      longWindow: longW,
      smaShort: null,
      smaLong: null,
      spreadPct: 0,
      signal: 0,
      shiftedPosition: 0,
      strategyReturnPct: null,
      marketReturnPct: null,
      alphaPct: null,
    };
  }

  const n = candles.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + candles[i].close;

  const smaShortAt = (idx: number) =>
    idx >= shortW - 1 ? (prefix[idx + 1] - prefix[idx + 1 - shortW]) / shortW : null;
  const smaLongAt = (idx: number) =>
    idx >= longW - 1 ? (prefix[idx + 1] - prefix[idx + 1 - longW]) / longW : null;

  let cumMkt = 1.0;
  let cumStrat = 1.0;
  let prevSig: 0 | 1 = 0;
  const startIdx = Math.max(1, longW - 1);
  for (let i = startIdx; i < n; i++) {
    const s = smaShortAt(i)!;
    const l = smaLongAt(i)!;
    const sig: 0 | 1 = s > l ? 1 : 0;
    const prevPx = candles[i - 1].close;
    const ret = prevPx > 0 ? (candles[i].close - prevPx) / prevPx : 0;
    const pos: 0 | 1 = i > startIdx ? prevSig : sig;
    cumMkt *= 1 + ret;
    cumStrat *= 1 + ret * pos;
    prevSig = sig;
  }

  const lastS = smaShortAt(n - 1)!;
  const lastL = smaLongAt(n - 1)!;
  const prevS = smaShortAt(n - 2);
  const prevL = smaLongAt(n - 2);
  const signal: 0 | 1 = lastS > lastL ? 1 : 0;
  const shiftedPosition: 0 | 1 = prevS !== null && prevL !== null && prevS > prevL ? 1 : 0;
  const spreadPct = lastL > 0 ? ((lastS - lastL) / lastL) * 100 : 0;
  const mktRetPct = (cumMkt - 1) * 100;
  const stratRetPct = (cumStrat - 1) * 100;

  return {
    shortWindow: shortW,
    longWindow: longW,
    smaShort: lastS,
    smaLong: lastL,
    spreadPct,
    signal,
    shiftedPosition,
    strategyReturnPct: +stratRetPct.toFixed(2),
    marketReturnPct: +mktRetPct.toFixed(2),
    alphaPct: +(stratRetPct - mktRetPct).toFixed(2),
  };
}

export function extractRuleMetrics(params: {
  midPrice: number;
  market?: Market;
  orderflow: OrderflowSnapshot;
  rsi: number | null;
  adx: number | null;
  ema20: number | null;
  divergence: RsiDivergenceSignal | null;
  whaleSummary?: {
    longPct: number;
    byCoin: Record<string, { longUsd: number; shortUsd: number; totalUsd: number }>;
  } | null;
  coin: string;
  quantSmaSpreadPct?: number;
  quantSmaSignal?: number;
}): Record<AiRuleMetric, number> {
  const {
    midPrice,
    market,
    orderflow,
    rsi,
    adx,
    ema20,
    divergence,
    whaleSummary,
    coin,
    quantSmaSpreadPct = 0,
    quantSmaSignal = 0,
  } = params;
  const coinWhale = whaleSummary?.byCoin?.[coin];
  const whaleCoinSkewPct =
    coinWhale && coinWhale.totalUsd > 0
      ? ((coinWhale.longUsd - coinWhale.shortUsd) / coinWhale.totalUsd) * 100
      : 0;
  const ema20DistPct = ema20 && ema20 > 0 && midPrice > 0 ? ((midPrice - ema20) / ema20) * 100 : 0;

  return {
    whaleLongPct: whaleSummary ? whaleSummary.longPct : 50,
    whaleCoinSkewPct,
    fundingApr: market?.fundingApr ?? 0,
    markOraclePremiumPct: market?.premium ?? 0,
    oiMillionUsd: (market?.oi ?? 0) / 1e6,
    l2ImbalancePct: orderflow.imbalancePct,
    netTakerDeltaK: orderflow.netDeltaUsd / 1000,
    rsi14: rsi ?? 50,
    adx14: adx ?? 20,
    ema20DistPct,
    divergenceBias: divergence ? (divergence.bias === 'BULLISH' ? 1 : -1) : 0,
    quantSmaSpreadPct,
    quantSmaSignal,
  };
}

export function evaluateCustomAiRules(
  rules: CustomAiRule[],
  metrics: Record<AiRuleMetric, number>
): {
  evaluated: EvaluatedCustomRule[];
  matchedRules: EvaluatedCustomRule[];
  totalDeltaScore: number;
  forceWaitRule: CustomAiRule | null;
} {
  const evaluated: EvaluatedCustomRule[] = [];
  let totalDeltaScore = 0;
  let forceWaitRule: CustomAiRule | null = null;

  for (const rule of rules) {
    const actualValue = metrics[rule.metric] ?? 0;
    let cmp = false;
    if (rule.enabled) {
      if (rule.operator === '>') cmp = actualValue > rule.value;
      else if (rule.operator === '<') cmp = actualValue < rule.value;
      else if (rule.operator === '>=') cmp = actualValue >= rule.value;
      else if (rule.operator === '<=') cmp = actualValue <= rule.value;
      else if (rule.operator === '==') cmp = Math.abs(actualValue - rule.value) < 0.001;
    }

    let signedDelta = 0;
    if (cmp) {
      if (rule.effect === 'BOOST_LONG') signedDelta = Math.abs(rule.points);
      else if (rule.effect === 'BOOST_SHORT') signedDelta = -Math.abs(rule.points);
      else if (rule.effect === 'FORCE_WAIT' && !forceWaitRule) forceWaitRule = rule;
      totalDeltaScore += signedDelta;
    }

    evaluated.push({ rule, actualValue, matched: cmp, signedDelta });
  }

  return {
    evaluated,
    matchedRules: evaluated.filter(e => e.matched),
    totalDeltaScore: Math.max(-45, Math.min(45, totalDeltaScore)),
    forceWaitRule,
  };
}

export interface OnChainTrainedModel {
  id: string;
  coin: string;
  tf: string;
  trainedAt: number;
  horizonBars: number;
  sampleBars: number;
  trainSamples: number;
  valSamples: number;
  fundingSamplesUsed: number;
  whaleBiasInjected: boolean;
  trainAccuracyPct: number;
  validationAccuracyPct: number;
  winRatePct: number;
  profitFactor: number;
  learnedWeights: CustomAiWeights;
  featureCoefficients: Record<keyof CustomAiWeights, number>;
  quantStrategyReturnPct?: number;
  quantMarketReturnPct?: number;
  quantAlphaPct?: number;
  lossCurve: number[];
}

export function trainOnChainAiModel(params: {
  coin: string;
  tf: string;
  candles: ParsedCandle[];
  fundingHistory: FundingHistoryItem[];
  market?: Market;
  whaleCoinSkewPct?: number | null;
  horizonBars?: number;
  epochs?: number;
  learningRate?: number;
  quantShortWindow?: number;
  quantLongWindow?: number;
}): OnChainTrainedModel | null {
  const {
    coin,
    tf,
    candles,
    fundingHistory,
    market,
    whaleCoinSkewPct = null,
    horizonBars = 8,
    epochs = 90,
    learningRate = 0.14,
    quantShortWindow = 20,
    quantLongWindow = 50,
  } = params;

  const shortW = Math.max(2, Math.floor(quantShortWindow));
  const longW = Math.max(shortW + 1, Math.floor(quantLongWindow));
  if (candles.length < Math.max(90, longW + 20) + horizonBars) return null;

  // Precompute technical + volume flow + Quantitative SMA series cleanly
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

  const quantStats = computeLatestQuantSmaMetrics(candles, shortW, longW);

  // Sort on-chain Hyperliquid L1 funding history chronologically
  const sortedFunding = [...fundingHistory]
    .map(f => ({
      time: f.time,
      ratePctHr: +f.fundingRate * 100,
      apr: +f.fundingRate * 100 * 24 * 365,
      premPct: +f.premium * 100,
    }))
    .sort((a, b) => a.time - b.time);

  // Build aligned 6-feature vectors [orderflow, funding, whales, divergence, trend, quant]
  interface SampleRow {
    x: [number, number, number, number, number, number];
    y: number; // 1 = forward up move, 0 = forward down move
    fwdRet: number;
  }

  const samples: SampleRow[] = [];
  let fPtr = 0;
  const startBar = Math.max(55, longW);

  for (let i = startBar; i < candles.length - horizonBars; i++) {
    const c = candles[i];
    const tSec = c.time as number;
    const e20 = ema20ByTime.get(tSec);
    const e50 = ema50ByTime.get(tSec);
    const rsi = rsiByTime.get(tSec);
    const hist = histByTime.get(tSec);
    if (e20 === undefined || e50 === undefined || rsi === undefined || hist === undefined) continue;

    while (fPtr + 1 < sortedFunding.length && sortedFunding[fPtr + 1].time <= c.rawTimeMs) {
      fPtr++;
    }
    const fRec = sortedFunding[fPtr];

    // 1. Orderflow / Candle Taker Pressure proxy (-1..+1)
    const range = Math.max(1e-9, c.high - c.low);
    const bodyRatio = (c.close - c.open) / range;
    let volSum = 0;
    for (let k = i - 19; k <= i; k++) volSum += candles[k].volume;
    const avgVol = Math.max(1e-9, volSum / 20);
    const relVol = Math.min(2.2, c.volume / avgVol);
    const fOrderflow = Math.max(-1, Math.min(1, bodyRatio * (0.65 + relVol * 0.25)));

    // 2. Historical Hyperliquid On-Chain Funding + Basis Premium (-1..+1)
    let fFunding = 0;
    if (fRec) {
      const aprNorm = Math.max(-1, Math.min(1, (fRec.apr - 10.95) / 55));
      const premNorm = Math.max(-1, Math.min(1, fRec.premPct / 0.15));
      fFunding = Math.max(-1, Math.min(1, aprNorm * 0.65 + premNorm * 0.35));
    } else if (market) {
      fFunding = Math.max(-1, Math.min(1, (market.fundingApr - 10.95) / 55));
    }

    // 3. On-Chain Smart Flow / Volume Expansion + Funding Alignment (-1..+1)
    const prev5Close = candles[i - 5].close;
    const mom5 = prev5Close > 0 ? ((c.close - prev5Close) / prev5Close) * 100 : 0;
    const liveWhaleAnchor = whaleCoinSkewPct !== null ? (whaleCoinSkewPct / 100) * 0.2 : 0;
    const fWhales = Math.max(
      -1,
      Math.min(1, (mom5 / 3) * 0.55 + (relVol - 1) * Math.sign(bodyRatio || 1) * 0.35 + liveWhaleAnchor)
    );

    // 4. RSI & MACD Momentum Oscillator (-1..+1)
    const rsiCentered = (rsi - 50) / 30;
    const histNorm = c.close > 0 ? Math.max(-1, Math.min(1, (hist / c.close) * 400)) : 0;
    const fDivergence = Math.max(-1, Math.min(1, rsiCentered * 0.6 + histNorm * 0.4));

    // 5. Trend Structure EMA20/EMA50 (-1..+1)
    const emaSpreadPct = e50 > 0 ? ((e20 - e50) / e50) * 100 : 0;
    const pxAbove20 = e20 > 0 ? ((c.close - e20) / e20) * 100 : 0;
    const fTrend = Math.max(-1, Math.min(1, emaSpreadPct * 0.45 + pxAbove20 * 0.35));

    // 6. Quantitative SMA Crossover & Shifted Signal (SMA_Short > SMA_Long) (-1..+1)
    const smaS = (prefix[i + 1] - prefix[i + 1 - shortW]) / shortW;
    const smaL = (prefix[i + 1] - prefix[i + 1 - longW]) / longW;
    const smaSpreadPct = smaL > 0 ? ((smaS - smaL) / smaL) * 100 : 0;
    const smaSig = smaS > smaL ? 0.35 : -0.35;
    const fQuant = Math.max(-1, Math.min(1, smaSig + (smaSpreadPct / 2.5) * 0.65));

    const fwdClose = candles[i + horizonBars].close;
    const fwdRet = c.close > 0 ? (fwdClose - c.close) / c.close : 0;
    if (Math.abs(fwdRet) < 0.0012) continue;

    samples.push({
      x: [fOrderflow, fFunding, fWhales, fDivergence, fTrend, fQuant],
      y: fwdRet > 0 ? 1 : 0,
      fwdRet,
    });
  }

  if (samples.length < 30) return null;

  // Chronological 70% Train / 30% Out-of-Sample Validation split (no lookahead leakage)
  const splitIdx = Math.max(20, Math.floor(samples.length * 0.7));
  const trainSet = samples.slice(0, splitIdx);
  const valSet = samples.slice(splitIdx);

  const w = [0.18, 0.17, 0.18, 0.16, 0.16, 0.15];
  let bias = 0;
  const l2 = 0.015;
  const lossCurve: number[] = [];
  const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-15, Math.min(15, z))));

  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradW = [0, 0, 0, 0, 0, 0];
    let gradB = 0;
    let totalLoss = 0;

    for (const row of trainSet) {
      let z = bias;
      for (let j = 0; j < 6; j++) z += w[j] * row.x[j];
      const pred = sigmoid(z);
      const err = pred - row.y;
      totalLoss += -(
        row.y * Math.log(Math.max(1e-7, pred)) +
        (1 - row.y) * Math.log(Math.max(1e-7, 1 - pred))
      );

      for (let j = 0; j < 6; j++) gradW[j] += err * row.x[j];
      gradB += err;
    }

    const n = trainSet.length;
    for (let j = 0; j < 6; j++) {
      w[j] -= learningRate * (gradW[j] / n + l2 * w[j]);
    }
    bias -= learningRate * (gradB / n);

    if (epoch % Math.max(1, Math.floor(epochs / 10)) === 0 || epoch === epochs - 1) {
      lossCurve.push(+(totalLoss / n).toFixed(4));
    }
  }

  const evalSet = (rows: SampleRow[]) => {
    let correct = 0;
    let wins = 0;
    let grossWin = 0;
    let grossLoss = 0;
    for (const r of rows) {
      let z = bias;
      for (let j = 0; j < 6; j++) z += w[j] * r.x[j];
      const p = sigmoid(z);
      const predDir = p >= 0.5 ? 1 : 0;
      if (predDir === r.y) correct++;
      const dirSign = predDir === 1 ? 1 : -1;
      const tradeRet = r.fwdRet * dirSign;
      if (tradeRet > 0) {
        wins++;
        grossWin += tradeRet;
      } else {
        grossLoss += Math.abs(tradeRet);
      }
    }
    return {
      acc: rows.length ? (correct / rows.length) * 100 : 50,
      winRate: rows.length ? (wins / rows.length) * 100 : 50,
      pf: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 1,
    };
  };

  const trainMetrics = evalSet(trainSet);
  const valMetrics = evalSet(valSet.length ? valSet : trainSet);

  // Convert learned absolute coefficients into 6-pillar CustomAiWeights summing to 100
  const absW = w.map(val => Math.max(0.06, Math.abs(val)));
  const absSum = absW.reduce((a, b) => a + b, 0);
  const wOrderflow = Math.max(5, Math.round((absW[0] / absSum) * 100));
  const wFunding = Math.max(5, Math.round((absW[1] / absSum) * 100));
  const wWhales = Math.max(5, Math.round((absW[2] / absSum) * 100));
  const wDivergence = Math.max(5, Math.round((absW[3] / absSum) * 100));
  const wTrend = Math.max(5, Math.round((absW[4] / absSum) * 100));
  const wQuant = Math.max(5, 100 - (wOrderflow + wFunding + wWhales + wDivergence + wTrend));

  return {
    id: `model-${coin}-${tf}-${Date.now()}`,
    coin,
    tf,
    trainedAt: Date.now(),
    horizonBars,
    sampleBars: samples.length,
    trainSamples: trainSet.length,
    valSamples: valSet.length,
    fundingSamplesUsed: sortedFunding.length,
    whaleBiasInjected: whaleCoinSkewPct !== null,
    trainAccuracyPct: +trainMetrics.acc.toFixed(1),
    validationAccuracyPct: +valMetrics.acc.toFixed(1),
    winRatePct: +valMetrics.winRate.toFixed(1),
    profitFactor: +Math.min(9.9, valMetrics.pf).toFixed(2),
    learnedWeights: {
      orderflow: wOrderflow,
      funding: wFunding,
      whales: wWhales,
      divergence: wDivergence,
      trend: wTrend,
      quant: wQuant,
    },
    featureCoefficients: {
      orderflow: +w[0].toFixed(3),
      funding: +w[1].toFixed(3),
      whales: +w[2].toFixed(3),
      divergence: +w[3].toFixed(3),
      trend: +w[4].toFixed(3),
      quant: +w[5].toFixed(3),
    },
    quantStrategyReturnPct: quantStats.strategyReturnPct ?? undefined,
    quantMarketReturnPct: quantStats.marketReturnPct ?? undefined,
    quantAlphaPct: quantStats.alphaPct ?? undefined,
    lossCurve,
  };
}

export interface CustomAiWeights {
  orderflow: number;
  funding: number;
  whales: number;
  divergence: number;
  trend: number;
  quant?: number;
}

export const DEFAULT_AI_WEIGHTS: CustomAiWeights = {
  orderflow: 18,
  funding: 17,
  whales: 18,
  divergence: 16,
  trend: 16,
  quant: 15,
};

export const AI_MODEL_PRESETS: Array<{
  id: string;
  label: string;
  labelId: string;
  weights: CustomAiWeights;
}> = [
  {
    id: 'BALANCED',
    label: 'Balanced Quant + SMA',
    labelId: 'Seimbang (On-Chain + Quant)',
    weights: { orderflow: 18, funding: 17, whales: 18, divergence: 16, trend: 16, quant: 15 },
  },
  {
    id: 'QUANT_SMA_CORE',
    label: 'Quant SMA Crossover',
    labelId: 'Fokus Metode Quant SMA',
    weights: { orderflow: 14, funding: 12, whales: 16, divergence: 12, trend: 16, quant: 30 },
  },
  {
    id: 'WHALE_FOLLOWER',
    label: 'Whale & Flow Focus',
    labelId: 'Ikuti Whale & Flow',
    weights: { orderflow: 22, funding: 14, whales: 32, divergence: 10, trend: 12, quant: 10 },
  },
  {
    id: 'L2_SCALPER',
    label: 'L2 Book & Funding',
    labelId: 'Scalper L2 & Funding',
    weights: { orderflow: 32, funding: 22, whales: 14, divergence: 12, trend: 10, quant: 10 },
  },
];

export interface AiPillarScore {
  id: keyof CustomAiWeights;
  label: string;
  labelId: string;
  score: number;
  maxAbs: number;
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  metric: string;
  insightId: string;
  insightEn: string;
}

export interface CustomAiAnalysisResult {
  verdict: AiVerdict;
  verdictTitleId: string;
  verdictTitleEn: string;
  netScore: number; // -100 .. +100
  bullishScore: number; // 0 .. 100
  bearishScore: number; // 0 .. 100
  confidencePct: number; // 0 .. 100
  actionSide: 'LONG' | 'SHORT' | null;
  pillars: AiPillarScore[];
  matchedRules: EvaluatedCustomRule[];
  ruleScoreDelta: number;
  forceWaitReason: string | null;
  highlightsId: string[];
  highlightsEn: string[];
  riskWarningsId: string[];
  riskWarningsEn: string[];
  executiveSummaryId: string;
  executiveSummaryEn: string;
  conclusionId: string;
  conclusionEn: string;
  supportWallPx: number | null;
  supportWallUsd: number;
  resistanceWallPx: number | null;
  resistanceWallUsd: number;
  fundingHeatmapStats: {
    positiveCount: number;
    negativeCount: number;
    hottestLongCoin: string | null;
    hottestLongApr: number;
    hottestShortCoin: string | null;
    hottestShortApr: number;
  };
  whaleCoinBias: {
    totalUsd: number;
    longUsd: number;
    shortUsd: number;
    whaleCount: number;
    bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  } | null;
}

export function synthesizeCustomAiAnalysis(params: {
  coin: string;
  tf: string;
  midPrice: number;
  market?: Market;
  markets?: Market[];
  globalSentiment: GlobalMarketSentiment;
  analysis: TrendAnalysis;
  autoPlan: AutoTradeSetup;
  orderflow: OrderflowSnapshot;
  book: L2BookData | null;
  rsi: number | null;
  macdHist: number | null;
  divergence: RsiDivergenceSignal | null;
  whaleSummary?: {
    totalNotionalUsd: number;
    longPct: number;
    shortPct: number;
    top3ConcentrationPct: number;
    byCoin: Record<
      string,
      {
        longUsd: number;
        shortUsd: number;
        totalUsd: number;
        whaleCount: number;
        bias: 'LONG' | 'SHORT' | 'NEUTRAL';
      }
    >;
  } | null;
  weights?: CustomAiWeights;
  localSettings?: LocalAiSettings;
  customRules?: CustomAiRule[];
  ema20Value?: number | null;
  candles?: ParsedCandle[];
  trainedModel?: OnChainTrainedModel | null;
  targetRoePct: number;
  planNetRoePct: number;
  planRr: number;
  planLev: number;
  slSafeBeforeLiq: boolean;
}): CustomAiAnalysisResult {
  const {
    coin,
    tf,
    midPrice,
    market,
    markets = [],
    globalSentiment,
    analysis,
    autoPlan,
    orderflow,
    book,
    rsi,
    macdHist,
    divergence,
    whaleSummary = null,
    weights = DEFAULT_AI_WEIGHTS,
    localSettings = DEFAULT_LOCAL_AI_SETTINGS,
    customRules = [],
    ema20Value = null,
    candles,
    trainedModel = null,
    targetRoePct,
    planNetRoePct,
    planRr,
    planLev,
    slSafeBeforeLiq,
  } = params;

  const fmtLocalPx = (p: number) => {
    if (!p || !Number.isFinite(p)) return '—';
    if (p >= 1000) return `$${p.toLocaleString('en-US', { maximumFractionDigits: 1 })}`;
    if (p >= 1) return `$${p.toFixed(3)}`;
    return `$${p.toPrecision(4)}`;
  };
  const fmtUsdCompact = (v: number) => {
    const abs = Math.abs(v);
    const sign = v < 0 ? '-' : '';
    if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
    return `${sign}$${abs.toFixed(0)}`;
  };

  // Extract strongest Bid Support & Ask Resistance Liquidity Walls from L2Book
  let supportWallPx: number | null = null;
  let supportWallUsd = 0;
  for (const lvl of book?.levels?.[0]?.slice(0, 16) || []) {
    const ntl = +lvl.px * +lvl.sz;
    if (ntl > supportWallUsd) {
      supportWallUsd = ntl;
      supportWallPx = +lvl.px;
    }
  }
  let resistanceWallPx: number | null = null;
  let resistanceWallUsd = 0;
  for (const lvl of book?.levels?.[1]?.slice(0, 16) || []) {
    const ntl = +lvl.px * +lvl.sz;
    if (ntl > resistanceWallUsd) {
      resistanceWallUsd = ntl;
      resistanceWallPx = +lvl.px;
    }
  }

  // Funding Rate Heatmap Cross-Market Stats
  let positiveCount = 0;
  let negativeCount = 0;
  let hottestLongCoin: string | null = null;
  let hottestLongApr = -Infinity;
  let hottestShortCoin: string | null = null;
  let hottestShortApr = Infinity;
  for (const m of markets) {
    if (m.fundingApr > 0.5) positiveCount++;
    else if (m.fundingApr < -0.5) negativeCount++;
    if (m.vol >= 250000) {
      if (m.fundingApr > hottestLongApr) {
        hottestLongApr = m.fundingApr;
        hottestLongCoin = m.coin;
      }
      if (m.fundingApr < hottestShortApr) {
        hottestShortApr = m.fundingApr;
        hottestShortCoin = m.coin;
      }
    }
  }
  const fundingHeatmapStats = {
    positiveCount,
    negativeCount,
    hottestLongCoin,
    hottestLongApr: Number.isFinite(hottestLongApr) ? hottestLongApr : 0,
    hottestShortCoin,
    hottestShortApr: Number.isFinite(hottestShortApr) ? hottestShortApr : 0,
  };

  const whaleCoinAgg = whaleSummary?.byCoin?.[coin] || null;
  const whaleCoinBias = whaleCoinAgg
    ? {
        totalUsd: whaleCoinAgg.totalUsd,
        longUsd: whaleCoinAgg.longUsd,
        shortUsd: whaleCoinAgg.shortUsd,
        whaleCount: whaleCoinAgg.whaleCount,
        bias: whaleCoinAgg.bias,
      }
    : null;

  // Normalize custom AI 6-pillar weights (including Quant SMA Crossover) to sum to 100
  const rawQ = Math.max(1, weights.quant ?? 15);
  const rawWeightSum =
    Math.max(1, weights.orderflow) +
    Math.max(1, weights.funding) +
    Math.max(1, weights.whales) +
    Math.max(1, weights.divergence) +
    Math.max(1, weights.trend) +
    rawQ;

  const wOrderflow = Math.round((Math.max(1, weights.orderflow) / rawWeightSum) * 100);
  const wFunding = Math.round((Math.max(1, weights.funding) / rawWeightSum) * 100);
  const wWhales = Math.round((Math.max(1, weights.whales) / rawWeightSum) * 100);
  const wDivergence = Math.round((Math.max(1, weights.divergence) / rawWeightSum) * 100);
  const wTrend = Math.round((Math.max(1, weights.trend) / rawWeightSum) * 100);
  const wQuant = Math.max(1, 100 - (wOrderflow + wFunding + wWhales + wDivergence + wTrend));

  // Pillar 1: Trend Structure & ADX Regime (normalized -1..+1 -> scaled by wTrend)
  let rawTrend = 0;
  const adxVal = autoPlan.adx?.adx ?? null;
  if (analysis.qualifiedSide === 'LONG') {
    rawTrend = adxVal && adxVal >= 25 ? 1.0 : 0.75;
  } else if (analysis.qualifiedSide === 'SHORT') {
    rawTrend = adxVal && adxVal >= 25 ? -1.0 : -0.75;
  } else {
    rawTrend = Math.max(-0.6, Math.min(0.6, (analysis.longCount - analysis.shortCount) * 0.15));
  }
  const pTrendScore = Math.round(rawTrend * wTrend);
  const pTrendBias: AiPillarScore['bias'] =
    rawTrend >= 0.25 ? 'LONG' : rawTrend <= -0.25 ? 'SHORT' : 'NEUTRAL';

  // Pillar 2: RSI(14) Divergence & Momentum
  let rawDiv = 0;
  if (divergence) {
    const divStrength = divergence.category === 'REGULAR' ? 0.7 : 0.55;
    rawDiv += divergence.bias === 'BULLISH' ? divStrength : -divStrength;
  }
  if (macdHist !== null) {
    rawDiv += macdHist > 0 ? 0.2 : macdHist < 0 ? -0.2 : 0;
  }
  if (rsi !== null) {
    if (rsi >= 55 && rsi <= 70) rawDiv += 0.15;
    else if (rsi <= 45 && rsi >= 30) rawDiv -= 0.15;
    else if (rsi > 75) rawDiv -= 0.2;
    else if (rsi < 25) rawDiv += 0.2;
  }
  rawDiv = Math.max(-1, Math.min(1, rawDiv));
  const pDivScore = Math.round(rawDiv * wDivergence);
  const pDivBias: AiPillarScore['bias'] =
    rawDiv >= 0.22 ? 'LONG' : rawDiv <= -0.22 ? 'SHORT' : 'NEUTRAL';

  // Pillar 3: Live Orderbook Depth & Liquidity Walls (uses LocalAiSettings L2 threshold)
  const l2Thresh = Math.max(3, localSettings.l2ImbalanceThresholdPct);
  let rawOrderflow = 0;
  if (orderflow.imbalancePct > l2Thresh) rawOrderflow += 0.55;
  else if (orderflow.imbalancePct > 3) rawOrderflow += 0.3;
  else if (orderflow.imbalancePct < -l2Thresh) rawOrderflow -= 0.55;
  else if (orderflow.imbalancePct < -3) rawOrderflow -= 0.3;

  if (orderflow.netDeltaUsd > 15000) rawOrderflow += 0.38;
  else if (orderflow.netDeltaUsd > 0) rawOrderflow += 0.15;
  else if (orderflow.netDeltaUsd < -15000) rawOrderflow -= 0.38;
  else if (orderflow.netDeltaUsd < 0) rawOrderflow -= 0.15;

  rawOrderflow = Math.max(-1, Math.min(1, rawOrderflow));
  const pOrderflowScore = Math.round(rawOrderflow * wOrderflow);
  const pOrderflowBias: AiPillarScore['bias'] =
    rawOrderflow >= 0.22 ? 'LONG' : rawOrderflow <= -0.22 ? 'SHORT' : 'NEUTRAL';

  // Pillar 4: Funding Rate Heatmap & OI Pressure (uses LocalAiSettings funding extreme threshold)
  let rawFunding = 0;
  const fApr = market?.fundingApr ?? 0;
  const chg24 = market?.chg ?? 0;
  const fundExt = Math.max(25, localSettings.fundingExtremeApr);
  if (chg24 > 1.2 && fApr > 0 && fApr < fundExt) rawFunding += 0.4;
  else if (chg24 < -1.2 && fApr < 0 && fApr > -fundExt) rawFunding -= 0.4;
  else if (fApr >= fundExt) rawFunding -= 0.38;
  else if (fApr <= -Math.min(35, fundExt * 0.55)) rawFunding += 0.38;

  if (globalSentiment.sentimentScore >= 57) rawFunding += 0.3;
  else if (globalSentiment.sentimentScore <= 43) rawFunding -= 0.3;

  if (positiveCount > negativeCount * 1.4) rawFunding += 0.15;
  else if (negativeCount > positiveCount * 1.4) rawFunding -= 0.15;

  rawFunding = Math.max(-1, Math.min(1, rawFunding));
  const pFundingScore = Math.round(rawFunding * wFunding);
  const pFundingBias: AiPillarScore['bias'] =
    rawFunding >= 0.22 ? 'LONG' : rawFunding <= -0.22 ? 'SHORT' : 'NEUTRAL';

  // Pillar 5: Live Whale Positioning & Concentration (respects minWhaleUsdThreshold)
  let rawWhales = 0;
  if (whaleSummary && whaleSummary.totalNotionalUsd > 0) {
    if (whaleCoinBias && whaleCoinBias.totalUsd >= localSettings.minWhaleUsdThreshold) {
      const coinSkew = (whaleCoinBias.longUsd - whaleCoinBias.shortUsd) / whaleCoinBias.totalUsd;
      rawWhales += coinSkew * 0.72;
    } else if (whaleCoinBias && whaleCoinBias.totalUsd > 0) {
      const coinSkew = (whaleCoinBias.longUsd - whaleCoinBias.shortUsd) / whaleCoinBias.totalUsd;
      rawWhales += coinSkew * 0.35;
    }
    const globalWhaleSkew = (whaleSummary.longPct - whaleSummary.shortPct) / 100;
    rawWhales += globalWhaleSkew * 0.4;
  } else if (autoPlan.status === 'ACTIVE' && autoPlan.side) {
    const dir = autoPlan.side === 'LONG' ? 1 : -1;
    rawWhales = dir * (autoPlan.meetsMin25Roe ? 0.5 : 0.3);
  }
  rawWhales = Math.max(-1, Math.min(1, rawWhales));
  const pWhalesScore = Math.round(rawWhales * wWhales);
  const pWhalesBias: AiPillarScore['bias'] =
    rawWhales >= 0.18 ? 'LONG' : rawWhales <= -0.18 ? 'SHORT' : 'NEUTRAL';

  // Pillar 6: Quantitative SMA Crossover Method & Live Alpha Backtest
  const qMetrics = computeLatestQuantSmaMetrics(
    candles,
    localSettings.quantShortWindow ?? 20,
    localSettings.quantLongWindow ?? 50
  );
  let rawQuant = 0;
  if (qMetrics.smaShort !== null && qMetrics.smaLong !== null) {
    const dir = qMetrics.signal === 1 ? 0.45 : -0.45;
    const spreadScore = Math.max(-0.55, Math.min(0.55, (qMetrics.spreadPct / 2.5) * 0.55));
    rawQuant = Math.max(-1, Math.min(1, dir + spreadScore));
  } else if (ema20Value && midPrice > 0) {
    const dist = ((midPrice - ema20Value) / ema20Value) * 100;
    rawQuant = Math.max(-0.6, Math.min(0.6, dist / 2));
  }
  const pQuantScore = Math.round(rawQuant * wQuant);
  const pQuantBias: AiPillarScore['bias'] =
    rawQuant >= 0.2 ? 'LONG' : rawQuant <= -0.2 ? 'SHORT' : 'NEUTRAL';

  const pillars: AiPillarScore[] = [
    {
      id: 'orderflow',
      label: 'Orderbook Depth',
      labelId: 'Buku Order (Minat Beli vs Jual)',
      score: pOrderflowScore,
      maxAbs: wOrderflow,
      bias: pOrderflowBias,
      metric: `Imb ${orderflow.imbalancePct >= 0 ? '+' : ''}${orderflow.imbalancePct.toFixed(1)}% · ${fmtUsdCompact(orderflow.bidUsd)} / ${fmtUsdCompact(orderflow.askUsd)}`,
      insightId: `Antrean orderbook (daftar pesanan beli & jual): minat beli ${fmtUsdCompact(orderflow.bidUsd)} vs minat jual ${fmtUsdCompact(orderflow.askUsd)} (${orderflow.imbalancePct >= 0 ? 'pembeli lebih mendominasi' : 'penjual lebih mendominasi'} ${Math.abs(orderflow.imbalancePct).toFixed(1)}%). Tembok penahan bawah (Bid Wall) di ${fmtLocalPx(supportWallPx || 0)} & batas jual atas (Ask Wall) di ${fmtLocalPx(resistanceWallPx || 0)}.`,
      insightEn: `Top-12 Bid depth ${fmtUsdCompact(orderflow.bidUsd)} vs Ask ${fmtUsdCompact(orderflow.askUsd)} (${orderflow.imbalancePct >= 0 ? '+' : ''}${orderflow.imbalancePct.toFixed(1)}% imbalance). Bid wall at ${fmtLocalPx(supportWallPx || 0)}, Ask wall at ${fmtLocalPx(resistanceWallPx || 0)}.`,
    },
    {
      id: 'funding',
      label: 'Funding Heatmap',
      labelId: 'Funding APR (Biaya Pasar Futures)',
      score: pFundingScore,
      maxAbs: wFunding,
      bias: pFundingBias,
      metric: `${coin} ${fApr >= 0 ? '+' : ''}${fApr.toFixed(1)}% APR · L/S ${globalSentiment.longShortRatio.toFixed(2)}x`,
      insightId: `Funding APR (biaya rutin tahunan antar trader Long & Short) ${coin} di ${fApr >= 0 ? '+' : ''}${fApr.toFixed(1)}%/thn — artinya ${fApr >= 0 ? 'lebih ramai posisi naik (Long membayar Short)' : 'lebih ramai posisi turun (Short membayar Long)'}. Total dana kontrak aktif (OI): ${fmtUsdCompact(market?.oi || 0)}.`,
      insightEn: `${coin} funding at ${fApr >= 0 ? '+' : ''}${fApr.toFixed(1)}% APR (${fmtUsdCompact(market?.oi || 0)} OI). Heatmap breadth: ${positiveCount} positive vs ${negativeCount} negative funding; market L/S ${globalSentiment.longShortRatio.toFixed(2)}x.`,
    },
    {
      id: 'whales',
      label: 'Whale Positioning',
      labelId: 'Posisi Dompet Besar (Whale)',
      score: pWhalesScore,
      maxAbs: wWhales,
      bias: pWhalesBias,
      metric: whaleCoinBias
        ? `${coin}: ${fmtUsdCompact(whaleCoinBias.longUsd)}L / ${fmtUsdCompact(whaleCoinBias.shortUsd)}S`
        : whaleSummary
        ? `Top Whales ${whaleSummary.longPct.toFixed(0)}%L / ${whaleSummary.shortPct.toFixed(0)}%S`
        : 'Menyelaraskan data whale…',
      insightId: whaleCoinBias
        ? `${whaleCoinBias.whaleCount} trader bermodal besar (Whale) di ${coin} memegang ${fmtUsdCompact(whaleCoinBias.longUsd)} posisi naik (Long) vs ${fmtUsdCompact(whaleCoinBias.shortUsd)} posisi turun (Short) — arah dominan: ${whaleCoinBias.bias}.`
        : whaleSummary
        ? `Mayoritas dompet besar (${fmtUsdCompact(whaleSummary.totalNotionalUsd)}) terbagi ${whaleSummary.longPct.toFixed(1)}% posisi naik (Long) dan ${whaleSummary.shortPct.toFixed(1)}% posisi turun (Short).`
        : `Sedang membaca posisi terbaru para trader besar langsung dari blockchain Hyperliquid…`,
      insightEn: whaleCoinBias
        ? `${whaleCoinBias.whaleCount} tracked whales on ${coin}: ${fmtUsdCompact(whaleCoinBias.longUsd)} Long vs ${fmtUsdCompact(whaleCoinBias.shortUsd)} Short (${whaleCoinBias.bias} skew).`
        : whaleSummary
        ? `On-chain whale positioning (${fmtUsdCompact(whaleSummary.totalNotionalUsd)}): ${whaleSummary.longPct.toFixed(1)}% Long vs ${whaleSummary.shortPct.toFixed(1)}% Short (${whaleCoinBias ? '' : `${whaleSummary.top3ConcentrationPct.toFixed(0)}% in top 3 coins`}).`
        : `Syncing live Hyperliquid L1 whale clearinghouse positions…`,
    },
    {
      id: 'divergence',
      label: 'RSI Divergence',
      labelId: 'Momentum Harga (RSI 14)',
      score: pDivScore,
      maxAbs: wDivergence,
      bias: pDivBias,
      metric: divergence
        ? `${divergence.label} (${divergence.barsAgo}b)`
        : `RSI ${rsi !== null ? rsi.toFixed(1) : '—'} · Normal`,
      insightId: divergence
        ? `Terdeteksi sinyal pembalikan arah (${divergence.label}, ${divergence.barsAgo} candle lalu). RSI (pengukur tenaga beli/jual skala 0–100) di ${rsi !== null ? rsi.toFixed(1) : '—'}.`
        : `RSI(14) — pengukur kekuatan beli/jual (0–100) — berada di ${rsi !== null ? rsi.toFixed(1) : '—'} (${rsi !== null ? (rsi >= 70 ? 'area jenuh beli, harga sudah naik tinggi & rawan koreksi' : rsi <= 30 ? 'area jenuh jual, penurunan mulai dalam & berpotensi memantul' : 'area wajar/seimbang') : 'netral'}), dengan dorongan MACD ${macdHist !== null ? (macdHist >= 0 ? 'positif (menguat)' : 'negatif (melemah)') : 'datar'}.`,
      insightEn: divergence
        ? `Detected ${divergence.label} (${divergence.barsAgo} bars ago, strength ${divergence.strength}/100) with RSI(14) at ${rsi !== null ? rsi.toFixed(1) : '—'}.`
        : `RSI(14) reads ${rsi !== null ? rsi.toFixed(1) : '—'} with no fresh divergence; MACD histogram is ${macdHist !== null ? (macdHist >= 0 ? 'positive' : 'negative') : 'flat'}.`,
    },
    {
      id: 'trend',
      label: `Trend & ≥${targetRoePct}% ROE`,
      labelId: `Arah Tren & Target Profit ${targetRoePct}%`,
      score: pTrendScore,
      maxAbs: wTrend,
      bias: pTrendBias,
      metric:
        autoPlan.status === 'ACTIVE'
          ? `${autoPlan.side} ${autoPlan.rr.toFixed(2)}R · +${autoPlan.expectedRoePct.toFixed(0)}% ROE`
          : `ADX ${adxVal ? adxVal.toFixed(1) : '—'} · ${planRr.toFixed(2)}R`,
      insightId:
        autoPlan.status === 'ACTIVE'
          ? `Struktur tren mendukung ${autoPlan.side === 'LONG' ? 'Beli (LONG)' : 'Jual (SHORT)'}: Area masuk ${fmtLocalPx(autoPlan.entryPrice)}, batas rugi aman (SL) ${fmtLocalPx(autoPlan.slPrice)}, target untung (TP) ${fmtLocalPx(autoPlan.tpPrice)} — rasio untung ${autoPlan.rr.toFixed(2)}x risiko (estimasi +${autoPlan.expectedRoePct.toFixed(1)}% ROE di ${autoPlan.recommendedLev}x).`
          : `Grafik ${tf} masih bergerak datar/bolak-balik (ADX ${adxVal ? adxVal.toFixed(1) : '—'}, di bawah batas tren kuat), jadi belum ada arah satu jalur yang aman.`,
      insightEn:
        autoPlan.status === 'ACTIVE'
          ? `Active ${autoPlan.side} setup: Entry ${fmtLocalPx(autoPlan.entryPrice)}, SL ${fmtLocalPx(autoPlan.slPrice)}, TP ${fmtLocalPx(autoPlan.tpPrice)} (${autoPlan.recommendedLev}x → +${autoPlan.expectedRoePct.toFixed(1)}% ROE).`
          : `${tf} structure is sideways (${analysis.longCount}L/${analysis.shortCount}S, ADX ${adxVal ? adxVal.toFixed(1) : '—'}); manual plan targets ${planNetRoePct.toFixed(1)}% Net ROE at ${planLev}x.`,
    },
    {
      id: 'quant',
      label: `Quant SMA(${qMetrics.shortWindow}/${qMetrics.longWindow})`,
      labelId: `Strategi Rata-Rata SMA(${qMetrics.shortWindow}/${qMetrics.longWindow})`,
      score: pQuantScore,
      maxAbs: wQuant,
      bias: pQuantBias,
      metric:
        qMetrics.smaShort !== null
          ? `Sig ${qMetrics.signal} (${qMetrics.spreadPct >= 0 ? '+' : ''}${qMetrics.spreadPct.toFixed(2)}%)${
              qMetrics.strategyReturnPct !== null
                ? ` · Ret ${qMetrics.strategyReturnPct >= 0 ? '+' : ''}${qMetrics.strategyReturnPct}%`
                : ''
            }`
          : `SMA ${qMetrics.shortWindow}/${qMetrics.longWindow} · Loading`,
      insightId:
        qMetrics.smaShort !== null && qMetrics.smaLong !== null
          ? `Perbandingan harga rata-rata cepat (${qMetrics.shortWindow} bar) vs lambat (${qMetrics.longWindow} bar) menyarankan ${
              qMetrics.signal === 1 ? 'ikut tren NAIK (LONG)' : 'keluar/tahan tunai dulu (CASH)'
            } dengan selisih garis ${qMetrics.spreadPct >= 0 ? '+' : ''}${qMetrics.spreadPct.toFixed(2)}%. Uji historis ${tf}: strategi +${qMetrics.strategyReturnPct ?? 0}% vs hold biasa ${qMetrics.marketReturnPct ?? 0}%.`
          : `Menunggu cukup data historis untuk menghitung rata-rata ${qMetrics.shortWindow}/${qMetrics.longWindow} bar${
              trainedModel?.quantStrategyReturnPct !== undefined
                ? ` (Model terlatih mencatat hasil uji ${trainedModel.quantStrategyReturnPct}%)`
                : ''
            }.`,
      insightEn:
        qMetrics.smaShort !== null && qMetrics.smaLong !== null
          ? `Quant SMA(${qMetrics.shortWindow}/${qMetrics.longWindow}): Signal=${qMetrics.signal} (${
              qMetrics.signal === 1 ? 'LONG' : 'CASH'
            }, 1-bar shifted=${qMetrics.shiftedPosition}), spread ${qMetrics.spreadPct >= 0 ? '+' : ''}${qMetrics.spreadPct.toFixed(2)}%. Local ${tf} backtest: Strategy ${qMetrics.strategyReturnPct ?? 0}% vs Market ${qMetrics.marketReturnPct ?? 0}%.`
          : `Awaiting ${qMetrics.longWindow} bars for Quant SMA(${qMetrics.shortWindow}/${qMetrics.longWindow}).`,
    },
  ];

  // Evaluate Custom Local Heuristic Rules
  const ruleMetrics = extractRuleMetrics({
    midPrice,
    market,
    orderflow,
    rsi,
    adx: adxVal,
    ema20: ema20Value,
    divergence,
    whaleSummary,
    coin,
    quantSmaSpreadPct: qMetrics.spreadPct,
    quantSmaSignal: qMetrics.signal,
  });
  const ruleEval = evaluateCustomAiRules(customRules, ruleMetrics);

  // Temperature (0..1) gently amplifies secondary conviction variance when > 0.5 or tightens strictly when < 0.3
  const tempFactor = 0.88 + Math.max(0, Math.min(1, localSettings.temperature)) * 0.28;
  const rawComposite =
    pillars.reduce((acc, p) => acc + p.score, 0) * tempFactor + ruleEval.totalDeltaScore;
  const netScore = Math.max(-100, Math.min(100, Math.round(rawComposite)));
  const bullishScore = Math.max(0, Math.min(100, Math.round(50 + netScore * 0.5)));
  const bearishScore = 100 - bullishScore;

  const strongThresh = Math.max(20, localSettings.strongSignalThreshold);
  const biasThresh = Math.max(5, Math.min(strongThresh - 4, localSettings.biasThreshold));

  let verdict: AiVerdict = 'NEUTRAL_WAIT';
  let actionSide: 'LONG' | 'SHORT' | null = null;
  const forceWaitReason = ruleEval.forceWaitRule
    ? `Rule Guard "${ruleEval.forceWaitRule.name}" aktif — AI menahan posisi.`
    : null;

  const confidencePct = Math.min(
    96,
    Math.max(
      20,
      Math.round(
        Math.abs(netScore) * 0.85 +
          (autoPlan.status === 'ACTIVE' ? 18 : 0) +
          ruleEval.matchedRules.length * 3
      )
    )
  );

  if (forceWaitReason) {
    verdict = 'NEUTRAL_WAIT';
    actionSide = null;
  } else if (autoPlan.status === 'SIDEWAYS') {
    if (netScore >= Math.max(biasThresh + 16, 28) && !divergence?.bias.includes('BEAR')) {
      verdict = 'LONG_BIAS';
      actionSide = 'LONG';
    } else if (netScore <= -Math.max(biasThresh + 16, 28) && !divergence?.bias.includes('BULL')) {
      verdict = 'SHORT_BIAS';
      actionSide = 'SHORT';
    } else {
      verdict = 'NEUTRAL_WAIT';
      actionSide = null;
    }
  } else if (autoPlan.side === 'LONG') {
    verdict = netScore >= strongThresh ? 'STRONG_LONG' : netScore >= biasThresh ? 'LONG_BIAS' : 'NEUTRAL_WAIT';
    actionSide = verdict === 'NEUTRAL_WAIT' ? null : 'LONG';
  } else if (autoPlan.side === 'SHORT') {
    verdict = netScore <= -strongThresh ? 'STRONG_SHORT' : netScore <= -biasThresh ? 'SHORT_BIAS' : 'NEUTRAL_WAIT';
    actionSide = verdict === 'NEUTRAL_WAIT' ? null : 'SHORT';
  }

  if (confidencePct < localSettings.minConfidencePct && actionSide !== null) {
    verdict = 'NEUTRAL_WAIT';
    actionSide = null;
  }

  const verdictTitleMap: Record<AiVerdict, { id: string; en: string }> = {
    STRONG_LONG: { id: `PELUANG BELI KUAT (LONG) · INDIKATOR KOMPAK`, en: `STRONG BULLISH · HIGH CONFLUENCE` },
    LONG_BIAS: { id: `CENDERUNG NAIK (BULLISH) · MASUK BERTAHAP`, en: `BULLISH BIAS · SELECTIVE LONG` },
    NEUTRAL_WAIT: { id: `MASIH NETRAL · LEBIH AMAN TUNGGU DULU`, en: `NEUTRAL · STAND ASIDE` },
    SHORT_BIAS: { id: `CENDERUNG TURUN (BEARISH) · WASPADA`, en: `BEARISH BIAS · SELECTIVE SHORT` },
    STRONG_SHORT: { id: `TEKANAN JUAL KUAT (SHORT) · INDIKATOR KOMPAK`, en: `STRONG BEARISH · HIGH CONFLUENCE` },
  };

  const highlightsId: string[] = [];
  const highlightsEn: string[] = [];
  const riskWarningsId: string[] = [];
  const riskWarningsEn: string[] = [];

  for (const mr of ruleEval.matchedRules.slice(0, 3)) {
    const dirLabel =
      mr.rule.effect === 'FORCE_WAIT'
        ? 'TAHAN'
        : `${mr.signedDelta >= 0 ? '+' : ''}${mr.signedDelta} poin`;
    highlightsId.push(`Aturan Kustom "${mr.rule.name}" aktif (${dirLabel}).`);
    highlightsEn.push(`Local Rule "${mr.rule.name}" triggered (${dirLabel}).`);
  }

  if (autoPlan.status === 'ACTIVE' && autoPlan.side) {
    highlightsId.push(
      `Rencana ${autoPlan.side === 'LONG' ? 'Beli (LONG)' : 'Jual (SHORT)'} di harga ${fmtLocalPx(autoPlan.entryPrice)}: potensi hasil +${autoPlan.expectedRoePct.toFixed(1)}% ROE (rasio untung ${autoPlan.rr.toFixed(2)}x risiko, leverage maks ${autoPlan.recommendedLev}x).`
    );
    highlightsEn.push(
      `${autoPlan.side} setup at ${fmtLocalPx(autoPlan.entryPrice)} targets +${autoPlan.expectedRoePct.toFixed(1)}% ROE (${autoPlan.rr.toFixed(2)}R) at ${autoPlan.recommendedLev}x.`
    );
  }
  if (whaleCoinBias) {
    highlightsId.push(
      `Dompet Besar (Whale) ${coin}: ${whaleCoinBias.whaleCount} whale memegang ${fmtUsdCompact(whaleCoinBias.longUsd)} posisi naik (Long) vs ${fmtUsdCompact(whaleCoinBias.shortUsd)} posisi turun (Short).`
    );
    highlightsEn.push(
      `${coin} Whale Positioning: ${whaleCoinBias.whaleCount} tracked whales hold ${fmtUsdCompact(whaleCoinBias.longUsd)} Long vs ${fmtUsdCompact(whaleCoinBias.shortUsd)} Short.`
    );
  }
  if (divergence) {
    highlightsId.push(
      `Sinyal momentum ${divergence.label} pada grafik ${tf}: RSI bergerak ${divergence.rsi1.toFixed(1)} → ${divergence.rsi2.toFixed(1)} (${divergence.barsAgo} candle lalu).`
    );
    highlightsEn.push(
      `${divergence.label} on ${tf}: RSI ${divergence.rsi1.toFixed(1)} → ${divergence.rsi2.toFixed(1)} (${divergence.barsAgo} bars ago).`
    );
  }
  if (supportWallPx && resistanceWallPx) {
    highlightsId.push(
      `Tembok Antrean Orderbook: Tahanan beli kuat di ${fmtLocalPx(supportWallPx)} (${fmtUsdCompact(supportWallUsd)}) & batas jual besar di ${fmtLocalPx(resistanceWallPx)} (${fmtUsdCompact(resistanceWallUsd)}).`
    );
    highlightsEn.push(
      `L2 Liquidity Walls: Bid ${fmtLocalPx(supportWallPx)} (${fmtUsdCompact(supportWallUsd)}) vs Ask ${fmtLocalPx(resistanceWallPx)} (${fmtUsdCompact(resistanceWallUsd)}).`
    );
  }

  if (forceWaitReason) {
    riskWarningsId.push(forceWaitReason);
    riskWarningsEn.push(
      `Rule Guard "${ruleEval.forceWaitRule?.name}" triggered STAND ASIDE override.`
    );
  }
  if (confidencePct < localSettings.minConfidencePct) {
    riskWarningsId.push(
      `Tingkat keyakinan AI (${confidencePct}%) masih di bawah syarat aman (${localSettings.minConfidencePct}%) — lebih baik tunggu konfirmasi dulu.`
    );
    riskWarningsEn.push(
      `Model confidence (${confidencePct}%) sits below configured ${localSettings.minConfidencePct}% gate.`
    );
  }
  if (autoPlan.status === 'SIDEWAYS') {
    riskWarningsId.push(
      autoPlan.sidewaysReason || 'Harga masih bergerak datar/bolak-balik (sideways) — rawan terkena Stop Loss palsu.'
    );
    riskWarningsEn.push(
      'Trend structure is sideways/choppy — high risk of stop-hunts and false breakouts.'
    );
  }
  if (
    divergence &&
    autoPlan.side &&
    ((divergence.bias === 'BEARISH' && autoPlan.side === 'LONG') ||
      (divergence.bias === 'BULLISH' && autoPlan.side === 'SHORT'))
  ) {
    riskWarningsId.push(
      `Sinyal saling tarik-menarik: ${divergence.label} berlawanan dengan arah ${autoPlan.side} — perkecil ukuran modal masuk.`
    );
    riskWarningsEn.push(
      `Signal conflict: ${divergence.label} opposes the primary ${autoPlan.side} trend — wait for pullback or tighten risk.`
    );
  }
  if (!slSafeBeforeLiq) {
    riskWarningsId.push('Peringatan Leverage: Harga likuidasi terlalu dekat dan melewati Stop Loss — turunkan leverage agar akun aman.');
    riskWarningsEn.push('Leverage Warning: Liquidation sits closer than Stop Loss — reduce leverage.');
  }
  if (Math.abs(fApr) >= fundExt) {
    riskWarningsId.push(`Biaya funding sedang ekstrem (${fApr.toFixed(1)}%/thn) — pasar terlalu berat sebelah sehingga rawan pembalikan cepat (squeeze).`);
    riskWarningsEn.push(`Extreme funding (${fApr.toFixed(1)}% APR >= ±${fundExt}%) elevates squeeze risk.`);
  }
  if (riskWarningsId.length === 0) {
    riskWarningsId.push(
      `Likuiditas orderbook dan jarak Stop Loss untuk ${coin} terlihat sehat. Tetap disiplin pasang Stop Loss & atur ukuran modal.`
    );
    riskWarningsEn.push(
      `Orderbook liquidity and SL clearance look healthy for ${coin}. Maintain strict SL discipline.`
    );
  }

  const tempStyleId =
    localSettings.temperature <= 0.3
      ? 'gaya analisa ketat & hati-hati'
      : localSettings.temperature <= 0.65
      ? 'gaya analisa seimbang'
      : 'gaya analisa agresif';
  const tempStyleEn =
    localSettings.temperature <= 0.3
      ? 'Strict Quant Mode'
      : localSettings.temperature <= 0.65
      ? 'Adaptive Mode'
      : 'Exploratory Mode';

  const directiveSnippet = localSettings.systemPrompt.trim();

  const executiveSummaryId =
    `Pada ${coin} (grafik ${tf}) di harga ${fmtLocalPx(midPrice)}, AI PyTorch HyperScope (${tempStyleId}) memberi skor peluang naik ${bullishScore}/100 vs tekanan turun ${bearishScore}/100. ` +
    `${pillars[0].insightId} ${pillars[1].insightId} ${pillars[3].insightId} ${pillars[5].insightId}` +
    (directiveSnippet ? ` Catatan fokus: "${directiveSnippet.slice(0, 140)}${directiveSnippet.length > 140 ? '…' : ''}"` : '');

  const executiveSummaryEn =
    `[${tempStyleEn} · Temp ${localSettings.temperature.toFixed(2)}${ruleEval.matchedRules.length ? ` · ${ruleEval.matchedRules.length} Rules Matched` : ''}] ` +
    `HyperScope On-Chain & Quant AI Analysis on ${coin} (${tf}) at ${fmtLocalPx(midPrice)} scores ${bullishScore}/100 Bullish vs ${bearishScore}/100 Bearish. ` +
    `${pillars[0].insightEn} ${pillars[2].insightEn} ${pillars[5].insightEn}` +
    (directiveSnippet ? ` System Directive: "${directiveSnippet.slice(0, 140)}${directiveSnippet.length > 140 ? '…' : ''}"` : '');

  let conclusionId = '';
  let conclusionEn = '';
  if (forceWaitReason) {
    conclusionId = `Rekomendasi AI: Tahan Dulu (Jangan Masuk Pasar). ${forceWaitReason}`;
    conclusionEn = `ACTION CONCLUSION: STAND ASIDE. Rule Guard "${ruleEval.forceWaitRule?.name}" requires waiting.`;
  } else if (actionSide === 'LONG' && autoPlan.status === 'ACTIVE') {
    conclusionId = `Rekomendasi AI: Peluang Beli (LONG) ${coin} Terbuka · Area Masuk ~${fmtLocalPx(autoPlan.entryPrice)}, Batas Rugi Otomatis (Stop Loss) ${fmtLocalPx(autoPlan.slPrice)}, Target Untung (Take Profit) ${fmtLocalPx(autoPlan.tpPrice)} — rasio untung ${autoPlan.rr.toFixed(2)}x risiko (potensi +${autoPlan.expectedRoePct.toFixed(1)}% ROE dengan leverage aman maks ${autoPlan.recommendedLev}x). Bagi pemula, gunakan modal kecil dan wajib pasang Stop Loss.`;
    conclusionEn = `ACTION CONCLUSION: Favor LONG ${coin}. Entry ${fmtLocalPx(autoPlan.entryPrice)}, Stop Loss ${fmtLocalPx(autoPlan.slPrice)}, Take Profit ${fmtLocalPx(autoPlan.tpPrice)} (${autoPlan.recommendedLev}x → +${autoPlan.expectedRoePct.toFixed(1)}% ROE).`;
  } else if (actionSide === 'SHORT' && autoPlan.status === 'ACTIVE') {
    conclusionId = `Rekomendasi AI: Peluang Jual (SHORT) ${coin} Terbuka · Area Masuk ~${fmtLocalPx(autoPlan.entryPrice)}, Batas Rugi Otomatis (Stop Loss) ${fmtLocalPx(autoPlan.slPrice)}, Target Untung (Take Profit) ${fmtLocalPx(autoPlan.tpPrice)} — rasio untung ${autoPlan.rr.toFixed(2)}x risiko (potensi +${autoPlan.expectedRoePct.toFixed(1)}% ROE dengan leverage aman maks ${autoPlan.recommendedLev}x). Bagi pemula, pastikan paham risiko posisi turun sebelum masuk.`;
    conclusionEn = `ACTION CONCLUSION: Favor SHORT ${coin}. Entry ${fmtLocalPx(autoPlan.entryPrice)}, Stop Loss ${fmtLocalPx(autoPlan.slPrice)}, Take Profit ${fmtLocalPx(autoPlan.tpPrice)} (${autoPlan.recommendedLev}x → +${autoPlan.expectedRoePct.toFixed(1)}% ROE).`;
  } else if (actionSide) {
    conclusionId = `Rekomendasi AI: Mulai condong ke arah ${actionSide === 'LONG' ? 'NAIK (LONG)' : 'TURUN (SHORT)'} dengan skor ${bullishScore}/100, namun belum cukup rapi untuk langsung masuk. Sebaiknya tunggu harga memantul atau menembus jelas di sekitar area ${actionSide === 'LONG' ? fmtLocalPx(supportWallPx || midPrice) : fmtLocalPx(resistanceWallPx || midPrice)}.`;
    conclusionEn = `ACTION CONCLUSION: Early ${actionSide} edge (${bullishScore}/${bearishScore}); wait for clean confirmation near ${actionSide === 'LONG' ? fmtLocalPx(supportWallPx || midPrice) : fmtLocalPx(resistanceWallPx || midPrice)}.`;
  } else {
    conclusionId = `Rekomendasi AI: Sabar & Tahan Modal Dulu. Pasar sedang bergerak datar (sideways), sedangkan gabungan data whale, orderbook, RSI, dan batas keyakinan (${localSettings.minConfidencePct}%) belum kompak untuk menargetkan profit aman ≥${targetRoePct}%.`;
    conclusionEn = `ACTION CONCLUSION: STAND ASIDE. On-chain funding, whale positioning, L2 depth, and ${localSettings.minConfidencePct}% confidence gate do not yet align for a ≥${targetRoePct}% ROE trade.`;
  }

  return {
    verdict,
    verdictTitleId: verdictTitleMap[verdict].id,
    verdictTitleEn: verdictTitleMap[verdict].en,
    netScore,
    bullishScore,
    bearishScore,
    confidencePct,
    actionSide,
    pillars,
    matchedRules: ruleEval.matchedRules,
    ruleScoreDelta: ruleEval.totalDeltaScore,
    forceWaitReason,
    highlightsId,
    highlightsEn,
    riskWarningsId,
    riskWarningsEn,
    executiveSummaryId,
    executiveSummaryEn,
    conclusionId,
    conclusionEn,
    supportWallPx,
    supportWallUsd,
    resistanceWallPx,
    resistanceWallUsd,
    fundingHeatmapStats,
    whaleCoinBias,
  };
}

/* ---------- In-House AI Spoken Market & Whale Briefing Script Generator ---------- */
export function buildInHouseAudioBriefingScript(params: {
  markets: Market[];
  sentiment: GlobalMarketSentiment;
  whaleSummary: {
    sampledWhales: number;
    activeWhalesWithPositions: number;
    totalNotionalUsd: number;
    longPct: number;
    shortPct: number;
    top3ConcentrationPct: number;
    coins: Array<{
      coin: string;
      totalUsd: number;
      longUsd: number;
      shortUsd: number;
      sharePct: number;
      bias: 'LONG' | 'SHORT' | 'NEUTRAL';
      whaleCount: number;
    }>;
    topPositions: Array<{
      displayName: string | null;
      address: string;
      coin: string;
      side: 'LONG' | 'SHORT';
      notionalUsd: number;
      leverage: number;
      roePct: number;
    }>;
  } | null;
  activeCoin: string;
  activeMarket?: Market;
  language: 'id' | 'en';
  detailMode: 'concise' | 'detailed';
}): string {
  const { markets, sentiment, whaleSummary, activeCoin, activeMarket, language, detailMode } = params;

  const speakUsd = (n: number, idLang: boolean) => {
    const abs = Math.abs(n);
    if (abs >= 1e9) return `${(abs / 1e9).toFixed(2)} ${idLang ? 'miliar dolar' : 'billion dollars'}`;
    if (abs >= 1e6) return `${(abs / 1e6).toFixed(1)} ${idLang ? 'juta dolar' : 'million dollars'}`;
    if (abs >= 1e3) return `${(abs / 1e3).toFixed(0)} ${idLang ? 'ribu dolar' : 'thousand dollars'}`;
    return `${abs.toFixed(0)} ${idLang ? 'dolar' : 'dollars'}`;
  };

  const activeVol = markets.filter(m => m.vol >= 250000);
  const topGainer = [...activeVol].sort((a, b) => b.chg - a.chg)[0];
  const topLoser = [...activeVol].sort((a, b) => a.chg - b.chg)[0];
  const hottestFunding = [...activeVol].sort((a, b) => Math.abs(b.fundingApr) - Math.abs(a.fundingApr))[0];

  if (language === 'id') {
    const lines: string[] = [];
    lines.push(
      `Selamat datang di Ringkasan Pasar Harian HyperScope. Saat ini terdapat ${sentiment.activeCount} market perpetual aktif di Hyperliquid dengan total Open Interest ${speakUsd(sentiment.totalOiUsd, true)} dan volume 24 jam sebesar ${speakUsd(sentiment.totalVolUsd, true)}.`
    );
    lines.push(
      `Sentimen pasar terbaca ${sentiment.sentimentLabel} di skor ${sentiment.sentimentScore} dari 100. Rasio Long berbanding Short tertimbang Open Interest berada di ${sentiment.longPct.toFixed(1)} persen Long melawan ${sentiment.shortPct.toFixed(1)} persen Short, dengan rata-rata funding ${sentiment.oiWeightedFundingApr >= 0 ? 'positif' : 'negatif'} ${Math.abs(sentiment.oiWeightedFundingApr).toFixed(1)} persen per tahun.`
    );

    if (detailMode === 'detailed' && topGainer && topLoser) {
      lines.push(
        `Dari pergerakan harga 24 jam, ${sentiment.advancingCount} aset menguat dan ${sentiment.decliningCount} melemah. Penguatan terbesar dipimpin oleh ${topGainer.displayCoin} naik ${topGainer.chg.toFixed(1)} persen, sementara tekanan terdalam terjadi pada ${topLoser.displayCoin} turun ${Math.abs(topLoser.chg).toFixed(1)} persen.${hottestFunding ? ` Funding paling ekstrem tercatat pada ${hottestFunding.displayCoin} sebesar ${hottestFunding.fundingApr.toFixed(1)} persen per tahun.` : ''}`
      );
    }

    if (whaleSummary && whaleSummary.totalNotionalUsd > 0) {
      const topCoins = whaleSummary.coins.slice(0, 3);
      const topCoinsText = topCoins
        .map(c => `${c.coin} sebesar ${c.sharePct.toFixed(0)} persen dengan bias ${c.bias}`)
        .join(', ');
      lines.push(
        `Masuk ke konsentrasi whale on-chain. Dari ${whaleSummary.activeWhalesWithPositions} whale leaderboard dengan posisi aktif senilai total ${speakUsd(whaleSummary.totalNotionalUsd, true)}, eksposur terbagi ${whaleSummary.longPct.toFixed(1)} persen Long dan ${whaleSummary.shortPct.toFixed(1)} persen Short. Tiga aset teratas menyumbang ${whaleSummary.top3ConcentrationPct.toFixed(0)} persen konsentrasi whale, yaitu ${topCoinsText}.`
      );
      if (detailMode === 'detailed' && whaleSummary.topPositions[0]) {
        const tp = whaleSummary.topPositions[0];
        lines.push(
          `Posisi terbesar saat ini dipegang pada ${tp.coin} arah ${tp.side} senilai ${speakUsd(tp.notionalUsd, true)} dengan leverage ${tp.leverage} kali.`
        );
      }
    } else {
      lines.push(`Data konsentrasi whale on-chain sedang disinkronkan dari blockchain Hyperliquid.`);
    }

    if (activeMarket) {
      lines.push(
        `Untuk chart aktif ${activeCoin}, harga berada di ${activeMarket.px >= 1000 ? activeMarket.px.toFixed(0) : activeMarket.px.toPrecision(4)} dolar, berubah ${activeMarket.chg >= 0 ? 'positif' : 'negatif'} ${Math.abs(activeMarket.chg).toFixed(2)} persen dalam 24 jam dengan Open Interest ${speakUsd(activeMarket.oi, true)}. Sekian laporan HyperScope AI.`
      );
    }

    return lines.join('\n\n');
  }

  // English Broadcast Script
  const lines: string[] = [];
  lines.push(
    `Welcome to the HyperScope Daily Market Briefing. Across ${sentiment.activeCount} active Hyperliquid perpetual markets, total Open Interest stands at ${speakUsd(sentiment.totalOiUsd, false)} with 24-hour trading volume of ${speakUsd(sentiment.totalVolUsd, false)}.`
  );
  lines.push(
    `Market sentiment reads ${sentiment.sentimentLabel} at ${sentiment.sentimentScore} out of 100. OI-weighted positioning leans ${sentiment.longPct.toFixed(1)} percent Long versus ${sentiment.shortPct.toFixed(1)} percent Short, with annualized funding averaging ${sentiment.oiWeightedFundingApr >= 0 ? 'plus' : 'minus'} ${Math.abs(sentiment.oiWeightedFundingApr).toFixed(1)} percent.`
  );

  if (detailMode === 'detailed' && topGainer && topLoser) {
    lines.push(
      `Market breadth shows ${sentiment.advancingCount} advancing against ${sentiment.decliningCount} declining assets. ${topGainer.displayCoin} leads gainers up ${topGainer.chg.toFixed(1)} percent, while ${topLoser.displayCoin} lags down ${Math.abs(topLoser.chg).toFixed(1)} percent.${hottestFunding ? ` Extreme funding appears on ${hottestFunding.displayCoin} at ${hottestFunding.fundingApr.toFixed(1)} percent annualized.` : ''}`
    );
  }

  if (whaleSummary && whaleSummary.totalNotionalUsd > 0) {
    const topCoins = whaleSummary.coins.slice(0, 3);
    const topCoinsText = topCoins
      .map(c => `${c.coin} at ${c.sharePct.toFixed(0)} percent leaning ${c.bias}`)
      .join(', ');
    lines.push(
      `Turning to on-chain whale concentration. Across ${whaleSummary.activeWhalesWithPositions} active top leaderboard whales holding ${speakUsd(whaleSummary.totalNotionalUsd, false)} in total notional exposure, positioning splits ${whaleSummary.longPct.toFixed(1)} percent Long and ${whaleSummary.shortPct.toFixed(1)} percent Short. The top three markets hold ${whaleSummary.top3ConcentrationPct.toFixed(0)} percent of whale capital: ${topCoinsText}.`
    );
    if (detailMode === 'detailed' && whaleSummary.topPositions[0]) {
      const tp = whaleSummary.topPositions[0];
      lines.push(
        `The single largest tracked whale bet sits on ${tp.coin} ${tp.side} at ${speakUsd(tp.notionalUsd, false)} using ${tp.leverage}x leverage.`
      );
    }
  } else {
    lines.push(`Live on-chain whale concentration is currently syncing from Hyperliquid clearinghouses.`);
  }

  if (activeMarket) {
    lines.push(
      `For your active chart ${activeCoin}, price trades near ${activeMarket.px >= 1000 ? activeMarket.px.toFixed(0) : activeMarket.px.toPrecision(4)} dollars, ${activeMarket.chg >= 0 ? 'up' : 'down'} ${Math.abs(activeMarket.chg).toFixed(2)} percent over 24 hours with ${speakUsd(activeMarket.oi, false)} in Open Interest. End of HyperScope in-house AI briefing.`
    );
  }

  return lines.join('\n\n');
}




