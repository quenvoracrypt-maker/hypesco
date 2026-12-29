import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  BadgeCheck,
  Check,
  Copy,
  Crown,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  Megaphone,
  MessageSquareWarning,
  Pin,
  Power,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  UserCheck,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { BrowserProvider, verifyMessage } from 'ethers';
import {
  deleteForumMessage,
  ensureProfileDoc,
  isOwnerDevWallet,
  LOCKABLE_TAB_IDS,
  OWNER_DEV_EMAIL,
  OWNER_DEV_HYPE_ADDRESS,
  saveGlobalAppSettings,
  subscribeForumProfiles,
  subscribePublicForumMessages,
  togglePinForumMessage,
  triggerEmergencyNuke,
  updateForumProfileVerification,
  type ForumMessageRecord,
  type ForumProfileRecord,
  type ForumRoleTitle,
  type GlobalAppSettingsRecord,
} from '../forumChat';
import { AuthorIdentity } from './AuthorIdentity';
import { DevHypeWalletMonitorCard } from './DevHypeWalletMonitorCard';
import {
  clearSecurityEvents,
  recordSecurityEvent,
  subscribeSecurityEvents,
  type SecurityEventRecord,
  type SecurityEventSeverity,
} from '../securityGuard';
import {
  clearSecurityAuditLogsFromDb,
  subscribeSecurityAuditLogsFromDb,
  type FirestoreSecurityAuditRecord,
} from '../securityAuditStore';

interface OwnerDevPanelProps {
  open: boolean;
  onClose: () => void;
  appSettings: GlobalAppSettingsRecord;
  coinOptions: string[];
  currentUserUid?: string;
  profiles?: Record<string, ForumProfileRecord>;
  messages?: ForumMessageRecord[];
  wsStatus?: 'connecting' | 'live' | 'reconnecting';
}

const ROLE_OPTIONS: Array<{ value: ForumRoleTitle; label: string }> = [
  { value: 'member', label: 'Member Biasa' },
  { value: 'analyst', label: 'Pro Analis' },
  { value: 'creator', label: 'Creator' },
  { value: 'influencer', label: 'Influencer Kripto' },
  { value: 'dev', label: 'DEV (Gold)' },
];

const TAB_LABELS: Record<string, { title: string; desc: string }> = {
  scanner: { title: 'All Perps', desc: 'Daftar & filter seluruh market perp' },
  funding: { title: 'Heatmap & Funding', desc: 'Analisa funding APR & heatmap' },
  whales: { title: 'Whale Radar', desc: 'Pantauan posisi dompet besar & alerts' },
  quant: { title: 'AI & Quant Signals', desc: 'Simulasi PyTorch, SMA & eksekusi Web3' },
  forum: { title: 'Forum & AI Chat', desc: 'Chat komunitas & asisten @HyperAI' },
  wallet: { title: 'Wallet Tracker', desc: 'Pelacak portofolio & posisi wallet 0x' },
};

const NUKE_REASON_PRESETS = [
  'Sistem dihentikan sementara oleh Developer untuk investigasi keamanan (Urgent Security Check).',
  'Website sedang dalam perbaikan darurat (Emergency Maintenance). Data & saldo tetap aman.',
  'Terdeteksi aktivitas mencurigakan — operasi publik dihentikan sementara untuk perlindungan pengguna.',
];

