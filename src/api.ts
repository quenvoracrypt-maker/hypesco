import { sanitizeUrlSegment } from './securityGuard';

const INFO = 'https://api.hyperliquid.xyz/info';
const EXPLORER_RPC = 'https://rpc.hyperliquid.xyz/explorer';
const WS_URL = 'wss://api.hyperliquid.xyz/ws';
const LEADERBOARD = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard';
export const HYPERLIQUID_TRADE_BASE = 'https://app.hyperliquid.xyz/trade';
export const HYPERLIQUID_EXPLORER_BASE = 'https://app.hyperliquid.xyz/explorer';

export function tradeUrl(coin: string): string {
  const clean = sanitizeUrlSegment(coin, 32);
  return clean ? `${HYPERLIQUID_TRADE_BASE}/${encodeURIComponent(clean)}` : HYPERLIQUID_TRADE_BASE;
}

export function explorerTxUrl(hash: string): string {
  const clean = /^0x[a-fA-F0-9]{64}$/.test(hash.trim()) ? hash.trim() : '';
  return clean ? `${HYPERLIQUID_EXPLORER_BASE}/tx/${clean}` : HYPERLIQUID_EXPLORER_BASE;
}

export function explorerAddressUrl(address: string): string {
  const clean = /^0x[a-fA-F0-9]{40}$/.test(address.trim()) ? address.trim() : '';
  return clean ? `${HYPERLIQUID_EXPLORER_BASE}/address/${clean}` : HYPERLIQUID_EXPLORER_BASE;
}

export async function info<T = unknown>(body: object): Promise<T> {
  const r = await fetch(INFO, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Hyperliquid API ${r.status}`);
  return r.json() as Promise<T>;
}

export async function explorerRpc<T = unknown>(body: object): Promise<T> {
  const r = await fetch(EXPLORER_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Hyperliquid Explorer RPC ${r.status}`);
  return r.json() as Promise<T>;
}

export interface PerpDex {
  name: string; // '' for Core Perps, 'xyz' / 'para' / 'io' / 'mkts' etc.
  fullName: string;
  deployer: string | null;
  assetCount: number;
}

export interface Market {
  coin: string;
  displayCoin: string;
  dex: string;
  dexLabel: string;
  px: number;
  oraclePx: number;
  midPx: number;
  prevPx: number;
  chg: number;
  vol: number;
  oi: number;
  turnover: number;
  funding: number; // hourly %
  fundingApr: number; // annualized %
  premium: number; // mark vs oracle %
  impactSpreadBps: number | null;
  maxLev: number;
  onlyIsolated: boolean;
  impactBid: number | null;
  impactAsk: number | null;
  assetIndex: number;
  isNew?: boolean;
}

export interface BookLevel {
  px: string;
  sz: string;
  n: number;
}

export interface L2BookData {
  coin: string;
  time: number;
  levels: [BookLevel[], BookLevel[]];
}

export interface TradeItem {
  coin: string;
  side: 'B' | 'A';
  px: string;
  sz: string;
  time: number;
  tid: number;
  hash?: string;
  users?: [string, string];
}

export interface CandleItem {
  t: number;
  T: number;
  s: string;
  i: string;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
  n: number;
}

export interface FundingHistoryItem {
  coin: string;
  fundingRate: string;
  premium: string;
  time: number;
}

export interface PredictedFundingRow {
  coin: string;
  hlRate: number | null;
  binRate: number | null;
  bybitRate: number | null;
  hlApr: number | null;
  binApr: number | null;
  bybitApr: number | null;
  bestSpreadApr: number;
  nextFundingTime: number | null;
}

export interface ClearinghousePosition {
  coin: string;
  szi: string;
  entryPx: string;
  positionValue: string;
  unrealizedPnl: string;
  returnOnEquity: string;
  liquidationPx: string | null;
  marginUsed: string;
  leverage: { type: string; value: number };
}

export interface DexWalletState {
  dex: string;
  dexLabel: string;
  accountValue: number;
  totalNtlPos: number;
  totalMarginUsed: number;
  withdrawable: number;
  positions: ClearinghousePosition[];
}

