import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowUpRight, ChevronDown, ChevronUp, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import {
  connectHyperliquidWS,
  fmtPx,
  getCandles,
  short,
  tradeUrl,
  usd,
  type Market,
  type TradeItem,
} from '../api';
import { computeTrendAnalysis, computeTrendTimeline, parseCandles, type TrendRegime } from '../indicators';
import { useLocal } from '../hooks';

interface LiveAlertBannerProps {
  markets: Market[];
  justListed?: Market[];
  onPickCoin: (coin: string) => void;
  onInspectWallet: (addr: string) => void;
}

type BannerAlert = {
  id: string;
  kind: 'whale' | 'spike' | 'reversal' | 'new_listing';
  coin: string;
  dexLabel: string;
  side: 'BUY' | 'SELL';
  notional: number;
  price: number;
  multiplier?: number;
  wallet?: string;
  time: number;
};

interface BucketTracker {
  bucketId: number;
  buyUsd: number;
  sellUsd: number;
  history: number[];
  lastSpikeBucket: number;
}

function playAlertTone(kind: 'whale' | 'reversal', isBull: boolean, volumePct: number) {
  if (volumePct <= 0) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const peakGain = Math.max(0.005, Math.min(0.28, (volumePct / 100) * 0.22));
    const now = ctx.currentTime;

    if (kind === 'whale') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isBull ? 520 : 410, now);
      osc.frequency.exponentialRampToValueAtTime(isBull ? 780 : 270, now + 0.14);
      gain.gain.setValueAtTime(peakGain, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    } else {
      // Two-note harmonic chime for confirmed Trend Reversal
      const notes = isBull ? [587.33, 880] : [493.88, 329.63];
      notes.forEach((freq, idx) => {
        const start = now + idx * 0.095;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(peakGain, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.24);
      });
    }
  } catch {
    // ignore audio restrictions
  }
}

