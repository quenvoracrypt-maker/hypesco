import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Activity, AlertOctagon, ArrowUpRight, Bell, BookOpen, Bot, CandlestickChart, Crown, Database, Flame, Loader2, Lock, Megaphone, MessageSquare, Power, ShieldAlert, ShieldCheck, TrendingDown, TrendingUp, Wallet, Waves, X } from 'lucide-react';
import {
  connectHyperliquidWS,
  detectRecentOnChainListings,
  fmtPx,
  getWhaleConcentrationSummary,
  syncHyperliquidMirror,
  tradeUrl,
  type Market,
  type PerpDex,
} from './api';
import {
  ALERTS_STORAGE_KEY,
  ALERT_SOUND_KEY,
  computeLiveMarketAiScore,
  loadScanScoresSnapshot,
  playAlertChime,
  STARRED_STORAGE_KEY,
  TRIGGERED_ALERTS_KEY,
  type AlertRule,
  type ScanScoreMap,
  type TriggeredAlertEvent,
} from './alertsStore';
import { useLocal, usePoll } from './hooks';
import { MarketWatchDock } from './components/MarketWatchDock';
import { MarketTerminal } from './components/MarketTerminal';
import { LiveAlertBanner } from './components/LiveAlertBanner';
import { MarketSentimentGauge } from './components/MarketSentimentGauge';
import { AudioBriefingPlayer } from './components/AudioBriefingPlayer';
import { auth, signInWithGoogle, signOutFirebase } from './firebase';
import {
  DEFAULT_APP_SETTINGS,
  isOwnerDevUser,
  subscribeGlobalAppSettings,
  triggerEmergencyNuke,
  type GlobalAppSettingsRecord,
} from './forumChat';
import {
  setGlobalRuntimeSecurityLock,
  setSecurityEventRemoteSink,
} from './securityGuard';
import { writeSecurityAuditLogToDb } from './securityAuditStore';
import { deleteAlertRuleFromCloud, upsertAlertRuleToCloud } from './userCloudSync';

const DexScanner = lazy(() =>
  import('./components/DexScanner').then(m => ({ default: m.DexScanner }))
);
const FundingAnalytics = lazy(() =>
  import('./components/FundingAnalytics').then(m => ({ default: m.FundingAnalytics }))
);
const WalletTracker = lazy(() =>
  import('./components/WhaleWallet').then(m => ({ default: m.WalletTracker }))
);
const WhaleRadar = lazy(() =>
  import('./components/WhaleWallet').then(m => ({ default: m.WhaleRadar }))
);
const WhaleAlerts = lazy(() =>
  import('./components/WhaleAlerts').then(m => ({ default: m.WhaleAlerts }))
);
const WhaleCopySignals = lazy(() =>
  import('./components/WhaleCopySignals').then(m => ({ default: m.WhaleCopySignals }))
);
const ChainProofModal = lazy(() =>
  import('./components/ChainProofModal').then(m => ({ default: m.ChainProofModal }))
);
const AiQuantIntegrationTab = lazy(() =>
  import('./components/AiQuantIntegrationTab').then(m => ({ default: m.AiQuantIntegrationTab }))
);
const CommunityAiForum = lazy(() =>
  import('./components/CommunityAiForum').then(m => ({ default: m.CommunityAiForum }))
);
const OwnerDevPanel = lazy(() =>
  import('./components/OwnerDevPanel').then(m => ({ default: m.OwnerDevPanel }))
);
const WatchlistAlertsDrawer = lazy(() =>
  import('./components/WatchlistAlertsDrawer').then(m => ({ default: m.WatchlistAlertsDrawer }))
);
const TradingGlossaryDrawer = lazy(() =>
  import('./components/TradingGlossaryDrawer').then(m => ({ default: m.TradingGlossaryDrawer }))
);
const HyperliquidDataHub = lazy(() =>
  import('./components/HyperliquidDataHub').then(m => ({ default: m.HyperliquidDataHub }))
);

function PanelLoader({ label = 'Memuat modul...' }: { label?: string }) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] px-4 py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
      <Loader2 size={14} className="animate-spin text-emerald-400" />
      <span>{label}</span>
    </div>
  );
}

type Tab = 'terminal' | 'scanner' | 'funding' | 'whales' | 'quant' | 'hub' | 'forum' | 'wallet';