export async function getPerpDexs(): Promise<PerpDex[]> {
  const raw = await info<Array<null | {
    name: string;
    fullName?: string;
    deployer?: string;
    assetToStreamingOiCap?: Array<[string, string]>;
  }>>({ type: 'perpDexs' });

  const list: PerpDex[] = [
    {
      name: '',
      fullName: 'Core Perps',
      deployer: null,
      assetCount: 0,
    },
  ];

  for (const item of raw) {
    if (!item || !item.name) continue;
    const count = item.assetToStreamingOiCap?.length ?? 0;
    list.push({
      name: item.name,
      fullName: item.fullName || item.name.toUpperCase(),
      deployer: item.deployer ?? null,
      assetCount: count,
    });
  }
  return list;
}

export async function getDexMarkets(dex = '', dexLabel = 'Core'): Promise<Market[]> {
  const payload = dex ? { type: 'metaAndAssetCtxs', dex } : { type: 'metaAndAssetCtxs' };
  const [meta, ctxs] = await info<[{ universe: any[] }, any[]]>(payload);

  const out: Market[] = [];
  const universe = meta?.universe || [];

  for (let i = 0; i < universe.length; i++) {
    const u = universe[i];
    if (!u || u.isDelisted) continue;

    const c = ctxs[i] || {};
    const px = +(c.markPx || 0);
    const oraclePx = +(c.oraclePx || px);
    const midPx = +(c.midPx || px);
    const prevPx = +(c.prevDayPx || 0);
    const vol = +(c.dayNtlVlm || 0);
    const oi = +(c.openInterest || 0) * px;
    const funding = +(c.funding || 0) * 100;
    const rawPremium =
      c.premium !== undefined && c.premium !== null
        ? +c.premium * 100
        : oraclePx > 0
        ? ((px - oraclePx) / oraclePx) * 100
        : 0;

    const impactBid = c.impactPxs?.[0] ? +c.impactPxs[0] : null;
    const impactAsk = c.impactPxs?.[1] ? +c.impactPxs[1] : null;
    const impactSpreadBps =
      impactBid && impactAsk && midPx > 0 ? ((impactAsk - impactBid) / midPx) * 10000 : null;

    const coinName: string = u.name;
    const displayCoin = coinName.includes(':') ? coinName.split(':')[1] : coinName;

    out.push({
      coin: coinName,
      displayCoin,
      dex,
      dexLabel: dex ? dexLabel : 'Core',
      px,
      oraclePx,
      midPx,
      prevPx,
      chg: prevPx > 0 ? ((px - prevPx) / prevPx) * 100 : 0,
      vol,
      oi,
      turnover: oi > 0 ? vol / oi : 0,
      funding,
      fundingApr: funding * 24 * 365,
      premium: rawPremium,
      impactSpreadBps,
      maxLev: +(u.maxLeverage || 1),
      onlyIsolated: Boolean(u.onlyIsolated),
      impactBid,
      impactAsk,
      assetIndex: i,
    });
  }

  return out;
}

export async function getAllPerpMarkets(dexList: PerpDex[]): Promise<Market[]> {
  const results = await Promise.allSettled(
    dexList.map(d => getDexMarkets(d.name, d.name ? d.fullName : 'Core'))
  );
  const all: Market[] = [];
  for (const res of results) {
    if (res.status === 'fulfilled') all.push(...res.value);
  }
  return all;
}

export async function syncHyperliquidMirror(): Promise<{
  dexs: PerpDex[];
  markets: Market[];
}> {
  const allDexs = await getPerpDexs();
  const markets = await getAllPerpMarkets(allDexs);
  const activeSet = new Set(markets.map(m => m.dex));
  const dexs = allDexs.filter(d => d.name === '' || activeSet.has(d.name));
  return { dexs, markets };
}

export async function detectRecentOnChainListings(
  markets: Market[],
  maxAgeDays = 7
): Promise<string[]> {
  // Check the tail-most assets (highest assetIndex) per DEX where Hyperliquid appends new listings
  const byDex = new Map<string, Market[]>();
  for (const m of markets) {
    const arr = byDex.get(m.dex) || [];
    arr.push(m);
    byDex.set(m.dex, arr);
  }

  const tailCoins: string[] = [];
  for (const [, list] of byDex) {
    const sorted = [...list].sort((a, b) => b.assetIndex - a.assetIndex);
    for (const item of sorted.slice(0, 6)) {
      tailCoins.push(item.coin);
    }
  }

  const now = Date.now();
  const startTime = now - 1000 * 60 * 60 * 24 * 30;
  const results = await Promise.allSettled(
    tailCoins.map(async coin => {
      const bars = await info<CandleItem[]>({
        type: 'candleSnapshot',
        req: { coin, interval: '1d', startTime, endTime: now },
      });
      if (Array.isArray(bars) && bars.length > 0 && bars.length <= maxAgeDays) {
        return coin;
      }
      return null;
    })
  );

  const recent: string[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value) recent.push(r.value);
  }
  return recent;
}

