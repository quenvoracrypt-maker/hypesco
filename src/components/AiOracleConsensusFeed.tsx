import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ExternalLink,
  Fuel,
  Loader2,
  PenTool,
  Radio,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { JsonRpcProvider } from 'ethers';
import { getValidatorSummaries, type ValidatorSummary } from '../api';
import {
  computePyTorchWeightHash,
  EVM_CHAIN_PRESETS,
  fetchAiOracleConsensusFeed,
  isValidEvmAddress,
  signValidatorAttestation,
  txExplorerUrl,
  type OnChainOracleState,
  type OracleConsensusReceipt,
} from '../blockchainOracle';
import { subscribeOracleDeployments, type OracleDeploymentRecord } from '../federatedAi';
import { useLocal } from '../hooks';
import type { CustomAiWeights, OnChainTrainedModel } from '../indicators';
import { OracleD3ConsensusChart, type RpcLatencySample } from './OracleD3ConsensusChart';

interface AiOracleConsensusFeedProps {
  coin: string;
  tf: string;
  lang: 'id' | 'en';
  liveBullishScore: number;
  liveActionSide: 'LONG' | 'SHORT' | null;
  weights: CustomAiWeights;
  trainedModel: OnChainTrainedModel | null;
  receipts: OracleConsensusReceipt[];
  onAddReceipt: (receipt: OracleConsensusReceipt) => void;
}

function shortHex(val: string, start = 6, end = 4): string {
  if (!val || val === '—' || val.length <= start + end + 2) return val || '—';
  return `${val.slice(0, start)}…${val.slice(-end)}`;
}