const NAV_TABS: Array<{ id: Tab; label: string }> = [
  { id: 'terminal', label: 'Trading Terminal' },
  { id: 'scanner', label: 'All Perps' },
  { id: 'funding', label: 'Heatmap & Funding' },
  { id: 'whales', label: 'Whale Radar' },
  { id: 'quant', label: 'AI & Quant Signals' },
  { id: 'hub', label: 'Data Hub' },
  { id: 'forum', label: 'Forum & AI Chat' },
  { id: 'wallet', label: 'Wallet Tracker' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('terminal');
  const [uiMode, setUiMode] = useLocal<'beginner' | 'pro'>('hs_ui_mode_v1', 'beginner');
  const [selectedDex, setSelectedDex] = useState<string>('ALL');
  const [coin, setCoin] = useState<string>('BTC');
  const [walletAddr, setWalletAddr] = useState<string>('');
  const [chainModalOpen, setChainModalOpen] = useState(false);
  const [inspectedTxHash, setInspectedTxHash] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(auth.currentUser);
  const [appSettings, setAppSettings] = useState<GlobalAppSettingsRecord>(DEFAULT_APP_SETTINGS);
  const [devPanelOpen, setDevPanelOpen] = useState(false);
  const [nukeRestoreBusy, setNukeRestoreBusy] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  // Personal Watchlist & Automated Price/AI Alerts (stored locally for fast no-login use)
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [starred, setStarred] = useLocal<string[]>(STARRED_STORAGE_KEY, [
    'BTC',
    'ETH',
    'SOL',
    'HYPE',
    'xyz:XYZ100',
    'xyz:GOLD',
  ]);
  const [alertRules, setAlertRules] = useLocal<AlertRule[]>(ALERTS_STORAGE_KEY, []);
  const [alertHistory, setAlertHistory] = useLocal<TriggeredAlertEvent[]>(TRIGGERED_ALERTS_KEY, []);
  const [alertSoundEnabled, setAlertSoundEnabled] = useLocal<boolean>(ALERT_SOUND_KEY, true);
  const [activeToasts, setActiveToasts] = useState<TriggeredAlertEvent[]>([]);
  const [scanScores, setScanScores] = useState<ScanScoreMap>(() => loadScanScoresSnapshot());

  const toggleStar = useCallback(
    (targetCoin: string) => {
      setStarred(prev =>
        prev.includes(targetCoin) ? prev.filter(c => c !== targetCoin) : [...prev, targetCoin]
      );
    },
    [setStarred]
  );

  const handleAddAlertRule = useCallback(
    (draft: Omit<AlertRule, 'id' | 'createdAt' | 'active'>) => {
      const rule: AlertRule = {
        ...draft,
        id: `alr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        active: true,
        createdAt: Date.now(),
      };
      setAlertRules(prev => [rule, ...prev].slice(0, 60));
      if (auth.currentUser?.emailVerified) {
        void upsertAlertRuleToCloud(rule).catch(() => {});
      }
    },
    [setAlertRules]
  );

  const handleToggleAlertRule = useCallback(
    (id: string) => {
      setAlertRules(prev => {
        const next = prev.map(r => (r.id === id ? { ...r, active: !r.active } : r));
        if (auth.currentUser?.emailVerified) {
          const updated = next.find(r => r.id === id);
          if (updated) void upsertAlertRuleToCloud(updated).catch(() => {});
        }
        return next;
      });
    },
    [setAlertRules]
  );

  const handleDeleteAlertRule = useCallback(
    (id: string) => {
      setAlertRules(prev => prev.filter(r => r.id !== id));
      if (auth.currentUser?.emailVerified) {
        void deleteAlertRuleFromCloud(id).catch(() => {});
      }
    },
    [setAlertRules]
  );

  const unreadAlertsCount = useMemo(
    () => alertHistory.filter(h => !h.read).length,
    [alertHistory]
  );

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, u => setAuthUser(u));
    const unsubSettings = subscribeGlobalAppSettings(setAppSettings, () => {
      // ignore initial offline warnings
    });
    return () => {
      unsubAuth();
      unsubSettings();
    };
  }, []);

  const isOwnerDev = isOwnerDevUser(authUser);
  const isNukeLockedForVisitor = appSettings.siteNuked && !isOwnerDev;
  const isCurrentTabLocked = !isOwnerDev && appSettings.disabledTabs.includes(tab);

  useEffect(() => {
    setGlobalRuntimeSecurityLock({
      siteNuked: appSettings.siteNuked,
      freezeWeb3Execution: appSettings.freezeWeb3Execution,
      isOwnerDev,
    });
  }, [appSettings.siteNuked, appSettings.freezeWeb3Execution, isOwnerDev]);

  useEffect(() => {
    if (authUser?.emailVerified) {
      setSecurityEventRemoteSink(ev => {
        void writeSecurityAuditLogToDb(ev);
      });
    } else {
      setSecurityEventRemoteSink(null);
    }
    return () => setSecurityEventRemoteSink(null);
  }, [authUser?.uid, authUser?.emailVerified]);

  const openTxProof = (hash: string) => {
    setInspectedTxHash(hash);
    setChainModalOpen(true);
  };

  // 1:1 Live Hyperliquid Mirror (all active Core + HIP-3 DEXs synced every 10s)
  const {
    data: mirrorData,
    loading: marketsLoading,
    error: marketsError,
  } = usePoll(syncHyperliquidMirror, 10000, []);

  const activeDexs: PerpDex[] = useMemo(
    () => mirrorData?.dexs || [{ name: '', fullName: 'Core Perps', deployer: null, assetCount: 0 }],
    [mirrorData]
  );

  const rawMarkets = mirrorData?.markets || [];
  const activeDexKey = activeDexs.map(d => d.name).join(',');

  // Real-Time New Perp Listing Detector (persisted 7-day gold NEW markers + live discovery)
  const [newListings, setNewListings] = useLocal<Record<string, number>>('hs_new_perps_v2', {});
  const [justListedQueue, setJustListedQueue] = useState<Market[]>([]);
  const probedInitialRef = useRef(false);

  useEffect(() => {
    if (!rawMarkets.length) return;
    const now = Date.now();
    const SEVEN_DAYS = 7 * 86400 * 1000;

    let knownList: string[] | null = null;
    try {
      const rawKnown = localStorage.getItem('hs_known_perps_v2');
      if (rawKnown) knownList = JSON.parse(rawKnown);
    } catch {
      knownList = null;
    }

    if (!knownList || knownList.length === 0) {
      // First load: baseline all currently mirrored coins + probe recent on-chain listings (<7d)
      const allCoins = rawMarkets.map(m => m.coin);
      try {
        localStorage.setItem('hs_known_perps_v2', JSON.stringify(allCoins));
      } catch {
        // ignore quota
      }
      if (!probedInitialRef.current) {
        probedInitialRef.current = true;
        detectRecentOnChainListings(rawMarkets, 7).then(recentCoins => {
          if (!recentCoins.length) return;
          const ts = Date.now();
          setNewListings(prev => {
            const next: Record<string, number> = {};
            for (const [k, v] of Object.entries(prev)) {
              if (ts - v < SEVEN_DAYS) next[k] = v;
            }
            for (const c of recentCoins) {
              if (!next[c]) next[c] = ts;
            }
            return next;
          });
        });
      }
      return;
    }

    const knownSet = new Set(knownList);
    const brandNew = rawMarkets.filter(m => !knownSet.has(m.coin));
    if (brandNew.length > 0) {
      const updatedKnown = [...knownList, ...brandNew.map(m => m.coin)];
      try {
        localStorage.setItem('hs_known_perps_v2', JSON.stringify(updatedKnown));
      } catch {
        // ignore quota
      }
      setNewListings(prev => {
        const next: Record<string, number> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (now - v < SEVEN_DAYS) next[k] = v;
        }
        for (const m of brandNew) {
          next[m.coin] = now;
        }
        return next;
      });
      setJustListedQueue(brandNew);
    }
  }, [rawMarkets, setNewListings]);

  // Real-time allMids WebSocket stream across Core + all active HIP-3 Perp DEXes
  const [liveMids, setLiveMids] = useState<Record<string, number>>({});
  const [midsWsStatus, setMidsWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const pendingMidsRef = useRef<Record<string, number>>({});

  const activeDexsRef = useRef<PerpDex[]>(activeDexs);
  activeDexsRef.current = activeDexs;

  useEffect(() => {
    const subs = activeDexsRef.current.map(d =>
      d.name ? { type: 'allMids', dex: d.name } : { type: 'allMids' }
    );
    if (!subs.length) return;

    const disconnect = connectHyperliquidWS(
      subs,
      (channel, data) => {
        if (channel === 'allMids' && data?.mids && typeof data.mids === 'object') {
          const batch = data.mids as Record<string, string>;
          for (const [k, v] of Object.entries(batch)) {
            if (k.startsWith('@') || k.startsWith('#')) continue;
            const px = +v;
            if (px > 0) pendingMidsRef.current[k] = px;
          }
        }
      },
      setMidsWsStatus
    );

    const flushId = window.setInterval(() => {
      const pending = pendingMidsRef.current;
      if (Object.keys(pending).length > 0) {
        pendingMidsRef.current = {};
        setLiveMids(prev => ({ ...prev, ...pending }));
      }
    }, 300);

    return () => {
      clearInterval(flushId);
      disconnect();
    };
  }, [activeDexKey]);

  // Merge live WebSocket mid prices + gold NEW listing flag
  const markets: Market[] = useMemo(() => {
    const now = Date.now();
    const SEVEN_DAYS = 7 * 86400 * 1000;
    return rawMarkets.map(m => {
      const listedAt = newListings[m.coin];
      const isNew = Boolean(listedAt && now - listedAt < SEVEN_DAYS);
      const livePx = liveMids[m.coin];
      if (!livePx || livePx <= 0) {
        return isNew ? { ...m, isNew } : m;
      }
      const chg = m.prevPx > 0 ? ((livePx - m.prevPx) / m.prevPx) * 100 : m.chg;
      const premium = m.oraclePx > 0 ? ((livePx - m.oraclePx) / m.oraclePx) * 100 : m.premium;
      return {
        ...m,
        px: livePx,
        midPx: livePx,
        chg,
        premium,
        isNew,
      };
    });
  }, [rawMarkets, liveMids, newListings]);

  const coreXyzCount = useMemo(
    () => markets.filter(m => m.dex === '' || m.dex === 'xyz').length,
    [markets]
  );

  // Live Alert Evaluator: watches WebSocket markets & cached AI scanner scores
  const alertRulesRef = useRef(alertRules);
  alertRulesRef.current = alertRules;
  const soundEnabledRef = useRef(alertSoundEnabled);
  soundEnabledRef.current = alertSoundEnabled;

  useEffect(() => {
    if (alertsDrawerOpen) {
      setScanScores(loadScanScoresSnapshot());
    }
  }, [alertsDrawerOpen]);

  useEffect(() => {
    if (!markets.length || !alertRulesRef.current.some(r => r.active)) return;
    const now = Date.now();
    const cachedScores = loadScanScoresSnapshot();
    const marketByCoin = new Map<string, Market>();
    for (const m of markets) marketByCoin.set(m.coin, m);

    const COOLDOWN_MS = 10 * 60 * 1000;
    const firedEvents: TriggeredAlertEvent[] = [];
    const updatedRules = alertRulesRef.current.map(rule => {
      if (!rule.active) return rule;
      if (rule.lastTriggeredAt && now - rule.lastTriggeredAt < COOLDOWN_MS) {
        return rule;
      }
      const m = marketByCoin.get(rule.coin);
      if (!m || m.px <= 0) return rule;

      let hit = false;
      let actualValue = m.px;
      let tone: TriggeredAlertEvent['tone'] = 'neutral';
      let message = '';

      if (rule.type === 'PRICE_ABOVE' && m.px >= rule.target) {
        hit = true;
        actualValue = m.px;
        tone = 'up';
        message = `${rule.coin} menembus naik $${fmtPx(m.px)} (target ≥ $${fmtPx(rule.target)})${rule.note ? ` · ${rule.note}` : ''}`;
      } else if (rule.type === 'PRICE_BELOW' && m.px <= rule.target) {
        hit = true;
        actualValue = m.px;
        tone = 'down';
        message = `${rule.coin} turun ke $${fmtPx(m.px)} (target ≤ $${fmtPx(rule.target)})${rule.note ? ` · ${rule.note}` : ''}`;
      } else if (rule.type === 'CHG_PCT_ABS' && Math.abs(m.chg) >= rule.target) {
        hit = true;
        actualValue = m.chg;
        tone = m.chg >= 0 ? 'up' : 'down';
        message = `${rule.coin} bergerak tajam ${m.chg >= 0 ? '+' : ''}${m.chg.toFixed(2)}% dalam 24j (batas ±${rule.target}%)${rule.note ? ` · ${rule.note}` : ''}`;
      } else if (rule.type === 'AI_SCORE_ABOVE' || rule.type === 'AI_SCORE_BELOW') {
        const ai = computeLiveMarketAiScore(m, cachedScores);
        if (rule.type === 'AI_SCORE_ABOVE' && ai.score >= rule.target) {
          hit = true;
          actualValue = ai.score;
          tone = 'up';
          message = `Skor AI ${rule.coin} mencapai ${ai.score}/100 (target ≥ ${rule.target}, ${ai.source === 'SCANNER' ? 'Scanner' : 'Live'})${rule.note ? ` · ${rule.note}` : ''}`;
        } else if (rule.type === 'AI_SCORE_BELOW' && ai.score <= rule.target) {
          hit = true;
          actualValue = ai.score;
          tone = 'down';
          message = `Skor AI ${rule.coin} turun ke ${ai.score}/100 (target ≤ ${rule.target}, ${ai.source === 'SCANNER' ? 'Scanner' : 'Live'})${rule.note ? ` · ${rule.note}` : ''}`;
        }
      }

      if (!hit) return rule;
      firedEvents.push({
        id: `hit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ruleId: rule.id,
        coin: rule.coin,
        type: rule.type,
        target: rule.target,
        actualValue,
        tone,
        message,
        ts: now,
        read: false,
      });
      return {
        ...rule,
        lastTriggeredAt: now,
        active: rule.repeat ? true : false,
      };
    });

    if (firedEvents.length > 0) {
      setAlertRules(updatedRules);
      setAlertHistory(prev => [...firedEvents, ...prev].slice(0, 60));
      setActiveToasts(prev => [...firedEvents, ...prev].slice(0, 4));
      if (soundEnabledRef.current) {
        playAlertChime(firedEvents[0].tone);
      }
    }
  }, [markets, setAlertRules, setAlertHistory]);

  const activeMarket = useMemo(
    () => markets.find(m => m.coin === coin),
    [markets, coin]
  );

  // Live on-chain Whale Concentration & Positioning (shared by Gemini Audio Briefing & AI Executive Summary)
  const [whaleRefreshNonce, setWhaleRefreshNonce] = useState(0);
  const {
    data: whaleSummary,
    loading: whaleLoading,
  } = usePoll(
    () => getWhaleConcentrationSummary(activeDexs, whaleRefreshNonce > 0),
    90000,
    [activeDexKey, whaleRefreshNonce]
  );

  const inspectWallet = (addr: string) => {
    setWalletAddr(addr);
    setTab('wallet');
  };

  const coinOptions = useMemo(() => {
    const top = markets.slice(0, 60).map(m => m.coin);
    return Array.from(new Set(['BTC', 'ETH', 'SOL', 'HYPE', ...top]));
  }, [markets]);

  const handleQuickRestoreWebsite = async () => {
    setNukeRestoreBusy(true);
    try {
      await triggerEmergencyNuke(false, appSettings.nukeReason, appSettings);
    } finally {
      setNukeRestoreBusy(false);
    }
  };

  const handleDevLoginFromLock = async () => {
    setAuthBusy(true);
    try {
      if (authUser && !isOwnerDev) {
        await signOutFirebase();
      }
      await signInWithGoogle();
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignIn = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signInWithGoogle();
    } finally {
      setAuthBusy(false);
    }
  }, []);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="border-b border-white/[0.08] bg-[#07090d]/95 sticky top-0 z-30 backdrop-blur-sm">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-4 lg:px-6 h-14 flex items-center justify-between gap-2 sm:gap-6">
          <a
            href="#terminal"
            onClick={e => {
              e.preventDefault();
              setTab('terminal');
            }}
            className="text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Hyper<span className="text-emerald-400">Scope</span>
          </a>

          <nav className="hidden md:flex items-center gap-5 lg:gap-6 overflow-x-auto">
            {NAV_TABS.map(item => {
              const lockedByDev = appSettings.disabledTabs.includes(item.id);
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    tab === item.id
                      ? 'border-emerald-400 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>{item.label}</span>
                  {lockedByDev && (
                    <span title="Sedang dalam perbaikan Developer" className="inline-flex items-center">
                      <Lock size={11} className="text-rose-400" />
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {/* Persistent Beginner / Pro Mode Toggle */}
            <div
              className="inline-flex p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.09] text-[11px]"
              role="group"
              aria-label="Mode Tampilan"
            >
              <button
                type="button"
                onClick={() => setUiMode('beginner')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap ${
                  uiMode === 'beginner'
                    ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/35'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                Pemula
              </button>
              <button
                type="button"
                onClick={() => setUiMode('pro')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap ${
                  uiMode === 'pro'
                    ? 'bg-[#2962ff]/25 text-[#8cb4ff] border border-[#2962ff]/45'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                Pro
              </button>
            </div>
            <button
              type="button"
              onClick={() => setGlossaryOpen(true)}
              title="Kamus Istilah Trading & AI"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold bg-white/[0.04] hover:bg-sky-500/15 text-slate-200 hover:text-sky-200 border border-white/[0.09] hover:border-sky-400/40 transition-colors whitespace-nowrap shrink-0"
            >
              <BookOpen size={13} />
              <span className="hidden lg:inline">Kamus</span>
            </button>
            <button
              type="button"
              onClick={() => setAlertsDrawerOpen(true)}
              title="Watchlist & Alert Otomatis"
              className="relative inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold bg-white/[0.04] hover:bg-amber-400/15 text-slate-200 hover:text-amber-200 border border-white/[0.09] hover:border-amber-400/40 transition-colors whitespace-nowrap shrink-0"
            >
              <Bell size={13} className={unreadAlertsCount > 0 ? 'text-amber-300' : ''} />
              <span className="hidden sm:inline">Alert</span>
              {unreadAlertsCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center border border-[#07090d]">
                  {unreadAlertsCount > 9 ? '9+' : unreadAlertsCount}
                </span>
              )}
            </button>
            {isOwnerDev && (
              <button
                type="button"
                onClick={() => setDevPanelOpen(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap shrink-0 ${
                  appSettings.siteNuked
                    ? 'bg-rose-500/25 hover:bg-rose-500/35 text-rose-200 border-rose-400/60'
                    : 'bg-amber-400/15 hover:bg-amber-400/25 text-[#F5C451] border-amber-400/45'
                }`}
              >
                <Crown size={13} />
                <span className="hidden sm:inline">{appSettings.siteNuked ? 'DEV Panel (NUKE)' : 'DEV Panel'}</span>
              </button>
            )}
            <a
              href={tradeUrl(coin)}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-400/25 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Trade {coin}</span>
              <ArrowUpRight size={13} />
            </a>
          </div>
        </div>
      </header>

      {/* Security Status Panel when NUKE is active (Visitors: Read-Only Mode, DB Writes Locked, Web3 Frozen) */}
      {isNukeLockedForVisitor && (
        <div className="border-b border-rose-500/45 bg-rose-500/[0.12]">
          <div className="max-w-[1440px] mx-auto px-4 lg:px-6 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-rose-100">
                <ShieldAlert size={15} className="text-rose-300 shrink-0" />
                <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/30 text-rose-100 border border-rose-400/60 shrink-0">
                  MODE DARURAT NUKE · READ-ONLY
                </span>
                <span className="font-semibold">
                  {appSettings.nukeReason ||
                    'Pengamanan darurat aktif: penulisan database dikunci & transaksi Web3 dibekukan sementara.'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-rose-100/90">
                <span className="inline-flex items-center gap-1">
                  <Lock size={11} className="text-rose-300" />
                  Tulis Database: <strong>DIKUNCI</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  <AlertOctagon size={11} className="text-amber-300" />
                  Eksekusi Web3: <strong>DIBEKUKAN</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck size={11} className="text-emerald-300" />
                  Monitoring Harga Live: <strong>TETAP AMAN</strong>
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleDevLoginFromLock()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-400/15 hover:bg-amber-400/25 text-[#F5C451] border border-amber-400/45 transition-colors whitespace-nowrap"
              >
                {authBusy ? <Loader2 size={12} className="animate-spin" /> : <Crown size={12} />}
                <span>{authUser ? 'Ganti Akun DEV' : 'Akses Developer'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner / DEV Emergency NUKE Status Bar */}
      {isOwnerDev && appSettings.siteNuked && (
        <div className="border-b border-rose-500/50 bg-rose-500/15">
          <div className="max-w-[1440px] mx-auto px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-rose-100 min-w-0">
              <AlertOctagon size={15} className="text-rose-300 shrink-0" />
              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/30 text-rose-100 border border-rose-400/60 shrink-0">
                MODE NUKE AKTIF
              </span>
              <span className="truncate">
                Penulisan DB dikunci &amp; eksekusi Web3 dibekukan untuk publik — pantauan pasar tetap read-only.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setDevPanelOpen(true)}
                className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-semibold"
              >
                Buka Panel DEV
              </button>
              <button
                type="button"
                disabled={nukeRestoreBusy}
                onClick={() => void handleQuickRestoreWebsite()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-100 border border-emerald-400/50 font-bold"
              >
                {nukeRestoreBusy ? <Loader2 size={12} className="animate-spin" /> : <Power size={12} />}
                <span>Pulihkan Website</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner / DEV Global Site Announcement Banner */}
      {appSettings.announcementEnabled && appSettings.announcementText && (
        <div className="border-b border-amber-400/30 bg-amber-400/[0.07]">
          <div className="max-w-[1440px] mx-auto px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-amber-100 min-w-0">
              <Megaphone size={13} className="text-[#F5C451] shrink-0" />
              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-400/20 text-[#F5C451] border border-amber-400/45 shrink-0">
                INFO DEV
              </span>
              <span className="truncate">{appSettings.announcementText}</span>
            </div>
            {appSettings.featuredCoin && (
              <button
                type="button"
                onClick={() => {
                  setCoin(appSettings.featuredCoin);
                  setTab('terminal');
                }}
                className="text-[11px] font-semibold text-[#F5C451] hover:underline whitespace-nowrap shrink-0"
              >
                Sorotan {appSettings.featuredCoin}-PERP →
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 lg:px-6 py-4 space-y-4">
        <MarketSentimentGauge
          markets={markets}
          activeMarket={activeMarket}
          selectedCoin={coin}
          wsStatus={midsWsStatus}
        />

        <AudioBriefingPlayer
          markets={markets}
          whaleSummary={whaleSummary}
          whaleLoading={whaleLoading}
          onRefreshWhales={() => setWhaleRefreshNonce(n => n + 1)}
          activeCoin={coin}
          activeMarket={activeMarket}
        />

        {isCurrentTabLocked ? (
          <div className="rounded-xl border border-amber-400/35 bg-[#0b0f17] p-8 text-center space-y-3">
            <div className="w-11 h-11 mx-auto rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center text-[#F5C451]">
              <Lock size={20} />
            </div>
            <h2 className="text-base font-bold text-white">
              Halaman Ini Sedang Dalam Perbaikan
            </h2>
            <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
              Developer mengunci fitur ini sementara untuk pemeliharaan dan peningkatan keamanan. Fitur lain seperti Trading Terminal tetap berjalan normal.
            </p>
            <button
              type="button"
              onClick={() => setTab('terminal')}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-400/20 text-emerald-200 border border-emerald-400/40 hover:bg-emerald-400/30"
            >
              Kembali ke Trading Terminal
            </button>
          </div>
        ) : (
          <>
            {tab === 'terminal' && (
              <div className="space-y-4 min-w-0">
                <LiveAlertBanner
                  markets={markets}
                  justListed={justListedQueue}
                  onPickCoin={setCoin}
                  onInspectWallet={inspectWallet}
                />
                <div className="grid xl:grid-cols-[248px_minmax(0,1fr)] gap-4 items-start min-w-0">
                  <MarketWatchDock
                    dexs={activeDexs}
                    selectedDex={selectedDex}
                    onSelectDex={setSelectedDex}
                    markets={markets}
                    selectedCoin={coin}
                    onPickCoin={setCoin}
                    wsStatus={midsWsStatus}
                    starred={starred}
                    onToggleStar={toggleStar}
                  />
                  <MarketTerminal
                    coin={coin}
                    market={activeMarket}
                    markets={markets}
                    dexs={activeDexs}
                    whaleSummary={whaleSummary}
                    whaleLoading={whaleLoading}
                    onPickCoin={setCoin}
                    onInspectWallet={inspectWallet}
                    onInspectTx={openTxProof}
                    uiMode={uiMode}
                    onSwitchUiMode={setUiMode}
                    freezeWeb3Execution={appSettings.freezeWeb3Execution || appSettings.siteNuked}
                  />
                </div>
              </div>
            )}

            {tab === 'scanner' && (
              <Suspense fallback={<PanelLoader label="Memuat daftar seluruh market..." />}>
                <DexScanner
                  dexs={activeDexs}
                  selectedDex={selectedDex}
                  onSelectDex={setSelectedDex}
                  markets={markets}
                  loading={marketsLoading}
                  error={marketsError}
                  selectedCoin={coin}
                  wsStatus={midsWsStatus}
                  onPickCoin={c => {
                    setCoin(c);
                    setTab('terminal');
                  }}
                />
              </Suspense>
            )}

            {tab === 'funding' && (
              <Suspense fallback={<PanelLoader label="Memuat Heatmap & Funding..." />}>
                <FundingAnalytics
                  coin={coin}
                  markets={markets}
                  dexs={activeDexs}
                  onPickCoin={setCoin}
                  onOpenTerminal={c => {
                    setCoin(c);
                    setTab('terminal');
                  }}
                />
              </Suspense>
            )}

            {tab === 'whales' && (
              <Suspense fallback={<PanelLoader label="Memuat Whale Radar & Signals..." />}>
                <div className="space-y-4">
                  <WhaleCopySignals
                    markets={markets}
                    dexs={activeDexs}
                    onInspectWallet={inspectWallet}
                    onPickCoin={c => {
                      setCoin(c);
                      setTab('terminal');
                    }}
                  />
                  <WhaleAlerts
                    markets={markets}
                    dexs={activeDexs}
                    onInspectWallet={inspectWallet}
                    onPickCoin={c => {
                      setCoin(c);
                      setTab('terminal');
                    }}
                    onInspectTx={openTxProof}
                  />
                  <WhaleRadar onInspect={inspectWallet} />
                </div>
              </Suspense>
            )}

            {tab === 'quant' && (
              <Suspense fallback={<PanelLoader label="Memuat Scanner AI & Backtest Quant..." />}>
                <AiQuantIntegrationTab
                  coin={coin}
                  markets={markets}
                  whaleSummary={whaleSummary}
                  onPickCoin={setCoin}
                  lang="id"
                  freezeWeb3Execution={appSettings.freezeWeb3Execution || appSettings.siteNuked}
                  uiMode={uiMode}
                  onSwitchUiMode={setUiMode}
                  userEmail={authUser?.email ?? null}
                  userUid={authUser?.uid ?? null}
                  userVerified={Boolean(authUser?.emailVerified)}
                  starred={starred}
                  alertRules={alertRules}
                  alertSoundEnabled={alertSoundEnabled}
                  onReplaceStarred={setStarred}
                  onReplaceAlertRules={setAlertRules}
                  onReplaceAlertSound={setAlertSoundEnabled}
                  onSignInGoogle={() => void handleGoogleSignIn()}
                  authBusy={authBusy}
                />
              </Suspense>
            )}

            {tab === 'hub' && (
              <Suspense fallback={<PanelLoader label="Memuat Hyperliquid Public Data Hub..." />}>
                <HyperliquidDataHub
                  coin={coin}
                  markets={markets}
                  onPickCoin={c => {
                    setCoin(c);
                    setTab('terminal');
                  }}
                  userEmail={authUser?.email ?? null}
                  userVerified={Boolean(authUser?.emailVerified)}
                  onSignInGoogle={() => void handleGoogleSignIn()}
                  authBusy={authBusy}
                />
              </Suspense>
            )}

            {tab === 'forum' && (
              <Suspense fallback={<PanelLoader label="Memuat Forum & Chat @HyperAI..." />}>
                <CommunityAiForum
                  coin={coin}
                  markets={markets}
                  dexs={activeDexs}
                  whaleSummary={whaleSummary}
                  onPickCoin={c => {
                    setCoin(c);
                    setTab('terminal');
                  }}
                  onInspectWallet={inspectWallet}
                  onOpenDevPanel={() => setDevPanelOpen(true)}
                />
              </Suspense>
            )}

            {tab === 'wallet' && (
              <Suspense fallback={<PanelLoader label="Memuat Wallet Tracker..." />}>
                <WalletTracker
                  addr={walletAddr}
                  setAddr={setWalletAddr}
                  dexs={activeDexs}
                  onPickCoin={c => {
                    setCoin(c);
                    setTab('terminal');
                  }}
                  onInspectTx={openTxProof}
                />
              </Suspense>
            )}
          </>
        )}
      </main>

      <footer className="border-t border-white/[0.06] py-4 pb-20 md:pb-4 px-4 lg:px-6">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            HyperScope · {markets.length} active Perps ({coreXyzCount} Core + XYZ) across {activeDexs.length} Hyperliquid DEX venues · 1:1 Mirror
          </span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => {
                setInspectedTxHash(null);
                setChainModalOpen(true);
              }}
              className="text-emerald-400 hover:text-emerald-300 transition-colors"
            >
              Verify L1 Chain &amp; Validators
            </button>
            <a
              href="https://app.hyperliquid.xyz/explorer"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-400 hover:text-emerald-300 transition-colors"
            >
              L1 Explorer ↗
            </a>
            <a
              href="https://app.hyperliquid.xyz/trade"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-400 hover:text-emerald-300 transition-colors"
            >
              app.hyperliquid.xyz/trade ↗
            </a>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navigasi Mobile"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-white/[0.1] bg-[#07090d]/95 backdrop-blur-md px-1 py-1.5"
      >
        <div className="grid grid-cols-8 gap-0.5">
          {(
            [
              { id: 'terminal', label: 'Chart', Icon: CandlestickChart },
              { id: 'scanner', label: 'Perps', Icon: Activity },
              { id: 'funding', label: 'Fund', Icon: Flame },
              { id: 'whales', label: 'Whale', Icon: Waves },
              { id: 'quant', label: 'AI', Icon: Bot },
              { id: 'hub', label: 'Hub', Icon: Database },
              { id: 'forum', label: 'Chat', Icon: MessageSquare },
              { id: 'wallet', label: 'Wallet', Icon: Wallet },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            const lockedByDev = appSettings.disabledTabs.includes(id);
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg text-[10px] font-medium transition-colors ${
                  active
                    ? 'bg-emerald-400/15 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon size={15} />
                <span className="leading-none">{label}</span>
                {lockedByDev && (
                  <Lock size={9} className="absolute top-1 right-1 text-rose-400" />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {chainModalOpen && (
        <Suspense fallback={null}>
          <ChainProofModal
            open={chainModalOpen}
            initialTxHash={inspectedTxHash}
            dexs={activeDexs}
            onClose={() => setChainModalOpen(false)}
            onInspectWallet={inspectWallet}
          />
        </Suspense>
      )}

      {isOwnerDev && devPanelOpen && (
        <Suspense fallback={null}>
          <OwnerDevPanel
            open={devPanelOpen}
            onClose={() => setDevPanelOpen(false)}
            appSettings={appSettings}
            coinOptions={coinOptions}
            currentUserUid={authUser?.uid}
            wsStatus={midsWsStatus}
          />
        </Suspense>
      )}

      {/* Floating In-App Alert Banner Stack */}
      {activeToasts.length > 0 && (
        <div className="fixed top-16 right-4 z-40 w-[min(360px,calc(100vw-2rem))] space-y-2">
          {activeToasts.map(toast => (
            <div
              key={toast.id}
              className={`rounded-xl border shadow-2xl p-3 text-xs backdrop-blur-md flex items-start justify-between gap-2.5 ${
                toast.tone === 'up'
                  ? 'bg-[#091512]/95 border-emerald-400/55 text-emerald-50'
                  : toast.tone === 'down'
                  ? 'bg-[#190c10]/95 border-rose-400/55 text-rose-50'
                  : 'bg-[#0b1220]/95 border-sky-400/55 text-sky-50'
              }`}
            >
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-bold">
                  {toast.tone === 'up' ? (
                    <TrendingUp size={13} className="text-emerald-400 shrink-0" />
                  ) : toast.tone === 'down' ? (
                    <TrendingDown size={13} className="text-rose-400 shrink-0" />
                  ) : (
                    <Bell size={13} className="text-sky-400 shrink-0" />
                  )}
                  <span>Alert Tercapai · {toast.coin}</span>
                </div>
                <p className="text-[11px] text-slate-200 leading-snug">{toast.message}</p>
                <div className="flex items-center gap-3 pt-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => {
                      setCoin(toast.coin);
                      setTab('terminal');
                      setActiveToasts(prev => prev.filter(t => t.id !== toast.id));
                    }}
                    className="font-semibold text-amber-300 hover:underline"
                  >
                    Buka Chart →
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAlertsDrawerOpen(true);
                      setActiveToasts(prev => prev.filter(t => t.id !== toast.id));
                    }}
                    className="text-slate-300 hover:text-white"
                  >
                    Kelola Alert
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveToasts(prev => prev.filter(t => t.id !== toast.id))}
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
                aria-label="Tutup notifikasi alert"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      {alertsDrawerOpen && (
        <Suspense fallback={null}>
          <WatchlistAlertsDrawer
            open={alertsDrawerOpen}
            onClose={() => setAlertsDrawerOpen(false)}
            markets={markets}
            activeCoin={coin}
            starred={starred}
            onToggleStar={toggleStar}
            rules={alertRules}
            onAddRule={handleAddAlertRule}
            onToggleRule={handleToggleAlertRule}
            onDeleteRule={handleDeleteAlertRule}
            history={alertHistory}
            onClearHistory={() => setAlertHistory([])}
            onMarkAllRead={() =>
              setAlertHistory(prev => prev.map(h => (h.read ? h : { ...h, read: true })))
            }
            soundEnabled={alertSoundEnabled}
            onToggleSound={() => setAlertSoundEnabled(v => !v)}
            scanScores={scanScores}
            onPickCoin={c => {
              setCoin(c);
              setTab('terminal');
            }}
          />
        </Suspense>
      )}

      {glossaryOpen && (
        <Suspense fallback={null}>
          <TradingGlossaryDrawer
            open={glossaryOpen}
            onClose={() => setGlossaryOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
