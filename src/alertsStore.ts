import type { Market } from './api';

export const STARRED_STORAGE_KEY = 'hs_starred_coins';
export const ALERTS_STORAGE_KEY = 'hs_price_ai_alerts_v1';
export const TRIGGERED_ALERTS_KEY = 'hs_triggered_alerts_v1';
export const SCAN_SCORES_CACHE_KEY = 'hs_latest_ai_scan_scores_v1';
export const ALERT_SOUND_KEY = 'hs_alert_sound_v1';

export type AlertRuleType =
  | 'PRICE_ABOVE'
  | 'PRICE_BELOW'
  | 'AI_SCORE_ABOVE'
  | 'AI_SCORE_BELOW'
  | 'CHG_PCT_ABS';

export interface AlertRule {
  id: string;
  coin: string;
  type: AlertRuleType;
  target: number;
  repeat: boolean;
  active: boolean;
  note?: string;
  createdAt: number;
  lastTriggeredAt?: number;
}

export interface TriggeredAlertEvent {
  id: string;
  ruleId: string;
  coin: string;
  type: AlertRuleType;
  target: number;
  actualValue: number;
  tone: 'up' | 'down' | 'neutral';
  message: string;
  sourceLabel?: string;
  ts: number;
  read?: boolean;
}

export interface CachedScanScore {
  score: number;
  signal: 'LONG' | 'SHORT' | 'TUNGGU';
  updatedAt: number;
}

export type ScanScoreMap = Record<string, CachedScanScore>;

export const ALERT_TYPE_LABELS: Record<AlertRuleType, string> = {
  PRICE_ABOVE: 'Harga naik di atas ($)',
  PRICE_BELOW: 'Harga turun di bawah ($)',
  AI_SCORE_ABOVE: 'Skor AI ≥ (Sinyal Naik)',
  AI_SCORE_BELOW: 'Skor AI ≤ (Sinyal Turun)',
  CHG_PCT_ABS: 'Perubahan 24j ≥ (±%)',
};

export function saveScanScoresSnapshot(
  rows: Array<{ coin: string; score: number; signal: 'LONG' | 'SHORT' | 'TUNGGU' }>
): void {
  if (typeof window === 'undefined' || !rows.length) return;
  try {
    const now = Date.now();
    const raw = window.localStorage.getItem(SCAN_SCORES_CACHE_KEY);
    const existing: ScanScoreMap = raw ? JSON.parse(raw) : {};
    const next: ScanScoreMap = { ...existing };
    for (const r of rows) {
      next[r.coin] = { score: r.score, signal: r.signal, updatedAt: now };
    }
    window.localStorage.setItem(SCAN_SCORES_CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function loadScanScoresSnapshot(): ScanScoreMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SCAN_SCORES_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as ScanScoreMap) : {};
  } catch {
    return {};
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Returns exact Multi-Coin Scanner AI score when fresh (< 20 min),
 * otherwise computes a live deterministic 0..100 market score from WebSocket ticker data.
 */
export function computeLiveMarketAiScore(
  m: Market,
  scanScores?: ScanScoreMap
): { score: number; source: 'SCANNER' | 'LIVE' } {
  const cached = scanScores?.[m.coin];
  if (cached && Date.now() - cached.updatedAt < 20 * 60 * 1000) {
    return { score: Math.round(clamp(cached.score, 0, 100)), source: 'SCANNER' };
  }

  let raw = 50;
  // Momentum 24h (+/-22)
  raw += clamp(m.chg * 3.0, -22, 22);
  // Mark vs Oracle premium (+/-10)
  raw += clamp(m.premium * 14, -10, 10);
  // Funding APR contrarian heat guard (+/-12)
  if (m.fundingApr > 35) raw -= 10;
  else if (m.fundingApr > 18) raw -= 4;
  else if (m.fundingApr < -20) raw += 10;
  else if (m.fundingApr < -8) raw += 4;
  // Liquidity confidence pull toward neutral for tiny volume coins
  if (m.vol < 250000) {
    raw = 50 + (raw - 50) * 0.4;
  }

  return { score: Math.round(clamp(raw, 5, 95)), source: 'LIVE' };
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playAlertChime(tone: 'up' | 'down' | 'neutral' = 'neutral'): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const freqs =
      tone === 'up'
        ? [587.33, 880] // D5 -> A5 (bright ascending)
        : tone === 'down'
        ? [523.25, 349.23] // C5 -> F4 (clear descending)
        : [659.25, 783.99]; // E5 -> G5 (soft chime)

    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.24);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.26);
    });
  } catch {
    // silently ignore autoplay or audio errors
  }
}