export const getBook = (coin: string, nSigFigs?: number) =>
  info<L2BookData>(nSigFigs ? { type: 'l2Book', coin, nSigFigs } : { type: 'l2Book', coin });

export const getRecentTrades = (coin: string) => info<TradeItem[]>({ type: 'recentTrades', coin });

export const getCandles = (coin: string, interval: string, days = 14) =>
  info<CandleItem[]>({
    type: 'candleSnapshot',
    req: {
      coin,
      interval,
      startTime: Date.now() - 1000 * 60 * 60 * 24 * days,
      endTime: Date.now(),
    },
  });

export const getCandlesRange = (
  coin: string,
  interval: string,
  startTime: number,
  endTime: number
) =>
  info<CandleItem[]>({
    type: 'candleSnapshot',
    req: {
      coin,
      interval,
      startTime,
      endTime,
    },
  });

export const getFundingHistory = (coin: string, days = 7) =>
  info<FundingHistoryItem[]>({
    type: 'fundingHistory',
    coin,
    startTime: Date.now() - 1000 * 60 * 60 * 24 * days,
    endTime: Date.now(),
  });

export async function getPredictedFundings(): Promise<PredictedFundingRow[]> {
  const raw = await info<
    Array<
      [
        string,
        Array<[string, { fundingRate: string; nextFundingTime: number; fundingIntervalHours?: number } | null]>
      ]
    >
  >({
    type: 'predictedFundings',
  });

  const rows: PredictedFundingRow[] = [];
  for (const [coin, venues] of raw || []) {
    const map = new Map<string, { rate: number; interval: number; next: number }>();
    for (const [vName, detail] of venues) {
      if (!detail) continue;
      map.set(vName, {
        rate: +detail.fundingRate * 100,
        interval: detail.fundingIntervalHours || (vName === 'HlPerp' ? 1 : 8),
        next: detail.nextFundingTime,
      });
    }
    const hl = map.get('HlPerp');
    const bin = map.get('BinPerp');
    const bybit = map.get('BybitPerp');
    if (!hl) continue;

    const toApr = (entry?: { rate: number; interval: number }) =>
      entry ? entry.rate * (24 / entry.interval) * 365 : null;

    const hlApr = toApr(hl);
    const binApr = toApr(bin);
    const bybitApr = toApr(bybit);

    const spreads = [binApr, bybitApr]
      .filter((v): v is number => v !== null && hlApr !== null)
      .map(v => Math.abs((hlApr as number) - v));

    rows.push({
      coin,
      hlRate: hl.rate,
      binRate: bin?.rate ?? null,
      bybitRate: bybit?.rate ?? null,
      hlApr,
      binApr,
      bybitApr,
      bestSpreadApr: spreads.length ? Math.max(...spreads) : 0,
      nextFundingTime: hl.next,
    });
  }
  return rows.sort((a, b) => b.bestSpreadApr - a.bestSpreadApr);
}

export const getWallet = (user: string, dex = '') =>
  info<any>(dex ? { type: 'clearinghouseState', user, dex } : { type: 'clearinghouseState', user });

export async function getAllDexWallets(user: string, dexList: PerpDex[]): Promise<DexWalletState[]> {
  const targets = dexList.length ? dexList : [{ name: '', fullName: 'Core Perps', deployer: null, assetCount: 0 }];
  const res = await Promise.allSettled(
    targets.map(async d => {
      const st = await getWallet(user, d.name);
      const ms = st?.marginSummary || {};
      const positions: ClearinghousePosition[] = (st?.assetPositions || [])
        .map((ap: any) => ap.position)
        .filter((p: any) => p && +p.szi !== 0);

      return {
        dex: d.name,
        dexLabel: d.name ? d.fullName : 'Core Perps',
        accountValue: +(ms.accountValue || 0),
        totalNtlPos: +(ms.totalNtlPos || 0),
        totalMarginUsed: +(ms.totalMarginUsed || 0),
        withdrawable: +(st?.withdrawable || 0),
        positions,
      };
    })
  );

  return res
    .filter((r): r is PromiseFulfilledResult<DexWalletState> => r.status === 'fulfilled')
    .map(r => r.value)
    .filter(w => w.accountValue > 0 || w.positions.length > 0 || w.dex === '');
}

