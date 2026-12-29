import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  fmtPx,
  getAllDexWallets,
  getBook,
  getCandles,
  getRecentTrades,
  type Market,
  type PerpDex,
  type WhaleConcentrationSummary,
} from './api';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  computeAutoTradeSetup,
  computeEMA,
  computeGlobalMarketSentiment,
  computeLatestQuantSmaMetrics,
  computeMACD,
  computeOrderflow,
  computeRSI,
  computeTrendAnalysis,
  computeTrendTimeline,
  DEFAULT_AI_WEIGHTS,
  DEFAULT_CUSTOM_AI_RULES,
  DEFAULT_LOCAL_AI_SETTINGS,
  detectRsiDivergences,
  parseCandles,
  synthesizeCustomAiAnalysis,
  type CustomAiRule,
  type CustomAiWeights,
  type LocalAiSettings,
  type OnChainTrainedModel,
} from './indicators';

import type { User } from 'firebase/auth';
import { assertSiteOperationalForAction, safeJsonParse } from './securityGuard';

export const OWNER_DEV_EMAIL = 'quenvoracrypt@gmail.com';
export const OWNER_DEV_HYPE_ADDRESS = '0xC2DCEd7BcEFAF80a21Ce5efbadaCdbC8da3A83EA';

export function isOwnerDevWallet(address: string | null | undefined): boolean {
  if (!address) return false;
  return address.trim().toLowerCase() === OWNER_DEV_HYPE_ADDRESS.toLowerCase();
}

export function isOwnerDevUser(user: User | null | undefined): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === OWNER_DEV_EMAIL.toLowerCase()
  );
}

export type ForumEmbedType = 'none' | 'chart' | 'ai_score' | 'wallet';
export type ForumRoleTitle = 'member' | 'analyst' | 'creator' | 'influencer' | 'dev';

export interface ForumChannelRecord {
  channelId: string;
  coin: string;
  name: string;
  description: string;
  isOfficial: boolean;
  aiBotInvited: boolean;
  aiBotInvitedByUid: string;
  messageCount: number;
  createdByUid: string;
  updatedAtMs: number;
}

export interface ForumMessageRecord {
  messageId: string;
  channelId: string;
  coin: string;
  authorUid: string;
  authorName: string;
  isAiBot: boolean;
  botCommand: string;
  content: string;
  embedType: ForumEmbedType;
  embedTitle: string;
  embedSummary: string;
  embedCoin: string;
  embedPrice: number;
  embedChangePct: number;
  embedAiScore: number;
  embedWalletAddr: string;
  embedSparkline: number[];
  replyToId: string;
  replyToAuthor: string;
  replyToSnippet: string;
  isPinned: boolean;
  upvotes: number;
  downvotes: number;
  createdAtMs: number;
}

export interface ForumVoteRecord {
  voteId: string;
  messageId: string;
  voterUid: string;
  vote: 1 | -1;
}

export interface ForumProfileRecord {
  profileUid: string;
  displayName: string;
  reputation: number;
  helpfulVotes: number;
  messagesCount: number;
  roleTitle: ForumRoleTitle;
  isVerifiedBadge: boolean;
  isMuted: boolean;
  badgeNote: string;
  updatedAtMs: number;
}

export interface GlobalAppSettingsRecord {
  settingId: 'global';
  announcementEnabled: boolean;
  announcementText: string;
  allowPublicRooms: boolean;
  chatReadOnly: boolean;
  aiBotDefaultActive: boolean;
  featuredCoin: string;
  siteNuked: boolean;
  nukeReason: string;
  freezeWeb3Execution: boolean;
  disabledTabs: string[];
  updatedByUid: string;
  updatedAtMs: number;
}

export const DEFAULT_APP_SETTINGS: GlobalAppSettingsRecord = {
  settingId: 'global',
  announcementEnabled: false,
  announcementText: '',
  allowPublicRooms: true,
  chatReadOnly: false,
  aiBotDefaultActive: true,
  featuredCoin: 'BTC',
  siteNuked: false,
  nukeReason: 'Sistem sedang dihentikan sementara oleh Developer untuk investigasi keamanan dan perbaikan darurat.',
  freezeWeb3Execution: false,
  disabledTabs: [],
  updatedByUid: '',
  updatedAtMs: 0,
};

export interface CuratedChannelDef {
  channelId: string;
  coin: string;
  name: string;
  description: string;
}

export const OFFICIAL_FORUM_CHANNELS: CuratedChannelDef[] = [
  {
    channelId: 'btc',
    coin: 'BTC',
    name: 'btc-perp',
    description: 'Diskusi orderflow, funding, dan setup BTC-PERP bersama @HyperAI PyTorch.',
  },
  {
    channelId: 'eth',
    coin: 'ETH',
    name: 'eth-perp',
    description: 'Analisa struktur tren ETH-PERP, whale positioning & basis L1.',
  },
  {
    channelId: 'sol',
    coin: 'SOL',
    name: 'sol-perp',
    description: 'Diskusi momentum volatilitas SOL-PERP dan konfluensi SMA quant.',
  },
  {
    channelId: 'hype',
    coin: 'HYPE',
    name: 'hype-perp',
    description: 'Forum ekosistem Hyperliquid L1, token HYPE & arus likuiditas on-chain.',
  },
  {
    channelId: 'arb',
    coin: 'ARB',
    name: 'arb-perp',
    description: 'Ruang diskusi pair ARB-PERP & arbitrase funding lintas DEX.',
  },
  {
    channelId: 'sui',
    coin: 'SUI',
    name: 'sui-perp',
    description: 'Pantau breakout teknikal SUI-PERP & skor sinyal PyTorch.',
  },
  {
    channelId: 'doge',
    coin: 'DOGE',
    name: 'doge-perp',
    description: 'Tracking sentimen ritel vs whale skew pada pair DOGE-PERP.',
  },
  {
    channelId: 'macro_quant',
    coin: 'BTC',
    name: 'ai-quant-lab',
    description: 'Ruang riset strategi kuantitatif, bobot PyTorch & validasi backtest.',
  },
];

