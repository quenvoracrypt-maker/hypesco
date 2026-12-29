import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Code2,
  Copy,
  Database,
  ExternalLink,
  Gavel,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import {
  connectHyperliquidWS,
  fmtPx,
  getBook,
  getHyperEvmLiveStats,
  getPerpDeployAuctionStatus,
  getSpotMarkets,
  getValidatorSummaries,
  HYPEREVM_RPC_URL,
  pc,
  usd,
  type HyperEvmLiveStats,
  type L2BookData,
  type Market,
  type PerpDeployAuctionStatus,
  type SpotMarketRow,
  type ValidatorSummary,
} from '../api';
import { OrderBookVolumeChart } from './OrderBookVolumeChart';
import { ApiExporterPanel } from './ApiExporterPanel';

interface HyperliquidDataHubProps {
  coin: string;
  markets: Market[];
  onPickCoin: (coin: string) => void;
  userEmail?: string | null;
  userVerified?: boolean;
  onSignInGoogle?: () => void;
  authBusy?: boolean;
}

interface BboSnapshot {
  coin: string;
  time: number;
  bidPx: number;
  bidSz: number;
  bidN: number;
  askPx: number;
  askSz: number;
  askN: number;
  spreadAbs: number;
  spreadBps: number;
}

interface ActiveAssetCtxSnapshot {
  coin: string;
  funding: number;
  openInterest: number;
  prevDayPx: number;
  dayNtlVlm: number;
  dayBaseVlm: number;
  premium: number;
  oraclePx: number;
  markPx: number;
  midPx: number;
  impactBid: number;
  impactAsk: number;
  updatedAt: number;
}

const OFFICIAL_SOURCES = [
  {
    name: 'Info API (Read-Only REST)',
    url: 'https://api.hyperliquid.xyz/info',
    method: 'POST',
    desc: 'Data perp, spot, candle, funding, predicted fundings, auction HIP-3, validator, dan posisi dompet publik.',
    sample: '{"type":"spotMetaAndAssetCtxs"}',
  },
  {
    name: 'WebSocket Live Feed (L1)',
    url: 'wss://api.hyperliquid.xyz/ws',
    method: 'WSS',
    desc: 'Stream real-time allMids, l2Book, bbo (Best Bid/Offer), trades, dan activeAssetCtx.',
    sample: '{"method":"subscribe","subscription":{"type":"bbo","coin":"BTC"}}',
  },
  {
    name: 'Explorer RPC (On-Chain)',
    url: 'https://rpc.hyperliquid.xyz/explorer',
    method: 'POST',
    desc: 'Verifikasi publik txDetails dan blockDetails langsung dari Hyperliquid L1.',
    sample: '{"type":"blockDetails","height":1}',
  },
  {
    name: 'HyperEVM Mainnet JSON-RPC',
    url: 'https://rpc.hyperliquid.xyz/evm',
    method: 'RPC · #999',
    desc: 'Endpoint publik baca blok, gas price (HYPE), dan smart contract di jaringan HyperEVM Mainnet.',
    sample: '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}',
  },
  {
    name: 'Stats Leaderboard Feed',
    url: 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard',
    method: 'GET',
    desc: 'Daftar publik performa trader dan whale utama Hyperliquid Mainnet.',
    sample: 'GET https://stats-data.hyperliquid.xyz/Mainnet/leaderboard',
  },
];

