import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { auth } from '../firebase';

export interface ApiKeyManagerPanelProps {
  userEmail: string | null;
  userVerified: boolean;
  onSignInGoogle?: () => void;
  authBusy?: boolean;
}

interface DeveloperApiKeyMeta {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  requestsCount: number;
}

const SCOPE_OPTIONS: Array<{ id: string; label: string; desc: string }> = [
  { id: 'markets', label: 'markets', desc: 'Perp, Spot & Funding' },
  { id: 'orderbook', label: 'orderbook', desc: 'Distribusi L2 Book' },
  { id: 'signals', label: 'signals', desc: 'AI & Quant Signals' },
  { id: 'wallet', label: 'wallet', desc: 'Wallet & Dev HYPE' },
  { id: 'onchain', label: 'onchain', desc: 'Whale, EVM & Validator' },
];

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Belum dipakai';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ApiKeyManagerPanel({
  userEmail,
  userVerified,
  onSignInGoogle,
  authBusy = false,
}: ApiKeyManagerPanelProps) {
  const [keys, setKeys] = useState<DeveloperApiKeyMeta[]>([]);
  const [maxKeys, setMaxKeys] = useState(15);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'markets',
    'orderbook',
    'signals',
    'wallet',
    'onchain',
  ]);
  const [newPlainSecret, setNewPlainSecret] = useState<{
    name: string;
    apiKey: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const isSignedInVerified = Boolean(userEmail && userVerified);

  const getTokenHeaders = useCallback(async (withJson = false) => {
    const user = auth.currentUser;
    if (!user) throw new Error('Silakan login dengan akun Google terlebih dahulu.');
    const token = await user.getIdToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    if (withJson) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }, []);

  const fetchKeys = useCallback(async () => {
    if (!isSignedInVerified) {
      setKeys([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const headers = await getTokenHeaders();
      const res = await fetch('/api/v1/keys', { headers });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal memuat daftar API key.');
      }
      setKeys(Array.isArray(json.data) ? json.data : []);
      if (typeof json.maxKeys === 'number') setMaxKeys(json.maxKeys);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghubungi server API key.');
    } finally {
      setLoading(false);
    }
  }, [getTokenHeaders, isSignedInVerified]);

  useEffect(() => {
    void fetchKeys();
  }, [fetchKeys]);

  const toggleScope = (scopeId: string) => {
    setSelectedScopes(prev =>
      prev.includes(scopeId) ? prev.filter(s => s !== scopeId) : [...prev, scopeId]
    );
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError('Nama aplikasi/key minimal 2 karakter.');
      return;
    }
    if (selectedScopes.length === 0) {
      setError('Pilih minimal 1 scope akses data.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const headers = await getTokenHeaders(true);
      const res = await fetch('/api/v1/keys', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: trimmed, scopes: selectedScopes }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal membuat API key baru.');
      }
      if (json.apiKey && json.key) {
        setNewPlainSecret({ name: json.key.name, apiKey: json.apiKey });
        setKeys(prev => [json.key as DeveloperApiKeyMeta, ...prev]);
        setName('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat API key.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const headers = await getTokenHeaders();
      const res = await fetch(`/api/v1/keys/${encodeURIComponent(id)}/toggle`, {
        method: 'PATCH',
        headers,
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal mengubah status API key.');
      }
      if (json.key) {
        setKeys(prev => prev.map(k => (k.id === id ? (json.key as DeveloperApiKeyMeta) : k)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteKey = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const headers = await getTokenHeaders();
      const res = await fetch(`/api/v1/keys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers,
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal menghapus API key.');
      }
      setKeys(prev => prev.filter(k => k.id !== id));
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus API key.');
    } finally {
      setBusyId(null);
    }
  };

  const copyText = (id: string, value: string) => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    });
  };

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://YOUR_HYPERSCOPE_URL';

  if (!isSignedInVerified) {
    return (
      <div className="rounded-xl border border-amber-400/25 bg-amber-500/[0.04] p-5 text-center space-y-3">
        <div className="w-10 h-10 rounded-full bg-amber-400/15 border border-amber-400/35 text-[#F5C451] flex items-center justify-center mx-auto">
          <KeyRound size={18} />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <h3 className="text-sm font-bold text-white">Manajemen API Key Developer</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            Login dengan akun Google terverifikasi untuk membuat, membatasi scope, memantau pemakaian, dan mencabut API key kustom (rate limit 300 req/menit) bagi aplikasi pihak ketiga.
          </p>
        </div>
        {onSignInGoogle && (
          <button
            type="button"
            disabled={authBusy}
            onClick={onSignInGoogle}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-[#F5C451] hover:bg-amber-300 text-slate-950 disabled:opacity-50 transition-colors"
          >
            {authBusy ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
            <span>{userEmail ? 'Verifikasi & Login Ulang Google' : 'Login dengan Google'}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Summary */}
      <div className="rounded-lg border border-amber-400/25 bg-amber-500/[0.04] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <KeyRound size={15} className="text-[#F5C451] shrink-0" />
            <span className="font-bold text-white">Manajemen API Key Kustom</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/35">
              300 req/mnt · SHA-256 Hashed
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            Akun: <span className="text-slate-200 font-mono">{userEmail}</span> · {keys.length}/{maxKeys} kunci aktif/tersimpan.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void fetchKeys()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border border-white/[0.1] disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          <span>Muat Ulang</span>
        </button>
      </div>

      {/* Inline Error */}
      {error && (
        <div className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* One-time Secret Reveal Banner */}
      {newPlainSecret && (
        <div className="rounded-xl border border-emerald-400/45 bg-emerald-500/10 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
              <ShieldCheck size={15} />
              <span>API Key &ldquo;{newPlainSecret.name}&rdquo; Berhasil Dibuat</span>
            </div>
            <button
              type="button"
              onClick={() => setNewPlainSecret(null)}
              className="text-[11px] text-slate-400 hover:text-white underline"
            >
              Saya sudah menyimpannya
            </button>
          </div>
          <p className="text-[11px] text-amber-200/90">
            Salin sekarang — kunci ini hanya ditampilkan satu kali. Server hanya menyimpan nilai hash sehingga kunci tidak dapat dilihat kembali setelah ditutup.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 min-w-[220px] rounded-lg bg-[#05070c] border border-emerald-400/30 px-3 py-2 text-xs font-mono text-emerald-200 break-all">
              {newPlainSecret.apiKey}
            </code>
            <button
              type="button"
              onClick={() => copyText('new-secret', newPlainSecret.apiKey)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-emerald-400 hover:bg-emerald-300 text-slate-950 transition-colors"
            >
              {copiedId === 'new-secret' ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedId === 'new-secret' ? 'Tersalin' : 'Salin Key'}</span>
            </button>
          </div>
          <div className="rounded-lg bg-[#05070c] border border-white/[0.08] px-3 py-2 flex items-center justify-between gap-2">
            <code className="text-[10px] font-mono text-slate-300 truncate">
              curl -H &quot;X-API-Key: {newPlainSecret.apiKey}&quot; &quot;{origin}/api/v1/signals/BTC?tf=1h&quot;
            </code>
            <button
              type="button"
              onClick={() =>
                copyText(
                  'new-curl',
                  `curl -H "X-API-Key: ${newPlainSecret.apiKey}" "${origin}/api/v1/signals/BTC?tf=1h"`
                )
              }
              className="text-[10px] text-sky-300 hover:text-sky-200 shrink-0 font-medium"
            >
              {copiedId === 'new-curl' ? 'Tersalin' : 'Salin cURL'}
            </button>
          </div>
        </div>
      )}

      {/* Create Key Form */}
      <form
        onSubmit={e => void handleCreateKey(e)}
        className="rounded-xl border border-white/[0.08] bg-[#080b12] p-3.5 space-y-3"
      >
        <div className="text-xs font-semibold text-white">Buat API Key Baru</div>
        <div className="flex flex-wrap items-end gap-2.5">
          <label className="flex-1 min-w-[200px] space-y-1 text-[11px] text-slate-400">
            <span>Nama Aplikasi / Integrasi</span>
            <input
              type="text"
              value={name}
              maxLength={48}
              onChange={e => setName(e.target.value)}
              placeholder="Contoh: Bot Telegram Signals, Dashboard Portfolio"
              className="w-full px-3 py-2 rounded-lg bg-[#05070c] border border-white/[0.1] text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-400/50"
            />
          </label>
          <button
            type="submit"
            disabled={creating || keys.length >= maxKeys}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-[#F5C451] hover:bg-amber-300 text-slate-950 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {creating ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
            <span>Buat API Key</span>
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
            Izin Scope Data (Read-Only)
          </div>
          <div className="flex flex-wrap gap-2">
            {SCOPE_OPTIONS.map(scope => {
              const checked = selectedScopes.includes(scope.id);
              return (
                <button
                  key={scope.id}
                  type="button"
                  onClick={() => toggleScope(scope.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] transition-colors ${
                    checked
                      ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                      : 'bg-[#05070c] border-white/[0.08] text-slate-400 hover:border-white/[0.18]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      checked ? 'bg-emerald-400' : 'bg-slate-600'
                    }`}
                  />
                  <span className="font-mono font-semibold">{scope.label}</span>
                  <span className="text-[10px] text-slate-400 hidden sm:inline">
                    · {scope.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </form>

      {/* Existing Keys List */}
      <div className="rounded-xl border border-white/[0.08] bg-[#080b12] overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex items-center justify-between text-xs">
          <span className="font-semibold text-white">Daftar API Key Anda</span>
          <span className="text-[11px] font-mono text-slate-400">
            {keys.filter(k => k.active).length} aktif
          </span>
        </div>

        {loading && keys.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <Loader2 size={14} className="animate-spin text-amber-400" />
            <span>Memuat API key...</span>
          </div>
        ) : keys.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Belum ada API key kustom. Buat satu di atas untuk mulai mengintegrasikan data HyperScope.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {keys.map(k => (
              <div
                key={k.id}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-white">{k.name}</span>
                    <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-sky-300 border border-white/[0.08]">
                      {k.keyPrefix}
                    </code>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                        k.active
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                          : 'bg-slate-500/15 text-slate-400 border-white/[0.1]'
                      }`}
                    >
                      {k.active ? 'AKTIF' : 'NONAKTIF'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {k.scopes.map(s => (
                      <span
                        key={s}
                        className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-400/10 text-[#F5C451] border border-amber-400/25"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                  <div className="text-[10px] text-slate-500 flex flex-wrap gap-3 font-mono">
                    <span>Dibuat: {formatDateTime(k.createdAt)}</span>
                    <span>Terakhir dipakai: {formatDateTime(k.lastUsedAt)}</span>
                    <span className="text-slate-300">
                      Request: {k.requestsCount.toLocaleString('id-ID')}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === k.id}
                    onClick={() => void handleToggleActive(k.id)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                      k.active
                        ? 'bg-white/[0.04] hover:bg-white/[0.09] text-slate-200 border-white/[0.1]'
                        : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-400/35'
                    }`}
                  >
                    {busyId === k.id ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      <Power size={11} />
                    )}
                    <span>{k.active ? 'Nonaktifkan' : 'Aktifkan'}</span>
                  </button>

                  {confirmDeleteId === k.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyId === k.id}
                        onClick={() => void handleDeleteKey(k.id)}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-rose-500 hover:bg-rose-400 text-white"
                      >
                        Hapus
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1.5 rounded-lg text-[11px] text-slate-400 hover:text-white"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(k.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-400/25 transition-colors"
                      title="Hapus API Key"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Integration Example */}
      <div className="rounded-lg border border-white/[0.07] bg-[#05070c] p-3 space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-slate-400 font-medium">Contoh Autentikasi Header (Backend / Bot / Web)</span>
          <button
            type="button"
            onClick={() =>
              copyText(
                'header-sample',
                `curl -sS -H "X-API-Key: hs_live_KEY_ANDA" "${origin}/api/v1/markets?limit=10"`
              )
            }
            className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
          >
            {copiedId === 'header-sample' ? <Check size={11} /> : <Copy size={11} />}
            <span>{copiedId === 'header-sample' ? 'Tersalin' : 'Salin'}</span>
          </button>
        </div>
        <pre className="text-[10px] font-mono text-slate-300 overflow-x-auto">
          <code>{`curl -sS -H "X-API-Key: hs_live_KEY_ANDA" "${origin}/api/v1/markets?limit=10"`}</code>
        </pre>
      </div>
    </div>
  );
}
