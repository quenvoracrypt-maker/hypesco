import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import type { Request, Response, NextFunction } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

// Fixed official read-only upstream allowlist (no user-supplied URLs accepted)
const HL_INFO_URL = 'https://api.hyperliquid.xyz/info';
const HYPEREVM_RPC_URL = 'https://rpc.hyperliquid.xyz/evm';
const HL_LEADERBOARD_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard';
const DEV_HYPE_WALLET = '0xC2DCEd7BcEFAF80a21Ce5efbadaCdbC8da3A83EA';
const HYPEREVM_CHAIN_ID = 999;

const COIN_RE = /^[a-zA-Z0-9:_-]{1,24}$/;
const ADDR_RE = /^0x[a-fA-F0-9]{40}$/;
const VALID_TFS = new Set(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);
const VALID_WINDOWS = new Set(['day', 'week', 'month', 'allTime']);

// Simple bounded in-memory TTL cache
interface CacheEntry {
  expiresAt: number;
  data: unknown;
}
const MAX_CACHE_ENTRIES = 250;
const cache = new Map<string, CacheEntry>();

function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCached(key: string, data: unknown, ttlMs: number): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey) cache.delete(firstKey);
  }
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

// Lightweight per-IP fixed-window rate limiter (90 req / minute)
interface RateBucket {
  count: number;
  resetAt: number;
}
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 90;
const RATE_LIMIT_KEY_MAX = 300;
const MAX_RATE_BUCKETS = 2000;
const rateBuckets = new Map<string, RateBucket>();

// ---------- Custom Developer API Key Store (SHA-256 hashes only, never plaintext) ----------
const VALID_KEY_SCOPES = new Set(['markets', 'orderbook', 'signals', 'wallet', 'onchain']);
const MAX_KEYS_PER_USER = 15;
const DATA_DIR = path.resolve(__dirname, 'data');
const KEYS_FILE = path.resolve(DATA_DIR, 'api-keys.json');

interface ApiKeyRecord {
  id: string;
  ownerUid: string;
  ownerEmail: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  requestsCount: number;
}

function readFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    if (cfg?.projectId && typeof cfg.projectId === 'string') return cfg.projectId;
  } catch {
    // fallback below
  }
  return process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0173121331';
}

const FIREBASE_PROJECT_ID = readFirebaseProjectId();
const GOOGLE_JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let apiKeys: ApiKeyRecord[] = [];
function loadApiKeys(): void {
  try {
    if (!KEYS_FILE.startsWith(DATA_DIR + path.sep)) return;
    if (!fs.existsSync(KEYS_FILE)) {
      apiKeys = [];
      return;
    }
    const raw = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8'));
    if (Array.isArray(raw)) {
      apiKeys = raw.filter(
        (r): r is ApiKeyRecord =>
          Boolean(r && typeof r.id === 'string' && typeof r.keyHash === 'string' && typeof r.ownerUid === 'string')
      );
    }
  } catch {
    apiKeys = [];
  }
}

let saveKeysTimer: NodeJS.Timeout | null = null;
function saveApiKeys(immediate = false): void {
  if (!KEYS_FILE.startsWith(DATA_DIR + path.sep)) return;
  const writeNow = () => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = path.resolve(DATA_DIR, `api-keys.${process.pid}.tmp`);
      if (!tmp.startsWith(DATA_DIR + path.sep)) return;
      fs.writeFileSync(tmp, JSON.stringify(apiKeys, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, KEYS_FILE);
    } catch {
      // ignore read-only disk environments
    }
  };
  if (immediate) {
    if (saveKeysTimer) {
      clearTimeout(saveKeysTimer);
      saveKeysTimer = null;
    }
    writeNow();
    return;
  }
  if (saveKeysTimer) return;
  saveKeysTimer = setTimeout(() => {
    saveKeysTimer = null;
    writeNow();
  }, 1500);
}

loadApiKeys();

function hashApiKey(secret: string): string {
  return crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length !== bufB.length || bufA.length === 0) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function findMatchingApiKey(rawKey: string): ApiKeyRecord | null {
  if (!rawKey || !rawKey.startsWith('hs_live_') || rawKey.length < 24 || rawKey.length > 128) return null;
  const candidateHash = hashApiKey(rawKey);
  let matched: ApiKeyRecord | null = null;
  for (const rec of apiKeys) {
    if (safeEqualHex(rec.keyHash, candidateHash)) {
      matched = rec;
    }
  }
  return matched;
}

function toPublicKeyMeta(rec: ApiKeyRecord) {
  return {
    id: rec.id,
    name: rec.name,
    keyPrefix: rec.keyPrefix,
    scopes: rec.scopes,
    active: rec.active,
    createdAt: rec.createdAt,
    lastUsedAt: rec.lastUsedAt,
    requestsCount: rec.requestsCount,
    rateLimitPerMin: RATE_LIMIT_KEY_MAX,
  };
}

