import type { ParsedCandle } from './indicators';

export interface QuantBacktestConfig {
  coin: string;
  interval: string;
  shortWindow: number;
  longWindow: number;
  feeBps: number; // 0 bps matches pure pandas/numpy script; e.g. 4.5 bps for Hyperliquid taker
}

export interface QuantBacktestRow {
  timeMs: number;
  dateStr: string;
  price: number;
  smaShort: number;
  smaLong: number;
  signal: 0 | 1; // 1 = Long, 0 = Cash
  position: 0 | 1; // shifted 1 bar forward (no look-ahead bias)
  marketReturn: number; // decimal e.g. 0.012
  strategyReturn: number; // decimal
  cumulativeMarket: number; // starts at 1.0
  cumulativeStrategy: number; // starts at 1.0
  marketDrawdownPct: number; // <= 0
  strategyDrawdownPct: number; // <= 0
  crossoverEvent: 'BUY' | 'EXIT' | null;
}

export interface QuantBacktestSummary {
  totalBarsRaw: number;
  warmupDroppedBars: number;
  evaluatedBars: number;
  startDateStr: string;
  endDateStr: string;
  totalMarketReturnPct: number;
  fullRangeMarketReturnPct: number;
  totalStrategyReturnPct: number;
  alphaPct: number;
  marketMaxDrawdownPct: number;
  strategyMaxDrawdownPct: number;
  sharpeStrategy: number;
  sharpeMarket: number;
  tradeCount: number;
  winRatePct: number;
  timeInMarketPct: number;
  latestPrice: number;
  latestSmaShort: number;
  latestSmaLong: number;
  latestSignal: 0 | 1;
  rows: QuantBacktestRow[];
}

