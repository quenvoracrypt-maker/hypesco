import { useMemo, useState } from 'react';
import { Check, Copy, Download, Plus, Trash2 } from 'lucide-react';
import { fmtPx, getFills, short, usd, type TradeItem } from '../api';

export interface JournalEntry {
  id: string;
  createdAt: number;
  coin: string;
  dexLabel: string;
  side: 'LONG' | 'SHORT';
  mode: 'AUTO_QUANT' | 'MANUAL';
  status: 'PLANNED' | 'OPEN' | 'WIN' | 'LOSS' | 'CLOSED';
  equityUsd: number;
  riskPct: number;
  riskUsd: number;
  leverage: number;
  minLevForTarget: number;
  targetRoePct: number;
  entryPx: number;
  slPx: number;
  tpPx: number;
  sizeTokens: number;
  notionalUsd: number;
  marginUsd: number;
  estLiqPx: number;
  rr: number;
  projectedRoePct: number;
  estNetProfitUsd: number;
  realizedPnlUsd: number | null;
  note: string;
}

interface TradeJournalExportProps {
  coin: string;
  trades: TradeItem[];
  journal: JournalEntry[];
  onLogCurrentSetup: () => void;
  onUpdateEntry: (id: string, patch: Partial<JournalEntry>) => void;
  onDeleteEntry: (id: string) => void;
  onClearJournal: () => void;
  onInspectTx?: (hash: string) => void;
}

type ExportSource = 'journal' | 'tape' | 'wallet' | 'all';
type DelimiterType = ',' | ';' | '\t';

interface CsvColumnDef {
  key: string;
  label: string;
  group: 'core' | 'sizing' | 'performance';
}

const ALL_COLUMNS: CsvColumnDef[] = [
  { key: 'time', label: 'Timestamp (UTC)', group: 'core' },
  { key: 'source', label: 'Source', group: 'core' },
  { key: 'coin', label: 'Market', group: 'core' },
  { key: 'side', label: 'Side / Dir', group: 'core' },
  { key: 'status', label: 'Status / Mode', group: 'core' },
  { key: 'entry', label: 'Entry / Fill Px', group: 'sizing' },
  { key: 'sl', label: 'Stop Loss', group: 'sizing' },
  { key: 'tp', label: 'Take Profit', group: 'sizing' },
  { key: 'leverage', label: 'Lev / Min 25% Lev', group: 'sizing' },
  { key: 'size', label: 'Position Size', group: 'sizing' },
  { key: 'notional', label: 'Notional (USD)', group: 'sizing' },
  { key: 'margin', label: 'Margin Req (USD)', group: 'sizing' },
  { key: 'risk', label: 'Risk Budget (USD)', group: 'sizing' },
  { key: 'rr', label: 'R:R Ratio', group: 'performance' },
  { key: 'roe', label: 'Target ROE (%)', group: 'performance' },
  { key: 'pnl', label: 'Est / Realized PnL', group: 'performance' },
  { key: 'liq', label: 'Est. Liq Price', group: 'performance' },
  { key: 'ref', label: 'L1 Tx Hash / Notes', group: 'performance' },
];

interface UnifiedExportRow {
  id: string;
  sourceType: 'Setup' | 'Live Trade' | 'Wallet Fill';
  rawJournalId?: string;
  rawStatus?: JournalEntry['status'];
  rawRealizedPnl?: number | null;
  rawNote?: string;
  timeIso: string;
  timeDisplay: string;
  coin: string;
  side: string;
  status: string;
  entryNum: number;
  slNum: number | null;
  tpNum: number | null;
  leverageNum: number | null;
  minLevNum: number | null;
  sizeNum: number;
  notionalNum: number;
  marginNum: number | null;
  riskNum: number | null;
  rrNum: number | null;
  roeNum: number | null;
  pnlNum: number | null;
  liqNum: number | null;
  txHash?: string;
  refText: string;
}

function escapeCsvCell(val: string, delim: DelimiterType): string {
  const needsQuote = val.includes(delim) || val.includes('"') || val.includes('\n');
  if (!needsQuote) return val;
  return `"${val.replace(/"/g, '""')}"`;
}

