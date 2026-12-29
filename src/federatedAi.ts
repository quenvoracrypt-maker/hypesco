import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type { CustomAiWeights, OnChainTrainedModel } from './indicators';
import { assertSiteOperationalForAction } from './securityGuard';

export interface GlobalAiModelRecord {
  modelId: string;
  coin: string;
  tf: string;
  isPublic: boolean;
  totalRounds: number;
  totalSamples: number;
  avgValidationAccPct: number;
  bestValidationAccPct: number;
  wOrderflow: number;
  wFunding: number;
  wWhales: number;
  wDivergence: number;
  wTrend: number;
  cOrderflow: number;
  cFunding: number;
  cWhales: number;
  cDivergence: number;
  cTrend: number;
  lastContributorUid: string;
  updatedAtMs: number;
}

export interface FederatedUpdateRecord {
  updateId: string;
  modelId: string;
  contributorUid: string;
  contributorLabel: string;
  coin: string;
  tf: string;
  sampleBars: number;
  valAccuracyPct: number;
  profitFactor: number;
  wOrderflow: number;
  wFunding: number;
  wWhales: number;
  wDivergence: number;
  wTrend: number;
  createdAtMs: number;
}

export interface OracleDeploymentRecord {
  oracleId: string;
  ownerUid: string;
  chainId: number;
  networkName: string;
  contractAddress: string;
  operatorAddress: string;
  coin: string;
  latestScore: number;
  latestStatus: string;
  lastTxHash: string;
  isPublic: boolean;
  updatedAtMs: number;
}