function requiredScopeForPath(pathname: string): string | null {
  if (pathname.startsWith('/markets') || pathname.startsWith('/funding') || pathname.startsWith('/spot')) {
    return 'markets';
  }
  if (pathname.startsWith('/orderbook')) return 'orderbook';
  if (pathname.startsWith('/signals')) return 'signals';
  if (pathname.startsWith('/wallet') || pathname.startsWith('/dev-wallet') || pathname.startsWith('/whales')) {
    return 'wallet';
  }
  if (pathname.startsWith('/hyperevm') || pathname.startsWith('/validators') || pathname.startsWith('/auction')) {
    return 'onchain';
  }
  return null;
}

interface GoogleJwk {
  kid: string;
  kty: string;
  alg?: string;
  n?: string;
  e?: string;
  [k: string]: unknown;
}
let jwkCache: { expiresAt: number; keys: GoogleJwk[] } = { expiresAt: 0, keys: [] };

async function getGoogleJwks(): Promise<GoogleJwk[]> {
  if (Date.now() < jwkCache.expiresAt && jwkCache.keys.length > 0) return jwkCache.keys;
  const res = await fetch(GOOGLE_JWK_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('Failed to fetch Firebase public keys');
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, Math.min(86_400, Number(maxAgeMatch[1]))) : 3600;
  const body = (await res.json()) as { keys?: GoogleJwk[] };
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  jwkCache = { expiresAt: Date.now() + ttlSec * 1000, keys };
  return keys;
}

function decodeBase64Url(input: string): Buffer {
  const norm = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
}

async function verifyFirebaseIdToken(authHeader: string | undefined): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(decodeBase64Url(parts[0]).toString('utf8')) as { alg?: string; kid?: string };
    if (header.alg !== 'RS256' || !header.kid) return null;
    const jwks = await getGoogleJwks();
    const jwk = jwks.find(k => k.kid === header.kid);
    if (!jwk) return null;
    const publicKey = crypto.createPublicKey({ key: jwk as unknown as crypto.JsonWebKey, format: 'jwk' });
    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const signature = decodeBase64Url(parts[2]);
    const valid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
    if (!valid) return null;

    const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) return null;
    if (!payload.sub || typeof payload.sub !== 'string') return null;
    if (!payload.email_verified) return null;
    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
    };
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  fbUser?: VerifiedFirebaseUser;
  apiKeyRec?: ApiKeyRecord;
}

async function requireFirebaseUser(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const user = await verifyFirebaseIdToken(req.headers.authorization);
  if (!user) {
    res.status(401).json({ ok: false, error: 'Login Google terverifikasi diperlukan untuk mengelola API key.' });
    return;
  }
  req.fbUser = user;
  next();
}

function optionalApiKeyAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const headerKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearerKey = authHeader.startsWith('Bearer hs_live_') ? authHeader.slice(7).trim() : '';
  const supplied = headerKey || bearerKey;
  if (!supplied) {
    res.setHeader('X-RateLimit-Tier', 'public');
    next();
    return;
  }
  const matched = findMatchingApiKey(supplied);
  if (!matched || !matched.active) {
    res.status(401).json({ ok: false, error: 'API key tidak valid atau sudah dinonaktifkan.' });
    return;
  }
  const needScope = requiredScopeForPath(req.path);
  if (needScope && !matched.scopes.includes(needScope)) {
    res.status(403).json({
      ok: false,
      error: `API key ini tidak memiliki scope "${needScope}" untuk endpoint tersebut.`,
    });
    return;
  }
  matched.requestsCount += 1;
  matched.lastUsedAt = new Date().toISOString();
  saveApiKeys(false);
  req.apiKeyRec = matched;
  res.setHeader('X-RateLimit-Tier', 'api-key');
  res.setHeader('X-API-Key-Prefix', matched.keyPrefix);
  next();
}

