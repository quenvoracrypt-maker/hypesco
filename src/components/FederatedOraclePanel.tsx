import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  Check,
  CloudUpload,
  Code2,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import {
  getCandles,
  getFundingHistory,
  type Market,
  type WhaleConcentrationSummary,
} from '../api';
import {
  connectEvmWallet,
  EVM_CHAIN_PRESETS,
  PYTHON_WORKER_SOURCE,
  SOLIDITY_ORACLE_SOURCE,
  buildExportedWeightsJson,
  isValidEvmAddress,
  publishAiOracleTx,
  readAiOracleState,
  switchWalletChain,
  txExplorerUrl,
  type OnChainOracleState,
  type OracleConsensusReceipt,
} from '../blockchainOracle';
import {
  contributeFederatedModelUpdate,
  publishOracleDeploymentRecord,
  sanitizeModelId,
  subscribeOracleDeployments,
  subscribePublicGlobalModels,
  subscribeRecentFederatedUpdates,
  weightsFromGlobalModel,
  type FederatedUpdateRecord,
  type GlobalAiModelRecord,
  type OracleDeploymentRecord,
} from '../federatedAi';
import { auth, signInWithGoogle, signOutFirebase } from '../firebase';
import { useLocal } from '../hooks';
import {
  parseCandles,
  trainOnChainAiModel,
  type CustomAiWeights,
  type LocalAiSettings,
  type OnChainTrainedModel,
  type ParsedCandle,
} from '../indicators';

interface FederatedOraclePanelProps {
  coin: string;
  tf: string;
  lang: 'id' | 'en';
  candles: ParsedCandle[];
  market?: Market;
  whaleSummary: WhaleConcentrationSummary | null;
  weights: CustomAiWeights;
  onChangeWeights: (next: CustomAiWeights) => void;
  localSettings: LocalAiSettings;
  trainedModels: Record<string, OnChainTrainedModel>;
  onSaveTrainedModel: (model: OnChainTrainedModel) => void;
  liveBullishScore: number;
  liveActionSide: 'LONG' | 'SHORT' | null;
  onAddReceipt?: (receipt: OracleConsensusReceipt) => void;
}

type PanelTab = 'federated' | 'oracle' | 'code';
type CodeTab = 'solidity' | 'python' | 'weights';

const LAST_AUTO_CONTRIB_KEY = 'hs_fed_last_contrib_v1';
const AUTO_CONTRIB_INTERVAL_MS = 60 * 60 * 1000; // max 1 auto-contribution per coin:tf per hour

