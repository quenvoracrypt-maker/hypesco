import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Loader2,
  Radar,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { fmtPx, getCandles, usd, type Market } from '../api';
import {
  computeATR,
  computeEMA,
  computeLatestQuantSmaMetrics,
  computeRSI,
  parseCandles,
} from '../indicators';
import { saveScanScoresSnapshot } from '../alertsStore';

interface MultiCoinAiScannerProps {
  markets: Market[];
  activeCoin: string;
  shortWindow: number;
  longWindow: number;
  onPickCoin: (coin: string) => void;
  lang: 'id' | 'en';
  uiMode?: 'beginner' | 'pro';
}

type SignalDir = 'LONG' | 'SHORT' | 'TUNGGU';
type SortKey = 'score' | 'chg' | 'rsi' | 'fundingApr' | 'rr' | 'vol';

interface ScanRow {
  coin: string;
  displayCoin: string;
  px: number;
  chg: number;
  vol: number;
  fundingApr: number;
  score: number;
  signal: SignalDir;
  confidence: 'Tinggi' | 'Sedang' | 'Rendah';
  trendLabel: string;
  emaSpreadPct: number;
  smaSignal: 0 | 1;
  smaSpreadPct: number;
  rsi: number | null;
  rsiHint: string;
  fundingHint: string;
  entryPx: number;
  slPx: number;
  tpPx: number;
  rr: number;
  edgePct: number;
  summary: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function evaluateCoinSnapshot(
  m: Market,
  candles: ReturnType<typeof parseCandles>,
  shortWindow: number,
  longWindow: number
): ScanRow {
  const px = m.px || (candles.length ? candles[candles.length - 1].close : 0);
  const ema20Arr = computeEMA(candles, 20);
  const ema50Arr = computeEMA(candles, 50);
  const ema20 = ema20Arr.length ? ema20Arr[ema20Arr.length - 1].value : px;
  const ema50 = ema50Arr.length ? ema50Arr[ema50Arr.length - 1].value : px;
  const emaSpreadPct = ema50 > 0 ? ((ema20 - ema50) / ema50) * 100 : 0;

  const qStats = computeLatestQuantSmaMetrics(candles, shortWindow, longWindow);
  const rsi = computeRSI(candles, 14);
  const atrInfo = computeATR(candles, 14);
  const atr = atrInfo?.atr && atrInfo.atr > 0 ? atrInfo.atr : px * 0.015;

  // Composite 0..100 score anchored at 50 (neutral)
  let rawScore = 50;

  // 1) EMA20 vs EMA50 trend (+/-16)
  rawScore += clamp(emaSpreadPct * 5.2, -16, 16);

  // 2) Quant SMA crossover spread (+/-14)
  rawScore += qStats.signal === 1 ? 6 : -4;
  rawScore += clamp(qStats.spreadPct * 3.0, -8, 8);

  // 3) RSI momentum & mean-reversion guard (+/-12)
  if (rsi !== null) {
    if (rsi >= 54 && rsi <= 68) rawScore += 8;
    else if (rsi > 68 && rsi <= 76) rawScore += 3;
    else if (rsi > 76) rawScore -= 6; // overbought risk
    else if (rsi <= 46 && rsi >= 32) rawScore -= 8;
    else if (rsi < 32 && rsi >= 24) rawScore -= 3;
    else if (rsi < 24) rawScore += 5; // oversold bounce potential
  }

  // 4) 24h momentum (+/-6)
  rawScore += clamp(m.chg * 0.85, -6, 6);

  // 5) Crowded Funding APR contrarian pressure (+/-6)
  if (m.fundingApr > 35) rawScore -= 6;
  else if (m.fundingApr > 18) rawScore -= 2.5;
  else if (m.fundingApr < -20) rawScore += 6;
  else if (m.fundingApr < -8) rawScore += 2.5;

  const score = Math.round(clamp(rawScore, 5, 95));

  let signal: SignalDir = 'TUNGGU';
  if (score >= 62 && qStats.signal === 1) {
    signal = 'LONG';
  } else if (score <= 38 && (qStats.signal === 0 || emaSpreadPct < -0.15)) {
    signal = 'SHORT';
  }

  const distFromNeutral = Math.abs(score - 50);
  const confidence: ScanRow['confidence'] =
    distFromNeutral >= 20 ? 'Tinggi' : distFromNeutral >= 12 ? 'Sedang' : 'Rendah';

  const trendLabel =
    emaSpreadPct >= 1.2
      ? 'Tren Naik Kuat'
      : emaSpreadPct >= 0.25
      ? 'Cenderung Naik'
      : emaSpreadPct <= -1.2
      ? 'Tren Turun Kuat'
      : emaSpreadPct <= -0.25
      ? 'Tekanan Turun'
      : 'Sideways / Datar';

  const rsiHint =
    rsi === null
      ? 'Data kurang'
      : rsi >= 72
      ? 'Jenuh Beli'
      : rsi >= 58
      ? 'Tenaga Naik'
      : rsi <= 28
      ? 'Jenuh Jual'
      : rsi <= 42
      ? 'Tekanan Jual'
      : 'Netral';

  const fundingHint =
    m.fundingApr > 25
      ? 'Ramai Long'
      : m.fundingApr < -12
      ? 'Ramai Short'
      : 'Normal';

  // Concrete simple ATR-based setup estimate
  const estDir = signal === 'SHORT' ? -1 : signal === 'LONG' ? 1 : score >= 50 ? 1 : -1;
  const slDist = atr * 1.4;
  const rr = signal === 'TUNGGU' ? 1.8 : confidence === 'Tinggi' ? 2.6 : 2.2;
  const tpDist = slDist * rr;
  const entryPx = px;
  const slPx = Math.max(0.00001, px - estDir * slDist);
  const tpPx = Math.max(0.00001, px + estDir * tpDist);
  const edgePct = px > 0 ? (tpDist / px) * 100 : 0;

  const summary =
    signal === 'LONG'
      ? `Sinyal beli searah: skor ${score}, ${trendLabel.toLowerCase()}, SMA(${shortWindow}/${longWindow}) mendukung naik.`
      : signal === 'SHORT'
      ? `Sinyal turun searah: skor ${score}, ${trendLabel.toLowerCase()}, waspadai tekanan jual.`
      : `Belum kompak — ${trendLabel.toLowerCase()} (skor ${score}). Lebih aman tunggu konfirmasi arah.`;

  return {
    coin: m.coin,
    displayCoin: m.displayCoin || m.coin,
    px,
    chg: m.chg,
    vol: m.vol,
    fundingApr: m.fundingApr,
    score,
    signal,
    confidence,
    trendLabel,
    emaSpreadPct,
    smaSignal: qStats.signal,
    smaSpreadPct: qStats.spreadPct,
    rsi,
    rsiHint,
    fundingHint,
    entryPx,
    slPx,
    tpPx,
    rr,
    edgePct,
    summary,
  };
}

export function MultiCoinAiScanner({
  markets,
  activeCoin,
  shortWindow,
  longWindow,
  onPickCoin,
  lang,
  uiMode = 'beginner',
}: MultiCoinAiScannerProps) {
  const isId = lang === 'id';
  const [scope, setScope] = useState<10 | 18>(10);
  const [rows, setRows] = useState<ScanRow[]>([]);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [lastScannedAt, setLastScannedAt] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [queryText, setQueryText] = useState('');
  const [signalFilter, setSignalFilter] = useState<'ALL' | SignalDir>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('score');
  const [sortDesc, setSortDesc] = useState(true);
  const [expanded, setExpanded] = useState(true);

  const runIdRef = useRef(0);
  const autoScannedRef = useRef(false);

  const targetMarkets = useMemo(() => {
    const coreSorted = [...markets]
      .filter(m => m.px > 0 && m.vol > 0 && !m.coin.includes(':'))
      .sort((a, b) => b.vol - a.vol);
    const pool = coreSorted.length >= 4 ? coreSorted : [...markets].filter(m => m.px > 0).sort((a, b) => b.vol - a.vol);
    return pool.slice(0, scope);
  }, [markets, scope]);

  const runScan = useCallback(async () => {
    if (!targetMarkets.length) return;
    const myRunId = ++runIdRef.current;
    setScanning(true);
    setErrorMsg(null);
    setProgress({ done: 0, total: targetMarkets.length });

    const collected: ScanRow[] = [];
    const batchSize = 3;

    try {
      for (let i = 0; i < targetMarkets.length; i += batchSize) {
        if (runIdRef.current !== myRunId) return;
        const batch = targetMarkets.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          batch.map(async m => {
            const raw = await getCandles(m.coin, '1h', 7);
            const parsed = Array.isArray(raw) ? parseCandles(raw) : [];
            return evaluateCoinSnapshot(m, parsed, shortWindow, longWindow);
          })
        );
        for (const r of results) {
          if (r.status === 'fulfilled') collected.push(r.value);
        }
        if (runIdRef.current !== myRunId) return;
        setProgress({ done: Math.min(i + batch.length, targetMarkets.length), total: targetMarkets.length });
        setRows([...collected].sort((a, b) => b.score - a.score));
      }
      if (collected.length === 0) {
        setErrorMsg(
          isId
            ? 'Data candle live belum merespons. Coba tekan Pindai Ulang beberapa saat lagi.'
            : 'Live candle feed did not respond. Please retry.'
        );
      } else {
        saveScanScoresSnapshot(
          collected.map(r => ({ coin: r.coin, score: r.score, signal: r.signal }))
        );
        setLastScannedAt(Date.now());
      }
    } catch (err) {
      if (runIdRef.current === myRunId) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal memindai koin.');
      }
    } finally {
      if (runIdRef.current === myRunId) {
        setScanning(false);
      }
    }
  }, [targetMarkets, shortWindow, longWindow, isId]);

  // Run one initial scan once markets arrive
  useEffect(() => {
    if (!autoScannedRef.current && targetMarkets.length >= 4) {
      autoScannedRef.current = true;
      void runScan();
    }
  }, [targetMarkets.length, runScan]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDesc(d => !d);
    } else {
      setSortKey(key);
      setSortDesc(true);
    }
  };

  const filteredRows = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const list = rows.filter(r => {
      if (signalFilter !== 'ALL' && r.signal !== signalFilter) return false;
      if (q && !r.coin.toLowerCase().includes(q) && !r.displayCoin.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    const dir = sortDesc ? -1 : 1;
    return [...list].sort((a, b) => {
      const av =
        sortKey === 'rsi'
          ? a.rsi ?? 50
          : a[sortKey];
      const bv =
        sortKey === 'rsi'
          ? b.rsi ?? 50
          : b[sortKey];
      if (av === bv) return b.vol - a.vol;
      return av > bv ? dir : -dir;
    });
  }, [rows, signalFilter, queryText, sortKey, sortDesc]);

  const counts = useMemo(() => {
    let long = 0;
    let short = 0;
    let wait = 0;
    for (const r of rows) {
      if (r.signal === 'LONG') long++;
      else if (r.signal === 'SHORT') short++;
      else wait++;
    }
    return { long, short, wait };
  }, [rows]);

  const topPick = useMemo(() => {
    const actionable = rows.filter(r => r.signal !== 'TUNGGU');
    if (!actionable.length) return null;
    return [...actionable].sort((a, b) => Math.abs(b.score - 50) - Math.abs(a.score - 50))[0];
  }, [rows]);

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] bg-[#080b12] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-400/35 flex items-center justify-center text-sky-400 shrink-0">
            <Radar size={16} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white tracking-tight flex flex-wrap items-center gap-2">
              <span>{isId ? 'Scanner Peluang AI Multi-Koin' : 'Multi-Coin AI Opportunity Scanner'}</span>
              {lastScannedAt && (
                <span className="text-[10px] font-normal font-mono text-slate-400">
                  Update {new Date(lastScannedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </h2>
            <p className="text-[11px] text-slate-400">
              {isId
                ? `Ranking otomatis ${scope} koin paling likuid berdasarkan Tren EMA(20/50), SMA(${shortWindow}/${longWindow}), RSI(14), momentum & Funding APR.`
                : `Ranks top ${scope} liquid perpetuals by EMA trend, SMA(${shortWindow}/${longWindow}), RSI(14), momentum & Funding APR.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.08]">
            {([10, 18] as const).map(n => (
              <button
                key={n}
                type="button"
                onClick={() => setScope(n)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  scope === n ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-white'
                }`}
              >
                Top {n}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={scanning || !targetMarkets.length}
            onClick={() => void runScan()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/45 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {scanning ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            <span>
              {scanning
                ? `Memindai ${progress.done}/${progress.total}...`
                : isId
                ? 'Pindai Ulang'
                : 'Rescan'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded(e => !e)}
            className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300"
            aria-label={expanded ? 'Sembunyikan tabel scanner' : 'Tampilkan tabel scanner'}
          >
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 space-y-3">
          {/* Quick summary strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/[0.05] px-3 py-2">
              <div className="text-[10px] text-slate-400">Peluang Naik (LONG)</div>
              <div className="text-lg font-bold text-emerald-400 tabular-nums mt-0.5">
                {counts.long} <span className="text-[11px] font-normal text-slate-400">koin</span>
              </div>
            </div>
            <div className="rounded-lg border border-rose-400/25 bg-rose-500/[0.05] px-3 py-2">
              <div className="text-[10px] text-slate-400">Peluang Turun (SHORT)</div>
              <div className="text-lg font-bold text-rose-400 tabular-nums mt-0.5">
                {counts.short} <span className="text-[11px] font-normal text-slate-400">koin</span>
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2">
              <div className="text-[10px] text-slate-400">Saran Tunggu (Netral)</div>
              <div className="text-lg font-bold text-amber-300 tabular-nums mt-0.5">
                {counts.wait} <span className="text-[11px] font-normal text-slate-400">koin</span>
              </div>
            </div>
            <button
              type="button"
              disabled={!topPick}
              onClick={() => topPick && onPickCoin(topPick.coin)}
              className="text-left rounded-lg border border-sky-400/30 bg-sky-500/[0.06] hover:bg-sky-500/[0.12] px-3 py-2 transition-colors disabled:opacity-60"
            >
              <div className="text-[10px] text-sky-300">Peluang Terkuat Saat Ini</div>
              {topPick ? (
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <span className="text-sm font-bold text-white">{topPick.displayCoin}</span>
                  <span
                    className={`text-[11px] font-bold ${
                      topPick.signal === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {topPick.signal} · {topPick.score}/100
                  </span>
                </div>
              ) : (
                <div className="text-xs text-slate-400 mt-1">Pasar masih netral / menunggu scan</div>
              )}
            </button>
          </div>

          {uiMode === 'beginner' && (
            <div className="rounded-lg border border-sky-400/20 bg-sky-500/[0.04] px-3 py-2 text-[11px] text-slate-300 leading-relaxed">
              <strong className="text-sky-300">Cara Pakai:</strong> Skor mendekati <strong>100</strong> menandakan tekanan naik lebih kuat; mendekati <strong>0</strong> menandakan tekanan turun. Klik baris koin mana saja untuk langsung menganalisa detail &amp; backtest-nya di bawah.
            </div>
          )}

          {/* Filter & Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {(
                [
                  ['ALL', `Semua (${rows.length})`],
                  ['LONG', `Peluang Naik (${counts.long})`],
                  ['SHORT', `Peluang Turun (${counts.short})`],
                  ['TUNGGU', `Tunggu (${counts.wait})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSignalFilter(id)}
                  className={`px-2.5 py-1 rounded-md border transition-colors ${
                    signalFilter === id
                      ? id === 'LONG'
                        ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200 font-semibold'
                        : id === 'SHORT'
                        ? 'bg-rose-500/20 border-rose-400/45 text-rose-200 font-semibold'
                        : 'bg-sky-500/20 border-sky-400/45 text-sky-200 font-semibold'
                      : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[180px] flex-1 max-w-[260px]">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={queryText}
                onChange={e => setQueryText(e.target.value)}
                placeholder="Cari simbol koin (BTC, SOL...)"
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#080b12] border border-white/[0.08] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {scanning && progress.total > 0 && (
            <div className="h-1 w-full rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className="h-full bg-sky-400 transition-all duration-300"
                style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
              />
            </div>
          )}

          {/* Ranking Table */}
          <div className="overflow-x-auto rounded-lg border border-white/[0.07]">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="bg-[#080b12] text-[10px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                  <th className="py-2.5 px-3">#</th>
                  <th className="py-2.5 px-3">Koin</th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('score')}
                      className="inline-flex items-center gap-1 hover:text-white uppercase"
                    >
                      <span>Skor AI</span>
                      <ArrowUpDown size={10} />
                    </button>
                  </th>
                  <th className="py-2.5 px-3">Sinyal &amp; Keyakinan</th>
                  <th className="py-2.5 px-3">Harga &amp; 24j</th>
                  <th className="py-2.5 px-3">Tren EMA / SMA</th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('rsi')}
                      className="inline-flex items-center gap-1 hover:text-white uppercase"
                    >
                      <span>RSI(14)</span>
                      <ArrowUpDown size={10} />
                    </button>
                  </th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('fundingApr')}
                      className="inline-flex items-center gap-1 hover:text-white uppercase"
                    >
                      <span>Funding APR</span>
                      <ArrowUpDown size={10} />
                    </button>
                  </th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('rr')}
                      className="inline-flex items-center gap-1 hover:text-white uppercase"
                    >
                      <span>Est. Setup / R:R</span>
                      <ArrowUpDown size={10} />
                    </button>
                  </th>
                  {uiMode === 'pro' && (
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('vol')}
                        className="inline-flex items-center gap-1 hover:text-white uppercase"
                      >
                        <span>Vol 24j</span>
                        <ArrowUpDown size={10} />
                      </button>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={uiMode === 'pro' ? 10 : 9}
                      className="py-8 px-4 text-center text-xs text-slate-400"
                    >
                      {scanning
                        ? 'Sedang menganalisa candle live dan menghitung skor peluang tiap koin...'
                        : 'Tidak ada koin yang cocok dengan filter ini.'}
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row, idx) => {
                    const isSelected = row.coin === activeCoin;
                    return (
                      <tr
                        key={row.coin}
                        onClick={() => onPickCoin(row.coin)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-sky-500/[0.11]'
                            : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <td className="py-2.5 px-3 text-slate-500 font-mono">{idx + 1}</td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-white">{row.displayCoin}</span>
                            {isSelected && (
                              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-sky-500/25 text-sky-200 border border-sky-400/40">
                                AKTIF
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate max-w-[180px]" title={row.summary}>
                            {row.summary}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-sm font-bold ${
                                row.score >= 62
                                  ? 'text-emerald-400'
                                  : row.score <= 38
                                  ? 'text-rose-400'
                                  : 'text-amber-300'
                              }`}
                            >
                              {row.score}
                            </span>
                            <div className="w-12 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  row.score >= 62
                                    ? 'bg-emerald-400'
                                    : row.score <= 38
                                    ? 'bg-rose-400'
                                    : 'bg-amber-300'
                                }`}
                                style={{ width: `${row.score}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded border ${
                              row.signal === 'LONG'
                                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                                : row.signal === 'SHORT'
                                ? 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                                : 'bg-white/[0.04] border-white/[0.1] text-slate-300'
                            }`}
                          >
                            {row.signal === 'LONG' && <TrendingUp size={10} />}
                            {row.signal === 'SHORT' && <TrendingDown size={10} />}
                            <span>
                              {row.signal === 'LONG'
                                ? 'LONG (Naik)'
                                : row.signal === 'SHORT'
                                ? 'SHORT (Turun)'
                                : 'TUNGGU'}
                            </span>
                          </span>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            Yakin: {row.confidence}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="text-white font-medium">${fmtPx(row.px)}</div>
                          <div
                            className={`text-[10px] ${
                              row.chg >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {row.chg >= 0 ? '+' : ''}
                            {row.chg.toFixed(2)}%
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="text-slate-200">{row.trendLabel}</div>
                          <div className="text-[10px] text-slate-500">
                            SMA: {row.smaSignal === 1 ? 'Naik (1)' : 'Cash (0)'} ({row.smaSpreadPct >= 0 ? '+' : ''}
                            {row.smaSpreadPct.toFixed(2)}%)
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="text-slate-200 font-medium">
                            {row.rsi !== null ? row.rsi.toFixed(1) : '—'}
                          </div>
                          <div className="text-[10px] text-slate-500">{row.rsiHint}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div
                            className={
                              row.fundingApr > 25
                                ? 'text-amber-300 font-medium'
                                : row.fundingApr < -12
                                ? 'text-sky-300 font-medium'
                                : 'text-slate-200'
                            }
                          >
                            {row.fundingApr >= 0 ? '+' : ''}
                            {row.fundingApr.toFixed(1)}%
                          </div>
                          <div className="text-[10px] text-slate-500">{row.fundingHint}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="text-slate-200 font-medium">
                            R:R {row.rr.toFixed(1)}x{' '}
                            <span className="text-[10px] text-emerald-400">
                              (±{row.edgePct.toFixed(1)}%)
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            SL ${fmtPx(row.slPx)} · TP ${fmtPx(row.tpPx)}
                          </div>
                        </td>
                        {uiMode === 'pro' && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap text-slate-300">
                            {usd(row.vol)}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] text-slate-500">
            Catatan: Scanner dihitung langsung dari data live candle Hyperliquid L1 (self-hosted, tanpa AI eksternal) sebagai alat bantu seleksi awal — bukan saran keuangan pasti. Selalu periksa risiko &amp; ukuran posisi.
          </p>
        </div>
      )}
    </div>
  );
}
