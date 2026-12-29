/**
 * Centralized Runtime Security Guard for HyperScope:
 * 1. Global NUKE & Web3 Execution Freeze Gate (blocks wallet signing/txs & mutations)
 * 2. Strict Anti-SSRF RPC URL Validator (blocks non-HTTPS, localhost, RFC1918, cloud metadata)
 * 3. Anti-XSS External URL & Path Sanitizer
 * 4. Prototype-Pollution-Safe JSON Parser for untrusted storage payloads
 */

export interface RuntimeSecurityLockState {
  siteNuked: boolean;
  freezeWeb3Execution: boolean;
  isOwnerDev: boolean;
}

let runtimeLockState: RuntimeSecurityLockState = {
  siteNuked: false,
  freezeWeb3Execution: false,
  isOwnerDev: false,
};

export function setGlobalRuntimeSecurityLock(next: RuntimeSecurityLockState): void {
  runtimeLockState = {
    siteNuked: Boolean(next.siteNuked),
    freezeWeb3Execution: Boolean(next.freezeWeb3Execution),
    isOwnerDev: Boolean(next.isOwnerDev),
  };
}

export function getGlobalRuntimeSecurityLock(): RuntimeSecurityLockState {
  return runtimeLockState;
}

export type SecurityEventType =
  | 'NUKE_ON'
  | 'NUKE_OFF'
  | 'WEB3_FREEZE'
  | 'WEB3_UNFREEZE'
  | 'TAB_LOCK'
  | 'SPAM_BLOCKED'
  | 'XSS_BLOCKED'
  | 'SSRF_BLOCKED'
  | 'MODERATION'
  | 'SAFE_CHECK';

export type SecurityEventSeverity = 'info' | 'warn' | 'critical';

export interface SecurityEventRecord {
  id: string;
  ts: number;
  type: SecurityEventType;
  severity: SecurityEventSeverity;
  title: string;
  detail: string;
}

const AUDIT_STORAGE_KEY = 'hs_security_audit_log_v1';
const MAX_AUDIT_EVENTS = 80;

const POISON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function stripPoisonKeys(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(item => stripPoisonKeys(item, depth + 1));
  }
  const src = value as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (POISON_KEYS.has(k)) continue;
    clean[k] = stripPoisonKeys(v, depth + 1);
  }
  return clean;
}

export function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return stripPoisonKeys(parsed) as T;
  } catch {
    return fallback;
  }
}

type SecurityLogListener = (events: SecurityEventRecord[]) => void;
type SecurityEventRemoteSink = (event: SecurityEventRecord) => void;
const logListeners = new Set<SecurityLogListener>();
let remoteEventSink: SecurityEventRemoteSink | null = null;
let memoryEvents: SecurityEventRecord[] | null = null;

export function setSecurityEventRemoteSink(sink: SecurityEventRemoteSink | null): void {
  remoteEventSink = sink;
}

function loadEventsFromStorage(): SecurityEventRecord[] {
  if (memoryEvents !== null) return memoryEvents;
  if (typeof window === 'undefined') {
    memoryEvents = [];
    return memoryEvents;
  }
  try {
    const raw = window.localStorage.getItem(AUDIT_STORAGE_KEY);
    const parsed = safeJsonParse<SecurityEventRecord[]>(raw, []);
    memoryEvents = Array.isArray(parsed)
      ? parsed
          .filter(e => e && typeof e.id === 'string' && typeof e.title === 'string')
          .slice(0, MAX_AUDIT_EVENTS)
      : [];
  } catch {
    memoryEvents = [];
  }
  return memoryEvents;
}

function persistAndEmit(next: SecurityEventRecord[]): void {
  memoryEvents = next.slice(0, MAX_AUDIT_EVENTS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(memoryEvents));
    } catch {
      // ignore storage quota errors
    }
  }
  for (const listener of logListeners) {
    listener(memoryEvents);
  }
}

export function recordSecurityEvent(params: {
  type: SecurityEventType;
  severity: SecurityEventSeverity;
  title: string;
  detail: string;
}): void {
  const prev = loadEventsFromStorage();
  const safeTitle = params.title.replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  const safeDetail = params.detail.replace(/[\r\n]+/g, ' ').trim().slice(0, 260);
  const entry: SecurityEventRecord = {
    id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ts: Date.now(),
    type: params.type,
    severity: params.severity,
    title: safeTitle,
    detail: safeDetail,
  };
  persistAndEmit([entry, ...prev]);
  if (remoteEventSink) {
    try {
      remoteEventSink(entry);
    } catch {
      // remote audit sink must never break caller flow
    }
  }
}

