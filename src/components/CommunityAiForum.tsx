import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  ArrowDown,
  Award,
  BadgeCheck,
  Bot,
  CheckCheck,
  Cpu,
  Crown,
  Hash,
  LineChart,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  fmtPx,
  type Market,
  type PerpDex,
  type WhaleConcentrationSummary,
} from '../api';
import { auth, signInWithGoogle, signOutFirebase } from '../firebase';
import {
  buildLiveChartEmbed,
  buildLiveWalletEmbed,
  castForumVote,
  createVerifiedCoinRoom,
  deleteForumMessage,
  detectExternalLinkOrSpam,
  EMPTY_EMBED,
  ensureProfileDoc,
  isOwnerDevUser,
  isOwnerDevWallet,
  OFFICIAL_FORUM_CHANNELS,
  postForumMessage,
  runWebsitePyTorchAiBotForForum,
  subscribeForumChannels,
  subscribeForumProfiles,
  subscribeGlobalAppSettings,
  subscribePublicForumMessages,
  subscribeUserForumVotes,
  toggleAiBotInChannel,
  togglePinForumMessage,
  type ForumChannelRecord,
  type ForumMessageRecord,
  type ForumProfileRecord,
  type GlobalAppSettingsRecord,
  type OutgoingEmbedPayload,
  type ReplyToTarget,
  DEFAULT_APP_SETTINGS,
} from '../forumChat';
import { AuthorIdentity } from './AuthorIdentity';
import { OwnerDevPanel } from './OwnerDevPanel';
import { recordSecurityEvent } from '../securityGuard';

interface CommunityAiForumProps {
  coin: string;
  markets: Market[];
  dexs: PerpDex[];
  whaleSummary: WhaleConcentrationSummary | null;
  onPickCoin: (coin: string) => void;
  onInspectWallet: (addr: string) => void;
  externalOpenDevPanelNonce?: number;
  onOpenDevPanel?: () => void;
}