export const getFills = (user: string) => info<any[]>({ type: 'userFills', user });

export async function getLeaderboard() {
  const r = await fetch(LEADERBOARD);
  if (!r.ok) throw new Error('Leaderboard ' + r.status);
  return (await r.json()).leaderboardRows as any[];
}

export interface WhaleCoinConcentration {
  coin: string;
  longUsd: number;
  shortUsd: number;
  totalUsd: number;
  netUsd: number;
  sharePct: number;
  whaleCount: number;
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
}

export interface WhalePositionHighlight {
  address: string;
  displayName: string | null;
  coin: string;
  side: 'LONG' | 'SHORT';
  notionalUsd: number;
  roePct: number;
  leverage: number;
}

export interface WhaleConcentrationSummary {
  sampledWhales: number;
  activeWhalesWithPositions: number;
  totalWhaleEquityUsd: number;
  totalNotionalUsd: number;
  longNotionalUsd: number;
  shortNotionalUsd: number;
  longPct: number;
  shortPct: number;
  top3ConcentrationPct: number;
  coins: WhaleCoinConcentration[];
  byCoin: Record<string, WhaleCoinConcentration>;
  topPositions: WhalePositionHighlight[];
  updatedAt: number;
}

let whaleCache: { data: WhaleConcentrationSummary; ts: number } | null = null;
let whaleInFlight: Promise<WhaleConcentrationSummary> | null = null;

export async function getWhaleConcentrationSummary(
  dexList: PerpDex[],
  forceRefresh = false
): Promise<WhaleConcentrationSummary> {
  const now = Date.now();
  if (!forceRefresh && whaleCache && now - whaleCache.ts < 90000) {
    return whaleCache.data;
  }
  if (whaleInFlight && !forceRefresh) {
    return whaleInFlight;
  }

  const run = async (): Promise<WhaleConcentrationSummary> => {
    const rows = await getLeaderboard();
    // Pick top 12 active high-equity whales from the Hyperliquid Mainnet leaderboard
    const topWhales = [...(rows || [])]
      .filter(r => r?.ethAddress && +r.accountValue >= 250000)
      .sort((a, b) => +b.accountValue - +a.accountValue)
      .slice(0, 12);

    const targets = dexList.length
      ? dexList
      : [{ name: '', fullName: 'Core Perps', deployer: null, assetCount: 0 }];

    const walletResults = await Promise.allSettled(
      topWhales.map(async w => {
        const wallets = await getAllDexWallets(w.ethAddress, targets);
        return {
          address: String(w.ethAddress),
          displayName: w.displayName ? String(w.displayName) : null,
          accountValue: +w.accountValue || 0,
          wallets,
        };
      })
    );

    let totalWhaleEquityUsd = 0;
    let totalNotionalUsd = 0;
    let longNotionalUsd = 0;
    let shortNotionalUsd = 0;
    let activeWhalesWithPositions = 0;

    const coinMap = new Map<
      string,
      { longUsd: number; shortUsd: number; traders: Set<string> }
    >();
    const topPositions: WhalePositionHighlight[] = [];

    for (const res of walletResults) {
      if (res.status !== 'fulfilled') continue;
      const w = res.value;
      const eq = w.wallets.reduce((s, d) => s + d.accountValue, 0) || w.accountValue;
      totalWhaleEquityUsd += eq;

      let hasPos = false;
      for (const dexWallet of w.wallets) {
        for (const p of dexWallet.positions) {
          const szi = +p.szi;
          const absVal = Math.abs(+p.positionValue || 0);
          if (!szi || absVal <= 0) continue;
          hasPos = true;

          const side: 'LONG' | 'SHORT' = szi > 0 ? 'LONG' : 'SHORT';
          totalNotionalUsd += absVal;
          if (side === 'LONG') longNotionalUsd += absVal;
          else shortNotionalUsd += absVal;

          const entry = coinMap.get(p.coin) || {
            longUsd: 0,
            shortUsd: 0,
            traders: new Set<string>(),
          };
          if (side === 'LONG') entry.longUsd += absVal;
          else entry.shortUsd += absVal;
          entry.traders.add(w.address.toLowerCase());
          coinMap.set(p.coin, entry);

          topPositions.push({
            address: w.address,
            displayName: w.displayName,
            coin: p.coin,
            side,
            notionalUsd: absVal,
            roePct: (+p.returnOnEquity || 0) * 100,
            leverage: +(p.leverage?.value || 1),
          });
        }
      }
      if (hasPos) activeWhalesWithPositions++;
    }

    const coins: WhaleCoinConcentration[] = Array.from(coinMap.entries())
      .map(([coin, agg]) => {
        const totalUsd = agg.longUsd + agg.shortUsd;
        const netUsd = agg.longUsd - agg.shortUsd;
        const sharePct = totalNotionalUsd > 0 ? (totalUsd / totalNotionalUsd) * 100 : 0;
        const skew = totalUsd > 0 ? netUsd / totalUsd : 0;
        const bias: WhaleCoinConcentration['bias'] =
          skew >= 0.15 ? 'LONG' : skew <= -0.15 ? 'SHORT' : 'NEUTRAL';
        return {
          coin,
          longUsd: agg.longUsd,
          shortUsd: agg.shortUsd,
          totalUsd,
          netUsd,
          sharePct,
          whaleCount: agg.traders.size,
          bias,
        };
      })
      .sort((a, b) => b.totalUsd - a.totalUsd);

    const byCoin: Record<string, WhaleCoinConcentration> = {};
    for (const c of coins) byCoin[c.coin] = c;

    topPositions.sort((a, b) => b.notionalUsd - a.notionalUsd);

    const top3Usd = coins.slice(0, 3).reduce((s, c) => s + c.totalUsd, 0);
    const top3ConcentrationPct = totalNotionalUsd > 0 ? (top3Usd / totalNotionalUsd) * 100 : 0;
    const longPct = totalNotionalUsd > 0 ? (longNotionalUsd / totalNotionalUsd) * 100 : 50;
    const shortPct = totalNotionalUsd > 0 ? (shortNotionalUsd / totalNotionalUsd) * 100 : 50;

    const summary: WhaleConcentrationSummary = {
      sampledWhales: topWhales.length,
      activeWhalesWithPositions,
      totalWhaleEquityUsd,
      totalNotionalUsd,
      longNotionalUsd,
      shortNotionalUsd,
      longPct,
      shortPct,
      top3ConcentrationPct,
      coins,
      byCoin,
      topPositions: topPositions.slice(0, 10),
      updatedAt: Date.now(),
    };

    whaleCache = { data: summary, ts: Date.now() };
    return summary;
  };

  whaleInFlight = run().finally(() => {
    whaleInFlight = null;
  });
  return whaleInFlight;
}

