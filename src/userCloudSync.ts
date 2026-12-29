import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type { AlertRule, AlertRuleType } from './alertsStore';

export type EntryReasonTag =
  | 'FUSION_AI'
  | 'BREAKOUT'
  | 'PULLBACK'
  | 'WHALE_FLOW'
  | 'FUNDING_REV'
  | 'MANUAL';

export const ENTRY_REASON_TAG_META: Record<
  EntryReasonTag,
  { label: string; shortLabel: string; colorClass: string; desc: string }
> = {
  FUSION_AI: {
    label: 'Sinyal AI + SMA Fusion',
    shortLabel: 'AI Fusion',
    colorClass: 'bg-emerald-400/15 text-emerald-300 border-emerald-400/35',
    desc: 'Skor PyTorch searah dengan konfirmasi sinyal SMA.',
  },
  BREAKOUT: {
    label: 'Breakout Level',
    shortLabel: 'Breakout',
    colorClass: 'bg-sky-400/15 text-sky-300 border-sky-400/35',
    desc: 'Harga menembus area resistance atau support penting.',
  },
  PULLBACK: {
    label: 'Pullback / Retest',
    shortLabel: 'Pullback',
    colorClass: 'bg-indigo-400/15 text-indigo-300 border-indigo-400/35',
    desc: 'Masuk saat koreksi sehat searah tren utama.',
  },
  WHALE_FLOW: {
    label: 'Arus Whale / Orderflow',
    shortLabel: 'Whale Flow',
    colorClass: 'bg-amber-400/15 text-amber-300 border-amber-400/35',
    desc: 'Mengikuti tekanan beli/jual besar di orderbook atau radar whale.',
  },
  FUNDING_REV: {
    label: 'Reversal Funding Ekstrem',
    shortLabel: 'Funding Rev',
    colorClass: 'bg-purple-400/15 text-purple-300 border-purple-400/35',
    desc: 'Posisi contrarian saat funding rate terlalu panas/dingin.',
  },
  MANUAL: {
    label: 'Entry Manual / Lainnya',
    shortLabel: 'Manual',
    colorClass: 'bg-white/[0.06] text-slate-300 border-white/[0.15]',
    desc: 'Keputusan diskresi pribadi di luar kategori otomatis.',
  },
};

export const ENTRY_REASON_TAG_LIST: EntryReasonTag[] = [
  'FUSION_AI',
  'BREAKOUT',
  'PULLBACK',
  'WHALE_FLOW',
  'FUNDING_REV',
  'MANUAL',
];

export interface SyncedPaperTradeRecord {
  id: string;
  coin: string;
  tf: string;
  side: 'LONG' | 'SHORT';
  mode: 'AUTO_FUSION' | 'MANUAL_FUSION';
  status: 'OPEN' | 'CLOSED';
  closeReason?: 'TP_HIT' | 'SL_HIT' | 'MAX_DD_HIT' | 'SMA_EXIT' | 'MANUAL';
  entryPx: number;
  exitPx?: number;
  slPx: number;
  tpPx: number;
  leverage: number;
  sizeTokens: number;
  notionalUsd: number;
  marginUsd: number;
  pytorchScore: number;
  smaSignal: 0 | 1;
  smaWindowLabel: string;
  quantAlphaPct: number;
  openedAtMs: number;
  closedAtMs?: number;
  realizedPnlUsd?: number;
  realizedRoePct?: number;
  entryTag?: EntryReasonTag;
  journalNote?: string;
}

export interface SyncedTradingSettings {
  starred: string[];
  alertSoundEnabled: boolean;
  equityUsd: number;
  dailyGuardEnabled: boolean;
  dailyLossLimitPct: number;
  maxDailyConsecutiveLosses: number;
  maxDrawdownRoePct: number;
  targetRoePct: number;
  updatedAtMs: number;
}

const VALID_ALERT_TYPES: AlertRuleType[] = [
  'PRICE_ABOVE',
  'PRICE_BELOW',
  'AI_SCORE_ABOVE',
  'AI_SCORE_BELOW',
  'CHG_PCT_ABS',
];

