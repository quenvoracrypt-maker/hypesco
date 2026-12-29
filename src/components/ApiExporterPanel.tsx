import { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Play,
  Terminal,
} from 'lucide-react';
import { OWNER_DEV_HYPE_ADDRESS } from '../forumChat';
import { ApiKeyManagerPanel } from './ApiKeyManagerPanel';

interface ApiExporterPanelProps {
  defaultCoin?: string;
  userEmail?: string | null;
  userVerified?: boolean;
  onSignInGoogle?: () => void;
  authBusy?: boolean;
}

type EndpointId =
  | 'health'
  | 'markets'
  | 'orderbook'
  | 'signals'
  | 'funding'
  | 'spot'
  | 'devWallet'
  | 'wallet'
  | 'whales'
  | 'hyperevm'
  | 'validators'
  | 'auction';

type SnippetLang = 'js' | 'ts' | 'python' | 'curl' | 'react' | 'widget';

interface EndpointMeta {
  id: EndpointId;
  label: string;
  desc: string;
  group: 'Market' | 'Quant & Orderbook' | 'On-Chain & Wallet' | 'System';
}

const ENDPOINTS: EndpointMeta[] = [
  { id: 'signals', label: 'Quant Signals & Risk Plan', desc: 'Sinyal SMA+RSI beserta SL -10%, TP +20%, dan trigger breakeven +10%.', group: 'Quant & Orderbook' },
  { id: 'orderbook', label: 'Order Book L2 Distribution', desc: 'Distribusi volume Bid vs Ask, rasio imbalance, spread bps, dan wall terbesar.', group: 'Quant & Orderbook' },
  { id: 'markets', label: 'Perpetual Markets', desc: 'Daftar harga, perubahan 24j, volume, OI, dan funding APR seluruh market perp.', group: 'Market' },
  { id: 'funding', label: 'Funding Rate Leaderboard', desc: 'Peringkat funding rate per jam dan APR tahunan tertinggi/terendah.', group: 'Market' },
  { id: 'spot', label: 'Spot Markets', desc: 'Harga, volume 24j, dan estimasi market cap pair spot Hyperliquid.', group: 'Market' },
  { id: 'devWallet', label: 'Developer HYPE Wallet', desc: 'Snapshot real-time saldo HYPE, gas, posisi perp, spot & fill wallet dev resmi.', group: 'On-Chain & Wallet' },
  { id: 'wallet', label: 'Inspect Any 0x Wallet', desc: 'Cek saldo HyperEVM #999 dan posisi/fill L1 untuk alamat 0x mana pun.', group: 'On-Chain & Wallet' },
  { id: 'whales', label: 'Whale Leaderboard', desc: 'Peringkat trader whale berdasarkan PnL, ROI, dan volume.', group: 'On-Chain & Wallet' },
  { id: 'hyperevm', label: 'HyperEVM (#999) Status', desc: 'Nomor blok terbaru, gas price (Gwei), dan latensi RPC HyperEVM.', group: 'On-Chain & Wallet' },
  { id: 'validators', label: 'Validators L1', desc: 'Daftar validator aktif, total stake HYPE, dan komisi.', group: 'On-Chain & Wallet' },
  { id: 'auction', label: 'HIP-3 Deploy Auction', desc: 'Status lelang biaya gas Dutch auction untuk listing perp baru.', group: 'On-Chain & Wallet' },
  { id: 'health', label: 'API Health & Index', desc: 'Status server, daftar seluruh endpoint, dan URL SDK.', group: 'System' },
];

function triggerDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ApiExporterPanel({
  defaultCoin = 'BTC',
  userEmail = null,
  userVerified = false,
  onSignInGoogle,
  authBusy = false,
}: ApiExporterPanelProps) {
  const [panelMode, setPanelMode] = useState<'explorer' | 'keys'>('explorer');
  const [selectedId, setSelectedId] = useState<EndpointId>('signals');
  const [lang, setLang] = useState<SnippetLang>('js');
  const [coin, setCoin] = useState(defaultCoin || 'BTC');
  const [address, setAddress] = useState(OWNER_DEV_HYPE_ADDRESS);
  const [depth, setDepth] = useState(15);
  const [tf, setTf] = useState('1h');
  const [limit, setLimit] = useState(20);
  const [maxDd, setMaxDd] = useState(10);
  const [targetTp, setTargetTp] = useState(20);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    status: number;
    latencyMs: number;
    body: string;
    ok: boolean;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const baseUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return 'https://YOUR_HYPERSCOPE_URL';
  }, []);

  const endpointPath = useMemo(() => {
    const safeCoin = encodeURIComponent(coin.trim() || 'BTC');
    const safeAddr = encodeURIComponent(address.trim() || OWNER_DEV_HYPE_ADDRESS);
    switch (selectedId) {
      case 'health':
        return '/api/v1/health';
      case 'markets':
        return `/api/v1/markets?limit=${limit}&sort=vol`;
      case 'orderbook':
        return `/api/v1/orderbook/${safeCoin}?depth=${depth}`;
      case 'signals':
        return `/api/v1/signals/${safeCoin}?tf=${tf}&maxDd=${maxDd}&targetTp=${targetTp}&breakeven=10`;
      case 'funding':
        return `/api/v1/funding?limit=${limit}`;
      case 'spot':
        return `/api/v1/spot?limit=${limit}`;
      case 'devWallet':
        return '/api/v1/dev-wallet';
      case 'wallet':
        return `/api/v1/wallet/${safeAddr}`;
      case 'whales':
        return `/api/v1/whales?limit=${limit}&window=day`;
      case 'hyperevm':
        return '/api/v1/hyperevm';
      case 'validators':
        return '/api/v1/validators';
      case 'auction':
        return '/api/v1/auction';
    }
  }, [selectedId, coin, address, depth, tf, limit, maxDd, targetTp]);

  const fullUrl = `${baseUrl}${endpointPath}`;

  const snippet = useMemo(() => {
    const safeCoin = coin.trim() || 'BTC';
    switch (lang) {
      case 'js':
        return `// Fetch langsung dari browser atau Node.js (CORS read-only aktif)
const res = await fetch('${fullUrl}');
const json = await res.json();
if (!json.ok) throw new Error(json.error);
console.log(json.data);`;
      case 'ts':
        return `// Menggunakan HyperScope Client SDK siap pakai (ESM / TypeScript)
export interface HyperScopeResponse<T> {
  ok: boolean;
  data: T;
  error?: string;
}

const BASE = '${baseUrl}/api/v1';

export async function fetchHyperScope<T>(path: string): Promise<T> {
  const res = await fetch(\`\${BASE}\${path}\`);
  const json = (await res.json()) as HyperScopeResponse<T>;
  if (!res.ok || !json.ok) throw new Error(json.error || 'Request gagal');
  return json.data;
}

// Contoh pakai:
const signal = await fetchHyperScope('/signals/${safeCoin}?tf=${tf}&maxDd=${maxDd}&targetTp=${targetTp}');
const orderbook = await fetchHyperScope('/orderbook/${safeCoin}?depth=${depth}');
const devWallet = await fetchHyperScope('/dev-wallet');
console.log({ signal, orderbook, devWallet });`;
      case 'python':
        return `import requests

url = "${fullUrl}"
resp = requests.get(url, timeout=10)
resp.raise_for_status()
payload = resp.json()
print(payload["data"])`;
      case 'curl':
        return `curl -sS "${fullUrl}" | jq .`;
      case 'react':
        return `import { useEffect, useState } from 'react';

export function useHyperScopeData(path = '${endpointPath}', refreshMs = 15000) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch('${baseUrl}' + path);
        const json = await res.json();
        if (!active) return;
        if (!json.ok) throw new Error(json.error);
        setData(json.data);
        setError(null);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Error');
      }
    };
    load();
    const id = setInterval(load, refreshMs);
    return () => { active = false; clearInterval(id); };
  }, [path, refreshMs]);

  return { data, error };
}`;
      case 'widget':
        return `<!-- Tempel di website HTML mana pun (aman tanpa innerHTML) -->
<div id="hs-ticker"></div>
<div id="hs-orderbook" style="margin-top:12px"></div>

<script src="${baseUrl}/hyperscope-sdk.js"></script>
<script>
  const hs = window.HyperScope.createClient({ baseUrl: '${baseUrl}' });
  hs.mountTickerWidget('#hs-ticker', '${safeCoin}');
  hs.mountOrderbookWidget('#hs-orderbook', '${safeCoin}', ${depth});
</script>`;
    }
  }, [lang, fullUrl, baseUrl, coin, tf, maxDd, targetTp, depth, endpointPath]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    });
  };

  const handleTestLive = async () => {
    setTesting(true);
    const t0 = performance.now();
    try {
      const res = await fetch(endpointPath);
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // leave raw text
      }
      setTestResult({
        status: res.status,
        latencyMs: Math.round(performance.now() - t0),
        body: formatted.slice(0, 12000),
        ok: res.ok,
      });
    } catch (err) {
      setTestResult({
        status: 0,
        latencyMs: Math.round(performance.now() - t0),
        body: err instanceof Error ? err.message : 'Gagal menghubungi server API',
        ok: false,
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDownloadDocs = () => {
    const md = `# HyperScope Public API v1 & SDK

Base URL: \`${baseUrl}/api/v1\`
SDK URL: \`${baseUrl}/hyperscope-sdk.js\`
OpenAPI Spec: \`${baseUrl}/api/v1/openapi.json\`

Semua endpoint bersifat **read-only (GET)**, CORS publik aktif, memiliki cache TTL singkat & rate limit 90 req/menit per IP.

## Daftar Endpoint
${ENDPOINTS.map(e => `- **${e.label}** — ${e.desc}`).join('\n')}

## Contoh Embed Widget HTML
\`\`\`html
<div id="hs-ticker"></div>
<script src="${baseUrl}/hyperscope-sdk.js"></script>
<script>
  const hs = window.HyperScope.createClient({ baseUrl: '${baseUrl}' });
  hs.mountTickerWidget('#hs-ticker', 'BTC');
</script>
\`\`\`
`;
    triggerDownload('hyperscope-api-docs.md', md, 'text/markdown;charset=utf-8');
  };

  const activeMeta = ENDPOINTS.find(e => e.id === selectedId) ?? ENDPOINTS[0];

  return (
    <div className="space-y-4">
      {/* Sub-mode Toggle: Explorer & SDK vs Manajemen API Key */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
        <div className="flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setPanelMode('explorer')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold border transition-colors ${
              panelMode === 'explorer'
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/45'
                : 'bg-white/[0.03] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            <Code2 size={13} />
            <span>Explorer &amp; SDK Siap Pakai</span>
          </button>
          <button
            type="button"
            onClick={() => setPanelMode('keys')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold border transition-colors ${
              panelMode === 'keys'
                ? 'bg-amber-400/20 text-[#F5C451] border-amber-400/45'
                : 'bg-white/[0.03] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            <KeyRound size={13} />
            <span>Manajemen API Key</span>
          </button>
        </div>
        <span className="text-[10px] font-mono text-slate-500">
          {panelMode === 'keys'
            ? 'Tier API Key: 300 req/mnt · Read-Only Scoped'
            : 'Tier Publik: 90 req/mnt · Tanpa Key'}
        </span>
      </div>

      {panelMode === 'keys' ? (
        <ApiKeyManagerPanel
          userEmail={userEmail}
          userVerified={userVerified}
          onSignInGoogle={onSignInGoogle}
          authBusy={authBusy}
        />
      ) : (
        <>
      {/* Top Info + Download Kit */}
      <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/[0.05] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Code2 size={15} className="text-emerald-400 shrink-0" />
            <span className="font-bold text-white">
              HyperScope Public API v1 &amp; Embeddable SDK
            </span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/35">
              READ-ONLY · CORS · 90 req/mnt
            </span>
          </div>
          <div className="text-[11px] font-mono text-slate-300 break-all">
            Base URL: <span className="text-sky-300">{baseUrl}/api/v1</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <a
            href="/api/v1/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white/[0.06] hover:bg-white/[0.12] text-slate-100 border border-white/[0.1] transition-colors whitespace-nowrap"
          >
            <span>OpenAPI JSON</span>
            <ExternalLink size={11} />
          </a>
          <a
            href="/hyperscope-sdk.js"
            download="hyperscope-sdk.js"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/40 transition-colors whitespace-nowrap"
          >
            <Download size={11} />
            <span>SDK (.js)</span>
          </a>
          <button
            type="button"
            onClick={handleDownloadDocs}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-400/15 hover:bg-amber-400/25 text-[#F5C451] border border-amber-400/40 transition-colors whitespace-nowrap"
          >
            <Download size={11} />
            <span>Docs (.md)</span>
          </button>
        </div>
      </div>

      {/* Main Split: Endpoint Selector + Interactive Tester & Code Snippets */}
      <div className="grid lg:grid-cols-12 gap-4">
        {/* Left: Endpoint List */}
        <div className="lg:col-span-4 space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
          {ENDPOINTS.map(ep => {
            const active = ep.id === selectedId;
            return (
              <button
                key={ep.id}
                type="button"
                onClick={() => {
                  setSelectedId(ep.id);
                  setTestResult(null);
                }}
                className={`w-full text-left rounded-lg border p-2.5 transition-colors ${
                  active
                    ? 'bg-emerald-500/15 border-emerald-400/45 text-white'
                    : 'bg-[#080b12] border-white/[0.07] text-slate-300 hover:border-white/[0.16] hover:text-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">{ep.label}</span>
                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 shrink-0">
                    GET
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 line-clamp-2">{ep.desc}</div>
              </button>
            );
          })}
        </div>

        {/* Right: Params + Live Runner + Ready-to-Copy Code */}
        <div className="lg:col-span-8 space-y-3 min-w-0">
          {/* Endpoint URL Bar + Test Button */}
          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3 space-y-2.5">
            <div className="text-xs font-semibold text-white">{activeMeta.label}</div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[200px] rounded-md bg-[#05070c] border border-white/[0.08] px-2.5 py-1.5 text-[11px] font-mono text-sky-300 truncate">
                GET {fullUrl}
              </div>
              <button
                type="button"
                onClick={() => copyText('url', fullUrl)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-medium bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.09]"
              >
                {copiedKey === 'url' ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                <span>{copiedKey === 'url' ? 'Tersalin' : 'Salin URL'}</span>
              </button>
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTestLive()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-bold bg-emerald-400 hover:bg-emerald-300 text-slate-950 disabled:opacity-50 transition-colors"
              >
                {testing ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
                <span>Uji Live API</span>
              </button>
            </div>

            {/* Dynamic Parameters */}
            <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
              {(selectedId === 'orderbook' || selectedId === 'signals') && (
                <label className="inline-flex items-center gap-1.5 text-slate-400">
                  <span>Coin:</span>
                  <input
                    value={coin}
                    onChange={e => setCoin(e.target.value.toUpperCase().slice(0, 20))}
                    className="w-20 px-2 py-1 rounded bg-[#05070c] border border-white/[0.1] text-white font-mono"
                  />
                </label>
              )}
              {selectedId === 'orderbook' && (
                <label className="inline-flex items-center gap-1.5 text-slate-400">
                  <span>Depth:</span>
                  <select
                    value={depth}
                    onChange={e => setDepth(Number(e.target.value))}
                    className="px-2 py-1 rounded bg-[#05070c] border border-white/[0.1] text-white font-mono"
                  >
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                    <option value={15}>15</option>
                    <option value={20}>20</option>
                  </select>
                </label>
              )}
              {selectedId === 'signals' && (
                <>
                  <label className="inline-flex items-center gap-1.5 text-slate-400">
                    <span>TF:</span>
                    <select
                      value={tf}
                      onChange={e => setTf(e.target.value)}
                      className="px-2 py-1 rounded bg-[#05070c] border border-white/[0.1] text-white font-mono"
                    >
                      {['5m', '15m', '30m', '1h', '4h', '1d'].map(v => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-slate-400">
                    <span>SL %:</span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={maxDd}
                      onChange={e => setMaxDd(Number(e.target.value) || 10)}
                      className="w-14 px-2 py-1 rounded bg-[#05070c] border border-white/[0.1] text-rose-300 font-mono"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-slate-400">
                    <span>TP %:</span>
                    <input
                      type="number"
                      min={2}
                      max={200}
                      value={targetTp}
                      onChange={e => setTargetTp(Number(e.target.value) || 20)}
                      className="w-14 px-2 py-1 rounded bg-[#05070c] border border-white/[0.1] text-emerald-300 font-mono"
                    />
                  </label>
                </>
              )}
              {(selectedId === 'markets' || selectedId === 'funding' || selectedId === 'spot' || selectedId === 'whales') && (
                <label className="inline-flex items-center gap-1.5 text-slate-400">
                  <span>Limit:</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={limit}
                    onChange={e => setLimit(Math.max(1, Math.min(100, Number(e.target.value) || 20)))}
                    className="w-16 px-2 py-1 rounded bg-[#05070c] border border-white/[0.1] text-white font-mono"
                  />
                </label>
              )}
              {selectedId === 'wallet' && (
                <label className="flex-1 min-w-[220px] inline-flex items-center gap-1.5 text-slate-400">
                  <span>Address:</span>
                  <input
                    value={address}
                    onChange={e => setAddress(e.target.value.trim())}
                    className="flex-1 px-2 py-1 rounded bg-[#05070c] border border-white/[0.1] text-white font-mono"
                  />
                </label>
              )}
            </div>
          </div>

          {/* Code Snippet Tabs */}
          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-hidden">
            <div className="px-3 py-2 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
                {(
                  [
                    ['js', 'JS Fetch'],
                    ['ts', 'TypeScript'],
                    ['widget', 'Embed Widget HTML'],
                    ['react', 'React Hook'],
                    ['python', 'Python'],
                    ['curl', 'cURL'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setLang(id)}
                    className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                      lang === id
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => copyText('snippet', snippet)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-white/[0.05] hover:bg-white/[0.1] text-slate-200"
              >
                {copiedKey === 'snippet' ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                <span>{copiedKey === 'snippet' ? 'Tersalin' : 'Salin Kode'}</span>
              </button>
            </div>
            <pre className="p-3 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-[220px] leading-relaxed bg-[#05070c]">
              <code>{snippet}</code>
            </pre>
          </div>

          {/* Live API Response Output */}
          {testResult && (
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-hidden">
              <div className="px-3 py-2 border-b border-white/[0.07] flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-2 font-mono">
                  <Terminal size={12} className="text-slate-400" />
                  <span className={testResult.ok ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                    HTTP {testResult.status || 'ERR'}
                  </span>
                  <span className="text-slate-500">{testResult.latencyMs}ms</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('resp', testResult.body)}
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  {copiedKey === 'resp' ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                  <span>{copiedKey === 'resp' ? 'Tersalin' : 'Salin JSON'}</span>
                </button>
              </div>
              <pre className="p-3 text-[10px] font-mono text-emerald-200/90 overflow-x-auto max-h-[240px] leading-relaxed bg-[#05070c]">
                <code>{testResult.body}</code>
              </pre>
            </div>
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
}