export interface OnChainTxDetails {
  time: number;
  user: string;
  action: Record<string, unknown>;
  block: number;
  hash: string;
  error: string | null;
}

export interface OnChainBlockDetails {
  height: number;
  blockTime: number;
  hash: string;
  proposer: string;
  numTxs: number;
}

export interface ValidatorSummary {
  validator: string;
  signer: string;
  name: string;
  description?: string;
  stake: number;
  isJailed: boolean;
  nRecentBlocks: number;
  commission: string;
}

export async function getTxDetails(hash: string): Promise<OnChainTxDetails | null> {
  const res = await explorerRpc<{ type: string; tx?: OnChainTxDetails }>({
    type: 'txDetails',
    hash: hash.trim(),
  });
  return res?.tx ?? null;
}

export async function getBlockDetails(height: number): Promise<OnChainBlockDetails | null> {
  const res = await explorerRpc<{ type: string; blockDetails?: OnChainBlockDetails }>({
    type: 'blockDetails',
    height,
  });
  return res?.blockDetails ?? null;
}

export async function getValidatorSummaries(): Promise<ValidatorSummary[]> {
  const raw = await info<ValidatorSummary[]>({ type: 'validatorSummaries' });
  return Array.isArray(raw) ? raw : [];
}

export const HYPEREVM_RPC_URL = 'https://rpc.hyperliquid.xyz/evm';
export const HYPEREVM_CHAIN_ID = 999;

export interface SpotMarketRow {
  pair: string;
  base: string;
  quote: string;
  index: number;
  isCanonical: boolean;
  px: number;
  midPx: number;
  prevDayPx: number;
  chgPct: number;
  volUsd: number;
  circulatingSupply: number;
  totalSupply: number;
  marketCapUsd: number;
}

