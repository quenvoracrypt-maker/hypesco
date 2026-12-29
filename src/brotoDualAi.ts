export interface BrotoFeatureVector {
  trendSma: number; // -1..+1
  momentumRsi: number; // -1..+1
  orderflowBias: number; // -1..+1
  whaleBias: number; // -1..+1
  fundingEdge: number; // -1..+1
}

export interface BrotoWeights {
  trendSma: number;
  momentumRsi: number;
  orderflowBias: number;
  whaleBias: number;
  fundingEdge: number;
  bias: number;
}

export interface BrotoCriticParams {
  volatilityPenalty: number; // 0.1..2.0
  fundingHeatPenalty: number; // 0.1..2.0
  counterTrendPenalty: number; // 0.1..2.0
  drawdownRiskWeight: number; // 0.1..2.0
  approvalThreshold: number; // 50..85
}

export type BrotoAction = 'LONG' | 'SHORT' | 'WAIT';
export type BrotoVerdict = 'APPROVE' | 'SIZE_DOWN' | 'VETO';
export type BrotoRiskMode = 'conservative' | 'balanced' | 'aggressive';
export type BrotoEntryType = 'MARKET' | 'LIMIT_PULLBACK' | 'WAIT_CONFIRMATION';

export interface BrotoPyTorchGate {
  connected: boolean;
  authorizedSide: BrotoAction;
  status: 'RELEASED' | 'HOLD' | 'LOCKED';
  score: number;
  sigmoidPct: number;
  weightHash?: string;
  reason: string;
}

export interface BrotoEntryPlan {
  coin: string;
  tf: string;
  side: BrotoAction;
  entryType: BrotoEntryType;
  entryPx: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  slPx: number;
  tpPx: number;
  breakevenPx: number;
  leverage: number;
  rr: number;
  confidencePct: number;
  invalidationText: string;
  reasons: string[];
  accessGranted: boolean;
  pytorchStatus: 'RELEASED' | 'HOLD' | 'LOCKED';
}

export interface BrotoMessage {
  id: string;
  round: number;
  timeMs: number;
  from: 'pytorch' | 'broto1' | 'broto2' | 'consensus' | 'user';
  to: 'pytorch' | 'broto2' | 'broto1' | 'system' | 'all';
  kind:
    | 'OTORISASI_SIGNAL'
    | 'PROPOSAL'
    | 'AUDIT_RISIKO'
    | 'BALASAN_B1'
    | 'EKSEKUSI_SIGNAL'
    | 'AKSES_DIKUNCI'
    | 'KONSENSUS'
    | 'KOREKSI_BOBOT'
    | 'USER_PROMPT';
  coin: string;
  text: string;
  verdict?: BrotoVerdict;
  action?: BrotoAction;
  score?: number;
  replyToId?: string;
}

export interface BrotoHistoryPoint {
  round: number;
  broto1Acc: number;
  broto2Safety: number;
  consensusScore: number;
  loss: number;
}

export interface BrotoDualState {
  round: number;
  learningRate: number;
  riskMode: BrotoRiskMode;
  broto1Weights: BrotoWeights;
  broto2Params: BrotoCriticParams;
  broto1Correct: number;
  broto1Total: number;
  broto2Approved: number;
  broto2SizeDown: number;
  broto2Vetoed: number;
  lastConsensus: {
    coin: string;
    tf: string;
    action: BrotoAction;
    verdict: BrotoVerdict;
    broto1Score: number;
    broto2RiskScore: number;
    consensusScore: number;
    sizeMultiplier: 0 | 0.5 | 1;
    summary: string;
    topDriver: string;
    updatedAtMs: number;
    entryPlan?: BrotoEntryPlan;
    pytorchGate?: BrotoPyTorchGate;
  } | null;
  history: BrotoHistoryPoint[];
  messages: BrotoMessage[];
  lastTrainedTradeCount: number;
}

export interface BrotoLiveInput {
  coin: string;
  tf: string;
  midPrice: number;
  pytorchScore: number; // 0..100
  smaSignal: 0 | 1;
  alphaPct: number;
  bestBid: number;
  bestAsk: number;
  bidVolTop: number;
  askVolTop: number;
  fundingAprPct: number;
  whaleBias: number; // -1..+1
  closes: number[];
  maxDdRoePct: number;
  targetTpRoePct: number;
  breakevenRoePct: number;
  recentClosedTrades: Array<{
    side: 'LONG' | 'SHORT';
    closeReason?: string;
    realizedRoePct?: number;
    pytorchScore: number;
    smaSignal: 0 | 1;
  }>;
  recentLossStreak: number;
  pytorchOnline?: boolean;
  pytorchSigmoidPct?: number;
  pytorchFusionSide?: 'LONG' | 'SHORT' | null;
  pytorchGateReason?: string;
  pytorchWeightHash?: string;
}

export const INITIAL_BROTO_STATE: BrotoDualState = {
  round: 0,
  learningRate: 0.08,
  riskMode: 'balanced',
  broto1Weights: {
    trendSma: 0.92,
    momentumRsi: 0.64,
    orderflowBias: 0.58,
    whaleBias: 0.52,
    fundingEdge: 0.36,
    bias: 0.0,
  },
  broto2Params: {
    volatilityPenalty: 0.72,
    fundingHeatPenalty: 0.65,
    counterTrendPenalty: 0.85,
    drawdownRiskWeight: 0.9,
    approvalThreshold: 62,
  },
  broto1Correct: 0,
  broto1Total: 0,
  broto2Approved: 0,
  broto2SizeDown: 0,
  broto2Vetoed: 0,
  lastConsensus: null,
  history: [],
  messages: [],
  lastTrainedTradeCount: 0,
};

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-clamp(x, -12, 12)));
}