function formatUtcDate(ms: number, interval: string): string {
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  if (interval === '1d' || interval === '3d' || interval === '1w') {
    return `${yyyy}-${mm}-${dd}`;
  }
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function runSmaCrossoverBacktest(
  candles: ParsedCandle[],
  config: QuantBacktestConfig
): QuantBacktestSummary | null {
  const shortW = Math.max(2, Math.floor(config.shortWindow));
  const longW = Math.max(shortW + 1, Math.floor(config.longWindow));
  const feeRate = Math.max(0, config.feeBps) / 10_000;

  if (!candles || candles.length <= longW + 2) {
    return null;
  }

  const n = candles.length;
  const prices = candles.map(c => c.close);
  const smaShortArr: Array<number | null> = new Array(n).fill(null);
  const smaLongArr: Array<number | null> = new Array(n).fill(null);

  // Rolling window prefix sums for O(n) exact SMA calculation
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + prices[i];
  }

  for (let i = shortW - 1; i < n; i++) {
    smaShortArr[i] = (prefix[i + 1] - prefix[i + 1 - shortW]) / shortW;
  }
  for (let i = longW - 1; i < n; i++) {
    smaLongArr[i] = (prefix[i + 1] - prefix[i + 1 - longW]) / longW;
  }

  // Signal[i]: 1 if SMA_Short > SMA_Long else 0
  const signalArr: Array<0 | 1> = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const s = smaShortArr[i];
    const l = smaLongArr[i];
    signalArr[i] = s !== null && l !== null && s > l ? 1 : 0;
  }

  // Position[i] = Signal[i - 1] (look-ahead bias prevention), Market_Return = pct_change()
  // Valid rows after dropna: i >= Math.max(1, longW - 1)
  const firstValidIdx = Math.max(1, longW - 1);
  const rows: QuantBacktestRow[] = [];

  let cumMarket = 1.0;
  let cumStrategy = 1.0;
  let peakMarket = 1.0;
  let peakStrategy = 1.0;
  let maxDdMarket = 0;
  let maxDdStrategy = 0;

  let prevPos: 0 | 1 = 0;
  let tradeCount = 0;
  let inTradeEntryEquity: number | null = null;
  let closedTrades = 0;
  let winningTrades = 0;
  let activeBars = 0;

  const stratReturns: number[] = [];
  const mktReturns: number[] = [];

  for (let i = firstValidIdx; i < n; i++) {
    const prevPrice = prices[i - 1];
    const curPrice = prices[i];
    const mktRet = prevPrice > 0 ? (curPrice - prevPrice) / prevPrice : 0;
    const pos: 0 | 1 = signalArr[i - 1];
    const sig: 0 | 1 = signalArr[i];

    let crossoverEvent: 'BUY' | 'EXIT' | null = null;
    if (i > firstValidIdx && pos !== prevPos) {
      crossoverEvent = pos === 1 ? 'BUY' : 'EXIT';
      if (pos === 1) {
        tradeCount++;
        inTradeEntryEquity = cumStrategy;
      } else if (inTradeEntryEquity !== null) {
        closedTrades++;
        if (cumStrategy > inTradeEntryEquity) winningTrades++;
        inTradeEntryEquity = null;
      }
    } else if (i === firstValidIdx && pos === 1) {
      tradeCount++;
      inTradeEntryEquity = cumStrategy;
    }

    const turnover = pos !== prevPos ? 1 : 0;
    const stratRet = mktRet * pos - turnover * feeRate;

    cumMarket *= 1 + mktRet;
    cumStrategy *= 1 + stratRet;

    if (cumMarket > peakMarket) peakMarket = cumMarket;
    if (cumStrategy > peakStrategy) peakStrategy = cumStrategy;

    const ddMkt = peakMarket > 0 ? ((cumMarket - peakMarket) / peakMarket) * 100 : 0;
    const ddStrat = peakStrategy > 0 ? ((cumStrategy - peakStrategy) / peakStrategy) * 100 : 0;

    if (ddMkt < maxDdMarket) maxDdMarket = ddMkt;
    if (ddStrat < maxDdStrategy) maxDdStrategy = ddStrat;

    if (pos === 1) activeBars++;
    stratReturns.push(stratRet);
    mktReturns.push(mktRet);

    rows.push({
      timeMs: candles[i].rawTimeMs,
      dateStr: formatUtcDate(candles[i].rawTimeMs, config.interval),
      price: curPrice,
      smaShort: smaShortArr[i]!,
      smaLong: smaLongArr[i]!,
      signal: sig,
      position: pos,
      marketReturn: mktRet,
      strategyReturn: stratRet,
      cumulativeMarket: cumMarket,
      cumulativeStrategy: cumStrategy,
      marketDrawdownPct: ddMkt,
      strategyDrawdownPct: ddStrat,
      crossoverEvent,
    });

    prevPos = pos;
  }

  // Close open virtual trade evaluation for win-rate stats if still in position
  if (inTradeEntryEquity !== null) {
    closedTrades++;
    if (cumStrategy > inTradeEntryEquity) winningTrades++;
  }

  const barsPerYear =
    config.interval === '1h'
      ? 24 * 365
      : config.interval === '4h'
      ? 6 * 365
      : config.interval === '15m'
      ? 96 * 365
      : 365;

  const calcSharpe = (arr: number[]) => {
    if (arr.length < 5) return 0;
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    const variance =
      arr.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(1, arr.length - 1);
    const std = Math.sqrt(variance);
    return std > 1e-12 ? (mean / std) * Math.sqrt(barsPerYear) : 0;
  };

  const last = rows[rows.length - 1];
  const fullRangeMarketReturnPct =
    prices[0] > 0 ? ((prices[n - 1] - prices[0]) / prices[0]) * 100 : 0;
  const totalMarketReturnPct = (last.cumulativeMarket - 1) * 100;
  const totalStrategyReturnPct = (last.cumulativeStrategy - 1) * 100;

  return {
    totalBarsRaw: n,
    warmupDroppedBars: firstValidIdx,
    evaluatedBars: rows.length,
    startDateStr: rows[0].dateStr,
    endDateStr: last.dateStr,
    totalMarketReturnPct,
    fullRangeMarketReturnPct,
    totalStrategyReturnPct,
    alphaPct: totalStrategyReturnPct - totalMarketReturnPct,
    marketMaxDrawdownPct: maxDdMarket,
    strategyMaxDrawdownPct: maxDdStrategy,
    sharpeStrategy: calcSharpe(stratReturns),
    sharpeMarket: calcSharpe(mktReturns),
    tradeCount,
    winRatePct: closedTrades > 0 ? (winningTrades / closedTrades) * 100 : 0,
    timeInMarketPct: rows.length > 0 ? (activeBars / rows.length) * 100 : 0,
    latestPrice: last.price,
    latestSmaShort: last.smaShort,
    latestSmaLong: last.smaLong,
    latestSignal: last.signal,
    rows,
  };
}