const VALID_CLOSE_REASONS = new Set(['TP_HIT', 'SL_HIT', 'MAX_DD_HIT', 'SMA_EXIT', 'MANUAL']);
const VALID_ENTRY_TAGS = new Set<EntryReasonTag>(ENTRY_REASON_TAG_LIST);

export function sanitizeDocId(raw: string, maxLen = 128): string {
  const cleaned = String(raw || 'item')
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

function clampNum(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function canSyncUser(): string | null {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;
  return sanitizeDocId(user.uid, 128);
}

function buildStatePayload(uid: string, s: SyncedTradingSettings, includeCreatedAt: boolean) {
  const starred = Array.from(
    new Set(
      (s.starred || [])
        .map(c => String(c || '').trim().slice(0, 32))
        .filter(Boolean)
    )
  ).slice(0, 80);

  const base: Record<string, unknown> = {
    userId: uid,
    starred,
    alertSoundEnabled: Boolean(s.alertSoundEnabled),
    equityUsd: clampNum(Number(s.equityUsd), 50, 100000000, 5000),
    dailyGuardEnabled: Boolean(s.dailyGuardEnabled),
    dailyLossLimitPct: clampNum(Number(s.dailyLossLimitPct), 1, 50, 5),
    maxDailyConsecutiveLosses: Math.floor(clampNum(Number(s.maxDailyConsecutiveLosses), 0, 10, 3)),
    maxDrawdownRoePct: clampNum(Number(s.maxDrawdownRoePct), 0.5, 100, 10),
    targetRoePct: clampNum(Number(s.targetRoePct), 1, 500, 20),
    updatedAtMs: Math.floor(clampNum(Number(s.updatedAtMs || Date.now()), 0, 9999999999999, Date.now())),
    updatedAt: serverTimestamp(),
  };

  if (includeCreatedAt) {
    base.createdAt = serverTimestamp();
  }
  return base;
}

export async function ensureUserTradingStateDoc(
  uid: string,
  settings: SyncedTradingSettings
): Promise<boolean> {
  const path = `user_trading_state/${uid}`;
  const ref = doc(db, 'user_trading_state', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, buildStatePayload(uid, settings, true));
      return true;
    }
    return false;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveUserTradingStateToCloud(
  settings: SyncedTradingSettings
): Promise<void> {
  const uid = canSyncUser();
  if (!uid) return;
  const path = `user_trading_state/${uid}`;
  const ref = doc(db, 'user_trading_state', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, buildStatePayload(uid, settings, true));
    } else {
      await updateDoc(ref, buildStatePayload(uid, settings, false));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadUserTradingStateFromCloud(): Promise<SyncedTradingSettings | null> {
  const uid = canSyncUser();
  if (!uid) return null;
  const path = `user_trading_state/${uid}`;
  const ref = doc(db, 'user_trading_state', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    return {
      starred: Array.isArray(d.starred)
        ? d.starred.filter((x): x is string => typeof x === 'string').slice(0, 80)
        : [],
      alertSoundEnabled: d.alertSoundEnabled !== false,
      equityUsd: typeof d.equityUsd === 'number' ? d.equityUsd : 5000,
      dailyGuardEnabled: d.dailyGuardEnabled !== false,
      dailyLossLimitPct: typeof d.dailyLossLimitPct === 'number' ? d.dailyLossLimitPct : 5,
      maxDailyConsecutiveLosses:
        typeof d.maxDailyConsecutiveLosses === 'number' ? d.maxDailyConsecutiveLosses : 3,
      maxDrawdownRoePct: typeof d.maxDrawdownRoePct === 'number' ? d.maxDrawdownRoePct : 10,
      targetRoePct: typeof d.targetRoePct === 'number' ? d.targetRoePct : 20,
      updatedAtMs: typeof d.updatedAtMs === 'number' ? d.updatedAtMs : 0,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function loadAlertRulesFromCloud(): Promise<AlertRule[]> {
  const uid = canSyncUser();
  if (!uid) return [];
  const path = `user_trading_state/${uid}/alert_rules`;
  try {
    const q = query(
      collection(db, 'user_trading_state', uid, 'alert_rules'),
      where('ownerUid', '==', uid),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map(docSnap => {
        const d = docSnap.data() as Record<string, unknown>;
        const rawType = String(d.type || 'PRICE_ABOVE') as AlertRuleType;
        const type: AlertRuleType = VALID_ALERT_TYPES.includes(rawType) ? rawType : 'PRICE_ABOVE';
        return {
          id: String(d.ruleId || docSnap.id),
          coin: String(d.coin || 'BTC'),
          type,
          target: typeof d.target === 'number' ? d.target : 0,
          repeat: Boolean(d.repeat),
          active: d.active !== false,
          note: typeof d.note === 'string' && d.note.length > 0 ? d.note : undefined,
          createdAt: typeof d.createdAtMs === 'number' ? d.createdAtMs : Date.now(),
          lastTriggeredAt:
            typeof d.lastTriggeredAtMs === 'number' ? d.lastTriggeredAtMs : undefined,
        } satisfies AlertRule;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertAlertRuleToCloud(rule: AlertRule): Promise<void> {
  const uid = canSyncUser();
  if (!uid) return;
  const ruleId = sanitizeDocId(rule.id, 64);
  const path = `user_trading_state/${uid}/alert_rules/${ruleId}`;
  const ref = doc(db, 'user_trading_state', uid, 'alert_rules', ruleId);
  try {
    const snap = await getDoc(ref);
    const common: Record<string, unknown> = {
      ruleId,
      ownerUid: uid,
      coin: String(rule.coin || 'BTC').slice(0, 32),
      type: VALID_ALERT_TYPES.includes(rule.type) ? rule.type : 'PRICE_ABOVE',
      target: clampNum(Number(rule.target), -100000000, 100000000, 0),
      repeat: Boolean(rule.repeat),
      active: Boolean(rule.active),
      note: String(rule.note || '').slice(0, 120),
      updatedAt: serverTimestamp(),
    };
    if (typeof rule.lastTriggeredAt === 'number' && Number.isFinite(rule.lastTriggeredAt)) {
      common.lastTriggeredAtMs = Math.floor(clampNum(rule.lastTriggeredAt, 0, 9999999999999, 0));
    }
    if (!snap.exists()) {
      await setDoc(ref, {
        ...common,
        createdAtMs: Math.floor(clampNum(Number(rule.createdAt || Date.now()), 0, 9999999999999, Date.now())),
        createdAt: serverTimestamp(),
      });
    } else {
      const existingData = snap.data() as { createdAt?: Timestamp; createdAtMs?: number };
      await updateDoc(ref, {
        ...common,
        createdAtMs: existingData.createdAtMs ?? Math.floor(rule.createdAt || Date.now()),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteAlertRuleFromCloud(ruleIdRaw: string): Promise<void> {
  const uid = canSyncUser();
  if (!uid) return;
  const ruleId = sanitizeDocId(ruleIdRaw, 64);
  const path = `user_trading_state/${uid}/alert_rules/${ruleId}`;
  try {
    await deleteDoc(doc(db, 'user_trading_state', uid, 'alert_rules', ruleId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadPaperTradesFromCloud(): Promise<SyncedPaperTradeRecord[]> {
  const uid = canSyncUser();
  if (!uid) return [];
  const path = `user_trading_state/${uid}/paper_trades`;
  try {
    const q = query(
      collection(db, 'user_trading_state', uid, 'paper_trades'),
      where('ownerUid', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map(docSnap => {
        const d = docSnap.data() as Record<string, unknown>;
        const rawTag = typeof d.entryTag === 'string' ? (d.entryTag as EntryReasonTag) : undefined;
        const entryTag = rawTag && VALID_ENTRY_TAGS.has(rawTag) ? rawTag : undefined;
        const rawClose = typeof d.closeReason === 'string' ? d.closeReason : undefined;
        const closeReason =
          rawClose && VALID_CLOSE_REASONS.has(rawClose)
            ? (rawClose as SyncedPaperTradeRecord['closeReason'])
            : undefined;
        return {
          id: String(d.tradeId || docSnap.id),
          coin: String(d.coin || 'BTC'),
          tf: String(d.tf || '1h'),
          side: d.side === 'SHORT' ? 'SHORT' : 'LONG',
          mode: d.mode === 'AUTO_FUSION' ? 'AUTO_FUSION' : 'MANUAL_FUSION',
          status: d.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
          closeReason,
          entryPx: typeof d.entryPx === 'number' ? d.entryPx : 0,
          exitPx: typeof d.exitPx === 'number' ? d.exitPx : undefined,
          slPx: typeof d.slPx === 'number' ? d.slPx : 0,
          tpPx: typeof d.tpPx === 'number' ? d.tpPx : 0,
          leverage: typeof d.leverage === 'number' ? d.leverage : 1,
          sizeTokens: typeof d.sizeTokens === 'number' ? d.sizeTokens : 0,
          notionalUsd: typeof d.notionalUsd === 'number' ? d.notionalUsd : 0,
          marginUsd: typeof d.marginUsd === 'number' ? d.marginUsd : 0,
          pytorchScore: typeof d.pytorchScore === 'number' ? d.pytorchScore : 0,
          smaSignal: d.smaSignal === 1 ? 1 : 0,
          smaWindowLabel: String(d.smaWindowLabel || ''),
          quantAlphaPct: typeof d.quantAlphaPct === 'number' ? d.quantAlphaPct : 0,
          openedAtMs: typeof d.openedAtMs === 'number' ? d.openedAtMs : Date.now(),
          closedAtMs: typeof d.closedAtMs === 'number' ? d.closedAtMs : undefined,
          realizedPnlUsd: typeof d.realizedPnlUsd === 'number' ? d.realizedPnlUsd : undefined,
          realizedRoePct: typeof d.realizedRoePct === 'number' ? d.realizedRoePct : undefined,
          entryTag,
          journalNote: typeof d.journalNote === 'string' && d.journalNote.length > 0 ? d.journalNote : undefined,
        } satisfies SyncedPaperTradeRecord;
      })
      .sort((a, b) => b.openedAtMs - a.openedAtMs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertPaperTradeToCloud(
  trade: SyncedPaperTradeRecord,
  knownStatus?: 'MISSING' | 'OPEN' | 'CLOSED'
): Promise<void> {
  const uid = canSyncUser();
  if (!uid) return;
  const tradeId = sanitizeDocId(trade.id, 128);
  const path = `user_trading_state/${uid}/paper_trades/${tradeId}`;
  const ref = doc(db, 'user_trading_state', uid, 'paper_trades', tradeId);

  const sanitizedTag =
    trade.entryTag && VALID_ENTRY_TAGS.has(trade.entryTag) ? trade.entryTag : undefined;
  const sanitizedNote =
    typeof trade.journalNote === 'string' ? trade.journalNote.trim().slice(0, 200) : undefined;
  const sanitizedClose =
    trade.closeReason && VALID_CLOSE_REASONS.has(trade.closeReason)
      ? trade.closeReason
      : undefined;

  let existingStatus: 'MISSING' | 'OPEN' | 'CLOSED' | undefined = knownStatus;
  if (!existingStatus) {
    try {
      const snap = await getDoc(ref);
      existingStatus = snap.exists()
        ? (snap.data()?.status === 'CLOSED' ? 'CLOSED' : 'OPEN')
        : 'MISSING';
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }
  }

  if (existingStatus === 'MISSING') {
    const createPayload: Record<string, unknown> = {
      tradeId,
      ownerUid: uid,
      coin: String(trade.coin || 'BTC').slice(0, 32),
      tf: String(trade.tf || '1h').slice(0, 12),
      side: trade.side === 'SHORT' ? 'SHORT' : 'LONG',
      mode: trade.mode === 'AUTO_FUSION' ? 'AUTO_FUSION' : 'MANUAL_FUSION',
      status: trade.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
      entryPx: clampNum(Number(trade.entryPx), 0, 1000000000, 0),
      slPx: clampNum(Number(trade.slPx), 0, 1000000000, 0),
      tpPx: clampNum(Number(trade.tpPx), 0, 1000000000, 0),
      leverage: clampNum(Number(trade.leverage), 0.5, 200, 1),
      sizeTokens: clampNum(Number(trade.sizeTokens), 0, 1000000000000000, 0),
      notionalUsd: clampNum(Number(trade.notionalUsd), 0, 1000000000000, 0),
      marginUsd: clampNum(Number(trade.marginUsd), 0, 1000000000000, 0),
      pytorchScore: clampNum(Number(trade.pytorchScore), 0, 100, 0),
      smaSignal: trade.smaSignal === 1 ? 1 : 0,
      smaWindowLabel: String(trade.smaWindowLabel || '').slice(0, 24),
      quantAlphaPct: clampNum(Number(trade.quantAlphaPct), -1000000, 1000000, 0),
      openedAtMs: Math.floor(
        clampNum(Number(trade.openedAtMs || Date.now()), 0, 9999999999999, Date.now())
      ),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (sanitizedClose) createPayload.closeReason = sanitizedClose;
    if (typeof trade.exitPx === 'number' && Number.isFinite(trade.exitPx)) {
      createPayload.exitPx = clampNum(trade.exitPx, 0, 1000000000, 0);
    }
    if (typeof trade.closedAtMs === 'number' && Number.isFinite(trade.closedAtMs)) {
      createPayload.closedAtMs = Math.floor(
        clampNum(trade.closedAtMs, 0, 9999999999999, Date.now())
      );
    }
    if (typeof trade.realizedPnlUsd === 'number' && Number.isFinite(trade.realizedPnlUsd)) {
      createPayload.realizedPnlUsd = clampNum(
        trade.realizedPnlUsd,
        -1000000000000,
        1000000000000,
        0
      );
    }
    if (typeof trade.realizedRoePct === 'number' && Number.isFinite(trade.realizedRoePct)) {
      createPayload.realizedRoePct = clampNum(trade.realizedRoePct, -1000000, 10000000, 0);
    }
    if (sanitizedTag) createPayload.entryTag = sanitizedTag;
    if (sanitizedNote !== undefined) createPayload.journalNote = sanitizedNote;
    try {
      await setDoc(ref, createPayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    return;
  }

  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (existingStatus === 'OPEN') {
    updatePayload.status = trade.status === 'CLOSED' ? 'CLOSED' : 'OPEN';
    if (sanitizedClose) updatePayload.closeReason = sanitizedClose;
    if (typeof trade.exitPx === 'number' && Number.isFinite(trade.exitPx)) {
      updatePayload.exitPx = clampNum(trade.exitPx, 0, 1000000000, 0);
    }
    if (typeof trade.closedAtMs === 'number' && Number.isFinite(trade.closedAtMs)) {
      updatePayload.closedAtMs = Math.floor(
        clampNum(trade.closedAtMs, 0, 9999999999999, Date.now())
      );
    }
    if (typeof trade.realizedPnlUsd === 'number' && Number.isFinite(trade.realizedPnlUsd)) {
      updatePayload.realizedPnlUsd = clampNum(
        trade.realizedPnlUsd,
        -1000000000000,
        1000000000000,
        0
      );
    }
    if (typeof trade.realizedRoePct === 'number' && Number.isFinite(trade.realizedRoePct)) {
      updatePayload.realizedRoePct = clampNum(trade.realizedRoePct, -1000000, 10000000, 0);
    }
  }

  if (sanitizedTag) updatePayload.entryTag = sanitizedTag;
  if (sanitizedNote !== undefined) updatePayload.journalNote = sanitizedNote;

  if (Object.keys(updatePayload).length > 1) {
    try {
      await updateDoc(ref, updatePayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}

export async function syncPaperTradeAndAlertSnapshot(params: {
  settings: SyncedTradingSettings;
  localAlerts: AlertRule[];
  localTrades: SyncedPaperTradeRecord[];
}): Promise<{
  mergedSettings: SyncedTradingSettings;
  mergedAlerts: AlertRule[];
  mergedTrades: SyncedPaperTradeRecord[];
}> {
  const uid = canSyncUser();
  if (!uid) {
    return {
      mergedSettings: params.settings,
      mergedAlerts: params.localAlerts,
      mergedTrades: params.localTrades,
    };
  }

  // Ensure parent doc exists first for Master Gate rules
  const createdParent = await ensureUserTradingStateDoc(uid, params.settings);
  const [cloudSettings, cloudAlerts, cloudTrades] = await Promise.all([
    createdParent ? Promise.resolve(params.settings) : loadUserTradingStateFromCloud(),
    loadAlertRulesFromCloud(),
    loadPaperTradesFromCloud(),
  ]);

  // 1. Merge settings (newest wins, keep union of starred coins)
  const mergedStarred = Array.from(
    new Set([...(cloudSettings?.starred ?? []), ...(params.settings.starred ?? [])])
  ).slice(0, 80);

  const cloudNewer = (cloudSettings?.updatedAtMs ?? 0) > (params.settings.updatedAtMs ?? 0);
  const mergedSettings: SyncedTradingSettings = {
    ...(cloudNewer && cloudSettings ? cloudSettings : params.settings),
    starred: mergedStarred,
    updatedAtMs: Math.max(cloudSettings?.updatedAtMs ?? 0, params.settings.updatedAtMs ?? Date.now()),
  };
  await saveUserTradingStateToCloud(mergedSettings);

  // 2. Merge alert rules by ID
  const alertMap = new Map<string, AlertRule>();
  for (const r of cloudAlerts) alertMap.set(sanitizeDocId(r.id, 64), r);
  const alertsToPush: AlertRule[] = [];
  for (const r of params.localAlerts) {
    const key = sanitizeDocId(r.id, 64);
    const existing = alertMap.get(key);
    if (!existing) {
      alertMap.set(key, r);
      alertsToPush.push(r);
    } else if ((r.lastTriggeredAt ?? 0) > (existing.lastTriggeredAt ?? 0)) {
      alertMap.set(key, r);
      alertsToPush.push(r);
    }
  }
  const mergedAlerts = Array.from(alertMap.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 60);

  // 3. Merge paper trades by ID (CLOSED wins over OPEN; keep latest tag/note)
  const tradeMap = new Map<string, SyncedPaperTradeRecord>();
  const existingStatusMap = new Map<string, 'OPEN' | 'CLOSED'>();
  for (const t of cloudTrades) {
    const key = sanitizeDocId(t.id, 128);
    tradeMap.set(key, t);
    existingStatusMap.set(key, t.status);
  }
  const tradesToPush: Array<{ trade: SyncedPaperTradeRecord; knownStatus: 'MISSING' | 'OPEN' | 'CLOSED' }> = [];
  for (const t of params.localTrades) {
    const key = sanitizeDocId(t.id, 128);
    const existing = tradeMap.get(key);
    if (!existing) {
      tradeMap.set(key, t);
      tradesToPush.push({ trade: t, knownStatus: 'MISSING' });
    } else {
      const pickStatus =
        t.status === 'CLOSED' || existing.status === 'CLOSED' ? 'CLOSED' : 'OPEN';
      const src = t.status === 'CLOSED' && existing.status !== 'CLOSED' ? t : existing;
      const merged: SyncedPaperTradeRecord = {
        ...src,
        status: pickStatus,
        entryTag: t.entryTag ?? existing.entryTag,
        journalNote: t.journalNote ?? existing.journalNote,
      };
      tradeMap.set(key, merged);
      if (
        (t.status === 'CLOSED' && existing.status === 'OPEN') ||
        (t.entryTag && t.entryTag !== existing.entryTag) ||
        (t.journalNote && t.journalNote !== existing.journalNote)
      ) {
        tradesToPush.push({
          trade: merged,
          knownStatus: existingStatusMap.get(key) ?? existing.status,
        });
      }
    }
  }
  const mergedTrades = Array.from(tradeMap.values())
    .sort((a, b) => b.openedAtMs - a.openedAtMs)
    .slice(0, 100);

  // Push only diffs (bounded sequentially/small batch to respect quotas)
  for (const r of alertsToPush.slice(0, 30)) {
    await upsertAlertRuleToCloud(r);
  }
  for (const item of tradesToPush.slice(0, 40)) {
    await upsertPaperTradeToCloud(item.trade, item.knownStatus);
  }

  return { mergedSettings, mergedAlerts, mergedTrades };
}