function formatTimeAgo(ms: number): string {
  const sec = Math.max(1, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

function deriveOracleStatusLabel(score: number, actionSide: 'LONG' | 'SHORT' | null): string {
  if (score >= 65 && actionSide === 'LONG') return 'BULLISH_DISETUJUI';
  if (score <= 35 && actionSide === 'SHORT') return 'BEARISH_SHORT';
  if (score >= 58) return 'BIAS_LONG';
  if (score <= 42) return 'BIAS_SHORT';
  return 'NETRAL_TUNGGU';
}

export function FederatedOraclePanel({
  coin,
  tf,
  lang,
  candles,
  market,
  whaleSummary,
  weights,
  onChangeWeights,
  localSettings,
  trainedModels,
  onSaveTrainedModel,
  liveBullishScore,
  liveActionSide,
  onAddReceipt,
}: FederatedOraclePanelProps) {
  const isId = lang === 'id';
  const [panelTab, setPanelTab] = useState<PanelTab>('federated');
  const [codeTab, setCodeTab] = useState<CodeTab>('solidity');

  // Firebase Auth & Crowd Federated AI state
  const [user, setUser] = useState<User | null>(() => auth.currentUser);
  const [authBusy, setAuthBusy] = useState(false);
  const [autoCrowdTrain, setAutoCrowdTrain] = useLocal<boolean>('hs_auto_fed_train_v1', true);
  const [globalModels, setGlobalModels] = useState<GlobalAiModelRecord[]>([]);
  const [recentUpdates, setRecentUpdates] = useState<FederatedUpdateRecord[]>([]);
  const [oracleDeployments, setOracleDeployments] = useState<OracleDeploymentRecord[]>([]);
  const [fedBusy, setFedBusy] = useState(false);
  const [fedNotice, setFedNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const autoAttemptRef = useRef<Set<string>>(new Set());

  // EVM Blockchain AIOracle state
  const [selectedChainId, setSelectedChainId] = useLocal<number>('hs_oracle_chain_id_v1', 80002);
  const [customRpcUrl, setCustomRpcUrl] = useLocal<string>('hs_oracle_custom_rpc_v1', '');
  const [contractAddress, setContractAddress] = useLocal<string>('hs_oracle_contract_v1', '');
  const [customStatusText, setCustomStatusText] = useState<string>('');
  const [walletAddr, setWalletAddr] = useState<string>('');
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [oracleState, setOracleState] = useState<OnChainOracleState | null>(null);
  const [oracleBusy, setOracleBusy] = useState<'read' | 'wallet' | 'tx' | null>(null);
  const [oracleNotice, setOracleNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
    txHash?: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const modelKey = `${coin}:${tf}`;
  const currentLocalModel = trainedModels[modelKey] || null;
  const activeModelId = sanitizeModelId(coin, tf);
  const activeGlobalModel = useMemo(
    () => globalModels.find(m => m.modelId === activeModelId) || null,
    [globalModels, activeModelId]
  );

  const activeChainPreset = useMemo(
    () => EVM_CHAIN_PRESETS.find(c => c.chainId === selectedChainId),
    [selectedChainId]
  );
  const effectiveRpcUrl =
    customRpcUrl.trim() || activeChainPreset?.rpcUrl || EVM_CHAIN_PRESETS[0].rpcUrl;

  const suggestedStatus = useMemo(
    () => deriveOracleStatusLabel(liveBullishScore, liveActionSide),
    [liveBullishScore, liveActionSide]
  );
  const effectiveStatusToSend = customStatusText.trim() || suggestedStatus;

  // Subscribe to Firebase Auth + public Firestore feeds
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, nextUser => {
      setUser(nextUser);
    });
    const unsubModels = subscribePublicGlobalModels(
      setGlobalModels,
      err => setFedNotice({ type: 'err', text: err.message })
    );
    const unsubUpdates = subscribeRecentFederatedUpdates(
      setRecentUpdates,
      err => setFedNotice({ type: 'err', text: err.message })
    );
    const unsubOracles = subscribeOracleDeployments(
      setOracleDeployments,
      err => setOracleNotice({ type: 'err', text: err.message })
    );
    return () => {
      unsubAuth();
      unsubModels();
      unsubUpdates();
      unsubOracles();
    };
  }, []);

  const trainAndBroadcastCurrentCoin = async (isAuto: boolean) => {
    if (!auth.currentUser || !auth.currentUser.emailVerified) {
      if (!isAuto) {
        setFedNotice({
          type: 'err',
          text: isId
            ? 'Masuk dengan akun Google terverifikasi terlebih dahulu agar kontribusi model tercatat aman di AI Global.'
            : 'Sign in with a verified Google account first to broadcast federated updates.',
        });
      }
      return;
    }

    if (!isAuto) setFedBusy(true);
    if (!isAuto) setFedNotice(null);

    try {
      let modelToShare = currentLocalModel;

      // Always train fresh if no local model yet, or if manual trigger
      if (!modelToShare || !isAuto) {
        const days = localSettings.trainingLookbackDays || 21;
        const [histCandlesRes, fundingHistRes] = await Promise.allSettled([
          getCandles(coin, tf, days),
          getFundingHistory(coin, days),
        ]);
        const fetchedCandles =
          histCandlesRes.status === 'fulfilled' && Array.isArray(histCandlesRes.value)
            ? parseCandles(histCandlesRes.value)
            : candles;
        const trainingCandles = fetchedCandles.length >= candles.length ? fetchedCandles : candles;
        const fundingHistory =
          fundingHistRes.status === 'fulfilled' && Array.isArray(fundingHistRes.value)
            ? fundingHistRes.value
            : [];

        const coinWhale = whaleSummary?.byCoin?.[coin];
        const whaleCoinSkewPct =
          coinWhale && coinWhale.totalUsd > 0
            ? ((coinWhale.longUsd - coinWhale.shortUsd) / coinWhale.totalUsd) * 100
            : null;

        const trained = trainOnChainAiModel({
          coin,
          tf,
          candles: trainingCandles,
          fundingHistory,
          market,
          whaleCoinSkewPct,
          horizonBars: localSettings.trainingHorizonBars || 8,
          epochs: 90,
          learningRate: 0.14,
          quantShortWindow: localSettings.quantShortWindow ?? 20,
          quantLongWindow: localSettings.quantLongWindow ?? 50,
        });

        if (!trained) {
          throw new Error(
            isId
              ? `Candle L1 untuk ${coin} (${tf}) belum cukup (min 100 bar) untuk training on-chain.`
              : `Not enough L1 candles on ${coin} (${tf}) yet (minimum ~100 bars).`
          );
        }
        onSaveTrainedModel(trained);
        modelToShare = trained;
      }

      const globalUpdated = await contributeFederatedModelUpdate(modelToShare);

      // Persist hourly throttle timestamp
      try {
        const rawMap = localStorage.getItem(LAST_AUTO_CONTRIB_KEY);
        const parsed = rawMap ? (JSON.parse(rawMap) as Record<string, number>) : {};
        parsed[modelKey] = Date.now();
        localStorage.setItem(LAST_AUTO_CONTRIB_KEY, JSON.stringify(parsed));
      } catch {
        // ignore storage quota
      }

      setFedNotice({
        type: 'ok',
        text: isAuto
          ? isId
            ? `Auto Crowd-Train: bobot L1 ${coin} (${tf}) ikut melatih AI Global (Ronde #${globalUpdated.totalRounds}, ${globalUpdated.totalSamples.toLocaleString()} sampel).`
            : `Auto Crowd-Train: contributed ${coin} (${tf}) L1 gradient to Global AI (Round #${globalUpdated.totalRounds}).`
          : isId
          ? `Sukses disebarluaskan! AI Global ${coin} (${tf}) kini di Ronde #${globalUpdated.totalRounds} · Avg Akurasi ${globalUpdated.avgValidationAccPct.toFixed(1)}%.`
          : `Broadcast complete! Global AI ${coin} (${tf}) updated to Round #${globalUpdated.totalRounds} (${globalUpdated.avgValidationAccPct.toFixed(1)}% Avg Acc).`,
      });
    } catch (err) {
      if (!isAuto) {
        setFedNotice({
          type: 'err',
          text: err instanceof Error ? err.message : 'Gagal menyebarkan pembaruan AI Global.',
        });
      }
    } finally {
      if (!isAuto) setFedBusy(false);
    }
  };

  // Automatic Background Crowd-Training when active user navigates coins/timeframes
  useEffect(() => {
    if (!autoCrowdTrain || !user || !user.emailVerified) return;
    if (candles.length < 100) return;

    const sessionKey = `${user.uid}:${modelKey}`;
    if (autoAttemptRef.current.has(sessionKey)) return;

    let lastTs = 0;
    try {
      const raw = localStorage.getItem(LAST_AUTO_CONTRIB_KEY);
      if (raw) {
        const map = JSON.parse(raw) as Record<string, number>;
        lastTs = Number(map[modelKey] || 0);
      }
    } catch {
      lastTs = 0;
    }

    if (Date.now() - lastTs < AUTO_CONTRIB_INTERVAL_MS) {
      autoAttemptRef.current.add(sessionKey);
      return;
    }

    autoAttemptRef.current.add(sessionKey);
    const timer = window.setTimeout(() => {
      void trainAndBroadcastCurrentCoin(true);
    }, 2200);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCrowdTrain, user?.uid, modelKey, candles.length]);

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setFedNotice(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setFedNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Login Google dibatalkan atau gagal.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleApplyGlobalWeights = (model: GlobalAiModelRecord) => {
    const nextW = weightsFromGlobalModel(model);
    onChangeWeights(nextW);
    setFedNotice({
      type: 'ok',
      text: isId
        ? `Bobot Global AI (${model.coin} ${model.tf} · Ronde #${model.totalRounds}) diterapkan ke mesin prediksi lokal Anda.`
        : `Applied Global AI consensus weights (${model.coin} ${model.tf} · Round #${model.totalRounds}).`,
    });
  };

  const handleReadOracle = async (overrideAddr?: string, overrideRpc?: string) => {
    const targetAddr = (overrideAddr ?? contractAddress).trim();
    const targetRpc = (overrideRpc ?? effectiveRpcUrl).trim();
    setOracleBusy('read');
    setOracleNotice(null);
    try {
      const state = await readAiOracleState(targetRpc, targetAddr);
      setOracleState(state);
      setOracleNotice({
        type: 'ok',
        text: isId
          ? `Terhubung ke blok #${state.blockNumber} (Chain ${state.chainId}). Skor on-chain saat ini: ${state.latestPrediction}/100 (${state.statusKeputusan || '—'}).`
          : `Read block #${state.blockNumber} (Chain ${state.chainId}). On-chain score: ${state.latestPrediction}/100 (${state.statusKeputusan || '—'}).`,
      });
    } catch (err) {
      setOracleNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal membaca smart contract AIOracle.',
      });
    } finally {
      setOracleBusy(null);
    }
  };

  const handleConnectWallet = async () => {
    setOracleBusy('wallet');
    setOracleNotice(null);
    try {
      const conn = await connectEvmWallet();
      setWalletAddr(conn.address);
      setWalletChainId(conn.chainId);
      setOracleNotice({
        type: 'ok',
        text: `Wallet terhubung: ${conn.address.slice(0, 6)}…${conn.address.slice(-4)} (Chain ID ${conn.chainId})`,
      });
    } catch (err) {
      setOracleNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghubungkan wallet Web3.',
      });
    } finally {
      setOracleBusy(null);
    }
  };

  const handleSwitchChain = async () => {
    if (!activeChainPreset) return;
    setOracleBusy('wallet');
    setOracleNotice(null);
    try {
      await switchWalletChain(activeChainPreset);
      const conn = await connectEvmWallet();
      setWalletAddr(conn.address);
      setWalletChainId(conn.chainId);
    } catch (err) {
      setOracleNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengganti jaringan di wallet.',
      });
    } finally {
      setOracleBusy(null);
    }
  };

  const handlePublishOnChain = async () => {
    setOracleBusy('tx');
    setOracleNotice(null);
    try {
      const res = await publishAiOracleTx({
        contractAddress,
        targetChainId: selectedChainId,
        score: liveBullishScore,
        statusText: effectiveStatusToSend,
        currencySymbol: activeChainPreset?.currencySymbol,
      });

      onAddReceipt?.({
        id: `tx-${res.txHash}`,
        source: 'onchain-tx',
        chainId: selectedChainId,
        contractAddress: contractAddress.trim(),
        txHash: res.txHash,
        blockNumber: res.blockNumber,
        timestampMs: res.timestampMs,
        coin,
        score: liveBullishScore,
        statusText: effectiveStatusToSend,
        operator: res.operator,
        gasUsed: res.gasUsed,
        gasPriceGwei: res.gasPriceGwei,
        txFeeNative: res.txFeeNative,
        currencySymbol: activeChainPreset?.currencySymbol || 'ETH',
        sigR: res.sigR,
        sigS: res.sigS,
        sigV: res.sigV,
      });

      // Refresh live contract state after tx confirms
      const refreshed = await readAiOracleState(effectiveRpcUrl, contractAddress).catch(() => null);
      if (refreshed) setOracleState(refreshed);

      // If signed in to Firebase, share deployment proof to public registry automatically
      if (auth.currentUser?.emailVerified) {
        await publishOracleDeploymentRecord({
          chainId: selectedChainId,
          networkName: activeChainPreset?.name || `Chain ${selectedChainId}`,
          contractAddress,
          operatorAddress: refreshed?.aiOperator || res.operator,
          coin,
          latestScore: liveBullishScore,
          latestStatus: effectiveStatusToSend,
          lastTxHash: res.txHash,
        }).catch(() => {});
      }

      setOracleNotice({
        type: 'ok',
        txHash: res.txHash,
        text: isId
          ? `Sukses tercatat di blok #${res.blockNumber}! Skor ${liveBullishScore}/100 (${effectiveStatusToSend}) live di blockchain.`
          : `Confirmed in block #${res.blockNumber}! Score ${liveBullishScore}/100 (${effectiveStatusToSend}) recorded on-chain.`,
      });
    } catch (err) {
      setOracleNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Transaksi updatePrediksiAI gagal.',
      });
    } finally {
      setOracleBusy(null);
    }
  };

  const exportedWeightsJson = useMemo(
    () =>
      buildExportedWeightsJson({
        coin,
        tf,
        weights,
        trainedModel: currentLocalModel,
        globalRounds: activeGlobalModel?.totalRounds ?? 0,
      }),
    [coin, tf, weights, currentLocalModel, activeGlobalModel?.totalRounds]
  );

  const activeCodeText =
    codeTab === 'solidity'
      ? SOLIDITY_ORACLE_SOURCE
      : codeTab === 'python'
      ? PYTHON_WORKER_SOURCE
      : exportedWeightsJson;

  const activeFileName =
    codeTab === 'solidity'
      ? 'AIOracle.sol'
      : codeTab === 'python'
      ? 'ai_oracle_worker.py'
      : 'hyperscope_model_weights.json';

  const copyText = (id: string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    });
  };

  const downloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isWalletOperatorMatch =
    Boolean(walletAddr && oracleState?.aiOperator) &&
    walletAddr.toLowerCase() === oracleState!.aiOperator.toLowerCase();

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
      {/* Header Bar */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#080b12]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-400/10 border border-emerald-400/25 flex items-center justify-center text-emerald-400 shrink-0">
            <Globe size={16} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white tracking-tight">
              {isId
                ? 'Federated Crowd AI & Smart Contract Oracle (EVM)'
                : 'Federated Crowd AI & EVM Smart Contract Oracle'}
            </h3>
            <p className="text-[11px] text-slate-400">
              {isId
                ? 'Training L1 lokal disebar ke seluruh user secara otomatis & dipublikasikan ke AIOracle.sol'
                : 'Share local L1 training globally across all users & publish live predictions to AIOracle.sol'}
            </p>
          </div>
        </div>

        {/* Top-Level Mode Tabs */}
        <div className="inline-flex p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-xs">
          <button
            type="button"
            onClick={() => setPanelTab('federated')}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
              panelTab === 'federated'
                ? 'bg-emerald-400/20 text-emerald-300'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {isId ? `AI Global (${globalModels.length})` : `Global Crowd AI (${globalModels.length})`}
          </button>
          <button
            type="button"
            onClick={() => setPanelTab('oracle')}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
              panelTab === 'oracle'
                ? 'bg-emerald-400/20 text-emerald-300'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {isId ? 'EVM AIOracle' : 'EVM AIOracle'}
          </button>
          <button
            type="button"
            onClick={() => setPanelTab('code')}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
              panelTab === 'code'
                ? 'bg-emerald-400/20 text-emerald-300'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {isId ? 'Solidity & PyTorch' : 'Solidity & PyTorch'}
          </button>
        </div>
      </div>

      {/* TAB 1: FEDERATED CROWD-TRAINED GLOBAL AI */}
      {panelTab === 'federated' && (
        <div className="p-4 space-y-4">
          {/* Contributor Auth + Auto-Train Control Strip */}
          <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {user ? (
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-md bg-emerald-400/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 text-xs font-bold">
                    {(user.displayName || user.email || 'U')[0].toUpperCase()}
                  </div>
                  <div className="text-xs">
                    <div className="font-medium text-white">
                      {user.displayName || user.email?.split('@')[0]}
                    </div>
                    <div className="text-[11px] text-emerald-400">
                      {isId ? 'Node Terverifikasi · Siap Berkontribusi' : 'Verified Node · Ready'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOutFirebase()}
                    className="ml-1 inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.08] text-[11px] text-slate-300 transition-colors"
                  >
                    <LogOut size={11} />
                    <span>{isId ? 'Keluar' : 'Sign Out'}</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleGoogleSignIn()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-400/25 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {authBusy ? <Loader2 size={13} className="animate-spin" /> : <LogIn size={13} />}
                    <span>
                      {isId
                        ? 'Masuk Google untuk Ikut Melatih AI Global'
                        : 'Sign in with Google to Crowd-Train'}
                    </span>
                  </button>
                  <span className="text-[11px] text-slate-400">
                    {isId
                      ? 'Pengunjung tetap bisa melihat & memakai bobot AI Global tanpa login.'
                      : 'All visitors can read & apply Global AI weights without signing in.'}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.07]">
                <input
                  type="checkbox"
                  checked={autoCrowdTrain}
                  onChange={e => setAutoCrowdTrain(e.target.checked)}
                  className="accent-emerald-400 rounded"
                />
                <span>
                  {isId ? 'Auto Crowd-Train saat pakai web' : 'Auto Crowd-Train while browsing'}
                </span>
              </label>

              <button
                type="button"
                disabled={fedBusy || candles.length < 95}
                onClick={() => void trainAndBroadcastCurrentCoin(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#2962ff]/20 text-[#7aa7ff] border border-[#2962ff]/40 hover:bg-[#2962ff]/30 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                {fedBusy ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <CloudUpload size={13} />
                )}
                <span>
                  {isId
                    ? `Train & Sebar ${coin} (${tf}) ke Semua User`
                    : `Train & Broadcast ${coin} (${tf})`}
                </span>
              </button>
            </div>
          </div>

          {fedNotice && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border ${
                fedNotice.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {fedNotice.text}
            </div>
          )}

          {/* Active Coin Global Consensus Spotlight */}
          {activeGlobalModel ? (
            <div className="rounded-lg border border-emerald-400/25 bg-emerald-400/[0.04] p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                  <Sparkles size={14} />
                  <span>
                    {isId
                      ? `Model Konsensus Global Aktif: ${activeGlobalModel.coin} (${activeGlobalModel.tf})`
                      : `Active Global Consensus Model: ${activeGlobalModel.coin} (${activeGlobalModel.tf})`}
                  </span>
                </div>
                <div className="text-xs text-slate-300 tabular flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    Ronde FedAvg: <strong className="text-white">#{activeGlobalModel.totalRounds}</strong>
                  </span>
                  <span>
                    Total Sampel L1:{' '}
                    <strong className="text-white">
                      {activeGlobalModel.totalSamples.toLocaleString()} bars
                    </strong>
                  </span>
                  <span>
                    Avg Val Akurasi:{' '}
                    <strong className="text-emerald-300">
                      {activeGlobalModel.avgValidationAccPct.toFixed(1)}%
                    </strong>
                  </span>
                  <span>
                    Bobot: O {activeGlobalModel.wOrderflow}% · F {activeGlobalModel.wFunding}% · W{' '}
                    {activeGlobalModel.wWhales}% · D {activeGlobalModel.wDivergence}% · T{' '}
                    {activeGlobalModel.wTrend}%
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleApplyGlobalWeights(activeGlobalModel)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-400/20 text-emerald-200 border border-emerald-400/40 hover:bg-emerald-400/30 transition-colors whitespace-nowrap"
              >
                {isId ? 'Pakai Bobot Global Ini' : 'Apply Global Weights'}
              </button>
            </div>
          ) : (
            <div className="rounded-lg border border-white/[0.07] bg-white/[0.015] px-3 py-2.5 text-xs text-slate-400 flex items-center justify-between gap-2">
              <span>
                {isId
                  ? `Belum ada bobot Global Crowd AI untuk ${coin} (${tf}). Jadilah node pertama yang melatih & menyebarkannya.`
                  : `No Global Crowd AI consensus yet for ${coin} (${tf}). Train and broadcast the first round.`}
              </span>
            </div>
          )}

          {/* Two-Column Grid: Global Models Registry + Live Crowd Training Stream */}
          <div className="grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-4">
            {/* Global Shared Models Table */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-hidden">
              <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between text-xs">
                <span className="font-semibold text-white flex items-center gap-1.5">
                  <Cpu size={13} className="text-emerald-400" />
                  <span>
                    {isId ? 'Registri Model AI Global (Semua User)' : 'Shared Global AI Models'}
                  </span>
                </span>
                <span className="text-[11px] text-slate-400 tabular">
                  {globalModels.length} {isId ? 'model aktif' : 'models'}
                </span>
              </div>

              {globalModels.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {isId
                    ? 'Belum ada model global tersimpan. Klik "Train & Sebar" untuk menginisiasi ronde FedAvg #1.'
                    : 'No global models yet. Click "Train & Broadcast" to start FedAvg Round #1.'}
                </div>
              ) : (
                <div className="overflow-x-auto max-h-64 overflow-y-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-[11px] text-slate-400 bg-white/[0.02] border-b border-white/[0.06]">
                      <tr>
                        <th className="py-2 px-3 font-medium">Perp / TF</th>
                        <th className="py-2 px-2 font-medium text-right">Rounds</th>
                        <th className="py-2 px-2 font-medium text-right">Samples</th>
                        <th className="py-2 px-2 font-medium text-right">Val Acc</th>
                        <th className="py-2 px-3 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05] tabular">
                      {globalModels.map(m => (
                        <tr key={m.modelId} className="hover:bg-white/[0.025]">
                          <td className="py-2 px-3">
                            <div className="font-semibold text-white">
                              {m.coin}{' '}
                              <span className="text-slate-400 font-normal">({m.tf})</span>
                            </div>
                            <div className="text-[10px] text-slate-500">
                              O:{m.wOrderflow} F:{m.wFunding} W:{m.wWhales} D:{m.wDivergence} T:
                              {m.wTrend}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right text-slate-200">
                            #{m.totalRounds}
                          </td>
                          <td className="py-2 px-2 text-right text-slate-300">
                            {m.totalSamples.toLocaleString()}
                          </td>
                          <td className="py-2 px-2 text-right font-medium text-emerald-400">
                            {m.avgValidationAccPct.toFixed(1)}%
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleApplyGlobalWeights(m)}
                              className="px-2 py-1 rounded text-[11px] font-medium bg-white/[0.05] hover:bg-emerald-400/20 text-slate-200 hover:text-emerald-300 transition-colors"
                            >
                              {isId ? 'Pakai' : 'Apply'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Live Crowd Contributions Stream */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-hidden">
              <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between text-xs">
                <span className="font-semibold text-white flex items-center gap-1.5">
                  <Activity size={13} className="text-[#5b9cf6]" />
                  <span>
                    {isId ? 'Stream Training Perangkat User' : 'Live Crowd Training Feed'}
                  </span>
                </span>
                <span className="text-[11px] text-slate-400">FedAvg</span>
              </div>

              {recentUpdates.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {isId
                    ? 'Menunggu kontribusi training dari pengguna aktif…'
                    : 'Waiting for crowd training updates…'}
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05] max-h-64 overflow-y-auto text-xs tabular">
                  {recentUpdates.map(u => (
                    <div
                      key={u.updateId}
                      className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.02]"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-white truncate">
                          {u.contributorLabel}{' '}
                          <span className="text-slate-400 font-normal">
                            · {u.coin} ({u.tf})
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {u.sampleBars} bars · PF {u.profitFactor.toFixed(2)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-emerald-400 font-medium">
                          {u.valAccuracyPct.toFixed(1)}% acc
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {formatTimeAgo(u.createdAtMs)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: EVM BLOCKCHAIN AIORACLE LIVE READER & WRITER */}
      {panelTab === 'oracle' && (
        <div className="p-4 space-y-4">
          {/* Network + Contract Address Bar */}
          <div className="grid md:grid-cols-12 gap-3 text-xs">
            <label className="md:col-span-4 block">
              <span className="text-slate-400 block mb-1">
                {isId ? 'Jaringan Blockchain (EVM)' : 'EVM Network'}
              </span>
              <select
                value={selectedChainId}
                onChange={e => setSelectedChainId(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/[0.09] text-white focus:outline-none focus:border-emerald-400/50"
              >
                {EVM_CHAIN_PRESETS.map(c => (
                  <option key={c.chainId} value={c.chainId} className="bg-[#0b0f17]">
                    {c.name} ({c.chainId})
                  </option>
                ))}
              </select>
            </label>

            <label className="md:col-span-5 block">
              <span className="text-slate-400 block mb-1">
                {isId ? 'Alamat Smart Contract AIOracle (0x...)' : 'AIOracle Contract Address'}
              </span>
              <input
                type="text"
                value={contractAddress}
                onChange={e => setContractAddress(e.target.value)}
                placeholder="0x..."
                className="w-full px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/[0.09] text-white font-mono text-xs focus:outline-none focus:border-emerald-400/50"
              />
            </label>

            <div className="md:col-span-3 flex items-end gap-2">
              <button
                type="button"
                disabled={oracleBusy !== null || !isValidEvmAddress(contractAddress)}
                onClick={() => void handleReadOracle()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg font-semibold bg-white/[0.06] hover:bg-white/[0.12] text-white border border-white/[0.1] disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                {oracleBusy === 'read' ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <RefreshCw size={13} />
                )}
                <span>{isId ? 'Baca On-Chain' : 'Read Contract'}</span>
              </button>
            </div>
          </div>

          {/* Optional Custom RPC Override */}
          <label className="block text-xs">
            <span className="text-slate-400 block mb-1">
              {isId
                ? `RPC Endpoint (Opsional — default: ${activeChainPreset?.rpcUrl || ''})`
                : `Custom RPC URL (Optional — default: ${activeChainPreset?.rpcUrl || ''})`}
            </span>
            <input
              type="text"
              value={customRpcUrl}
              onChange={e => setCustomRpcUrl(e.target.value)}
              placeholder={activeChainPreset?.rpcUrl || 'https://...'}
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.025] border border-white/[0.07] text-slate-200 font-mono text-[11px] focus:outline-none focus:border-emerald-400/50"
            />
          </label>

          {oracleNotice && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border flex flex-wrap items-center justify-between gap-2 ${
                oracleNotice.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              <span>{oracleNotice.text}</span>
              {oracleNotice.txHash && txExplorerUrl(activeChainPreset, oracleNotice.txHash) && (
                <a
                  href={txExplorerUrl(activeChainPreset, oracleNotice.txHash)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 underline font-medium"
                >
                  <span>Explorer</span>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          )}

          {/* Live Readout vs Publish Action Split */}
          <div className="grid lg:grid-cols-2 gap-4">
            {/* On-Chain State Readout Card */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-emerald-400" />
                  <span>
                    {isId ? 'Status Smart Contract Live' : 'Live Smart Contract State'}
                  </span>
                </span>
                {oracleState && (
                  <span className="text-[11px] text-slate-400 tabular">
                    Block #{oracleState.blockNumber}
                  </span>
                )}
              </div>

              {oracleState ? (
                <div className="grid grid-cols-2 gap-3 text-xs tabular">
                  <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5">
                    <div className="text-[11px] text-slate-400">latestPrediction</div>
                    <div className="text-xl font-bold text-emerald-400 mt-0.5">
                      {oracleState.latestPrediction}
                      <span className="text-xs font-normal text-slate-400">/100</span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5">
                    <div className="text-[11px] text-slate-400">statusKeputusan</div>
                    <div className="text-sm font-semibold text-white mt-1 truncate">
                      {oracleState.statusKeputusan || '—'}
                    </div>
                  </div>
                  <div className="col-span-2 rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-400">aiOperator (Owner)</div>
                      <div className="text-xs font-mono text-slate-200 truncate">
                        {oracleState.aiOperator}
                      </div>
                    </div>
                    {walletAddr && (
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded shrink-0 ${
                          isWalletOperatorMatch
                            ? 'bg-emerald-400/15 text-emerald-300'
                            : 'bg-amber-400/15 text-amber-300'
                        }`}
                      >
                        {isWalletOperatorMatch ? 'Operator Match' : 'Wallet Berbeda'}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-white/[0.08] p-4 text-xs text-slate-400 leading-relaxed">
                  {isId
                    ? 'Deploy AIOracle.sol (tab Solidity & PyTorch) ke Polygon Amoy / Sepolia / HyperEVM via Remix IDE, tempel alamat kontraknya di atas, lalu klik "Baca On-Chain".'
                    : 'Deploy AIOracle.sol via Remix IDE to Polygon Amoy / Sepolia / HyperEVM, paste the address above, and click "Read Contract".'}
                </div>
              )}
            </div>

            {/* Browser Wallet Publish Transaction Card */}
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Link2 size={14} className="text-[#5b9cf6]" />
                  <span>
                    {isId ? 'Kirim Prediksi AI ke Blockchain' : 'Write AI Prediction On-Chain'}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={oracleBusy !== null}
                  onClick={() => void handleConnectWallet()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 transition-colors"
                >
                  <Wallet size={12} />
                  <span>
                    {walletAddr
                      ? `${walletAddr.slice(0, 6)}…${walletAddr.slice(-4)}`
                      : isId
                      ? 'Hubungkan Wallet'
                      : 'Connect Wallet'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5 tabular">
                  <div className="text-[11px] text-slate-400">
                    {isId ? `Skor AI ${coin} (${tf})` : `${coin} (${tf}) AI Score`}
                  </div>
                  <div className="text-lg font-bold text-white mt-0.5">
                    {liveBullishScore}
                    <span className="text-xs font-normal text-slate-400">/100</span>
                  </div>
                </div>
                <label className="block rounded-lg bg-white/[0.025] border border-white/[0.06] p-2.5">
                  <span className="text-[11px] text-slate-400 block">
                    _status ({isId ? 'ubah bila perlu' : 'optional override'})
                  </span>
                  <input
                    type="text"
                    value={customStatusText}
                    onChange={e => setCustomStatusText(e.target.value)}
                    placeholder={suggestedStatus}
                    className="w-full bg-transparent text-xs font-semibold text-emerald-300 focus:outline-none mt-0.5"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {walletChainId !== null && walletChainId !== selectedChainId && activeChainPreset && (
                  <button
                    type="button"
                    onClick={() => void handleSwitchChain()}
                    className="px-3 py-2 rounded-lg text-xs font-semibold bg-amber-400/15 text-amber-300 border border-amber-400/30 hover:bg-amber-400/25 transition-colors"
                  >
                    Switch Wallet ke {activeChainPreset.name}
                  </button>
                )}

                <button
                  type="button"
                  disabled={oracleBusy !== null || !isValidEvmAddress(contractAddress)}
                  onClick={() => void handlePublishOnChain()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-400/20 text-emerald-200 border border-emerald-400/40 hover:bg-emerald-400/30 disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  {oracleBusy === 'tx' ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <CloudUpload size={13} />
                  )}
                  <span>
                    {isId
                      ? `Panggil updatePrediksiAI(${liveBullishScore}, "${effectiveStatusToSend}")`
                      : `Send updatePrediksiAI(${liveBullishScore}, "${effectiveStatusToSend}")`}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Public Registry of Shared Oracle Deployments */}
          {oracleDeployments.length > 0 && (
            <div className="rounded-lg border border-white/[0.08] bg-[#080b12] overflow-hidden">
              <div className="px-3 py-2 border-b border-white/[0.06] text-xs font-semibold text-white">
                {isId ? 'Registri Kontrak AIOracle Publik' : 'Public AIOracle Deployments'}
              </div>
              <div className="divide-y divide-white/[0.05] text-xs tabular max-h-44 overflow-y-auto">
                {oracleDeployments.map(o => (
                  <div
                    key={o.oracleId}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-white">
                        {o.networkName} · {o.coin}{' '}
                        <span className="font-mono text-[11px] text-slate-400">
                          {o.contractAddress.slice(0, 8)}…{o.contractAddress.slice(-6)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Skor: <strong className="text-emerald-400">{o.latestScore}/100</strong> ·{' '}
                        {o.latestStatus}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChainId(o.chainId);
                        setContractAddress(o.contractAddress);
                        const preset = EVM_CHAIN_PRESETS.find(p => p.chainId === o.chainId);
                        void handleReadOracle(o.contractAddress, preset?.rpcUrl);
                      }}
                      className="px-2.5 py-1 rounded text-[11px] font-medium bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 transition-colors"
                    >
                      {isId ? 'Inspeksi' : 'Inspect'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SOLIDITY, PYTHON PYTORCH + WEB3.PY & WEIGHTS JSON EXPORT */}
      {panelTab === 'code' && (
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-xs">
              <button
                type="button"
                onClick={() => setCodeTab('solidity')}
                className={`px-3 py-1 rounded-md font-medium transition-colors ${
                  codeTab === 'solidity'
                    ? 'bg-white/[0.1] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                AIOracle.sol (Solidity)
              </button>
              <button
                type="button"
                onClick={() => setCodeTab('python')}
                className={`px-3 py-1 rounded-md font-medium transition-colors ${
                  codeTab === 'python'
                    ? 'bg-white/[0.1] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                PyTorch + Web3.py Worker
              </button>
              <button
                type="button"
                onClick={() => setCodeTab('weights')}
                className={`px-3 py-1 rounded-md font-medium transition-colors ${
                  codeTab === 'weights'
                    ? 'bg-white/[0.1] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                hyperscope_model_weights.json
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => copyText(codeTab, activeCodeText)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 transition-colors"
              >
                {copiedId === codeTab ? (
                  <Check size={13} className="text-emerald-400" />
                ) : (
                  <Copy size={13} />
                )}
                <span>{copiedId === codeTab ? 'Disalin' : 'Salin Kode'}</span>
              </button>
              <button
                type="button"
                onClick={() => downloadFile(activeFileName, activeCodeText)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-400/25 transition-colors"
              >
                <Download size={13} />
                <span>Download {activeFileName}</span>
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.08] bg-[#06080c] p-3 overflow-x-auto max-h-80 overflow-y-auto">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-2">
              <Code2 size={12} className="text-emerald-400" />
              <span>
                {codeTab === 'solidity'
                  ? isId
                    ? 'Langkah 1: Deploy lewat Remix IDE ke Polygon Amoy (80002) / Sepolia (11155111) / HyperEVM'
                    : 'Step 1: Deploy via Remix IDE to Polygon Amoy (80002) / Sepolia (11155111) / HyperEVM'
                  : codeTab === 'python'
                  ? isId
                    ? 'Langkah 2: pip install web3 torch requests — simpan PRIVATE_KEY di environment variable'
                    : 'Step 2: pip install web3 torch requests — keep PRIVATE_KEY in env var'
                  : isId
                  ? `Export bobot L1 aktif (${coin} ${tf}) untuk dibaca langsung oleh skrip Python PyTorch`
                  : `Live trained L1 weight bundle (${coin} ${tf}) consumed by the Python PyTorch worker`}
              </span>
            </div>
            <pre className="text-[11px] leading-relaxed font-mono text-slate-200 whitespace-pre">
              {activeCodeText}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
