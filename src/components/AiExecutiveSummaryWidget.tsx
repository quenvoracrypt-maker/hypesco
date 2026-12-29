import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  BrainCircuit,
  Check,
  CheckCircle2,
  Copy,
  Flame,
  Layers,
  PauseCircle,
  Sliders,
  TrendingDown,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import {
  fmtPx,
  usd,
  type L2BookData,
  type Market,
  type WhaleConcentrationSummary,
} from '../api';
import {
  computeGlobalMarketSentiment,
  DEFAULT_AI_WEIGHTS,
  DEFAULT_LOCAL_AI_SETTINGS,
  synthesizeCustomAiAnalysis,
  type AutoTradeSetup,
  type CustomAiRule,
  type CustomAiWeights,
  type LocalAiSettings,
  type OnChainTrainedModel,
  type OrderflowSnapshot,
  type ParsedCandle,
  type RsiDivergenceSignal,
  type TrendAnalysis,
} from '../indicators';

interface AiExecutiveSummaryWidgetProps {
  coin: string;
  tf: string;
  lang: 'id' | 'en';
  onChangeLang: (next: 'id' | 'en') => void;
  midPrice: number;
  market?: Market;
  markets: Market[];
  candles?: ParsedCandle[];
  trainedModel?: OnChainTrainedModel | null;
  analysis: TrendAnalysis;
  autoPlan: AutoTradeSetup;
  orderflow: OrderflowSnapshot;
  book: L2BookData | null;
  rsi: number | null;
  macdHist: number | null;
  ema20Value?: number | null;
  divergence: RsiDivergenceSignal | null;
  whaleSummary: WhaleConcentrationSummary | null;
  whaleLoading: boolean;
  weights?: CustomAiWeights;
  localSettings?: LocalAiSettings;
  customRules?: CustomAiRule[];
  targetRoePct: number;
  planNetRoePct: number;
  planRr: number;
  planLev: number;
  slSafeBeforeLiq: boolean;
  onSyncAutoToPlanner: () => void;
  onOpenSettings: () => void;
}