function rateLimit(req: AuthedRequest, res: Response, next: NextFunction): void {
  const isKeyTier = Boolean(req.apiKeyRec);
  const maxReqs = isKeyTier ? RATE_LIMIT_KEY_MAX : RATE_LIMIT_MAX;
  const rawIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'anon')
    .split(',')[0]
    .trim();
  const bucketKey = isKeyTier ? `key:${req.apiKeyRec?.id}` : `ip:${rawIp}`;
  const now = Date.now();
  let bucket = rateBuckets.get(bucketKey);
  if (!bucket || now > bucket.resetAt) {
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      const oldest = rateBuckets.keys().next().value;
      if (oldest) rateBuckets.delete(oldest);
    }
    bucket = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    rateBuckets.set(bucketKey, bucket);
  }
  bucket.count += 1;
  res.setHeader('X-RateLimit-Limit', String(maxReqs));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxReqs - bucket.count)));
  if (bucket.count > maxReqs) {
    res.status(429).json({
      ok: false,
      error: `Rate limit exceeded (max ${maxReqs} requests/minute). Please retry shortly.`,
    });
    return;
  }
  next();
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function clampNum(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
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

async function hlInfo<T>(body: Record<string, unknown>, ttlMs = 6000): Promise<T> {
  const key = `hl:${JSON.stringify(body)}`;
  const cached = getCached<T>(key);
  if (cached !== null) return cached;

  const res = await fetch(HL_INFO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Hyperliquid upstream HTTP ${res.status}`);
  }
  const data = (await res.json()) as T;
  setCached(key, data, ttlMs);
  return data;
}

async function evmRpc(id: number, method: string, params: unknown[]): Promise<{ result?: string; error?: { message?: string } }> {
  const res = await fetch(HYPEREVM_RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`HyperEVM RPC HTTP ${res.status}`);
  }
  return (await res.json()) as { result?: string; error?: { message?: string } };
}

function tfToMs(tf: string): number {
  switch (tf) {
    case '1m': return 60_000;
    case '5m': return 300_000;
    case '15m': return 900_000;
    case '30m': return 1_800_000;
    case '4h': return 14_400_000;
    case '1d': return 86_400_000;
    default: return 3_600_000;
  }
}

function computeRsi(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return +(100 - 100 / (1 + rs)).toFixed(2);
}

function sma(values: number[], len: number): number {
  if (values.length < len || len <= 0) return values[values.length - 1] ?? 0;
  let sum = 0;
  for (let i = values.length - len; i < values.length; i++) {
    sum += values[i];
  }
  return sum / len;
}

interface MarketAssetMeta {
  universe?: Array<{ name: string; szDecimals?: number; maxLeverage?: number }>;
}
interface MarketAssetCtx {
  funding?: string;
  openInterest?: string;
  prevDayPx?: string;
  dayNtlVlm?: string;
  markPx?: string;
  midPx?: string | null;
  oraclePx?: string;
  premium?: string;
}

async function fetchMarketsList() {
  const key = 'normalized:markets';
  const cached = getCached<Array<Record<string, unknown>>>(key);
  if (cached) return cached;

  const raw = await hlInfo<[MarketAssetMeta, MarketAssetCtx[]]>({ type: 'metaAndAssetCtxs' }, 8000);
  if (!Array.isArray(raw) || raw.length < 2) return [];
  const universe = Array.isArray(raw[0]?.universe) ? raw[0].universe : [];
  const ctxs = Array.isArray(raw[1]) ? raw[1] : [];

  const list = universe.map((u, idx) => {
    const c = ctxs[idx] || {};
    const markPx = Number(c.markPx || 0);
    const midPx = Number(c.midPx || markPx || 0);
    const px = markPx > 0 ? markPx : midPx;
    const prevDayPx = Number(c.prevDayPx || 0);
    const chgPct = prevDayPx > 0 && px > 0 ? ((px - prevDayPx) / prevDayPx) * 100 : 0;
    const funding = Number(c.funding || 0);
    const oi = Number(c.openInterest || 0);
    const volUsd = Number(c.dayNtlVlm || 0);
    return {
      coin: u.name,
      px,
      markPx,
      midPx,
      oraclePx: Number(c.oraclePx || 0),
      prevDayPx,
      chgPct: +chgPct.toFixed(3),
      volUsd: +volUsd.toFixed(2),
      openInterest: +oi.toFixed(4),
      openInterestUsd: +(oi * px).toFixed(2),
      fundingRate1h: funding,
      fundingAprPct: +(funding * 24 * 365 * 100).toFixed(2),
      premiumPct: +(Number(c.premium || 0) * 100).toFixed(4),
      maxLev: Number(u.maxLeverage || 20),
    };
  });

  setCached(key, list, 8000);
  return list;
}

async function fetchWalletSnapshot(address: string) {
  const clean = address.trim();
  const key = `wallet:${clean.toLowerCase()}`;
  const cached = getCached<Record<string, unknown>>(key);
  if (cached) return cached;

  const t0 = performance.now();
  const [evmResult, chRes, spotRes, fillsRes] = await Promise.allSettled([
    Promise.all([
      evmRpc(1, 'eth_getBalance', [clean, 'latest']),
      evmRpc(2, 'eth_getTransactionCount', [clean, 'latest']),
      evmRpc(3, 'eth_blockNumber', []),
      evmRpc(4, 'eth_gasPrice', []),
    ]),
    hlInfo<{
      marginSummary?: { accountValue?: string; totalMarginUsed?: string };
      assetPositions?: Array<{ position?: { coin?: string; szi?: string; entryPx?: string; unrealizedPnl?: string; leverage?: { value?: number } } }>;
    }>({ type: 'clearinghouseState', user: clean }, 10_000),
    hlInfo<{
      balances?: Array<{ coin?: string; total?: string; hold?: string }>;
    }>({ type: 'spotClearinghouseState', user: clean }, 10_000),
    hlInfo<Array<{ coin?: string; side?: string; px?: string; sz?: string; time?: number; closedPnl?: string; hash?: string }>>(
      { type: 'userFills', user: clean },
      12_000
    ),
  ]);

  let evm = {
    ok: false,
    chainId: HYPEREVM_CHAIN_ID,
    hypeBalance: 0,
    txCount: 0,
    blockNumber: 0,
    gasPriceGwei: 0,
  };
  if (evmResult.status === 'fulfilled') {
    const [bal, nonce, blk, gas] = evmResult.value;
    evm = {
      ok: !bal.error,
      chainId: HYPEREVM_CHAIN_ID,
      hypeBalance: parseHexBigIntToFloat(bal.result, 18),
      txCount: nonce.result ? parseInt(nonce.result, 16) : 0,
      blockNumber: blk.result ? parseInt(blk.result, 16) : 0,
      gasPriceGwei: gas.result ? parseInt(gas.result, 16) / 1e9 : 0,
    };
  }

  const chData = chRes.status === 'fulfilled' ? chRes.value : null;
  const positions = Array.isArray(chData?.assetPositions)
    ? chData.assetPositions
        .map(p => p.position)
        .filter((p): p is NonNullable<typeof p> => Boolean(p && Math.abs(Number(p.szi || 0)) > 0))
        .map(p => ({
          coin: String(p.coin || ''),
          side: Number(p.szi || 0) >= 0 ? 'LONG' : 'SHORT',
          size: Math.abs(Number(p.szi || 0)),
          entryPx: Number(p.entryPx || 0),
          unrealizedPnlUsd: +Number(p.unrealizedPnl || 0).toFixed(2),
          leverage: Number(p.leverage?.value || 1),
        }))
    : [];

  const spotData = spotRes.status === 'fulfilled' ? spotRes.value : null;
  const spotBalances = Array.isArray(spotData?.balances)
    ? spotData.balances
        .map(b => ({
          coin: String(b.coin || ''),
          total: Number(b.total || 0),
          hold: Number(b.hold || 0),
        }))
        .filter(b => b.coin && b.total > 0)
        .slice(0, 12)
    : [];

  const fillsData = fillsRes.status === 'fulfilled' && Array.isArray(fillsRes.value) ? fillsRes.value : [];
  const recentFills = fillsData.slice(0, 10).map(f => ({
    coin: String(f.coin || ''),
    side: f.side === 'B' ? 'BUY' : 'SELL',
    px: Number(f.px || 0),
    sz: Number(f.sz || 0),
    time: Number(f.time || 0),
    closedPnlUsd: +Number(f.closedPnl || 0).toFixed(2),
    hash: String(f.hash || ''),
  }));

  const payload = {
    address: clean,
    isOfficialDevWallet: clean.toLowerCase() === DEV_HYPE_WALLET.toLowerCase(),
    hyperEvm: evm,
    l1Perps: {
      accountValueUsd: +Number(chData?.marginSummary?.accountValue || 0).toFixed(2),
      marginUsedUsd: +Number(chData?.marginSummary?.totalMarginUsed || 0).toFixed(2),
      openPositionsCount: positions.length,
      positions,
    },
    spotBalances,
    recentFills,
    latencyMs: Math.round(performance.now() - t0),
    fetchedAt: new Date().toISOString(),
  };

  setCached(key, payload, 10_000);
  return payload;
}

function buildOpenApiSpec(baseUrl: string) {
  return {
    openapi: '3.0.3',
    info: {
      title: 'HyperScope Public Analytics API',
      version: '1.0.0',
      description:
        'Public read-only REST API exporting HyperScope features (Hyperliquid L1 perps, L2 order book volume distribution, funding APR, spot markets, whale leaderboard, HyperEVM #999, developer wallet monitor, and automated Quant risk signals) for external websites and apps.',
    },
    servers: [{ url: `${baseUrl}/api/v1` }],
    paths: {
      '/health': {
        get: { summary: 'API health check & endpoint index', responses: { '200': { description: 'OK' } } },
      },
      '/markets': {
        get: {
          summary: 'List live Hyperliquid perpetual markets',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 30, maximum: 200 } },
            { name: 'sort', in: 'query', schema: { type: 'string', enum: ['vol', 'oi', 'chg'] } },
          ],
          responses: { '200': { description: 'Market list JSON' } },
        },
      },
      '/orderbook/{coin}': {
        get: {
          summary: 'L2 order book volume distribution, walls, and imbalance',
          parameters: [
            { name: 'coin', in: 'path', required: true, schema: { type: 'string', example: 'BTC' } },
            { name: 'depth', in: 'query', schema: { type: 'integer', default: 15, minimum: 1, maximum: 20 } },
          ],
          responses: { '200': { description: 'Order book analytics JSON' } },
        },
      },
      '/funding': {
        get: {
          summary: 'Perpetual funding rate & APR leaderboard',
          parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', default: 25, maximum: 100 } }],
          responses: { '200': { description: 'Funding rates JSON' } },
        },
      },
      '/spot': {
        get: {
          summary: 'Live Hyperliquid spot markets',
          parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', default: 30, maximum: 150 } }],
          responses: { '200': { description: 'Spot markets JSON' } },
        },
      },
      '/signals/{coin}': {
        get: {
          summary: 'Quant SMA + RSI signal with -10% SL, +20% TP & +10% breakeven risk plan',
          parameters: [
            { name: 'coin', in: 'path', required: true, schema: { type: 'string', example: 'BTC' } },
            { name: 'tf', in: 'query', schema: { type: 'string', enum: ['1m', '5m', '15m', '30m', '1h', '4h', '1d'], default: '1h' } },
            { name: 'maxDd', in: 'query', schema: { type: 'number', default: 10 } },
            { name: 'targetTp', in: 'query', schema: { type: 'number', default: 20 } },
            { name: 'breakeven', in: 'query', schema: { type: 'number', default: 10 } },
          ],
          responses: { '200': { description: 'Signal and risk plan JSON' } },
        },
      },
      '/wallet/{address}': {
        get: {
          summary: 'Live HyperEVM + Hyperliquid L1 snapshot for any 0x wallet',
          parameters: [{ name: 'address', in: 'path', required: true, schema: { type: 'string', example: DEV_HYPE_WALLET } }],
          responses: { '200': { description: 'Wallet snapshot JSON' } },
        },
      },
      '/dev-wallet': {
        get: {
          summary: 'Live HyperEVM + Hyperliquid L1 snapshot for the official HyperScope Developer HYPE wallet',
          responses: { '200': { description: 'Developer wallet snapshot JSON' } },
        },
      },
      '/whales': {
        get: {
          summary: 'Top Hyperliquid whale leaderboard traders',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, maximum: 100 } },
            { name: 'window', in: 'query', schema: { type: 'string', enum: ['day', 'week', 'month', 'allTime'], default: 'day' } },
          ],
          responses: { '200': { description: 'Whale ranking JSON' } },
        },
      },
      '/hyperevm': {
        get: { summary: 'HyperEVM Mainnet (#999) live block, gas price, and RPC latency', responses: { '200': { description: 'HyperEVM status JSON' } } },
      },
      '/validators': {
        get: { summary: 'Hyperliquid L1 validator summaries', responses: { '200': { description: 'Validators JSON' } } },
      },
      '/auction': {
        get: { summary: 'HIP-3 permissionless perp deploy Dutch auction status', responses: { '200': { description: 'Auction status JSON' } } },
      },
    },
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (never set X-Frame-Options because preview runs in an iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Authenticated Developer API Key Management (same-origin only, NO wildcard CORS)
  const keysRouter = express.Router();
  keysRouter.use(express.json({ limit: '16kb' }));
  keysRouter.use(requireFirebaseUser);

  keysRouter.get('/', (req: AuthedRequest, res) => {
    const uid = req.fbUser!.uid;
    const rows = apiKeys
      .filter(k => k.ownerUid === uid)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toPublicKeyMeta);
    res.json({ ok: true, count: rows.length, maxKeys: MAX_KEYS_PER_USER, data: rows });
  });

  keysRouter.post('/', (req: AuthedRequest, res) => {
    const user = req.fbUser!;
    const ownedCount = apiKeys.filter(k => k.ownerUid === user.uid).length;
    if (ownedCount >= MAX_KEYS_PER_USER) {
      res.status(400).json({ ok: false, error: `Maksimum ${MAX_KEYS_PER_USER} API key per akun.` });
      return;
    }
    const rawName = String(req.body?.name || '').trim().slice(0, 48);
    if (rawName.length < 2) {
      res.status(400).json({ ok: false, error: 'Nama aplikasi/key minimal 2 karakter.' });
      return;
    }
    const rawScopes: unknown[] = Array.isArray(req.body?.scopes)
      ? req.body.scopes
      : Array.from(VALID_KEY_SCOPES);
    const scopes: string[] = Array.from(
      new Set<string>(
        rawScopes
          .map((s: unknown) => String(s || '').trim())
          .filter((s: string) => VALID_KEY_SCOPES.has(s))
      )
    );
    if (scopes.length === 0) {
      res.status(400).json({ ok: false, error: 'Pilih minimal 1 scope akses data.' });
      return;
    }

    const secret = `hs_live_${crypto.randomBytes(24).toString('base64url')}`;
    const rec: ApiKeyRecord = {
      id: `key_${crypto.randomBytes(8).toString('hex')}`,
      ownerUid: user.uid,
      ownerEmail: user.email,
      name: rawName,
      keyPrefix: `${secret.slice(0, 12)}…${secret.slice(-4)}`,
      keyHash: hashApiKey(secret),
      scopes,
      active: true,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      requestsCount: 0,
    };
    apiKeys.push(rec);
    saveApiKeys(true);

    res.status(201).json({
      ok: true,
      apiKey: secret,
      key: toPublicKeyMeta(rec),
    });
  });

  keysRouter.patch('/:id/toggle', (req: AuthedRequest, res) => {
    const uid = req.fbUser!.uid;
    const id = String(req.params.id || '').trim();
    const rec = apiKeys.find(k => k.id === id && k.ownerUid === uid);
    if (!rec) {
      res.status(404).json({ ok: false, error: 'API key tidak ditemukan.' });
      return;
    }
    rec.active = !rec.active;
    saveApiKeys(true);
    res.json({ ok: true, key: toPublicKeyMeta(rec) });
  });

  keysRouter.delete('/:id', (req: AuthedRequest, res) => {
    const uid = req.fbUser!.uid;
    const id = String(req.params.id || '').trim();
    const idx = apiKeys.findIndex(k => k.id === id && k.ownerUid === uid);
    if (idx === -1) {
      res.status(404).json({ ok: false, error: 'API key tidak ditemukan.' });
      return;
    }
    apiKeys.splice(idx, 1);
    saveApiKeys(true);
    res.json({ ok: true, deletedId: id });
  });

  app.use('/api/v1/keys', keysRouter);

  // Public Read-Only REST API v1 (explicit GET/OPTIONS CORS, optional X-API-Key higher tier)
  const api = express.Router();
  api.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
    res.setHeader('Cache-Control', 'public, max-age=5');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    if (req.method !== 'GET') {
      res.status(405).json({ ok: false, error: 'Read-only API: only GET is allowed.' });
      return;
    }
    next();
  });
  api.use(optionalApiKeyAuth);
  api.use(rateLimit);

  api.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'HyperScope Public API',
      version: '1.0.0',
      readOnly: true,
      uptimeSec: Math.round(process.uptime()),
      cacheEntries: cache.size,
      devWallet: DEV_HYPE_WALLET,
      endpoints: [
        '/api/v1/health',
        '/api/v1/openapi.json',
        '/api/v1/markets',
        '/api/v1/orderbook/:coin',
        '/api/v1/funding',
        '/api/v1/spot',
        '/api/v1/signals/:coin',
        '/api/v1/wallet/:address',
        '/api/v1/dev-wallet',
        '/api/v1/whales',
        '/api/v1/hyperevm',
        '/api/v1/validators',
        '/api/v1/auction',
      ],
      sdkUrl: '/hyperscope-sdk.js',
    });
  });

  api.get('/openapi.json', (req, res) => {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
    const safeProto = proto === 'http' ? 'http' : 'https';
    res.json(buildOpenApiSpec(`${safeProto}://${host}`));
  });

  api.get('/markets', async (req, res) => {
    try {
      const limit = clampInt(req.query.limit, 1, 200, 30);
      const sortParam = String(req.query.sort || 'vol');
      const list = await fetchMarketsList();
      const sorted = [...list].sort((a, b) => {
        if (sortParam === 'oi') return Number(b.openInterestUsd) - Number(a.openInterestUsd);
        if (sortParam === 'chg') return Math.abs(Number(b.chgPct)) - Math.abs(Number(a.chgPct));
        return Number(b.volUsd) - Number(a.volUsd);
      });
      res.json({ ok: true, count: Math.min(limit, sorted.length), data: sorted.slice(0, limit) });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/funding', async (req, res) => {
    try {
      const limit = clampInt(req.query.limit, 1, 100, 25);
      const list = await fetchMarketsList();
      const sorted = [...list]
        .sort((a, b) => Math.abs(Number(b.fundingAprPct)) - Math.abs(Number(a.fundingAprPct)))
        .slice(0, limit)
        .map(m => ({
          coin: m.coin,
          px: m.px,
          fundingRate1h: m.fundingRate1h,
          fundingAprPct: m.fundingAprPct,
          openInterestUsd: m.openInterestUsd,
          volUsd: m.volUsd,
        }));
      res.json({ ok: true, count: sorted.length, data: sorted });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/orderbook/:coin', async (req, res) => {
    try {
      const coin = String(req.params.coin || '').trim();
      if (!COIN_RE.test(coin)) {
        res.status(400).json({ ok: false, error: 'Invalid coin symbol.' });
        return;
      }
      const depth = clampInt(req.query.depth, 1, 20, 15);
      const raw = await hlInfo<{ time?: number; levels?: [Array<{ px: string; sz: string; n: number }>, Array<{ px: string; sz: string; n: number }>] }>(
        { type: 'l2Book', coin },
        3000
      );
      const rawBids = Array.isArray(raw?.levels?.[0]) ? raw.levels[0].slice(0, depth) : [];
      const rawAsks = Array.isArray(raw?.levels?.[1]) ? raw.levels[1].slice(0, depth) : [];

      let totalBidUsd = 0;
      let totalAskUsd = 0;
      let bidWall = { px: 0, sz: 0, notionalUsd: 0, orders: 0 };
      let askWall = { px: 0, sz: 0, notionalUsd: 0, orders: 0 };

      const bids = rawBids.map(l => {
        const px = Number(l.px || 0);
        const sz = Number(l.sz || 0);
        const notionalUsd = +(px * sz).toFixed(2);
        totalBidUsd += notionalUsd;
        if (notionalUsd > bidWall.notionalUsd) bidWall = { px, sz, notionalUsd, orders: Number(l.n || 0) };
        return { px, sz, notionalUsd, orders: Number(l.n || 0) };
      });
      const asks = rawAsks.map(l => {
        const px = Number(l.px || 0);
        const sz = Number(l.sz || 0);
        const notionalUsd = +(px * sz).toFixed(2);
        totalAskUsd += notionalUsd;
        if (notionalUsd > askWall.notionalUsd) askWall = { px, sz, notionalUsd, orders: Number(l.n || 0) };
        return { px, sz, notionalUsd, orders: Number(l.n || 0) };
      });

      const bestBid = bids[0]?.px ?? 0;
      const bestAsk = asks[0]?.px ?? 0;
      const midPx = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : bestBid || bestAsk;
      const spreadBps = midPx > 0 && bestAsk > bestBid ? ((bestAsk - bestBid) / midPx) * 10000 : 0;
      const totalUsd = totalBidUsd + totalAskUsd;

      res.json({
        ok: true,
        data: {
          coin,
          time: Number(raw?.time || Date.now()),
          depth,
          midPx,
          spreadBps: +spreadBps.toFixed(2),
          totalBidUsd: +totalBidUsd.toFixed(2),
          totalAskUsd: +totalAskUsd.toFixed(2),
          bidSharePct: totalUsd > 0 ? +((totalBidUsd / totalUsd) * 100).toFixed(2) : 50,
          askSharePct: totalUsd > 0 ? +((totalAskUsd / totalUsd) * 100).toFixed(2) : 50,
          imbalanceRatio: totalAskUsd > 0 ? +(totalBidUsd / totalAskUsd).toFixed(3) : 1,
          bidWall,
          askWall,
          bids,
          asks,
        },
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/spot', async (req, res) => {
    try {
      const limit = clampInt(req.query.limit, 1, 150, 30);
      const raw = await hlInfo<[
        { universe?: Array<{ name: string; tokens: [number, number]; index: number }>; tokens?: Array<{ name: string; index: number }> },
        Array<{ coin?: string; markPx?: string; midPx?: string | null; prevDayPx?: string; dayNtlVlm?: string; circulatingSupply?: string }>
      ]>({ type: 'spotMetaAndAssetCtxs' }, 15_000);
      if (!Array.isArray(raw) || raw.length < 2) {
        res.json({ ok: true, count: 0, data: [] });
        return;
      }
      const [meta, ctxs] = raw;
      const tokenMap = new Map<number, string>();
      for (const t of Array.isArray(meta?.tokens) ? meta.tokens : []) tokenMap.set(t.index, t.name);
      const ctxMap = new Map<string, (typeof ctxs)[number]>();
      for (const c of Array.isArray(ctxs) ? ctxs : []) if (c?.coin) ctxMap.set(c.coin, c);

      const rows = (Array.isArray(meta?.universe) ? meta.universe : [])
        .map((u, idx) => {
          const c = ctxMap.get(u.name) || ctxs[idx];
          if (!c) return null;
          const base = tokenMap.get(u.tokens?.[0]) || u.name.split('/')[0] || u.name;
          const quote = tokenMap.get(u.tokens?.[1]) || u.name.split('/')[1] || 'USDC';
          const px = Number(c.markPx || c.midPx || 0);
          const prev = Number(c.prevDayPx || 0);
          const chgPct = prev > 0 && px > 0 ? ((px - prev) / prev) * 100 : 0;
          const volUsd = Number(c.dayNtlVlm || 0);
          const supply = Number(c.circulatingSupply || 0);
          return {
            pair: u.name.includes('/') ? u.name : `${base}/${quote}`,
            base,
            quote,
            px,
            chgPct: +chgPct.toFixed(2),
            volUsd: +volUsd.toFixed(2),
            marketCapUsd: +(px * supply).toFixed(2),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .sort((a, b) => b.volUsd - a.volUsd)
        .slice(0, limit);

      res.json({ ok: true, count: rows.length, data: rows });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/signals/:coin', async (req, res) => {
    try {
      const coin = String(req.params.coin || '').trim();
      if (!COIN_RE.test(coin)) {
        res.status(400).json({ ok: false, error: 'Invalid coin symbol.' });
        return;
      }
      const tfRaw = String(req.query.tf || '1h');
      const tf = VALID_TFS.has(tfRaw) ? tfRaw : '1h';
      const maxDdPct = clampNum(req.query.maxDd, 1, 50, 10);
      const targetTpPct = clampNum(req.query.targetTp, 2, 200, 20);
      const breakevenPct = clampNum(req.query.breakeven, 1, 100, 10);
      const leverage = clampNum(req.query.leverage, 1, 50, 5);

      const now = Date.now();
      const startTime = now - tfToMs(tf) * 120;
      const candles = await hlInfo<Array<{ t: number; c: string; h: string; l: string; v: string }>>(
        { type: 'candleSnapshot', req: { coin, interval: tf, startTime, endTime: now } },
        15_000
      );

      if (!Array.isArray(candles) || candles.length < 30) {
        res.status(404).json({ ok: false, error: `Insufficient candle history for ${coin} (${tf}).` });
        return;
      }

      const closes = candles.map(c => Number(c.c || 0)).filter(n => n > 0);
      const lastPx = closes[closes.length - 1];
      const smaFast = sma(closes, 9);
      const smaSlow = sma(closes, 21);
      const rsi14 = computeRsi(closes, 14);

      const trendBull = smaFast > smaSlow;
      const momentumScore = Math.max(0, Math.min(100, Math.round(50 + ((smaFast - smaSlow) / (smaSlow || 1)) * 1200 + (rsi14 - 50) * 0.45)));
      const side = trendBull && rsi14 < 72 ? 'LONG' : !trendBull && rsi14 > 28 ? 'SHORT' : 'NEUTRAL';

      const slMoveRatio = (maxDdPct / 100) / leverage;
      const tpMoveRatio = (targetTpPct / 100) / leverage;
      const beMoveRatio = (breakevenPct / 100) / leverage;

      const isShort = side === 'SHORT';
      const slPx = isShort ? lastPx * (1 + slMoveRatio) : lastPx * (1 - slMoveRatio);
      const tpPx = isShort ? lastPx * (1 - tpMoveRatio) : lastPx * (1 + tpMoveRatio);
      const breakevenTriggerPx = isShort ? lastPx * (1 - beMoveRatio) : lastPx * (1 + beMoveRatio);

      res.json({
        ok: true,
        data: {
          coin,
          tf,
          side,
          confidenceScore: momentumScore,
          indicators: {
            price: lastPx,
            sma9: +smaFast.toFixed(6),
            sma21: +smaSlow.toFixed(6),
            smaCrossSignal: trendBull ? 1 : 0,
            rsi14,
          },
          riskPlan: {
            leverage,
            maxDrawdownRoePct: maxDdPct,
            targetTakeProfitRoePct: targetTpPct,
            autoBreakevenTriggerRoePct: breakevenPct,
            riskRewardRatio: +(targetTpPct / maxDdPct).toFixed(2),
            entryPx: lastPx,
            stopLossPx: +slPx.toFixed(6),
            takeProfitPx: +tpPx.toFixed(6),
            breakevenTriggerPx: +breakevenTriggerPx.toFixed(6),
          },
          generatedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/wallet/:address', async (req, res) => {
    try {
      const address = String(req.params.address || '').trim();
      if (!ADDR_RE.test(address)) {
        res.status(400).json({ ok: false, error: 'Invalid 0x EVM/Hyperliquid wallet address.' });
        return;
      }
      const data = await fetchWalletSnapshot(address);
      res.json({ ok: true, data });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/dev-wallet', async (_req, res) => {
    try {
      const data = await fetchWalletSnapshot(DEV_HYPE_WALLET);
      res.json({ ok: true, data });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/whales', async (req, res) => {
    try {
      const limit = clampInt(req.query.limit, 1, 100, 20);
      const winRaw = String(req.query.window || 'day');
      const win = VALID_WINDOWS.has(winRaw) ? winRaw : 'day';
      const cacheKey = 'hl:leaderboard';
      let rows = getCached<Array<{ ethAddress: string; displayName?: string | null; accountValue: string; windowPerformances?: Array<[string, { pnl: string; roi: string; vlm: string }]> }>>(cacheKey);
      if (!rows) {
        const up = await fetch(HL_LEADERBOARD_URL, { signal: AbortSignal.timeout(8000) });
        if (!up.ok) throw new Error(`Leaderboard upstream HTTP ${up.status}`);
        const json = (await up.json()) as { leaderboardRows?: typeof rows };
        rows = Array.isArray(json?.leaderboardRows) ? json.leaderboardRows : [];
        setCached(cacheKey, rows, 30_000);
      }

      const data = rows
        .map(r => {
          const perf = Object.fromEntries(r.windowPerformances || [])[win] || { pnl: '0', roi: '0', vlm: '0' };
          return {
            address: r.ethAddress,
            displayName: r.displayName || null,
            isOfficialDevWallet: String(r.ethAddress || '').toLowerCase() === DEV_HYPE_WALLET.toLowerCase(),
            accountValueUsd: +Number(r.accountValue || 0).toFixed(2),
            window: win,
            pnlUsd: +Number(perf.pnl || 0).toFixed(2),
            roiPct: +(Number(perf.roi || 0) * 100).toFixed(2),
            volumeUsd: +Number(perf.vlm || 0).toFixed(2),
          };
        })
        .sort((a, b) => b.pnlUsd - a.pnlUsd)
        .slice(0, limit);

      res.json({ ok: true, count: data.length, data });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/hyperevm', async (_req, res) => {
    try {
      const t0 = performance.now();
      const [blk, gas] = await Promise.all([
        evmRpc(1, 'eth_blockNumber', []),
        evmRpc(2, 'eth_gasPrice', []),
      ]);
      res.json({
        ok: true,
        data: {
          chainId: HYPEREVM_CHAIN_ID,
          rpcUrl: HYPEREVM_RPC_URL,
          blockNumber: blk.result ? parseInt(blk.result, 16) : 0,
          gasPriceGwei: gas.result ? parseInt(gas.result, 16) / 1e9 : 0,
          latencyMs: Math.round(performance.now() - t0),
          fetchedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/validators', async (_req, res) => {
    try {
      const list = await hlInfo<Array<{ validator: string; name?: string; stake?: string; commission?: string; isJailed?: boolean; nRecentBlocks?: number }>>(
        { type: 'validatorSummaries' },
        30_000
      );
      const safe = Array.isArray(list) ? list : [];
      const sorted = [...safe].sort((a, b) => Number(b.stake || 0) - Number(a.stake || 0));
      const totalStake = sorted.reduce((acc, v) => acc + Number(v.stake || 0), 0);
      res.json({
        ok: true,
        count: sorted.length,
        activeCount: sorted.filter(v => !v.isJailed).length,
        totalStakeHype: +totalStake.toFixed(2),
        data: sorted.slice(0, 60),
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  api.get('/auction', async (_req, res) => {
    try {
      const data = await hlInfo<Record<string, unknown>>({ type: 'perpDeployAuctionStatus' }, 20_000);
      res.json({ ok: true, data });
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Upstream error' });
    }
  });

  app.use('/api/v1', api);

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HyperScope server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
