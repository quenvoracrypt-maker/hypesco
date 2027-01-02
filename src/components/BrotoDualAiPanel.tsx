import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  Copy,
  CornerDownRight,
  Cpu,
  Lock,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  Unlock,
  Zap,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  askBrotoCouncil,
  fmtPriceCompact,
  INITIAL_BROTO_STATE,
  runBrotoAutoLearnRound,
  type BrotoDualState,
  type BrotoLiveInput,
  type BrotoRiskMode,
  type BrotoWeights,
} from '../brotoDualAi';

const STORAGE_KEY = 'hs_broto_dual_ai_v1';
const AUTO_EXEC_KEY = 'hs_broto_auto_exec_3ai_v1';
const AUTO_EXEC_COOLDOWN_MS = 60_000;

export interface ThreeAiGateStatus {
  coin: string;
  tf: string;
  action: 'LONG' | 'SHORT' | 'WAIT';
  verdict: 'APPROVE' | 'SIZE_DOWN' | 'VETO';
  sizeMultiplier: 0 | 0.5 | 1;
  broto1Score: number;
  broto2RiskScore: number;
  pytorchScore: number;
  gate1PyTorch: boolean;
  gate2Broto1: boolean;
  gate3Broto2: boolean;
  allGatesPass: boolean;
  pytorchConnected: boolean;
  pytorchStatus: string;
  updatedAtMs: number;
}

interface BrotoDualAiPanelProps {
  input: BrotoLiveInput;
  isId?: boolean;
  guardLocked?: boolean;
  openPositionsCount?: number;
  maxOpenPositions?: number;
  hasOpenLong?: boolean;
  hasOpenShort?: boolean;
  onApplyConsensus?: (side: 'LONG' | 'SHORT', sizeMultiplier: 0.5 | 1, note?: string) => void;
  onAutoExecute3Ai?: (side: 'LONG' | 'SHORT', sizeMultiplier: 0.5 | 1, note: string) => void;
  onThreeAiStatusChange?: (status: ThreeAiGateStatus) => void;
  championGate?: {
    active: boolean;
    strategyName: string;
    signal: 'LONG' | 'SHORT' | 'FLAT';
    aligned: boolean;
  };
}

type MsgFilter = 'all' | 'pytorch' | 'broto1' | 'broto2' | 'user';

function loadInitialState(): BrotoDualState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_BROTO_STATE;
    const parsed = JSON.parse(raw) as Partial<BrotoDualState>;
    if (!parsed || typeof parsed !== 'object' || !parsed.broto1Weights || !parsed.broto2Params) {
      return INITIAL_BROTO_STATE;
    }
    const riskMode: BrotoRiskMode =
      parsed.riskMode === 'conservative' || parsed.riskMode === 'aggressive'
        ? parsed.riskMode
        : 'balanced';
    return {
      ...INITIAL_BROTO_STATE,
      ...parsed,
      riskMode,
      broto1Weights: { ...INITIAL_BROTO_STATE.broto1Weights, ...parsed.broto1Weights },
      broto2Params: { ...INITIAL_BROTO_STATE.broto2Params, ...parsed.broto2Params },
      history: Array.isArray(parsed.history) ? parsed.history.slice(-30) : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages.slice(0, 60) : [],
    };
  } catch {
    return INITIAL_BROTO_STATE;
  }
}

const WEIGHT_LABELS: Array<{ key: keyof Omit<BrotoWeights, 'bias'>; label: string }> = [
  { key: 'trendSma', label: 'Tren SMA Quant' },
  { key: 'momentumRsi', label: 'Momentum RSI' },
  { key: 'orderflowBias', label: 'Orderflow L2' },
  { key: 'whaleBias', label: 'Arus Whale' },
  { key: 'fundingEdge', label: 'Edge Funding' },
];

const QUICK_PROMPTS = [
  'Cek setup entry sekarang',
  'Kenapa belum entry?',
  'Evaluasi whale & funding',
  'Ketatkan risk untuk scalping',
];