export function buildPythonSmaScript(params: {
  coin: string;
  startDate: string;
  endDate: string;
  shortWindow: number;
  longWindow: number;
}): string {
  const cleanCoin = params.coin.includes(':') ? params.coin.split(':')[1] : params.coin;
  const ticker = `${cleanCoin.toUpperCase()}-USD`;
  return `import yfinance as yf
import pandas as pd
import numpy as np

# 1. PENGAMBILAN DATA (Data Ingestion)
ticker = "${ticker}"
data = yf.download(ticker, start="${params.startDate}", end="${params.endDate}")

df = data[['Close']].copy()
df.columns = ['Price']

# 2. PEMBUATAN INDIKATOR KUANTITATIF (Feature Engineering)
short_window = ${params.shortWindow}
long_window = ${params.longWindow}

df['SMA_Short'] = df['Price'].rolling(window=short_window).mean()
df['SMA_Long'] = df['Price'].rolling(window=long_window).mean()

# 3. LOGIKA SINYAL TRADING (Signal Generation)
# 1 = Posisi Beli (Long), 0 = Keluar Pasar (Cash)
df['Signal'] = np.where(df['SMA_Short'] > df['SMA_Long'], 1, 0)

# Geser sinyal 1 hari ke depan untuk menghindari look-ahead bias
df['Position'] = df['Signal'].shift(1)

# 4. BACKTESTING & KALKULASI RETURN
df['Market_Return'] = df['Price'].pct_change()
df['Strategy_Return'] = df['Market_Return'] * df['Position']

df.dropna(inplace=True)

df['Cumulative_Market'] = (1 + df['Market_Return']).cumprod()
df['Cumulative_Strategy'] = (1 + df['Strategy_Return']).cumprod()

# 5. EVALUASI PERFORMA
total_market_return = (df['Cumulative_Market'].iloc[-1] - 1) * 100
total_strategy_return = (df['Cumulative_Strategy'].iloc[-1] - 1) * 100

print(f"--- Hasil Backtest {ticker} ---")
print(f"Return Hold Biasa (Market) : {total_market_return:.2f}%")
print(f"Return Strategi Quant      : {total_strategy_return:.2f}%")
print("\\n5 Data Terakhir & Sinyal:")
print(df[['Price', 'SMA_Short', 'SMA_Long', 'Signal']].tail())
`;
}

export function exportQuantBacktestCsv(
  coin: string,
  config: QuantBacktestConfig,
  summary: QuantBacktestSummary
): void {
  const esc = (v: string | number) => {
    const s = String(v);
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const lines: string[] = [
    `# HyperScope Quantitative SMA Crossover Backtest`,
    `# Market,${esc(coin)},Interval,${config.interval},SMA_Short,${config.shortWindow},SMA_Long,${config.longWindow},Fee_Bps,${config.feeBps}`,
    `# Evaluated_Range,${esc(summary.startDateStr)} -> ${esc(summary.endDateStr)},Market_Return_Pct,${summary.totalMarketReturnPct.toFixed(2)}%,Strategy_Return_Pct,${summary.totalStrategyReturnPct.toFixed(2)}%,Alpha_Pct,${summary.alphaPct.toFixed(2)}%`,
    '',
    [
      'Date_UTC',
      'Price',
      `SMA_${config.shortWindow}`,
      `SMA_${config.longWindow}`,
      'Signal',
      'Position_Shifted',
      'Crossover_Event',
      'Market_Return_Pct',
      'Strategy_Return_Pct',
      'Cumulative_Market_X',
      'Cumulative_Strategy_X',
      'Strategy_Drawdown_Pct',
    ].join(','),
  ];

  for (const r of summary.rows) {
    lines.push(
      [
        esc(r.dateStr),
        r.price.toFixed(4),
        r.smaShort.toFixed(4),
        r.smaLong.toFixed(4),
        r.signal,
        r.position,
        r.crossoverEvent ?? '',
        (r.marketReturn * 100).toFixed(4),
        (r.strategyReturn * 100).toFixed(4),
        r.cumulativeMarket.toFixed(5),
        r.cumulativeStrategy.toFixed(5),
        r.strategyDrawdownPct.toFixed(2),
      ].join(',')
    );
  }

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `hyperscope_quant_sma_${coin}_${config.shortWindow}_${config.longWindow}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