function computeRsi(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function computeRealizedVolPct(closes: number[]): number {
  if (closes.length < 10) return 1.2;
  const rets: number[] = [];
  for (let i = Math.max(1, closes.length - 20); i < closes.length; i++) {
    if (closes[i - 1] > 0) rets.push((closes[i] - closes[i - 1]) / closes[i - 1]);
  }
  if (!rets.length) return 1.2;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
  return clamp(Math.sqrt(variance) * 100, 0.1, 15);
}

export function extractBrotoFeatures(input: BrotoLiveInput): {
  features: BrotoFeatureVector;
  rsi: number;
  volPct: number;
  spreadBps: number;
} {
  const closes = input.closes.filter(n => n > 0);
  const rsi = computeRsi(closes, 14);
  const volPct = computeRealizedVolPct(closes);

  const smaDir = input.smaSignal === 1 ? 1 : -1;
  const alphaBoost = clamp(input.alphaPct / 40, -0.35, 0.35);
  const trendSma = clamp(smaDir * 0.65 + alphaBoost, -1, 1);

  const momentumRsi = clamp((rsi - 50) / 25, -1, 1);

  const totalBook = input.bidVolTop + input.askVolTop;
  const orderflowBias = totalBook > 0 ? clamp((input.bidVolTop - input.askVolTop) / totalBook, -1, 1) : 0;

  const whaleBias = clamp(input.whaleBias, -1, 1);

  // Contrarian edge: very hot funding (> +35% APR) cools longs; deeply negative funding lifts longs
  const fundingEdge = clamp(-input.fundingAprPct / 60, -1, 1);

  const spreadBps =
    input.midPrice > 0 && input.bestAsk > input.bestBid && input.bestBid > 0
      ? ((input.bestAsk - input.bestBid) / input.midPrice) * 10000
      : 1.5;

  return {
    features: { trendSma, momentumRsi, orderflowBias, whaleBias, fundingEdge },
    rsi,
    volPct,
    spreadBps,
  };
}

function getFeatureLabel(key: keyof BrotoFeatureVector): string {
  switch (key) {
    case 'trendSma': return 'Tren SMA Quant';
    case 'momentumRsi': return 'Momentum RSI';
    case 'orderflowBias': return 'Orderflow L2';
    case 'whaleBias': return 'Arus Whale';
    case 'fundingEdge': return 'Edge Funding';
  }
}

export function runBrotoAutoLearnRound(
  prev: BrotoDualState,
  input: BrotoLiveInput
): BrotoDualState {
  const nextRound = prev.round + 1;
  const lr = clamp(prev.learningRate, 0.01, 0.25);
  const nowMs = Date.now();

  const { features, rsi, volPct, spreadBps } = extractBrotoFeatures(input);
  const w = { ...prev.broto1Weights };
  const c = { ...prev.broto2Params };

  // Evaluate broto1 online score on current live features
  const zNow =
    w.trendSma * features.trendSma +
    w.momentumRsi * features.momentumRsi +
    w.orderflowBias * features.orderflowBias +
    w.whaleBias * features.whaleBias +
    w.fundingEdge * features.fundingEdge +
    w.bias;
  const probBull = sigmoid(zNow);
  const broto1RawScore = Math.round(probBull * 100);
  // Blend gently with live PyTorch score so broto1 stays aligned with site quant system
  const broto1Score = Math.round(broto1RawScore * 0.65 + input.pytorchScore * 0.35);

  const proposalSide: BrotoAction =
    broto1Score >= 58 ? 'LONG' : broto1Score <= 42 ? 'SHORT' : 'WAIT';

  const contributions: Array<{ key: keyof BrotoFeatureVector; val: number }> = [
    { key: 'trendSma', val: w.trendSma * features.trendSma },
    { key: 'momentumRsi', val: w.momentumRsi * features.momentumRsi },
    { key: 'orderflowBias', val: w.orderflowBias * features.orderflowBias },
    { key: 'whaleBias', val: w.whaleBias * features.whaleBias },
    { key: 'fundingEdge', val: w.fundingEdge * features.fundingEdge },
  ];
  contributions.sort((a, b) => Math.abs(b.val) - Math.abs(a.val));
  const topDriverKey = contributions[0]?.key ?? 'trendSma';
  const topDriverLabel = getFeatureLabel(topDriverKey);

  // Train broto1 using REAL rolling historical candle bars (online logistic step)
  const closes = input.closes.filter(n => n > 0);
  let correctHits = 0;
  let sampleCount = 0;
  let lossSum = 0;

  const startIdx = Math.max(21, closes.length - 28);
  for (let i = startIdx; i < closes.length - 3; i++) {
    const px = closes[i];
    const futurePx = closes[i + 3];
    if (px <= 0 || futurePx <= 0) continue;
    const label = futurePx > px ? 1 : 0;
    const ret3 = (closes[i] - closes[i - 3]) / closes[i - 3];
    const ret8 = (closes[i] - closes[i - 8]) / closes[i - 8];
    const fTrend = clamp(ret8 * 25, -1, 1);
    const fMom = clamp(ret3 * 35, -1, 1);

    const predZ =
      w.trendSma * fTrend +
      w.momentumRsi * fMom +
      w.orderflowBias * features.orderflowBias * 0.25 +
      w.whaleBias * features.whaleBias * 0.25 +
      w.fundingEdge * features.fundingEdge * 0.2 +
      w.bias;
    const predP = sigmoid(predZ);
    const err = label - predP;

    lossSum += -(label * Math.log(Math.max(1e-6, predP)) + (1 - label) * Math.log(Math.max(1e-6, 1 - predP)));
    if ((predP >= 0.5 ? 1 : 0) === label) correctHits += 1;
    sampleCount += 1;

    // L2-regularized stochastic gradient update
    const l2 = 0.008;
    w.trendSma = clamp(w.trendSma + lr * (err * fTrend - l2 * w.trendSma), -1.8, 1.8);
    w.momentumRsi = clamp(w.momentumRsi + lr * (err * fMom - l2 * w.momentumRsi), -1.8, 1.8);
    w.orderflowBias = clamp(w.orderflowBias + lr * 0.25 * (err * features.orderflowBias - l2 * w.orderflowBias), -1.8, 1.8);
    w.whaleBias = clamp(w.whaleBias + lr * 0.25 * (err * features.whaleBias - l2 * w.whaleBias), -1.8, 1.8);
    w.fundingEdge = clamp(w.fundingEdge + lr * 0.2 * (err * features.fundingEdge - l2 * w.fundingEdge), -1.8, 1.8);
    w.bias = clamp(w.bias + lr * 0.35 * err, -0.6, 0.6);
  }

  // Extra reinforcement step from actual closed paper-trades if new trades completed
  let tradeNote = '';
  const closedCount = input.recentClosedTrades.length;
  if (closedCount > prev.lastTrainedTradeCount) {
    const newest = input.recentClosedTrades[0];
    if (newest) {
      const won = (newest.realizedRoePct ?? 0) > 0;
      const delta = won ? lr * 0.6 : -lr * 0.8;
      w.trendSma = clamp(w.trendSma + delta * (newest.smaSignal === 1 ? 0.5 : -0.5), -1.8, 1.8);
      if (!won) {
        c.drawdownRiskWeight = clamp(c.drawdownRiskWeight + 0.08, 0.2, 2.0);
        c.approvalThreshold = clamp(c.approvalThreshold + 1.5, 52, 82);
        tradeNote = `Koreksi dari trade terakhir (${newest.closeReason ?? 'LOSS'} ${(newest.realizedRoePct ?? 0).toFixed(1)}%): proteksi drawdown broto2 diperketat.`;
      } else {
        c.approvalThreshold = clamp(c.approvalThreshold - 0.8, 52, 82);
        tradeNote = `Reward dari trade profit (${newest.closeReason ?? 'WIN'} +${(newest.realizedRoePct ?? 0).toFixed(1)}%): kepercayaan model dinaikkan.`;
      }
    }
  }

  // ---------- AI PyTorch Gatekeeper Authorization Check ----------
  const pytorchConnected =
    input.pytorchOnline !== false &&
    Number.isFinite(input.pytorchScore) &&
    input.midPrice > 0;
  const pytorchSigmoid = clamp(input.pytorchSigmoidPct ?? input.pytorchScore, 0, 100);
  const pytorchAuthorizedSide: BrotoAction = !pytorchConnected
    ? 'WAIT'
    : input.pytorchFusionSide === 'LONG' || input.pytorchFusionSide === 'SHORT'
    ? input.pytorchFusionSide
    : input.pytorchScore >= 58
    ? 'LONG'
    : input.pytorchScore <= 42
    ? 'SHORT'
    : 'WAIT';

  const hasPyTorchDirection =
    pytorchConnected && (pytorchAuthorizedSide === 'LONG' || pytorchAuthorizedSide === 'SHORT');

  // ---------- broto2 (Risk & Regime Critic) audits broto1's proposal ----------
  const modeShift =
    prev.riskMode === 'conservative'
      ? { threshDelta: 8, penaltyMult: 1.25, maxLev: 5 }
      : prev.riskMode === 'aggressive'
      ? { threshDelta: -7, penaltyMult: 0.78, maxLev: 12 }
      : { threshDelta: 0, penaltyMult: 1.0, maxLev: 8 };

  let riskPenalty = 0;
  const riskReasons: string[] = [];

  if (!pytorchConnected) {
    riskPenalty += 75;
    riskReasons.push('AI PyTorch terputus (akses LONG/SHORT terkunci)');
  } else if (!hasPyTorchDirection) {
    riskPenalty += 22;
    riskReasons.push(`AI PyTorch masih netral (${Math.round(input.pytorchScore)}/100)`);
  } else if (proposalSide !== 'WAIT' && proposalSide !== pytorchAuthorizedSide) {
    riskPenalty += 26 * modeShift.penaltyMult;
    riskReasons.push(`usulan broto1 (${proposalSide}) tidak selaras otorisasi AI PyTorch (${pytorchAuthorizedSide})`);
  }

  if (volPct > 2.2) {
    const p = (volPct - 2.0) * 6.5 * c.volatilityPenalty * modeShift.penaltyMult;
    riskPenalty += p;
    riskReasons.push(`volatilitas tinggi ${volPct.toFixed(2)}%`);
  }
  if (spreadBps > 6) {
    riskPenalty += 8 * modeShift.penaltyMult;
    riskReasons.push(`spread lebar ${spreadBps.toFixed(1)} bps`);
  }
  if (
    (proposalSide === 'LONG' && input.fundingAprPct > 35) ||
    (proposalSide === 'SHORT' && input.fundingAprPct < -25)
  ) {
    const p = 14 * c.fundingHeatPenalty * modeShift.penaltyMult;
    riskPenalty += p;
    riskReasons.push(`funding padat ${input.fundingAprPct.toFixed(1)}% APR`);
  }
  const counterTrend =
    (proposalSide === 'LONG' && input.smaSignal === 0) ||
    (proposalSide === 'SHORT' && input.smaSignal === 1);
  if (counterTrend) {
    const p = 18 * c.counterTrendPenalty * modeShift.penaltyMult;
    riskPenalty += p;
    riskReasons.push('berlawanan arah SMA quant');
  }
  if (input.recentLossStreak >= 2) {
    const p = input.recentLossStreak * 5 * c.drawdownRiskWeight * modeShift.penaltyMult;
    riskPenalty += p;
    riskReasons.push(`streak rugi ${input.recentLossStreak}x`);
  }

  const strengthFromNeutral = Math.abs(broto1Score - 50) * 2; // 0..100
  const broto2SafetyScore = Math.round(clamp(100 - riskPenalty, 5, 100));
  const consensusScore = Math.round(
    clamp(
      broto1Score * 0.62 + (proposalSide === 'SHORT' ? 100 - broto2SafetyScore : broto2SafetyScore) * 0.38,
      0,
      100
    )
  );
  const conviction = Math.round(clamp(strengthFromNeutral * 0.55 + broto2SafetyScore * 0.45, 0, 100));
  const effectiveThreshold = clamp(c.approvalThreshold + modeShift.threshDelta, 48, 86);

  let verdict: BrotoVerdict = 'APPROVE';
  let sizeMultiplier: 0 | 0.5 | 1 = 1;
  let finalAction: BrotoAction = proposalSide;
  let pytorchStatus: 'RELEASED' | 'HOLD' | 'LOCKED' = 'RELEASED';

  // STRICT RULE: Without AI PyTorch online & authorizing a direction, broto1 & broto2 CANNOT output LONG/SHORT
  if (!pytorchConnected) {
    verdict = 'VETO';
    sizeMultiplier = 0;
    finalAction = 'WAIT';
    pytorchStatus = 'LOCKED';
  } else if (!hasPyTorchDirection) {
    verdict = 'VETO';
    sizeMultiplier = 0;
    finalAction = 'WAIT';
    pytorchStatus = 'HOLD';
  } else if (proposalSide !== 'WAIT' && proposalSide !== pytorchAuthorizedSide) {
    verdict = 'VETO';
    sizeMultiplier = 0;
    finalAction = 'WAIT';
    pytorchStatus = 'HOLD';
  } else if (broto2SafetyScore < 42 || conviction < effectiveThreshold - 10) {
    verdict = 'VETO';
    sizeMultiplier = 0;
    finalAction = 'WAIT';
    pytorchStatus = 'HOLD';
  } else if (broto2SafetyScore < 68 || conviction < effectiveThreshold || counterTrend) {
    verdict = 'SIZE_DOWN';
    sizeMultiplier = 0.5;
    finalAction = pytorchAuthorizedSide;
    pytorchStatus = 'RELEASED';
  } else {
    verdict = 'APPROVE';
    sizeMultiplier = 1;
    finalAction = pytorchAuthorizedSide;
    pytorchStatus = 'RELEASED';
  }

  const accessGranted = pytorchStatus === 'RELEASED' && (finalAction === 'LONG' || finalAction === 'SHORT');

  const pytorchGate: BrotoPyTorchGate = {
    connected: pytorchConnected,
    authorizedSide: pytorchAuthorizedSide,
    status: pytorchStatus,
    score: Math.round(input.pytorchScore),
    sigmoidPct: +pytorchSigmoid.toFixed(1),
    weightHash: input.pytorchWeightHash,
    reason: !pytorchConnected
      ? 'Koneksi AI PyTorch terputus — akses rekomendasi LONG/SHORT dicabut sementara.'
      : !hasPyTorchDirection
      ? input.pytorchGateReason || `AI PyTorch belum membuka sinyal arah (skor ${Math.round(input.pytorchScore)}/100 netral).`
      : accessGranted
      ? `AI PyTorch merilis izin eksekusi ${finalAction} (${sizeMultiplier}x) untuk ${input.coin}.`
      : `AI PyTorch menahan izin eksekusi karena audit broto2 / keselarasan arah belum terpenuhi.`,
  };

  // Adaptive leverage capped by volatility and riskMode
  const rawLev = volPct > 4 ? 3 : volPct > 2.5 ? 5 : volPct > 1.5 ? 7 : 10;
  const leverage = Math.max(2, Math.min(modeShift.maxLev, rawLev));

  const entryType: BrotoEntryType =
    !accessGranted || finalAction === 'WAIT'
      ? 'WAIT_CONFIRMATION'
      : verdict === 'APPROVE' && volPct <= 2.4 && spreadBps <= 6
      ? 'MARKET'
      : 'LIMIT_PULLBACK';

  const mid = input.midPrice > 0 ? input.midPrice : 0;
  const pullbackPct = entryType === 'LIMIT_PULLBACK' ? clamp(volPct * 0.25, 0.12, 0.8) / 100 : 0;
  const entryPx =
    mid > 0
      ? finalAction === 'LONG'
        ? mid * (1 - pullbackPct)
        : finalAction === 'SHORT'
        ? mid * (1 + pullbackPct)
        : mid
      : 0;
  const zoneHalf = Math.max(0.0008, Math.min(0.004, (volPct / 100) * 0.18));
  const entryZoneLow = entryPx > 0 ? entryPx * (1 - zoneHalf) : 0;
  const entryZoneHigh = entryPx > 0 ? entryPx * (1 + zoneHalf) : 0;

  const slMovePct = (input.maxDdRoePct / 100) / Math.max(1, leverage);
  const tpMovePct = (input.targetTpRoePct / 100) / Math.max(1, leverage);
  const beMovePct = (input.breakevenRoePct / 100) / Math.max(1, leverage);

  const planSide: 'LONG' | 'SHORT' =
    finalAction === 'SHORT' || (finalAction === 'WAIT' && pytorchAuthorizedSide === 'SHORT') ? 'SHORT' : 'LONG';
  const slPx = entryPx > 0 ? (planSide === 'LONG' ? entryPx * (1 - slMovePct) : entryPx * (1 + slMovePct)) : 0;
  const tpPx = entryPx > 0 ? (planSide === 'LONG' ? entryPx * (1 + tpMovePct) : entryPx * (1 - tpMovePct)) : 0;
  const breakevenPx =
    entryPx > 0 ? (planSide === 'LONG' ? entryPx * (1 + beMovePct) : entryPx * (1 - beMovePct)) : 0;

  const invalidationText = !pytorchConnected
    ? `AKSES DIKUNCI: Aktifkan / sambungkan kembali AI PyTorch agar broto1 dan broto2 dapat mengusulkan posisi LONG atau SHORT real-time.`
    : !accessGranted
    ? `Menunggu izin rilis AI PyTorch (${pytorchAuthorizedSide === 'WAIT' ? 'skor PyTorch masih netral' : `selaraskan arah ${pytorchAuthorizedSide} & audit broto2`}).`
    : finalAction === 'LONG'
    ? `Batal jika harga close menembus bawah ${fmtPriceCompact(slPx)} atau AI PyTorch mencabut sinyal LONG.`
    : `Batal jika harga close menembus atas ${fmtPriceCompact(slPx)} atau AI PyTorch mencabut sinyal SHORT.`;

  const reasons: string[] = [
    `Otorisasi AI PyTorch: ${pytorchStatus} (${pytorchConnected ? `skor ${Math.round(input.pytorchScore)}/100 · sigmoid ${pytorchSigmoid.toFixed(1)}% · arah ${pytorchAuthorizedSide}` : 'OFFLINE / TERPUTUS'})`,
    `Driver broto1: ${topDriverLabel} (skor ${broto1Score}/100, RSI ${rsi.toFixed(1)}, SMA Quant ${input.smaSignal === 1 ? 'BULL' : 'BEAR'})`,
    `Audit Risiko broto2: Skor aman ${broto2SafetyScore}/100 (Vol ${volPct.toFixed(2)}%, spread ${spreadBps.toFixed(1)} bps, funding ${input.fundingAprPct.toFixed(1)}% APR, whale ${(features.whaleBias * 100).toFixed(0)}%)`,
  ];

  const entryPlan: BrotoEntryPlan = {
    coin: input.coin,
    tf: input.tf,
    side: finalAction,
    entryType,
    entryPx,
    entryZoneLow,
    entryZoneHigh,
    slPx,
    tpPx,
    breakevenPx,
    leverage,
    rr: input.maxDdRoePct > 0 ? +(input.targetTpRoePct / input.maxDdRoePct).toFixed(2) : 2,
    confidencePct: accessGranted ? conviction : 0,
    invalidationText,
    reasons,
    accessGranted,
    pytorchStatus,
  };

  // broto2 gently tunes its own caution parameters over rounds
  if (verdict === 'VETO' && pytorchConnected && volPct < 1.2 && !counterTrend) {
    c.volatilityPenalty = clamp(c.volatilityPenalty - 0.015, 0.25, 1.8);
  } else if (riskPenalty > 25 && pytorchConnected) {
    c.drawdownRiskWeight = clamp(c.drawdownRiskWeight + 0.01, 0.25, 1.8);
  }

  const avgLoss = sampleCount > 0 ? lossSum / sampleCount : 0.65;
  const roundAcc = sampleCount > 0 ? (correctHits / sampleCount) * 100 : 50;

  const newTotal = prev.broto1Total + sampleCount;
  const newCorrect = prev.broto1Correct + correctHits;
  const cumulativeAcc = newTotal > 0 ? (newCorrect / newTotal) * 100 : roundAcc;

  // Build authentic 5-turn 3-AI live communication: AI PyTorch <-> broto1 <-> broto2
  const ptAuthId = `pt-auth-${nextRound}-${nowMs}`;
  const b1Id = `b1-${nextRound}-${nowMs}`;
  const b2Id = `b2-${nextRound}-${nowMs}`;
  const b1ReplyId = `b1r-${nextRound}-${nowMs}`;
  const ptFinalId = `pt-fin-${nextRound}-${nowMs}`;

  const hashSuffix = input.pytorchWeightHash ? ` [hash:${input.pytorchWeightHash.slice(0, 8)}]` : '';

  const ptAuthText = !pytorchConnected
    ? `AKSES DIKUNCI: Koneksi AI PyTorch (eksekusi sinyal real-time) terputus untuk ${input.coin} (${input.tf}). broto1 & broto2 DILARANG memberi rekomendasi LONG atau SHORT sampai AI PyTorch online kembali.`
    : hasPyTorchDirection
    ? `Broadcast sinyal real-time ${input.coin} (${input.tf})${hashSuffix}: skor ${Math.round(input.pytorchScore)}/100 (sigmoid ${pytorchSigmoid.toFixed(1)}%). Saya membuka akses arah ${pytorchAuthorizedSide}. broto1 silakan olah setup, broto2 silakan audit risikonya!`
    : `Update sinyal real-time ${input.coin} (${input.tf})${hashSuffix}: skor ${Math.round(input.pytorchScore)}/100 masih netral. Akses rekomendasi LONG/SHORT ditahan sementara — broto1 & broto2 hanya boleh memantau (WAIT).`;

  const proposalText = !pytorchConnected
    ? `Siap AI PyTorch — karena feed eksekusi terputus, gue (broto1) nggak punya akses buat lempar saran LONG/SHORT. Gue tetap auto-learn diam-diam dari ${sampleCount} bar terbaru (${cumulativeAcc.toFixed(1)}%).`
    : !hasPyTorchDirection
    ? `Diterima AI PyTorch. Sinyal utama belum terbuka (HOLD), jadi gue tahan usulan arah walau driver utama ${topDriverLabel} (RSI ${rsi.toFixed(1)}, skor gue ${broto1Score}/100).`
    : `Siap AI PyTorch! Gue (broto1) nerima akses ${pytorchAuthorizedSide} di ${input.coin} @ ${fmtPriceCompact(entryPx)} (skor ${broto1Score}/100, motor: ${topDriverLabel}, RSI ${rsi.toFixed(1)}). broto2 tolong audit risiko TP ${fmtPriceCompact(tpPx)} / SL ${fmtPriceCompact(slPx)} (${leverage}x).`;

  const reasonStr = riskReasons.length ? riskReasons.join(', ') : 'rezim market rapi & risiko drawdown aman';
  const auditText = !pytorchConnected
    ? `Terkonfirmasi broto1 & AI PyTorch: izin eksekusi terkunci (LOCKED). Tidak ada posisi LONG/SHORT yang boleh diterbitkan tanpa sinyal live AI PyTorch.`
    : verdict === 'APPROVE'
    ? `Audit LOLOS (${broto2SafetyScore}/100 · mode ${prev.riskMode}): ${reasonStr} & selaras arah ${pytorchAuthorizedSide} AI PyTorch. Rekomendasi ukuran 1.0x dengan auto BE di ${fmtPriceCompact(breakevenPx)}.`
    : verdict === 'SIZE_DOWN'
    ? `Lampu kuning (${broto2SafetyScore}/100): ${reasonStr}. Tetap selaras ${pytorchAuthorizedSide} AI PyTorch, tapi ukuran wajib turun ke 0.5x di ${fmtPriceCompact(entryZoneLow)}–${fmtPriceCompact(entryZoneHigh)}.`
    : `Veto (${broto2SafetyScore}/100): ${reasonStr}. Minta AI PyTorch menahan rilis eksekusi (HOLD) biar modal tetap aman.`;

  const rebuttalText = accessGranted
    ? `Siap broto2! Rencana ${finalAction} ${entryType} @ ${fmtPriceCompact(entryPx)} (${sizeMultiplier}x) gue kirim balik ke AI PyTorch buat rilis sinyal eksekusi real-time.`
    : `Oke broto2, gue ikut kunci posisi ke WAIT. Menunggu otorisasi penuh dari AI PyTorch di ronde berikutnya.`;

  const ptFinalText = !pytorchConnected
    ? `Ronde #${nextRound} · AI PyTorch [LOCKED]: Tidak ada sinyal posisi LONG/SHORT yang dirilis.`
    : accessGranted
    ? `Ronde #${nextRound} · AI PyTorch [RELEASED]: Izin eksekusi ${finalAction} (${entryType} · ${sizeMultiplier}x · Lev ${leverage}x · Entry ${fmtPriceCompact(entryPx)} · SL ${fmtPriceCompact(slPx)} · TP ${fmtPriceCompact(tpPx)}) RESMI AKTIF.` +
      (tradeNote ? ` ${tradeNote}` : '')
    : `Ronde #${nextRound} · AI PyTorch [HOLD]: Sinyal eksekusi belum dirilis (${reasonStr}). Posisi tetap WAIT.` +
      (tradeNote ? ` ${tradeNote}` : '');

  const newMessages: BrotoMessage[] = [
    {
      id: ptFinalId,
      round: nextRound,
      timeMs: nowMs + 4,
      from: 'pytorch',
      to: 'all',
      kind: !pytorchConnected ? 'AKSES_DIKUNCI' : tradeNote ? 'KOREKSI_BOBOT' : 'EKSEKUSI_SIGNAL',
      coin: input.coin,
      text: ptFinalText,
      verdict,
      action: finalAction,
      score: Math.round(input.pytorchScore),
      replyToId: b1ReplyId,
    },
    {
      id: b1ReplyId,
      round: nextRound,
      timeMs: nowMs + 3,
      from: 'broto1',
      to: 'pytorch',
      kind: 'BALASAN_B1',
      coin: input.coin,
      text: rebuttalText,
      action: finalAction,
      score: broto1Score,
      replyToId: b2Id,
    },
    {
      id: b2Id,
      round: nextRound,
      timeMs: nowMs + 2,
      from: 'broto2',
      to: 'broto1',
      kind: 'AUDIT_RISIKO',
      coin: input.coin,
      text: auditText,
      verdict,
      score: broto2SafetyScore,
      replyToId: b1Id,
    },
    {
      id: b1Id,
      round: nextRound,
      timeMs: nowMs + 1,
      from: 'broto1',
      to: 'broto2',
      kind: 'PROPOSAL',
      coin: input.coin,
      text: proposalText,
      action: accessGranted ? finalAction : 'WAIT',
      score: broto1Score,
      replyToId: ptAuthId,
    },
    {
      id: ptAuthId,
      round: nextRound,
      timeMs: nowMs,
      from: 'pytorch',
      to: 'all',
      kind: !pytorchConnected ? 'AKSES_DIKUNCI' : 'OTORISASI_SIGNAL',
      coin: input.coin,
      text: ptAuthText,
      action: pytorchAuthorizedSide,
      score: Math.round(input.pytorchScore),
    },
  ];

  const nextHistory: BrotoHistoryPoint[] = [
    ...prev.history.slice(-29),
    {
      round: nextRound,
      broto1Acc: +cumulativeAcc.toFixed(1),
      broto2Safety: broto2SafetyScore,
      consensusScore: accessGranted ? conviction : Math.round(broto2SafetyScore * 0.4),
      loss: +avgLoss.toFixed(3),
    },
  ];

  return {
    round: nextRound,
    learningRate: lr,
    riskMode: prev.riskMode,
    broto1Weights: w,
    broto2Params: c,
    broto1Correct: newCorrect,
    broto1Total: newTotal,
    broto2Approved: prev.broto2Approved + (verdict === 'APPROVE' ? 1 : 0),
    broto2SizeDown: prev.broto2SizeDown + (verdict === 'SIZE_DOWN' ? 1 : 0),
    broto2Vetoed: prev.broto2Vetoed + (verdict === 'VETO' ? 1 : 0),
    lastConsensus: {
      coin: input.coin,
      tf: input.tf,
      action: finalAction,
      verdict,
      broto1Score,
      broto2RiskScore: broto2SafetyScore,
      consensusScore,
      sizeMultiplier,
      summary: accessGranted
        ? `${finalAction} · ${verdict} (${sizeMultiplier}x)`
        : !pytorchConnected
        ? 'WAIT · AKSES AI PYTORCH DIKUNCI'
        : 'WAIT · MENUNGGU IZIN AI PYTORCH',
      topDriver: topDriverLabel,
      updatedAtMs: nowMs,
      entryPlan,
      pytorchGate,
    },
    history: nextHistory,
    messages: [...newMessages, ...prev.messages].slice(0, 75),
    lastTrainedTradeCount: closedCount,
  };
}

export function fmtPriceCompact(px: number): string {
  if (!Number.isFinite(px) || px <= 0) return '—';
  if (px >= 1000) return `$${px.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (px >= 1) return `$${px.toFixed(3)}`;
  return `$${px.toFixed(5)}`;
}

/**
 * Interactive 3-AI council (AI PyTorch + broto1 + broto2).
 * If AI PyTorch is disconnected, broto1 and broto2 refuse to give LONG/SHORT calls and explain why.
 */
export function askBrotoCouncil(
  prev: BrotoDualState,
  input: BrotoLiveInput,
  questionRaw: string
): BrotoDualState {
  const question = questionRaw.trim().slice(0, 220);
  if (!question) return prev;

  const qLower = question.toLowerCase();
  const afterRound = runBrotoAutoLearnRound(prev, input);
  const nowMs = Date.now();
  const c = afterRound.lastConsensus;
  const gate = c?.pytorchGate;
  const plan = c?.entryPlan;
  const { features, rsi, volPct, spreadBps } = extractBrotoFeatures(input);

  const userMsgId = `usr-${afterRound.round}-${nowMs}`;
  const ptMsgId = `ptq-${afterRound.round}-${nowMs}`;
  const b1MsgId = `b1q-${afterRound.round}-${nowMs}`;
  const b2MsgId = `b2q-${afterRound.round}-${nowMs}`;

  let ptReply: string;
  let b1Reply: string;
  let b2Reply: string;

  if (!gate?.connected) {
    ptReply = `Status saya saat ini OFFLINE / terputus. Sebelum AI PyTorch tersambung kembali, akses rekomendasi posisi LONG atau SHORT dikunci sepenuhnya.`;
    b1Reply = `Maaf bro, tanpa sinyal live dari AI PyTorch gue (broto1) nggak punya akses buat kasih saran posisi LONG atau SHORT real-time. Aktifkan lagi bridge AI PyTorch di atas ya!`;
    b2Reply = `Benar — dari sisi kontrol risiko (broto2), semua sinyal wajib melewati otorisasi AI PyTorch. Status sekarang: WAIT (LOCKED).`;
  } else if (qLower.includes('whale') || qLower.includes('funding')) {
    ptReply = `Otorisasi AI PyTorch: ${gate.status} (${gate.authorizedSide}, skor ${gate.score}/100, sigmoid ${gate.sigmoidPct}%). Silakan broto1 & broto2 jelaskan arus whale dan funding.`;
    b1Reply = `Arus besar ${input.coin}: Whale bias ${(features.whaleBias * 100).toFixed(0)}%, orderflow L2 ${(features.orderflowBias * 100).toFixed(0)}%, funding APR ${input.fundingAprPct.toFixed(1)}%. Skor gue: ${c?.broto1Score ?? 50}/100.`;
    b2Reply = `${Math.abs(input.fundingAprPct) > 30 ? `Hati-hati, funding ${input.fundingAprPct.toFixed(1)}% APR panas (rawan squeeze)!` : `Funding ${input.fundingAprPct.toFixed(1)}% APR tergolong sehat.`} Status akhir di bawah AI PyTorch: ${c?.action ?? 'WAIT'} (${c?.sizeMultiplier ?? 0}x) · SL ${fmtPriceCompact(plan?.slPx ?? 0)}.`;
  } else if (qLower.includes('scalp') || qLower.includes('ketat') || qLower.includes('risk') || qLower.includes('risiko')) {
    ptReply = `Mode eksekusi AI PyTorch: ${gate.status}. ${plan?.accessGranted ? `Izin ${plan.side} aktif — patuhi batas risiko ketat.` : `Izin arah belum dibuka, tahan posisi.`}`;
    b1Reply = `Untuk scalping ${input.coin} (${input.tf}), gunakan ${plan?.entryType ?? 'WAIT_CONFIRMATION'} di zona ${fmtPriceCompact(plan?.entryZoneLow ?? 0)}–${fmtPriceCompact(plan?.entryZoneHigh ?? 0)} (spread ${spreadBps.toFixed(1)} bps).`;
    b2Reply = `Leverage dibatasi maks ${Math.min(5, plan?.leverage ?? 5)}x, Auto BE di ${fmtPriceCompact(plan?.breakevenPx ?? 0)} (+${input.breakevenRoePct}% ROE), dan SL tegas ${fmtPriceCompact(plan?.slPx ?? 0)}.`;
  } else if (qLower.includes('kenapa') || qLower.includes('belum') || qLower.includes('wait') || qLower.includes('tahan') || qLower.includes('kunci')) {
    ptReply = `Alasan status AI PyTorch [${gate.status}]: ${gate.reason} (skor ${gate.score}/100, arah terotorisasi: ${gate.authorizedSide}).`;
    b1Reply = `Di sisi gue (broto1), skor teknikal ${c?.broto1Score ?? 50}/100 (RSI ${rsi.toFixed(1)}, SMA ${input.smaSignal === 1 ? 'BULL' : 'BEAR'}). Gue cuma boleh dorong ${gate.authorizedSide} kalau AI PyTorch sudah kasih lampu hijau.`;
    b2Reply = `Skor aman broto2 sekarang ${c?.broto2RiskScore ?? 50}/100 (vol ${volPct.toFixed(2)}%, spread ${spreadBps.toFixed(1)} bps, streak rugi ${input.recentLossStreak}x). ${plan?.accessGranted ? `Aman eksekusi ${c?.action} (${c?.sizeMultiplier}x).` : `Tetap WAIT biar disiplin modal.`}`;
  } else {
    ptReply = `Laporan eksekusi AI PyTorch untuk ${input.coin} (${input.tf}): status [${gate.status}], skor ${gate.score}/100 (sigmoid ${gate.sigmoidPct}%), arah terotorisasi ${gate.authorizedSide}.`;
    b1Reply = `Motor utama broto1: ${c?.topDriver ?? 'Tren SMA Quant'}, RSI ${rsi.toFixed(1)}, orderflow ${(features.orderflowBias * 100).toFixed(0)}%. Usulan: ${plan?.side ?? 'WAIT'} (${plan?.entryType ?? 'WAIT_CONFIRMATION'}) @ ${fmtPriceCompact(plan?.entryPx ?? 0)}.`;
    b2Reply = `Audit broto2: skor aman ${c?.broto2RiskScore ?? 50}/100 · Verdict ${c?.verdict ?? 'VETO'} (${c?.sizeMultiplier ?? 0}x, ${plan?.leverage ?? 5}x). SL ${fmtPriceCompact(plan?.slPx ?? 0)} | Auto BE ${fmtPriceCompact(plan?.breakevenPx ?? 0)} | TP ${fmtPriceCompact(plan?.tpPx ?? 0)}.`;
  }

  const interactiveMsgs: BrotoMessage[] = [
    {
      id: b2MsgId,
      round: afterRound.round,
      timeMs: nowMs + 30,
      from: 'broto2',
      to: 'all',
      kind: 'AUDIT_RISIKO',
      coin: input.coin,
      text: b2Reply,
      verdict: c?.verdict,
      score: c?.broto2RiskScore,
      replyToId: b1MsgId,
    },
    {
      id: b1MsgId,
      round: afterRound.round,
      timeMs: nowMs + 20,
      from: 'broto1',
      to: 'all',
      kind: 'BALASAN_B1',
      coin: input.coin,
      text: b1Reply,
      action: c?.action,
      score: c?.broto1Score,
      replyToId: ptMsgId,
    },
    {
      id: ptMsgId,
      round: afterRound.round,
      timeMs: nowMs + 10,
      from: 'pytorch',
      to: 'all',
      kind: gate?.connected ? 'OTORISASI_SIGNAL' : 'AKSES_DIKUNCI',
      coin: input.coin,
      text: ptReply,
      action: gate?.authorizedSide ?? 'WAIT',
      score: gate?.score ?? 0,
      replyToId: userMsgId,
    },
    {
      id: userMsgId,
      round: afterRound.round,
      timeMs: nowMs,
      from: 'user',
      to: 'all',
      kind: 'USER_PROMPT',
      coin: input.coin,
      text: question,
    },
  ];

  return {
    ...afterRound,
    messages: [...interactiveMsgs, ...afterRound.messages.slice(0, 70)].slice(0, 75),
  };
}


