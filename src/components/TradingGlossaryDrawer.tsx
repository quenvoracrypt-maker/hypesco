import { useMemo, useState } from 'react';
import { BookOpen, Search, X } from 'lucide-react';

interface TradingGlossaryDrawerProps {
  open: boolean;
  onClose: () => void;
}

type GlossaryCategory =
  | 'Semua'
  | 'Indikator'
  | 'Derivatif'
  | 'AI & Quant'
  | 'Risiko'
  | 'On-Chain';

interface GlossaryTerm {
  id: string;
  term: string;
  shortTag: string;
  category: Exclude<GlossaryCategory, 'Semua'>;
  casual: string;
  proNumbers: string;
  example: string;
}

const TERMS: GlossaryTerm[] = [
  {
    id: 'rsi',
    term: 'RSI (Relative Strength Index)',
    shortTag: 'Tenaga Beli/Jual',
    category: 'Indikator',
    casual:
      'Anggap seperti termometer "capek"-nya harga. Kalau sudah terlalu tinggi berarti banyak orang keburu nafsu beli (rawan koreksi), kalau terlalu rendah berarti sudah terlalu panik jual (rawan mantul).',
    proNumbers:
      'Periode standar: RSI(14), rentang 0–100. >70 = Overbought (jenuh beli), <30 = Oversold (jenuh jual), 45–65 = zona momentum sehat saat uptrend.',
    example:
      'Saat BTC naik tajam dan RSI(14) = 78, trader biasanya hindari kejar LONG di pucuk — tunggu pullback atau cek divergensi bearish.',
  },
  {
    id: 'ema-sma',
    term: 'EMA & SMA (Moving Average)',
    shortTag: 'Arah Tren Rata-rata',
    category: 'Indikator',
    casual:
      'Garis halus harga rata-rata supaya kita tidak tertipu naik-turun sesaat. EMA lebih cepat bereaksi ke harga terbaru, sedangkan SMA memberi bobot sama ke semua candle.',
    proNumbers:
      'Golden Cross: EMA/SMA pendek (20) memotong ke atas panjang (50/200). Death Cross: kebalikannya. Spread % = ((MA_pendek − MA_panjang) / MA_panjang) × 100.',
    example:
      'Di HyperScope, sinyal LONG hanya muncul jika EMA(20) > EMA(50) dan SMA crossover bernilai 1 agar searah tren utama.',
  },
  {
    id: 'funding-apr',
    term: 'Funding APR',
    shortTag: 'Biaya Ramai Long/Short',
    category: 'Derivatif',
    casual:
      'Iuran antar pemain supaya harga Futures tidak melenceng jauh dari harga asli (Spot). Positif berarti pembeli (Long) terlalu ramai dan membayar penjual (Short); negatif berarti sebaliknya.',
    proNumbers:
      'Hyperliquid dihitung per jam. Funding APR ≈ rate_1h × 24 × 365. Normal: −10% s/d +18%. Ekstrem panas: >+30% (rawan long squeeze) atau <−15% (rawan short squeeze).',
    example:
      'Jika SOL Funding APR +48%, terlalu banyak trader pakai Long ber-leverage — penurunan tipis saja bisa memicu likuidasi beruntun.',
  },
  {
    id: 'oi',
    term: 'Open Interest (OI)',
    shortTag: 'Uang Aktif di Kontrak',
    category: 'Derivatif',
    casual:
      'Total nilai posisi Long dan Short yang masih terbuka (belum ditutup). Kalau harga naik dibarengi OI naik, artinya ada uang baru ikut mendorong tren.',
    proNumbers:
      'Harga ↑ + OI ↑ = Konfirmasi tren naik kuat. Harga ↑ + OI ↓ = Short covering (rawan cepat habis). Turnover = Volume 24j / OI (>3x = spekulasi tinggi).',
    example:
      'Lonjakan harga ETH +4% saat OI turun drastis sering hanya berasal dari Short yang panik tutup posisi, bukan pembeli baru.',
  },
  {
    id: 'atr',
    term: 'ATR (Average True Range)',
    shortTag: 'Ukuran Guncangan',
    category: 'Indikator',
    casual:
      'Mengukur seberapa "liar" harga bergerak rata-rata per candle. Berguna supaya Stop Loss kita tidak kependekan lalu tersenggol noise normal pasar.',
    proNumbers:
      'ATR(14) dalam USD atau % harga. Stop Loss umum dipasang 1.2×–1.8× ATR dari harga entry; Take Profit minimal 2×–3× jarak SL.',
    example:
      'Jika BTC di $90,000 dan ATR(14) = $700, SL aman sekitar $1,050 (1.5× ATR) supaya tidak mudah kena wick normal.',
  },
  {
    id: 'rr',
    term: 'Risk / Reward Ratio (R:R)',
    shortTag: 'Banding Untung vs Rugi',
    category: 'Risiko',
    casual:
      'Perbandingan antara risiko yang siap kamu tanggung dengan target untung yang dikejar. Semakin bagus rasionya, kamu tetap bisa cuan meski tidak selalu menang.',
    proNumbers:
      'R:R = |TP − Entry| / |Entry − SL|. Breakeven Win Rate = 1 / (1 + R:R). Pada R:R 2.5x, cukup win rate >28.6% untuk impas sebelum fee.',
    example:
      'Risiko $20 untuk target untung $50 berarti R:R = 2.5x — kalah 2 kali masih tertutup 1 kali menang.',
  },
  {
    id: 'leverage-liq',
    term: 'Leverage & Harga Likuidasi',
    shortTag: 'Daya Ungkit & Batas Aman',
    category: 'Risiko',
    casual:
      'Leverage itu seperti pinjaman tambahan untuk memperbesar ukuran posisi dari modal kecil. Semakin besar angkanya, semakin dekat titik "habis modal" (likuidasi) kalau harga salah arah.',
    proNumbers:
      'Estimasi jarak likuidasi (Isolated): ≈ (100% / Leverage) − Maintenance Margin. Pada 10x, gerak lawan ~9–9.5% sudah berisiko likuidasi; selalu pastikan SL lebih dekat dari likuidasi.',
    example:
      'Dengan modal $100 di leverage 5x, kamu memegang posisi $500. Setiap harga bergerak +2%, ROE modalmu +10% (sebelum fee).',
  },
  {
    id: 'slippage',
    term: 'Slippage (bps)',
    shortTag: 'Selisih Eksekusi Order',
    category: 'Derivatif',
    casual:
      'Selisih kecil antara harga yang kita lihat di layar dengan harga asli saat order benar-benar terisi — biasanya karena pasar lagi kencang atau orderbook tipis.',
    proNumbers:
      '1 bps = 0.01%. HyperScope memodelkan default fee 4.5 bps taker + slippage 2.0 bps di backtest agar hasil simulasi realistis.',
    example:
      'Saat berita besar rilis, slippage BTC bisa naik dari 1 bps ke 8 bps sehingga profit strategi scalping tipis jadi tergerus.',
  },
  {
    id: 'walk-forward',
    term: 'Walk-Forward & Overfitting',
    shortTag: 'Uji Kejujuran AI',
    category: 'AI & Quant',
    casual:
      'Overfitting itu seperti murid yang cuma hafal kunci jawaban ujian lama tapi bingung saat soal diganti. Walk-Forward menguji AI secara berurutan di data masa depan yang belum pernah dilihatnya.',
    proNumbers:
      'HyperScope memakai 3-Fold Expanding Walk-Forward Validation. Jika selisih akurasi Train vs Out-of-Sample (OOS) > 10%, risiko overfitting dianggap tinggi.',
    example:
      'Strategi dengan return backtest +120% tapi OOS negatif menandakan parameter terlalu dipaksa cocok dengan masa lalu.',
  },
  {
    id: 'profit-factor',
    term: 'Profit Factor & Max Drawdown',
    shortTag: 'Kesehatan Performa',
    category: 'AI & Quant',
    casual:
      'Profit Factor menanyakan: dari setiap $1 yang hilang, berapa dolar yang berhasil didapat? Max Drawdown mengukur penurunan saldo terdalam dari titik tertingginya.',
    proNumbers:
      'Profit Factor = Gross Profit / |Gross Loss|. Target sehat: ≥ 1.50. Max Drawdown = max((Peak − Equity) / Peak) × 100%.',
    example:
      'Win rate 45% tetap sangat bagus jika Profit Factor 1.85 dan Max Drawdown terkendali di bawah 12%.',
  },
  {
    id: 'whale-skew',
    term: 'Whale Long/Short Skew',
    shortTag: 'Arah Dompet Besar',
    category: 'On-Chain',
    casual:
      'Menunjukkan ke mana condongnya taruhan para trader bermodal raksasa (whale) di Hyperliquid L1 — apakah mayoritas lagi pasang naik atau turun.',
    proNumbers:
      'Skew % = ((Whale Long USD − Whale Short USD) / Total USD) × 100. >+30% bias beli kuat, <−30% bias jual kuat.',
    example:
      'Jika skor AI tinggi dan posisi whale BTC condong +45% Long, kedua data saling mendukung (konfluensi).',
  },
  {
    id: 'calldata-rpc',
    term: 'ABI Calldata & RPC HTTPS',
    shortTag: 'Keamanan Web3',
    category: 'On-Chain',
    casual:
      'RPC adalah "jembatan internet" untuk bicara ke blockchain, sedangkan calldata adalah pesan terenkode yang dikirim ke smart contract. Wajib pakai HTTPS agar aman dari penyadapan atau server palsu.',
    proNumbers:
      'HyperScope memblokir endpoint non-HTTPS, localhost, RFC1918 (10.x/192.168.x), & metadata cloud (169.254.x) lewat proteksi anti-SSRF.',
    example:
      'Sebelum kirim transaksi ke Polygon Amoy AIOracle (Chain ID 80002), jalankan Mode Cek Aman (Read-Only) tanpa gas.',
  },
];