function toMs(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'number') return ts;
  return Date.now();
}

export function sanitizeChannelId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 32);
}

/**
 * Automatic Security Filter: blocks external URLs, invite links, shortened URLs,
 * bare spam domains, and wallet-drainer phishing phrases.
 */
export function detectExternalLinkOrSpam(text: string): string | null {
  const clean = text.trim();
  if (!clean) return 'Pesan tidak boleh kosong.';
  if (clean.length > 1000) return 'Pesan maksimal 1000 karakter.';

  const urlPatterns: Array<[RegExp, string]> = [
    [/https?:\/\//i, 'Tautan eksternal (http/https) diblokir otomatis demi keamanan komunitas.'],
    [/\bwww\./i, 'Tautan domain (www.) diblokir otomatis.'],
    [/\b(t\.me|telegram\.me|discord\.gg|discord\.com\/invite|bit\.ly|tinyurl\.com|linktr\.ee)\b/i, 'Tautan undangan atau shortlink eksternal dilarang di forum.'],
    [/\b[a-z0-9-]+\.(com|io|xyz|net|org|gg|app|site|vip|pro|club)\/\S+/i, 'Path URL eksternal tidak diizinkan demi mencegah phishing.'],
    [/(javascript:|vbscript:|data:text\/html|<script\b|onerror\s*=|onload\s*=|\beval\s*\()/i, 'Terdeteksi pola skrip berbahaya (XSS) yang diblokir sistem keamanan.'],
    [/(seed\s*phrase|private\s*key|claim\s*airdrop|connect\s*wallet\s*claim|free\s*nitro)/i, 'Terdeteksi pola phishing/scam (seed phrase / airdrop palsu).'],
  ];

  for (const [re, reason] of urlPatterns) {
    if (re.test(clean)) return reason;
  }
  return null;
}

export function subscribeForumChannels(
  onData: (channels: ForumChannelRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'forum_channels';
  const q = query(collection(db, path), where('isPublic', '==', true), limit(40));
  return onSnapshot(
    q,
    snap => {
      const list: ForumChannelRecord[] = snap.docs.map(d => {
        const data = d.data();
        return {
          channelId: String(data.channelId || d.id),
          coin: String(data.coin || 'BTC'),
          name: String(data.name || d.id),
          description: String(data.description || ''),
          isOfficial: Boolean(data.isOfficial),
          aiBotInvited: Boolean(data.aiBotInvited),
          aiBotInvitedByUid: String(data.aiBotInvitedByUid || ''),
          messageCount: Number(data.messageCount || 0),
          createdByUid: String(data.createdByUid || ''),
          updatedAtMs: toMs(data.updatedAt),
        };
      });
      onData(list);
    },
    err => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribePublicForumMessages(
  onData: (messages: ForumMessageRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'forum_messages';
  const q = query(collection(db, path), where('isPublic', '==', true), limit(160));
  return onSnapshot(
    q,
    snap => {
      const list: ForumMessageRecord[] = snap.docs
        .map(d => {
          const data = d.data();
          return {
            messageId: String(data.messageId || d.id),
            channelId: String(data.channelId || 'btc'),
            coin: String(data.coin || 'BTC'),
            authorUid: String(data.authorUid || ''),
            authorName: String(data.authorName || 'Trader'),
            isAiBot: Boolean(data.isAiBot),
            botCommand: String(data.botCommand || ''),
            content: String(data.content || ''),
            embedType: (data.embedType as ForumEmbedType) || 'none',
            embedTitle: String(data.embedTitle || ''),
            embedSummary: String(data.embedSummary || ''),
            embedCoin: String(data.embedCoin || ''),
            embedPrice: Number(data.embedPrice || 0),
            embedChangePct: Number(data.embedChangePct || 0),
            embedAiScore: Number(data.embedAiScore || 0),
            embedWalletAddr: String(data.embedWalletAddr || ''),
            embedSparkline: Array.isArray(data.embedSparkline)
              ? data.embedSparkline.map(Number).filter(Number.isFinite).slice(0, 24)
              : [],
            replyToId: String(data.replyToId || ''),
            replyToAuthor: String(data.replyToAuthor || ''),
            replyToSnippet: String(data.replyToSnippet || ''),
            isPinned: Boolean(data.isPinned),
            upvotes: Number(data.upvotes || 0),
            downvotes: Number(data.downvotes || 0),
            createdAtMs: toMs(data.createdAt),
          };
        })
        .sort((a, b) => a.createdAtMs - b.createdAtMs);
      onData(list);
    },
    err => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeUserForumVotes(
  uid: string,
  onData: (votes: Record<string, 1 | -1>) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'forum_votes';
  const q = query(collection(db, path), where('voterUid', '==', uid), limit(150));
  return onSnapshot(
    q,
    snap => {
      const map: Record<string, 1 | -1> = {};
      for (const d of snap.docs) {
        const data = d.data();
        const msgId = String(data.messageId || '');
        const v = Number(data.vote);
        if (msgId && (v === 1 || v === -1)) {
          map[msgId] = v;
        }
      }
      onData(map);
    },
    err => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeForumProfiles(
  onData: (profiles: Record<string, ForumProfileRecord>) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'forum_profiles';
  const q = query(collection(db, path), where('isPublic', '==', true), limit(80));
  return onSnapshot(
    q,
    snap => {
      const map: Record<string, ForumProfileRecord> = {};
      for (const d of snap.docs) {
        const data = d.data();
        const uid = String(data.profileUid || d.id);
        const roleRaw = String(data.roleTitle || 'member');
        const validRole: ForumRoleTitle =
          roleRaw === 'dev' ||
          roleRaw === 'creator' ||
          roleRaw === 'influencer' ||
          roleRaw === 'analyst'
            ? roleRaw
            : 'member';
        map[uid] = {
          profileUid: uid,
          displayName: String(data.displayName || 'Trader'),
          reputation: Number(data.reputation || 0),
          helpfulVotes: Number(data.helpfulVotes || 0),
          messagesCount: Number(data.messagesCount || 0),
          roleTitle: validRole,
          isVerifiedBadge: Boolean(data.isVerifiedBadge),
          isMuted: Boolean(data.isMuted),
          badgeNote: String(data.badgeNote || ''),
          updatedAtMs: toMs(data.updatedAt),
        };
      }
      onData(map);
    },
    err => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeGlobalAppSettings(
  onData: (settings: GlobalAppSettingsRecord) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'app_settings/global';
  return onSnapshot(
    doc(db, 'app_settings', 'global'),
    snap => {
      if (!snap.exists()) {
        onData(DEFAULT_APP_SETTINGS);
        return;
      }
      const data = snap.data();
      const rawDisabled = Array.isArray(data.disabledTabs)
        ? data.disabledTabs.map(String).filter(Boolean).slice(0, 10)
        : [];
      onData({
        settingId: 'global',
        announcementEnabled: Boolean(data.announcementEnabled),
        announcementText: String(data.announcementText || ''),
        allowPublicRooms: data.allowPublicRooms !== false,
        chatReadOnly: Boolean(data.chatReadOnly),
        aiBotDefaultActive: data.aiBotDefaultActive !== false,
        featuredCoin: String(data.featuredCoin || 'BTC'),
        siteNuked: Boolean(data.siteNuked),
        nukeReason: String(
          data.nukeReason ||
            'Sistem sedang dihentikan sementara oleh Developer untuk investigasi keamanan dan perbaikan darurat.'
        ),
        freezeWeb3Execution: Boolean(data.freezeWeb3Execution),
        disabledTabs: rawDisabled,
        updatedByUid: String(data.updatedByUid || ''),
        updatedAtMs: toMs(data.updatedAt),
      });
    },
    err => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.GET, path);
    }
  );
}

async function ensureChannelDoc(channel: {
  channelId: string;
  coin: string;
  name: string;
  description: string;
  isOfficial: boolean;
}): Promise<void> {
  assertSiteOperationalForAction('inisialisasi channel forum');
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Masuk dengan akun Google terverifikasi untuk berinteraksi di forum.');
  }
  const cid = sanitizeChannelId(channel.channelId);
  const ref = doc(db, 'forum_channels', cid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        channelId: cid,
        coin: channel.coin.slice(0, 32),
        name: channel.name.slice(0, 48),
        description: channel.description.slice(0, 160),
        isOfficial: channel.isOfficial,
        aiBotInvited: true,
        aiBotInvitedByUid: user.uid,
        messageCount: 0,
        createdByUid: user.uid,
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `forum_channels/${cid}`);
  }
}

export async function ensureProfileDoc(): Promise<string> {
  assertSiteOperationalForAction('sinkronisasi profil forum');
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Akun belum terverifikasi.');
  }
  const ref = doc(db, 'forum_profiles', user.uid);
  const label = (user.displayName || user.email?.split('@')[0] || `Trader_${user.uid.slice(0, 6)}`)
    .replace(/[^a-zA-Z0-9 _.-]/g, '')
    .trim()
    .slice(0, 48) || 'Trader';
  const ownerDev = isOwnerDevUser(user);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        profileUid: user.uid,
        displayName: label,
        reputation: 0,
        helpfulVotes: 0,
        messagesCount: 0,
        roleTitle: ownerDev ? 'dev' : 'member',
        isVerifiedBadge: ownerDev,
        isMuted: false,
        badgeNote: ownerDev ? 'Founder & Lead Developer' : '',
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (ownerDev) {
      const existing = snap.data();
      if (existing.roleTitle !== 'dev' || existing.isVerifiedBadge !== true) {
        await updateDoc(ref, {
          roleTitle: 'dev',
          isVerifiedBadge: true,
          isMuted: false,
          badgeNote: String(existing.badgeNote || 'Founder & Lead Developer').slice(0, 48),
          updatedAt: serverTimestamp(),
        });
      }
    }
    return label;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `forum_profiles/${user.uid}`);
  }
}

export async function createVerifiedCoinRoom(params: {
  coin: string;
  topicSuffix: string;
  description: string;
}): Promise<ForumChannelRecord> {
  assertSiteOperationalForAction('pembuatan room baru');
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Hanya pengguna Google terverifikasi yang dapat membuat room koin baru.');
  }
  const linkIssue = detectExternalLinkOrSpam(params.description);
  if (linkIssue) throw new Error(linkIssue);

  const cleanCoin = params.coin.replace(/[^a-zA-Z0-9:-]/g, '').slice(0, 24).toUpperCase();
  const suffix = params.topicSuffix
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 16);
  const channelId = sanitizeChannelId(`${cleanCoin}_${suffix || 'room'}`);
  const name = `${cleanCoin.toLowerCase()}-${suffix || 'room'}`.slice(0, 48);

  const ref = doc(db, 'forum_channels', channelId);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        channelId,
        coin: cleanCoin,
        name,
        description: params.description.trim().slice(0, 160),
        isOfficial: false,
        aiBotInvited: true,
        aiBotInvitedByUid: user.uid,
        messageCount: 0,
        createdByUid: user.uid,
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      channelId,
      coin: cleanCoin,
      name,
      description: params.description.trim().slice(0, 160),
      isOfficial: false,
      aiBotInvited: true,
      aiBotInvitedByUid: user.uid,
      messageCount: 0,
      createdByUid: user.uid,
      updatedAtMs: Date.now(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `forum_channels/${channelId}`);
  }
}

export async function toggleAiBotInChannel(
  channel: {
    channelId: string;
    coin: string;
    name: string;
    description: string;
    isOfficial: boolean;
  },
  invite: boolean
): Promise<void> {
  assertSiteOperationalForAction('pengaturan bot forum');
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Sign in dengan akun Google terverifikasi untuk mengundang @HyperAI.');
  }
  await ensureChannelDoc(channel);
  const cid = sanitizeChannelId(channel.channelId);
  const ref = doc(db, 'forum_channels', cid);
  try {
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      tx.update(ref, {
        aiBotInvited: invite,
        aiBotInvitedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `forum_channels/${cid}`);
  }
}

export interface OutgoingEmbedPayload {
  embedType: ForumEmbedType;
  embedTitle: string;
  embedSummary: string;
  embedCoin: string;
  embedPrice: number;
  embedChangePct: number;
  embedAiScore: number;
  embedWalletAddr: string;
  embedSparkline: number[];
}

export const EMPTY_EMBED: OutgoingEmbedPayload = {
  embedType: 'none',
  embedTitle: '',
  embedSummary: '',
  embedCoin: '',
  embedPrice: 0,
  embedChangePct: 0,
  embedAiScore: 0,
  embedWalletAddr: '',
  embedSparkline: [],
};

export interface ReplyToTarget {
  messageId: string;
  authorName: string;
  snippet: string;
}

export async function postForumMessage(params: {
  channel: {
    channelId: string;
    coin: string;
    name: string;
    description: string;
    isOfficial: boolean;
  };
  content: string;
  isAiBot?: boolean;
  botCommand?: string;
  embed?: OutgoingEmbedPayload;
  replyTo?: ReplyToTarget | null;
}): Promise<string> {
  assertSiteOperationalForAction('pengiriman pesan forum');
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Sign in dengan akun Google terverifikasi untuk mengirim pesan ke forum.');
  }

  const spamErr = detectExternalLinkOrSpam(params.content);
  if (spamErr) {
    throw new Error(spamErr);
  }
  if (params.embed?.embedSummary) {
    const sumSpam = detectExternalLinkOrSpam(params.embed.embedSummary);
    if (sumSpam) throw new Error(sumSpam);
  }

  await ensureChannelDoc(params.channel);
  const authorLabel = await ensureProfileDoc();

  const cid = sanitizeChannelId(params.channel.channelId);
  const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`.replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );

  const channelRef = doc(db, 'forum_channels', cid);
  const msgRef = doc(db, 'forum_messages', messageId);
  const profileRef = doc(db, 'forum_profiles', user.uid);
  const embed = params.embed ?? EMPTY_EMBED;
  const replySnippetClean = params.replyTo?.snippet
    ? params.replyTo.snippet.replace(/\s+/g, ' ').trim().slice(0, 150)
    : '';

  try {
    await runTransaction(db, async tx => {
      const chSnap = await tx.get(channelRef);
      const profSnap = await tx.get(profileRef);
      if (!chSnap.exists()) throw new Error('Channel belum tersedia.');

      const curCount = Number(chSnap.data().messageCount || 0);
      tx.set(msgRef, {
        messageId,
        channelId: cid,
        coin: params.channel.coin.slice(0, 32),
        authorUid: user.uid,
        authorName: params.isAiBot ? 'HyperAI PyTorch Bot' : authorLabel,
        isAiBot: Boolean(params.isAiBot),
        botCommand: (params.botCommand || '').slice(0, 64),
        content: params.content.trim().slice(0, 1000),
        embedType: embed.embedType,
        embedTitle: embed.embedTitle.slice(0, 100),
        embedSummary: embed.embedSummary.slice(0, 280),
        embedCoin: embed.embedCoin.slice(0, 32),
        embedPrice: Math.max(0, Number(embed.embedPrice || 0)),
        embedChangePct: Math.max(-99.9, Math.min(9999, Number(embed.embedChangePct || 0))),
        embedAiScore: Math.max(0, Math.min(100, Math.round(embed.embedAiScore || 0))),
        embedWalletAddr: embed.embedWalletAddr.slice(0, 42),
        embedSparkline: (embed.embedSparkline || []).slice(0, 24).map(v => +Number(v).toFixed(4)),
        replyToId: params.replyTo?.messageId ? sanitizeChannelId(params.replyTo.messageId) : '',
        replyToAuthor: (params.replyTo?.authorName || '').slice(0, 48),
        replyToSnippet: replySnippetClean,
        isPinned: false,
        upvotes: 0,
        downvotes: 0,
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(channelRef, {
        messageCount: curCount + 1,
        updatedAt: serverTimestamp(),
      });

      if (profSnap.exists() && !params.isAiBot) {
        const prevMsgs = Number(profSnap.data().messagesCount || 0);
        tx.update(profileRef, {
          displayName: authorLabel,
          messagesCount: prevMsgs + 1,
          updatedAt: serverTimestamp(),
        });
      }
    });
    return messageId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `forum_messages/${messageId}`);
  }
}

/**
 * Atomic 1-Vote-Per-User Upvote / Downvote with Peer Analyst Reputation Tracking.
 */
export async function castForumVote(
  msg: ForumMessageRecord,
  direction: 1 | -1
): Promise<void> {
  assertSiteOperationalForAction('pemberian vote forum');
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Sign in dengan akun Google terverifikasi untuk memberi upvote/downvote.');
  }
  if (msg.authorUid === user.uid) {
    throw new Error('Tidak dapat memberi vote pada pesan Anda sendiri.');
  }

  const voteId = `${msg.messageId}__${user.uid}`.slice(0, 128);
  const voteRef = doc(db, 'forum_votes', voteId);
  const msgRef = doc(db, 'forum_messages', msg.messageId);
  const targetProfRef = doc(db, 'forum_profiles', msg.authorUid);

  try {
    await runTransaction(db, async tx => {
      const voteSnap = await tx.get(voteRef);
      const msgSnap = await tx.get(msgRef);
      const targetProfSnap = await tx.get(targetProfRef);

      if (!msgSnap.exists()) return;
      const curUp = Number(msgSnap.data().upvotes || 0);
      const curDown = Number(msgSnap.data().downvotes || 0);

      let nextUp = curUp;
      let nextDown = curDown;
      let repDelta = 0;
      let helpfulDelta = 0;

      if (!voteSnap.exists()) {
        // New vote
        if (direction === 1) {
          nextUp += 1;
          repDelta = 1;
          helpfulDelta = 1;
        } else {
          nextDown += 1;
          repDelta = -1;
        }
        tx.set(voteRef, {
          voteId,
          messageId: msg.messageId,
          voterUid: user.uid,
          targetAuthorUid: msg.authorUid,
          vote: direction,
          isPublic: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const prevVote = Number(voteSnap.data().vote) as 1 | -1;
        if (prevVote === direction) {
          // Toggle off existing vote
          if (direction === 1) {
            nextUp = Math.max(0, curUp - 1);
            repDelta = -1;
            helpfulDelta = -1;
          } else {
            nextDown = Math.max(0, curDown - 1);
            repDelta = 1;
          }
          tx.delete(voteRef);
        } else {
          // Switch vote
          if (direction === 1) {
            nextUp = curUp + 1;
            nextDown = Math.max(0, curDown - 1);
            repDelta = 2;
            helpfulDelta = 1;
          } else {
            nextUp = Math.max(0, curUp - 1);
            nextDown = curDown + 1;
            repDelta = -2;
            helpfulDelta = -1;
          }
          tx.update(voteRef, {
            vote: direction,
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.update(msgRef, {
        upvotes: nextUp,
        downvotes: nextDown,
        updatedAt: serverTimestamp(),
      });

      if (targetProfSnap.exists() && !msg.isAiBot) {
        const pData = targetProfSnap.data();
        const curRep = Number(pData.reputation || 0);
        const curHelpful = Number(pData.helpfulVotes || 0);
        tx.update(targetProfRef, {
          reputation: curRep + repDelta,
          helpfulVotes: Math.max(0, curHelpful + helpfulDelta),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `forum_votes/${voteId}`);
  }
}

export async function deleteForumMessage(messageId: string): Promise<void> {
  assertSiteOperationalForAction('penghapusan pesan forum');
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Sign in dengan akun Google terverifikasi untuk menghapus pesan.');
  }
  const cleanId = sanitizeChannelId(messageId);
  if (!cleanId) throw new Error('ID pesan tidak valid.');
  const path = `forum_messages/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'forum_messages', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function togglePinForumMessage(messageId: string, nextPinned: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!isOwnerDevUser(user)) {
    throw new Error('Hanya Owner/DEV yang dapat menyematkan (pin) pesan.');
  }
  const cleanId = sanitizeChannelId(messageId);
  if (!cleanId) throw new Error('ID pesan tidak valid.');
  const path = `forum_messages/${cleanId}`;
  try {
    await updateDoc(doc(db, 'forum_messages', cleanId), {
      isPinned: nextPinned,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateForumProfileVerification(params: {
  profileUid: string;
  roleTitle: ForumRoleTitle;
  isVerifiedBadge: boolean;
  isMuted: boolean;
  badgeNote: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!isOwnerDevUser(user)) {
    throw new Error('Akses ditolak: hanya Owner/DEV yang dapat mengubah verifikasi & role.');
  }
  const cleanNote = params.badgeNote.trim().slice(0, 48);
  if (cleanNote) {
    const linkErr = detectExternalLinkOrSpam(cleanNote);
    if (linkErr) throw new Error(linkErr);
  }
  const uid = sanitizeChannelId(params.profileUid);
  const path = `forum_profiles/${uid}`;
  try {
    await updateDoc(doc(db, 'forum_profiles', uid), {
      roleTitle: params.roleTitle,
      isVerifiedBadge: params.isVerifiedBadge,
      isMuted: params.isMuted,
      badgeNote: cleanNote,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export const LOCKABLE_TAB_IDS = [
  'scanner',
  'funding',
  'whales',
  'quant',
  'forum',
  'wallet',
] as const;

export async function saveGlobalAppSettings(params: {
  announcementEnabled: boolean;
  announcementText: string;
  allowPublicRooms: boolean;
  chatReadOnly: boolean;
  aiBotDefaultActive: boolean;
  featuredCoin: string;
  siteNuked?: boolean;
  nukeReason?: string;
  freezeWeb3Execution?: boolean;
  disabledTabs?: string[];
}): Promise<void> {
  const user = auth.currentUser;
  if (!isOwnerDevUser(user) || !user) {
    throw new Error('Akses ditolak: hanya Owner/DEV yang dapat mengubah pengaturan website.');
  }
  const cleanText = params.announcementText.trim().slice(0, 240);
  if (cleanText) {
    const spamErr = detectExternalLinkOrSpam(cleanText);
    if (spamErr) throw new Error(spamErr);
  }
  const cleanNukeReason = (
    params.nukeReason ??
    'Sistem sedang dihentikan sementara oleh Developer untuk investigasi keamanan dan perbaikan darurat.'
  )
    .trim()
    .slice(0, 240);
  if (cleanNukeReason) {
    const nukeSpam = detectExternalLinkOrSpam(cleanNukeReason);
    if (nukeSpam) throw new Error(nukeSpam);
  }
  const cleanCoin =
    params.featuredCoin.replace(/[^a-zA-Z0-9:-]/g, '').toUpperCase().slice(0, 24) || 'BTC';
  const cleanDisabledTabs = Array.from(
    new Set(
      (params.disabledTabs ?? [])
        .map(t => t.trim().toLowerCase())
        .filter(t => (LOCKABLE_TAB_IDS as readonly string[]).includes(t))
    )
  ).slice(0, 10);

  const ref = doc(db, 'app_settings', 'global');
  try {
    await setDoc(ref, {
      settingId: 'global',
      announcementEnabled: params.announcementEnabled,
      announcementText: cleanText,
      allowPublicRooms: params.allowPublicRooms,
      chatReadOnly: params.chatReadOnly,
      aiBotDefaultActive: params.aiBotDefaultActive,
      featuredCoin: cleanCoin,
      siteNuked: Boolean(params.siteNuked),
      nukeReason:
        cleanNukeReason ||
        'Sistem sedang dihentikan sementara oleh Developer untuk perbaikan darurat.',
      freezeWeb3Execution: Boolean(params.freezeWeb3Execution),
      disabledTabs: cleanDisabledTabs,
      isPublic: true,
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'app_settings/global');
  }
}

export async function triggerEmergencyNuke(
  nuke: boolean,
  reason: string,
  current: GlobalAppSettingsRecord
): Promise<void> {
  await saveGlobalAppSettings({
    announcementEnabled: current.announcementEnabled,
    announcementText: current.announcementText,
    allowPublicRooms: current.allowPublicRooms,
    chatReadOnly: current.chatReadOnly,
    aiBotDefaultActive: current.aiBotDefaultActive,
    featuredCoin: current.featuredCoin || 'BTC',
    siteNuked: nuke,
    nukeReason: reason || current.nukeReason,
    freezeWeb3Execution: nuke ? true : current.freezeWeb3Execution,
    disabledTabs: current.disabledTabs,
  });
}

/**
 * Live Chart Embed Builder: pulls real Hyperliquid L1 1h candles + market metrics
 */
export async function buildLiveChartEmbed(
  coin: string,
  market?: Market
): Promise<OutgoingEmbedPayload> {
  const raw = await getCandles(coin, '1h', 3);
  const parsed = parseCandles(Array.isArray(raw) ? raw : []);
  const spark = parsed.slice(-24).map(c => c.close);
  const latestPx = market?.px || spark[spark.length - 1] || 0;
  const chgPct = market?.chg ?? 0;
  const fundingApr = market?.fundingApr ?? 0;

  return {
    embedType: 'chart',
    embedTitle: `Live Chart ${coin}-PERP (1H · 24 Bar)`,
    embedSummary: `Mark $${fmtPx(latestPx)} (${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}% 24h) · Funding ${fundingApr >= 0 ? '+' : ''}${fundingApr.toFixed(1)}% APR`,
    embedCoin: coin,
    embedPrice: latestPx,
    embedChangePct: +chgPct.toFixed(2),
    embedAiScore: 0,
    embedWalletAddr: '',
    embedSparkline: spark,
  };
}

/**
 * Live Wallet Embed Builder: pulls live Hyperliquid clearinghouse positions & PnL for any 0x address
 */
export async function buildLiveWalletEmbed(
  walletAddress: string,
  dexs: PerpDex[]
): Promise<OutgoingEmbedPayload> {
  const clean = walletAddress.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(clean)) {
    throw new Error('Alamat wallet EVM/Hyperliquid harus berformat 0x... (42 karakter).');
  }
  const states = await getAllDexWallets(clean, dexs);
  const totalEq = states.reduce((acc, s) => acc + s.accountValue, 0);
  const totalNtl = states.reduce((acc, s) => acc + s.totalNtlPos, 0);
  const allPos = states.flatMap(s => s.positions);
  const totalUpl = allPos.reduce((acc, p) => acc + Number(p.unrealizedPnl || 0), 0);

  const sortedTop = [...allPos]
    .sort((a, b) => Math.abs(Number(b.positionValue)) - Math.abs(Number(a.positionValue)))
    .slice(0, 3)
    .map(p => `${Number(p.szi) >= 0 ? 'LONG' : 'SHORT'} ${p.coin} ($${Math.round(Math.abs(Number(p.positionValue))).toLocaleString('en-US')})`)
    .join(', ');

  return {
    embedType: 'wallet',
    embedTitle: `Hyperliquid Wallet ${clean.slice(0, 6)}...${clean.slice(-4)}`,
    embedSummary: `Equity $${Math.round(totalEq).toLocaleString('en-US')} · Pos $${Math.round(totalNtl).toLocaleString('en-US')} · uPnL ${totalUpl >= 0 ? '+' : '-'}$${Math.abs(Math.round(totalUpl)).toLocaleString('en-US')}${sortedTop ? ` · Top: ${sortedTop}` : ' · No open positions'}`.slice(0, 280),
    embedCoin: allPos[0]?.coin || 'USDC',
    embedPrice: +totalEq.toFixed(2),
    embedChangePct: totalEq > 0 ? +((totalUpl / totalEq) * 100).toFixed(2) : 0,
    embedAiScore: 0,
    embedWalletAddr: clean,
    embedSparkline: [],
  };
}

/**
 * Self-Hosted Website PyTorch AI Bot Analyzer (NO Gemini API).
 * Runs synthesizeCustomAiAnalysis + Quant SMA + Orderflow + Whales + trained PyTorch weights.
 */
export async function runWebsitePyTorchAiBotForForum(params: {
  coin: string;
  markets: Market[];
  whaleSummary: WhaleConcentrationSummary | null;
  promptQuestion?: string;
}): Promise<{ replyText: string; embed: OutgoingEmbedPayload }> {
  const { coin, markets, whaleSummary, promptQuestion } = params;
  const tf = '1h';
  const activeMarket = markets.find(m => m.coin === coin);

  const [cRes, bRes, tRes] = await Promise.allSettled([
    getCandles(coin, tf, 14),
    getBook(coin, 5),
    getRecentTrades(coin),
  ]);

  const candles =
    cRes.status === 'fulfilled' && Array.isArray(cRes.value) ? parseCandles(cRes.value) : [];
  const book = bRes.status === 'fulfilled' ? bRes.value : null;
  const trades = tRes.status === 'fulfilled' && Array.isArray(tRes.value) ? tRes.value : [];

  let localSettings: LocalAiSettings = DEFAULT_LOCAL_AI_SETTINGS;
  let customRules: CustomAiRule[] = DEFAULT_CUSTOM_AI_RULES;
  let aiWeights: CustomAiWeights = DEFAULT_AI_WEIGHTS;
  let trainedModel: OnChainTrainedModel | null = null;

  try {
    const rawSettings = localStorage.getItem('hs_local_ai_settings_v1');
    if (rawSettings) {
      localSettings = {
        ...DEFAULT_LOCAL_AI_SETTINGS,
        ...safeJsonParse<Partial<LocalAiSettings>>(rawSettings, {}),
      };
    }
    const rawRules = localStorage.getItem('hs_custom_ai_rules_v1');
    if (rawRules) customRules = safeJsonParse<CustomAiRule[]>(rawRules, DEFAULT_CUSTOM_AI_RULES);
    const rawWeights = localStorage.getItem('hs_custom_ai_weights_v1');
    if (rawWeights) {
      aiWeights = {
        ...DEFAULT_AI_WEIGHTS,
        ...safeJsonParse<Partial<CustomAiWeights>>(rawWeights, {}),
      };
    }
    const rawTrained = localStorage.getItem('hs_trained_onchain_models_v1');
    if (rawTrained) {
      const parsedMap = safeJsonParse<Record<string, OnChainTrainedModel>>(rawTrained, {});
      trainedModel = parsedMap[`${coin}:${tf}`] || parsedMap[`${coin}:4h`] || null;
    }
  } catch {
    // fallback to defaults
  }

  const shortW = localSettings.quantShortWindow ?? 20;
  const longW = localSettings.quantLongWindow ?? 50;
  const bids = book?.levels?.[0] || [];
  const asks = book?.levels?.[1] || [];
  const bestBid = bids[0] ? +bids[0].px : null;
  const bestAsk = asks[0] ? +asks[0].px : null;
  const lastClose = candles.length ? candles[candles.length - 1].close : activeMarket?.px || 0;
  const midPrice =
    bestBid && bestAsk ? (bestBid + bestAsk) / 2 : activeMarket?.px || lastClose || 0;

  const ema20 = computeEMA(candles, 20);
  const lastEma20 = ema20.length ? ema20[ema20.length - 1].value : null;
  const rsi = computeRSI(candles, 14);
  const macd = computeMACD(candles, 12, 26, 9);
  const lastHist = macd.histogram.length ? macd.histogram[macd.histogram.length - 1].value : null;
  const orderflow = computeOrderflow(book, trades);
  const timeline = computeTrendTimeline(candles);
  const analysis = computeTrendAnalysis(candles, activeMarket, timeline);
  const rsiDiv = detectRsiDivergences(candles, 14, 32);
  const globalSentiment = computeGlobalMarketSentiment(markets);
  const qStats = computeLatestQuantSmaMetrics(candles, shortW, longW);

  const autoPlan = computeAutoTradeSetup({
    candles,
    market: activeMarket,
    timeline,
    analysis,
    book,
    trades,
    equity: 5000,
    riskPct: 1,
    minRoePct: 25,
  });

  const effectiveWeights = trainedModel?.learnedWeights || aiWeights;
  const aiSummary = synthesizeCustomAiAnalysis({
    coin,
    tf,
    midPrice,
    market: activeMarket,
    markets,
    globalSentiment,
    analysis,
    autoPlan,
    orderflow,
    book,
    rsi,
    macdHist: lastHist,
    ema20Value: lastEma20,
    divergence: rsiDiv.latest,
    whaleSummary,
    weights: effectiveWeights,
    localSettings,
    customRules,
    candles,
    trainedModel,
    targetRoePct: 25,
    planNetRoePct: autoPlan.expectedRoePct,
    planRr: autoPlan.rr,
    planLev: autoPlan.recommendedLev,
    slSafeBeforeLiq: true,
  });

  const score = aiSummary.bullishScore;
  const priceText = `$${fmtPx(midPrice)}`;
  const rsiNum = rsi ?? null;
  const fundingApr = activeMarket?.fundingApr ?? 0;

  let kondisiUmum = 'bergerak datar / seimbang, belum ada dorongan kuat ke satu arah';
  if (score >= 70) {
    kondisiUmum = 'cukup kuat mengarah NAIK — minat beli lebih dominan';
  } else if (score >= 58) {
    kondisiUmum = 'mulai condong NAIK perlahan, tapi butuh konfirmasi lanjutan';
  } else if (score <= 35) {
    kondisiUmum = 'masih lemah dan condong TURUN — tekanan jual sedang mendominasi';
  } else if (score <= 43) {
    kondisiUmum = 'sedikit tertekan turun, pembeli belum cukup kuat melawan arus';
  }

  const trenSmaText =
    qStats.signal === 1
      ? `Tren harga jangka pendek (${shortW} bar) sudah memotong ke atas rata-rata panjang (${longW} bar) dengan selisih +${qStats.spreadPct.toFixed(2)}% — tanda arus naik aktif.`
      : `Garis tren pendek (${shortW} bar) masih di bawah rata-rata panjang (${longW} bar) sebesar ${qStats.spreadPct.toFixed(2)}%, artinya strategi tren menyarankan tahan diri / belum aman untuk beli agresif.`;

  let rsiExplain = 'Momentum harga masih netral dan wajar.';
  if (rsiNum !== null) {
    if (rsiNum >= 70) {
      rsiExplain = `RSI(14) = ${rsiNum.toFixed(1)} (RSI adalah pengukur tenaga beli/jual 0–100; di atas 70 artinya jenuh beli — harga sudah naik tinggi & rawan koreksi mendadak).`;
    } else if (rsiNum <= 30) {
      rsiExplain = `RSI(14) = ${rsiNum.toFixed(1)} (pengukur tenaga beli/jual 0–100; di bawah 30 artinya jenuh jual — penurunan mulai dalam & berpotensi memantul).`;
    } else if (rsiNum < 45) {
      rsiExplain = `RSI(14) = ${rsiNum.toFixed(1)} (pengukur tenaga beli/jual 0–100; tenaga beli masih lemah dan belum ada pantulan kuat).`;
    } else if (rsiNum > 55) {
      rsiExplain = `RSI(14) = ${rsiNum.toFixed(1)} (pengukur tenaga beli/jual 0–100; tenaga beli mulai sehat & mendorong naik).`;
    } else {
      rsiExplain = `RSI(14) = ${rsiNum.toFixed(1)} (berada di area tengah/seimbang, harga belum terlalu mahal atau terlalu murah).`;
    }
  }

  const fundingExplain =
    fundingApr > 15
      ? `Funding APR (biaya tahunan antar posisi Long & Short) tinggi di +${fundingApr.toFixed(1)}%/thn — artinya terlalu banyak trader pasang naik sehingga rawan guncangan turun.`
      : fundingApr < -10
      ? `Funding APR negatif (${fundingApr.toFixed(1)}%/thn) — lebih ramai posisi turun sehingga berpotensi memicu pantulan cepat ke atas (short squeeze).`
      : `Funding APR (biaya posisi Long/Short per tahun) normal di ${fundingApr >= 0 ? '+' : ''}${fundingApr.toFixed(1)}%/thn.`;

  const setupLine =
    autoPlan.status === 'ACTIVE'
      ? `Rencana Trading (Pemula & Pro):\n• Arah: ${autoPlan.side === 'LONG' ? 'Beli / LONG' : 'Jual / SHORT'} (leverage aman maks ${autoPlan.recommendedLev}x)\n• Area Masuk: $${fmtPx(autoPlan.entryPrice)} | Batas Rugi (SL): $${fmtPx(autoPlan.slPrice)} | Target Untung (TP): $${fmtPx(autoPlan.tpPrice)} (rasio untung ${autoPlan.rr.toFixed(1)}x lipat dari risiko)`
      : `Rencana Trading:\nBelum ada titik masuk yang cukup aman dan rapi. Sebaiknya tunggu konfirmasi pergerakan berikutnya atau pantau area tahanan terdekat.`;

  const beginnerTip =
    score >= 70
      ? 'Catatan Pemula: Meski peluang naik terlihat bagus, masuk bertahap dengan modal kecil dan wajib pasang Stop Loss (SL).'
      : score <= 35
      ? 'Catatan Pemula: Jangan buru-buru beli saat harga turun deras sebelum terlihat tanda pantulan yang jelas.'
      : 'Catatan Pemula: Saat pasar ragu-ragu seperti ini, menunggu (tidak memaksakan masuk) adalah keputusan terbaik agar modal aman.';

  const headerLine = promptQuestion?.trim()
    ? `Siap, ini rangkuman analisa ${coin}-PERP terbaru (harga live ${priceText}):`
    : `Update analisa ${coin}-PERP saat ini (harga live ${priceText}):`;

  const replyText = `${headerLine}

Kesimpulan Singkat:
Dengan skor peluang naik ${score}/100, kondisi ${coin} saat ini ${kondisiUmum}.

Penjelasan Indikator (Bahasa Sederhana):
• Tren SMA: ${trenSmaText}
• Kekuatan Beli/Jual: ${rsiExplain}
• Biaya Pasar Futures: ${fundingExplain}

${setupLine}

${beginnerTip}`.slice(0, 990);

  const spark = candles.slice(-24).map(c => c.close);
  const verdictFriendly =
    score >= 70
      ? 'Peluang Naik Kuat'
      : score >= 58
      ? 'Cenderung Naik'
      : score <= 35
      ? 'Cenderung Turun'
      : 'Masih Netral (Tunggu)';

  const embed: OutgoingEmbedPayload = {
    embedType: 'ai_score',
    embedTitle: `Analisa AI ${coin} · Skor Naik ${score}/100`,
    embedSummary: `${verdictFriendly} · Harga ${priceText} · ${qStats.signal === 1 ? 'Tren Positif' : 'Tren Tahan Posisi'}${trainedModel ? ` · Akurasi Uji ${trainedModel.validationAccuracyPct}%` : ''}`.slice(0, 280),
    embedCoin: coin,
    embedPrice: midPrice,
    embedChangePct: +(activeMarket?.chg ?? 0).toFixed(2),
    embedAiScore: score,
    embedWalletAddr: '',
    embedSparkline: spark,
  };

  return { replyText, embed };
}