export function LiveAlertBanner({
  markets,
  justListed = [],
  onPickCoin,
  onInspectWallet,
}: LiveAlertBannerProps) {
  const [minWhaleUsd, setMinWhaleUsd] = useLocal<number>('hs_banner_whale_usd', 50000);
  const [whaleAudioOn, setWhaleAudioOn] = useLocal<boolean>('hs_alert_sound_whale', false);
  const [reversalAudioOn, setReversalAudioOn] = useLocal<boolean>('hs_alert_sound_reversal', false);
  const [alertVolume, setAlertVolume] = useLocal<number>('hs_alert_volume', 65);
  const [paused, setPaused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [alerts, setAlerts] = useState<BannerAlert[]>([]);

  useEffect(() => {
    if (!justListed.length) return;
    const now = Date.now();
    const events: BannerAlert[] = justListed.map(m => ({
      id: `new-${m.coin}-${now}`,
      kind: 'new_listing',
      coin: m.coin,
      dexLabel: m.dexLabel,
      side: 'BUY',
      notional: m.oi || m.vol || 0,
      price: m.px,
      time: now,
    }));
    setAlerts(prev => [...events, ...prev].slice(0, 35));
  }, [justListed]);

  const bucketsRef = useRef<Map<string, BucketTracker>>(new Map());
  const prevRegimeRef = useRef<Map<string, TrendRegime>>(new Map());
  const whaleAudioRef = useRef(whaleAudioOn);
  const reversalAudioRef = useRef(reversalAudioOn);
  const volumeRef = useRef(alertVolume);
  const lastWhaleToneAtRef = useRef(0);
  whaleAudioRef.current = whaleAudioOn;
  reversalAudioRef.current = reversalAudioOn;
  volumeRef.current = alertVolume;

  const marketMap = useMemo(() => {
    const map = new Map<string, Market>();
    for (const m of markets) map.set(m.coin, m);
    return map;
  }, [markets]);

  // Monitor top active perp markets across Core & HIP-3 DEXes
  const monitoredCoins = useMemo(() => {
    if (!markets.length) return ['BTC', 'ETH', 'SOL', 'HYPE', 'xyz:XYZ100', 'xyz:GOLD'];
    const byDex = new Map<string, Market[]>();
    for (const m of markets) {
      const arr = byDex.get(m.dex) || [];
      arr.push(m);
      byDex.set(m.dex, arr);
    }
    const picked = new Set<string>();
    for (const [dex, arr] of byDex.entries()) {
      const sorted = [...arr].sort((a, b) => b.vol - a.vol);
      const take = dex === '' ? 12 : 3;
      for (const m of sorted.slice(0, take)) picked.add(m.coin);
    }
    return Array.from(picked).slice(0, 22);
  }, [markets]);

  const monitoredKey = monitoredCoins.join(',');
  const marketMapRef = useRef(marketMap);
  const monitoredCoinsRef = useRef(monitoredCoins);
  marketMapRef.current = marketMap;
  monitoredCoinsRef.current = monitoredCoins;

  // 1. Live WebSocket Whale & Unusual Volume Spike Monitor
  useEffect(() => {
    const coinsToWatch = monitoredCoinsRef.current;
    if (!coinsToWatch.length || paused) return;

    const subs = coinsToWatch.map(coin => ({ type: 'trades', coin }));
    const disconnect = connectHyperliquidWS(
      subs,
      (channel, data) => {
        if (channel !== 'trades' || !Array.isArray(data)) return;

        const newEvents: BannerAlert[] = [];
        const nowBucket = Math.floor(Date.now() / 10000);

        for (const tr of data as TradeItem[]) {
          const px = +tr.px;
          const sz = +tr.sz;
          const ntl = px * sz;
          if (!Number.isFinite(ntl) || ntl <= 0) continue;

          const m = marketMapRef.current.get(tr.coin);
          const dexLabel = m?.dexLabel || (tr.coin.includes(':') ? tr.coin.split(':')[0].toUpperCase() : 'Core');
          const side: 'BUY' | 'SELL' = tr.side === 'B' ? 'BUY' : 'SELL';

          if (ntl >= minWhaleUsd) {
            newEvents.push({
              id: `w-${tr.tid}`,
              kind: 'whale',
              coin: tr.coin,
              dexLabel,
              side,
              notional: ntl,
              price: px,
              wallet: tr.users?.[0] || tr.users?.[1],
              time: tr.time,
            });
          }

          let tracker = bucketsRef.current.get(tr.coin);
          if (!tracker) {
            tracker = { bucketId: nowBucket, buyUsd: 0, sellUsd: 0, history: [], lastSpikeBucket: -1 };
            bucketsRef.current.set(tr.coin, tracker);
          }

          if (nowBucket > tracker.bucketId) {
            const completedTotal = tracker.buyUsd + tracker.sellUsd;
            if (completedTotal > 0) {
              tracker.history.push(completedTotal);
              if (tracker.history.length > 18) tracker.history.shift();
            }
            tracker.bucketId = nowBucket;
            tracker.buyUsd = 0;
            tracker.sellUsd = 0;
          }

          if (tr.side === 'B') tracker.buyUsd += ntl;
          else tracker.sellUsd += ntl;

          const curTotal = tracker.buyUsd + tracker.sellUsd;
          if (
            tracker.history.length >= 3 &&
            tracker.lastSpikeBucket !== nowBucket &&
            curTotal >= 20000
          ) {
            const avg = tracker.history.reduce((a, b) => a + b, 0) / tracker.history.length;
            const mult = avg > 0 ? curTotal / avg : 0;
            if (mult >= 2.8) {
              tracker.lastSpikeBucket = nowBucket;
              newEvents.push({
                id: `s-${tr.coin}-${nowBucket}`,
                kind: 'spike',
                coin: tr.coin,
                dexLabel,
                side: tracker.buyUsd >= tracker.sellUsd ? 'BUY' : 'SELL',
                notional: curTotal,
                price: px,
                multiplier: mult,
                time: Date.now(),
              });
            }
          }
        }

        if (newEvents.length) {
          const whaleHit = newEvents.find(e => e.kind === 'whale');
          const now = Date.now();
          if (
            whaleHit &&
            whaleAudioRef.current &&
            now - lastWhaleToneAtRef.current >= 1800
          ) {
            lastWhaleToneAtRef.current = now;
            playAlertTone('whale', whaleHit.side === 'BUY', volumeRef.current);
          }
          setAlerts(prev => {
            const existing = new Set(prev.map(a => a.id));
            const unique = newEvents.filter(e => !existing.has(e.id)).sort((a, b) => b.time - a.time);
            return [...unique, ...prev].slice(0, 35);
          });
        }
      },
      setWsStatus
    );

    return () => disconnect();
  }, [monitoredKey, minWhaleUsd, paused]);

  // 2. Multi-DEX Confirmed Trend Reversal Watcher (15m EMA 20/50 + Hysteresis)
  useEffect(() => {
    const coinsToWatch = monitoredCoinsRef.current;
    if (!coinsToWatch.length || paused) return;
    let live = true;
    const scanCoins = coinsToWatch.slice(0, 12);

    const checkTrends = async () => {
      const results = await Promise.allSettled(
        scanCoins.map(async c => {
          const raw = await getCandles(c, '15m', 3);
          const parsed = parseCandles(raw);
          const timeline = computeTrendTimeline(parsed);
          const m = marketMapRef.current.get(c);
          const qualified = computeTrendAnalysis(parsed, m, timeline);
          return { coin: c, timeline, qualified, market: m };
        })
      );

      if (!live) return;
      const revEvents: BannerAlert[] = [];

      for (const res of results) {
        if (res.status !== 'fulfilled') continue;
        const { coin: c, timeline, qualified, market: m } = res.value;
        const prev = prevRegimeRef.current.get(c);
        const cur: TrendRegime = qualified.qualifiedSide
          ? qualified.qualifiedSide === 'LONG'
            ? 'UPTREND'
            : 'DOWNTREND'
          : 'NEUTRAL';

        // Only notify when strictly qualified to LONG or SHORT (never when NEUTRAL)
        if (prev && prev !== cur && qualified.qualifiedSide) {
          revEvents.push({
            id: `rev-${c}-${Date.now()}`,
            kind: 'reversal',
            coin: c,
            dexLabel: m?.dexLabel || (c.includes(':') ? c.split(':')[0].toUpperCase() : 'Core'),
            side: qualified.qualifiedSide === 'LONG' ? 'BUY' : 'SELL',
            notional: m?.vol || 0,
            price: timeline.lastReversal?.price || m?.px || 0,
            time: Date.now(),
          });
        } else if (!prev && qualified.qualifiedSide && timeline.lastReversal && timeline.barsSinceReversal <= 2) {
          revEvents.push({
            id: `rev-${c}-${timeline.lastReversal.timeMs}`,
            kind: 'reversal',
            coin: c,
            dexLabel: m?.dexLabel || (c.includes(':') ? c.split(':')[0].toUpperCase() : 'Core'),
            side: qualified.qualifiedSide === 'LONG' ? 'BUY' : 'SELL',
            notional: m?.vol || 0,
            price: timeline.lastReversal.price,
            time: timeline.lastReversal.timeMs,
          });
        }

        prevRegimeRef.current.set(c, cur);
      }

      if (revEvents.length) {
        if (reversalAudioRef.current) {
          playAlertTone('reversal', revEvents[0].side === 'BUY', volumeRef.current);
        }
        setAlerts(prev => {
          const existing = new Set(prev.map(a => a.id));
          const unique = revEvents.filter(e => !existing.has(e.id)).sort((a, b) => b.time - a.time);
          return [...unique, ...prev].slice(0, 35);
        });
      }
    };

    checkTrends();
    const id = window.setInterval(checkTrends, 45000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [monitoredKey, paused]);

  const latest = alerts[0];

  return (
    <div className="surface overflow-hidden">
      <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300 shrink-0">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                paused ? 'bg-slate-500' : wsStatus === 'live' ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            <Activity size={13} className="text-emerald-400" />
            <span>Live Alerts</span>
          </div>

          <span className="text-slate-700 hidden sm:inline" aria-hidden="true">|</span>

          {latest ? (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs min-w-0">
              <span
                className={`font-semibold shrink-0 ${
                  latest.kind === 'new_listing' || latest.kind === 'spike'
                    ? 'text-amber-300'
                    : latest.side === 'BUY'
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {latest.kind === 'new_listing'
                  ? 'NEW LISTING'
                  : latest.kind === 'reversal'
                  ? `TREND REVERSAL → ${latest.side === 'BUY' ? 'LONG' : 'SHORT'}`
                  : latest.kind === 'spike'
                  ? `VOL SPIKE ${latest.multiplier?.toFixed(1)}x (${latest.side})`
                  : `WHALE ${latest.side}`}
              </span>

              <button
                onClick={() => onPickCoin(latest.coin)}
                className="font-semibold text-white hover:text-emerald-300 underline decoration-white/20 underline-offset-2 transition-colors"
              >
                {latest.coin}
              </button>

              {latest.kind === 'new_listing' && (
                <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-400/20 text-amber-300 border border-amber-400/45">
                  NEW
                </span>
              )}

              <span className="text-slate-500">{latest.dexLabel}</span>

              {latest.kind !== 'reversal' && latest.kind !== 'new_listing' && (
                <span className="tabular font-semibold text-white">{usd(latest.notional)}</span>
              )}

              <span className="tabular text-slate-400">@ {fmtPx(latest.price)}</span>

              {latest.wallet && (
                <button
                  onClick={() => onInspectWallet(latest.wallet!)}
                  className="text-slate-400 hover:text-emerald-300 tabular underline decoration-white/15 underline-offset-2"
                >
                  {short(latest.wallet)}
                </button>
              )}

              <span className="text-slate-500 tabular">
                {new Date(latest.time).toLocaleTimeString()}
              </span>
            </div>
          ) : (
            <span className="text-xs text-slate-400 truncate">
              Monitoring {monitoredCoins.length} Perp DEX markets for trend reversals (15m EMA 20/50), whale prints (≥ {usd(minWhaleUsd)}), and volume spikes…
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <select
            value={minWhaleUsd}
            onChange={e => setMinWhaleUsd(+e.target.value)}
            className="px-2 py-1 rounded text-[11px] bg-[#07090d] border border-white/[0.08] text-slate-300 tabular focus:outline-none focus:border-emerald-400/50"
          >
            <option value={25000}>Whale ≥ $25K</option>
            <option value={50000}>Whale ≥ $50K</option>
            <option value={100000}>Whale ≥ $100K</option>
            <option value={250000}>Whale ≥ $250K</option>
          </select>

          <button
            type="button"
            onClick={() => {
              const next = !whaleAudioOn;
              setWhaleAudioOn(next);
              if (next) playAlertTone('whale', true, alertVolume);
            }}
            title="Toggle audio alert for live whale trade fills"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border transition-colors whitespace-nowrap ${
              whaleAudioOn
                ? 'bg-emerald-400/15 border-emerald-400/30 text-emerald-300'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
          >
            {whaleAudioOn ? <Volume2 size={11} /> : <VolumeX size={11} />}
            <span>Whale Audio</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !reversalAudioOn;
              setReversalAudioOn(next);
              if (next) playAlertTone('reversal', true, alertVolume);
            }}
            title="Toggle audio alert for 15m trend reversal notifications"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border transition-colors whitespace-nowrap ${
              reversalAudioOn
                ? 'bg-sky-400/15 border-sky-400/30 text-sky-300'
                : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
            }`}
          >
            {reversalAudioOn ? <Volume2 size={11} /> : <VolumeX size={11} />}
            <span>Reversal Audio</span>
          </button>

          <div
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-white/[0.08] bg-white/[0.02]"
            title="Custom alert volume"
          >
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={alertVolume}
              onChange={e => setAlertVolume(+e.target.value)}
              aria-label="Alert audio volume"
              className="w-14 h-1 accent-emerald-400 cursor-pointer"
            />
            <span className="text-[10px] text-slate-400 tabular w-7 text-right">
              {alertVolume}%
            </span>
          </div>

          <button
            onClick={() => setPaused(p => !p)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-white/[0.08] text-slate-300 hover:bg-white/[0.05] transition-colors"
          >
            {paused ? <Play size={11} /> : <Pause size={11} />}
            <span>{paused ? 'Resume' : 'Pause'}</span>
          </button>

          <button
            onClick={() => setExpanded(e => !e)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-white/[0.08] text-slate-300 hover:bg-white/[0.05] transition-colors tabular"
          >
            <span>Feed ({alerts.length})</span>
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-white/[0.08] max-h-56 overflow-y-auto">
          {alerts.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              No trend reversals, whale prints, or volume spikes detected yet in this session.
            </div>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th>Time</th>
                  <th>Alert</th>
                  <th>Market</th>
                  <th>DEX</th>
                  <th className="text-right">Size / Vol</th>
                  <th className="text-right">Price</th>
                  <th>Trader</th>
                  <th className="text-right">Trade</th>
                </tr>
              </thead>
              <tbody>
                {alerts.slice(0, 25).map(a => (
                  <tr
                    key={a.id}
                    onClick={() => onPickCoin(a.coin)}
                    className="hover:bg-white/[0.03] cursor-pointer"
                  >
                    <td className="text-xs text-slate-400 tabular">
                      {new Date(a.time).toLocaleTimeString()}
                    </td>
                    <td
                      className={`text-xs font-semibold ${
                        a.kind === 'new_listing' || a.kind === 'spike'
                          ? 'text-amber-300'
                          : a.side === 'BUY'
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {a.kind === 'new_listing'
                        ? 'NEW LISTING'
                        : a.kind === 'reversal'
                        ? `TREND REV → ${a.side === 'BUY' ? 'LONG' : 'SHORT'}`
                        : a.kind === 'spike'
                        ? `VOL SPIKE ${a.multiplier?.toFixed(1)}x (${a.side})`
                        : `WHALE ${a.side}`}
                    </td>
                    <td className="font-semibold text-white">
                      <span className="inline-flex items-center gap-1.5">
                        <span>{a.coin}</span>
                        {a.kind === 'new_listing' && (
                          <span className="px-1 py-0.2 rounded text-[9px] font-bold bg-amber-400/20 text-amber-300 border border-amber-400/45">
                            NEW
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="text-xs text-slate-400">{a.dexLabel}</td>
                    <td className="text-right tabular font-medium text-white">
                      {a.kind === 'new_listing'
                        ? 'Live on HL'
                        : a.kind === 'reversal'
                        ? '15m Confirmed'
                        : usd(a.notional)}
                    </td>
                    <td className="text-right tabular text-slate-300">{fmtPx(a.price)}</td>
                    <td className="text-xs tabular" onClick={e => e.stopPropagation()}>
                      {a.wallet ? (
                        <button
                          onClick={() => onInspectWallet(a.wallet!)}
                          className="text-slate-400 hover:text-emerald-300 underline decoration-white/15 underline-offset-2"
                        >
                          {short(a.wallet)}
                        </button>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="text-right" onClick={e => e.stopPropagation()}>
                      <a
                        href={tradeUrl(a.coin)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
                      >
                        <span>Trade</span>
                        <ArrowUpRight size={12} />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