export function HyperliquidDataHub({
  coin,
  markets,
  onPickCoin,
  userEmail = null,
  userVerified = false,
  onSignInGoogle,
  authBusy = false,
}: HyperliquidDataHubProps) {
  const [wsCoin, setWsCoin] = useState(coin || 'BTC');
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [bbo, setBbo] = useState<BboSnapshot | null>(null);
  const [l2Book, setL2Book] = useState<L2BookData | null>(null);
  const [l2Loading, setL2Loading] = useState(true);
  const [assetCtx, setAssetCtx] = useState<ActiveAssetCtxSnapshot | null>(null);
  const [bboTickCount, setBboTickCount] = useState(0);

  const [spotRows, setSpotRows] = useState<SpotMarketRow[]>([]);
  const [spotSearch, setSpotSearch] = useState('');
  const [spotSort, setSpotSort] = useState<'volUsd' | 'chgPct' | 'marketCapUsd'>('volUsd');
  const [auction, setAuction] = useState<PerpDeployAuctionStatus | null>(null);
  const [evmStats, setEvmStats] = useState<HyperEvmLiveStats | null>(null);
  const [validators, setValidators] = useState<ValidatorSummary[]>([]);

  const [loading, setLoading] = useState(true);
  const [lastRefresh, setLastRefresh] = useState<number | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'spot' | 'validators' | 'endpoints' | 'api'>('spot');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (coin) setWsCoin(coin);
  }, [coin]);

  const coinOptions = useMemo(() => {
    const top = markets
      .filter(m => !m.coin.includes(':'))
      .sort((a, b) => b.vol - a.vol)
      .slice(0, 40)
      .map(m => m.coin);
    return Array.from(new Set([wsCoin, 'BTC', 'ETH', 'SOL', 'HYPE', ...top]));
  }, [markets, wsCoin]);

  // Real-time WebSocket stream for BBO + l2Book + activeAssetCtx (official public wss://api.hyperliquid.xyz/ws)
  useEffect(() => {
    let active = true;
    setBbo(null);
    setL2Book(null);
    setL2Loading(true);
    setAssetCtx(null);
    setBboTickCount(0);

    // Seed L2 book immediately via public REST Info API so the chart renders right away
    void getBook(wsCoin)
      .then(snapshot => {
        if (!active || !snapshot?.levels) return;
        setL2Book(snapshot);
      })
      .catch(() => {
        // WS stream below will supply live snapshots
      })
      .finally(() => {
        if (active) setL2Loading(false);
      });

    const disconnect = connectHyperliquidWS(
      [
        { type: 'bbo', coin: wsCoin },
        { type: 'l2Book', coin: wsCoin },
        { type: 'activeAssetCtx', coin: wsCoin },
      ],
      (channel, data) => {
        if (channel === 'bbo' && data?.bbo && Array.isArray(data.bbo)) {
          const [bid, ask] = data.bbo;
          const bidPx = +(bid?.px || 0);
          const askPx = +(ask?.px || 0);
          const mid = bidPx > 0 && askPx > 0 ? (bidPx + askPx) / 2 : 0;
          const spreadAbs = bidPx > 0 && askPx > 0 ? Math.max(0, askPx - bidPx) : 0;
          const spreadBps = mid > 0 ? (spreadAbs / mid) * 10000 : 0;
          setBbo({
            coin: data.coin || wsCoin,
            time: Number(data.time || Date.now()),
            bidPx,
            bidSz: +(bid?.sz || 0),
            bidN: Number(bid?.n || 0),
            askPx,
            askSz: +(ask?.sz || 0),
            askN: Number(ask?.n || 0),
            spreadAbs,
            spreadBps,
          });
          setBboTickCount(c => c + 1);
        } else if (channel === 'l2Book' && data?.levels && Array.isArray(data.levels)) {
          setL2Book(data as L2BookData);
          setL2Loading(false);
        } else if (channel === 'activeAssetCtx' && data?.ctx) {
          const ctx = data.ctx;
          setAssetCtx({
            coin: data.coin || wsCoin,
            funding: +(ctx.funding || 0),
            openInterest: +(ctx.openInterest || 0),
            prevDayPx: +(ctx.prevDayPx || 0),
            dayNtlVlm: +(ctx.dayNtlVlm || 0),
            dayBaseVlm: +(ctx.dayBaseVlm || 0),
            premium: +(ctx.premium || 0),
            oraclePx: +(ctx.oraclePx || 0),
            markPx: +(ctx.markPx || 0),
            midPx: +(ctx.midPx || 0),
            impactBid: +(ctx.impactPxs?.[0] || 0),
            impactAsk: +(ctx.impactPxs?.[1] || 0),
            updatedAt: Date.now(),
          });
        }
      },
      setWsStatus
    );

    return () => {
      active = false;
      disconnect();
    };
  }, [wsCoin]);

  const loadAllPublicSources = useCallback(async () => {
    setLoading(true);
    try {
      const [spotRes, auctionRes, evmRes, valRes] = await Promise.allSettled([
        getSpotMarkets(),
        getPerpDeployAuctionStatus(),
        getHyperEvmLiveStats(),
        getValidatorSummaries(),
      ]);

      if (spotRes.status === 'fulfilled') setSpotRows(spotRes.value);
      if (auctionRes.status === 'fulfilled') setAuction(auctionRes.value);
      if (evmRes.status === 'fulfilled') setEvmStats(evmRes.value);
      if (valRes.status === 'fulfilled') {
        const sorted = [...valRes.value].sort((a, b) => Number(b.stake || 0) - Number(a.stake || 0));
        setValidators(sorted);
      }
      setLastRefresh(Date.now());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAllPublicSources();
    const id = window.setInterval(() => {
      void loadAllPublicSources();
    }, 25000);
    return () => clearInterval(id);
  }, [loadAllPublicSources]);

  const filteredSpot = useMemo(() => {
    const q = spotSearch.trim().toLowerCase();
    return spotRows
      .filter(r => {
        if (!q) return true;
        return (
          r.pair.toLowerCase().includes(q) ||
          r.base.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        spotSort === 'chgPct'
          ? Math.abs(b.chgPct) - Math.abs(a.chgPct)
          : b[spotSort] - a[spotSort]
      )
      .slice(0, 80);
  }, [spotRows, spotSearch, spotSort]);

  const totalValidatorStake = useMemo(
    () => validators.reduce((acc, v) => acc + Number(v.stake || 0), 0),
    [validators]
  );

  const activeValidatorsCount = useMemo(
    () => validators.filter(v => !v.isJailed).length,
    [validators]
  );

  const copyText = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    });
  };

  const fundingAprPct = assetCtx ? assetCtx.funding * 24 * 365 * 100 : null;
  const auctionActive = Boolean(auction && auction.endGas === null);

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.08] bg-[#080b12] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-400/15 border border-emerald-400/35 flex items-center justify-center text-emerald-400 shrink-0">
              <Database size={16} />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-white tracking-tight flex flex-wrap items-center gap-2">
                <span>Hyperliquid Official Public Data Hub</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/35">
                  READ-ONLY · RESMI
                </span>
              </h1>
              <p className="text-[11px] text-slate-400">
                Seluruh sumber publik resmi Hyperliquid (Spot, L1 BBO, AssetCtx, HIP-3 Auction, Validators &amp; HyperEVM #999) dirakit real-time tanpa private key.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {lastRefresh && (
              <span className="text-[10px] font-mono text-slate-400">
                Sync {new Date(lastRefresh).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadAllPublicSources()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/45 disabled:opacity-50 transition-colors"
            >
              {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              <span>Refresh Semua Source</span>
            </button>
          </div>
        </div>

        {/* 4 Official Hosts Status Strip */}
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400 font-medium">L1 WebSocket (BBO/Ctx)</span>
              <span
                className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                  wsStatus === 'live'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-amber-400/20 text-amber-200'
                }`}
              >
                {wsStatus.toUpperCase()}
              </span>
            </div>
            <div className="text-sm font-bold text-white tabular-nums">
              {bboTickCount.toLocaleString('en-US')} <span className="text-[11px] font-normal text-slate-400">tick {wsCoin}</span>
            </div>
            <div className="text-[10px] font-mono text-slate-500 truncate">wss://api.hyperliquid.xyz/ws</div>
          </div>

          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400 font-medium">Spot Markets (Info API)</span>
              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">
                AKTIF
              </span>
            </div>
            <div className="text-sm font-bold text-white tabular-nums">
              {spotRows.length} <span className="text-[11px] font-normal text-slate-400">pair spot</span>
            </div>
            <div className="text-[10px] font-mono text-slate-500 truncate">spotMetaAndAssetCtxs</div>
          </div>

          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400 font-medium">HyperEVM Mainnet (#999)</span>
              <span
                className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                  evmStats?.ok
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-rose-500/20 text-rose-200'
                }`}
              >
                {evmStats?.ok ? `${evmStats.latencyMs}ms` : 'SYNC'}
              </span>
            </div>
            <div className="text-sm font-bold text-white tabular-nums">
              {evmStats?.ok ? `#${evmStats.blockNumber.toLocaleString('en-US')}` : '—'}
              {evmStats?.ok && (
                <span className="text-[11px] font-normal text-emerald-300 ml-1.5">
                  {evmStats.gasPriceGwei.toFixed(3)} Gwei
                </span>
              )}
            </div>
            <div className="text-[10px] font-mono text-slate-500 truncate">{HYPEREVM_RPC_URL}</div>
          </div>

          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400 font-medium">Validators &amp; HIP-3</span>
              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-200">
                {activeValidatorsCount}/{validators.length}
              </span>
            </div>
            <div className="text-sm font-bold text-white tabular-nums">
              {totalValidatorStake > 0 ? `${(totalValidatorStake / 1e6).toFixed(2)}M` : '—'}{' '}
              <span className="text-[11px] font-normal text-slate-400">HYPE stake</span>
            </div>
            <div className="text-[10px] font-mono text-slate-500 truncate">
              {auctionActive ? 'Auction HIP-3: BERJALAN' : 'validatorSummaries + Auction'}
            </div>
          </div>
        </div>
      </div>

      {/* Live WebSocket Micro-Feed: bbo + activeAssetCtx + HIP-3 Dutch Auction */}
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-xl border border-white/[0.08] bg-[#0b0f17] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap size={15} className="text-amber-300" />
              <h2 className="text-xs sm:text-sm font-bold text-white">
                Live WebSocket Micro-Feed: <code className="text-emerald-300">bbo</code> &amp;{' '}
                <code className="text-sky-300">activeAssetCtx</code>
              </h2>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <select
                value={wsCoin}
                onChange={e => setWsCoin(e.target.value)}
                className="px-2.5 py-1 rounded-lg bg-[#080b12] border border-white/[0.1] text-white font-semibold focus:outline-none focus:border-emerald-400/50"
              >
                {coinOptions.map(c => (
                  <option key={c} value={c} className="bg-[#0b0f17]">
                    {c}-PERP
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onPickCoin(wsCoin)}
                className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 font-medium"
              >
                Buka Chart
              </button>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3 text-xs tabular-nums">
            {/* BBO Top of Book */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-300">
                  Best Bid / Best Offer (bbo)
                </span>
                <span className="text-[10px] font-mono text-slate-500">
                  {bbo ? `Spread ${bbo.spreadBps.toFixed(2)} bps` : 'Menunggu tick...'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-emerald-500/[0.07] border border-emerald-400/25 p-2">
                  <div className="text-[10px] text-emerald-300">Best Bid (Beli)</div>
                  <div className="text-sm font-bold text-white mt-0.5">
                    {bbo ? `$${fmtPx(bbo.bidPx)}` : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {bbo ? `${bbo.bidSz.toFixed(4)} (${bbo.bidN} order)` : '—'}
                  </div>
                </div>
                <div className="rounded-lg bg-rose-500/[0.07] border border-rose-400/25 p-2">
                  <div className="text-[10px] text-rose-300">Best Ask (Jual)</div>
                  <div className="text-sm font-bold text-white mt-0.5">
                    {bbo ? `$${fmtPx(bbo.askPx)}` : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {bbo ? `${bbo.askSz.toFixed(4)} (${bbo.askN} order)` : '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Active Asset Context */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-300">
                  Konteks Aset Live (activeAssetCtx)
                </span>
                <span className="text-[10px] font-mono text-slate-500">
                  {assetCtx ? new Date(assetCtx.updatedAt).toLocaleTimeString('id-ID') : 'Menunggu...'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-400">Mark Px</span>
                  <strong className="text-white">{assetCtx ? `$${fmtPx(assetCtx.markPx)}` : '—'}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Oracle Px</span>
                  <strong className="text-white">{assetCtx ? `$${fmtPx(assetCtx.oraclePx)}` : '—'}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Funding APR</span>
                  <strong
                    className={
                      fundingAprPct !== null
                        ? fundingAprPct > 20
                          ? 'text-amber-300'
                          : fundingAprPct < 0
                          ? 'text-sky-300'
                          : 'text-emerald-300'
                        : 'text-slate-400'
                    }
                  >
                    {fundingAprPct !== null ? `${fundingAprPct >= 0 ? '+' : ''}${fundingAprPct.toFixed(1)}%` : '—'}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Premium</span>
                  <strong className="text-slate-200">
                    {assetCtx ? `${(assetCtx.premium * 100).toFixed(3)}%` : '—'}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Open Int.</span>
                  <strong className="text-slate-200">
                    {assetCtx ? `${assetCtx.openInterest.toLocaleString('en-US', { maximumFractionDigits: 1 })} ${wsCoin}` : '—'}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Vol 24j</span>
                  <strong className="text-slate-200">
                    {assetCtx ? usd(assetCtx.dayNtlVlm) : '—'}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* HIP-3 Perp Deploy Dutch Auction Card */}
        <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-4 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gavel size={15} className="text-sky-400" />
                <h2 className="text-xs sm:text-sm font-bold text-white">
                  HIP-3 Deploy Auction
                </h2>
              </div>
              <span
                className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                  auctionActive
                    ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                    : 'bg-white/[0.05] border-white/[0.1] text-slate-300'
                }`}
              >
                {auction ? (auctionActive ? 'BERJALAN' : 'SELESAI') : 'MEMUAT'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Status lelang biaya gas (Dutch auction) untuk mendaftarkan market Perpetual baru secara permissionless di Hyperliquid L1.
            </p>
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-3 space-y-1.5 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-400">Mulai Lelang</span>
              <span className="text-white font-medium">
                {auction
                  ? new Date(auction.startTimeSeconds * 1000).toLocaleString('id-ID', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Durasi</span>
              <span className="text-slate-200">
                {auction ? `${Math.round(auction.durationSeconds / 3600)} jam` : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Gas Awal</span>
              <span className="text-slate-200">{auction ? `${auction.startGas} HYPE` : '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Gas Saat Ini</span>
              <span className="text-emerald-300 font-bold">
                {auction ? `${auction.currentGas} HYPE` : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Gas Akhir</span>
              <span className="text-slate-300">
                {auction ? (auction.endGas ? `${auction.endGas} HYPE` : 'Masih aktif') : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Recharts Order Book L2 Volume Distribution & Cumulative Depth */}
      <OrderBookVolumeChart coin={wsCoin} book={l2Book} loading={l2Loading} />

      {/* Sub-Tabs: Spot Markets | Validators | Katalog Endpoint Resmi */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#080b12] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                ['spot', `Spot Markets (${spotRows.length})`, Globe],
                ['validators', `Validators L1 (${validators.length})`, ShieldCheck],
                ['api', 'API & Ekspor SDK', Code2],
                ['endpoints', `Katalog Source Resmi (${OFFICIAL_SOURCES.length})`, Server],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveSubTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium border transition-colors ${
                  activeSubTab === id
                    ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200 font-semibold'
                    : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                }`}
              >
                <Icon size={13} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="p-4">
          {activeSubTab === 'spot' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={spotSearch}
                    onChange={e => setSpotSearch(e.target.value)}
                    placeholder="Cari token spot (HYPE, PURR, USDC...)"
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#080b12] border border-white/[0.09] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
                  />
                </div>
                <div className="flex items-center gap-1 text-[11px]">
                  {(
                    [
                      ['volUsd', 'Volume 24j'],
                      ['marketCapUsd', 'Market Cap'],
                      ['chgPct', 'Perubahan 24j'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSpotSort(id)}
                      className={`px-2.5 py-1 rounded-md border transition-colors ${
                        spotSort === id
                          ? 'bg-sky-500/20 border-sky-400/45 text-sky-200 font-semibold'
                          : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-white/[0.07]">
                <table className="w-full text-left border-collapse text-xs tabular-nums">
                  <thead>
                    <tr className="bg-[#080b12] text-[10px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                      <th className="py-2.5 px-3">Pair Spot</th>
                      <th className="py-2.5 px-3 text-right">Harga Mark/Mid</th>
                      <th className="py-2.5 px-3 text-right">24j</th>
                      <th className="py-2.5 px-3 text-right">Volume 24j</th>
                      <th className="py-2.5 px-3 text-right">Est. Market Cap</th>
                      <th className="py-2.5 px-3 text-right">Circ. Supply</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredSpot.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-400">
                          {loading ? 'Memuat data Spot live dari Hyperliquid...' : 'Tidak ada pair spot yang cocok.'}
                        </td>
                      </tr>
                    ) : (
                      filteredSpot.map(row => (
                        <tr key={`${row.index}-${row.pair}`} className="hover:bg-white/[0.03] transition-colors">
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-white">{row.pair}</span>
                              {row.isCanonical && (
                                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                                  CANONICAL
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right text-white font-medium">
                            ${fmtPx(row.px)}
                          </td>
                          <td className={`py-2 px-3 text-right font-medium ${pc(row.chgPct)}`}>
                            {row.chgPct >= 0 ? '+' : ''}
                            {row.chgPct.toFixed(2)}%
                          </td>
                          <td className="py-2 px-3 text-right text-slate-200">
                            {usd(row.volUsd)}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-300">
                            {row.marketCapUsd > 0 ? usd(row.marketCapUsd) : '—'}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-400">
                            {row.circulatingSupply > 0
                              ? row.circulatingSupply.toLocaleString('en-US', { maximumFractionDigits: 0 })
                              : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSubTab === 'validators' && (
            <div className="overflow-x-auto rounded-lg border border-white/[0.07]">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="bg-[#080b12] text-[10px] uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Validator</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Total Stake</th>
                    <th className="py-2.5 px-3 text-right">Komisi</th>
                    <th className="py-2.5 px-3 text-right">Blok Terbaru</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {validators.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        {loading ? 'Memuat daftar validator L1...' : 'Belum ada data validator.'}
                      </td>
                    </tr>
                  ) : (
                    validators.map((v, idx) => (
                      <tr key={v.validator} className="hover:bg-white/[0.03] transition-colors">
                        <td className="py-2 px-3 text-slate-500 font-mono">{idx + 1}</td>
                        <td className="py-2 px-3">
                          <div className="font-bold text-white">{v.name || 'Validator'}</div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {v.validator.slice(0, 10)}…{v.validator.slice(-6)}
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                              v.isJailed
                                ? 'bg-rose-500/20 border-rose-400/40 text-rose-300'
                                : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                            }`}
                          >
                            {v.isJailed ? 'JAILED' : 'AKTIF'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-white font-medium">
                          {Number(v.stake || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} HYPE
                        </td>
                        <td className="py-2 px-3 text-right text-slate-300">
                          {(Number(v.commission || 0) * 100).toFixed(2)}%
                        </td>
                        <td className="py-2 px-3 text-right text-slate-300">
                          {Number(v.nRecentBlocks || 0).toLocaleString('en-US')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeSubTab === 'api' && (
            <ApiExporterPanel
              defaultCoin={wsCoin}
              userEmail={userEmail}
              userVerified={userVerified}
              onSignInGoogle={onSignInGoogle}
              authBusy={authBusy}
            />
          )}

          {activeSubTab === 'endpoints' && (
            <div className="space-y-3">
              <div className="rounded-lg border border-sky-400/20 bg-sky-500/[0.04] px-3.5 py-2.5 text-[11px] text-slate-300 leading-relaxed flex items-start gap-2">
                <Activity size={14} className="text-sky-300 shrink-0 mt-0.5" />
                <span>
                  Seluruh endpoint di bawah adalah <strong>source publik resmi Hyperliquid (read-only, tanpa API key)</strong> yang langsung dipakai secara live oleh HyperScope. Untuk feed <strong>L4 (`l4Book`)</strong> &amp; <strong>L2 100-level</strong>, jalankan server Rust resmi <code className="text-emerald-300">hyperliquid-dex/order_book_server</code> bersama <code className="text-emerald-300">hl-node</code> di VPS pribadimu.
                </span>
              </div>

              <div className="grid md:grid-cols-2 gap-3">
                {OFFICIAL_SOURCES.map(src => (
                  <div
                    key={src.url}
                    className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-white">{src.name}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                          {src.desc}
                        </div>
                      </div>
                      <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/35 shrink-0">
                        {src.method}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded bg-[#05070c] border border-white/[0.07] px-2.5 py-1.5">
                      <code className="text-[10px] text-sky-300 truncate">{src.url}</code>
                      <button
                        type="button"
                        onClick={() => copyText(src.url, src.url)}
                        className="text-slate-400 hover:text-white shrink-0"
                        title="Salin URL"
                      >
                        {copiedId === src.url ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded bg-[#05070c] border border-white/[0.06] px-2.5 py-1.5">
                      <code className="text-[10px] text-slate-300 truncate">{src.sample}</code>
                      <button
                        type="button"
                        onClick={() => copyText(src.sample, src.sample)}
                        className="text-slate-400 hover:text-white shrink-0"
                        title="Salin payload"
                      >
                        {copiedId === src.sample ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px]">
                <a
                  href="https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                >
                  <span>Dokumentasi API Resmi Hyperliquid</span>
                  <ExternalLink size={11} />
                </a>
                <a
                  href="https://github.com/hyperliquid-dex/order_book_server"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                >
                  <span>GitHub: order_book_server (Rust L2/L4)</span>
                  <ExternalLink size={11} />
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