export async function getSpotMarkets(): Promise<SpotMarketRow[]> {
  const res = await info<
    [
      {
        universe?: Array<{ name: string; tokens: [number, number]; index: number; isCanonical?: boolean }>;
        tokens?: Array<{ name: string; index: number }>;
      },
      Array<{
        coin?: string;
        markPx?: string;
        midPx?: string | null;
        prevDayPx?: string;
        dayNtlVlm?: string;
        circulatingSupply?: string;
        totalSupply?: string;
      }>
    ]
  >({ type: 'spotMetaAndAssetCtxs' });

  if (!Array.isArray(res) || res.length < 2) return [];
  const [meta, ctxs] = res;
  const universe = Array.isArray(meta?.universe) ? meta.universe : [];
  const tokens = Array.isArray(meta?.tokens) ? meta.tokens : [];
  const tokenNameByIndex = new Map<number, string>();
  for (const t of tokens) {
    tokenNameByIndex.set(t.index, t.name);
  }

  const ctxByCoin = new Map<string, (typeof ctxs)[number]>();
  for (const c of Array.isArray(ctxs) ? ctxs : []) {
    if (c?.coin) ctxByCoin.set(c.coin, c);
  }

  const rows: SpotMarketRow[] = [];
  for (let i = 0; i < universe.length; i++) {
    const u = universe[i];
    const c = ctxByCoin.get(u.name) || ctxs?.[i];
    if (!c) continue;
    const baseName = tokenNameByIndex.get(u.tokens?.[0]) || u.name.split('/')[0] || u.name;
    const quoteName = tokenNameByIndex.get(u.tokens?.[1]) || u.name.split('/')[1] || 'USDC';
    const displayPair = u.name.includes('/') ? u.name : `${baseName}/${quoteName}`;
    const markPx = +(c.markPx || 0);
    const midPx = +(c.midPx || markPx || 0);
    const px = markPx > 0 ? markPx : midPx;
    const prevDayPx = +(c.prevDayPx || 0);
    const chgPct = prevDayPx > 0 && px > 0 ? ((px - prevDayPx) / prevDayPx) * 100 : 0;
    const volUsd = +(c.dayNtlVlm || 0);
    const circulatingSupply = +(c.circulatingSupply || 0);
    const totalSupply = +(c.totalSupply || 0);
    rows.push({
      pair: displayPair,
      base: baseName,
      quote: quoteName,
      index: u.index,
      isCanonical: Boolean(u.isCanonical),
      px,
      midPx,
      prevDayPx,
      chgPct,
      volUsd,
      circulatingSupply,
      totalSupply,
      marketCapUsd: px > 0 && circulatingSupply > 0 ? px * circulatingSupply : 0,
    });
  }

  return rows.sort((a, b) => b.volUsd - a.volUsd);
}

export interface PerpDeployAuctionStatus {
  startTimeSeconds: number;
  durationSeconds: number;
  startGas: string;
  currentGas: string;
  endGas: string | null;
}

export async function getPerpDeployAuctionStatus(): Promise<PerpDeployAuctionStatus | null> {
  const res = await info<PerpDeployAuctionStatus>({ type: 'perpDeployAuctionStatus' });
  if (!res || typeof res.startTimeSeconds !== 'number') return null;
  return res;
}

export interface HyperEvmLiveStats {
  chainId: number;
  blockNumber: number;
  gasPriceGwei: number;
  latencyMs: number;
  ok: boolean;
  error?: string;
}

export async function getHyperEvmLiveStats(): Promise<HyperEvmLiveStats> {
  const t0 = performance.now();
  try {
    const [blkRes, gasRes] = await Promise.all([
      fetch(HYPEREVM_RPC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      }),
      fetch(HYPEREVM_RPC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'eth_gasPrice', params: [] }),
      }),
    ]);
    if (!blkRes.ok || !gasRes.ok) {
      throw new Error(`HyperEVM RPC HTTP ${blkRes.status}/${gasRes.status}`);
    }
    const blkJson = (await blkRes.json()) as { result?: string };
    const gasJson = (await gasRes.json()) as { result?: string };
    const blockNumber = blkJson.result ? parseInt(blkJson.result, 16) : 0;
    const gasWei = gasJson.result ? parseInt(gasJson.result, 16) : 0;
    return {
      chainId: HYPEREVM_CHAIN_ID,
      blockNumber: Number.isFinite(blockNumber) ? blockNumber : 0,
      gasPriceGwei: Number.isFinite(gasWei) ? gasWei / 1e9 : 0,
      latencyMs: Math.round(performance.now() - t0),
      ok: blockNumber > 0,
    };
  } catch (err) {
    return {
      chainId: HYPEREVM_CHAIN_ID,
      blockNumber: 0,
      gasPriceGwei: 0,
      latencyMs: Math.round(performance.now() - t0),
      ok: false,
      error: err instanceof Error ? err.message : 'HyperEVM RPC unreachable',
    };
  }
}