function fmtClock(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function MiniSparkline({ values, positive }: { values: number[]; positive: boolean }) {
  if (!values || values.length < 2) return null;
  const W = 136;
  const H = 34;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = Math.max(1e-9, max - min);
  const pts = values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * (W - 4) + 2;
      const y = H - 3 - ((v - min) / span) * (H - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = positive ? '#34d399' : '#fb7185';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-32 h-8 shrink-0">
      <polyline fill="none" stroke={stroke} strokeWidth={1.8} points={pts} />
    </svg>
  );
}

export function CommunityAiForum({
  coin,
  markets,
  dexs,
  whaleSummary,
  onPickCoin,
  onInspectWallet,
  externalOpenDevPanelNonce = 0,
  onOpenDevPanel,
}: CommunityAiForumProps) {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);

  const [channelsMap, setChannelsMap] = useState<Record<string, ForumChannelRecord>>({});
  const [messages, setMessages] = useState<ForumMessageRecord[]>([]);
  const [userVotes, setUserVotes] = useState<Record<string, 1 | -1>>({});
  const [profiles, setProfiles] = useState<Record<string, ForumProfileRecord>>({});
  const [appSettings, setAppSettings] = useState<GlobalAppSettingsRecord>(DEFAULT_APP_SETTINGS);

  const [activeChannelId, setActiveChannelId] = useState<string>('btc');
  const [channelSearch, setChannelSearch] = useState('');
  const [msgSearch, setMsgSearch] = useState('');
  const [showMsgSearch, setShowMsgSearch] = useState(false);

  const [draft, setDraft] = useState('');
  const [pendingEmbed, setPendingEmbed] = useState<OutgoingEmbedPayload | null>(null);
  const [replyingTo, setReplyingTo] = useState<ReplyToTarget | null>(null);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [walletInput, setWalletInput] = useState('');

  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [newRoomCoin, setNewRoomCoin] = useState(coin);
  const [newRoomSuffix, setNewRoomSuffix] = useState('alpha');
  const [newRoomDesc, setNewRoomDesc] = useState('Diskusi setup teknikal, funding & sinyal PyTorch');

  const [devPanelOpen, setDevPanelOpen] = useState(false);
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [sortBy, setSortBy] = useState<'live' | 'top'>('live');

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, u => {
      setUser(u);
      setAuthReady(true);
      if (u && u.emailVerified) {
        void ensureProfileDoc().catch(() => {
          // ignore silent sync issues until user acts
        });
      }
    });
    return unsub;
  }, []);

  // Anti-spam cooldown state (4s between messages, 10s if identical text repeated; DEV exempt)
  const [cooldownUntilMs, setCooldownUntilMs] = useState<number>(0);
  const [cooldownSecLeft, setCooldownSecLeft] = useState<number>(0);
  const [authorFilter, setAuthorFilter] = useState<'all' | 'verified' | 'ai'>('all');
  const lastSentTextRef = useRef<{ text: string; ts: number }>({ text: '', ts: 0 });
  const spamAttemptCountRef = useRef<number>(0);

  useEffect(() => {
    if (cooldownUntilMs <= Date.now()) {
      setCooldownSecLeft(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((cooldownUntilMs - Date.now()) / 1000));
      setCooldownSecLeft(rem);
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => clearInterval(id);
  }, [cooldownUntilMs]);

  useEffect(() => {
    if (externalOpenDevPanelNonce > 0 && isOwnerDevUser(user)) {
      setDevPanelOpen(true);
    }
  }, [externalOpenDevPanelNonce, user]);

  // Subscribe to public channels, messages, profiles, and owner global settings
  useEffect(() => {
    const unsubChannels = subscribeForumChannels(
      list => {
        const next: Record<string, ForumChannelRecord> = {};
        for (const ch of list) next[ch.channelId] = ch;
        setChannelsMap(next);
      },
      err => setBanner({ type: 'err', text: err.message })
    );
    const unsubMessages = subscribePublicForumMessages(
      list => setMessages(list),
      err => setBanner({ type: 'err', text: err.message })
    );
    const unsubProfiles = subscribeForumProfiles(
      map => setProfiles(map),
      err => setBanner({ type: 'err', text: err.message })
    );
    const unsubSettings = subscribeGlobalAppSettings(
      settings => setAppSettings(settings),
      err => setBanner({ type: 'err', text: err.message })
    );
    return () => {
      unsubChannels();
      unsubMessages();
      unsubProfiles();
      unsubSettings();
    };
  }, []);

  // Subscribe to authenticated user's own votes
  useEffect(() => {
    if (!authReady || !user?.uid) {
      setUserVotes({});
      return;
    }
    const unsubVotes = subscribeUserForumVotes(user.uid, setUserVotes, err =>
      setBanner({ type: 'err', text: err.message })
    );
    return unsubVotes;
  }, [authReady, user?.uid]);

  // Merge Official MVP channels + Firestore channels cleanly
  const allChannels = useMemo(() => {
    const merged = new Map<string, ForumChannelRecord>();
    for (const def of OFFICIAL_FORUM_CHANNELS) {
      const existing = channelsMap[def.channelId];
      merged.set(
        def.channelId,
        existing || {
          channelId: def.channelId,
          coin: def.coin,
          name: def.name,
          description: def.description,
          isOfficial: true,
          aiBotInvited: appSettings.aiBotDefaultActive,
          aiBotInvitedByUid: '',
          messageCount: 0,
          createdByUid: '',
          updatedAtMs: 0,
        }
      );
    }
    for (const ch of Object.values(channelsMap)) {
      if (!merged.has(ch.channelId)) merged.set(ch.channelId, ch);
    }
    return Array.from(merged.values());
  }, [channelsMap, appSettings.aiBotDefaultActive]);

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    if (!q) return allChannels;
    return allChannels.filter(
      c => c.name.toLowerCase().includes(q) || c.coin.toLowerCase().includes(q)
    );
  }, [allChannels, channelSearch]);

  const activeChannel = useMemo(
    () => allChannels.find(c => c.channelId === activeChannelId) || allChannels[0],
    [allChannels, activeChannelId]
  );

  const activeMarket = useMemo(
    () => markets.find(m => m.coin === activeChannel.coin),
    [markets, activeChannel.coin]
  );

  const channelMessages = useMemo(() => {
    const q = msgSearch.trim().toLowerCase();
    const filtered = messages.filter(m => {
      if (m.channelId !== activeChannel.channelId) return false;
      if (authorFilter === 'ai' && !m.isAiBot) return false;
      if (authorFilter === 'verified') {
        const prof = profiles[m.authorUid];
        const isVerifiedAuthor =
          Boolean(prof?.isVerifiedBadge) ||
          prof?.roleTitle === 'dev' ||
          prof?.roleTitle === 'creator' ||
          prof?.roleTitle === 'influencer' ||
          (m.authorUid === user?.uid && isOwnerDevUser(user));
        if (!isVerifiedAuthor) return false;
      }
      if (!q) return true;
      return (
        m.content.toLowerCase().includes(q) ||
        m.authorName.toLowerCase().includes(q) ||
        m.embedTitle.toLowerCase().includes(q)
      );
    });
    if (sortBy === 'top') {
      return [...filtered].sort(
        (a, b) => b.upvotes - b.downvotes - (a.upvotes - a.downvotes)
      );
    }
    return filtered;
  }, [messages, activeChannel.channelId, sortBy, msgSearch, authorFilter, profiles, user]);

  const pinnedMessages = useMemo(
    () => messages.filter(m => m.channelId === activeChannel.channelId && m.isPinned),
    [messages, activeChannel.channelId]
  );
  const activePinned = pinnedMessages[pinnedMessages.length - 1] || null;

  useEffect(() => {
    if (sortBy === 'live' && !msgSearch.trim()) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [channelMessages.length, activeChannel.channelId, sortBy, msgSearch]);

  const topAnalysts = useMemo(
    () =>
      Object.values(profiles)
        .sort((a, b) => b.reputation - a.reputation || b.helpfulVotes - a.helpfulVotes)
        .slice(0, 5),
    [profiles]
  );

  const verifiedCreators = useMemo(
    () =>
      Object.values(profiles)
        .filter(p => p.isVerifiedBadge || p.roleTitle === 'dev' || p.roleTitle === 'creator' || p.roleTitle === 'influencer')
        .sort((a, b) => {
          if (a.roleTitle === 'dev') return -1;
          if (b.roleTitle === 'dev') return 1;
          return b.reputation - a.reputation;
        })
        .slice(0, 6),
    [profiles]
  );

  const liveSpamWarning = useMemo(() => {
    if (!draft.trim()) return null;
    return detectExternalLinkOrSpam(draft);
  }, [draft]);

  const isVerified = Boolean(user && user.emailVerified);
  const isOwnerDev = isOwnerDevUser(user);
  const myProfile = user?.uid ? profiles[user.uid] : undefined;
  const isMutedUser = Boolean(myProfile?.isMuted && !isOwnerDev);
  const isChatLockedByDev = Boolean(appSettings.chatReadOnly && !isOwnerDev);
  const canCreateRoom = isVerified && (appSettings.allowPublicRooms || isOwnerDev);

  const coinOptions = useMemo(() => {
    const base = markets.slice(0, 35).map(m => m.coin);
    return Array.from(new Set(['BTC', 'ETH', 'SOL', 'HYPE', ...base]));
  }, [markets]);

  const scrollToMessage = (messageId: string) => {
    const el = msgRefs.current[messageId];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(messageId);
    window.setTimeout(() => {
      setHighlightedMsgId(prev => (prev === messageId ? null : prev));
    }, 1800);
  };

  const handleFeedScroll = () => {
    const el = feedContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 140);
  };

  const handleToggleBotInvite = async () => {
    if (!isVerified) {
      setBanner({ type: 'err', text: 'Sign in dengan akun Google terverifikasi terlebih dahulu.' });
      return;
    }
    setBusyAction('bot-toggle');
    setBanner(null);
    try {
      const nextState = !activeChannel.aiBotInvited;
      await toggleAiBotInChannel(activeChannel, nextState);
      setBanner({
        type: 'ok',
        text: nextState
          ? `@HyperAI PyTorch Bot aktif di ruang #${activeChannel.name}.`
          : `@HyperAI PyTorch Bot dijeda sementara di ruang #${activeChannel.name}.`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Gagal mengubah status bot.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTriggerAiBotReply = async (question?: string, replyTarget?: ReplyToTarget | null) => {
    if (!isVerified) {
      setBanner({ type: 'err', text: 'Sign in dengan akun Google terverifikasi untuk memanggil @HyperAI.' });
      return;
    }
    if (!activeChannel.aiBotInvited) {
      setBanner({
        type: 'err',
        text: `Aktifkan @HyperAI terlebih dahulu di header #${activeChannel.name}.`,
      });
      return;
    }
    if (isMutedUser || isChatLockedByDev) {
      setBanner({ type: 'err', text: 'Chat sedang dikunci atau akun kamu sedang di-mute.' });
      return;
    }
    setBusyAction('ai-bot');
    setBanner(null);
    try {
      const aiRes = await runWebsitePyTorchAiBotForForum({
        coin: activeChannel.coin,
        markets,
        whaleSummary,
        promptQuestion: question,
      });
      await postForumMessage({
        channel: activeChannel,
        content: aiRes.replyText,
        isAiBot: true,
        botCommand: `@HyperAI ${activeChannel.coin}`,
        embed: aiRes.embed,
        replyTo: replyTarget ?? null,
      });
      setBanner({
        type: 'ok',
        text: `@HyperAI mengirim analisa terbaru untuk ${activeChannel.coin}-PERP.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menjalankan analisa @HyperAI.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleAttachChart = async () => {
    setBusyAction('embed-chart');
    setBanner(null);
    try {
      const embed = await buildLiveChartEmbed(activeChannel.coin, activeMarket);
      setPendingEmbed(embed);
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memuat chart live.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleAttachAiScore = async () => {
    setBusyAction('embed-ai');
    setBanner(null);
    try {
      const aiRes = await runWebsitePyTorchAiBotForForum({
        coin: activeChannel.coin,
        markets,
        whaleSummary,
      });
      setPendingEmbed(aiRes.embed);
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Gagal menghitung skor AI.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleAttachWallet = async () => {
    setBusyAction('embed-wallet');
    setBanner(null);
    try {
      const embed = await buildLiveWalletEmbed(walletInput, dexs);
      setPendingEmbed(embed);
      setWalletModalOpen(false);
      setWalletInput('');
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Gagal membaca wallet L1.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isVerified) {
      setBanner({ type: 'err', text: 'Masuk dengan akun Google terverifikasi untuk mengirim pesan.' });
      return;
    }
    if (isMutedUser) {
      setBanner({ type: 'err', text: 'Akun kamu sedang di-mute sementara oleh Owner/Developer.' });
      return;
    }
    if (isChatLockedByDev) {
      setBanner({ type: 'err', text: 'Mode baca-saja sedang diaktifkan oleh Developer.' });
      return;
    }
    const text = draft.trim();
    if (!text) return;

    // Anti-spam rate-limit & duplicate-text cooldown (Owner/DEV exempt)
    if (!isOwnerDev) {
      const now = Date.now();
      if (cooldownUntilMs > now) {
        const waitSec = Math.max(1, Math.ceil((cooldownUntilMs - now) / 1000));
        spamAttemptCountRef.current += 1;
        if (spamAttemptCountRef.current >= 2) {
          recordSecurityEvent({
            type: 'SPAM_BLOCKED',
            severity: 'warn',
            title: 'Flood Chat Diblokir (Cooldown Anti-Spam)',
            detail: `Channel #${activeChannel.name}: pengguna mengirim pesan beruntun saat cooldown (${waitSec}d tersisa).`,
          });
          spamAttemptCountRef.current = 0;
        }
        setBanner({
          type: 'err',
          text: `Terlalu cepat — tunggu ${waitSec} detik sebelum mengirim pesan lagi (anti-spam).`,
        });
        return;
      }
      const normText = text.toLowerCase();
      if (
        lastSentTextRef.current.text === normText &&
        now - lastSentTextRef.current.ts < 10_000
      ) {
        const waitDup = Math.max(1, Math.ceil((10_000 - (now - lastSentTextRef.current.ts)) / 1000));
        setCooldownUntilMs(now + waitDup * 1000);
        recordSecurityEvent({
          type: 'SPAM_BLOCKED',
          severity: 'warn',
          title: 'Pesan Duplikat Diblokir (Anti-Spam)',
          detail: `Channel #${activeChannel.name}: pesan yang sama dikirim ulang terlalu cepat.`,
        });
        setBanner({
          type: 'err',
          text: `Jangan kirim pesan yang sama berulang kali — tunggu ${waitDup} detik.`,
        });
        return;
      }
    }

    const spamErr = detectExternalLinkOrSpam(text);
    if (spamErr) {
      const isXss = /(javascript:|vbscript:|data:text\/html|<script|onerror\s*=|onload\s*=|\beval\s*\()/i.test(text);
      recordSecurityEvent({
        type: isXss ? 'XSS_BLOCKED' : 'SPAM_BLOCKED',
        severity: isXss ? 'critical' : 'warn',
        title: isXss ? 'Pola XSS Diblokir di Forum' : 'Pesan Spam/Link Diblokir di Forum',
        detail: `Channel #${activeChannel.name}: ${spamErr}`,
      });
      setBanner({ type: 'err', text: `Peringatan Keamanan: ${spamErr}` });
      return;
    }

    const asksAi = /(@hyperai|\/ai\b|\/analisa\b)/i.test(text);
    const currentReply = replyingTo;
    setBusyAction('send');
    setBanner(null);
    try {
      const sentMsgId = await postForumMessage({
        channel: activeChannel,
        content: text,
        embed: pendingEmbed ?? EMPTY_EMBED,
        replyTo: currentReply,
      });
      lastSentTextRef.current = { text: text.toLowerCase(), ts: Date.now() };
      spamAttemptCountRef.current = 0;
      if (!isOwnerDev) {
        setCooldownUntilMs(Date.now() + 4000);
      }
      setDraft('');
      setPendingEmbed(null);
      setReplyingTo(null);

      if (asksAi && activeChannel.aiBotInvited) {
        const botReplyTarget: ReplyToTarget = {
          messageId: sentMsgId,
          authorName: myProfile?.displayName || user?.displayName || 'Trader',
          snippet: text.slice(0, 140),
        };
        await handleTriggerAiBotReply(text, botReplyTarget);
      } else if (asksAi && !activeChannel.aiBotInvited) {
        setBanner({
          type: 'err',
          text: 'Pesan terkirim, tetapi @HyperAI belum diaktifkan di ruang ini.',
        });
      }
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Gagal mengirim pesan.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleVote = async (msg: ForumMessageRecord, dir: 1 | -1) => {
    if (!isVerified) {
      setBanner({ type: 'err', text: 'Sign in dengan akun Google terverifikasi untuk memberi reaksi.' });
      return;
    }
    setBusyAction(`vote-${msg.messageId}`);
    try {
      await castForumVote(msg, dir);
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Gagal mencatat reaksi.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('create-room');
    setBanner(null);
    try {
      const created = await createVerifiedCoinRoom({
        coin: newRoomCoin,
        topicSuffix: newRoomSuffix,
        description: newRoomDesc,
      });
      setActiveChannelId(created.channelId);
      setRoomModalOpen(false);
      setBanner({
        type: 'ok',
        text: `Room #${created.name} (${created.coin}) aktif dan siap dipakai chat.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat room.';
      if (/tautan|link|spam|xss|skrip|diblokir/i.test(msg)) {
        recordSecurityEvent({
          type: /xss|skrip/i.test(msg) ? 'XSS_BLOCKED' : 'SPAM_BLOCKED',
          severity: 'warn',
          title: 'Pembuatan Room Ditolak Filter Keamanan',
          detail: `${newRoomCoin}: ${msg.slice(0, 180)}`,
        });
      }
      setBanner({ type: 'err', text: msg });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    setBusyAction(`del-${msgId}`);
    setBanner(null);
    try {
      await deleteForumMessage(msgId);
      setConfirmDeleteMsgId(null);
      setBanner({ type: 'ok', text: 'Pesan berhasil dihapus.' });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Gagal menghapus pesan.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePin = async (msg: ForumMessageRecord) => {
    setBusyAction(`pin-${msg.messageId}`);
    setBanner(null);
    try {
      await togglePinForumMessage(msg.messageId, !msg.isPinned);
      setBanner({
        type: 'ok',
        text: !msg.isPinned ? 'Pesan disematkan di bagian atas ruang chat.' : 'Sematkan pesan dilepas.',
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Gagal menyematkan pesan.' });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
      {/* Main 3-Column Discord-Architecture + Telegram-Chat Experience Container */}
      <div className="grid lg:grid-cols-[255px_minmax(0,1fr)_248px] min-h-[670px]">
        {/* LEFT SIDEBAR: Discord-Style Channels & Profile Auth */}
        <aside className="border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#080b12] flex flex-col justify-between">
          <div className="p-3 space-y-3.5">
            {/* Auth Card */}
            <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] p-2.5 space-y-2">
              {user ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <AuthorIdentity
                        name={myProfile?.displayName || user.displayName || user.email?.split('@')[0] || 'Trader'}
                        profile={myProfile}
                        isOwnerSelf={isOwnerDev}
                        compact
                      />
                      <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
                        Rep:{' '}
                        <strong className="text-emerald-400">
                          {myProfile ? (myProfile.reputation >= 0 ? `+${myProfile.reputation}` : myProfile.reputation) : '+0'}
                        </strong>{' '}
                        · {user.emailVerified ? 'Google Verified' : 'Unverified'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void signOutFirebase()}
                      title="Keluar akun"
                      className="p-1.5 rounded bg-white/[0.04] hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-colors shrink-0"
                    >
                      <LogOut size={12} />
                    </button>
                  </div>

                  {isOwnerDev && (
                    <button
                      type="button"
                      onClick={() => (onOpenDevPanel ? onOpenDevPanel() : setDevPanelOpen(true))}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-400/15 hover:bg-amber-400/25 text-[#F5C451] border border-amber-400/45 transition-colors"
                    >
                      <Crown size={12} />
                      <span>Panel Kontrol DEV</span>
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#2962ff]/25 hover:bg-[#2962ff]/35 text-white border border-[#2962ff]/45 transition-colors"
                >
                  <LogIn size={13} />
                  <span>Masuk Google (Verified)</span>
                </button>
              )}
            </div>

            {/* Channel Search & Create Room */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Ruang Diskusi Koin
                </span>
                {canCreateRoom && (
                  <button
                    type="button"
                    onClick={() => setRoomModalOpen(true)}
                    title="Buat Room Koin Baru"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[10px] text-slate-300 hover:text-white transition-colors"
                  >
                    <Plus size={11} />
                    <span>Room</span>
                  </button>
                )}
              </div>

              <div className="relative">
                <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={channelSearch}
                  onChange={e => setChannelSearch(e.target.value)}
                  placeholder="Cari channel koin..."
                  className="w-full pl-7 pr-7 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.07] text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/40"
                />
                {channelSearch && (
                  <button
                    type="button"
                    onClick={() => setChannelSearch('')}
                    title="Hapus pencarian"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>

              <div className="space-y-0.5 max-h-[340px] overflow-y-auto pr-0.5">
                {filteredChannels.map(ch => {
                  const isActive = ch.channelId === activeChannel.channelId;
                  const chMarket = markets.find(m => m.coin === ch.coin);
                  return (
                    <button
                      key={ch.channelId}
                      type="button"
                      onClick={() => {
                        setActiveChannelId(ch.channelId);
                        setReplyingTo(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                        isActive
                          ? 'bg-emerald-400/15 text-white border border-emerald-400/35'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04] border border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <Hash size={13} className={isActive ? 'text-emerald-400' : 'text-slate-500'} />
                        <span className="truncate font-medium">{ch.name}</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-[10px] tabular-nums shrink-0">
                        {ch.aiBotInvited && (
                          <span
                            title="@HyperAI Aktif"
                            className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                          />
                        )}
                        {chMarket && (
                          <span
                            className={
                              chMarket.chg >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }
                          >
                            {chMarket.chg >= 0 ? '+' : ''}
                            {chMarket.chg.toFixed(1)}%
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Security Guard Summary */}
          <div className="p-3 border-t border-white/[0.06] text-[11px] space-y-1 text-slate-400">
            <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
              <ShieldCheck size={13} />
              <span>Chat Aman Anti-Phishing</span>
            </div>
            <p className="text-[10px] leading-relaxed">
              Struktur room ala Discord dengan chat real-time ala Telegram. Tautan eksternal &amp; spam diblokir otomatis demi keamanan komunitas.
            </p>
          </div>
        </aside>

        {/* CENTER: Telegram-Style Chat Stream + Pinned Header + Quote Replies */}
        <section className="flex flex-col min-w-0 bg-[#070a10] relative">
          {/* Channel Header */}
          <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#080b12]/90 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Hash size={15} className="text-emerald-400 shrink-0" />
                <h2 className="text-sm font-bold text-white truncate">{activeChannel.name}</h2>
                {activeMarket && (
                  <button
                    type="button"
                    onClick={() => onPickCoin(activeChannel.coin)}
                    className="text-[11px] font-mono px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 tabular-nums"
                  >
                    {activeChannel.coin} ${fmtPx(activeMarket.px)}{' '}
                    <span className={activeMarket.chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      ({activeMarket.chg >= 0 ? '+' : ''}
                      {activeMarket.chg.toFixed(2)}%)
                    </span>
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-400 truncate mt-0.5">
                {activeChannel.description}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setShowMsgSearch(v => !v);
                  if (showMsgSearch) setMsgSearch('');
                }}
                title="Cari pesan di chat ini"
                className={`p-1.5 rounded-lg border transition-colors ${
                  showMsgSearch
                    ? 'bg-sky-500/20 border-sky-400/40 text-sky-300'
                    : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                }`}
              >
                <Search size={13} />
              </button>

              <div className="inline-flex p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-[11px]">
                <button
                  type="button"
                  onClick={() => setSortBy('live')}
                  className={`px-2 py-1 rounded-md transition-colors ${
                    sortBy === 'live' ? 'bg-white/[0.1] text-white font-medium' : 'text-slate-400'
                  }`}
                >
                  Live
                </button>
                <button
                  type="button"
                  onClick={() => setSortBy('top')}
                  className={`px-2 py-1 rounded-md transition-colors ${
                    sortBy === 'top' ? 'bg-emerald-400/20 text-emerald-300 font-medium' : 'text-slate-400'
                  }`}
                >
                  Populer
                </button>
              </div>

              <button
                type="button"
                disabled={busyAction === 'bot-toggle'}
                onClick={() => void handleToggleBotInvite()}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                  activeChannel.aiBotInvited
                    ? 'bg-emerald-400/15 border-emerald-400/40 text-emerald-300 hover:bg-emerald-400/25'
                    : 'bg-white/[0.04] border-white/[0.1] text-slate-300 hover:bg-white/[0.08]'
                }`}
              >
                <Bot size={13} />
                <span>{activeChannel.aiBotInvited ? '@HyperAI Aktif' : 'Aktifkan @HyperAI'}</span>
              </button>

              {activeChannel.aiBotInvited && (
                <button
                  type="button"
                  disabled={busyAction === 'ai-bot' || !isVerified || isMutedUser || isChatLockedByDev}
                  onClick={() => void handleTriggerAiBotReply()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-[#2962ff]/25 hover:bg-[#2962ff]/35 text-white border border-[#2962ff]/45 disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  {busyAction === 'ai-bot' ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Sparkles size={12} />
                  )}
                  <span>Analisa @HyperAI</span>
                </button>
              )}
            </div>
          </div>

          {/* Author Signal Filter Strip: Semua | DEV & Centang Biru | @HyperAI */}
          <div className="px-3 sm:px-4 py-1.5 border-b border-white/[0.06] bg-[#080b12] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'Semua Pesan'],
                  ['verified', 'DEV & Centang Biru'],
                  ['ai', 'Analisa @HyperAI'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setAuthorFilter(id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border transition-colors ${
                    authorFilter === id
                      ? id === 'verified'
                        ? 'bg-sky-500/20 border-sky-400/45 text-sky-200 font-semibold'
                        : id === 'ai'
                        ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200 font-semibold'
                        : 'bg-white/[0.1] border-white/[0.2] text-white font-semibold'
                      : 'bg-white/[0.02] border-white/[0.07] text-slate-400 hover:text-white'
                  }`}
                >
                  {id === 'verified' && <BadgeCheck size={11} className="text-sky-400" />}
                  {id === 'ai' && <Bot size={11} className="text-emerald-400" />}
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <span className="text-[10px] text-slate-500 tabular-nums">
              {channelMessages.length} pesan ditampilkan
            </span>
          </div>

          {/* Search Messages Strip */}
          {showMsgSearch && (
            <div className="px-4 py-2 border-b border-white/[0.06] bg-[#080b12] flex items-center gap-2">
              <Search size={13} className="text-slate-400 shrink-0" />
              <input
                type="text"
                value={msgSearch}
                onChange={e => setMsgSearch(e.target.value)}
                placeholder="Cari isi pesan atau nama pengirim di channel ini..."
                className="flex-1 bg-transparent text-xs text-white placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setMsgSearch('');
                  setShowMsgSearch(false);
                }}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Telegram-style Sticky Pinned Message Banner */}
          {activePinned && (
            <div className="px-4 py-2 border-b border-sky-400/20 bg-sky-500/[0.06] flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => scrollToMessage(activePinned.messageId)}
                className="flex items-center gap-2.5 min-w-0 text-left flex-1 group"
              >
                <div className="w-0.5 h-6 rounded-full bg-sky-400 shrink-0" />
                <Pin size={12} className="text-sky-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold text-sky-300">
                    Pesan Disematkan · {activePinned.authorName}
                  </div>
                  <div className="text-[11px] text-slate-300 truncate group-hover:text-white">
                    {activePinned.content}
                  </div>
                </div>
              </button>
              {isOwnerDev && (
                <button
                  type="button"
                  onClick={() => void handleTogglePin(activePinned)}
                  title="Lepas sematan"
                  className="p-1 rounded text-slate-400 hover:text-rose-300"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          {banner && (
            <div
              className={`mx-4 mt-2.5 rounded-lg px-3 py-2 text-xs border flex items-center justify-between gap-2 ${
                banner.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              <span>{banner.text}</span>
              <button type="button" onClick={() => setBanner(null)} className="opacity-70 hover:opacity-100">
                <X size={13} />
              </button>
            </div>
          )}

          {/* Telegram-Style Message Bubbles Stream */}
          <div
            ref={feedContainerRef}
            onScroll={handleFeedScroll}
            className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-2.5 max-h-[470px]"
          >
            {channelMessages.length === 0 ? (
              <div className="h-full min-h-[270px] flex flex-col items-center justify-center text-center px-4 space-y-2">
                <div className="w-10 h-10 rounded-full bg-emerald-400/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
                  <Hash size={18} />
                </div>
                <div className="text-sm font-semibold text-white">
                  {msgSearch ? 'Tidak ada pesan yang cocok' : `Selamat datang di #${activeChannel.name}`}
                </div>
                <p className="text-xs text-slate-400 max-w-md">
                  Mulai ngobrol ala Telegram di ruang {activeChannel.coin}-PERP! Lampirkan grafik live, skor AI, wallet whale, balas pesan, atau panggil <span className="text-emerald-300 font-mono">@HyperAI</span>.
                </p>
              </div>
            ) : (
              channelMessages.map(msg => {
                const netScore = msg.upvotes - msg.downvotes;
                const myVote = userVotes[msg.messageId];
                const authorProf = profiles[msg.authorUid];
                const isMe = Boolean(user?.uid && msg.authorUid === user.uid && !msg.isAiBot);
                const isMsgOwnerDev = Boolean(isMe && isOwnerDev) || authorProf?.roleTitle === 'dev';
                const dimmed = netScore <= -2;
                const isHighlighted = highlightedMsgId === msg.messageId;
                const canDelete = isVerified && (msg.authorUid === user?.uid || isOwnerDev);

                return (
                  <div
                    key={msg.messageId}
                    ref={el => {
                      msgRefs.current[msg.messageId] = el;
                    }}
                    className={`flex gap-2 ${isMe ? 'justify-end' : 'justify-start'} ${
                      dimmed ? 'opacity-50' : ''
                    }`}
                  >
                    {/* Left Avatar for Other Users & Bot */}
                    {!isMe && (
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-1 border ${
                          msg.isAiBot
                            ? 'bg-emerald-400/20 text-emerald-300 border-emerald-400/45'
                            : isMsgOwnerDev
                            ? 'bg-amber-400/20 text-[#F5C451] border-amber-400/55'
                            : authorProf?.isVerifiedBadge
                            ? 'bg-sky-500/20 text-sky-300 border-sky-400/45'
                            : 'bg-[#2962ff]/20 text-[#8cb4ff] border-[#2962ff]/35'
                        }`}
                      >
                        {msg.isAiBot ? (
                          <Bot size={14} />
                        ) : isMsgOwnerDev ? (
                          <Crown size={13} />
                        ) : (
                          msg.authorName.slice(0, 2).toUpperCase()
                        )}
                      </div>
                    )}

                    {/* Telegram Bubble Container */}
                    <div
                      className={`max-w-[88%] sm:max-w-[78%] rounded-2xl border px-3.5 py-2.5 transition-all ${
                        msg.isAiBot
                          ? 'rounded-bl-sm border-emerald-400/30 bg-emerald-950/25'
                          : isMe
                          ? isOwnerDev
                            ? 'rounded-br-sm border-amber-400/35 bg-amber-950/20'
                            : 'rounded-br-sm border-emerald-400/30 bg-[#0f2320]'
                          : 'rounded-bl-sm border-white/[0.08] bg-[#111723]'
                      } ${isHighlighted ? 'ring-2 ring-sky-400/70' : ''}`}
                    >
                      {/* Bubble Top Header */}
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <AuthorIdentity
                            name={msg.authorName}
                            profile={authorProf}
                            isOwnerSelf={Boolean(isMe && isOwnerDev)}
                            isAiBot={msg.isAiBot}
                            compact
                          />
                          {!msg.isAiBot && authorProf && (
                            <span
                              className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                                authorProf.reputation >= 5
                                  ? 'bg-emerald-400/15 text-emerald-300 border-emerald-400/30'
                                  : authorProf.reputation < 0
                                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                  : 'bg-white/[0.04] text-slate-400 border-white/[0.08]'
                              }`}
                            >
                              {authorProf.reputation >= 0 ? `+${authorProf.reputation}` : authorProf.reputation}
                            </span>
                          )}
                          {msg.isPinned && (
                            <span className="inline-flex items-center gap-0.5 text-[9px] text-sky-300 font-semibold">
                              <Pin size={9} />
                              <span>Pinned</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Telegram-Style Quoted Reply Snippet */}
                      {msg.replyToAuthor && msg.replyToSnippet && (
                        <button
                          type="button"
                          onClick={() => msg.replyToId && scrollToMessage(msg.replyToId)}
                          className="w-full text-left mb-2 pl-2.5 pr-2 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.07] border-l-2 border-sky-400 transition-colors"
                        >
                          <div className="text-[10px] font-semibold text-sky-300 truncate">
                            {msg.replyToAuthor}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {msg.replyToSnippet}
                          </div>
                        </button>
                      )}

                      {/* Message Text Body */}
                      <p className="text-xs text-slate-100 whitespace-pre-wrap leading-relaxed break-words">
                        {msg.content}
                      </p>

                      {/* Embedded Live Analytics Card */}
                      {msg.embedType !== 'none' && (
                        <div className="mt-2.5 rounded-xl border border-white/[0.1] bg-[#060910] p-2.5 flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-white">
                              {msg.embedType === 'chart' && (
                                <LineChart size={13} className="text-[#7aa7ff]" />
                              )}
                              {msg.embedType === 'ai_score' && (
                                <Cpu size={13} className="text-emerald-400" />
                              )}
                              {msg.embedType === 'wallet' && (
                                <Wallet size={13} className="text-amber-300" />
                              )}
                              <span>{msg.embedTitle}</span>
                              {msg.embedType === 'wallet' && isOwnerDevWallet(msg.embedWalletAddr) && (
                                <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-400/20 text-[#F5C451] border border-amber-400/55">
                                  DEV WALLET
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 break-words">
                              {msg.embedSummary}
                            </div>
                            {msg.embedType === 'wallet' && msg.embedWalletAddr && (
                              <button
                                type="button"
                                onClick={() => onInspectWallet(msg.embedWalletAddr)}
                                className="text-[10px] text-[#7aa7ff] hover:underline font-medium mt-0.5"
                              >
                                Lacak Wallet di Tracker →
                              </button>
                            )}
                            {msg.embedType === 'chart' && msg.embedCoin && (
                              <button
                                type="button"
                                onClick={() => onPickCoin(msg.embedCoin)}
                                className="text-[10px] text-emerald-400 hover:underline font-medium mt-0.5"
                              >
                                Buka Terminal {msg.embedCoin} →
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            {msg.embedSparkline.length >= 2 && (
                              <MiniSparkline
                                values={msg.embedSparkline}
                                positive={msg.embedChangePct >= 0}
                              />
                            )}
                            {msg.embedType === 'ai_score' && (
                              <div className="text-right tabular-nums">
                                <div
                                  className={`text-base font-bold ${
                                    msg.embedAiScore >= 70
                                      ? 'text-emerald-400'
                                      : msg.embedAiScore <= 35
                                      ? 'text-rose-400'
                                      : 'text-amber-300'
                                  }`}
                                >
                                  {msg.embedAiScore}/100
                                </div>
                                <div className="text-[10px] text-slate-500">Skor AI</div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Bubble Footer: Telegram Reactions, Reply, Pin (DEV), Delete, Timestamp + CheckCheck */}
                      <div className="mt-2 pt-1.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[10px] tabular-nums">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busyAction === `vote-${msg.messageId}`}
                            onClick={() => void handleVote(msg, 1)}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border transition-colors ${
                              myVote === 1
                                ? 'bg-emerald-400/20 border-emerald-400/45 text-emerald-300'
                                : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-emerald-300'
                            }`}
                          >
                            <ThumbsUp size={10} />
                            <span>{msg.upvotes}</span>
                          </button>

                          <button
                            type="button"
                            disabled={busyAction === `vote-${msg.messageId}`}
                            onClick={() => void handleVote(msg, -1)}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border transition-colors ${
                              myVote === -1
                                ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                                : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-rose-300'
                            }`}
                          >
                            <ThumbsDown size={10} />
                            <span>{msg.downvotes}</span>
                          </button>

                          {isVerified && !isMutedUser && !isChatLockedByDev && (
                            <button
                              type="button"
                              onClick={() => {
                                setReplyingTo({
                                  messageId: msg.messageId,
                                  authorName: msg.authorName,
                                  snippet: msg.content.slice(0, 140),
                                });
                                composerInputRef.current?.focus();
                              }}
                              title="Balas pesan ini"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border border-white/[0.08] bg-white/[0.03] text-slate-400 hover:text-sky-300 hover:border-sky-400/40 transition-colors"
                            >
                              <Reply size={10} />
                              <span>Balas</span>
                            </button>
                          )}

                          {isOwnerDev && (
                            <button
                              type="button"
                              disabled={busyAction === `pin-${msg.messageId}`}
                              onClick={() => void handleTogglePin(msg)}
                              title={msg.isPinned ? 'Lepas sematan' : 'Sematkan pesan di atas'}
                              className={`p-1 rounded-full border transition-colors ${
                                msg.isPinned
                                  ? 'bg-sky-500/20 border-sky-400/45 text-sky-300'
                                  : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-sky-300'
                              }`}
                            >
                              <Pin size={10} />
                            </button>
                          )}

                          {canDelete && (
                            confirmDeleteMsgId === msg.messageId ? (
                              <span className="inline-flex items-center gap-1 ml-0.5">
                                <button
                                  type="button"
                                  disabled={busyAction === `del-${msg.messageId}`}
                                  onClick={() => void handleDeleteMessage(msg.messageId)}
                                  className="px-2 py-0.5 rounded bg-rose-500/25 border border-rose-500/50 text-rose-200 hover:bg-rose-500/35 text-[10px] font-semibold"
                                >
                                  {busyAction === `del-${msg.messageId}` ? '...' : 'Hapus'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteMsgId(null)}
                                  title="Batal hapus"
                                  className="p-0.5 rounded bg-white/[0.05] text-slate-400 hover:text-white"
                                >
                                  <X size={10} />
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteMsgId(msg.messageId)}
                                title="Hapus pesan"
                                className="p-1 rounded-full border border-white/[0.08] bg-white/[0.03] text-slate-400 hover:text-rose-300 hover:border-rose-500/40 transition-colors"
                              >
                                <Trash2 size={10} />
                              </button>
                            )
                          )}
                        </div>

                        <div className="flex items-center gap-1 text-slate-500 ml-auto">
                          <span>{fmtClock(msg.createdAtMs)}</span>
                          {isMe && <CheckCheck size={12} className="text-sky-400" />}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={feedEndRef} />
          </div>

          {showScrollBottom && (
            <button
              type="button"
              onClick={() => feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}
              title="Ke pesan terbaru"
              className="absolute right-4 bottom-28 z-10 w-8 h-8 rounded-full bg-[#111723] border border-white/[0.15] text-slate-200 hover:text-white shadow-lg flex items-center justify-center"
            >
              <ArrowDown size={14} />
            </button>
          )}

          {/* Telegram-Style Composer Bar */}
          <form
            onSubmit={e => void handleSendMessage(e)}
            className="p-3 border-t border-white/[0.08] bg-[#080b12] space-y-2"
          >
            {/* Quote Reply Strip with X cancel */}
            {replyingTo && (
              <div className="rounded-lg border-l-2 border-sky-400 bg-sky-500/[0.08] px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold text-sky-300 flex items-center gap-1">
                    <Reply size={11} />
                    <span>Membalas {replyingTo.authorName}</span>
                  </div>
                  <div className="text-[11px] text-slate-300 truncate">{replyingTo.snippet}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  title="Batal balas pesan"
                  className="p-1 rounded hover:bg-white/[0.08] text-slate-400 hover:text-white shrink-0"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            {/* Pending Embed Preview with X remove */}
            {pendingEmbed && (
              <div className="rounded-lg border border-[#2962ff]/40 bg-[#2962ff]/10 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">{pendingEmbed.embedTitle}</div>
                  <div className="text-[11px] text-slate-300 truncate">{pendingEmbed.embedSummary}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingEmbed(null)}
                  title="Hapus lampiran ini"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.08] hover:bg-rose-500/25 text-slate-200 hover:text-rose-200 text-[10px] shrink-0 transition-colors"
                >
                  <X size={12} />
                  <span>Hapus</span>
                </button>
              </div>
            )}

            {/* Quick Embed & AI Action Bar */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                disabled={busyAction === 'embed-chart' || isMutedUser || isChatLockedByDev}
                onClick={() => {
                  if (pendingEmbed?.embedType === 'chart') {
                    setPendingEmbed(null);
                  } else {
                    void handleAttachChart();
                  }
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition-colors ${
                  pendingEmbed?.embedType === 'chart'
                    ? 'bg-[#2962ff]/20 border-[#2962ff]/50 text-white'
                    : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-slate-300'
                }`}
              >
                <LineChart size={11} className="text-[#7aa7ff]" />
                <span>+ Chart {activeChannel.coin}</span>
                {pendingEmbed?.embedType === 'chart' && <X size={11} className="ml-0.5 text-rose-300" />}
              </button>

              <button
                type="button"
                disabled={busyAction === 'embed-ai' || isMutedUser || isChatLockedByDev}
                onClick={() => {
                  if (pendingEmbed?.embedType === 'ai_score') {
                    setPendingEmbed(null);
                  } else {
                    void handleAttachAiScore();
                  }
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition-colors ${
                  pendingEmbed?.embedType === 'ai_score'
                    ? 'bg-emerald-400/20 border-emerald-400/50 text-white'
                    : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-slate-300'
                }`}
              >
                <Cpu size={11} className="text-emerald-400" />
                <span>+ Skor AI PyTorch</span>
                {pendingEmbed?.embedType === 'ai_score' && <X size={11} className="ml-0.5 text-rose-300" />}
              </button>

              <button
                type="button"
                disabled={isMutedUser || isChatLockedByDev}
                onClick={() => {
                  if (pendingEmbed?.embedType === 'wallet') {
                    setPendingEmbed(null);
                  } else {
                    setWalletModalOpen(v => !v);
                  }
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition-colors ${
                  walletModalOpen || pendingEmbed?.embedType === 'wallet'
                    ? 'bg-amber-400/20 border-amber-400/50 text-amber-200'
                    : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-slate-300'
                }`}
              >
                <Wallet size={11} className="text-amber-300" />
                <span>+ Data Wallet</span>
                {(walletModalOpen || pendingEmbed?.embedType === 'wallet') && (
                  <X size={11} className="ml-0.5 text-rose-300" />
                )}
              </button>

              {activeChannel.aiBotInvited && (
                <button
                  type="button"
                  disabled={isMutedUser || isChatLockedByDev}
                  onClick={() =>
                    setDraft(prev => {
                      const tag = `@HyperAI analisa ${activeChannel.coin} sekarang`;
                      if (prev.includes('@HyperAI')) {
                        return prev.replace(/@HyperAI(\s+analisa\s+\S+\s+sekarang)?/gi, '').trim();
                      }
                      return `${tag} ${prev}`.trim();
                    })
                  }
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition-colors ${
                    draft.includes('@HyperAI')
                      ? 'bg-emerald-400/25 border-emerald-400/55 text-white'
                      : 'bg-emerald-400/12 hover:bg-emerald-400/20 border-emerald-400/30 text-emerald-300'
                  }`}
                >
                  <Bot size={11} />
                  <span>@HyperAI</span>
                  {draft.includes('@HyperAI') && <X size={11} className="ml-0.5 text-rose-300" />}
                </button>
              )}
            </div>

            {walletModalOpen && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.02] p-2 text-xs">
                <div className="relative flex-1 min-w-[200px] flex items-center">
                  <input
                    type="text"
                    value={walletInput}
                    onChange={e => setWalletInput(e.target.value)}
                    placeholder="Masukkan alamat wallet Hyperliquid (0x...)"
                    className="w-full pl-2.5 pr-7 py-1.5 rounded bg-[#0b0f17] border border-white/[0.08] text-white font-mono text-[11px] focus:outline-none focus:border-amber-300/50"
                  />
                  {walletInput && (
                    <button
                      type="button"
                      onClick={() => setWalletInput('')}
                      title="Bersihkan alamat wallet"
                      className="absolute right-1.5 p-0.5 text-slate-400 hover:text-white"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busyAction === 'embed-wallet'}
                  onClick={() => void handleAttachWallet()}
                  className="px-3 py-1.5 rounded bg-amber-400/20 text-amber-200 border border-amber-400/40 font-semibold text-[11px] hover:bg-amber-400/30"
                >
                  {busyAction === 'embed-wallet' ? 'Membaca...' : 'Lampirkan Wallet'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWalletModalOpen(false);
                    setWalletInput('');
                  }}
                  title="Tutup panel wallet"
                  className="p-1.5 rounded bg-white/[0.05] hover:bg-rose-500/20 text-slate-400 hover:text-rose-200 border border-white/[0.08]"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            {(isMutedUser || isChatLockedByDev) && (
              <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-1.5 flex items-center gap-2">
                <Lock size={12} />
                <span>
                  {isMutedUser
                    ? 'Akun kamu sedang di-mute sementara oleh Developer.'
                    : 'Mode baca-saja sedang aktif oleh Owner/Developer.'}
                </span>
              </div>
            )}

            {liveSpamWarning && (
              <div className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/35 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
                <span className="leading-snug">
                  <strong>Filter Keamanan Otomatis:</strong> {liveSpamWarning}
                </span>
                <button
                  type="button"
                  onClick={() => setDraft('')}
                  title="Hapus teks yang terblokir"
                  className="p-0.5 rounded text-amber-200/80 hover:text-white hover:bg-white/10 shrink-0"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <div className="relative flex-1 flex items-center">
                <input
                  ref={composerInputRef}
                  type="text"
                  value={draft}
                  disabled={!isVerified || isMutedUser || isChatLockedByDev}
                  onChange={e => setDraft(e.target.value)}
                  placeholder={
                    !isVerified
                      ? 'Masuk dengan akun Google terverifikasi di sidebar kiri untuk ikut chat...'
                      : isMutedUser || isChatLockedByDev
                      ? 'Chat sedang dibatasi...'
                      : `Tulis pesan ke #${activeChannel.name} (ketik @HyperAI untuk analisa)...`
                  }
                  className="w-full pl-3.5 pr-8 py-2 rounded-full bg-white/[0.04] border border-white/[0.1] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50 disabled:opacity-60"
                />
                {draft && (
                  <button
                    type="button"
                    onClick={() => setDraft('')}
                    title="Hapus teks pesan"
                    className="absolute right-2.5 p-1 rounded-full text-slate-400 hover:text-white"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={
                  !isVerified ||
                  isMutedUser ||
                  isChatLockedByDev ||
                  busyAction === 'send' ||
                  Boolean(liveSpamWarning) ||
                  (!isOwnerDev && cooldownSecLeft > 0) ||
                  !draft.trim()
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-emerald-400/20 hover:bg-emerald-400/30 text-emerald-200 border border-emerald-400/40 disabled:opacity-40 transition-colors shrink-0 tabular-nums"
              >
                {busyAction === 'send' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                <span>{!isOwnerDev && cooldownSecLeft > 0 ? `Tunggu ${cooldownSecLeft}d` : 'Kirim'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* RIGHT SIDEBAR: @HyperAI Status, Verified Creators/Influencers & Leaderboard */}
        <aside className="border-t lg:border-t-0 lg:border-l border-white/[0.08] bg-[#080b12] p-3 space-y-4">
          {/* @HyperAI Bot Card */}
          <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Bot size={14} className="text-emerald-400" />
                HyperAI Assistant
              </span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                  activeChannel.aiBotInvited
                    ? 'bg-emerald-400/15 text-emerald-300'
                    : 'bg-slate-700/40 text-slate-400'
                }`}
              >
                {activeChannel.aiBotInvited ? 'ONLINE' : 'OFFLINE'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Asisten AI PyTorch internal website ini menjelaskan analisa pasar dengan bahasa yang mudah dipahami pemula maupun trader pro. Ketik{' '}
              <span className="text-emerald-300 font-mono">@HyperAI</span> di chat kapan saja.
            </p>
          </div>

          {/* Verified Badges / Creators / DEV */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white px-1">
              <BadgeCheck size={14} className="text-sky-400" />
              <span>Terverifikasi &amp; Creator</span>
            </div>
            {verifiedCreators.length === 0 ? (
              <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5 text-[11px] text-slate-400">
                Belum ada akun terverifikasi Centang Biru selain Owner.
              </div>
            ) : (
              <div className="space-y-1.5">
                {verifiedCreators.map(p => (
                  <div
                    key={p.profileUid}
                    className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 space-y-0.5"
                  >
                    <AuthorIdentity name={p.displayName} profile={p} compact />
                    {p.badgeNote && (
                      <div className="text-[10px] text-slate-400 truncate">{p.badgeNote}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Top 5 Analysts Leaderboard */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-1.5 px-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Award size={14} className="text-amber-300" />
                <span>Top 5 Analis Akurat</span>
              </div>
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-400/10 text-amber-300 border border-amber-400/25">
                LEADERBOARD
              </span>
            </div>

            {topAnalysts.length === 0 ? (
              <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3 text-[11px] text-slate-400">
                Belum ada skor reputasi tercatat. Kirim analisa dan dapatkan upvote komunitas!
              </div>
            ) : (
              <div className="space-y-1.5">
                {topAnalysts.map((p, idx) => {
                  const rankTone =
                    idx === 0
                      ? 'bg-amber-400/20 text-amber-200 border-amber-400/45'
                      : idx === 1
                      ? 'bg-slate-300/15 text-slate-200 border-slate-300/35'
                      : idx === 2
                      ? 'bg-orange-400/15 text-orange-200 border-orange-400/35'
                      : 'bg-white/[0.04] text-slate-400 border-white/[0.08]';
                  return (
                    <div
                      key={p.profileUid}
                      className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-xs ${
                        idx === 0
                          ? 'border-amber-400/30 bg-amber-400/[0.05]'
                          : 'border-white/[0.06] bg-white/[0.02]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0 ${rankTone}`}
                          >
                            #{idx + 1}
                          </span>
                          <AuthorIdentity name={p.displayName} profile={p} compact />
                        </div>
                        <div className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                          {p.messagesCount} post · {p.helpfulVotes} helpful
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-mono font-bold tabular-nums shrink-0 ${
                          p.reputation >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {p.reputation >= 0 ? `+${p.reputation}` : p.reputation}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Channel Stats */}
          <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5 text-[11px] space-y-1 text-slate-400 tabular-nums">
            <div className="flex items-center gap-1.5 text-slate-200 font-semibold">
              <Activity size={12} className="text-[#7aa7ff]" />
              <span>Statistik Ruang Chat</span>
            </div>
            <div className="flex justify-between">
              <span>Pesan di #{activeChannel.name}</span>
              <strong className="text-white">{channelMessages.length}</strong>
            </div>
            <div className="flex justify-between">
              <span>Total Pesan Global</span>
              <strong className="text-white">{messages.length}</strong>
            </div>
          </div>
        </aside>
      </div>

      {/* Modal: Verified User Create Coin Room */}
      {roomModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={e => void handleCreateRoom(e)}
            className="w-full max-w-md rounded-xl border border-white/[0.12] bg-[#0b0f17] p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                Buat Room Diskusi Koin (Verified Only)
              </h3>
              <button
                type="button"
                onClick={() => setRoomModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Koin / Token</span>
                <select
                  value={newRoomCoin}
                  onChange={e => setNewRoomCoin(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-white"
                >
                  {coinOptions.map(c => (
                    <option key={c} value={c} className="bg-[#0b0f17]">
                      {c}-PERP
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-[11px] text-slate-400 block mb-1">Topik Singkat</span>
                <input
                  type="text"
                  required
                  maxLength={16}
                  value={newRoomSuffix}
                  onChange={e => setNewRoomSuffix(e.target.value)}
                  placeholder="mis. scalp / swing"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-white"
                />
              </label>
            </div>

            <label className="block text-xs">
              <span className="text-[11px] text-slate-400 block mb-1">
                Deskripsi Room (Tanpa tautan eksternal)
              </span>
              <input
                type="text"
                required
                maxLength={160}
                value={newRoomDesc}
                onChange={e => setNewRoomDesc(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-white"
              />
            </label>

            <div className="flex justify-end gap-2 pt-1 text-xs">
              <button
                type="button"
                onClick={() => setRoomModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-white/[0.05] text-slate-300 hover:text-white"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyAction === 'create-room'}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-400/20 text-emerald-200 border border-emerald-400/40 font-semibold hover:bg-emerald-400/30"
              >
                {busyAction === 'create-room' ? 'Membuat...' : 'Buat Room'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Owner / Developer Control Panel Modal (fallback when rendered standalone) */}
      {isOwnerDev && !onOpenDevPanel && (
        <OwnerDevPanel
          open={devPanelOpen}
          onClose={() => setDevPanelOpen(false)}
          profiles={profiles}
          appSettings={appSettings}
          coinOptions={coinOptions}
          currentUserUid={user?.uid}
        />
      )}
    </div>
  );
}