function fmtClock(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function AiOracleConsensusFeed({
  coin,
  tf,
  lang,
  liveBullishScore,
  liveActionSide,
  weights,
  trainedModel,
  receipts,
  onAddReceipt,
}: AiOracleConsensusFeedProps) {
  const isId = lang === 'id';

  // Shared localStorage keys with FederatedOraclePanel & Staking Dashboard
  const [selectedChainId, setSelectedChainId] = useLocal<number>('hs_oracle_chain_id_v1', 80002);
  const [customRpcUrl] = useLocal<string>('hs_oracle_custom_rpc_v1', '');
  const [contractAddress, setContractAddress] = useLocal<string>('hs_oracle_contract_v1', '');
  const [autoPoll, setAutoPoll] = useLocal<boolean>('hs_oracle_autopoll_v1', true);

  const [oracleState, setOracleState] = useState<OnChainOracleState | null>(null);
  const [chainReceipts, setChainReceipts] = useState<OracleConsensusReceipt[]>([]);
  const [publicOracles, setPublicOracles] = useState<OracleDeploymentRecord[]>([]);
  const [l1Validators, setL1Validators] = useState<ValidatorSummary[]>([]);
  const [rpcLatencies, setRpcLatencies] = useState<RpcLatencySample[]>([]);
  const [lastProbeMs, setLastProbeMs] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [signing, setSigning] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [lastSyncedMs, setLastSyncedMs] = useState<number | null>(null);

  const activePreset = useMemo(
    () => EVM_CHAIN_PRESETS.find(c => c.chainId === selectedChainId) || EVM_CHAIN_PRESETS[0],
    [selectedChainId]
  );
  const effectiveRpcUrl = customRpcUrl.trim() || activePreset.rpcUrl;
  const weightHash = useMemo(
    () => computePyTorchWeightHash(weights, trainedModel?.featureCoefficients ?? null),
    [weights, trainedModel]
  );

  const derivedStatus = useMemo(() => {
    if (liveBullishScore >= 70) return 'DISETUJUI';
    if (liveBullishScore <= 35 && liveActionSide === 'SHORT') return 'DITOLAK_SHORT';
    return liveActionSide === 'LONG' ? 'BIAS_LONG' : 'DITOLAK';
  }, [liveBullishScore, liveActionSide]);

  useEffect(() => {
    const unsub = subscribeOracleDeployments(setPublicOracles);
    return () => unsub();
  }, []);

  // Load real Hyperliquid L1 validator stake weights & measure live EVM block confirmation times + RPC latencies
  const probeTelemetry = useCallback(async () => {
    getValidatorSummaries()
      .then(list => setL1Validators(list))
      .catch(() => {});

    const basePresets = EVM_CHAIN_PRESETS.slice(0, 3);
    const hasSelected = basePresets.some(p => p.chainId === selectedChainId);
    const probePresets = hasSelected
      ? basePresets
      : [activePreset, ...basePresets.slice(0, 2)];

    const results = await Promise.allSettled(
      probePresets.map(async preset => {
        const rpcUrl = preset.chainId === selectedChainId ? effectiveRpcUrl : preset.rpcUrl;
        const t0 = performance.now();
        const prov = new JsonRpcProvider(rpcUrl);
        const blkNum = await prov.getBlockNumber();
        const latencyMs = Math.max(12, performance.now() - t0);

        let blockConfirmSec: number | null = null;
        if (blkNum >= 4) {
          try {
            const [bLatest, bEarlier] = await Promise.all([
              prov.getBlock(blkNum),
              prov.getBlock(blkNum - 3),
            ]);
            if (bLatest && bEarlier) {
              const dt = Number(bLatest.timestamp) - Number(bEarlier.timestamp);
              if (dt > 0 && dt < 300) {
                blockConfirmSec = dt / 3;
              }
            }
          } catch {
            // RPC rate-limit fallback
          }
        }

        const sample: RpcLatencySample = {
          label: preset.name.split(' ').slice(0, 2).join(' '),
          chainId: preset.chainId,
          latencyMs,
          blockNumber: blkNum,
          blockConfirmSec,
          measuredAtMs: Date.now(),
        };
        return sample;
      })
    );

    const samples: RpcLatencySample[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled') samples.push(r.value);
    }
    if (samples.length > 0) {
      setRpcLatencies(samples);
      setLastProbeMs(Date.now());
    }
  }, [selectedChainId, activePreset, effectiveRpcUrl]);

  useEffect(() => {
    void probeTelemetry();
    if (!autoPoll) return;
    const id = window.setInterval(() => {
      void probeTelemetry();
    }, 12000);
    return () => clearInterval(id);
  }, [probeTelemetry, autoPoll]);

  const syncChainFeed = useCallback(async () => {
    const cleanAddr = contractAddress.trim();
    if (!isValidEvmAddress(cleanAddr)) {
      setOracleState(null);
      setChainReceipts([]);
      return;
    }

    setSyncing(true);
    setFeedError(null);
    try {
      const res = await fetchAiOracleConsensusFeed({
        rpcUrl: effectiveRpcUrl,
        contractAddress: cleanAddr,
        currencySymbol: activePreset.currencySymbol,
        lookbackBlocks: 450,
      });
      setOracleState(res.state);
      setChainReceipts(res.receipts);
      setLastSyncedMs(Date.now());
    } catch (err) {
      setFeedError(
        err instanceof Error ? err.message : 'Gagal membaca feed transaksi dari RPC AIOracle.'
      );
    } finally {
      setSyncing(false);
    }
  }, [contractAddress, effectiveRpcUrl, activePreset.currencySymbol]);

  useEffect(() => {
    void syncChainFeed();
    if (!autoPoll || !isValidEvmAddress(contractAddress)) return;
    const id = window.setInterval(() => {
      void syncChainFeed();
    }, 12000);
    return () => clearInterval(id);
  }, [autoPoll, contractAddress, syncChainFeed]);

  const handleSignConsensusVote = async () => {
    setSigning(true);
    setFeedError(null);
    try {
      const signed = await signValidatorAttestation({
        contractAddress: contractAddress.trim(),
        chainId: selectedChainId,
        coin,
        tf,
        score: liveBullishScore,
        statusText: derivedStatus,
        weightHash,
      });

      const receipt: OracleConsensusReceipt = {
        id: `vote-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        source: 'wallet-attestation',
        chainId: selectedChainId,
        contractAddress: contractAddress.trim() || '0x0000000000000000000000000000000000000000',
        txHash: 'OFFCHAIN_EIP191',
        blockNumber: oracleState?.blockNumber ?? 0,
        timestampMs: Date.now(),
        coin,
        score: liveBullishScore,
        statusText: derivedStatus,
        operator: signed.signer,
        gasUsed: '0 (EIP-191)',
        gasPriceGwei: oracleState?.gasPriceGwei || '0',
        txFeeNative: '0',
        currencySymbol: activePreset.currencySymbol,
        sigR: `${signed.signature.slice(0, 18)}…`,
        sigS: `${signed.signature.slice(-16)}`,
        sigV: null,
        eip191Signature: signed.signature,
        eip191Signer: signed.signer,
        eip191Verified: signed.verified,
        weightHash,
      };
      onAddReceipt(receipt);
    } catch (err) {
      setFeedError(
        err instanceof Error ? err.message : 'Tanda tangan EIP-191 validator dibatalkan.'
      );
    } finally {
      setSigning(false);
    }
  };

  // Merge live on-chain RPC logs/txs with persisted local tx receipts & EIP-191 validator attestations
  const combinedFeed = useMemo(() => {
    const byKey = new Map<string, OracleConsensusReceipt>();
    for (const r of chainReceipts) {
      byKey.set(r.txHash && r.txHash !== 'OFFCHAIN_EIP191' ? r.txHash : r.id, r);
    }
    for (const r of receipts) {
      const key = r.txHash && r.txHash !== 'OFFCHAIN_EIP191' ? r.txHash : r.id;
      const existing = byKey.get(key);
      if (existing) {
        byKey.set(key, {
          ...existing,
          coin: r.coin !== 'ORACLE' ? r.coin : existing.coin,
          weightHash: r.weightHash || existing.weightHash,
          eip191Signature: r.eip191Signature || existing.eip191Signature,
          eip191Signer: r.eip191Signer || existing.eip191Signer,
          eip191Verified: r.eip191Verified ?? existing.eip191Verified,
        });
      } else {
        byKey.set(key, r);
      }
    }
    return Array.from(byKey.values()).sort((a, b) => b.timestampMs - a.timestampMs);
  }, [chainReceipts, receipts]);

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#080b12]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#2962ff]/12 border border-[#2962ff]/30 flex items-center justify-center text-[#7aa7ff] shrink-0">
            <Radio size={16} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white tracking-tight">
              {isId
                ? 'AI Oracle Consensus Feed (Prediksi, Validator Signature & Gas Receipt)'
                : 'Real-Time AI Oracle Consensus Feed'}
            </h3>
            <p className="text-[11px] text-slate-400">
              {isId
                ? 'Memantau event PrediksiDiperbarui, calldata updatePrediksiAI, tanda tangan ECDSA, dan bukti gas EVM secara live'
                : 'Streams live PrediksiDiperbarui logs, ECDSA signatures, and EVM gas receipts from your deployed AIOracle'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-slate-300 cursor-pointer select-none whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={autoPoll}
              onChange={e => setAutoPoll(e.target.checked)}
              className="accent-emerald-400"
            />
            <span>{isId ? 'Live Poll 12d' : 'Auto-Poll 12s'}</span>
          </label>

          <button
            type="button"
            disabled={signing}
            onClick={() => void handleSignConsensusVote()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-[#2962ff]/15 text-[#8cb4ff] border border-[#2962ff]/35 hover:bg-[#2962ff]/25 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            {signing ? <Loader2 size={13} className="animate-spin" /> : <PenTool size={13} />}
            <span>{isId ? 'Tanda Tangani Konsensus (EIP-191)' : 'Sign Consensus Vote'}</span>
          </button>

          <button
            type="button"
            disabled={syncing || !isValidEvmAddress(contractAddress)}
            onClick={() => void syncChainFeed()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-white border border-white/[0.09] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            {syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            <span>{isId ? 'Sync Chain' : 'Sync Chain'}</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Contract Target Selector + Quick Public Oracle Picker */}
        <div className="grid md:grid-cols-12 gap-3 text-xs">
          <label className="md:col-span-4 block">
            <span className="text-slate-400 block mb-1">
              {isId ? 'Jaringan RPC Target' : 'Target EVM Network'}
            </span>
            <select
              value={selectedChainId}
              onChange={e => setSelectedChainId(Number(e.target.value))}
              className="w-full px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/[0.08] text-white focus:outline-none focus:border-emerald-400/50"
            >
              {EVM_CHAIN_PRESETS.map(p => (
                <option key={p.chainId} value={p.chainId} className="bg-[#0b0f17]">
                  {p.name} ({p.chainId})
                </option>
              ))}
            </select>
          </label>

          <label className="md:col-span-5 block">
            <span className="text-slate-400 block mb-1">
              {isId ? 'Kontrak AIOracle yang Dipantau' : 'Monitored AIOracle Address'}
            </span>
            <input
              type="text"
              value={contractAddress}
              onChange={e => setContractAddress(e.target.value)}
              placeholder="0xAlamatSmartContractAIOracle"
              className="w-full px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/[0.08] text-white font-mono text-xs focus:outline-none focus:border-emerald-400/50"
            />
          </label>

          <label className="md:col-span-3 block">
            <span className="text-slate-400 block mb-1">
              {isId ? 'Muat dari Registri Publik' : 'Public Oracle Registry'}
            </span>
            <select
              value=""
              onChange={e => {
                const picked = publicOracles.find(o => o.oracleId === e.target.value);
                if (!picked) return;
                setSelectedChainId(picked.chainId);
                setContractAddress(picked.contractAddress);
              }}
              className="w-full px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/[0.08] text-slate-300 focus:outline-none focus:border-emerald-400/50"
            >
              <option value="" className="bg-[#0b0f17]">
                {publicOracles.length
                  ? isId
                    ? `Pilih Oracle (${publicOracles.length})…`
                    : `Select Oracle (${publicOracles.length})…`
                  : isId
                  ? 'Belum ada kontrak publik'
                  : 'No public oracles'}
              </option>
              {publicOracles.map(o => (
                <option key={o.oracleId} value={o.oracleId} className="bg-[#0b0f17]">
                  {o.coin} · {o.networkName} ({shortHex(o.contractAddress, 6, 4)})
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Live EVM Telemetry Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular border-y border-white/[0.07] py-3">
          <div>
            <div className="text-[11px] text-slate-400">
              {isId ? 'Prediksi On-Chain Terakhir' : 'Latest On-Chain Score'}
            </div>
            <div className="text-base font-bold text-emerald-400 mt-0.5">
              {oracleState ? `${oracleState.latestPrediction}/100` : '—'}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {oracleState?.statusKeputusan || (isId ? 'Menunggu kontrak 0x…' : 'Set contract 0x…')}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-400">
              {isId ? 'Blok & Gas Jaringan' : 'Block & Gas Price'}
            </div>
            <div className="text-base font-semibold text-white mt-0.5">
              {oracleState ? `#${oracleState.blockNumber.toLocaleString()}` : '—'}
            </div>
            <div className="text-[11px] text-slate-400">
              {oracleState ? `${oracleState.gasPriceGwei} Gwei · Chain ${oracleState.chainId}` : activePreset.name}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-400">
              {isId ? 'Operator Resmi Kontrak' : 'Contract aiOperator'}
            </div>
            <div className="text-sm font-mono font-semibold text-slate-200 mt-0.5 truncate">
              {oracleState ? shortHex(oracleState.aiOperator, 8, 6) : '—'}
            </div>
            <div className="text-[11px] text-slate-400">
              {lastSyncedMs
                ? `${isId ? 'Sinkron' : 'Synced'} ${fmtClock(lastSyncedMs)}`
                : isId
                ? 'Belum disinkronkan'
                : 'Not synced'}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-400">
              {isId ? 'Total Bukti & Receipt' : 'Receipts & Signatures'}
            </div>
            <div className="text-base font-semibold text-white mt-0.5">
              {combinedFeed.length}
            </div>
            <div className="text-[11px] text-slate-400">
              {isId ? 'Log EVM + EIP-191 terverifikasi' : 'EVM logs + EIP-191 verified'}
            </div>
          </div>
        </div>

        {feedError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {feedError}
          </div>
        )}

        {/* Interactive D3 Consensus Distribution & Validator Latency / Stake Weights */}
        <OracleD3ConsensusChart
          lang={lang}
          liveBullishScore={liveBullishScore}
          receipts={combinedFeed}
          publicOracles={publicOracles}
          l1Validators={l1Validators}
          rpcLatencies={rpcLatencies}
          lastProbeMs={lastProbeMs}
        />

        {/* Consensus Table */}
        {combinedFeed.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/[0.08] p-6 text-center space-y-1.5">
            <div className="text-xs font-medium text-slate-200">
              {isId
                ? 'Belum ada prediksi masuk atau gas receipt untuk kontrak ini'
                : 'No incoming oracle predictions or gas receipts recorded yet'}
            </div>
            <p className="text-[11px] text-slate-400 max-w-xl mx-auto">
              {isId
                ? 'Tempel alamat kontrak AIOracle yang sudah di-deploy di Polygon Amoy / Sepolia / HyperEVM lalu broadcast bobot PyTorch di bawah, atau klik "Tanda Tangani Konsensus (EIP-191)" untuk melihat tanda tangan kriptografis validator secara langsung.'
                : 'Paste a deployed AIOracle address above and broadcast PyTorch weights below, or click "Sign Consensus Vote" to test live EIP-191 ECDSA validator verification.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto border border-white/[0.07] rounded-lg bg-[#080b12]">
            <table className="w-full text-xs text-left">
              <thead className="text-[11px] text-slate-400 bg-white/[0.02] border-b border-white/[0.06] sticky top-0">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Waktu / Blok</th>
                  <th className="py-2.5 px-3 font-medium">Prediksi & Keputusan</th>
                  <th className="py-2.5 px-3 font-medium">Validator Signature (ECDSA)</th>
                  <th className="py-2.5 px-3 font-medium text-right">Gas Receipt & Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] tabular">
                {combinedFeed.map(item => {
                  const preset = EVM_CHAIN_PRESETS.find(p => p.chainId === item.chainId);
                  const explorer = txExplorerUrl(preset, item.txHash);
                  const isApproved =
                    item.score >= 60 ||
                    item.statusText.includes('DISETUJUI') ||
                    item.statusText.includes('BULLISH');
                  const isOperatorMatch =
                    oracleState?.aiOperator &&
                    item.operator.toLowerCase() === oracleState.aiOperator.toLowerCase();

                  return (
                    <tr key={item.id} className="hover:bg-white/[0.025]">
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-medium text-white">{fmtClock(item.timestampMs)}</div>
                        <div className="text-[11px] text-slate-400">
                          {item.blockNumber > 0 ? `Blk #${item.blockNumber}` : 'Off-chain Vote'} ·{' '}
                          {item.source === 'wallet-attestation'
                            ? 'EIP-191'
                            : item.source === 'onchain-event'
                            ? 'Event Log'
                            : 'Calldata'}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 align-top">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-sm font-bold ${
                              isApproved ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {item.score}/100
                          </span>
                          <span className="text-slate-500">·</span>
                          <span className="font-semibold text-white">{item.statusText}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {item.coin} {item.weightHash ? `· W:${shortHex(item.weightHash, 8, 4)}` : ''}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 align-top">
                        <div className="flex items-center gap-1.5 text-slate-200 font-mono">
                          <ShieldCheck
                            size={12}
                            className={
                              item.eip191Verified || isOperatorMatch
                                ? 'text-emerald-400 shrink-0'
                                : 'text-[#5b9cf6] shrink-0'
                            }
                          />
                          <span>{shortHex(item.operator, 7, 5)}</span>
                          <span className="font-sans text-[11px] text-slate-400">
                            ·{' '}
                            {item.eip191Verified
                              ? 'ECDSA Verified'
                              : isOperatorMatch
                              ? 'Official aiOperator'
                              : 'Signed Tx'}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                          {item.eip191Signature
                            ? `sig: ${shortHex(item.eip191Signature, 14, 10)}`
                            : `r: ${shortHex(item.sigR, 10, 6)} · s: ${shortHex(item.sigS, 10, 6)}${
                                item.sigV !== null ? ` · v:${item.sigV}` : ''
                              }`}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 align-top text-right">
                        <div className="inline-flex items-center justify-end gap-1 text-slate-200">
                          <Fuel size={11} className="text-amber-400 shrink-0" />
                          <span>{item.gasUsed}</span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {item.txFeeNative !== '0'
                            ? `${item.txFeeNative} ${item.currencySymbol} (${item.gasPriceGwei} Gwei)`
                            : `${item.gasPriceGwei} Gwei`}
                        </div>
                        {explorer ? (
                          <a
                            href={explorer}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300 mt-0.5"
                          >
                            <Activity size={10} />
                            <span className="font-mono">{shortHex(item.txHash, 8, 6)}</span>
                            <ExternalLink size={10} />
                          </a>
                        ) : (
                          <div className="inline-flex items-center gap-1 text-[11px] text-[#7aa7ff] mt-0.5">
                            <CheckCircle2 size={10} />
                            <span>EIP-191 Signed</span>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