function formatClock(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function BrotoDualAiPanel({
  input,
  isId = true,
  guardLocked = false,
  openPositionsCount = 0,
  maxOpenPositions = 3,
  hasOpenLong = false,
  hasOpenShort = false,
  onApplyConsensus,
  onAutoExecute3Ai,
  onThreeAiStatusChange,
  championGate,
}: BrotoDualAiPanelProps) {
  const [state, setState] = useState<BrotoDualState>(() => loadInitialState());
  const [autoLearn, setAutoLearn] = useState(true);
  const [intervalSec, setIntervalSec] = useState(12);
  const [countdown, setCountdown] = useState(12);
  const [msgFilter, setMsgFilter] = useState<MsgFilter>('all');
  const [question, setQuestion] = useState('');
  const [thinkingLabel, setThinkingLabel] = useState<string | null>(null);
  const [copiedTicket, setCopiedTicket] = useState(false);
  const [pytorchBridgeOn, setPytorchBridgeOn] = useState(true);
  const [autoExec3Ai, setAutoExec3Ai] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(AUTO_EXEC_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [autoExecCount, setAutoExecCount] = useState(0);
  const [lastAutoExec, setLastAutoExec] = useState<{
    coin: string;
    side: 'LONG' | 'SHORT';
    sizeMultiplier: 0.5 | 1;
    px: number;
    timeMs: number;
  } | null>(null);
  const lastAutoExecByCoinRef = useRef<Record<string, number>>({});
  const lastAutoExecRoundRef = useRef<number>(0);

  const toggleAutoExec3Ai = () => {
    setAutoExec3Ai(prev => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUTO_EXEC_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const effectiveInput: BrotoLiveInput = useMemo(
    () => ({
      ...input,
      pytorchOnline: pytorchBridgeOn && input.pytorchOnline !== false,
    }),
    [input, pytorchBridgeOn]
  );

  const latestInputRef = useRef<BrotoLiveInput>(effectiveInput);
  latestInputRef.current = effectiveInput;
  const thinkingTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (thinkingTimerRef.current !== null) {
        window.clearTimeout(thinkingTimerRef.current);
      }
    };
  }, []);

  const persistState = useCallback((next: BrotoDualState) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }, []);

  const runRound = useCallback(
    (animate = false) => {
      const live = latestInputRef.current;
      if (!live || live.closes.length < 5 || live.midPrice <= 0) return;

      const exec = () => {
        setState(prev => {
          const next = runBrotoAutoLearnRound(prev, live);
          persistState(next);
          return next;
        });
        setCountdown(intervalSec);
        setThinkingLabel(null);
      };

      if (animate) {
        setThinkingLabel('AI PyTorch ↔ broto1 ↔ broto2 sedang sinkronisasi...');
        if (thinkingTimerRef.current !== null) window.clearTimeout(thinkingTimerRef.current);
        thinkingTimerRef.current = window.setTimeout(exec, 260);
      } else {
        exec();
      }
    },
    [intervalSec, persistState]
  );

  // Bootstrap once when live candles arrive
  const bootstrappedRef = useRef(false);
  useEffect(() => {
    if (bootstrappedRef.current) return;
    if (state.round === 0 && input.closes.length >= 10 && input.midPrice > 0) {
      bootstrappedRef.current = true;
      runRound(false);
    }
  }, [input.closes.length, input.midPrice, runRound, state.round]);

  // Also refresh consensus automatically when user switches coin/timeframe
  const prevCoinTfRef = useRef(`${input.coin}:${input.tf}`);
  useEffect(() => {
    const key = `${input.coin}:${input.tf}`;
    if (key !== prevCoinTfRef.current) {
      prevCoinTfRef.current = key;
      if (input.closes.length >= 5 && input.midPrice > 0) {
        runRound(true);
      }
    }
  }, [input.coin, input.tf, input.closes.length, input.midPrice, runRound]);

  // Live 1-second countdown + Auto-Learn loop (strictly primitive deps)
  useEffect(() => {
    if (!autoLearn) return;
    setCountdown(intervalSec);
    const id = window.setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          runRound(false);
          return intervalSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [autoLearn, intervalSec, runRound]);

  const handleRiskMode = (mode: BrotoRiskMode) => {
    setState(prev => {
      const updated = { ...prev, riskMode: mode };
      const live = latestInputRef.current;
      const next =
        live && live.closes.length >= 5 && live.midPrice > 0
          ? runBrotoAutoLearnRound(updated, live)
          : updated;
      persistState(next);
      return next;
    });
  };

  const handleLearningRate = (lr: number) => {
    setState(prev => {
      const next = { ...prev, learningRate: lr };
      persistState(next);
      return next;
    });
  };

  const handleReset = () => {
    bootstrappedRef.current = true;
    setState(INITIAL_BROTO_STATE);
    persistState(INITIAL_BROTO_STATE);
    setCountdown(intervalSec);
  };

  const handleAsk = useCallback(
    (rawPrompt: string) => {
      const trimmed = rawPrompt.trim();
      if (!trimmed) return;
      const live = latestInputRef.current;
      if (!live || live.closes.length < 5 || live.midPrice <= 0) return;

      setQuestion('');
      setThinkingLabel('broto1 & broto2 sedang berdiskusi...');
      if (thinkingTimerRef.current !== null) window.clearTimeout(thinkingTimerRef.current);
      thinkingTimerRef.current = window.setTimeout(() => {
        setState(prev => {
          const next = askBrotoCouncil(prev, live, trimmed);
          persistState(next);
          return next;
        });
        setCountdown(intervalSec);
        setThinkingLabel(null);
      }, 280);
    },
    [intervalSec, persistState]
  );

  const handleTogglePyTorchBridge = () => {
    const nextOn = !pytorchBridgeOn;
    setPytorchBridgeOn(nextOn);
    const updatedInput: BrotoLiveInput = {
      ...input,
      pytorchOnline: nextOn && input.pytorchOnline !== false,
    };
    setState(prev => {
      const next = runBrotoAutoLearnRound(prev, updatedInput);
      persistState(next);
      return next;
    });
    setCountdown(intervalSec);
  };

  const cumulativeAcc =
    state.broto1Total > 0 ? (state.broto1Correct / state.broto1Total) * 100 : 0;
  const consensus = state.lastConsensus;
  const gate = consensus?.pytorchGate;
  const plan = consensus?.entryPlan;

  const isPyTorchConnected = pytorchBridgeOn && (gate?.connected ?? input.pytorchOnline !== false);
  const isAccessGranted = Boolean(isPyTorchConnected && plan?.accessGranted);

  // Strict 3-Gate Checks (all must pass for 3-AI auto-execution)
  const gate1PyTorch = Boolean(
    isPyTorchConnected &&
      gate?.status === 'RELEASED' &&
      (gate?.authorizedSide === 'LONG' || gate?.authorizedSide === 'SHORT')
  );
  const gate2Broto1Aligned = Boolean(
    gate1PyTorch &&
      consensus &&
      ((gate?.authorizedSide === 'LONG' && consensus.broto1Score >= 58) ||
        (gate?.authorizedSide === 'SHORT' && consensus.broto1Score <= 42))
  );
  const gate3Broto2Pass = Boolean(
    consensus && (consensus.verdict === 'APPROVE' || consensus.verdict === 'SIZE_DOWN')
  );
  const gate4ChampionPass = Boolean(!championGate?.active || championGate.aligned);
  const allThreeGatesPass = Boolean(
    isAccessGranted &&
      gate1PyTorch &&
      gate2Broto1Aligned &&
      gate3Broto2Pass &&
      gate4ChampionPass
  );

  // Notify parent strictly when gate primitives change (prevents render loops)
  const lastEmittedStatusKeyRef = useRef<string>('');
  useEffect(() => {
    if (!onThreeAiStatusChange) return;
    const statusCoin = consensus?.coin ?? input.coin;
    const statusTf = consensus?.tf ?? input.tf;
    const statusAction: ThreeAiGateStatus['action'] =
      allThreeGatesPass && (consensus?.action === 'LONG' || consensus?.action === 'SHORT')
        ? consensus.action
        : 'WAIT';
    const statusVerdict: ThreeAiGateStatus['verdict'] = consensus?.verdict ?? 'VETO';
    const statusMult: 0 | 0.5 | 1 = allThreeGatesPass
      ? consensus?.sizeMultiplier === 0.5
        ? 0.5
        : 1
      : 0;
    const b1Score = consensus?.broto1Score ?? 50;
    const b2Risk = consensus?.broto2RiskScore ?? 50;
    const ptScore = gate?.score ?? input.pytorchScore;
    const ptStatus = gate?.status ?? (isPyTorchConnected ? 'HOLD' : 'LOCKED');

    const key = [
      statusCoin,
      statusTf,
      statusAction,
      statusVerdict,
      statusMult,
      b1Score,
      b2Risk,
      ptScore,
      gate1PyTorch ? 1 : 0,
      gate2Broto1Aligned ? 1 : 0,
      gate3Broto2Pass ? 1 : 0,
      allThreeGatesPass ? 1 : 0,
      isPyTorchConnected ? 1 : 0,
      ptStatus,
    ].join('|');

    if (lastEmittedStatusKeyRef.current === key) return;
    lastEmittedStatusKeyRef.current = key;

    onThreeAiStatusChange({
      coin: statusCoin,
      tf: statusTf,
      action: statusAction,
      verdict: statusVerdict,
      sizeMultiplier: statusMult,
      broto1Score: b1Score,
      broto2RiskScore: b2Risk,
      pytorchScore: ptScore,
      gate1PyTorch,
      gate2Broto1: gate2Broto1Aligned,
      gate3Broto2: gate3Broto2Pass,
      allGatesPass: allThreeGatesPass,
      pytorchConnected: isPyTorchConnected,
      pytorchStatus: ptStatus,
      updatedAtMs: Date.now(),
    });
  }, [
    onThreeAiStatusChange,
    consensus,
    input.coin,
    input.tf,
    input.pytorchScore,
    gate,
    gate1PyTorch,
    gate2Broto1Aligned,
    gate3Broto2Pass,
    allThreeGatesPass,
    isPyTorchConnected,
  ]);

  const dupForSide =
    consensus?.action === 'LONG'
      ? hasOpenLong
      : consensus?.action === 'SHORT'
      ? hasOpenShort
      : false;
  const maxPosReached = openPositionsCount >= maxOpenPositions;

  // Trigger real-time 3-AI auto-execution strictly once per new round & cooldown when all gates pass
  useEffect(() => {
    if (!autoExec3Ai || !onAutoExecute3Ai || !consensus || !plan) return;
    if (!allThreeGatesPass) return;
    if (consensus.action !== 'LONG' && consensus.action !== 'SHORT') return;
    if (guardLocked || maxPosReached || dupForSide) return;
    if (lastAutoExecRoundRef.current === state.round) return;

    const now = Date.now();
    const lastTs = lastAutoExecByCoinRef.current[consensus.coin] ?? 0;
    if (now - lastTs < AUTO_EXEC_COOLDOWN_MS) return;

    const mult: 0.5 | 1 = consensus.sizeMultiplier === 0.5 ? 0.5 : 1;
    const note = `[3-AI AUTO] PyTorch RELEASED (${gate?.score ?? 0}) · broto1 (${consensus.broto1Score}) · broto2 ${consensus.verdict} ${mult}x | SL-${input.maxDdRoePct}% BE+${input.breakevenRoePct}% TP+${input.targetTpRoePct}%`;

    lastAutoExecRoundRef.current = state.round;
    lastAutoExecByCoinRef.current[consensus.coin] = now;
    setAutoExecCount(c => c + 1);
    setLastAutoExec({
      coin: consensus.coin,
      side: consensus.action,
      sizeMultiplier: mult,
      px: plan.entryPx || input.midPrice,
      timeMs: now,
    });
    onAutoExecute3Ai(consensus.action, mult, note);
  }, [
    autoExec3Ai,
    onAutoExecute3Ai,
    allThreeGatesPass,
    consensus,
    plan,
    gate,
    guardLocked,
    maxPosReached,
    dupForSide,
    state.round,
    input.maxDdRoePct,
    input.breakevenRoePct,
    input.targetTpRoePct,
    input.midPrice,
  ]);

  const canExecuteConsensus =
    allThreeGatesPass &&
    consensus &&
    (consensus.action === 'LONG' || consensus.action === 'SHORT') &&
    consensus.sizeMultiplier > 0 &&
    Boolean(onApplyConsensus);

  const filteredMessages = useMemo(() => {
    if (msgFilter === 'all') return state.messages;
    return state.messages.filter(m => m.from === msgFilter);
  }, [msgFilter, state.messages]);

  const handleCopyTicket = () => {
    if (!plan) return;
    const text = [
      `HyperScope broto1 x broto2 — ${plan.coin} (${plan.tf})`,
      `Arah: ${plan.side} (${plan.entryType}) | Verdict: ${consensus?.verdict ?? 'VETO'} ${consensus?.sizeMultiplier ?? 0}x`,
      `Entry Zone: ${fmtPriceCompact(plan.entryZoneLow)} - ${fmtPriceCompact(plan.entryZoneHigh)} (Ref ${fmtPriceCompact(plan.entryPx)})`,
      `Stop Loss (-${input.maxDdRoePct}%): ${fmtPriceCompact(plan.slPx)}`,
      `Auto BE (+${input.breakevenRoePct}%): ${fmtPriceCompact(plan.breakevenPx)}`,
      `Take Profit (+${input.targetTpRoePct}%): ${fmtPriceCompact(plan.tpPx)}`,
      `Leverage: ${plan.leverage}x | R:R 1:${plan.rr} | Konfidensi: ${plan.confidencePct}%`,
      `Invalidasi: ${plan.invalidationText}`,
    ].join('\n');
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedTicket(true);
      window.setTimeout(() => setCopiedTicket(false), 1600);
    });
  };

  const progressPct = autoLearn ? Math.max(0, Math.min(100, ((intervalSec - countdown) / intervalSec) * 100)) : 0;

  return (
    <div className="rounded-xl border border-amber-400/25 bg-[#0b0f17] overflow-hidden">
      {/* Header Bar */}
      <div className="px-4 py-3 border-b border-white/[0.08] bg-[#080b12] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-400/20 to-amber-400/20 border border-amber-400/35 flex items-center justify-center text-[#F5C451] shrink-0">
              <Sparkles size={16} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-semibold text-white tracking-tight">
                  {isId
                    ? 'AI PyTorch (Eksekusi) ↔ broto1 ↔ broto2'
                    : 'AI PyTorch (Execution) ↔ broto1 ↔ broto2'}
                </h3>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                  Ronde #{state.round}
                </span>
                <button
                  type="button"
                  onClick={handleTogglePyTorchBridge}
                  className={`inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border transition-colors ${
                    isPyTorchConnected
                      ? 'bg-sky-500/20 text-sky-300 border-sky-400/45 hover:bg-sky-500/30'
                      : 'bg-rose-500/20 text-rose-300 border-rose-400/45 hover:bg-rose-500/30'
                  }`}
                  title="Simulasi/kontrol akses eksekusi AI PyTorch ke broto1 & broto2"
                >
                  {isPyTorchConnected ? <Unlock size={10} /> : <Lock size={10} />}
                  <span>
                    {isPyTorchConnected ? 'AI PyTorch: ONLINE' : 'AI PyTorch: TERPUTUS'}
                  </span>
                </button>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                    autoLearn
                      ? 'bg-amber-400/15 text-[#F5C451] border-amber-400/35'
                      : 'bg-slate-500/15 text-slate-400 border-white/[0.1]'
                  }`}
                >
                  {autoLearn ? `AUTO · ${countdown}d` : 'JEDA'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {isId
                  ? 'Tanpa otorisasi sinyal real-time dari AI PyTorch, broto1 & broto2 terkunci di WAIT dan tidak bisa menyarankan LONG/SHORT.'
                  : 'Without live authorization from AI PyTorch, broto1 & broto2 are locked to WAIT and cannot issue LONG/SHORT calls.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {/* Risk Mode Switcher */}
            <div className="inline-flex rounded-lg bg-[#05070c] border border-white/[0.08] p-0.5 text-[10px]">
              {(
                [
                  ['conservative', 'Konservatif'],
                  ['balanced', 'Seimbang'],
                  ['aggressive', 'Agresif'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleRiskMode(id)}
                  className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                    state.riskMode === id
                      ? 'bg-amber-400/20 text-[#F5C451]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setAutoLearn(v => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold border transition-colors ${
                autoLearn
                  ? 'bg-amber-400/15 text-[#F5C451] border-amber-400/40 hover:bg-amber-400/25'
                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40 hover:bg-emerald-500/25'
              }`}
            >
              {autoLearn ? <Pause size={12} /> : <Play size={12} />}
              <span>{autoLearn ? 'Jeda' : 'Auto'}</span>
            </button>
            <button
              type="button"
              onClick={() => runRound(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold bg-emerald-400 hover:bg-emerald-300 text-slate-950 transition-colors"
            >
              <Zap size={12} />
              <span>Debat Baru</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08]"
              title="Reset bobot broto1 & broto2"
            >
              <RotateCcw size={12} />
            </button>
          </div>
        </div>

        {/* Auto-Learn Progress Bar */}
        <div className="h-0.5 w-full bg-white/[0.05] rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-sky-400 transition-all duration-1000 linear"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* 3-AI Signal Authorization & Auto-Execute Paper Trading Strip */}
        <div
          className={`rounded-lg border px-3 py-2.5 space-y-2 text-[11px] ${
            !isPyTorchConnected
              ? 'border-rose-400/40 bg-rose-500/10 text-rose-200'
              : allThreeGatesPass
              ? 'border-emerald-400/40 bg-emerald-500/[0.07] text-emerald-100'
              : 'border-amber-400/30 bg-amber-500/[0.05] text-amber-100'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-bold ${
                  gate1PyTorch
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                    : 'bg-white/[0.05] text-slate-400 border-white/[0.12]'
                }`}
              >
                <Cpu size={11} />
                {gate1PyTorch ? '✓' : '✗'} Gate 1: PyTorch
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-bold ${
                  gate2Broto1Aligned
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                    : 'bg-white/[0.05] text-slate-400 border-white/[0.12]'
                }`}
              >
                <Bot size={11} />
                {gate2Broto1Aligned ? '✓' : '✗'} Gate 2: broto1
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-bold ${
                  gate3Broto2Pass
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                    : 'bg-white/[0.05] text-slate-400 border-white/[0.12]'
                }`}
              >
                <ShieldCheck size={11} />
                {gate3Broto2Pass ? '✓' : '✗'} Gate 3: broto2
              </span>
              {championGate?.active && (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-bold ${
                    championGate.aligned
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                      : 'bg-amber-400/15 text-[#F5C451] border-amber-400/40'
                  }`}
                >
                  <Target size={11} />
                  {championGate.aligned ? '✓' : '✗'} Gate 4: {championGate.strategyName.split('(')[0].trim()} ({championGate.signal})
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {!isPyTorchConnected && (
                <button
                  type="button"
                  onClick={handleTogglePyTorchBridge}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-[10px]"
                >
                  <Unlock size={11} />
                  Sambungkan PyTorch
                </button>
              )}
              <button
                type="button"
                onClick={toggleAutoExec3Ai}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-bold text-[10px] border transition-colors ${
                  autoExec3Ai
                    ? 'bg-emerald-400 text-slate-950 border-emerald-300 hover:bg-emerald-300'
                    : 'bg-white/[0.06] text-slate-200 border-white/[0.15] hover:bg-white/[0.12]'
                }`}
              >
                <Zap size={11} />
                <span>
                  {autoExec3Ai ? 'AUTO-EXEC 3-AI: ON' : 'AUTO-EXEC 3-AI: OFF'}
                </span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-300">
            <span>
              {guardLocked
                ? 'Tertahan: Batas Rugi Harian sedang aktif.'
                : maxPosReached
                ? `Tertahan: Slot posisi terbuka penuh (${openPositionsCount}/${maxOpenPositions}).`
                : dupForSide
                ? `Tertahan: Sudah ada posisi ${consensus?.action} ${input.coin} terbuka.`
                : !isPyTorchConnected
                ? 'Terkunci: AI PyTorch offline — tidak ada order otomatis.'
                : allThreeGatesPass
                ? autoExec3Ai
                  ? `SIAP EKSEKUSI: Semua 3 gate lolos · SL -${input.maxDdRoePct}% / BE +${input.breakevenRoePct}% / TP +${input.targetTpRoePct}%.`
                  : 'Semua 3 gate lolos! Aktifkan AUTO-EXEC 3-AI atau klik Eksekusi manual.'
                : 'Menunggu seluruh gate (PyTorch + broto1 + broto2) sepakat sebelum auto-execute.'}
            </span>
            <span className="text-sky-300 shrink-0">
              Auto-Exec Sesi: {autoExecCount}
              {lastAutoExec
                ? ` · Terakhir: ${lastAutoExec.coin} ${lastAutoExec.side} ${lastAutoExec.sizeMultiplier}x @ ${fmtPriceCompact(lastAutoExec.px)}`
                : ''}
            </span>
          </div>
        </div>

        {/* Live Real-Time Market Entry Recommendation Ticket */}
        <div className="rounded-xl border border-white/[0.1] bg-[#080b12] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <Target size={15} className="text-sky-400 shrink-0" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                    Rekomendasi Entry Real-Time · {consensus?.coin ?? input.coin} ({consensus?.tf ?? input.tf})
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    <span
                      className={`text-lg font-black font-mono leading-none ${
                        consensus?.action === 'LONG'
                          ? 'text-emerald-400'
                          : consensus?.action === 'SHORT'
                          ? 'text-rose-400'
                          : 'text-slate-300'
                      }`}
                    >
                      {consensus?.action ?? 'WAIT'}
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-400/30">
                      {plan?.entryType ?? 'WAIT_CONFIRMATION'}
                    </span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                        consensus?.verdict === 'APPROVE'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                          : consensus?.verdict === 'SIZE_DOWN'
                          ? 'bg-amber-400/20 text-[#F5C451] border-amber-400/40'
                          : 'bg-rose-500/20 text-rose-300 border-rose-400/40'
                      }`}
                    >
                      {consensus?.verdict ?? 'VETO'} · {consensus?.sizeMultiplier ?? 0}x
                    </span>
                  </div>
                </div>
              </div>

              <div className="h-9 w-px bg-white/[0.08] hidden md:block" />

              <div className="flex items-center gap-4 text-[11px] font-mono">
                <div>
                  <div className="text-[9px] text-slate-500">BROTO1</div>
                  <div className="text-emerald-300 font-bold">{consensus?.broto1Score ?? 50}/100</div>
                </div>
                <div>
                  <div className="text-[9px] text-slate-500">BROTO2 AMAN</div>
                  <div className="text-[#F5C451] font-bold">{consensus?.broto2RiskScore ?? 50}/100</div>
                </div>
                <div>
                  <div className="text-[9px] text-slate-500">KONFIDENSI</div>
                  <div className="text-sky-300 font-bold">{plan?.confidencePct ?? 0}%</div>
                </div>
                <div>
                  <div className="text-[9px] text-slate-500">LEV / R:R</div>
                  <div className="text-white font-bold">
                    {plan?.leverage ?? 5}x · 1:{plan?.rr ?? 2}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyTicket}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.08]"
              >
                {copiedTicket ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                <span>{copiedTicket ? 'Tersalin' : 'Salin Tiket'}</span>
              </button>
              {canExecuteConsensus ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!consensus) return;
                    const mult: 0.5 | 1 = consensus.sizeMultiplier === 0.5 ? 0.5 : 1;
                    const note = `[3-AI MANUAL] PyTorch RELEASED (${gate?.score ?? 0}) · broto1 (${consensus.broto1Score}) · broto2 ${consensus.verdict} ${mult}x | SL-${input.maxDdRoePct}% BE+${input.breakevenRoePct}% TP+${input.targetTpRoePct}%`;
                    onApplyConsensus?.(consensus.action as 'LONG' | 'SHORT', mult, note);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap ${
                    consensus.action === 'LONG'
                      ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                      : 'bg-rose-500 hover:bg-rose-400 text-white'
                  }`}
                >
                  Eksekusi {consensus.action} ({consensus.sizeMultiplier}x)
                </button>
              ) : (
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[10px] font-mono bg-white/[0.04] text-slate-400 border border-white/[0.1] whitespace-nowrap"
                  title="Eksekusi posisi LONG/SHORT hanya dibuka saat Gate 1 (PyTorch), Gate 2 (broto1), Gate 3 (broto2), dan Gate 4 (Juara Terkunci) semuanya lolos"
                >
                  <Lock size={11} className="text-amber-400" />
                  {!isPyTorchConnected
                    ? 'Dikunci (PyTorch Offline)'
                    : !gate1PyTorch
                    ? 'Menunggu Gate 1: PyTorch'
                    : !gate2Broto1Aligned
                    ? 'Menunggu Gate 2: broto1'
                    : !gate3Broto2Pass
                    ? 'Menunggu Gate 3: broto2'
                    : `Menunggu Gate 4: ${championGate?.signal ?? 'FLAT'}`}
                </span>
              )}
            </div>
          </div>

          {/* Numeric Entry / SL / BE / TP Grid */}
          {plan && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] font-mono">
              <div className="rounded-lg border border-white/[0.07] bg-[#05070c] px-3 py-2">
                <div className="text-[9px] text-slate-500 uppercase">Zona Entry</div>
                <div className="text-white font-bold mt-0.5 truncate">
                  {fmtPriceCompact(plan.entryZoneLow)} – {fmtPriceCompact(plan.entryZoneHigh)}
                </div>
                <div className="text-[9px] text-slate-400">Ref: {fmtPriceCompact(plan.entryPx)}</div>
              </div>
              <div className="rounded-lg border border-rose-400/20 bg-rose-500/[0.04] px-3 py-2">
                <div className="text-[9px] text-rose-300/80 uppercase">
                  Stop Loss (-{input.maxDdRoePct}% ROE)
                </div>
                <div className="text-rose-300 font-bold mt-0.5">{fmtPriceCompact(plan.slPx)}</div>
                <div className="text-[9px] text-slate-400">Proteksi Modal</div>
              </div>
              <div className="rounded-lg border border-amber-400/20 bg-amber-500/[0.04] px-3 py-2">
                <div className="text-[9px] text-[#F5C451] uppercase">
                  Auto BE (+{input.breakevenRoePct}% ROE)
                </div>
                <div className="text-[#F5C451] font-bold mt-0.5">
                  {fmtPriceCompact(plan.breakevenPx)}
                </div>
                <div className="text-[9px] text-slate-400">Geser SL ke Entry</div>
              </div>
              <div className="rounded-lg border border-emerald-400/20 bg-emerald-500/[0.04] px-3 py-2">
                <div className="text-[9px] text-emerald-300 uppercase">
                  Take Profit (+{input.targetTpRoePct}% ROE)
                </div>
                <div className="text-emerald-300 font-bold mt-0.5">
                  {fmtPriceCompact(plan.tpPx)}
                </div>
                <div className="text-[9px] text-slate-400">R:R 1:{plan.rr}</div>
              </div>
            </div>
          )}

          {/* Reasoning & Invalidation */}
          {plan && (
            <div className="grid md:grid-cols-12 gap-2.5 text-[11px] pt-1">
              <div className="md:col-span-8 space-y-1 text-slate-300">
                {plan.reasons.map((r, idx) => (
                  <div key={idx} className="flex items-start gap-1.5">
                    <span className="text-emerald-400 mt-0.5">•</span>
                    <span>{r}</span>
                  </div>
                ))}
              </div>
              <div className="md:col-span-4 rounded-lg border border-amber-400/20 bg-amber-400/[0.04] px-2.5 py-2 text-[10px] text-amber-200/90 leading-relaxed">
                <span className="font-bold text-[#F5C451] uppercase block mb-0.5">
                  Syarat Invalidasi
                </span>
                {plan.invalidationText}
              </div>
            </div>
          )}
        </div>

        {/* Main Interactive Two-Way Debate Room + Controls */}
        <div className="rounded-xl border border-white/[0.08] bg-[#080b12] overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2">
              <MessageSquare size={13} className="text-emerald-400" />
              <span className="font-semibold text-white">
                Log Komunikasi 3-AI: PyTorch ↔ broto1 ↔ broto2
              </span>
              <span className="text-[10px] font-mono text-slate-500">
                {filteredMessages.length} pesan
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1 text-[10px]">
              {(
                [
                  ['all', 'Semua'],
                  ['pytorch', 'AI PyTorch'],
                  ['broto1', 'broto1'],
                  ['broto2', 'broto2'],
                  ['user', 'Tanya Saya'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMsgFilter(id)}
                  className={`px-2 py-0.5 rounded font-medium transition-colors ${
                    msgFilter === id
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Chat Thread */}
          <div className="p-3 space-y-2 max-h-[290px] overflow-y-auto bg-[#05070c]">
            {thinkingLabel && (
              <div className="rounded-lg border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-200 flex items-center gap-2 animate-pulse">
                <Sparkles size={12} />
                <span>{thinkingLabel}</span>
              </div>
            )}

            {filteredMessages.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Klik &ldquo;Debat Baru&rdquo; atau kirim pertanyaan di bawah untuk memicu diskusi dua arah broto1 dan broto2.
              </div>
            ) : (
              filteredMessages.map(msg => {
                if (msg.from === 'pytorch' || msg.from === 'consensus') {
                  const isLockedMsg = msg.kind === 'AKSES_DIKUNCI';
                  return (
                    <div
                      key={msg.id}
                      className={`rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
                        isLockedMsg
                          ? 'border-rose-400/35 bg-rose-500/[0.08] text-rose-100'
                          : 'border-sky-400/35 bg-sky-500/[0.08] text-sky-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-0.5 text-[9px] font-mono">
                        <div className="flex items-center gap-1.5">
                          <Cpu size={10} className={isLockedMsg ? 'text-rose-300' : 'text-sky-300'} />
                          <span
                            className={`font-bold px-1.5 py-0.2 rounded ${
                              isLockedMsg
                                ? 'bg-rose-500/25 text-rose-200'
                                : 'bg-sky-500/25 text-sky-200'
                            }`}
                          >
                            {msg.from === 'pytorch'
                              ? 'AI PYTORCH (EKSEKUSI) → BROTO1 & BROTO2'
                              : 'KONSENSUS'}
                          </span>
                          <span className="text-slate-400">{msg.kind}</span>
                          <span className="text-slate-500">#{msg.round}</span>
                        </div>
                        <span className="text-slate-400 shrink-0">{formatClock(msg.timeMs)}</span>
                      </div>
                      <p>{msg.text}</p>
                    </div>
                  );
                }

                const isB1 = msg.from === 'broto1';
                const isUser = msg.from === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex ${isB1 ? 'justify-start' : 'justify-end'}`}
                  >
                    <div
                      className={`max-w-[90%] sm:max-w-[82%] rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
                        isUser
                          ? 'bg-white/[0.08] border-white/[0.18] text-white'
                          : isB1
                          ? 'bg-emerald-500/[0.08] border-emerald-400/25 text-slate-100'
                          : 'bg-amber-400/[0.08] border-amber-400/25 text-slate-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-0.5 text-[9px] font-mono">
                        <div className="flex items-center gap-1.5">
                          {msg.replyToId && (
                            <CornerDownRight size={10} className="text-slate-500" />
                          )}
                          <span
                            className={`font-bold px-1.5 py-0.2 rounded ${
                              isUser
                                ? 'bg-white/15 text-white'
                                : isB1
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-amber-400/20 text-[#F5C451]'
                            }`}
                          >
                            {isUser
                              ? 'ANDA → PYTORCH, BROTO1 & BROTO2'
                              : isB1
                              ? `BROTO1 → ${
                                  msg.to === 'pytorch'
                                    ? 'AI PYTORCH'
                                    : msg.to === 'all'
                                    ? 'SEMUA'
                                    : 'BROTO2'
                                }`
                              : `BROTO2 → ${msg.to === 'all' ? 'SEMUA' : 'BROTO1'}`}
                          </span>
                          <span className="text-slate-500">{msg.kind}</span>
                          <span className="text-slate-500">#{msg.round}</span>
                        </div>
                        <span className="text-slate-500 shrink-0">{formatClock(msg.timeMs)}</span>
                      </div>
                      <p>{msg.text}</p>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Interactive Prompt Bar + Quick Chips */}
          <div className="p-3 border-t border-white/[0.07] bg-[#080b12] space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map(prompt => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => handleAsk(prompt)}
                  className="text-[10px] px-2 py-1 rounded-md bg-white/[0.04] hover:bg-emerald-500/15 text-slate-300 hover:text-emerald-200 border border-white/[0.08] hover:border-emerald-400/35 transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
            <form
              onSubmit={e => {
                e.preventDefault();
                handleAsk(question);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={question}
                maxLength={220}
                onChange={e => setQuestion(e.target.value)}
                placeholder={`Tanya / tantang analisa broto1 & broto2 untuk ${input.coin} (${input.tf})...`}
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#05070c] border border-white/[0.1] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
              />
              <button
                type="submit"
                disabled={!question.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-400 hover:bg-emerald-300 text-slate-950 disabled:opacity-40 transition-colors shrink-0"
              >
                <Send size={13} />
                <span>Tanya</span>
              </button>
            </form>
          </div>
        </div>

        {/* Agent Weights + Risk Critic Params + Learning Curve */}
        <div className="grid lg:grid-cols-12 gap-3">
          {/* broto1 — Alpha Hunter */}
          <div className="lg:col-span-4 rounded-lg border border-emerald-400/25 bg-emerald-500/[0.03] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-md bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
                  <Bot size={14} />
                </div>
                <div>
                  <div className="text-xs font-bold text-emerald-300">broto1 · Alpha Hunter</div>
                  <div className="text-[10px] text-slate-400">Online Logistic + Quant</div>
                </div>
              </div>
              <div className="text-right font-mono">
                <div className="text-xs font-bold text-white">{cumulativeAcc.toFixed(1)}%</div>
                <div className="text-[9px] text-slate-500">Akurasi</div>
              </div>
            </div>

            <div className="space-y-1.5">
              {WEIGHT_LABELS.map(({ key, label }) => {
                const wVal = state.broto1Weights[key];
                const pct = Math.min(100, (Math.abs(wVal) / 1.8) * 100);
                return (
                  <div key={key} className="space-y-0.5 text-[10px]">
                    <div className="flex justify-between text-slate-300">
                      <span>{label}</span>
                      <span
                        className={`font-mono ${
                          wVal >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {wVal >= 0 ? '+' : ''}
                        {wVal.toFixed(2)}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          wVal >= 0 ? 'bg-emerald-400' : 'bg-rose-400'
                        }`}
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-1 flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
              <span>LR: {state.learningRate.toFixed(2)}</span>
              <input
                type="range"
                min={0.02}
                max={0.2}
                step={0.01}
                value={state.learningRate}
                onChange={e => handleLearningRate(Number(e.target.value))}
                className="flex-1 accent-emerald-400"
              />
              <select
                value={intervalSec}
                onChange={e => setIntervalSec(Number(e.target.value))}
                className="bg-[#05070c] border border-white/[0.08] rounded px-1.5 py-0.5 text-slate-300"
                aria-label="Interval Auto-Learn"
              >
                <option value={8}>8d</option>
                <option value={12}>12d</option>
                <option value={20}>20d</option>
                <option value={30}>30d</option>
              </select>
            </div>
          </div>

          {/* broto2 — Risk Critic */}
          <div className="lg:col-span-4 rounded-lg border border-amber-400/25 bg-amber-500/[0.03] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-md bg-amber-400/20 border border-amber-400/40 flex items-center justify-center text-[#F5C451]">
                  <ShieldCheck size={14} />
                </div>
                <div>
                  <div className="text-xs font-bold text-[#F5C451]">broto2 · Risk Critic</div>
                  <div className="text-[10px] text-slate-400">Mode: {state.riskMode}</div>
                </div>
              </div>
              <div className="flex items-center gap-1 text-[9px] font-mono">
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                  OK:{state.broto2Approved}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-amber-400/15 text-[#F5C451]">
                  0.5x:{state.broto2SizeDown}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300">
                  V:{state.broto2Vetoed}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              {[
                { label: 'Penalti Volatilitas', val: state.broto2Params.volatilityPenalty, max: 2 },
                { label: 'Penalti Funding Panas', val: state.broto2Params.fundingHeatPenalty, max: 2 },
                { label: 'Penalti Counter-Trend', val: state.broto2Params.counterTrendPenalty, max: 2 },
                { label: 'Bobot Risiko Drawdown', val: state.broto2Params.drawdownRiskWeight, max: 2 },
                { label: 'Ambang Lolos Konsensus', val: state.broto2Params.approvalThreshold, max: 90 },
              ].map(row => {
                const pct = Math.min(100, (row.val / row.max) * 100);
                return (
                  <div key={row.label} className="space-y-0.5 text-[10px]">
                    <div className="flex justify-between text-slate-300">
                      <span>{row.label}</span>
                      <span className="font-mono text-[#F5C451]">
                        {row.max > 10 ? Math.round(row.val) : row.val.toFixed(2)}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-400 transition-all"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Recharts Learning Curve */}
          <div className="lg:col-span-4 rounded-lg border border-white/[0.08] bg-[#080b12] p-3 flex flex-col">
            <div className="flex items-center justify-between text-[11px] mb-2">
              <span className="font-semibold text-white inline-flex items-center gap-1.5">
                <Activity size={12} className="text-sky-400" />
                Kurva Belajar
              </span>
              <div className="flex items-center gap-2 text-[9px] font-mono">
                <span className="text-emerald-400">● B1</span>
                <span className="text-[#F5C451]">● B2</span>
                <span className="text-sky-400">● Kon</span>
              </div>
            </div>
            <div className="h-[155px] w-full">
              {state.history.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={state.history}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis
                      dataKey="round"
                      tick={{ fontSize: 9, fill: '#64748b' }}
                      tickFormatter={v => `#${v}`}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fontSize: 9, fill: '#64748b' }}
                      width={26}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0b0f17',
                        borderColor: 'rgba(255,255,255,0.14)',
                        borderRadius: '8px',
                        fontSize: '11px',
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="broto1Acc"
                      name="broto1 Akurasi %"
                      stroke="#34d399"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="broto2Safety"
                      name="broto2 Keamanan"
                      stroke="#F5C451"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="consensusScore"
                      name="Konsensus"
                      stroke="#38bdf8"
                      strokeWidth={1.5}
                      strokeDasharray="3 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-[11px] text-slate-500">
                  Menunggu candle live...
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
