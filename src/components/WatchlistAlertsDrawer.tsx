import { useMemo, useState } from 'react';
import {
  Bell,
  BellPlus,
  BellRing,
  Check,
  Search,
  Star,
  Trash2,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { fmtPx, pc, usd, type Market } from '../api';
import {
  ALERT_TYPE_LABELS,
  computeLiveMarketAiScore,
  playAlertChime,
  type AlertRule,
  type AlertRuleType,
  type ScanScoreMap,
  type TriggeredAlertEvent,
} from '../alertsStore';

interface WatchlistAlertsDrawerProps {
  open: boolean;
  onClose: () => void;
  markets: Market[];
  activeCoin: string;
  starred: string[];
  onToggleStar: (coin: string) => void;
  rules: AlertRule[];
  onAddRule: (rule: Omit<AlertRule, 'id' | 'createdAt' | 'active'>) => void;
  onToggleRule: (id: string) => void;
  onDeleteRule: (id: string) => void;
  history: TriggeredAlertEvent[];
  onClearHistory: () => void;
  onMarkAllRead: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  scanScores: ScanScoreMap;
  onPickCoin: (coin: string) => void;
}

export function WatchlistAlertsDrawer({
  open,
  onClose,
  markets,
  activeCoin,
  starred,
  onToggleStar,
  rules,
  onAddRule,
  onToggleRule,
  onDeleteRule,
  history,
  onClearHistory,
  onMarkAllRead,
  soundEnabled,
  onToggleSound,
  scanScores,
  onPickCoin,
}: WatchlistAlertsDrawerProps) {
  const [tab, setTab] = useState<'watchlist' | 'alerts' | 'history'>('watchlist');
  const [watchQuery, setWatchQuery] = useState('');

  // Alert creation form state
  const [formCoin, setFormCoin] = useState(activeCoin || 'BTC');
  const [formType, setFormType] = useState<AlertRuleType>('PRICE_ABOVE');
  const [formTarget, setFormTarget] = useState('');
  const [formRepeat, setFormRepeat] = useState(false);
  const [formNote, setFormNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const marketMap = useMemo(() => {
    const map = new Map<string, Market>();
    for (const m of markets) map.set(m.coin, m);
    return map;
  }, [markets]);

  const coinOptions = useMemo(() => {
    const base = [...markets]
      .sort((a, b) => b.vol - a.vol)
      .slice(0, 60)
      .map(m => m.coin);
    return Array.from(new Set([activeCoin, ...starred, 'BTC', 'ETH', 'SOL', ...base]));
  }, [markets, activeCoin, starred]);

  const starredMarkets = useMemo(() => {
    const list: Market[] = [];
    for (const c of starred) {
      const m = marketMap.get(c);
      if (m) list.push(m);
    }
    return list;
  }, [starred, marketMap]);

  const searchMatches = useMemo(() => {
    const q = watchQuery.trim().toLowerCase();
    if (!q) return [];
    return markets
      .filter(
        m =>
          !starred.includes(m.coin) &&
          (m.coin.toLowerCase().includes(q) || m.displayCoin.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [watchQuery, markets, starred]);

  const openQuickAlertForCoin = (coin: string) => {
    const m = marketMap.get(coin);
    setFormCoin(coin);
    setFormType('PRICE_ABOVE');
    setFormTarget(m ? String(Number((m.px * 1.02).toPrecision(6))) : '');
    setFormError(null);
    setFormSuccess(null);
    setTab('alerts');
  };

  const handleSubmitAlert = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);
    const val = Number(formTarget);
    if (!Number.isFinite(val) || val <= 0) {
      setFormError('Masukkan angka target yang valid (lebih dari 0).');
      return;
    }
    if ((formType === 'AI_SCORE_ABOVE' || formType === 'AI_SCORE_BELOW') && (val < 1 || val > 100)) {
      setFormError('Target Skor AI harus berada di antara 1 sampai 100.');
      return;
    }
    onAddRule({
      coin: formCoin,
      type: formType,
      target: val,
      repeat: formRepeat,
      note: formNote.trim().slice(0, 80) || undefined,
    });
    setFormTarget('');
    setFormNote('');
    setFormSuccess(`Alert ${formCoin} berhasil ditambahkan dan aktif memantau harga live.`);
  };

  const unreadCount = history.filter(h => !h.read).length;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex justify-end"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg h-full bg-[#090d14] border-l border-white/[0.1] shadow-2xl flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#070a10]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-400/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
              <BellRing size={16} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">
                Watchlist &amp; Alert Otomatis
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Tersimpan di browser lokal · Pantau harga &amp; skor sinyal AI live
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onToggleSound}
              title={soundEnabled ? 'Matikan suara alert' : 'Nyalakan suara alert'}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                soundEnabled
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                  : 'bg-white/[0.04] border-white/[0.08] text-slate-400 hover:text-white'
              }`}
            >
              {soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
              <span>{soundEnabled ? 'Suara On' : 'Mute'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06]"
              aria-label="Tutup panel alert"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="px-4 py-2 border-b border-white/[0.07] bg-[#080b12] flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setTab('watchlist')}
            className={`px-3 py-1.5 rounded-lg font-medium inline-flex items-center gap-1.5 transition-colors ${
              tab === 'watchlist'
                ? 'bg-amber-400/18 text-amber-200 border border-amber-400/40'
                : 'text-slate-400 hover:text-white border border-transparent'
            }`}
          >
            <Star size={12} />
            <span>Watchlist ({starred.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`px-3 py-1.5 rounded-lg font-medium inline-flex items-center gap-1.5 transition-colors ${
              tab === 'alerts'
                ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                : 'text-slate-400 hover:text-white border border-transparent'
            }`}
          >
            <Bell size={12} />
            <span>Alert ({rules.filter(r => r.active).length}/{rules.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('history');
              onMarkAllRead();
            }}
            className={`px-3 py-1.5 rounded-lg font-medium inline-flex items-center gap-1.5 transition-colors ${
              tab === 'history'
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                : 'text-slate-400 hover:text-white border border-transparent'
            }`}
          >
            <span>Riwayat ({history.length})</span>
            {unreadCount > 0 && (
              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-rose-500 text-white">
                {unreadCount}
              </span>
            )}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === 'watchlist' && (
            <div className="space-y-3">
              {/* Quick Add Search */}
              <div className="space-y-2">
                <div className="relative">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={watchQuery}
                    onChange={e => setWatchQuery(e.target.value)}
                    placeholder="Tambah koin ke Watchlist (mis. BTC, SUI, DOGE)..."
                    className="w-full pl-8 pr-8 py-2 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400/50"
                  />
                  {watchQuery && (
                    <button
                      type="button"
                      onClick={() => setWatchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                {searchMatches.length > 0 && (
                  <div className="rounded-lg border border-white/[0.08] bg-[#0d121c] divide-y divide-white/[0.05]">
                    {searchMatches.map(m => (
                      <div
                        key={m.coin}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-white">{m.coin}</span>{' '}
                          <span className="text-[11px] text-slate-400">${fmtPx(m.px)}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onToggleStar(m.coin);
                            setWatchQuery('');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-400/15 hover:bg-amber-400/25 text-amber-200 border border-amber-400/35 text-[11px] font-semibold"
                        >
                          <Star size={11} />
                          <span>Simpan</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {starredMarkets.length === 0 ? (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-8 text-center text-xs text-slate-400">
                  Watchlist masih kosong. Klik bintang di daftar koin atau cari simbol di atas.
                </div>
              ) : (
                <div className="space-y-2">
                  {starredMarkets.map(m => {
                    const ai = computeLiveMarketAiScore(m, scanScores);
                    const coinAlertCount = rules.filter(r => r.coin === m.coin && r.active).length;
                    return (
                      <div
                        key={m.coin}
                        className="rounded-xl border border-white/[0.08] bg-[#0b1019] p-3 hover:border-white/[0.15] transition-colors space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onPickCoin(m.coin);
                              onClose();
                            }}
                            className="text-left min-w-0 flex-1"
                          >
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-bold text-white">{m.displayCoin}</span>
                              <span className="text-[10px] font-mono text-slate-500">
                                {m.dexLabel}
                              </span>
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                                  ai.score >= 62
                                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                                    : ai.score <= 38
                                    ? 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                                    : 'bg-white/[0.04] border-white/[0.09] text-slate-300'
                                }`}
                              >
                                AI {ai.score}/100 {ai.source === 'SCANNER' ? '★' : ''}
                              </span>
                              {coinAlertCount > 0 && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-400/35">
                                  {coinAlertCount} alert
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                              Vol {usd(m.vol)} · Funding APR{' '}
                              <span className={m.fundingApr > 20 ? 'text-amber-300' : 'text-slate-300'}>
                                {m.fundingApr >= 0 ? '+' : ''}
                                {m.fundingApr.toFixed(1)}%
                              </span>
                            </div>
                          </button>

                          <div className="text-right tabular-nums shrink-0">
                            <div className="text-sm font-bold text-white">${fmtPx(m.px)}</div>
                            <div className={`text-[11px] font-medium ${pc(m.chg)}`}>
                              {m.chg >= 0 ? '+' : ''}
                              {m.chg.toFixed(2)}%
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.05] text-[11px]">
                          <button
                            type="button"
                            onClick={() => openQuickAlertForCoin(m.coin)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-400/30 font-medium"
                          >
                            <BellPlus size={12} />
                            <span>Pasang Alert</span>
                          </button>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                onPickCoin(m.coin);
                                onClose();
                              }}
                              className="px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 font-medium"
                            >
                              Buka Chart
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleStar(m.coin)}
                              title="Hapus dari Watchlist"
                              className="p-1.5 rounded-md text-amber-300 hover:bg-rose-500/15 hover:text-rose-300 transition-colors"
                            >
                              <Star size={13} className="fill-amber-300" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'alerts' && (
            <div className="space-y-4">
              {/* Create Alert Form */}
              <form
                onSubmit={handleSubmitAlert}
                className="rounded-xl border border-sky-400/25 bg-[#0b1019] p-3.5 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white flex items-center gap-1.5">
                    <BellPlus size={14} className="text-sky-400" />
                    Buat Alert Harga atau Sinyal AI
                  </span>
                  <button
                    type="button"
                    onClick={() => playAlertChime('up')}
                    className="text-[10px] text-sky-300 hover:underline"
                  >
                    Tes Suara
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400">Koin</span>
                    <select
                      value={formCoin}
                      onChange={e => setFormCoin(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#070a10] border border-white/[0.1] text-white focus:outline-none focus:border-sky-400/50"
                    >
                      {coinOptions.map(c => (
                        <option key={c} value={c} className="bg-[#090d14]">
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400">Target</span>
                    <input
                      type="number"
                      step="any"
                      value={formTarget}
                      onChange={e => setFormTarget(e.target.value)}
                      placeholder={
                        formType.startsWith('AI_')
                          ? 'Contoh: 70'
                          : formType === 'CHG_PCT_ABS'
                          ? 'Contoh: 5'
                          : marketMap.get(formCoin)
                          ? String(marketMap.get(formCoin)!.px)
                          : 'Masukkan harga'
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#070a10] border border-white/[0.1] text-white tabular-nums focus:outline-none focus:border-sky-400/50"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Kondisi Pemicu</span>
                  <select
                    value={formType}
                    onChange={e => setFormType(e.target.value as AlertRuleType)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#070a10] border border-white/[0.1] text-white focus:outline-none focus:border-sky-400/50"
                  >
                    {(Object.keys(ALERT_TYPE_LABELS) as AlertRuleType[]).map(k => (
                      <option key={k} value={k} className="bg-[#090d14]">
                        {ALERT_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-400">Catatan singkat (opsional)</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={formNote}
                    onChange={e => setFormNote(e.target.value)}
                    placeholder="Contoh: Area breakout atau ambil untung"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#070a10] border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formRepeat}
                      onChange={e => setFormRepeat(e.target.checked)}
                      className="accent-sky-400"
                    />
                    <span>Ulangi tiap 10 menit</span>
                  </label>

                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-semibold bg-sky-500/25 hover:bg-sky-500/35 text-sky-100 border border-sky-400/50 transition-colors"
                  >
                    <Check size={13} />
                    <span>Aktifkan Alert</span>
                  </button>
                </div>

                {formError && (
                  <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
                    {formError}
                  </div>
                )}
                {formSuccess && (
                  <div className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-2.5 py-1.5">
                    {formSuccess}
                  </div>
                )}
              </form>

              {/* Active / Paused Rules List */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Daftar Alert ({rules.length})
                </div>
                {rules.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-6 text-center text-xs text-slate-400">
                    Belum ada aturan alert. Buat satu di form atas agar aplikasi otomatis memberi notifikasi &amp; suara saat target tercapai.
                  </div>
                ) : (
                  rules.map(rule => {
                    const m = marketMap.get(rule.coin);
                    const ai = m ? computeLiveMarketAiScore(m, scanScores) : null;
                    const currentReadout = !m
                      ? '—'
                      : rule.type === 'PRICE_ABOVE' || rule.type === 'PRICE_BELOW'
                      ? `$${fmtPx(m.px)}`
                      : rule.type === 'CHG_PCT_ABS'
                      ? `${m.chg >= 0 ? '+' : ''}${m.chg.toFixed(2)}%`
                      : `AI ${ai?.score ?? 50}/100`;
                    const targetReadout =
                      rule.type === 'PRICE_ABOVE' || rule.type === 'PRICE_BELOW'
                        ? `$${fmtPx(rule.target)}`
                        : rule.type === 'CHG_PCT_ABS'
                        ? `±${rule.target}%`
                        : `${rule.target}/100`;

                    return (
                      <div
                        key={rule.id}
                        className={`rounded-lg border p-3 text-xs flex items-start justify-between gap-2 transition-colors ${
                          rule.active
                            ? 'border-white/[0.09] bg-[#0b1019]'
                            : 'border-white/[0.05] bg-white/[0.015] opacity-65'
                        }`}
                      >
                        <div className="space-y-0.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-white">{rule.coin}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-300">
                              {ALERT_TYPE_LABELS[rule.type]}
                            </span>
                            {rule.repeat && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                                Ulang 10m
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-300 tabular-nums">
                            Target: <strong className="text-white">{targetReadout}</strong> · Live:{' '}
                            <span className="text-emerald-300">{currentReadout}</span>
                          </div>
                          {rule.note && (
                            <div className="text-[10px] text-slate-400 italic">{rule.note}</div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onToggleRule(rule.id)}
                            className={`px-2 py-1 rounded text-[10px] font-semibold border transition-colors ${
                              rule.active
                                ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                                : 'bg-white/[0.05] border-white/[0.1] text-slate-400'
                            }`}
                          >
                            {rule.active ? 'Aktif' : 'Pause'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRule(rule.id)}
                            className="p-1.5 rounded text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition-colors"
                            aria-label="Hapus alert"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-3">
              {history.length > 0 && (
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">
                    Menampilkan {history.length} pemicu alert terbaru
                  </span>
                  <button
                    type="button"
                    onClick={onClearHistory}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/[0.04] hover:bg-rose-500/20 text-slate-300 hover:text-rose-200 border border-white/[0.08]"
                  >
                    <Trash2 size={11} />
                    <span>Bersihkan Riwayat</span>
                  </button>
                </div>
              )}

              {history.length === 0 ? (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-8 text-center text-xs text-slate-400">
                  Belum ada alert yang terpicu. Saat target harga atau skor AI tersentuh, notifikasi banner dan riwayatnya akan muncul di sini.
                </div>
              ) : (
                <div className="space-y-2">
                  {history.map(ev => (
                    <div
                      key={ev.id}
                      className={`rounded-lg border p-3 text-xs space-y-1 ${
                        ev.tone === 'up'
                          ? 'border-emerald-400/35 bg-emerald-500/[0.07]'
                          : ev.tone === 'down'
                          ? 'border-rose-400/35 bg-rose-500/[0.07]'
                          : 'border-sky-400/35 bg-sky-500/[0.07]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white flex items-center gap-1.5">
                          {ev.tone === 'up' && <TrendingUp size={13} className="text-emerald-400" />}
                          {ev.tone === 'down' && <TrendingDown size={13} className="text-rose-400" />}
                          <span>{ev.coin}</span>
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                          {new Date(ev.ts).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-200">{ev.message}</p>
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            onPickCoin(ev.coin);
                            onClose();
                          }}
                          className="text-[11px] font-semibold text-sky-300 hover:underline"
                        >
                          Buka Chart {ev.coin} →
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
