import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Headphones,
  Pause,
  Play,
  RefreshCw,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  usd,
  type Market,
  type WhaleConcentrationSummary,
} from '../api';
import {
  buildInHouseAudioBriefingScript,
  computeGlobalMarketSentiment,
} from '../indicators';
import { useLocal } from '../hooks';

interface AudioBriefingPlayerProps {
  markets: Market[];
  whaleSummary: WhaleConcentrationSummary | null;
  whaleLoading: boolean;
  onRefreshWhales: () => void;
  activeCoin: string;
  activeMarket?: Market;
}

export function AudioBriefingPlayer({
  markets,
  whaleSummary,
  whaleLoading,
  onRefreshWhales,
  activeCoin,
  activeMarket,
}: AudioBriefingPlayerProps) {
  const [detailMode, setDetailMode] = useLocal<'concise' | 'detailed'>(
    'hs_inhouse_tts_detail',
    'detailed'
  );
  const [language, setLanguage] = useLocal<'id' | 'en'>('hs_inhouse_tts_lang', 'id');
  const [selectedVoiceURI, setSelectedVoiceURI] = useLocal<string>(
    'hs_inhouse_tts_voice_uri',
    ''
  );
  const [playbackRate, setPlaybackRate] = useLocal<number>('hs_inhouse_tts_rate', 1);
  const [expanded, setExpanded] = useState(false);

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speechState, setSpeechState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [activeChunkIdx, setActiveChunkIdx] = useState<number>(-1);
  const [progressPct, setProgressPct] = useState<number>(0);
  const [frozenScript, setFrozenScript] = useState<string>('');
  const [speechError, setSpeechError] = useState<string | null>(null);

  const runIdRef = useRef(0);
  const chunkOffsetsRef = useRef<number[]>([]);
  const totalCharsRef = useRef(1);
  const speechSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  const globalSentiment = useMemo(() => computeGlobalMarketSentiment(markets), [markets]);

  // Live synthesized NLG script from HyperScope's in-house engine (no external LLM/Gemini)
  const liveScript = useMemo(
    () =>
      buildInHouseAudioBriefingScript({
        markets,
        sentiment: globalSentiment,
        whaleSummary,
        activeCoin,
        activeMarket,
        language,
        detailMode,
      }),
    [markets, globalSentiment, whaleSummary, activeCoin, activeMarket, language, detailMode]
  );

  // Load browser SpeechSynthesis voices cleanly
  useEffect(() => {
    if (!speechSupported) return;
    const synth = window.speechSynthesis;

    const loadVoices = () => {
      const available = synth.getVoices();
      if (available.length) setVoices(available);
    };

    loadVoices();
    synth.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      synth.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, [speechSupported]);

  // Cancel any active speech on unmount
  useEffect(() => {
    return () => {
      runIdRef.current++;
      if (speechSupported) {
        window.speechSynthesis.cancel();
      }
    };
  }, [speechSupported]);

  // Filter voices prioritizing chosen language while still exposing all local voices
  const prioritizedVoices = useMemo(() => {
    if (!voices.length) return [];
    const targetPrefix = language === 'id' ? 'id' : 'en';
    const matching = voices.filter(v => v.lang.toLowerCase().startsWith(targetPrefix));
    const others = voices.filter(v => !v.lang.toLowerCase().startsWith(targetPrefix));
    return [...matching, ...others];
  }, [voices, language]);

  const resolvedVoice = useMemo(() => {
    if (!voices.length) return null;
    if (selectedVoiceURI) {
      const exact = voices.find(v => v.voiceURI === selectedVoiceURI);
      if (exact) return exact;
    }
    const targetPrefix = language === 'id' ? 'id' : 'en';
    return (
      voices.find(v => v.lang.toLowerCase().startsWith(targetPrefix) && v.default) ||
      voices.find(v => v.lang.toLowerCase().startsWith(targetPrefix)) ||
      voices[0] ||
      null
    );
  }, [voices, selectedVoiceURI, language]);

  const stopSpeech = useCallback(() => {
    runIdRef.current++;
    if (speechSupported) {
      window.speechSynthesis.cancel();
    }
    setSpeechState('idle');
    setActiveChunkIdx(-1);
    setProgressPct(0);
    setFrozenScript('');
  }, [speechSupported]);

  const speakChunks = useCallback(
    (scriptText: string, rateOverride?: number) => {
      if (!speechSupported) {
        setSpeechError(
          language === 'id'
            ? 'Browser ini belum mendukung Web Speech Synthesis. Gunakan tab Transkrip di bawah.'
            : 'Browser Web Speech Synthesis is unavailable here. Use the Transcript drawer below.'
        );
        setExpanded(true);
        return;
      }

      const chunks = scriptText
        .split(/\n\n+/)
        .map(c => c.trim())
        .filter(Boolean);
      if (!chunks.length) return;

      const synth = window.speechSynthesis;
      synth.cancel();

      const myRunId = ++runIdRef.current;
      let cursor = 0;
      const offsets: number[] = [];
      for (const c of chunks) {
        offsets.push(cursor);
        cursor += c.length;
      }
      chunkOffsetsRef.current = offsets;
      totalCharsRef.current = Math.max(1, cursor);

      setSpeechError(null);
      setFrozenScript(scriptText);
      setSpeechState('playing');
      setProgressPct(2);
      setExpanded(true);

      const effectiveRate = rateOverride ?? playbackRate;

      const playAt = (idx: number) => {
        if (runIdRef.current !== myRunId) return;
        if (idx >= chunks.length) {
          setSpeechState('idle');
          setActiveChunkIdx(-1);
          setProgressPct(100);
          window.setTimeout(() => {
            if (runIdRef.current === myRunId) {
              setProgressPct(0);
              setFrozenScript('');
            }
          }, 900);
          return;
        }

        setActiveChunkIdx(idx);
        const chunkText = chunks[idx];
        const utter = new SpeechSynthesisUtterance(chunkText);
        utter.lang = language === 'id' ? 'id-ID' : 'en-US';
        utter.rate = effectiveRate;
        utter.pitch = 1;
        if (resolvedVoice) {
          utter.voice = resolvedVoice;
          utter.lang = resolvedVoice.lang;
        }

        utter.onboundary = evt => {
          if (runIdRef.current !== myRunId) return;
          const spoken = (chunkOffsetsRef.current[idx] || 0) + (evt.charIndex || 0);
          const pct = Math.min(99, Math.max(2, Math.round((spoken / totalCharsRef.current) * 100)));
          setProgressPct(pct);
        };

        utter.onend = () => {
          if (runIdRef.current !== myRunId) return;
          const spoken = (chunkOffsetsRef.current[idx] || 0) + chunkText.length;
          setProgressPct(Math.min(99, Math.round((spoken / totalCharsRef.current) * 100)));
          playAt(idx + 1);
        };

        utter.onerror = ev => {
          if (runIdRef.current !== myRunId) return;
          if (ev.error === 'interrupted' || ev.error === 'canceled') return;
          setSpeechError(
            language === 'id'
              ? `Pembacaan audio terhenti (${ev.error}). Transkrip lengkap tersedia di bawah.`
              : `Speech playback stopped (${ev.error}). Full transcript remains readable below.`
          );
          setSpeechState('idle');
          setActiveChunkIdx(-1);
        };

        synth.speak(utter);
      };

      playAt(0);
    },
    [speechSupported, language, playbackRate, resolvedVoice]
  );

  const handlePlayToggle = () => {
    if (!markets.length) return;
    if (!speechSupported) {
      speakChunks(liveScript);
      return;
    }
    const synth = window.speechSynthesis;
    if (speechState === 'playing') {
      synth.pause();
      setSpeechState('paused');
    } else if (speechState === 'paused') {
      synth.resume();
      setSpeechState('playing');
    } else {
      speakChunks(liveScript);
    }
  };

  const handleChangeRate = (nextRate: number) => {
    setPlaybackRate(nextRate);
    if (speechState !== 'idle') {
      speakChunks(frozenScript || liveScript, nextRate);
    }
  };

  const handleDownloadTranscript = () => {
    const content = frozenScript || liveScript;
    if (!content) return;
    const header = `HyperScope In-House AI Daily Briefing (${language.toUpperCase()} · ${detailMode})\nGenerated: ${new Date().toISOString()}\nActive Chart: ${activeCoin}\n\n`;
    const blob = new Blob([header + content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hyperscope-briefing-${language}-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 500);
  };

  const displayedScript = frozenScript || liveScript;
  const scriptParagraphs = useMemo(
    () =>
      displayedScript
        .split(/\n\n+/)
        .map(p => p.trim())
        .filter(Boolean),
    [displayedScript]
  );

  return (
    <section
      aria-label="HyperScope In-House AI Audio Market Briefing"
      className="surface overflow-hidden"
    >
      <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-3">
        {/* Left: In-House Title + Live On-Chain Market/Whale Metrics */}
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-white shrink-0">
            <Headphones size={14} className="text-emerald-400" />
            <span>HyperScope AI Audio Briefing</span>
          </div>

          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-400/10 border border-emerald-400/25 text-emerald-300 shrink-0">
            In-House NLG · Browser TTS
          </span>

          <span className="text-slate-700 hidden sm:inline">|</span>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 tabular">
            <span>
              HL Market OI <strong className="text-slate-200">{usd(globalSentiment.totalOiUsd)}</strong>
            </span>
            <span className="text-slate-600">·</span>
            {whaleSummary ? (
              <span>
                Whales ({whaleSummary.activeWhalesWithPositions}/{whaleSummary.sampledWhales}):{' '}
                <strong className={whaleSummary.longPct >= 50 ? 'text-emerald-300' : 'text-rose-300'}>
                  {whaleSummary.longPct.toFixed(0)}%L / {whaleSummary.shortPct.toFixed(0)}%S
                </strong>{' '}
                <span className="text-slate-500">
                  ({usd(whaleSummary.totalNotionalUsd)}, Top-3 {whaleSummary.top3ConcentrationPct.toFixed(0)}%)
                </span>
              </span>
            ) : (
              <span className="text-slate-500">
                {whaleLoading ? 'Syncing on-chain whale concentration…' : 'Whale breakdown ready on refresh'}
              </span>
            )}
          </div>
        </div>

        {/* Right: Detail Mode / Language / Voice / Playback Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded bg-[#07090d] border border-white/[0.08] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setDetailMode('concise')}
              className={`px-2 py-0.5 rounded font-medium ${
                detailMode === 'concise'
                  ? 'bg-emerald-400/20 text-emerald-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {language === 'id' ? 'Ringkas' : 'Concise'}
            </button>
            <button
              type="button"
              onClick={() => setDetailMode('detailed')}
              className={`px-2 py-0.5 rounded font-medium ${
                detailMode === 'detailed'
                  ? 'bg-emerald-400/20 text-emerald-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {language === 'id' ? 'Lengkap' : 'Detailed'}
            </button>
          </div>

          <div className="inline-flex rounded bg-[#07090d] border border-white/[0.08] p-0.5 text-[11px]">
            {(['id', 'en'] as const).map(l => (
              <button
                key={l}
                type="button"
                onClick={() => {
                  if (speechState !== 'idle') stopSpeech();
                  setLanguage(l);
                }}
                className={`px-1.5 py-0.5 rounded font-semibold uppercase ${
                  language === l
                    ? 'bg-emerald-400/20 text-emerald-300'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {l}
              </button>
            ))}
          </div>

          {speechSupported && prioritizedVoices.length > 0 && (
            <select
              value={resolvedVoice?.voiceURI || ''}
              onChange={e => {
                setSelectedVoiceURI(e.target.value);
                if (speechState !== 'idle') stopSpeech();
              }}
              aria-label="Browser Speech Voice"
              className="max-w-[165px] px-2 py-1 rounded text-[11px] bg-[#07090d] border border-white/[0.08] text-slate-300 focus:outline-none focus:border-emerald-400/50 truncate"
            >
              {prioritizedVoices.map(v => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={!markets.length}
            onClick={handlePlayToggle}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-[11px] font-semibold border transition-colors disabled:opacity-50 ${
              speechState === 'playing'
                ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/35 text-amber-200'
                : 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/35 text-emerald-200'
            }`}
          >
            {speechState === 'playing' ? (
              <>
                <Pause size={12} />
                <span>{language === 'id' ? 'Jeda' : 'Pause'}</span>
              </>
            ) : speechState === 'paused' ? (
              <>
                <Play size={12} />
                <span>{language === 'id' ? 'Lanjutkan' : 'Resume'}</span>
              </>
            ) : (
              <>
                <Volume2 size={12} />
                <span>{language === 'id' ? 'Putar Ringkasan' : 'Play Briefing'}</span>
              </>
            )}
          </button>

          {speechState !== 'idle' && (
            <button
              type="button"
              onClick={stopSpeech}
              title="Stop audio briefing"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 transition-colors"
            >
              <Square size={10} />
              <span>Stop</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setExpanded(e => !e)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-white/[0.08] text-slate-300 hover:bg-white/[0.05]"
          >
            <span>{language === 'id' ? 'Transkrip' : 'Transcript'}</span>
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>
      </div>

      {/* Inline Playback Progress & Speed Strip when active or expanded */}
      {(speechState !== 'idle' || expanded) && (
        <div className="px-3.5 py-1.5 border-t border-white/[0.06] bg-[#07090d]/70 flex flex-wrap items-center gap-3 text-[11px] tabular">
          <div className="inline-flex items-center gap-1.5 text-slate-300">
            {speechSupported ? (
              <Volume2 size={12} className="text-emerald-400" />
            ) : (
              <VolumeX size={12} className="text-amber-400" />
            )}
            <span>
              {speechState === 'playing'
                ? language === 'id'
                  ? `Membacakan bagian ${Math.max(1, activeChunkIdx + 1)}/${scriptParagraphs.length}`
                  : `Speaking section ${Math.max(1, activeChunkIdx + 1)}/${scriptParagraphs.length}`
                : speechState === 'paused'
                ? language === 'id'
                  ? 'Dijeda'
                  : 'Paused'
                : language === 'id'
                ? 'Siap dibacakan (lokal 100% tanpa API eksternal)'
                : 'Ready to speak (100% local in-house speech)'}
            </span>
          </div>

          <div className="flex-1 min-w-[140px] h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <span className="text-slate-400 w-9 text-right">{progressPct}%</span>

          <div className="inline-flex rounded bg-white/[0.03] border border-white/[0.06] p-0.5">
            {[0.9, 1, 1.25, 1.5].map(rate => (
              <button
                key={rate}
                type="button"
                onClick={() => handleChangeRate(rate)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                  playbackRate === rate
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleDownloadTranscript}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.05]"
          >
            <Download size={11} />
            <span>TXT</span>
          </button>
        </div>
      )}

      {/* Speech Notice / Fallback */}
      {speechError && (
        <div className="px-3.5 py-2 border-t border-amber-400/25 bg-amber-400/[0.07] text-xs text-amber-200 flex items-center justify-between gap-2">
          <span>{speechError}</span>
          <button
            type="button"
            onClick={() => setSpeechError(null)}
            className="text-[11px] text-amber-300 hover:text-white underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Expandable Transcript + Live Whale Concentration Breakdown */}
      {expanded && (
        <div className="px-3.5 py-3 border-t border-white/[0.08] bg-[#07090d]/55 grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3 text-xs">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-emerald-300">
                {language === 'id'
                  ? 'Transkrip Ringkasan AI Buatan Sendiri (HyperScope NLG)'
                  : 'In-House AI Spoken Briefing Transcript (HyperScope NLG)'}
              </span>
              {speechState === 'idle' && (
                <button
                  type="button"
                  onClick={() => speakChunks(liveScript)}
                  disabled={!markets.length}
                  className="text-[10px] text-emerald-300 hover:text-emerald-200 underline disabled:opacity-40"
                >
                  {language === 'id' ? 'Bacakan Ulang' : 'Speak Live Snapshot'}
                </button>
              )}
            </div>

            <div className="space-y-2">
              {scriptParagraphs.map((para, idx) => {
                const isActive = speechState !== 'idle' && idx === activeChunkIdx;
                return (
                  <p
                    key={idx}
                    className={`leading-relaxed rounded px-2 py-1 transition-colors ${
                      isActive
                        ? 'bg-emerald-400/[0.1] text-white border border-emerald-400/25'
                        : 'text-slate-300'
                    }`}
                  >
                    {para}
                  </p>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 border-t lg:border-t-0 lg:border-l border-white/[0.06] pt-2 lg:pt-0 lg:pl-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-200">
                Live Whale Concentration Breakdown
              </span>
              <button
                type="button"
                disabled={whaleLoading}
                onClick={onRefreshWhales}
                className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-white"
              >
                <RefreshCw size={10} className={whaleLoading ? 'animate-spin' : ''} />
                <span>Refresh</span>
              </button>
            </div>

            {whaleSummary && whaleSummary.coins.length > 0 ? (
              <div className="space-y-1.5 tabular">
                {whaleSummary.coins.slice(0, 5).map(c => {
                  const longShare = c.totalUsd > 0 ? (c.longUsd / c.totalUsd) * 100 : 50;
                  return (
                    <div key={c.coin} className="space-y-0.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-white">
                          {c.coin}{' '}
                          <span className="text-[10px] font-normal text-slate-400">
                            ({c.sharePct.toFixed(1)}% share · {c.whaleCount} whales)
                          </span>
                        </span>
                        <span
                          className={
                            c.bias === 'LONG'
                              ? 'text-emerald-400'
                              : c.bias === 'SHORT'
                              ? 'text-rose-400'
                              : 'text-slate-300'
                          }
                        >
                          {usd(c.totalUsd)} · {c.bias}
                        </span>
                      </div>
                      <div className="h-1 w-full rounded-full bg-rose-500/40 overflow-hidden flex">
                        <div
                          className="h-full bg-emerald-400"
                          style={{ width: `${Math.max(4, Math.min(96, longShare))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-[11px] text-slate-500">
                {whaleLoading
                  ? 'Scanning top Hyperliquid leaderboard whale positions…'
                  : 'No active whale concentration rows found.'}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
