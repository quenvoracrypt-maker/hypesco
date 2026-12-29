import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  RefreshCw,
  Search,
} from 'lucide-react';
import { fmtPx, getCandles, pc, usd, type Market } from '../api';
import {
  detectRsiDivergences,
  parseCandles,
  type RsiDivergenceSignal,
} from '../indicators';

interface RsiDivergenceScannerProps {
  markets: Market[];
  selectedCoin: string;
  onPickCoin: (coin: string) => void;
}

export interface ScannedDivergenceRow {
  coin: string;
  displayCoin: string;
  dexLabel: string;
  isNew?: boolean;
  px: number;
  chg: number;
  vol: number;
  oi: number;
  signal: RsiDivergenceSignal;
}

type DivTf = '15m' | '1h' | '4h';
const TF_DAYS: Record<DivTf, number> = { '15m': 3, '1h': 7, '4h': 21 };

export function RsiDivergenceScanner({
  markets,
  selectedCoin,
  onPickCoin,
}: RsiDivergenceScannerProps) {
  const [tf, setTf] = useState<DivTf>('1h');
  const [scanLimit, setScanLimit] = useState<24 | 48>(24);
  const [catFilter, setCatFilter] = useState<'ALL' | 'REGULAR' | 'HIDDEN'>('ALL');
  const [biasFilter, setBiasFilter] = useState<'ALL' | 'BULLISH' | 'BEARISH'>('ALL');
  const [query, setQuery] = useState('');
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [rows, setRows] = useState<ScannedDivergenceRow[]>([]);
  const [lastScannedAt, setLastScannedAt] = useState<number | null>(null);
  const scanRunIdRef = useRef(0);

  // Build deterministic list of top active Hyperliquid perps across Core + HIP-3 + selectedCoin
  const targetCoins = useMemo(() => {
    if (!markets.length) return [selectedCoin];
    const sorted = [...markets]
      .filter(m => m.vol > 0 && m.px > 0)
      .sort((a, b) => b.vol - a.vol)
      .slice(0, scanLimit);
    const list = sorted.map(m => m.coin);
    if (selectedCoin && !list.includes(selectedCoin)) {
      list.unshift(selectedCoin);
    }
    return list;
  }, [markets, scanLimit, selectedCoin]);

  const marketByCoin = useMemo(() => {
    const map = new Map<string, Market>();
    for (const m of markets) map.set(m.coin, m);
    return map;
  }, [markets]);

  const runScan = useCallback(async () => {
    if (!targetCoins.length) return;
    const runId = ++scanRunIdRef.current;
    setScanning(true);
    setProgress({ done: 0, total: targetCoins.length });

    const found: ScannedDivergenceRow[] = [];
    const chunkSize = 6;
    const days = TF_DAYS[tf];

    for (let i = 0; i < targetCoins.length; i += chunkSize) {
      if (scanRunIdRef.current !== runId) return;
      const chunk = targetCoins.slice(i, i + chunkSize);

      const res = await Promise.allSettled(
        chunk.map(async c => {
          const raw = await getCandles(c, tf, days);
          const parsed = parseCandles(raw);
          const div = detectRsiDivergences(parsed, 14, 28);
          return { coin: c, div };
        })
      );

      for (const item of res) {
        if (item.status !== 'fulfilled') continue;
        const { coin, div } = item.value;
        const m = marketByCoin.get(coin);
        if (!m) continue;
        for (const sig of div.signals.slice(0, 2)) {
          found.push({
            coin: m.coin,
            displayCoin: m.displayCoin,
            dexLabel: m.dexLabel,
            isNew: m.isNew,
            px: m.px,
            chg: m.chg,
            vol: m.vol,
            oi: m.oi,
            signal: sig,
          });
        }
      }

      if (scanRunIdRef.current !== runId) return;
      setProgress({
        done: Math.min(targetCoins.length, i + chunk.length),
        total: targetCoins.length,
      });
    }

    if (scanRunIdRef.current !== runId) return;
    found.sort((a, b) => a.signal.barsAgo - b.signal.barsAgo || b.signal.strength - a.signal.strength);
    setRows(found);
    setLastScannedAt(Date.now());
    setScanning(false);
  }, [targetCoins, tf, marketByCoin]);

  // Run scan automatically on mount and when tf/scanLimit changes once markets are populated
  const targetCoinsKey = targetCoins.slice(0, 6).join(',') + `:${targetCoins.length}`;
  useEffect(() => {
    if (!markets.length) return;
    runScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tf, scanLimit, targetCoinsKey]);

  const counts = useMemo(() => {
    let regBull = 0;
    let regBear = 0;
    let hidBull = 0;
    let hidBear = 0;
    for (const r of rows) {
      if (r.signal.kind === 'REGULAR_BULLISH') regBull++;
      else if (r.signal.kind === 'REGULAR_BEARISH') regBear++;
      else if (r.signal.kind === 'HIDDEN_BULLISH') hidBull++;
      else if (r.signal.kind === 'HIDDEN_BEARISH') hidBear++;
    }
    return { regBull, regBear, hidBull, hidBear };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(r => {
      if (catFilter !== 'ALL' && r.signal.category !== catFilter) return false;
      if (biasFilter !== 'ALL' && r.signal.bias !== biasFilter) return false;
      if (q && !r.coin.toLowerCase().includes(q) && !r.dexLabel.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, catFilter, biasFilter, query]);

  return (
    <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-3">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Activity size={14} className="text-sky-400" />
          <span className="text-xs font-semibold text-white">
            Automated RSI(14) Divergence Scanner
          </span>
          <span className="text-[11px] text-slate-400">
            Regular &amp; Hidden across Top {targetCoins.length} Hyperliquid Perps
          </span>
          {scanning && (
            <span className="text-[11px] font-medium text-sky-300 tabular">
              Scanning {progress.done}/{progress.total}…
            </span>
          )}
          {!scanning && lastScannedAt && (
            <span className="text-[10px] text-slate-500 tabular">
              Updated {new Date(lastScannedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded bg-white/[0.03] border border-white/[0.08] p-0.5 text-[11px]">
            {(['15m', '1h', '4h'] as const).map(t => (
              <button
                key={t}
                type="button"
                onClick={() => setTf(t)}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  tf === t ? 'bg-[#2962ff]/25 text-[#5b9cf6]' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded bg-white/[0.03] border border-white/[0.08] p-0.5 text-[11px]">
            {([24, 48] as const).map(n => (
              <button
                key={n}
                type="button"
                onClick={() => setScanLimit(n)}
                className={`px-2 py-0.5 rounded font-medium tabular transition-colors ${
                  scanLimit === n
                    ? 'bg-emerald-400/15 text-emerald-300'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Top {n}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={scanning}
            onClick={runScan}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-200 disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={11} className={scanning ? 'animate-spin' : ''} />
            <span>Rescan</span>
          </button>
        </div>
      </div>

      {/* Category Summary + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular">
          <span className="px-2 py-0.5 rounded bg-emerald-400/10 text-emerald-300 border border-emerald-400/20">
            Reg Bull: <strong>{counts.regBull}</strong>
          </span>
          <span className="px-2 py-0.5 rounded bg-rose-400/10 text-rose-300 border border-rose-400/20">
            Reg Bear: <strong>{counts.regBear}</strong>
          </span>
          <span className="px-2 py-0.5 rounded bg-sky-400/10 text-sky-300 border border-sky-400/20">
            Hid Bull: <strong>{counts.hidBull}</strong>
          </span>
          <span className="px-2 py-0.5 rounded bg-amber-400/10 text-amber-300 border border-amber-400/20">
            Hid Bear: <strong>{counts.hidBear}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <div className="inline-flex rounded bg-white/[0.03] border border-white/[0.08] p-0.5">
            {(['ALL', 'REGULAR', 'HIDDEN'] as const).map(c => (
              <button
                key={c}
                type="button"
                onClick={() => setCatFilter(c)}
                className={`px-2 py-0.5 rounded font-medium ${
                  catFilter === c ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {c === 'ALL' ? 'All Types' : c === 'REGULAR' ? 'Regular' : 'Hidden'}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded bg-white/[0.03] border border-white/[0.08] p-0.5">
            {(['ALL', 'BULLISH', 'BEARISH'] as const).map(b => (
              <button
                key={b}
                type="button"
                onClick={() => setBiasFilter(b)}
                className={`px-2 py-0.5 rounded font-medium ${
                  biasFilter === b
                    ? b === 'BULLISH'
                      ? 'bg-emerald-400/20 text-emerald-300'
                      : b === 'BEARISH'
                      ? 'bg-rose-400/20 text-rose-300'
                      : 'bg-white/[0.1] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {b === 'ALL' ? 'Both' : b === 'BULLISH' ? 'Bullish' : 'Bearish'}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Filter coin…"
              className="pl-6 pr-2 py-1 rounded bg-[#07090d] border border-white/[0.08] text-[11px] text-white placeholder:text-slate-500 w-28 focus:outline-none focus:border-sky-400/50"
            />
          </div>
        </div>
      </div>

      {/* Results Table */}
      <div className="rounded-lg border border-white/[0.07] bg-[#07090d]/70 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            {scanning
              ? `Scanning Hyperliquid ${tf} candles for Regular & Hidden RSI(14) divergences…`
              : `No ${catFilter !== 'ALL' ? catFilter.toLowerCase() + ' ' : ''}${biasFilter !== 'ALL' ? biasFilter.toLowerCase() + ' ' : ''}divergences matched on ${tf}. Try switching timeframe (15m / 1h / 4h) or expanding to Top 48.`}
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-[#0b0f17] z-10">
                <tr className="border-b border-white/[0.08] text-[11px] text-slate-400">
                  <th className="text-left py-2 px-3 font-medium">Perp Market</th>
                  <th className="text-left py-2 px-2 font-medium">Divergence Signal</th>
                  <th className="text-right py-2 px-2 font-medium">Pivot Price (P1 → P2)</th>
                  <th className="text-right py-2 px-2 font-medium">RSI(14) (R1 → R2)</th>
                  <th className="text-right py-2 px-2 font-medium">Now RSI</th>
                  <th className="text-right py-2 px-2 font-medium">Age</th>
                  <th className="text-right py-2 px-2 font-medium">Strength</th>
                  <th className="text-right py-2 px-3 font-medium">24h / Vol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filtered.map((r, idx) => {
                  const isBull = r.signal.bias === 'BULLISH';
                  const isSelected = r.coin === selectedCoin;
                  return (
                    <tr
                      key={`${r.coin}-${r.signal.kind}-${r.signal.barIndex2}-${idx}`}
                      onClick={() => onPickCoin(r.coin)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#2962ff]/12' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-white">{r.coin}</span>
                          {r.isNew && (
                            <span className="px-1 py-0.2 rounded text-[9px] font-bold bg-amber-400/20 text-amber-300 border border-amber-400/45">
                              NEW
                            </span>
                          )}
                          <span className="text-[10px] text-slate-500">{r.dexLabel}</span>
                        </div>
                      </td>

                      <td className="py-2 px-2">
                        <div className="flex items-center gap-1.5">
                          {isBull ? (
                            <ArrowUpRight size={13} className="text-emerald-400 shrink-0" />
                          ) : (
                            <ArrowDownRight size={13} className="text-rose-400 shrink-0" />
                          )}
                          <span
                            className={`font-semibold ${
                              isBull ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {r.signal.label}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {r.signal.category === 'REGULAR' ? '(Reversal)' : '(Continuation)'}
                          </span>
                        </div>
                      </td>

                      <td className="py-2 px-2 text-right tabular text-slate-300">
                        {fmtPx(r.signal.price1)} → <span className="text-white font-medium">{fmtPx(r.signal.price2)}</span>
                      </td>

                      <td className="py-2 px-2 text-right tabular">
                        <span className="text-slate-400">{r.signal.rsi1.toFixed(1)}</span>
                        <span className="text-slate-600 mx-1">→</span>
                        <span className={isBull ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                          {r.signal.rsi2.toFixed(1)}
                        </span>
                      </td>

                      <td className="py-2 px-2 text-right tabular font-medium text-slate-200">
                        {r.signal.currentRsi.toFixed(1)}
                      </td>

                      <td className="py-2 px-2 text-right tabular text-slate-400">
                        {r.signal.barsAgo === 0 ? 'Just now' : `${r.signal.barsAgo}b ago`}
                      </td>

                      <td className="py-2 px-2 text-right tabular">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <div className="w-12 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                            <div
                              className={`h-full ${isBull ? 'bg-emerald-400' : 'bg-rose-400'}`}
                              style={{ width: `${r.signal.strength}%` }}
                            />
                          </div>
                          <span className="font-semibold text-white w-6 text-right">
                            {r.signal.strength}
                          </span>
                        </div>
                      </td>

                      <td className="py-2 px-3 text-right tabular">
                        <div className={pc(r.chg)}>
                          {r.chg >= 0 ? '+' : ''}
                          {r.chg.toFixed(2)}%
                        </div>
                        <div className="text-[10px] text-slate-500">{usd(r.vol)}</div>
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
  );
}