export interface DevHypeSpotBalance {
  coin: string;
  total: number;
  hold: number;
}

export interface DevHypeL1Fill {
  coin: string;
  side: 'B' | 'A';
  px: number;
  sz: number;
  time: number;
  closedPnl: number;
  hash: string;
}

export interface DevHypeWalletSnapshot {
  address: string;
  chainId: number;
  evmOk: boolean;
  evmError?: string;
  hypeBalance: number;
  txCount: number;
  blockNumber: number;
  gasPriceGwei: number;
  latencyMs: number;
  l1Ok: boolean;
  l1Error?: string;
  perpAccountValue: number;
  perpMarginUsed: number;
  perpUnrealizedPnl: number;
  perpOpenPositions: number;
  spotBalances: DevHypeSpotBalance[];
  recentFills: DevHypeL1Fill[];
  fetchedAtMs: number;
}

function parseHexBigIntToFloat(hex: string | undefined, decimals = 18): number {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('0x')) return 0;
  try {
    const raw = BigInt(hex);
    if (raw === 0n) return 0;
    const base = 10n ** BigInt(decimals);
    const whole = raw / base;
    const frac = raw % base;
    const fracStr = frac.toString().padStart(decimals, '0').slice(0, 6);
    const val = Number(`${whole.toString()}.${fracStr}`);
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export async function getDevHypeWalletSnapshot(
  address: string
): Promise<DevHypeWalletSnapshot> {
  const clean = address.trim();
  const t0 = performance.now();

  const evmPromise = (async () => {
    const makeRpc = (id: number, method: string, params: unknown[]) =>
      fetch(HYPEREVM_RPC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      });

    const [balRes, nonceRes, blkRes, gasRes] = await Promise.all([
      makeRpc(1, 'eth_getBalance', [clean, 'latest']),
      makeRpc(2, 'eth_getTransactionCount', [clean, 'latest']),
      makeRpc(3, 'eth_blockNumber', []),
      makeRpc(4, 'eth_gasPrice', []),
    ]);

    if (!balRes.ok || !nonceRes.ok || !blkRes.ok || !gasRes.ok) {
      throw new Error(`HyperEVM RPC HTTP ${balRes.status}/${gasRes.status}`);
    }

    const [balJson, nonceJson, blkJson, gasJson] = (await Promise.all([
      balRes.json(),
      nonceRes.json(),
      blkRes.json(),
      gasRes.json(),
    ])) as Array<{ result?: string; error?: { message?: string } }>;

    if (balJson.error) throw new Error(balJson.error.message || 'RPC balance error');
    const hypeBalance = parseHexBigIntToFloat(balJson.result, 18);
    const txCount = nonceJson.result ? parseInt(nonceJson.result, 16) : 0;
    const blockNumber = blkJson.result ? parseInt(blkJson.result, 16) : 0;
    const gasWei = gasJson.result ? parseInt(gasJson.result, 16) : 0;

    return {
      evmOk: true,
      hypeBalance,
      txCount: Number.isFinite(txCount) ? txCount : 0,
      blockNumber: Number.isFinite(blockNumber) ? blockNumber : 0,
      gasPriceGwei: Number.isFinite(gasWei) ? gasWei / 1e9 : 0,
    };
  })().catch(err => ({
    evmOk: false,
    evmError: err instanceof Error ? err.message : 'HyperEVM RPC unreachable',
    hypeBalance: 0,
    txCount: 0,
    blockNumber: 0,
    gasPriceGwei: 0,
  }));

  const l1Promise = (async () => {
    const [chRes, spotRes, fillsRes] = await Promise.all([
      info<{
        marginSummary?: { accountValue?: string; totalMarginUsed?: string };
        assetPositions?: Array<{ position?: { szi?: string; unrealizedPnl?: string } }>;
      }>({ type: 'clearinghouseState', user: clean }),
      info<{
        balances?: Array<{ coin?: string; total?: string; hold?: string }>;
      }>({ type: 'spotClearinghouseState', user: clean }),
      info<
        Array<{
          coin?: string;
          side?: 'B' | 'A';
          px?: string;
          sz?: string;
          time?: number;
          closedPnl?: string;
          hash?: string;
        }>
      >({ type: 'userFills', user: clean }),
    ]);

    const positions = Array.isArray(chRes?.assetPositions) ? chRes.assetPositions : [];
    const activePos = positions.filter(p => Math.abs(Number(p?.position?.szi || 0)) > 0);
    const perpUnrealizedPnl = activePos.reduce(
      (sum, p) => sum + Number(p?.position?.unrealizedPnl || 0),
      0
    );

    const spotBalances: DevHypeSpotBalance[] = (Array.isArray(spotRes?.balances) ? spotRes.balances : [])
      .map(b => ({
        coin: String(b?.coin || ''),
        total: Number(b?.total || 0),
        hold: Number(b?.hold || 0),
      }))
      .filter(b => b.coin && Number.isFinite(b.total) && b.total > 0)
      .sort((a, b) => {
        if (a.coin === 'HYPE') return -1;
        if (b.coin === 'HYPE') return 1;
        if (a.coin === 'USDC') return -1;
        if (b.coin === 'USDC') return 1;
        return b.total - a.total;
      })
      .slice(0, 6);

    const recentFills: DevHypeL1Fill[] = (Array.isArray(fillsRes) ? fillsRes : [])
      .slice(0, 6)
      .map(f => ({
        coin: String(f?.coin || '—'),
        side: f?.side === 'B' ? 'B' : 'A',
        px: Number(f?.px || 0),
        sz: Number(f?.sz || 0),
        time: Number(f?.time || 0),
        closedPnl: Number(f?.closedPnl || 0),
        hash: String(f?.hash || ''),
      }));

    return {
      l1Ok: true,
      perpAccountValue: Number(chRes?.marginSummary?.accountValue || 0),
      perpMarginUsed: Number(chRes?.marginSummary?.totalMarginUsed || 0),
      perpUnrealizedPnl,
      perpOpenPositions: activePos.length,
      spotBalances,
      recentFills,
    };
  })().catch(err => ({
    l1Ok: false,
    l1Error: err instanceof Error ? err.message : 'Hyperliquid L1 API error',
    perpAccountValue: 0,
    perpMarginUsed: 0,
    perpUnrealizedPnl: 0,
    perpOpenPositions: 0,
    spotBalances: [] as DevHypeSpotBalance[],
    recentFills: [] as DevHypeL1Fill[],
  }));

  const [evm, l1] = await Promise.all([evmPromise, l1Promise]);
  return {
    address: clean,
    chainId: HYPEREVM_CHAIN_ID,
    ...evm,
    ...l1,
    latencyMs: Math.round(performance.now() - t0),
    fetchedAtMs: Date.now(),
  };
}