export function TradeJournalExport({
  coin,
  trades,
  journal,
  onLogCurrentSetup,
  onUpdateEntry,
  onDeleteEntry,
  onClearJournal,
  onInspectTx,
}: TradeJournalExportProps) {
  const [source, setSource] = useState<ExportSource>('journal');
  const [delimiter, setDelimiter] = useState<DelimiterType>(',');
  const [prettyNumbers, setPrettyNumbers] = useState(true);
  const [includeSummary, setIncludeSummary] = useState(true);
  const [search, setSearch] = useState('');
  const [sideFilter, setSideFilter] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [selectedCols, setSelectedCols] = useState<string[]>(ALL_COLUMNS.map(c => c.key));
  const [copied, setCopied] = useState(false);

  // Optional live 0x wallet fills loader for verified on-chain trade log export
  const [walletInput, setWalletInput] = useState('');
  const [walletFills, setWalletFills] = useState<any[]>([]);
  const [loadingFills, setLoadingFills] = useState(false);
  const [fillsError, setFillsError] = useState('');

  const loadWalletFills = async () => {
    const clean = walletInput.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(clean)) {
      setFillsError('Paste a valid 0x40-hex Hyperliquid address first.');
      return;
    }
    setLoadingFills(true);
    setFillsError('');
    try {
      const fills = await getFills(clean);
      setWalletFills(Array.isArray(fills) ? fills.slice(0, 100) : []);
      setSource('wallet');
    } catch (e) {
      setFillsError(e instanceof Error ? e.message : 'Failed to fetch userFills');
    } finally {
      setLoadingFills(false);
    }
  };

  const rows: UnifiedExportRow[] = useMemo(() => {
    const list: UnifiedExportRow[] = [];

    if (source === 'journal' || source === 'all') {
      for (const j of journal) {
        const dt = new Date(j.createdAt);
        const pnl = j.realizedPnlUsd !== null ? j.realizedPnlUsd : j.estNetProfitUsd;
        list.push({
          id: j.id,
          sourceType: 'Setup',
          rawJournalId: j.id,
          rawStatus: j.status,
          rawRealizedPnl: j.realizedPnlUsd,
          rawNote: j.note,
          timeIso: dt.toISOString().replace('T', ' ').slice(0, 19),
          timeDisplay: dt.toLocaleString(),
          coin: j.coin,
          side: j.side,
          status: `${j.status} (${j.mode === 'AUTO_QUANT' ? 'Quant' : 'Manual'})`,
          entryNum: j.entryPx,
          slNum: j.slPx,
          tpNum: j.tpPx,
          leverageNum: j.leverage,
          minLevNum: j.minLevForTarget,
          sizeNum: j.sizeTokens,
          notionalNum: j.notionalUsd,
          marginNum: j.marginUsd,
          riskNum: j.riskUsd,
          rrNum: j.rr,
          roeNum: j.projectedRoePct,
          pnlNum: pnl,
          liqNum: j.estLiqPx || null,
          refText: j.note || `${j.dexLabel} · Target >=${j.targetRoePct}% ROE`,
        });
      }
    }

    if (source === 'tape' || source === 'all') {
      for (const tr of trades) {
        const dt = new Date(tr.time);
        const px = +tr.px;
        const sz = +tr.sz;
        list.push({
          id: `t-${tr.tid}`,
          sourceType: 'Live Trade',
          timeIso: dt.toISOString().replace('T', ' ').slice(0, 19),
          timeDisplay: dt.toLocaleTimeString(),
          coin: tr.coin || coin,
          side: tr.side === 'B' ? 'BUY / LONG' : 'SELL / SHORT',
          status: 'ON-CHAIN PRINT',
          entryNum: px,
          slNum: null,
          tpNum: null,
          leverageNum: null,
          minLevNum: null,
          sizeNum: sz,
          notionalNum: px * sz,
          marginNum: null,
          riskNum: null,
          rrNum: null,
          roeNum: null,
          pnlNum: null,
          liqNum: null,
          txHash: tr.hash,
          refText: tr.hash ? tr.hash : `tid:${tr.tid}`,
        });
      }
    }

    if (source === 'wallet' || source === 'all') {
      for (let i = 0; i < walletFills.length; i++) {
        const f = walletFills[i];
        const dt = new Date(f.time);
        const px = +f.px;
        const sz = +f.sz;
        const closedPnl = Number.isFinite(+f.closedPnl) && +f.closedPnl !== 0 ? +f.closedPnl : null;
        const isBuy = String(f.dir || '').toLowerCase().includes('long') || f.side === 'B';
        list.push({
          id: `f-${f.tid || i}`,
          sourceType: 'Wallet Fill',
          timeIso: dt.toISOString().replace('T', ' ').slice(0, 19),
          timeDisplay: dt.toLocaleString(),
          coin: f.coin,
          side: isBuy ? 'LONG' : 'SHORT',
          status: f.dir || 'FILL',
          entryNum: px,
          slNum: null,
          tpNum: null,
          leverageNum: null,
          minLevNum: null,
          sizeNum: sz,
          notionalNum: px * sz,
          marginNum: null,
          riskNum: null,
          rrNum: null,
          roeNum: null,
          pnlNum: closedPnl,
          liqNum: null,
          txHash: f.hash,
          refText: f.hash ? `${f.hash} (fee ${f.fee} ${f.feeToken || 'USDC'})` : `oid:${f.oid}`,
        });
      }
    }

    const q = search.trim().toLowerCase();
    return list.filter(r => {
      if (sideFilter === 'LONG' && !r.side.includes('LONG') && !r.side.includes('BUY')) return false;
      if (sideFilter === 'SHORT' && !r.side.includes('SHORT') && !r.side.includes('SELL')) return false;
      if (
        q &&
        !r.coin.toLowerCase().includes(q) &&
        !r.status.toLowerCase().includes(q) &&
        !r.refText.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [source, journal, trades, walletFills, coin, search, sideFilter]);

  const activeColumns = useMemo(
    () => ALL_COLUMNS.filter(c => selectedCols.includes(c.key)),
    [selectedCols]
  );

  const summary = useMemo(() => {
    const setups = journal;
    const wins = setups.filter(s => s.status === 'WIN').length;
    const losses = setups.filter(s => s.status === 'LOSS').length;
    const decided = wins + losses;
    const winRate = decided > 0 ? (wins / decided) * 100 : null;
    const totalMargin = rows.reduce((s, r) => s + (r.marginNum || 0), 0);
    const totalNotional = rows.reduce((s, r) => s + r.notionalNum, 0);
    const rrRows = rows.filter(r => r.rrNum !== null);
    const avgRr = rrRows.length ? rrRows.reduce((s, r) => s + (r.rrNum || 0), 0) / rrRows.length : 0;
    const totalPnl = rows.reduce((s, r) => s + (r.pnlNum || 0), 0);
    return { wins, losses, decided, winRate, totalMargin, totalNotional, avgRr, totalPnl };
  }, [journal, rows]);

  const formatCell = (row: UnifiedExportRow, key: string): string => {
    const fmtMoney = (n: number) =>
      prettyNumbers
        ? `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`
        : n.toFixed(2);
    const fmtPriceVal = (n: number) => (prettyNumbers ? fmtPx(n) : String(n));

    switch (key) {
      case 'time':
        return row.timeIso;
      case 'source':
        return row.sourceType;
      case 'coin':
        return row.coin;
      case 'side':
        return row.side;
      case 'status':
        return row.status;
      case 'entry':
        return fmtPriceVal(row.entryNum);
      case 'sl':
        return row.slNum !== null ? fmtPriceVal(row.slNum) : '—';
      case 'tp':
        return row.tpNum !== null ? fmtPriceVal(row.tpNum) : '—';
      case 'leverage':
        if (row.leverageNum === null) return '—';
        return row.minLevNum !== null
          ? `${row.leverageNum}x (min ${row.minLevNum}x)`
          : `${row.leverageNum}x`;
      case 'size':
        return prettyNumbers ? row.sizeNum.toFixed(4) : String(row.sizeNum);
      case 'notional':
        return fmtMoney(row.notionalNum);
      case 'margin':
        return row.marginNum !== null ? fmtMoney(row.marginNum) : '—';
      case 'risk':
        return row.riskNum !== null ? fmtMoney(row.riskNum) : '—';
      case 'rr':
        return row.rrNum !== null ? `${row.rrNum.toFixed(2)}R` : '—';
      case 'roe':
        return row.roeNum !== null ? `${row.roeNum >= 0 ? '+' : ''}${row.roeNum.toFixed(1)}%` : '—';
      case 'pnl':
        return row.pnlNum !== null ? fmtMoney(row.pnlNum) : '—';
      case 'liq':
        return row.liqNum !== null ? fmtPriceVal(row.liqNum) : '—';
      case 'ref':
        return row.refText;
      default:
        return '';
    }
  };

  const buildCsvString = (targetDelim: DelimiterType) => {
    const lines: string[] = [];
    // Excel separator hint for comma/semicolon locales so columns split automatically
    if (targetDelim === ',' || targetDelim === ';') {
      lines.push(`sep=${targetDelim}`);
    }

    const header = activeColumns.map(c => escapeCsvCell(c.label, targetDelim)).join(targetDelim);
    lines.push(header);

    for (const r of rows) {
      lines.push(
        activeColumns.map(c => escapeCsvCell(formatCell(r, c.key), targetDelim)).join(targetDelim)
      );
    }

    if (includeSummary && rows.length > 0) {
      lines.push('');
      lines.push(
        ['SUMMARY', `Rows: ${rows.length}`, `Avg R:R: ${summary.avgRr.toFixed(2)}R`, `Win Rate: ${summary.winRate !== null ? `${summary.winRate.toFixed(1)}%` : 'N/A'}`, `Total Margin: $${summary.totalMargin.toFixed(2)}`, `Total PnL: $${summary.totalPnl.toFixed(2)}`]
          .map(cell => escapeCsvCell(cell, targetDelim))
          .join(targetDelim)
      );
    }

    return lines.join('\r\n');
  };

  const downloadCsv = () => {
    if (!rows.length || !activeColumns.length) return;
    const csv = '\uFEFF' + buildCsvString(delimiter);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateTag = new Date().toISOString().slice(0, 10);
    a.download = `HyperScope_${source}_${coin.replace(':', '_')}_${dateTag}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyInteractiveTable = async () => {
    if (!rows.length || !activeColumns.length) return;
    // Tab-delimited pastes cleanly directly into Excel / Google Sheets
    const tsv = buildCsvString('\t');
    try {
      await navigator.clipboard.writeText(tsv);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const toggleColumn = (key: string) => {
    setSelectedCols(prev =>
      prev.includes(key) ? (prev.length > 2 ? prev.filter(k => k !== key) : prev) : [...prev, key]
    );
  };

  return (
    <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-3">
      {/* Header + Export Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-white">
            Trade Log, Position History &amp; Interactive CSV Export
          </span>
          <span className="text-[11px] text-slate-400 tabular">
            {rows.length} rows ready · {activeColumns.length} columns
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onLogCurrentSetup}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-400/25 transition-colors"
          >
            <Plus size={12} />
            <span>Log Current Setup</span>
          </button>

          <button
            type="button"
            onClick={copyInteractiveTable}
            disabled={!rows.length}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-white/[0.1] text-slate-200 hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
          >
            {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            <span>{copied ? 'Copied for Sheets' : 'Copy Table'}</span>
          </button>

          <button
            type="button"
            onClick={downloadCsv}
            disabled={!rows.length}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold bg-emerald-400 text-slate-950 hover:bg-emerald-300 disabled:opacity-40 transition-colors"
          >
            <Download size={12} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Source Tabs + Search + CSV Locale Options */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="inline-flex flex-wrap rounded-md bg-white/[0.03] border border-white/[0.06] p-0.5">
          {(
            [
              ['journal', `Calculated Setups (${journal.length})`],
              ['tape', `Live Market Log (${trades.length})`],
              ['wallet', `0x Wallet Fills (${walletFills.length})`],
              ['all', 'All Combined'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSource(id)}
              className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                source === id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Filter coin, note, tx…"
            className="px-2.5 py-1 w-36 rounded bg-white/[0.03] border border-white/[0.08] text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
          />

          <select
            value={sideFilter}
            onChange={e => setSideFilter(e.target.value as 'ALL' | 'LONG' | 'SHORT')}
            className="px-2 py-1 rounded bg-[#07090d] border border-white/[0.08] text-xs text-slate-200 focus:outline-none focus:border-emerald-400/50"
          >
            <option value="ALL">All Sides</option>
            <option value="LONG">Long / Buy</option>
            <option value="SHORT">Short / Sell</option>
          </select>

          <select
            value={delimiter}
            onChange={e => setDelimiter(e.target.value as DelimiterType)}
            title="Choose CSV delimiter for Excel or Google Sheets"
            className="px-2 py-1 rounded bg-[#07090d] border border-white/[0.08] text-xs text-slate-200 focus:outline-none focus:border-emerald-400/50"
          >
            <option value=",">Comma (,)</option>
            <option value=";">Excel ID/EU (;)</option>
            <option value={'\t'}>Tab (TSV)</option>
          </select>

          <button
            type="button"
            onClick={() => setPrettyNumbers(v => !v)}
            className={`px-2 py-1 rounded border text-[11px] transition-colors ${
              prettyNumbers
                ? 'bg-emerald-400/15 border-emerald-400/30 text-emerald-300'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle readable currency formatting vs raw numbers for spreadsheet formulas"
          >
            {prettyNumbers ? 'Readable ($/%)' : 'Raw Numbers'}
          </button>

          <button
            type="button"
            onClick={() => setIncludeSummary(v => !v)}
            className={`px-2 py-1 rounded border text-[11px] transition-colors ${
              includeSummary
                ? 'bg-sky-400/15 border-sky-400/30 text-sky-300'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
          >
            Summary Row
          </button>
        </div>
      </div>

      {/* Optional 0x Wallet On-Chain Fills Loader */}
      {source === 'wallet' && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={walletInput}
            onChange={e => setWalletInput(e.target.value)}
            placeholder="Paste 0x wallet to load & export real Hyperliquid userFills…"
            className="flex-1 min-w-[240px] px-2.5 py-1.5 rounded bg-white/[0.03] border border-white/[0.08] text-xs text-slate-200 placeholder:text-slate-500 tabular focus:outline-none focus:border-emerald-400/50"
          />
          <button
            type="button"
            onClick={loadWalletFills}
            disabled={loadingFills}
            className="px-3 py-1.5 rounded text-xs font-medium bg-white/[0.06] border border-white/[0.1] text-white hover:bg-white/[0.1] disabled:opacity-50"
          >
            {loadingFills ? 'Loading Fills…' : 'Load On-Chain Fills'}
          </button>
          {fillsError && <span className="text-xs text-rose-400">{fillsError}</span>}
        </div>
      )}

      {/* Interactive Column Chooser */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-slate-500 mr-1">Columns:</span>
        {ALL_COLUMNS.map(col => {
          const active = selectedCols.includes(col.key);
          return (
            <button
              key={col.key}
              type="button"
              onClick={() => toggleColumn(col.key)}
              className={`px-2 py-0.5 rounded transition-colors ${
                active
                  ? 'bg-white/10 text-slate-200'
                  : 'bg-white/[0.02] text-slate-500 hover:text-slate-300'
              }`}
            >
              {col.label}
            </button>
          );
        })}
        {journal.length > 0 && (
          <button
            type="button"
            onClick={onClearJournal}
            className="ml-auto text-rose-400/80 hover:text-rose-300"
          >
            Clear Saved Setups
          </button>
        )}
      </div>

      {/* Summary KPI Strip */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs tabular text-slate-400 px-3 py-2 rounded-lg bg-white/[0.02] border border-white/[0.06]">
        <span>
          Logged Setups: <strong className="text-white">{journal.length}</strong>
        </span>
        <span>
          Win Rate:{' '}
          <strong className="text-emerald-300">
            {summary.winRate !== null ? `${summary.winRate.toFixed(1)}% (${summary.wins}W/${summary.losses}L)` : 'Mark WIN/LOSS below'}
          </strong>
        </span>
        <span>
          Avg R:R: <strong className="text-white">{summary.avgRr.toFixed(2)}R</strong>
        </span>
        <span>
          Total Margin: <strong className="text-white">{usd(summary.totalMargin)}</strong>
        </span>
        <span>
          Net PnL:{' '}
          <strong className={summary.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
            {summary.totalPnl >= 0 ? '+' : ''}{usd(summary.totalPnl)}
          </strong>
        </span>
      </div>

      {/* Interactive Spreadsheet Preview Table */}
      <div className="rounded-lg border border-white/[0.08] bg-[#07090d] overflow-x-auto max-h-64">
        <table className="w-full">
          <thead className="sticky top-0 bg-[#0d1118] z-10">
            <tr className="border-b border-white/[0.08]">
              {activeColumns.map(col => (
                <th key={col.key} className="text-[11px] py-2">
                  {col.label}
                </th>
              ))}
              {source === 'journal' && <th className="text-right text-[11px] py-2">Edit</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={activeColumns.length + (source === 'journal' ? 1 : 0)}
                  className="py-8 text-center text-xs text-slate-500"
                >
                  {source === 'journal'
                    ? 'No setups logged yet. Click "Log Current Setup" above to save your calculated entry, leverage, and margin history.'
                    : 'No trade records match the current filter.'}
                </td>
              </tr>
            ) : (
              rows.slice(0, 60).map(r => (
                <tr key={r.id} className="hover:bg-white/[0.03] text-xs">
                  {activeColumns.map(col => {
                    if (col.key === 'status' && r.rawJournalId) {
                      return (
                        <td key={col.key} className="py-1.5">
                          <select
                            value={r.rawStatus}
                            onChange={e =>
                              onUpdateEntry(r.rawJournalId!, {
                                status: e.target.value as JournalEntry['status'],
                              })
                            }
                            className="px-1.5 py-0.5 rounded bg-[#0d1118] border border-white/[0.1] text-[11px] text-slate-200 focus:outline-none focus:border-emerald-400"
                          >
                            <option value="PLANNED">PLANNED</option>
                            <option value="OPEN">OPEN</option>
                            <option value="WIN">WIN</option>
                            <option value="LOSS">LOSS</option>
                            <option value="CLOSED">CLOSED</option>
                          </select>
                        </td>
                      );
                    }
                    if (col.key === 'pnl' && r.rawJournalId) {
                      return (
                        <td key={col.key} className="py-1.5 tabular">
                          <input
                            type="number"
                            step="any"
                            placeholder={r.pnlNum !== null ? r.pnlNum.toFixed(1) : '0'}
                            value={r.rawRealizedPnl ?? ''}
                            onChange={e =>
                              onUpdateEntry(r.rawJournalId!, {
                                realizedPnlUsd: e.target.value === '' ? null : +e.target.value,
                              })
                            }
                            title="Enter actual realized PnL ($) to track true performance"
                            className="w-20 px-1.5 py-0.5 rounded bg-white/[0.03] border border-white/[0.08] text-[11px] text-slate-100 tabular focus:outline-none focus:border-emerald-400"
                          />
                        </td>
                      );
                    }
                    if (col.key === 'ref' && r.rawJournalId) {
                      return (
                        <td key={col.key} className="py-1.5">
                          <input
                            value={r.rawNote ?? ''}
                            onChange={e => onUpdateEntry(r.rawJournalId!, { note: e.target.value })}
                            placeholder="Add note…"
                            className="w-36 px-1.5 py-0.5 rounded bg-white/[0.03] border border-white/[0.08] text-[11px] text-slate-200 focus:outline-none focus:border-emerald-400"
                          />
                        </td>
                      );
                    }
                    if (col.key === 'ref' && r.txHash && onInspectTx) {
                      return (
                        <td key={col.key} className="py-1.5 tabular">
                          <button
                            type="button"
                            onClick={() => onInspectTx(r.txHash!)}
                            className="text-emerald-400 hover:text-emerald-300 underline decoration-white/20 underline-offset-2"
                          >
                            {short(r.txHash)}
                          </button>
                        </td>
                      );
                    }
                    return (
                      <td
                        key={col.key}
                        className={`py-1.5 tabular ${
                          col.key === 'side'
                            ? r.side.includes('LONG') || r.side.includes('BUY')
                              ? 'text-emerald-400 font-medium'
                              : 'text-rose-400 font-medium'
                            : col.key === 'coin'
                            ? 'font-semibold text-white'
                            : 'text-slate-300'
                        }`}
                      >
                        {formatCell(r, col.key)}
                      </td>
                    );
                  })}
                  {source === 'journal' && r.rawJournalId && (
                    <td className="py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteEntry(r.rawJournalId!)}
                        className="p-1 text-slate-500 hover:text-rose-400"
                        title="Remove entry"
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