export function sanitizeModelId(coin: string, tf: string): string {
  const cleanCoin = coin.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanTf = tf.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${cleanCoin}__${cleanTf}`.slice(0, 64);
}

function toMs(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'number') return ts;
  return Date.now();
}

export function weightsFromGlobalModel(m: GlobalAiModelRecord): CustomAiWeights {
  const quant = 15;
  const scale = 0.85;
  const orderflow = Math.max(5, Math.round(m.wOrderflow * scale));
  const funding = Math.max(5, Math.round(m.wFunding * scale));
  const whales = Math.max(5, Math.round(m.wWhales * scale));
  const divergence = Math.max(5, Math.round(m.wDivergence * scale));
  const trend = Math.max(5, 100 - quant - (orderflow + funding + whales + divergence));
  return {
    orderflow,
    funding,
    whales,
    divergence,
    trend,
    quant,
  };
}

export function subscribePublicGlobalModels(
  onData: (models: GlobalAiModelRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'global_ai_models';
  const q = query(
    collection(db, path),
    where('isPublic', '==', true),
    limit(60)
  );
  return onSnapshot(
    q,
    snap => {
      const list: GlobalAiModelRecord[] = snap.docs
        .map(d => {
          const data = d.data();
          return {
            modelId: String(data.modelId || d.id),
            coin: String(data.coin || ''),
            tf: String(data.tf || ''),
            isPublic: Boolean(data.isPublic),
            totalRounds: Number(data.totalRounds || 0),
            totalSamples: Number(data.totalSamples || 0),
            avgValidationAccPct: Number(data.avgValidationAccPct || 0),
            bestValidationAccPct: Number(data.bestValidationAccPct || 0),
            wOrderflow: Number(data.wOrderflow ?? 20),
            wFunding: Number(data.wFunding ?? 20),
            wWhales: Number(data.wWhales ?? 20),
            wDivergence: Number(data.wDivergence ?? 20),
            wTrend: Number(data.wTrend ?? 20),
            cOrderflow: Number(data.cOrderflow ?? 0),
            cFunding: Number(data.cFunding ?? 0),
            cWhales: Number(data.cWhales ?? 0),
            cDivergence: Number(data.cDivergence ?? 0),
            cTrend: Number(data.cTrend ?? 0),
            lastContributorUid: String(data.lastContributorUid || ''),
            updatedAtMs: toMs(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
        .slice(0, 40);
      onData(list);
    },
    err => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeRecentFederatedUpdates(
  onData: (updates: FederatedUpdateRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'federated_updates';
  const q = query(
    collection(db, path),
    where('isPublic', '==', true),
    limit(40)
  );
  return onSnapshot(
    q,
    snap => {
      const list: FederatedUpdateRecord[] = snap.docs
        .map(d => {
          const data = d.data();
          return {
            updateId: String(data.updateId || d.id),
            modelId: String(data.modelId || ''),
            contributorUid: String(data.contributorUid || ''),
            contributorLabel: String(data.contributorLabel || 'Node'),
            coin: String(data.coin || ''),
            tf: String(data.tf || ''),
            sampleBars: Number(data.sampleBars || 0),
            valAccuracyPct: Number(data.valAccuracyPct || 0),
            profitFactor: Number(data.profitFactor || 1),
            wOrderflow: Number(data.wOrderflow ?? 20),
            wFunding: Number(data.wFunding ?? 20),
            wWhales: Number(data.wWhales ?? 20),
            wDivergence: Number(data.wDivergence ?? 20),
            wTrend: Number(data.wTrend ?? 20),
            createdAtMs: toMs(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .slice(0, 16);
      onData(list);
    },
    err => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeOracleDeployments(
  onData: (oracles: OracleDeploymentRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'ai_oracle_deployments';
  const q = query(
    collection(db, path),
    where('isPublic', '==', true),
    limit(30)
  );
  return onSnapshot(
    q,
    snap => {
      const list: OracleDeploymentRecord[] = snap.docs
        .map(d => {
          const data = d.data();
          return {
            oracleId: String(data.oracleId || d.id),
            ownerUid: String(data.ownerUid || ''),
            chainId: Number(data.chainId || 0),
            networkName: String(data.networkName || ''),
            contractAddress: String(data.contractAddress || ''),
            operatorAddress: String(data.operatorAddress || ''),
            coin: String(data.coin || ''),
            latestScore: Number(data.latestScore || 0),
            latestStatus: String(data.latestStatus || ''),
            lastTxHash: String(data.lastTxHash || ''),
            isPublic: Boolean(data.isPublic),
            updatedAtMs: toMs(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
        .slice(0, 20);
      onData(list);
    },
    err => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

/**
 * Federated Averaging (FedAvg) Transaction:
 * Merges a user's locally trained L1 Hyperliquid weights & coefficients into the global shared model
 * and records an immutable audit trail entry in `federated_updates`.
 */
export async function contributeFederatedModelUpdate(
  localModel: OnChainTrainedModel
): Promise<GlobalAiModelRecord> {
  assertSiteOperationalForAction('pembaruan Federated AI');
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Sign in with a verified Google account to broadcast federated training weights.');
  }

  const modelId = sanitizeModelId(localModel.coin, localModel.tf);
  const updateId = `upd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`.replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );

  const modelRef = doc(db, 'global_ai_models', modelId);
  const updateRef = doc(db, 'federated_updates', updateId);

  const labelRaw = (user.displayName || user.email?.split('@')[0] || user.uid.slice(0, 8))
    .slice(0, 60)
    .trim();

  try {
    const result = await runTransaction(db, async tx => {
      const existingSnap = await tx.get(modelRef);

      let nextRounds = 1;
      let nextSamples = Math.max(20, Math.round(localModel.sampleBars));
      let nextAvgAcc = +localModel.validationAccuracyPct.toFixed(2);
      let nextBestAcc = +localModel.validationAccuracyPct.toFixed(2);

      let wOrder = localModel.learnedWeights.orderflow;
      let wFund = localModel.learnedWeights.funding;
      let wWhale = localModel.learnedWeights.whales;
      let wDiv = localModel.learnedWeights.divergence;
      let wTrend = localModel.learnedWeights.trend;

      let cOrder = localModel.featureCoefficients.orderflow;
      let cFund = localModel.featureCoefficients.funding;
      let cWhale = localModel.featureCoefficients.whales;
      let cDiv = localModel.featureCoefficients.divergence;
      let cTrend = localModel.featureCoefficients.trend;

      if (existingSnap.exists()) {
        const cur = existingSnap.data();
        const prevRounds = Number(cur.totalRounds || 1);
        const prevSamples = Number(cur.totalSamples || 100);
        const curBars = Math.max(20, Math.round(localModel.sampleBars));

        // Sample-weighted Federated Averaging (cap single client influence between 10% and 35%)
        const rawAlpha = curBars / (prevSamples + curBars);
        const alpha = Math.max(0.1, Math.min(0.35, rawAlpha));
        const oneMinus = 1 - alpha;

        nextRounds = prevRounds + 1;
        nextSamples = prevSamples + curBars;
        nextAvgAcc = +(Number(cur.avgValidationAccPct || 50) * oneMinus + localModel.validationAccuracyPct * alpha).toFixed(2);
        nextBestAcc = +Math.max(Number(cur.bestValidationAccPct || 0), localModel.validationAccuracyPct).toFixed(2);

        const rawO = Number(cur.wOrderflow ?? 20) * oneMinus + wOrder * alpha;
        const rawF = Number(cur.wFunding ?? 20) * oneMinus + wFund * alpha;
        const rawW = Number(cur.wWhales ?? 20) * oneMinus + wWhale * alpha;
        const rawD = Number(cur.wDivergence ?? 20) * oneMinus + wDiv * alpha;
        const rawT = Number(cur.wTrend ?? 20) * oneMinus + wTrend * alpha;
        const sum = Math.max(1, rawO + rawF + rawW + rawD + rawT);

        wOrder = Math.max(1, Math.round((rawO / sum) * 100));
        wFund = Math.max(1, Math.round((rawF / sum) * 100));
        wWhale = Math.max(1, Math.round((rawW / sum) * 100));
        wDiv = Math.max(1, Math.round((rawD / sum) * 100));
        wTrend = Math.max(1, Math.min(100, 100 - (wOrder + wFund + wWhale + wDiv)));

        cOrder = +(Number(cur.cOrderflow ?? 0) * oneMinus + cOrder * alpha).toFixed(4);
        cFund = +(Number(cur.cFunding ?? 0) * oneMinus + cFund * alpha).toFixed(4);
        cWhale = +(Number(cur.cWhales ?? 0) * oneMinus + cWhale * alpha).toFixed(4);
        cDiv = +(Number(cur.cDivergence ?? 0) * oneMinus + cDiv * alpha).toFixed(4);
        cTrend = +(Number(cur.cTrend ?? 0) * oneMinus + cTrend * alpha).toFixed(4);

        tx.update(modelRef, {
          totalRounds: nextRounds,
          totalSamples: nextSamples,
          avgValidationAccPct: nextAvgAcc,
          bestValidationAccPct: nextBestAcc,
          wOrderflow: wOrder,
          wFunding: wFund,
          wWhales: wWhale,
          wDivergence: wDiv,
          wTrend: wTrend,
          cOrderflow: cOrder,
          cFunding: cFund,
          cWhales: cWhale,
          cDivergence: cDiv,
          cTrend: cTrend,
          lastContributorUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(modelRef, {
          modelId,
          coin: localModel.coin.slice(0, 32),
          tf: localModel.tf.slice(0, 12),
          isPublic: true,
          totalRounds: 1,
          totalSamples: nextSamples,
          avgValidationAccPct: nextAvgAcc,
          bestValidationAccPct: nextBestAcc,
          wOrderflow: wOrder,
          wFunding: wFund,
          wWhales: wWhale,
          wDivergence: wDiv,
          wTrend: wTrend,
          cOrderflow: cOrder,
          cFunding: cFund,
          cWhales: cWhale,
          cDivergence: cDiv,
          cTrend: cTrend,
          lastContributorUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(updateRef, {
        updateId,
        modelId,
        contributorUid: user.uid,
        contributorLabel: labelRaw || 'Trader',
        coin: localModel.coin.slice(0, 32),
        tf: localModel.tf.slice(0, 12),
        sampleBars: Math.max(20, Math.round(localModel.sampleBars)),
        valAccuracyPct: +localModel.validationAccuracyPct.toFixed(2),
        profitFactor: +Math.min(20, localModel.profitFactor).toFixed(2),
        wOrderflow: localModel.learnedWeights.orderflow,
        wFunding: localModel.learnedWeights.funding,
        wWhales: localModel.learnedWeights.whales,
        wDivergence: localModel.learnedWeights.divergence,
        wTrend: localModel.learnedWeights.trend,
        isPublic: true,
        createdAt: serverTimestamp(),
      });

      return {
        modelId,
        coin: localModel.coin,
        tf: localModel.tf,
        isPublic: true,
        totalRounds: nextRounds,
        totalSamples: nextSamples,
        avgValidationAccPct: nextAvgAcc,
        bestValidationAccPct: nextBestAcc,
        wOrderflow: wOrder,
        wFunding: wFund,
        wWhales: wWhale,
        wDivergence: wDiv,
        wTrend: wTrend,
        cOrderflow: cOrder,
        cFunding: cFund,
        cWhales: cWhale,
        cDivergence: cDiv,
        cTrend: cTrend,
        lastContributorUid: user.uid,
        updatedAtMs: Date.now(),
      };
    });

    return result;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `global_ai_models/${modelId}`);
  }
}

export async function publishOracleDeploymentRecord(params: {
  chainId: number;
  networkName: string;
  contractAddress: string;
  operatorAddress: string;
  coin: string;
  latestScore: number;
  latestStatus: string;
  lastTxHash: string;
}): Promise<void> {
  assertSiteOperationalForAction('pencatatan AIOracle on-chain');
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Sign in with a verified Google account to save oracle registry.');
  }

  const cleanContract = params.contractAddress.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(cleanContract)) {
    throw new Error('Invalid EVM contract address format.');
  }

  const oracleId = `${params.chainId}_${cleanContract.toLowerCase().slice(2, 18)}_${user.uid.slice(0, 10)}`;
  const ref = doc(db, 'ai_oracle_deployments', oracleId);

  try {
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      if (snap.exists()) {
        tx.update(ref, {
          latestScore: Math.max(0, Math.min(100, Math.round(params.latestScore))),
          latestStatus: params.latestStatus.slice(0, 64),
          lastTxHash: params.lastTxHash.slice(0, 80),
          isPublic: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(ref, {
          oracleId,
          ownerUid: user.uid,
          chainId: params.chainId,
          networkName: params.networkName.slice(0, 64),
          contractAddress: cleanContract,
          operatorAddress: /^0x[a-fA-F0-9]{40}$/.test(params.operatorAddress)
            ? params.operatorAddress
            : '0x0000000000000000000000000000000000000000',
          coin: params.coin.slice(0, 32),
          latestScore: Math.max(0, Math.min(100, Math.round(params.latestScore))),
          latestStatus: params.latestStatus.slice(0, 64),
          lastTxHash: params.lastTxHash.slice(0, 80),
          isPublic: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `ai_oracle_deployments/${oracleId}`);
  }
}

export { setDoc };