export function AiExecutiveSummaryWidget({
  coin,
  tf,
  lang,
  onChangeLang,
  midPrice,
  market,
  markets,
  candles,
  trainedModel = null,
  analysis,
  autoPlan,
  orderflow,
  book,
  rsi,
  macdHist,
  ema20Value = null,
  divergence,
  whaleSummary,
  whaleLoading,
  weights = DEFAULT_AI_WEIGHTS,
  localSettings = DEFAULT_LOCAL_AI_SETTINGS,
  customRules = [],
  targetRoePct,
  planNetRoePct,
  planRr,
  planLev,
  slSafeBeforeLiq,
  onSyncAutoToPlanner,
  onOpenSettings,
}: AiExecutiveSummaryWidgetProps) {
  const [copied, setCopied] = useState(false);
  const [showGlossary, setShowGlossary] = useState(false);

  const globalSentiment = useMemo(() => computeGlobalMarketSentiment(markets), [markets]);

  const ai = useMemo(
    () =>
      synthesizeCustomAiAnalysis({
        coin,
        tf,
        midPrice,
        market,
        markets,
        globalSentiment,
        analysis,
        autoPlan,
        orderflow,
        book,
        rsi,
        macdHist,
        divergence,
        whaleSummary,
        weights,
        localSettings,
        customRules,
        ema20Value,
        candles,
        trainedModel,
        targetRoePct,
        planNetRoePct,
        planRr,
        planLev,
        slSafeBeforeLiq,
      }),
    [
      coin,
      tf,
      midPrice,
      market,
      markets,
      globalSentiment,
      analysis,
      autoPlan,
      orderflow,
      book,
      rsi,
      macdHist,
      divergence,
      whaleSummary,
      weights,
      localSettings,
      customRules,
      ema20Value,
      candles,
      trainedModel,
      targetRoePct,
      planNetRoePct,
      planRr,
      planLev,
      slSafeBeforeLiq,
    ]
  );

  const isLongVerdict = ai.verdict === 'STRONG_LONG' || ai.verdict === 'LONG_BIAS';
  const isShortVerdict = ai.verdict === 'STRONG_SHORT' || ai.verdict === 'SHORT_BIAS';

  const verdictTitle = lang === 'id' ? ai.verdictTitleId : ai.verdictTitleEn;
  const executiveSummary = lang === 'id' ? ai.executiveSummaryId : ai.executiveSummaryEn;
  const conclusion = lang === 'id' ? ai.conclusionId : ai.conclusionEn;
  const highlights = lang === 'id' ? ai.highlightsId : ai.highlightsEn;
  const warnings = lang === 'id' ? ai.riskWarningsId : ai.riskWarningsEn;

  const handleCopy = () => {
    const text =
      lang === 'id'
        ? `[Analisa AI HyperScope · ${coin} ${tf}]\nSkor Peluang Naik: ${ai.bullishScore}/100 | Tekanan Turun: ${ai.bearishScore}/100\nKesimpulan: ${verdictTitle}\n\n${executiveSummary}\n\n${conclusion}`
        : `[HyperScope Self-Hosted On-Chain AI · ${coin} ${tf}]\nScore: ${ai.bullishScore} Bullish / ${ai.bearishScore} Bearish (${verdictTitle})\n\n${executiveSummary}\n\n${conclusion}`;
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-3">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <BrainCircuit size={15} className="text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold text-white">
            {lang === 'id'
              ? `Kesimpulan Analisa AI (${coin} · ${tf})`
              : `On-Chain AI Executive Summary (${coin} · ${tf})`}
          </span>
          <span className="text-[11px] text-slate-400 tabular">
            {lang === 'id'
              ? `Sensitivitas ${localSettings.temperature.toFixed(2)} · Syarat Yakin ≥${localSettings.minConfidencePct}%`
              : `Temp ${localSettings.temperature.toFixed(2)} · Gate ${localSettings.minConfidencePct}%`}
            {ai.matchedRules.length > 0 && (
              <>
                {' '}
                ·{' '}
                <strong className="text-emerald-300">
                  {ai.matchedRules.length} {lang === 'id' ? 'aturan cocok' : 'rules matched'}
                </strong>
              </>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded bg-white/[0.03] border border-white/[0.08] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onChangeLang('id')}
              className={`px-2 py-0.5 rounded font-semibold transition-colors whitespace-nowrap ${
                lang === 'id'
                  ? 'bg-emerald-400/20 text-emerald-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              ID
            </button>
            <button
              type="button"
              onClick={() => onChangeLang('en')}
              className={`px-2 py-0.5 rounded font-semibold transition-colors whitespace-nowrap ${
                lang === 'en'
                  ? 'bg-emerald-400/20 text-emerald-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowGlossary(v => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
              showGlossary
                ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-slate-200'
            }`}
          >
            <BookOpen size={11} />
            <span>{lang === 'id' ? 'Kamus Pemula' : 'Term Guide'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-200 transition-colors whitespace-nowrap"
          >
            <Sliders size={11} />
            <span>{lang === 'id' ? 'Pengaturan AI' : 'Local AI Settings'}</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 transition-colors whitespace-nowrap"
          >
            {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
            <span>{copied ? (lang === 'id' ? 'Tersalin' : 'Copied') : lang === 'id' ? 'Salin' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {showGlossary && (
        <div className="rounded-xl border border-sky-400/25 bg-[#080d16] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[11px]">
          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5">
            <div className="font-semibold text-sky-300">
              {lang === 'id' ? 'RSI(14) — Tenaga Beli/Jual' : 'RSI(14) — Momentum'}
            </div>
            <p className="text-slate-300 mt-1 leading-snug">
              {lang === 'id'
                ? 'Skala 0–100 pengukur kekuatan harga. Di atas 70 artinya sudah terlalu mahal (jenuh beli, rawan turun); di bawah 30 artinya jenuh jual (potensi pantulan naik).'
                : '0–100 momentum gauge. Above 70 signals overbought (pullback risk); below 30 signals oversold (bounce potential).'}
            </p>
          </div>
          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5">
            <div className="font-semibold text-amber-300">
              {lang === 'id' ? 'Funding APR — Biaya Posisi' : 'Funding APR — Carry Cost'}
            </div>
            <p className="text-slate-300 mt-1 leading-snug">
              {lang === 'id'
                ? 'Biaya rutin tahunan antara trader Long & Short agar harga futures tetap seimbang. Positif tinggi berarti terlalu banyak yang pasang naik (rawan guncangan turun).'
                : 'Annualized periodic fee paid between Long and Short traders. High positive means crowded longs.'}
            </p>
          </div>
          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5">
            <div className="font-semibold text-emerald-300">
              {lang === 'id' ? 'Orderbook (Bid Wall & Ask Wall)' : 'Orderbook Liquidity Walls'}
            </div>
            <p className="text-slate-300 mt-1 leading-snug">
              {lang === 'id'
                ? 'Bid Wall = tumpukan antrean beli besar yang menahan harga jatuh. Ask Wall = antrean jual besar yang sering menjadi batas atas sementara.'
                : 'Bid Wall = large resting buy cluster (support). Ask Wall = large resting sell cluster (resistance).'}
            </p>
          </div>
          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5">
            <div className="font-semibold text-emerald-300">
              {lang === 'id' ? 'Entry, SL, TP & Rasio R/R' : 'Entry, SL, TP & R/R'}
            </div>
            <p className="text-slate-300 mt-1 leading-snug">
              {lang === 'id'
                ? 'Entry = harga masuk, Stop Loss (SL) = batas rugi otomatis, Take Profit (TP) = target untung. Misal R/R 2.5x artinya target untung 2,5 kali lebih besar dari risiko rugi.'
                : 'Entry price, automated max loss (SL), profit target (TP), and Reward-to-Risk ratio (e.g. 2.5R = 2.5x reward vs risk).'}
            </p>
          </div>
          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5">
            <div className="font-semibold text-violet-300">
              {lang === 'id' ? 'Leverage & ROE (%)' : 'Leverage & ROE (%)'}
            </div>
            <p className="text-slate-300 mt-1 leading-snug">
              {lang === 'id'
                ? 'Leverage (misal 5x) melipatgandakan ukuran posisi sekaligus risiko. ROE adalah persentase untung/rugi terhadap modal jaminan (margin) yang dipakai.'
                : 'Leverage multiplies exposure and risk. ROE measures net return percentage relative to posted margin.'}
            </p>
          </div>
          <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5">
            <div className="font-semibold text-indigo-300">
              {lang === 'id' ? 'Skor PyTorch & Tren SMA Quant' : 'PyTorch Score & SMA Quant'}
            </div>
            <p className="text-slate-300 mt-1 leading-snug">
              {lang === 'id'
                ? 'Skor PyTorch (0–100) memadukan 6 data on-chain real-time. Strategi SMA membandingkan rata-rata harga cepat vs lambat untuk menyaring tren aman.'
                : 'PyTorch score (0–100) weights 6 real-time on-chain features; Quant SMA filters trends via fast vs slow moving averages.'}
            </p>
          </div>
        </div>
      )}

      {/* Main Executive Summary Container */}
      <div
        className={`rounded-xl border p-3.5 space-y-3 ${
          isLongVerdict
            ? 'border-emerald-400/30 bg-emerald-400/[0.04]'
            : isShortVerdict
            ? 'border-rose-400/30 bg-rose-400/[0.04]'
            : 'border-white/[0.09] bg-white/[0.02]'
        }`}
      >
        {/* Top Bullish / Bearish Score Bar + Verdict */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold border ${
                isLongVerdict
                  ? 'bg-emerald-400/15 border-emerald-400/35 text-emerald-300'
                  : isShortVerdict
                  ? 'bg-rose-400/15 border-rose-400/35 text-rose-300'
                  : 'bg-amber-400/10 border-amber-400/30 text-amber-200'
              }`}
            >
              {isLongVerdict && <TrendingUp size={13} />}
              {isShortVerdict && <TrendingDown size={13} />}
              {!isLongVerdict && !isShortVerdict && <PauseCircle size={13} />}
              <span>{verdictTitle}</span>
            </span>

            <span className="text-xs text-slate-400 tabular">
              {lang === 'id' ? 'Tingkat Keyakinan:' : 'Confidence:'}{' '}
              <strong className="text-white">{ai.confidencePct}%</strong>
              {ai.ruleScoreDelta !== 0 && (
                <span className="ml-2 text-slate-400">
                  · {lang === 'id' ? 'Aturan' : 'Rules'}{' '}
                  <strong className={ai.ruleScoreDelta > 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {ai.ruleScoreDelta > 0 ? '+' : ''}
                    {ai.ruleScoreDelta}
                  </strong>
                </span>
              )}
            </span>
          </div>

          {/* Explicit Bullish vs Bearish Dual Score Meter */}
          <div className="flex items-center gap-3 min-w-[240px] flex-1 max-w-sm">
            <span className="text-xs font-bold tabular text-emerald-400 whitespace-nowrap">
              {ai.bullishScore} {lang === 'id' ? 'Naik' : 'Bull'}
            </span>
            <div className="flex-1 h-2 rounded-full bg-rose-500/40 overflow-hidden flex border border-white/[0.08]">
              <div
                className="h-full bg-emerald-400 transition-all duration-300"
                style={{ width: `${ai.bullishScore}%` }}
              />
              <div
                className="h-full bg-rose-500 transition-all duration-300"
                style={{ width: `${ai.bearishScore}%` }}
              />
            </div>
            <span className="text-xs font-bold tabular text-rose-400 whitespace-nowrap">
              {ai.bearishScore} {lang === 'id' ? 'Turun' : 'Bear'}
            </span>
          </div>

          {autoPlan.status === 'ACTIVE' && autoPlan.side && (
            <button
              type="button"
              onClick={onSyncAutoToPlanner}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap ${
                autoPlan.side === 'LONG'
                  ? 'bg-emerald-400/15 border-emerald-400/35 text-emerald-300 hover:bg-emerald-400/25'
                  : 'bg-rose-400/15 border-rose-400/35 text-rose-300 hover:bg-rose-400/25'
              }`}
            >
              <Zap size={12} />
              <span>
                {lang === 'id'
                  ? `Pakai Rencana ${autoPlan.side === 'LONG' ? 'Beli (LONG)' : 'Jual (SHORT)'} · ${autoPlan.recommendedLev}x`
                  : `Apply ${autoPlan.side} Setup (${autoPlan.recommendedLev}x)`}
              </span>
            </button>
          )}
        </div>

        {/* 6 Live Signal Aggregators (On-Chain + Technical + Quant SMA) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {ai.pillars.map(p => {
            const pct = Math.min(100, Math.round((Math.abs(p.score) / p.maxAbs) * 100));
            const Icon =
              p.id === 'orderflow'
                ? Layers
                : p.id === 'funding'
                ? Flame
                : p.id === 'whales'
                ? Users
                : p.id === 'divergence'
                ? Activity
                : TrendingUp;

            return (
              <div
                key={p.id}
                className="rounded-lg bg-[#0b0f17]/90 border border-white/[0.07] p-2.5 flex flex-col justify-between gap-1.5"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-slate-300 inline-flex items-center gap-1 truncate">
                    <Icon size={11} className="text-slate-400 shrink-0" />
                    <span className="truncate">{lang === 'id' ? p.labelId : p.label}</span>
                  </span>
                  <span
                    className={`text-[11px] font-bold tabular shrink-0 ${
                      p.bias === 'LONG'
                        ? 'text-emerald-400'
                        : p.bias === 'SHORT'
                        ? 'text-rose-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {p.score >= 0 ? '+' : ''}
                    {p.score}/{p.maxAbs}
                  </span>
                </div>

                <div className="h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      p.score > 0
                        ? 'bg-emerald-400'
                        : p.score < 0
                        ? 'bg-rose-400'
                        : 'bg-slate-500'
                    }`}
                    style={{ width: `${Math.max(8, pct)}%` }}
                  />
                </div>

                <div className="text-[11px] font-semibold text-white tabular truncate">
                  {p.id === 'whales' && whaleLoading && !whaleSummary
                    ? lang === 'id'
                      ? 'Menyelaraskan data dompet besar…'
                      : 'Syncing L1 Whales…'
                    : p.metric}
                </div>
                <div className="text-[10px] text-slate-400 leading-snug">
                  {lang === 'id' ? p.insightId : p.insightEn}
                </div>
              </div>
            );
          })}
        </div>

        {/* Concise Executive Synthesis & Actionable Trading Conclusion */}
        <p className="text-xs text-slate-300 leading-relaxed">{executiveSummary}</p>

        <div
          className={`rounded-lg px-3 py-2.5 text-xs font-medium leading-relaxed border ${
            isLongVerdict
              ? 'bg-[#07090d]/85 border-emerald-400/25 text-emerald-200'
              : isShortVerdict
              ? 'bg-[#07090d]/85 border-rose-400/25 text-rose-200'
              : 'bg-[#07090d]/85 border-white/[0.08] text-slate-200'
          }`}
        >
          {conclusion}
        </div>

        {/* Key Takeaways + Risk Checklist */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg bg-[#0b0f17]/70 border border-white/[0.06] p-2.5 space-y-1.5">
            <div className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 size={12} />
              <span>{lang === 'id' ? 'Poin Penting Saat Ini' : 'Live Signal Highlights'}</span>
            </div>
            {highlights.length === 0 ? (
              <div className="text-[11px] text-slate-500">
                {lang === 'id'
                  ? 'Belum ada dorongan arah yang cukup kuat di grafik waktu ini.'
                  : 'No strong directional catalysts detected on this timeframe.'}
              </div>
            ) : (
              <ul className="space-y-1 text-[11px] text-slate-300">
                {highlights.map((item, i) => (
                  <li key={i} className="leading-snug">
                    • {item}
                  </li>
                ))}
              </ul>
            )}
            {(ai.supportWallPx || ai.resistanceWallPx) && (
              <div className="pt-1 border-t border-white/[0.05] text-[10px] text-slate-400 tabular flex flex-wrap gap-3">
                {ai.supportWallPx && (
                  <span>
                    {lang === 'id' ? 'Tahanan Bawah (Bid):' : 'Bid Wall:'}{' '}
                    <strong className="text-emerald-300">{fmtPx(ai.supportWallPx)}</strong> (
                    {usd(ai.supportWallUsd)})
                  </span>
                )}
                {ai.resistanceWallPx && (
                  <span>
                    {lang === 'id' ? 'Batas Atas (Ask):' : 'Ask Wall:'}{' '}
                    <strong className="text-rose-300">{fmtPx(ai.resistanceWallPx)}</strong> (
                    {usd(ai.resistanceWallUsd)})
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="rounded-lg bg-[#0b0f17]/70 border border-white/[0.06] p-2.5 space-y-1.5">
            <div className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
              <AlertTriangle size={12} />
              <span>
                {lang === 'id' ? 'Catatan Risiko & Keamanan Modal' : 'Risk & Execution Guardrails'}
              </span>
            </div>
            <ul className="space-y-1 text-[11px] text-slate-300">
              {warnings.map((w, i) => (
                <li key={i} className="leading-snug">
                  • {w}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