export function getSecurityEvents(): SecurityEventRecord[] {
  return loadEventsFromStorage();
}

export function subscribeSecurityEvents(listener: SecurityLogListener): () => void {
  logListeners.add(listener);
  listener(loadEventsFromStorage());
  return () => {
    logListeners.delete(listener);
  };
}

export function clearSecurityEvents(): void {
  persistAndEmit([]);
}

export function assertSiteOperationalForAction(actionLabel = 'operasi ini'): void {
  if (runtimeLockState.siteNuked && !runtimeLockState.isOwnerDev) {
    recordSecurityEvent({
      type: 'NUKE_ON',
      severity: 'critical',
      title: 'Aksi Diblokir oleh Mode NUKE',
      detail: `Percobaan ${actionLabel} ditolak saat sistem sedang dikunci darurat.`,
    });
    throw new Error(
      `Akses diblokir oleh Mode NUKE Developer: ${actionLabel} dihentikan sementara demi keamanan sistem.`
    );
  }
}

export function assertWeb3OperationAllowed(actionLabel = 'transaksi Web3'): void {
  if (runtimeLockState.siteNuked) {
    recordSecurityEvent({
      type: 'WEB3_FREEZE',
      severity: 'critical',
      title: 'Transaksi Web3 Diblokir (NUKE)',
      detail: `Upaya ${actionLabel} ditahan otomatis karena Mode NUKE aktif.`,
    });
    throw new Error(
      `Mode NUKE aktif: ${actionLabel} diblokir otomatis untuk mengamankan aset dan smart contract.`
    );
  }
  if (runtimeLockState.freezeWeb3Execution) {
    recordSecurityEvent({
      type: 'WEB3_FREEZE',
      severity: 'warn',
      title: 'Transaksi Web3 Diblokir (Freeze)',
      detail: `Upaya ${actionLabel} ditahan karena eksekusi Web3 sedang dibekukan Developer.`,
    });
    throw new Error(
      `Eksekusi Web3 & Smart Contract sedang dibekukan sementara oleh Developer (${actionLabel} ditolak).`
    );
  }
}

const PRIVATE_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /\.localhost$/i,
  /^0\.0\.0\.0$/,
  /^127\./,
  /^10\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
  /^\[?::1\]?$/i,
  /^\[?fe[89ab][0-9a-f]:/i,
  /^\[?f[cd][0-9a-f]{2}:/i,
];

/**
 * Validates user-supplied EVM RPC URLs against SSRF, local port probing, and unsafe schemes.
 */
export function assertSafeRpcUrl(rawUrl: string): string {
  const clean = rawUrl.trim();
  if (!clean) {
    throw new Error('RPC URL tidak boleh kosong.');
  }
  if (clean.length > 300) {
    throw new Error('RPC URL terlalu panjang (maks 300 karakter).');
  }

  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error('Format RPC URL tidak valid.');
  }

  if (parsed.protocol !== 'https:') {
    recordSecurityEvent({
      type: 'SSRF_BLOCKED',
      severity: 'warn',
      title: 'RPC Non-HTTPS Ditolak',
      detail: `Protokol ${parsed.protocol} diblokir; wajib HTTPS.`,
    });
    throw new Error('Demi keamanan, RPC Endpoint wajib menggunakan protokol HTTPS (https://).');
  }

  if (parsed.username || parsed.password) {
    recordSecurityEvent({
      type: 'SSRF_BLOCKED',
      severity: 'warn',
      title: 'RPC Berkredensial Ditolak',
      detail: 'URL RPC tidak boleh menyertakan username/password.',
    });
    throw new Error('RPC URL tidak boleh menyertakan kredensial username/password.');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || PRIVATE_HOST_PATTERNS.some(re => re.test(host))) {
    recordSecurityEvent({
      type: 'SSRF_BLOCKED',
      severity: 'critical',
      title: 'Percobaan RPC Privat/SSRF Diblokir',
      detail: `Host lokal/privat "${host}" ditolak oleh guard anti-SSRF.`,
    });
    throw new Error('RPC URL ke alamat lokal/privat/metadata diblokir oleh proteksi SSRF.');
  }

  return parsed.toString();
}

export function safeExternalHttpsUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || PRIVATE_HOST_PATTERNS.some(re => re.test(host))) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeUrlSegment(raw: string, maxLen = 96): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9_.:-]/g, '')
    .slice(0, maxLen);
}