export function OwnerDevPanel({
  open,
  onClose,
  appSettings,
  coinOptions,
  currentUserUid,
  profiles: externalProfiles,
  messages: externalMessages,
  wsStatus = 'live',
}: OwnerDevPanelProps) {
  const [activeTab, setActiveTab] = useState<'darurat' | 'security' | 'users' | 'moderation' | 'website'>(
    'darurat'
  );
  const [internalProfiles, setInternalProfiles] = useState<Record<string, ForumProfileRecord>>({});
  const [internalMessages, setInternalMessages] = useState<ForumMessageRecord[]>([]);
  const [secEvents, setSecEvents] = useState<SecurityEventRecord[]>([]);
  const [dbSecEvents, setDbSecEvents] = useState<FirestoreSecurityAuditRecord[]>([]);
  const [secSource, setSecSource] = useState<'db' | 'local'>('db');
  const [secFilter, setSecFilter] = useState<'all' | SecurityEventSeverity>('all');
  const [secDbError, setSecDbError] = useState<string | null>(null);
  const [clearingLogs, setClearingLogs] = useState(false);

  useEffect(() => {
    if (!open) return;
    const unsubLocal = subscribeSecurityEvents(setSecEvents);
    const unsubDb = subscribeSecurityAuditLogsFromDb(
      rows => {
        setDbSecEvents(rows);
        setSecDbError(null);
      },
      msg => setSecDbError(msg)
    );
    return () => {
      unsubLocal();
      unsubDb();
    };
  }, [open]);

  // Subscribe internally ONLY while panel is open and external data is not provided
  useEffect(() => {
    if (!open) return;
    const unsubs: Array<() => void> = [];
    if (!externalProfiles) {
      unsubs.push(
        subscribeForumProfiles(setInternalProfiles, () => {
          // ignore offline
        })
      );
    }
    if (!externalMessages) {
      unsubs.push(
        subscribePublicForumMessages(setInternalMessages, () => {
          // ignore offline
        })
      );
    }
    return () => {
      for (const fn of unsubs) fn();
    };
  }, [open, externalProfiles, externalMessages]);

  const profiles = externalProfiles ?? internalProfiles;
  const messages = externalMessages ?? internalMessages;

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'verified' | 'creators' | 'muted'>('all');
  const [msgSearch, setMsgSearch] = useState('');

  // Local editable drafts per user
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [busyMsgId, setBusyMsgId] = useState<string | null>(null);

  // Global website controls draft
  const [announcementEnabled, setAnnouncementEnabled] = useState(appSettings.announcementEnabled);
  const [announcementText, setAnnouncementText] = useState(appSettings.announcementText);
  const [allowPublicRooms, setAllowPublicRooms] = useState(appSettings.allowPublicRooms);
  const [chatReadOnly, setChatReadOnly] = useState(appSettings.chatReadOnly);
  const [aiBotDefaultActive, setAiBotDefaultActive] = useState(appSettings.aiBotDefaultActive);
  const [featuredCoin, setFeaturedCoin] = useState(appSettings.featuredCoin || 'BTC');

  // Emergency / Security draft
  const [nukeReasonDraft, setNukeReasonDraft] = useState(appSettings.nukeReason);
  const [freezeWeb3Draft, setFreezeWeb3Draft] = useState(appSettings.freezeWeb3Execution);
  const [disabledTabsDraft, setDisabledTabsDraft] = useState<string[]>(appSettings.disabledTabs);
  const [nukeConfirmOpen, setNukeConfirmOpen] = useState(false);
  const [nukeConfirmText, setNukeConfirmText] = useState('');
  const [nukeBusy, setNukeBusy] = useState(false);

  const [savingGlobal, setSavingGlobal] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedDevWallet, setCopiedDevWallet] = useState(false);
  const [verifyingWallet, setVerifyingWallet] = useState(false);
  const [verifiedWalletAddr, setVerifiedWalletAddr] = useState<string | null>(null);

  const handleCopyDevWallet = async () => {
    try {
      await navigator.clipboard.writeText(OWNER_DEV_HYPE_ADDRESS);
      setCopiedDevWallet(true);
      window.setTimeout(() => setCopiedDevWallet(false), 1800);
    } catch {
      setStatusMsg({ type: 'err', text: 'Gagal menyalin alamat wallet developer.' });
    }
  };

  const handleVerifyDevWallet = async () => {
    const eth = (window as unknown as { ethereum?: unknown }).ethereum;
    if (!eth) {
      setStatusMsg({
        type: 'err',
        text: 'Wallet Web3 (MetaMask / Rabby) tidak terdeteksi di browser.',
      });
      return;
    }
    setVerifyingWallet(true);
    setStatusMsg(null);
    try {
      const provider = new BrowserProvider(eth as never);
      await provider.send('eth_requestAccounts', []);
      const signer = await provider.getSigner();
      const addr = await signer.getAddress();
      if (!isOwnerDevWallet(addr)) {
        setVerifiedWalletAddr(null);
        setStatusMsg({
          type: 'err',
          text: `Alamat wallet terhubung (${addr.slice(0, 6)}...${addr.slice(-4)}) tidak cocok dengan wallet developer resmi.`,
        });
        return;
      }
      const message = `HyperScope Developer Wallet Verification\nAddress: ${OWNER_DEV_HYPE_ADDRESS}\nEmail: ${OWNER_DEV_EMAIL}\nTimestamp: ${new Date().toISOString()}`;
      const sig = await signer.signMessage(message);
      const recovered = verifyMessage(message, sig);
      if (isOwnerDevWallet(recovered)) {
        setVerifiedWalletAddr(recovered);
        setStatusMsg({
          type: 'ok',
          text: `Kepemilikan wallet developer HYPE (${OWNER_DEV_HYPE_ADDRESS.slice(0, 6)}...${OWNER_DEV_HYPE_ADDRESS.slice(-4)}) berhasil diverifikasi secara kriptografis (EIP-191).`,
        });
      } else {
        setVerifiedWalletAddr(null);
        setStatusMsg({
          type: 'err',
          text: 'Verifikasi tanda tangan wallet tidak cocok.',
        });
      }
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Verifikasi wallet dibatalkan atau gagal.',
      });
    } finally {
      setVerifyingWallet(false);
    }
  };

  useEffect(() => {
    setAnnouncementEnabled(appSettings.announcementEnabled);
    setAnnouncementText(appSettings.announcementText);
    setAllowPublicRooms(appSettings.allowPublicRooms);
    setChatReadOnly(appSettings.chatReadOnly);
    setAiBotDefaultActive(appSettings.aiBotDefaultActive);
    setFeaturedCoin(appSettings.featuredCoin || 'BTC');
    setNukeReasonDraft(appSettings.nukeReason);
    setFreezeWeb3Draft(appSettings.freezeWeb3Execution);
    setDisabledTabsDraft(appSettings.disabledTabs);
  }, [appSettings]);

  const profileList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(profiles)
      .filter(p => {
        if (filterMode === 'verified' && !p.isVerifiedBadge) return false;
        if (
          filterMode === 'creators' &&
          p.roleTitle !== 'creator' &&
          p.roleTitle !== 'influencer' &&
          p.roleTitle !== 'analyst'
        ) {
          return false;
        }
        if (filterMode === 'muted' && !p.isMuted) return false;
        if (!q) return true;
        return (
          p.displayName.toLowerCase().includes(q) ||
          p.profileUid.toLowerCase().includes(q) ||
          p.roleTitle.toLowerCase().includes(q) ||
          p.badgeNote.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.roleTitle === 'dev' && b.roleTitle !== 'dev') return -1;
        if (b.roleTitle === 'dev' && a.roleTitle !== 'dev') return 1;
        if (a.isVerifiedBadge !== b.isVerifiedBadge) return a.isVerifiedBadge ? -1 : 1;
        return b.reputation - a.reputation;
      });
  }, [profiles, search, filterMode]);

  const filteredMessages = useMemo(() => {
    const q = msgSearch.trim().toLowerCase();
    const sorted = [...messages].sort((a, b) => b.createdAtMs - a.createdAtMs);
    if (!q) return sorted.slice(0, 60);
    return sorted
      .filter(
        m =>
          m.content.toLowerCase().includes(q) ||
          m.authorName.toLowerCase().includes(q) ||
          m.channelId.toLowerCase().includes(q) ||
          m.coin.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [messages, msgSearch]);

  const stats = useMemo(() => {
    const all = Object.values(profiles);
    return {
      totalUsers: all.length,
      verifiedCount: all.filter(p => p.isVerifiedBadge).length,
      creatorCount: all.filter(p => p.roleTitle === 'creator' || p.roleTitle === 'influencer').length,
      mutedCount: all.filter(p => p.isMuted).length,
    };
  }, [profiles]);

  if (!open) return null;

  const handleUpdateUser = async (
    p: ForumProfileRecord,
    patch: Partial<{
      roleTitle: ForumRoleTitle;
      isVerifiedBadge: boolean;
      isMuted: boolean;
      badgeNote: string;
    }>
  ) => {
    setBusyUid(p.profileUid);
    setStatusMsg(null);
    try {
      await updateForumProfileVerification({
        profileUid: p.profileUid,
        roleTitle: patch.roleTitle ?? p.roleTitle,
        isVerifiedBadge: patch.isVerifiedBadge ?? p.isVerifiedBadge,
        isMuted: patch.isMuted ?? p.isMuted,
        badgeNote: patch.badgeNote ?? noteDrafts[p.profileUid] ?? p.badgeNote,
      });
      recordSecurityEvent({
        type: 'MODERATION',
        severity: patch.isMuted ? 'warn' : 'info',
        title: `Update Profil: ${p.displayName}`,
        detail: `Role=${patch.roleTitle ?? p.roleTitle}, Verified=${patch.isVerifiedBadge ?? p.isVerifiedBadge ? 'Ya' : 'Tidak'}, Muted=${patch.isMuted ?? p.isMuted ? 'Ya' : 'Tidak'}.`,
      });
      setStatusMsg({
        type: 'ok',
        text: `Status akun "${p.displayName}" berhasil diperbarui.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memperbarui status akun.',
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleSyncOwnerProfile = async () => {
    setBusyUid('self-sync');
    setStatusMsg(null);
    try {
      await ensureProfileDoc();
      setStatusMsg({
        type: 'ok',
        text: 'Profil Owner (Nama Emas + Title DEV + Centang Biru) aktif dan tersinkronisasi.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyinkronkan profil Owner.',
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleSaveAllGlobalSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSavingGlobal(true);
    setStatusMsg(null);
    try {
      await saveGlobalAppSettings({
        announcementEnabled,
        announcementText,
        allowPublicRooms,
        chatReadOnly,
        aiBotDefaultActive,
        featuredCoin,
        siteNuked: appSettings.siteNuked,
        nukeReason: nukeReasonDraft,
        freezeWeb3Execution: freezeWeb3Draft,
        disabledTabs: disabledTabsDraft,
      });
      if (freezeWeb3Draft !== appSettings.freezeWeb3Execution) {
        recordSecurityEvent({
          type: freezeWeb3Draft ? 'WEB3_FREEZE' : 'WEB3_UNFREEZE',
          severity: freezeWeb3Draft ? 'warn' : 'info',
          title: freezeWeb3Draft ? 'Eksekusi Web3 Dibekukan' : 'Eksekusi Web3 Dibuka Kembali',
          detail: freezeWeb3Draft
            ? 'Smart contract & submit AIOracle dikunci sementara oleh Developer.'
            : 'Pembekuan Web3 dicabut oleh Developer.',
        });
      }
      if (disabledTabsDraft.join(',') !== appSettings.disabledTabs.join(',')) {
        recordSecurityEvent({
          type: 'TAB_LOCK',
          severity: disabledTabsDraft.length > 0 ? 'warn' : 'info',
          title: 'Isolasi Tab Diperbarui',
          detail: disabledTabsDraft.length > 0
            ? `Tab dikunci: ${disabledTabsDraft.join(', ')}.`
            : 'Semua tab dibuka untuk publik.',
        });
      }
      setStatusMsg({
        type: 'ok',
        text: 'Pengaturan keamanan, isolasi tab & website global berhasil disimpan.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan website.',
      });
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleActivateNuke = async () => {
    if (nukeConfirmText.trim().toUpperCase() !== 'NUKE') {
      setStatusMsg({
        type: 'err',
        text: 'Ketik kata NUKE secara persis di kotak konfirmasi sebelum menghentikan website.',
      });
      return;
    }
    setNukeBusy(true);
    setStatusMsg(null);
    try {
      await triggerEmergencyNuke(true, nukeReasonDraft, appSettings);
      recordSecurityEvent({
        type: 'NUKE_ON',
        severity: 'critical',
        title: 'MODE NUKE Diaktifkan Developer',
        detail: `Tulis DB dikunci & Web3 dibekukan. Alasan: ${nukeReasonDraft.slice(0, 120)}`,
      });
      setNukeConfirmOpen(false);
      setNukeConfirmText('');
      setStatusMsg({
        type: 'ok',
        text: 'MODE NUKE AKTIF! Penulisan database non-DEV dikunci & eksekusi Web3 dibekukan seketika.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengaktifkan mode NUKE.',
      });
    } finally {
      setNukeBusy(false);
    }
  };

  const handleRestoreFromNuke = async () => {
    setNukeBusy(true);
    setStatusMsg(null);
    try {
      await triggerEmergencyNuke(false, nukeReasonDraft, appSettings);
      recordSecurityEvent({
        type: 'NUKE_OFF',
        severity: 'info',
        title: 'Website Dipulihkan dari NUKE',
        detail: 'Kunci tulis database dicabut oleh Developer; layanan kembali normal.',
      });
      setNukeConfirmOpen(false);
      setNukeConfirmText('');
      setStatusMsg({
        type: 'ok',
        text: 'Website berhasil dipulihkan ke operasional normal untuk seluruh pengunjung.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memulihkan website.',
      });
    } finally {
      setNukeBusy(false);
    }
  };

  const handleToggleDisabledTab = (tabId: string) => {
    setDisabledTabsDraft(prev =>
      prev.includes(tabId) ? prev.filter(t => t !== tabId) : [...prev, tabId]
    );
  };

  const handleDeleteMsg = async (msg: ForumMessageRecord) => {
    setBusyMsgId(msg.messageId);
    setStatusMsg(null);
    try {
      await deleteForumMessage(msg.messageId);
      recordSecurityEvent({
        type: 'MODERATION',
        severity: 'warn',
        title: `Pesan Dihapus (#${msg.channelId})`,
        detail: `Pesan milik "${msg.authorName}" dihapus oleh Developer.`,
      });
      setStatusMsg({
        type: 'ok',
        text: `Pesan dari "${msg.authorName}" di #${msg.channelId} berhasil dihapus permanen.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus pesan.',
      });
    } finally {
      setBusyMsgId(null);
    }
  };

  const handlePinMsg = async (msg: ForumMessageRecord) => {
    setBusyMsgId(msg.messageId);
    setStatusMsg(null);
    try {
      await togglePinForumMessage(msg.messageId, !msg.isPinned);
      setStatusMsg({
        type: 'ok',
        text: msg.isPinned ? 'Sematan pesan dilepas.' : 'Pesan disematkan di atas channel.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengubah status pin pesan.',
      });
    } finally {
      setBusyMsgId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-5xl rounded-xl border border-amber-400/35 bg-[#080b12] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-white/[0.08] bg-[#060910] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-amber-400/15 border border-amber-400/45 flex items-center justify-center text-[#F5C451] shrink-0">
              <Crown size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-[#F5C451]">
                  Pusat Kontrol Owner &amp; Developer
                </h2>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-400/20 text-[#F5C451] border border-amber-400/45 font-bold">
                  DEV ACCESS
                </span>
                {appSettings.siteNuked ? (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-200 border border-rose-500/50 font-bold">
                    NUKE AKTIF · WEB TERKUNCI
                  </span>
                ) : (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-400/15 text-emerald-300 border border-emerald-400/35 font-semibold">
                    WEB ONLINE
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                Login: <span className="text-slate-200 font-mono">{OWNER_DEV_EMAIL}</span>
                {' · '}HYPE Dev:{' '}
                <span className="text-[#F5C451] font-mono">
                  {OWNER_DEV_HYPE_ADDRESS.slice(0, 6)}…{OWNER_DEV_HYPE_ADDRESS.slice(-4)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyUid === 'self-sync'}
              onClick={() => void handleSyncOwnerProfile()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-400/15 hover:bg-amber-400/25 text-[#F5C451] border border-amber-400/40 transition-colors whitespace-nowrap"
            >
              {busyUid === 'self-sync' ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Shield size={12} />
              )}
              <span>Sinkronkan Profil DEV</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 hover:text-white transition-colors"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Navigation Sub-tabs + Live Diagnostics */}
        <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#0b0f17] flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-xs gap-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('darurat')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'darurat'
                  ? 'bg-rose-500/20 text-rose-200 border border-rose-500/45'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <AlertOctagon size={13} className={appSettings.siteNuked ? 'text-rose-400' : ''} />
              <span>Darurat &amp; NUKE</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('security')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'security'
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ShieldCheck size={13} />
              <span>Log Keamanan ({secEvents.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'users'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-400/35'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <BadgeCheck size={13} />
              <span>Centang Biru &amp; Role ({stats.totalUsers})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('moderation')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'moderation'
                  ? 'bg-violet-500/20 text-violet-200 border border-violet-400/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <MessageSquareWarning size={13} />
              <span>Moderasi Chat ({messages.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('website')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'website'
                  ? 'bg-amber-400/20 text-[#F5C451] border border-amber-400/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sliders size={13} />
              <span>Pengumuman &amp; Chat</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 tabular-nums">
            <span className="inline-flex items-center gap-1">
              <Activity size={11} className={wsStatus === 'live' ? 'text-emerald-400' : 'text-amber-300'} />
              Stream: <strong className="text-slate-200 uppercase">{wsStatus}</strong>
            </span>
            <span>
              Centang Biru: <strong className="text-sky-400">{stats.verifiedCount}</strong>
            </span>
            <span>
              Di-Mute: <strong className="text-rose-400">{stats.mutedCount}</strong>
            </span>
          </div>
        </div>

        {statusMsg && (
          <div
            className={`mx-4 mt-3 rounded-lg px-3 py-2 text-xs border flex items-center justify-between gap-2 ${
              statusMsg.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            <span>{statusMsg.text}</span>
            <button type="button" onClick={() => setStatusMsg(null)}>
              <X size={13} />
            </button>
          </div>
        )}

        {/* Registered Developer HYPE Wallet Identity Bar */}
        <div className="mx-4 mt-3 rounded-xl border border-amber-400/35 bg-amber-400/[0.06] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-400/15 border border-amber-400/40 flex items-center justify-center text-[#F5C451] shrink-0">
              <Wallet size={14} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold text-[#F5C451]">
                  Wallet Developer Resmi (HyperEVM / HYPE)
                </span>
                {verifiedWalletAddr && (
                  <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-400/15 text-emerald-300 border border-emerald-400/35">
                    <BadgeCheck size={10} /> EIP-191 VERIFIED
                  </span>
                )}
              </div>
              <div className="text-[11px] font-mono text-slate-200 break-all">
                {OWNER_DEV_HYPE_ADDRESS}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyDevWallet()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.1] transition-colors whitespace-nowrap"
            >
              {copiedDevWallet ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
              <span>{copiedDevWallet ? 'Tersalin' : 'Salin'}</span>
            </button>
            <a
              href={`https://purrsec.com/address/${OWNER_DEV_HYPE_ADDRESS}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.1] transition-colors whitespace-nowrap"
            >
              <span>Purrsec</span>
              <ExternalLink size={11} />
            </a>
            <a
              href={`https://app.hyperliquid.xyz/explorer/address/${OWNER_DEV_HYPE_ADDRESS}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.1] transition-colors whitespace-nowrap"
            >
              <span>HL L1</span>
              <ExternalLink size={11} />
            </a>
            <button
              type="button"
              disabled={verifyingWallet}
              onClick={() => void handleVerifyDevWallet()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-400/15 hover:bg-amber-400/25 text-[#F5C451] border border-amber-400/45 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {verifyingWallet ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
              <span>{verifiedWalletAddr ? 'Verifikasi Ulang' : 'Verifikasi Wallet'}</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
          {activeTab === 'darurat' && (
            <div className="space-y-4">
              {/* 0. Live On-Chain Developer HYPE Wallet Monitor */}
              <DevHypeWalletMonitorCard compact active={open} />

              {/* 1. Tombol NUKE Kill-Switch */}
              <div
                className={`rounded-xl border p-4 space-y-3 ${
                  appSettings.siteNuked
                    ? 'border-rose-500/55 bg-rose-500/[0.08]'
                    : 'border-rose-500/30 bg-[#0b0f17]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                        appSettings.siteNuked
                          ? 'bg-rose-500/25 border-rose-400/60 text-rose-300'
                          : 'bg-rose-500/15 border-rose-500/35 text-rose-400'
                      }`}
                    >
                      <AlertOctagon size={20} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white flex items-center gap-2 flex-wrap">
                        <span>Tombol NUKE (Hentikan Operasi Website Seketika)</span>
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                            appSettings.siteNuked
                              ? 'bg-rose-500/25 border-rose-400/50 text-rose-200'
                              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                          }`}
                        >
                          {appSettings.siteNuked ? 'STATUS: DIHENTIKAN' : 'STATUS: BEROPERASI'}
                        </span>
                      </h3>
                      <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                        Gunakan fitur ini jika terjadi bug fatal, kebocoran, atau serangan hack mendadak. Saat aktif,{' '}
                        <strong>penulisan database non-DEV langsung dikunci di server Firebase</strong>, eksekusi Web3 &amp; Smart Contract dibekukan otomatis, dan panel status keamanan tampil di atas halaman — sementara pantauan harga live tetap dapat dibaca secara aman (read-only).
                      </p>
                    </div>
                  </div>
                </div>

                {/* Custom Reason Input + Presets */}
                <div className="space-y-2">
                  <label className="block text-xs">
                    <span className="text-[11px] text-slate-300 font-medium block mb-1">
                      Pesan Pemberitahuan Darurat (Ditampilkan ke pengunjung saat NUKE aktif):
                    </span>
                    <input
                      type="text"
                      maxLength={240}
                      value={nukeReasonDraft}
                      onChange={e => setNukeReasonDraft(e.target.value)}
                      placeholder="Masukkan alasan perbaikan atau pemberitahuan keamanan..."
                      className="w-full px-3 py-2 rounded-lg bg-[#060910] border border-white/[0.1] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-400/60"
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="text-slate-400">Template cepat:</span>
                    {NUKE_REASON_PRESETS.map((preset, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setNukeReasonDraft(preset)}
                        className="px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300"
                      >
                        Preset #{idx + 1}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Action Zone: Activate NUKE vs Restore */}
                {appSettings.siteNuked ? (
                  <div className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-emerald-200">
                      <strong>Website sedang dalam mode NUKE.</strong> Setelah perbaikan selesai dan aman, klik tombol di samping untuk membuka kembali akses publik.
                    </div>
                    <button
                      type="button"
                      disabled={nukeBusy}
                      onClick={() => void handleRestoreFromNuke()}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-100 border border-emerald-400/60 transition-colors whitespace-nowrap"
                    >
                      {nukeBusy ? <Loader2 size={14} className="animate-spin" /> : <Power size={14} />}
                      <span>Pulihkan Website (Nonaktifkan NUKE)</span>
                    </button>
                  </div>
                ) : !nukeConfirmOpen ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <span className="text-[11px] text-slate-400">
                      Memerlukan konfirmasi ketik <code>NUKE</code> untuk mencegah klik tidak sengaja.
                    </span>
                    <button
                      type="button"
                      onClick={() => setNukeConfirmOpen(true)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/50 transition-colors whitespace-nowrap"
                    >
                      <AlertOctagon size={14} />
                      <span>HENTIKAN OPERASI WEB (NUKE)</span>
                    </button>
                  </div>
                ) : (
                  <div className="rounded-lg border border-rose-500/50 bg-[#07090d] p-3.5 space-y-3">
                    <div className="text-xs text-rose-200 font-semibold">
                      Konfirmasi Darurat: Ketik <span className="font-mono bg-rose-500/25 px-1.5 py-0.5 rounded">NUKE</span> lalu tekan konfirmasi untuk menghentikan seluruh operasi website bagi pengguna publik.
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={nukeConfirmText}
                        onChange={e => setNukeConfirmText(e.target.value)}
                        placeholder="Ketik NUKE"
                        className="w-40 px-3 py-1.5 rounded-lg bg-white/[0.04] border border-rose-500/45 text-xs font-mono text-white focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={nukeBusy || nukeConfirmText.trim().toUpperCase() !== 'NUKE'}
                        onClick={() => void handleActivateNuke()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40 transition-colors"
                      >
                        {nukeBusy ? <Loader2 size={13} className="animate-spin" /> : <AlertOctagon size={13} />}
                        <span>Konfirmasi Aktifkan NUKE</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNukeConfirmOpen(false);
                          setNukeConfirmText('');
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] hover:bg-white/[0.1] text-slate-300"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Web3 Safety Freeze & Per-Tab Maintenance Locks */}
              <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldAlert size={16} className="text-amber-300" />
                    <div>
                      <h3 className="text-xs font-bold text-white">
                        Isolasi Fitur &amp; Pembekuan Eksekusi Web3 (Perbaikan Bertahap)
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        Matikan fitur atau tab tertentu saja tanpa menghentikan seluruh website.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Freeze Web3 Switch */}
                <label className="rounded-lg border border-amber-400/25 bg-amber-400/[0.04] p-3 flex items-center justify-between gap-3 cursor-pointer">
                  <div className="flex items-start gap-2.5">
                    <Wallet size={16} className="text-amber-300 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Bekukan Eksekusi Smart Contract Web3 &amp; Broadcast AIOracle
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Jika terjadi celah pada RPC/Smart Contract, aktifkan ini agar tombol eksekusi on-chain terkunci untuk semua pengguna.
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={freezeWeb3Draft}
                    onChange={e => setFreezeWeb3Draft(e.target.checked)}
                    className="accent-amber-400 w-4 h-4 shrink-0"
                  />
                </label>

                {/* Per-Tab Maintenance Toggles */}
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-slate-300">
                    Kunci Tab Spesifik (Mode Perbaikan per Halaman — DEV tetap bisa membuka):
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {LOCKABLE_TAB_IDS.map(tabId => {
                      const info = TAB_LABELS[tabId] || { title: tabId, desc: '' };
                      const isLocked = disabledTabsDraft.includes(tabId);
                      return (
                        <label
                          key={tabId}
                          className={`rounded-lg border p-2.5 flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                            isLocked
                              ? 'border-rose-500/45 bg-rose-500/10'
                              : 'border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.04]'
                          }`}
                        >
                          <div>
                            <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                              <span>{info.title}</span>
                              {isLocked && (
                                <span className="text-[9px] font-mono px-1 py-0.2 rounded bg-rose-500/25 text-rose-200">
                                  TERKUNCI
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5">{info.desc}</div>
                          </div>
                          <input
                            type="checkbox"
                            checked={isLocked}
                            onChange={() => handleToggleDisabledTab(tabId)}
                            className="accent-rose-400 w-4 h-4 mt-0.5 shrink-0"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    disabled={savingGlobal}
                    onClick={() => void handleSaveAllGlobalSettings()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-amber-400/20 hover:bg-amber-400/30 text-[#F5C451] border border-amber-400/50 transition-colors"
                  >
                    {savingGlobal ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                    <span>Simpan Pengaturan Isolasi &amp; Keamanan</span>
                  </button>
                </div>
              </div>

              {/* 3. Live Security Status Panel */}
              <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={16} className="text-emerald-400" />
                    <div>
                      <h3 className="text-xs font-bold text-white">
                        Panel Status Keamanan Sistem (Real-Time)
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        Ringkasan seluruh lapisan proteksi aktif di website &amp; database HyperScope.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('security')}
                    className="text-[11px] font-semibold text-emerald-300 hover:underline"
                  >
                    Lihat Log Aktivitas ({secEvents.length}) →
                  </button>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                  {(
                    [
                      {
                        label: 'Kunci Tulis Database (Firestore Rules)',
                        status: appSettings.siteNuked ? 'TERKUNCI (NUKE)' : 'TERLINDUNGI',
                        tone: appSettings.siteNuked ? 'rose' : 'emerald',
                        desc: 'isSiteActive() memblokir semua tulis non-DEV saat darurat.',
                      },
                      {
                        label: 'Eksekusi Web3 & Smart Contract',
                        status:
                          appSettings.siteNuked || appSettings.freezeWeb3Execution
                            ? 'DIBEKUKAN'
                            : 'SIAP (DIKAWAL)',
                        tone:
                          appSettings.siteNuked || appSettings.freezeWeb3Execution
                            ? 'amber'
                            : 'emerald',
                        desc: 'Signing wallet & kirim calldata diblokir saat freeze/NUKE.',
                      },
                      {
                        label: 'Validasi RPC Anti-SSRF',
                        status: 'AKTIF (HTTPS)',
                        tone: 'emerald',
                        desc: 'Menolak HTTP, localhost, IP privat, & metadata cloud.',
                      },
                      {
                        label: 'Filter Spam, Phishing & XSS Chat',
                        status: 'AKTIF',
                        tone: 'emerald',
                        desc: 'Blokir tautan eksternal, skrip berbahaya & vote diri sendiri.',
                      },
                      {
                        label: 'Parser Penyimpanan Aman',
                        status: 'AKTIF',
                        tone: 'emerald',
                        desc: 'safeJsonParse menghapus kunci berbahaya (__proto__).',
                      },
                      {
                        label: 'Sanitasi URL & Error Redaction',
                        status: 'AKTIF',
                        tone: 'emerald',
                        desc: 'Hash/alamat disaring ketat & error tidak bocor stack trace.',
                      },
                    ] as const
                  ).map(item => (
                    <div
                      key={item.label}
                      className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-2.5 space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-white leading-snug">{item.label}</span>
                        <span
                          className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            item.tone === 'rose'
                              ? 'bg-rose-500/25 text-rose-200 border border-rose-500/40'
                              : item.tone === 'amber'
                              ? 'bg-amber-400/20 text-amber-200 border border-amber-400/40'
                              : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                          }`}
                        >
                          {item.status}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 leading-relaxed">{item.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'security' && (
            <div className="space-y-3">
              {/* Source Switcher: Cross-Device Firestore vs Local Device */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#080b12] p-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSecSource('db')}
                    className={`px-2.5 py-1 rounded-md border font-medium transition-colors ${
                      secSource === 'db'
                        ? 'bg-sky-500/20 border-sky-400/45 text-sky-200 font-semibold'
                        : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    Semua Perangkat (DB) · {dbSecEvents.length}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSecSource('local')}
                    className={`px-2.5 py-1 rounded-md border font-medium transition-colors ${
                      secSource === 'local'
                        ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200 font-semibold'
                        : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    Perangkat Ini (Lokal) · {secEvents.length}
                  </button>
                </div>
                <span className="text-[10px] text-slate-400">
                  {secSource === 'db'
                    ? 'Hanya Owner/DEV yang bisa membaca & menghapus log database.'
                    : 'Log sementara di penyimpanan browser perangkat ini.'}
                </span>
              </div>

              {secSource === 'db' && secDbError && (
                <div className="rounded-lg border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200">
                  {secDbError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {(
                    [
                      ['all', 'Semua'],
                      ['critical', 'Kritis'],
                      ['warn', 'Peringatan'],
                      ['info', 'Info'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSecFilter(id)}
                      className={`px-2.5 py-1 rounded-md border transition-colors ${
                        secFilter === id
                          ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200 font-semibold'
                          : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(() => {
                    const activeList = secSource === 'db' ? dbSecEvents : secEvents;
                    const exportRows = activeList.filter(
                      e => secFilter === 'all' || e.severity === secFilter
                    );
                    if (exportRows.length === 0) return null;

                    const downloadBlob = (content: string, mime: string, ext: string) => {
                      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
                      const filename = `hyperscope-security-logs-${secSource}-${secFilter}-${stamp}.${ext}`;
                      const blob = new Blob([content], { type: mime });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = filename;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                    };

                    const csvCell = (val: string) => {
                      const neutralized = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
                      return `"${neutralized.replace(/"/g, '""')}"`;
                    };

                    return (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const headers = ['id', 'timestamp_iso', 'source', 'severity', 'type', 'actor_uid', 'title', 'detail'];
                            const lines = [
                              headers.join(','),
                              ...exportRows.map(ev => {
                                const actor = 'actorUid' in ev ? (ev as FirestoreSecurityAuditRecord).actorUid : '';
                                return [
                                  csvCell(ev.id),
                                  csvCell(new Date(ev.ts).toISOString()),
                                  csvCell(secSource.toUpperCase()),
                                  csvCell(ev.severity),
                                  csvCell(ev.type),
                                  csvCell(actor),
                                  csvCell(ev.title),
                                  csvCell(ev.detail),
                                ].join(',');
                              }),
                            ];
                            downloadBlob('\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8;', 'csv');
                            setStatusMsg({
                              type: 'ok',
                              text: `${exportRows.length} entri log keamanan diekspor ke CSV.`,
                            });
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-sky-500/20 text-[11px] text-slate-200 hover:text-sky-200 border border-white/[0.08]"
                        >
                          <Download size={12} />
                          <span>Ekspor CSV</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const payload = {
                              exportedAt: new Date().toISOString(),
                              source: secSource,
                              severityFilter: secFilter,
                              count: exportRows.length,
                              events: exportRows.map(ev => ({
                                id: ev.id,
                                timestampIso: new Date(ev.ts).toISOString(),
                                ts: ev.ts,
                                source: secSource,
                                severity: ev.severity,
                                type: ev.type,
                                actorUid:
                                  'actorUid' in ev ? (ev as FirestoreSecurityAuditRecord).actorUid : null,
                                title: ev.title,
                                detail: ev.detail,
                              })),
                            };
                            downloadBlob(
                              JSON.stringify(payload, null, 2),
                              'application/json;charset=utf-8;',
                              'json'
                            );
                            setStatusMsg({
                              type: 'ok',
                              text: `${exportRows.length} entri log keamanan diekspor ke JSON.`,
                            });
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-emerald-500/20 text-[11px] text-slate-200 hover:text-emerald-200 border border-white/[0.08]"
                        >
                          <Download size={12} />
                          <span>Ekspor JSON</span>
                        </button>
                      </>
                    );
                  })()}

                  {((secSource === 'db' && dbSecEvents.length > 0) ||
                    (secSource === 'local' && secEvents.length > 0)) && (
                    <button
                      type="button"
                      disabled={clearingLogs}
                      onClick={async () => {
                        if (secSource === 'local') {
                          clearSecurityEvents();
                          return;
                        }
                        setClearingLogs(true);
                        try {
                          const deleted = await clearSecurityAuditLogsFromDb(
                            dbSecEvents.map(e => e.id)
                          );
                          setStatusMsg({
                            type: 'ok',
                            text: `${deleted} entri log keamanan database berhasil dibersihkan.`,
                          });
                        } catch (err) {
                          setStatusMsg({
                            type: 'err',
                            text: err instanceof Error ? err.message : 'Gagal menghapus log DB.',
                          });
                        } finally {
                          setClearingLogs(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-rose-500/20 text-[11px] text-slate-300 hover:text-rose-200 border border-white/[0.08] disabled:opacity-50"
                    >
                      {clearingLogs ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                      <span>{secSource === 'db' ? 'Bersihkan Batch DB' : 'Bersihkan Log Lokal'}</span>
                    </button>
                  )}
                </div>
              </div>

              {(() => {
                const activeList = secSource === 'db' ? dbSecEvents : secEvents;
                const filtered = activeList.filter(
                  e => secFilter === 'all' || e.severity === secFilter
                );
                if (filtered.length === 0) {
                  return (
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-6 text-center text-xs text-slate-400">
                      {secSource === 'db'
                        ? 'Belum ada catatan keamanan di database untuk filter ini. Setiap percobaan spam, XSS, SSRF, mode NUKE, freeze Web3, dan moderasi dari akun terverifikasi akan otomatis tersimpan di sini.'
                        : 'Belum ada catatan aktivitas keamanan lokal untuk filter ini.'}
                    </div>
                  );
                }
                return (
                  <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                    {filtered.map(ev => {
                      const actorUid = 'actorUid' in ev ? (ev as FirestoreSecurityAuditRecord).actorUid : '';
                      return (
                        <div
                          key={`${secSource}-${ev.id}`}
                          className={`rounded-lg border px-3 py-2.5 text-xs flex flex-wrap items-start justify-between gap-2 ${
                            ev.severity === 'critical'
                              ? 'border-rose-500/40 bg-rose-500/[0.08]'
                              : ev.severity === 'warn'
                              ? 'border-amber-400/35 bg-amber-400/[0.06]'
                              : 'border-white/[0.08] bg-[#0b0f17]'
                          }`}
                        >
                          <div className="space-y-0.5 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded uppercase ${
                                  ev.severity === 'critical'
                                    ? 'bg-rose-500/30 text-rose-100'
                                    : ev.severity === 'warn'
                                    ? 'bg-amber-400/25 text-amber-100'
                                    : 'bg-emerald-500/20 text-emerald-200'
                                }`}
                              >
                                {ev.type}
                              </span>
                              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-300">
                                {secSource === 'db' ? 'DB' : 'LOKAL'}
                              </span>
                              <span className="font-semibold text-white">{ev.title}</span>
                            </div>
                            <p className="text-[11px] text-slate-300 break-words">{ev.detail}</p>
                            {actorUid && (
                              <div className="text-[10px] font-mono text-slate-500">
                                Actor UID: {actorUid.slice(0, 12)}…
                              </div>
                            )}
                          </div>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                            {new Date(ev.ts).toLocaleString('id-ID', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          )}

          {activeTab === 'users' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Cari nama trader, UID, atau role..."
                    className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-sky-400/50"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  {(
                    [
                      ['all', 'Semua'],
                      ['verified', 'Centang Biru'],
                      ['creators', 'Creator / Influencer'],
                      ['muted', 'Di-Mute'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setFilterMode(id)}
                      className={`px-2.5 py-1 rounded-md border transition-colors ${
                        filterMode === id
                          ? 'bg-sky-500/20 border-sky-400/40 text-sky-300 font-semibold'
                          : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {profileList.length === 0 ? (
                <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-6 text-center text-xs text-slate-400">
                  Belum ada profil pengguna yang cocok dengan pencarian. Pengguna otomatis terdaftar begitu masuk &amp; mengirim pesan di Forum.
                </div>
              ) : (
                <div className="space-y-2">
                  {profileList.map(p => {
                    const isSelf = p.profileUid === currentUserUid;
                    const noteVal = noteDrafts[p.profileUid] ?? p.badgeNote;
                    const isBusy = busyUid === p.profileUid;

                    return (
                      <div
                        key={p.profileUid}
                        className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <AuthorIdentity
                              name={p.displayName}
                              profile={p}
                              isOwnerSelf={isSelf}
                            />
                            {isSelf && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-300">
                                Akun Kamu
                              </span>
                            )}
                            {p.isMuted && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/35">
                                MUTED
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono flex flex-wrap gap-3">
                            <span>UID: {p.profileUid}</span>
                            <span>Rep: {p.reputation >= 0 ? `+${p.reputation}` : p.reputation}</span>
                            <span>{p.messagesCount} pesan</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleUpdateUser(p, { isVerifiedBadge: !p.isVerifiedBadge })
                            }
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                              p.isVerifiedBadge
                                ? 'bg-sky-500/20 border-sky-400/50 text-sky-300 hover:bg-sky-500/30'
                                : 'bg-white/[0.04] border-white/[0.1] text-slate-300 hover:text-white hover:bg-white/[0.08]'
                            }`}
                          >
                            <BadgeCheck size={13} className={p.isVerifiedBadge ? 'text-sky-400' : ''} />
                            <span>{p.isVerifiedBadge ? 'Centang Biru Aktif' : 'Beri Centang Biru'}</span>
                          </button>

                          <select
                            disabled={isBusy}
                            value={p.roleTitle}
                            onChange={e =>
                              void handleUpdateUser(p, {
                                roleTitle: e.target.value as ForumRoleTitle,
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.1] text-[11px] text-white focus:outline-none focus:border-amber-400/50"
                          >
                            {ROLE_OPTIONS.map(opt => (
                              <option key={opt.value} value={opt.value} className="bg-[#0b0f17]">
                                {opt.label}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              maxLength={48}
                              value={noteVal}
                              onChange={e =>
                                setNoteDrafts(prev => ({
                                  ...prev,
                                  [p.profileUid]: e.target.value,
                                }))
                              }
                              placeholder="Label (mis. Influencer BTC)"
                              className="w-36 px-2 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
                            />
                            {noteVal !== p.badgeNote && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleUpdateUser(p, { badgeNote: noteVal })}
                                title="Simpan label"
                                className="p-1.5 rounded-lg bg-emerald-400/20 border border-emerald-400/40 text-emerald-300 hover:bg-emerald-400/30"
                              >
                                <Check size={12} />
                              </button>
                            )}
                          </div>

                          {!isSelf && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleUpdateUser(p, { isMuted: !p.isMuted })}
                              title={p.isMuted ? 'Buka mute pengguna' : 'Mute pengguna ini'}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                                p.isMuted
                                  ? 'bg-rose-500/25 border-rose-500/50 text-rose-200 hover:bg-rose-500/35'
                                  : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-rose-300 hover:border-rose-500/35'
                              }`}
                            >
                              {p.isMuted ? <UserCheck size={12} /> : <VolumeX size={12} />}
                              <span>{p.isMuted ? 'Unmute' : 'Mute'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {activeTab === 'moderation' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[240px]">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={msgSearch}
                    onChange={e => setMsgSearch(e.target.value)}
                    placeholder="Cari isi chat, pengirim, channel, atau koin..."
                    className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-violet-400/50"
                  />
                  {msgSearch && (
                    <button
                      type="button"
                      onClick={() => setMsgSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                <span className="text-[11px] text-slate-400">
                  Menampilkan {filteredMessages.length} pesan terbaru lintas channel
                </span>
              </div>

              {filteredMessages.length === 0 ? (
                <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-6 text-center text-xs text-slate-400">
                  Tidak ada pesan forum yang cocok dengan filter saat ini.
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredMessages.map(msg => {
                    const prof = profiles[msg.authorUid];
                    const isBusy = busyMsgId === msg.messageId;
                    return (
                      <div
                        key={msg.messageId}
                        className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-300">
                              #{msg.channelId}
                            </span>
                            <AuthorIdentity
                              name={msg.authorName}
                              profile={prof}
                              isAiBot={msg.isAiBot}
                              isOwnerSelf={msg.authorUid === currentUserUid}
                            />
                            {msg.isPinned && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-400/35">
                                PINNED
                              </span>
                            )}
                            <span className="text-[10px] text-slate-500 font-mono">
                              {new Date(msg.createdAtMs).toLocaleTimeString('en-GB', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <p className="text-xs text-slate-200 whitespace-pre-wrap break-words line-clamp-3">
                            {msg.content}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handlePinMsg(msg)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border transition-colors ${
                              msg.isPinned
                                ? 'bg-sky-500/20 border-sky-400/45 text-sky-300'
                                : 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:text-white'
                            }`}
                          >
                            <Pin size={12} />
                            <span>{msg.isPinned ? 'Unpin' : 'Pin'}</span>
                          </button>

                          {!msg.isAiBot && prof && msg.authorUid !== currentUserUid && (
                            <button
                              type="button"
                              disabled={busyUid === prof.profileUid}
                              onClick={() => void handleUpdateUser(prof, { isMuted: !prof.isMuted })}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border transition-colors ${
                                prof.isMuted
                                  ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-300'
                                  : 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:text-amber-300'
                              }`}
                            >
                              <VolumeX size={12} />
                              <span>{prof.isMuted ? 'Unmute' : 'Mute'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteMsg(msg)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-200 transition-colors"
                          >
                            {isBusy ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                            <span>Hapus</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'website' && (
            <form onSubmit={e => void handleSaveAllGlobalSettings(e)} className="space-y-4">
              {/* Announcement Banner Control */}
              <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Megaphone size={15} className="text-[#F5C451]" />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Pengumuman Global Website
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Tampilkan banner informasi resmi dari Owner/DEV di bagian atas seluruh halaman website.
                      </div>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs">
                    <input
                      type="checkbox"
                      checked={announcementEnabled}
                      onChange={e => setAnnouncementEnabled(e.target.checked)}
                      className="accent-amber-400 w-4 h-4"
                    />
                    <span className={announcementEnabled ? 'text-[#F5C451] font-semibold' : 'text-slate-400'}>
                      {announcementEnabled ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </label>
                </div>

                <div className="grid sm:grid-cols-[1fr_140px] gap-2.5">
                  <input
                    type="text"
                    maxLength={240}
                    value={announcementText}
                    onChange={e => setAnnouncementText(e.target.value)}
                    placeholder="Contoh: Selamat datang di HyperScope! Pantau sinyal PyTorch & diskusi real-time di Forum."
                    className="w-full px-3 py-2 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400/50"
                  />
                  <select
                    value={featuredCoin}
                    onChange={e => setFeaturedCoin(e.target.value)}
                    className="px-2.5 py-2 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-white"
                  >
                    {coinOptions.map(c => (
                      <option key={c} value={c} className="bg-[#0b0f17]">
                        Sorotan: {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Forum & Chat Governance Switches */}
              <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-3.5 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Lock size={14} className="text-sky-400" />
                  <span>Kontrol Keamanan &amp; Operasional Forum Chat</span>
                </div>

                <div className="grid sm:grid-cols-3 gap-2.5 text-xs">
                  <label className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-3 flex items-start justify-between gap-2 cursor-pointer">
                    <div>
                      <div className="font-semibold text-white">Pembuatan Room Baru</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Izinkan user terverifikasi membuat room koin baru.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={allowPublicRooms}
                      onChange={e => setAllowPublicRooms(e.target.checked)}
                      className="accent-emerald-400 w-4 h-4 mt-0.5"
                    />
                  </label>

                  <label className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-3 flex items-start justify-between gap-2 cursor-pointer">
                    <div>
                      <div className="font-semibold text-white">Mode Baca-Saja (Lock Chat)</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Kunci chat sementara untuk maintenance (hanya DEV tetap bisa kirim pesan).
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={chatReadOnly}
                      onChange={e => setChatReadOnly(e.target.checked)}
                      className="accent-rose-400 w-4 h-4 mt-0.5"
                    />
                  </label>

                  <label className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-3 flex items-start justify-between gap-2 cursor-pointer">
                    <div>
                      <div className="font-semibold text-white">Auto-Aktif @HyperAI</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Sertakan asisten AI PyTorch otomatis pada room diskusi.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={aiBotDefaultActive}
                      onChange={e => setAiBotDefaultActive(e.target.checked)}
                      className="accent-emerald-400 w-4 h-4 mt-0.5"
                    />
                  </label>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingGlobal}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-amber-400/20 hover:bg-amber-400/30 text-[#F5C451] border border-amber-400/50 transition-colors"
                >
                  {savingGlobal ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  <span>Simpan Kontrol Website</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
