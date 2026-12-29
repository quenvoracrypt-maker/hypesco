import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { isOwnerDevUser } from './forumChat';
import type {
  SecurityEventRecord,
  SecurityEventSeverity,
  SecurityEventType,
} from './securityGuard';

export interface FirestoreSecurityAuditRecord extends SecurityEventRecord {
  actorUid: string;
  source: 'db';
}

const PUBLIC_REPORTABLE_TYPES = new Set<SecurityEventType>([
  'SPAM_BLOCKED',
  'XSS_BLOCKED',
  'SSRF_BLOCKED',
  'SAFE_CHECK',
]);

function toSafeLogId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `sec_${Date.now()}`;
}

export async function writeSecurityAuditLogToDb(ev: SecurityEventRecord): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const isDev = isOwnerDevUser(user);
  if (!isDev && !PUBLIC_REPORTABLE_TYPES.has(ev.type)) {
    return;
  }

  const logId = toSafeLogId(ev.id);
  const safeTitle = (ev.title || 'Security Event').replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  const safeDetail = (ev.detail || '-').replace(/[\r\n]+/g, ' ').trim().slice(0, 260);
  if (!safeTitle || !safeDetail) return;

  try {
    await setDoc(doc(db, 'security_audit_logs', logId), {
      logId,
      actorUid: user.uid,
      type: ev.type,
      severity: ev.severity,
      title: safeTitle,
      detail: safeDetail,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // Non-blocking audit telemetry: log error silently without crashing UI flows
    console.warn('Audit log write skipped:', err instanceof Error ? err.message : 'unknown');
  }
}

export function subscribeSecurityAuditLogsFromDb(
  onData: (rows: FirestoreSecurityAuditRecord[]) => void,
  onError?: (msg: string) => void
): () => void {
  const user = auth.currentUser;
  if (!isOwnerDevUser(user)) {
    onData([]);
    return () => {};
  }

  const q = query(
    collection(db, 'security_audit_logs'),
    orderBy('createdAt', 'desc'),
    limit(80)
  );

  return onSnapshot(
    q,
    snap => {
      const rows: FirestoreSecurityAuditRecord[] = [];
      snap.forEach(d => {
        const raw = d.data() as Record<string, unknown>;
        const tsObj = raw.createdAt as Timestamp | undefined;
        const tsMs =
          tsObj && typeof tsObj.toMillis === 'function' ? tsObj.toMillis() : Date.now();
        rows.push({
          id: typeof raw.logId === 'string' ? raw.logId : d.id,
          ts: tsMs,
          type: (typeof raw.type === 'string' ? raw.type : 'SAFE_CHECK') as SecurityEventType,
          severity: (typeof raw.severity === 'string'
            ? raw.severity
            : 'info') as SecurityEventSeverity,
          title: typeof raw.title === 'string' ? raw.title : 'Event',
          detail: typeof raw.detail === 'string' ? raw.detail : '',
          actorUid: typeof raw.actorUid === 'string' ? raw.actorUid : '',
          source: 'db',
        });
      });
      onData(rows);
    },
    err => {
      if (onError) {
        onError(err instanceof Error ? err.message : 'Gagal membaca log keamanan database.');
      }
    }
  );
}

export async function clearSecurityAuditLogsFromDb(ids: string[]): Promise<number> {
  const user = auth.currentUser;
  if (!isOwnerDevUser(user)) {
    throw new Error('Hanya Owner/DEV terverifikasi yang dapat membersihkan log keamanan database.');
  }
  const uniqueIds = Array.from(new Set(ids.filter(Boolean))).slice(0, 40);
  if (uniqueIds.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    for (const id of uniqueIds) {
      batch.delete(doc(db, 'security_audit_logs', id));
    }
    await batch.commit();
    return uniqueIds.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'security_audit_logs');
  }
}