const CATEGORIES: GlossaryCategory[] = [
  'Semua',
  'Indikator',
  'Derivatif',
  'AI & Quant',
  'Risiko',
  'On-Chain',
];

export function TradingGlossaryDrawer({ open, onClose }: TradingGlossaryDrawerProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GlossaryCategory>('Semua');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TERMS.filter(item => {
      if (category !== 'Semua' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.term.toLowerCase().includes(q) ||
        item.shortTag.toLowerCase().includes(q) ||
        item.casual.toLowerCase().includes(q) ||
        item.proNumbers.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [query, category]);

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
        <div className="px-4 py-3.5 border-b border-white/[0.08] bg-[#070a10] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-400/35 flex items-center justify-center text-sky-400 shrink-0">
              <BookOpen size={16} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">
                Kamus Istilah Trading &amp; AI
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Bahasa santai ramah pemula + angka patokan trader pro
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06]"
            aria-label="Tutup kamus istilah"
          >
            <X size={16} />
          </button>
        </div>

        {/* Search + Category Filters */}
        <div className="px-4 py-3 border-b border-white/[0.07] bg-[#080b12] space-y-2.5">
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Cari istilah (RSI, Funding, Likuidasi, Drawdown...)"
              className="w-full pl-8 pr-8 py-2 rounded-lg bg-white/[0.04] border border-white/[0.09] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {CATEGORIES.map(cat => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1 rounded-md border transition-colors ${
                  category === cat
                    ? 'bg-sky-500/20 border-sky-400/45 text-sky-200 font-semibold'
                    : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Terms List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-8 text-center text-xs text-slate-400">
              Tidak ada istilah yang cocok dengan pencarian &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map(item => (
              <article
                key={item.id}
                className="rounded-xl border border-white/[0.08] bg-[#0b1019] p-3.5 space-y-2.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-white leading-snug">{item.term}</h3>
                    <div className="text-[11px] text-emerald-300 mt-0.5">{item.shortTag}</div>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/[0.05] text-slate-300 border border-white/[0.08] shrink-0">
                    {item.category}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                    Penjelasan Santai
                  </div>
                  <p className="text-[12px] text-slate-200 leading-relaxed">{item.casual}</p>
                </div>

                <div className="rounded-lg border border-amber-400/20 bg-amber-400/[0.05] px-2.5 py-2 space-y-0.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                    Angka &amp; Patokan Pro
                  </div>
                  <p className="text-[11px] text-amber-100/90 leading-relaxed font-mono">
                    {item.proNumbers}
                  </p>
                </div>

                <div className="text-[11px] text-slate-400 leading-relaxed border-t border-white/[0.05] pt-2">
                  <strong className="text-slate-200">Contoh:</strong> {item.example}
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