export function connectHyperliquidWS(
  subscriptions: Array<Record<string, unknown>>,
  onMessage: (channel: string, data: any) => void,
  onStatus: (status: 'connecting' | 'live' | 'reconnecting') => void
) {
  let ws: WebSocket | null = null;
  let closed = false;
  let pingId: number | undefined;
  let retryId: number | undefined;
  let lastStatus: 'connecting' | 'live' | 'reconnecting' | null = null;

  const emitStatus = (next: 'connecting' | 'live' | 'reconnecting') => {
    if (closed || lastStatus === next) return;
    lastStatus = next;
    onStatus(next);
  };

  const start = () => {
    if (closed) return;
    emitStatus('connecting');
    ws = new WebSocket(WS_URL);

    ws.onopen = () => {
      if (closed || !ws) return;
      emitStatus('live');
      for (const sub of subscriptions) {
        ws.send(JSON.stringify({ method: 'subscribe', subscription: sub }));
      }
      pingId = window.setInterval(() => {
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ method: 'ping' }));
        }
      }, 30000);
    };

    ws.onmessage = ev => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg?.channel && msg.channel !== 'pong' && msg.channel !== 'subscriptionResponse') {
          onMessage(msg.channel, msg.data);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      if (pingId) clearInterval(pingId);
      if (!closed) {
        emitStatus('reconnecting');
        retryId = window.setTimeout(start, 2500);
      }
    };

    ws.onerror = () => {
      ws?.close();
    };
  };

  start();

  return () => {
    closed = true;
    if (pingId) clearInterval(pingId);
    if (retryId) clearTimeout(retryId);
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.close();
    }
  };
}

export const usd = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(2)}`;
};

export const fmtPx = (px: number) => {
  if (!Number.isFinite(px) || px === 0) return '0.00';
  if (px >= 1000) return px.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  if (px >= 1) return px.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return px.toPrecision(4);
};

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const pc = (n: number) => (n >= 0 ? 'text-emerald-400' : 'text-rose-400');
