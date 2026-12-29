import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  Loader2,
  Play,
  TrendingUp,
} from 'lucide-react';
import { getCandlesRange, type Market } from '../api';
import { parseCandles } from '../indicators';
import {
  buildPythonSmaScript,
  exportQuantBacktestCsv,
  runSmaCrossoverBacktest,
  type QuantBacktestRow,
} from '../quantBacktest';

interface QuantSmaBacktestPanelProps {
  coin: string;
  markets?: Market[];
  lang: 'id' | 'en';
  externalShortWindow?: number;
  externalLongWindow?: number;
  onChangeWindows?: (shortW: number, longW: number) => void;
}

function fmtPx(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (v >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (v >= 1) return v.toFixed(4);
  return v.toFixed(6);
}

export function QuantSmaBacktestPanel({
  coin,
  markets,
  lang,
  externalShortWindow,
  externalLongWindow,
  onChangeWindows,
}: QuantSmaBacktestPanelProps) {
  const isId = lang === 'id';

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [selectedCoin, setSelectedCoin] = useState(coin);
  const [interval, setInterval] = useState<'1d' | '4h' | '1h'>('1d');
  const [startDate, setStartDate] = useState('2023-01-01');
  const [endDate, setEndDate] = useState('2026-01-01');
  const [internalShort, setInternalShort] = useState<number>(20);
  const [internalLong, setInternalLong] = useState<number>(50);
  const shortWindow = externalShortWindow ?? internalShort;
  const longWindow = externalLongWindow ?? internalLong;
  const setShortWindow = (val: number) => {
    const cleanS = Math.max(2, val);
    const cleanL = longWindow <= cleanS ? cleanS + 5 : longWindow;
    setInternalShort(cleanS);
    if (cleanL !== longWindow) setInternalLong(cleanL);
    onChangeWindows?.(cleanS, cleanL);
  };
  const setLongWindow = (val: number) => {
    const cleanL = Math.max(shortWindow + 1, val);
    setInternalLong(cleanL);
    onChangeWindows?.(shortWindow, cleanL);
  };
  const [feeBps, setFeeBps] = useState<number>(0);

  const [rawCandles, setRawCandles] = useState<ReturnType<typeof parseCandles>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'tail' | 'crossovers' | 'python'>('tail');
  const [tailCount, setTailCount] = useState<5 | 15>(5);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [copiedPy, setCopiedPy] = useState(false);

  // Sync coin when user switches ticker in terminal
  useEffect(() => {
    setSelectedCoin(coin);
  }, [coin]);

  const coinOptions = useMemo(() => {
    const base = markets && markets.length > 0 ? markets.slice(0, 40).map(m => m.coin) : [];
    const set = new Set<string>([selectedCoin, coin, 'BTC', 'ETH', 'SOL', 'HYPE', ...base]);
    return Array.from(set).filter(Boolean);
  }, [markets, selectedCoin, coin]);

  const fetchAndBacktest = useCallback(async () => {
    setLoading(true);
    setError(null);
    setHoverIdx(null);
    try {
      const startMs = Date.parse(`${startDate}T00:00:00Z`);
      const endMs = Date.parse(`${endDate}T23:59:59Z`);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        throw new Error(
          isId ? 'Rentang tanggal tidak valid.' : 'Invalid start/end date range.'
        );
      }
      const list = await getCandlesRange(selectedCoin, interval, startMs, endMs);
      const parsed = parseCandles(Array.isArray(list) ? list : []);
      if (parsed.length === 0) {
        throw new Error(
          isId
            ? `Belum ada data candle ${selectedCoin} (${interval}) di rentang ini.`
            : `No Hyperliquid candle history for ${selectedCoin} in this range.`
        );
      }
      setRawCandles(parsed);
    } catch (err) {
      setRawCandles([]);
      setError(err instanceof Error ? err.message : 'Gagal memuat data historis Hyperliquid.');
    } finally {
      setLoading(false);
    }
  }, [selectedCoin, interval, startDate, endDate, isId]);

  useEffect(() => {
    void fetchAndBacktest();
  }, [fetchAndBacktest]);

  const summary = useMemo(
    () =>
      runSmaCrossoverBacktest(rawCandles, {
        coin: selectedCoin,
        interval,
        shortWindow,
        longWindow,
        feeBps,
      }),
    [rawCandles, selectedCoin, interval, shortWindow, longWindow, feeBps]
  );

  const pythonScript = useMemo(
    () =>
      buildPythonSmaScript({
        coin: selectedCoin,
        startDate,
        endDate,
        shortWindow,
        longWindow,
      }),
    [selectedCoin, startDate, endDate, shortWindow, longWindow]
  );

  const crossoverRows = useMemo(
    () => (summary ? summary.rows.filter(r => r.crossoverEvent !== null).slice(-40).reverse() : []),
    [summary]
  );

  const tailRows = useMemo(
    () => (summary ? summary.rows.slice(-tailCount) : []),
    [summary, tailCount]
  );

  // Build SVG equity curve coordinates
  const chartGeom = useMemo(() => {
    if (!summary || summary.rows.length < 2) return null;
    const rows = summary.rows;
    const W = 880;
    const H = 210;
    const padL = 48;
    const padR = 14;
    const padT = 14;
    const padB = 22;

    let minY = Infinity;
    let maxY = -Infinity;
    for (const r of rows) {
      if (r.cumulativeMarket < minY) minY = r.cumulativeMarket;
      if (r.cumulativeStrategy < minY) minY = r.cumulativeStrategy;
      if (r.cumulativeMarket > maxY) maxY = r.cumulativeMarket;
      if (r.cumulativeStrategy > maxY) maxY = r.cumulativeStrategy;
    }
    const spanY = Math.max(0.05, maxY - minY);
    minY -= spanY * 0.08;
    maxY += spanY * 0.08;

    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const toX = (idx: number) => padL + (idx / (rows.length - 1)) * plotW;
    const toY = (val: number) => padT + ((maxY - val) / (maxY - minY)) * plotH;

    const mktPoints = rows.map((r, i) => `${toX(i).toFixed(1)},${toY(r.cumulativeMarket).toFixed(1)}`);
    const stratPoints = rows.map(
      (r, i) => `${toX(i).toFixed(1)},${toY(r.cumulativeStrategy).toFixed(1)}`
    );

    const baselineY = toY(1.0);
    const stratArea = `${toX(0).toFixed(1)},${(padT + plotH).toFixed(1)} ${stratPoints.join(' ')} ${toX(
      rows.length - 1
    ).toFixed(1)},${(padT + plotH).toFixed(1)}`;

    const gridLevels = [minY + spanY * 0.15, (minY + maxY) / 2, maxY - spanY * 0.15];
    const events: Array<{ idx: number; x: number; y: number; type: 'BUY' | 'EXIT' }> = [];
    rows.forEach((r, idx) => {
      if (r.crossoverEvent) {
        events.push({
          idx,
          x: toX(idx),
          y: toY(r.cumulativeStrategy),
          type: r.crossoverEvent,
        });
      }
    });

    // Synchronized Drawdown (%) chart geometry
    const ddH = 96;
    const ddPadT = 10;
    const ddPadB = 18;
    const ddPlotH = ddH - ddPadT - ddPadB;
    let minDd = -5;
    for (const r of rows) {
      if (r.marketDrawdownPct < minDd) minDd = r.marketDrawdownPct;
      if (r.strategyDrawdownPct < minDd) minDd = r.strategyDrawdownPct;
    }
    minDd = Math.floor(minDd * 1.1);
    const toDdY = (val: number) => ddPadT + ((0 - val) / (0 - minDd)) * ddPlotH;
    const mktDdPts = rows.map((r, i) => `${toX(i).toFixed(1)},${toDdY(r.marketDrawdownPct).toFixed(1)}`);
    const stratDdPts = rows.map(
      (r, i) => `${toX(i).toFixed(1)},${toDdY(r.strategyDrawdownPct).toFixed(1)}`
    );
    const stratDdArea = `${toX(0).toFixed(1)},${toDdY(0).toFixed(1)} ${stratDdPts.join(' ')} ${toX(
      rows.length - 1
    ).toFixed(1)},${toDdY(0).toFixed(1)}`;

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      mktPath: `M ${mktPoints.join(' L ')}`,
      stratPath: `M ${stratPoints.join(' L ')}`,
      stratArea,
      baselineY,
      gridLevels,
      events,
      toX,
      toY,
      ddH,
      ddPadT,
      ddPadB,
      minDd,
      toDdY,
      mktDdPath: `M ${mktDdPts.join(' L ')}`,
      stratDdPath: `M ${stratDdPts.join(' L ')}`,
      stratDdArea,
    };
  }, [summary]);

  const activeHoverRow: QuantBacktestRow | null =
    summary && hoverIdx !== null && summary.rows[hoverIdx] ? summary.rows[hoverIdx] : null;

  const copyPython = () => {
    navigator.clipboard.writeText(pythonScript).then(() => {
      setCopiedPy(true);
      window.setTimeout(() => setCopiedPy(false), 1600);
    });
  };

  const applyPresetRange = (preset: '2023-2026' | '1y' | 'all') => {
    if (preset === '2023-2026') {
      setStartDate('2023-01-01');
      setEndDate('2026-01-01');
      setInterval('1d');
      return;
    }
    if (preset === '1y') {
      const d = new Date();
      d.setUTCFullYear(d.getUTCFullYear() - 1);
      setStartDate(d.toISOString().slice(0, 10));
      setEndDate(todayStr);
      return;
    }
    setStartDate('2023-01-01');
    setEndDate(todayStr);
  };

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#080b12]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#2962ff]/12 border border-[#2962ff]/30 flex items-center justify-center text-[#7aa7ff] shrink-0">
            <TrendingUp size={16} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white tracking-tight">
              {isId
                ? `Backtest Kuantitatif SMA Crossover (${selectedCoin} · ${interval})`
                : `Quantitative SMA Crossover Backtester (${selectedCoin} · ${interval})`}
            </h3>
            <p className="text-[11px] text-slate-400">
              {isId
                ? 'Ingestion candle historis Hyperliquid L1 · Shift sinyal 1 bar anti look-ahead bias · Evaluasi Market vs Strategi'
                : 'Hyperliquid L1 candle ingestion · 1-bar shifted position (zero look-ahead) · Cumulative return & drawdown analysis'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => applyPresetRange('2023-2026')}
            className="px-2.5 py-1 rounded bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 border border-white/[0.08] transition-colors whitespace-nowrap shrink-0"
          >
            2023–2026
          </button>
          <button
            type="button"
            onClick={() => applyPresetRange('1y')}
            className="px-2.5 py-1 rounded bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 border border-white/[0.08] transition-colors whitespace-nowrap shrink-0"
          >
            1 Tahun
          </button>
          <button
            type="button"
            onClick={() => applyPresetRange('all')}
            className="px-2.5 py-1 rounded bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 border border-white/[0.08] transition-colors whitespace-nowrap shrink-0"
          >
            2023–Hari Ini
          </button>
          <button
            type="button"
            disabled={!summary}
            onClick={() =>
              summary &&
              exportQuantBacktestCsv(
                selectedCoin,
                { coin: selectedCoin, interval, shortWindow, longWindow, feeBps },
                summary
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-400/25 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            <Download size={13} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Interactive Strategy & Ingestion Parameters */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs items-end">
          <label className="block">
            <span className="text-[11px] text-slate-400 block mb-1">Ticker / Coin</span>
            <select
              value={selectedCoin}
              onChange={e => setSelectedCoin(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white focus:outline-none focus:border-emerald-400/50"
            >
              {coinOptions.map(c => (
                <option key={c} value={c} className="bg-[#0b0f17]">
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-[11px] text-slate-400 block mb-1">Timeframe</span>
            <select
              value={interval}
              onChange={e => setInterval(e.target.value as '1d' | '4h' | '1h')}
              className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white focus:outline-none focus:border-emerald-400/50"
            >
              <option value="1d" className="bg-[#0b0f17]">
                1d (Daily)
              </option>
              <option value="4h" className="bg-[#0b0f17]">
                4h
              </option>
              <option value="1h" className="bg-[#0b0f17]">
                1h
              </option>
            </select>
          </label>

          <label className="block">
            <span className="text-[11px] text-slate-400 block mb-1">Start Date</span>
            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="w-full px-2 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white text-[11px] focus:outline-none focus:border-emerald-400/50"
            />
          </label>

          <label className="block">
            <span className="text-[11px] text-slate-400 block mb-1">End Date</span>
            <input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="w-full px-2 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white text-[11px] focus:outline-none focus:border-emerald-400/50"
            />
          </label>

          <label className="block">
            <span className="text-[11px] text-slate-400 block mb-1">SMA Short</span>
            <input
              type="number"
              min={2}
              max={100}
              value={shortWindow}
              onChange={e => setShortWindow(Math.max(2, Number(e.target.value) || 20))}
              className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white tabular-nums focus:outline-none focus:border-emerald-400/50"
            />
          </label>

          <label className="block">
            <span className="text-[11px] text-slate-400 block mb-1">SMA Long</span>
            <input
              type="number"
              min={5}
              max={300}
              value={longWindow}
              onChange={e =>
                setLongWindow(Math.max(shortWindow + 1, Number(e.target.value) || 50))
              }
              className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white tabular-nums focus:outline-none focus:border-emerald-400/50"
            />
          </label>

          <label className="block">
            <span className="text-[11px] text-slate-400 block mb-1">Fee (bps)</span>
            <select
              value={feeBps}
              onChange={e => setFeeBps(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-white tabular-nums focus:outline-none focus:border-emerald-400/50"
            >
              <option value={0} className="bg-[#0b0f17]">
                0 bps (Pure Python)
              </option>
              <option value={4.5} className="bg-[#0b0f17]">
                4.5 bps (HL Taker)
              </option>
              <option value={1.5} className="bg-[#0b0f17]">
                1.5 bps (HL Maker)
              </option>
            </select>
          </label>

          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchAndBacktest()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-[#2962ff]/25 text-[#8cb4ff] border border-[#2962ff]/45 hover:bg-[#2962ff]/35 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 h-[34px]"
          >
            {loading ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
            <span>{isId ? 'Jalankan' : 'Run Backtest'}</span>
          </button>
        </div>

        {/* Interactive Parameter Sliders for Moving Average Windows */}
        <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-3 grid md:grid-cols-12 gap-4 items-center text-xs tabular-nums">
          <div className="md:col-span-4 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-300 font-medium">
                {isId ? 'Slider SMA_Short (Jangka Pendek)' : 'SMA Short Window Slider'}
              </span>
              <span className="font-mono font-bold text-emerald-400">{shortWindow} bar</span>
            </div>
            <input
              type="range"
              min={2}
              max={80}
              step={1}
              value={shortWindow}
              onChange={e => setShortWindow(Math.max(2, Number(e.target.value)))}
              aria-label="SMA Short Window Slider"
              className="w-full h-1.5 accent-emerald-400 cursor-pointer"
            />
          </div>

          <div className="md:col-span-5 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-300 font-medium">
                {isId ? 'Slider SMA_Long (Jangka Panjang)' : 'SMA Long Window Slider'}
              </span>
              <span className="font-mono font-bold text-[#7aa7ff]">{longWindow} bar</span>
            </div>
            <input
              type="range"
              min={Math.max(5, shortWindow + 1)}
              max={250}
              step={1}
              value={longWindow}
              onChange={e => setLongWindow(Math.max(shortWindow + 1, Number(e.target.value)))}
              aria-label="SMA Long Window Slider"
              className="w-full h-1.5 accent-[#7aa7ff] cursor-pointer"
            />
          </div>

          <div className="md:col-span-3 flex flex-wrap items-center justify-end gap-1.5">
            {(
              [
                [9, 21, '9/21 Fast'],
                [20, 50, '20/50 Python'],
                [50, 200, '50/200 Golden'],
              ] as const
            ).map(([s, l, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setInternalShort(s);
                  setInternalLong(l);
                  onChangeWindows?.(s, l);
                }}
                className={`px-2 py-1 rounded text-[11px] border transition-colors whitespace-nowrap shrink-0 ${
                  shortWindow === s && longWindow === l
                    ? 'bg-emerald-400/20 border-emerald-400/40 text-emerald-200 font-semibold'
                    : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:bg-white/[0.08]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Loading / Error / Empty / Populated States */}
        {loading ? (
          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-8 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 size={15} className="animate-spin text-[#7aa7ff]" />
            <span>
              {isId
                ? `Mengunduh data historis ${selectedCoin} (${interval}) dari Hyperliquid L1…`
                : `Fetching historical ${selectedCoin} (${interval}) candles from Hyperliquid L1…`}
            </span>
          </div>
        ) : error ? (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-3 text-xs text-rose-300">
            {error}
          </div>
        ) : !summary ? (
          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-6 text-center text-xs text-slate-400">
            {isId
              ? `Jumlah bar (${rawCandles.length}) lebih sedikit dari SMA Long (${longWindow}). Kurangi window SMA atau perpanjang tanggal.`
              : `Insufficient candle bars (${rawCandles.length}) for SMA Long (${longWindow}). Increase date range or lower SMA window.`}
          </div>
        ) : (
          <>
            {/* 4-Column Performance Evaluation Summary */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs tabular-nums border-b border-white/[0.07] pb-4">
              <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-3">
                <div className="text-[11px] text-slate-400">
                  {isId ? 'Return Hold Biasa (Market)' : 'Buy & Hold Return (Market)'}
                </div>
                <div
                  className={`text-lg font-bold mt-0.5 ${
                    summary.totalMarketReturnPct >= 0 ? 'text-[#7aa7ff]' : 'text-rose-400'
                  }`}
                >
                  {summary.totalMarketReturnPct >= 0 ? '+' : ''}
                  {summary.totalMarketReturnPct.toFixed(2)}%
                </div>
                <div className="text-[11px] text-slate-400">
                  Max DD {summary.marketMaxDrawdownPct.toFixed(1)}% · Sharpe{' '}
                  {summary.sharpeMarket.toFixed(2)}
                </div>
              </div>

              <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-3">
                <div className="text-[11px] text-slate-400">
                  {isId
                    ? `Return Strategi Quant (SMA ${shortWindow}/${longWindow})`
                    : `Quant Strategy Return (SMA ${shortWindow}/${longWindow})`}
                </div>
                <div
                  className={`text-lg font-bold mt-0.5 ${
                    summary.totalStrategyReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {summary.totalStrategyReturnPct >= 0 ? '+' : ''}
                  {summary.totalStrategyReturnPct.toFixed(2)}%
                </div>
                <div className="text-[11px] text-slate-400">
                  Max DD {summary.strategyMaxDrawdownPct.toFixed(1)}% · Sharpe{' '}
                  {summary.sharpeStrategy.toFixed(2)}
                </div>
              </div>

              <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-3">
                <div className="text-[11px] text-slate-400">
                  {isId ? 'Alpha vs Market & Eksposur' : 'Strategy Alpha & Market Exposure'}
                </div>
                <div
                  className={`text-lg font-bold mt-0.5 ${
                    summary.alphaPct >= 0 ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {summary.alphaPct >= 0 ? '+' : ''}
                  {summary.alphaPct.toFixed(2)}%
                </div>
                <div className="text-[11px] text-slate-400">
                  {summary.tradeCount} siklus beli · {summary.winRatePct.toFixed(0)}% win ·{' '}
                  {summary.timeInMarketPct.toFixed(0)}% in-market
                </div>
              </div>

              <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-3">
                <div className="text-[11px] text-slate-400">
                  {isId ? 'Sinyal Terakhir (Live Bar)' : 'Latest Signal Status'}
                </div>
                <div
                  className={`text-lg font-bold mt-0.5 ${
                    summary.latestSignal === 1 ? 'text-emerald-400' : 'text-slate-300'
                  }`}
                >
                  {summary.latestSignal === 1
                    ? isId
                      ? '1 · LONG (Beli)'
                      : '1 · LONG'
                    : isId
                    ? '0 · CASH (Keluar)'
                    : '0 · CASH'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {summary.evaluatedBars} bar dievaluasi · drop {summary.warmupDroppedBars} NaN
                </div>
              </div>
            </div>

            {/* Interactive SVG Cumulative Return Curve */}
            {chartGeom && (
              <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-4">
                    <span className="font-semibold text-white">
                      {isId ? 'Kurva Akumulasi Return (1.00x Basis)' : 'Cumulative Return Curve'}
                    </span>
                    <span className="text-emerald-400 font-medium">
                      — Strategi SMA ({shortWindow}/{longWindow})
                    </span>
                    <span className="text-[#7aa7ff] font-medium">— Hold Biasa (Market)</span>
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums font-mono">
                    {activeHoverRow ? (
                      <span>
                        {activeHoverRow.dateStr} · Px ${fmtPx(activeHoverRow.price)} · Strat{' '}
                        <strong className="text-emerald-400">
                          {activeHoverRow.cumulativeStrategy.toFixed(2)}x
                        </strong>{' '}
                        · Mkt{' '}
                        <strong className="text-[#7aa7ff]">
                          {activeHoverRow.cumulativeMarket.toFixed(2)}x
                        </strong>{' '}
                        · Sig {activeHoverRow.signal}
                      </span>
                    ) : (
                      <span>
                        {summary.startDateStr} → {summary.endDateStr}
                      </span>
                    )}
                  </div>
                </div>

                <div className="w-full overflow-hidden">
                  <svg
                    viewBox={`0 0 ${chartGeom.W} ${chartGeom.H}`}
                    className="w-full h-52 select-none"
                    onMouseLeave={() => setHoverIdx(null)}
                    onMouseMove={e => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const relX = ((e.clientX - rect.left) / rect.width) * chartGeom.W;
                      const clamped = Math.max(
                        chartGeom.padL,
                        Math.min(chartGeom.W - chartGeom.padR, relX)
                      );
                      const ratio = (clamped - chartGeom.padL) / chartGeom.plotW;
                      const idx = Math.round(ratio * (summary.rows.length - 1));
                      setHoverIdx(Math.max(0, Math.min(summary.rows.length - 1, idx)));
                    }}
                  >
                    <defs>
                      <linearGradient id="quantStratFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#34d399" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="#34d399" stopOpacity="0.01" />
                      </linearGradient>
                    </defs>

                    {/* Horizontal Grid */}
                    {chartGeom.gridLevels.map((lvl, idx) => {
                      const y = chartGeom.toY(lvl);
                      return (
                        <g key={idx}>
                          <line
                            x1={chartGeom.padL}
                            y1={y}
                            x2={chartGeom.W - chartGeom.padR}
                            y2={y}
                            stroke="rgba(255,255,255,0.06)"
                            strokeDasharray="3 3"
                          />
                          <text
                            x={chartGeom.padL - 6}
                            y={y + 3}
                            textAnchor="end"
                            fill="#64748b"
                            fontSize="10"
                            fontFamily="monospace"
                          >
                            {lvl.toFixed(2)}x
                          </text>
                        </g>
                      );
                    })}

                    {/* 1.00x Baseline */}
                    <line
                      x1={chartGeom.padL}
                      y1={chartGeom.baselineY}
                      x2={chartGeom.W - chartGeom.padR}
                      y2={chartGeom.baselineY}
                      stroke="rgba(255,255,255,0.14)"
                      strokeWidth="1"
                    />

                    {/* Strategy Area & Lines */}
                    <polygon points={chartGeom.stratArea} fill="url(#quantStratFill)" />
                    <path
                      d={chartGeom.mktPath}
                      fill="none"
                      stroke="#7aa7ff"
                      strokeWidth="1.75"
                      strokeOpacity="0.85"
                    />
                    <path d={chartGeom.stratPath} fill="none" stroke="#34d399" strokeWidth="2.2" />

                    {/* Crossover BUY/EXIT markers */}
                    {chartGeom.events.map(ev => (
                      <circle
                        key={`${ev.idx}-${ev.type}`}
                        cx={ev.x}
                        cy={ev.y}
                        r={3}
                        fill={ev.type === 'BUY' ? '#34d399' : '#f43f5e'}
                        stroke="#080b12"
                        strokeWidth={1}
                      />
                    ))}

                    {/* Hover Crosshair */}
                    {activeHoverRow && hoverIdx !== null && (
                      <g>
                        <line
                          x1={chartGeom.toX(hoverIdx)}
                          y1={chartGeom.padT}
                          x2={chartGeom.toX(hoverIdx)}
                          y2={chartGeom.H - chartGeom.padB}
                          stroke="rgba(255,255,255,0.28)"
                          strokeDasharray="2 2"
                        />
                        <circle
                          cx={chartGeom.toX(hoverIdx)}
                          cy={chartGeom.toY(activeHoverRow.cumulativeStrategy)}
                          r={4.5}
                          fill="#34d399"
                          stroke="#ffffff"
                          strokeWidth={1.5}
                        />
                        <circle
                          cx={chartGeom.toX(hoverIdx)}
                          cy={chartGeom.toY(activeHoverRow.cumulativeMarket)}
                          r={3.5}
                          fill="#7aa7ff"
                          stroke="#ffffff"
                          strokeWidth={1.2}
                        />
                      </g>
                    )}
                  </svg>
                </div>

                {/* Synchronized Live Drawdown Underwater Performance Chart */}
                <div className="pt-2 border-t border-white/[0.06] space-y-1">
                  <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-400 tabular-nums">
                    <span className="font-medium text-slate-300">
                      {isId ? 'Underwater Drawdown (% dari Puncak)' : 'Live Underwater Drawdown (%)'}
                    </span>
                    <span>
                      {activeHoverRow
                        ? `Strat DD: ${activeHoverRow.strategyDrawdownPct.toFixed(1)}% · Market DD: ${activeHoverRow.marketDrawdownPct.toFixed(1)}%`
                        : `Max DD Strategi ${summary.strategyMaxDrawdownPct.toFixed(1)}% vs Market ${summary.marketMaxDrawdownPct.toFixed(1)}%`}
                    </span>
                  </div>
                  <svg
                    viewBox={`0 0 ${chartGeom.W} ${chartGeom.ddH}`}
                    className="w-full h-24 select-none"
                    onMouseLeave={() => setHoverIdx(null)}
                    onMouseMove={e => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const relX = ((e.clientX - rect.left) / rect.width) * chartGeom.W;
                      const clamped = Math.max(
                        chartGeom.padL,
                        Math.min(chartGeom.W - chartGeom.padR, relX)
                      );
                      const ratio = (clamped - chartGeom.padL) / chartGeom.plotW;
                      const idx = Math.round(ratio * (summary.rows.length - 1));
                      setHoverIdx(Math.max(0, Math.min(summary.rows.length - 1, idx)));
                    }}
                  >
                    <defs>
                      <linearGradient id="quantDdFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.06" />
                        <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.28" />
                      </linearGradient>
                    </defs>
                    <line
                      x1={chartGeom.padL}
                      y1={chartGeom.toDdY(0)}
                      x2={chartGeom.W - chartGeom.padR}
                      y2={chartGeom.toDdY(0)}
                      stroke="rgba(255,255,255,0.12)"
                    />
                    <text
                      x={chartGeom.padL - 6}
                      y={chartGeom.toDdY(chartGeom.minDd / 2) + 3}
                      textAnchor="end"
                      fill="#64748b"
                      fontSize="9"
                      fontFamily="monospace"
                    >
                      {Math.round(chartGeom.minDd / 2)}%
                    </text>
                    <polygon points={chartGeom.stratDdArea} fill="url(#quantDdFill)" />
                    <path
                      d={chartGeom.mktDdPath}
                      fill="none"
                      stroke="#7aa7ff"
                      strokeWidth="1.2"
                      strokeOpacity="0.55"
                      strokeDasharray="2 2"
                    />
                    <path
                      d={chartGeom.stratDdPath}
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="1.6"
                    />
                    {activeHoverRow && hoverIdx !== null && (
                      <line
                        x1={chartGeom.toX(hoverIdx)}
                        y1={chartGeom.ddPadT}
                        x2={chartGeom.toX(hoverIdx)}
                        y2={chartGeom.ddH - chartGeom.ddPadB}
                        stroke="rgba(255,255,255,0.28)"
                        strokeDasharray="2 2"
                      />
                    )}
                  </svg>
                </div>
              </div>
            )}

            {/* Sub-Tabs: DataFrame Tail / Crossovers / Synced Python Code */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/[0.07] text-xs">
                  <button
                    type="button"
                    onClick={() => setActiveTab('tail')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'tail'
                        ? 'bg-[#2962ff]/25 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {isId ? 'Data Terakhir & Sinyal' : 'Latest Signals (.tail)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('crossovers')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'crossovers'
                        ? 'bg-[#2962ff]/25 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {isId
                      ? `Riwayat Crossover (${crossoverRows.length})`
                      : `Crossovers (${crossoverRows.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('python')}
                    className={`inline-flex items-center gap-1 px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'python'
                        ? 'bg-[#2962ff]/25 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Code2 size={12} />
                    <span>Python (yfinance)</span>
                  </button>
                </div>

                {activeTab === 'tail' && (
                  <div className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                    <span>Tampilkan:</span>
                    <button
                      type="button"
                      onClick={() => setTailCount(5)}
                      className={`px-2 py-0.5 rounded ${
                        tailCount === 5 ? 'bg-white/[0.12] text-white' : 'hover:text-white'
                      }`}
                    >
                      5 Bar (.tail)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTailCount(15)}
                      className={`px-2 py-0.5 rounded ${
                        tailCount === 15 ? 'bg-white/[0.12] text-white' : 'hover:text-white'
                      }`}
                    >
                      15 Bar
                    </button>
                  </div>
                )}
              </div>

              {activeTab === 'tail' && (
                <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-[11px] text-slate-400 bg-white/[0.02] border-b border-white/[0.06]">
                      <tr>
                        <th className="py-2 px-3 font-medium">Tanggal (UTC)</th>
                        <th className="py-2 px-2 font-medium text-right">Price</th>
                        <th className="py-2 px-2 font-medium text-right">SMA_{shortWindow}</th>
                        <th className="py-2 px-2 font-medium text-right">SMA_{longWindow}</th>
                        <th className="py-2 px-2 font-medium text-center">Signal</th>
                        <th className="py-2 px-2 font-medium text-center">Position (t-1)</th>
                        <th className="py-2 px-2 font-medium text-right">Market Ret</th>
                        <th className="py-2 px-3 font-medium text-right">Cum. Strategy</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05] tabular-nums font-mono">
                      {tailRows.map(r => (
                        <tr key={r.timeMs} className="hover:bg-white/[0.02]">
                          <td className="py-2 px-3 text-slate-300">{r.dateStr}</td>
                          <td className="py-2 px-2 text-right text-white">${fmtPx(r.price)}</td>
                          <td className="py-2 px-2 text-right text-emerald-300">
                            ${fmtPx(r.smaShort)}
                          </td>
                          <td className="py-2 px-2 text-right text-[#7aa7ff]">
                            ${fmtPx(r.smaLong)}
                          </td>
                          <td
                            className={`py-2 px-2 text-center font-semibold ${
                              r.signal === 1 ? 'text-emerald-400' : 'text-slate-400'
                            }`}
                          >
                            {r.signal === 1 ? '1 (LONG)' : '0 (CASH)'}
                          </td>
                          <td className="py-2 px-2 text-center text-slate-300">{r.position}</td>
                          <td
                            className={`py-2 px-2 text-right ${
                              r.marketReturn >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {r.marketReturn >= 0 ? '+' : ''}
                            {(r.marketReturn * 100).toFixed(2)}%
                          </td>
                          <td className="py-2 px-3 text-right font-semibold text-white">
                            {r.cumulativeStrategy.toFixed(3)}x
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {activeTab === 'crossovers' && (
                <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-x-auto max-h-60 overflow-y-auto">
                  {crossoverRows.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400">
                      {isId
                        ? 'Tidak ada sinyal crossover pada rentang & window SMA ini.'
                        : 'No crossover events detected in this range.'}
                    </div>
                  ) : (
                    <table className="w-full text-xs text-left">
                      <thead className="text-[11px] text-slate-400 bg-white/[0.02] border-b border-white/[0.06]">
                        <tr>
                          <th className="py-2 px-3 font-medium">Tanggal Eksekusi</th>
                          <th className="py-2 px-2 font-medium">Aksi (Position)</th>
                          <th className="py-2 px-2 font-medium text-right">Harga</th>
                          <th className="py-2 px-2 font-medium text-right">SMA_{shortWindow}</th>
                          <th className="py-2 px-2 font-medium text-right">SMA_{longWindow}</th>
                          <th className="py-2 px-3 font-medium text-right">Ekuitas Strategi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] tabular-nums font-mono">
                        {crossoverRows.map(r => (
                          <tr key={r.timeMs} className="hover:bg-white/[0.02]">
                            <td className="py-2 px-3 text-slate-300">{r.dateStr}</td>
                            <td
                              className={`py-2 px-2 font-semibold ${
                                r.crossoverEvent === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {r.crossoverEvent === 'BUY' ? 'BUY (LONG)' : 'EXIT (CASH)'}
                            </td>
                            <td className="py-2 px-2 text-right text-white">${fmtPx(r.price)}</td>
                            <td className="py-2 px-2 text-right text-emerald-300">
                              ${fmtPx(r.smaShort)}
                            </td>
                            <td className="py-2 px-2 text-right text-[#7aa7ff]">
                              ${fmtPx(r.smaLong)}
                            </td>
                            <td className="py-2 px-3 text-right text-white font-semibold">
                              {r.cumulativeStrategy.toFixed(3)}x
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {activeTab === 'python' && (
                <div className="rounded-lg border border-white/[0.08] bg-[#06080c] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">
                      Script Python (`yfinance` + `pandas` + `numpy`) tersinkron dengan parameter di atas
                    </span>
                    <button
                      type="button"
                      onClick={copyPython}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition-colors"
                    >
                      {copiedPy ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                      <span>{copiedPy ? 'Tersalin' : 'Copy Python'}</span>
                    </button>
                  </div>
                  <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto max-h-64 overflow-y-auto leading-relaxed">
                    <code>{pythonScript}</code>
                  </pre>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
