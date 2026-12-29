import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Binary,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Fuel,
  Loader2,
  Lock,
  PackageCheck,
  RefreshCw,
  Send,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import {
  connectEvmWallet,
  estimateOracleCalldataGas,
  isValidEvmAddress,
  packagePyTorchWeightsToCalldata,
  POLYGON_AMOY_PRESET,
  readAiOracleState,
  submitCalldataToPolygonAmoy,
  switchWalletChain,
  txExplorerUrl,
  type OracleConsensusReceipt,
} from '../blockchainOracle';
import { publishOracleDeploymentRecord } from '../federatedAi';
import { auth } from '../firebase';
import { useLocal } from '../hooks';
import type { CustomAiWeights, OnChainTrainedModel } from '../indicators';
import { assertSafeRpcUrl, recordSecurityEvent } from '../securityGuard';

interface SafeCheckItem {
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

interface SmartContractTrainingBridgeProps {
  coin: string;
  tf: string;
  lang: 'id' | 'en';
  weights: CustomAiWeights;
  trainedModel: OnChainTrainedModel | null;
  liveBullishScore: number;
  liveActionSide: 'LONG' | 'SHORT' | null;
  freezeWeb3Execution?: boolean;
  onAddReceipt: (receipt: OracleConsensusReceipt) => void;
}

export function SmartContractTrainingBridge({
  coin,
  tf,
  lang,
  weights,
  trainedModel,
  liveBullishScore,
  liveActionSide,
  freezeWeb3Execution = false,
  onAddReceipt,
}: SmartContractTrainingBridgeProps) {
  const isId = lang === 'id';

  const [contractAddress, setContractAddress] = useLocal<string>('hs_oracle_contract_v1', '');
  const [decisionThreshold, setDecisionThreshold] = useState<'disetujui70' | 'bullish55'>(
    'disetujui70'
  );
  const [walletAddr, setWalletAddr] = useState<string>('');
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [gasEst, setGasEst] = useState<{
    gasUnits: string;
    gasPriceGwei: string;
    estFeeNative: string;
  } | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [copiedCalldata, setCopiedCalldata] = useState(false);
  const [bridgeNotice, setBridgeNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
    txHash?: string;
  } | null>(null);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [safeChecking, setSafeChecking] = useState(false);
  const [safeCheckResults, setSafeCheckResults] = useState<SafeCheckItem[] | null>(null);

  const decisionLabel = useMemo(() => {
    if (decisionThreshold === 'disetujui70') {
      return liveBullishScore >= 70 ? 'DISETUJUI' : 'DITOLAK';
    }
    if (liveBullishScore >= 55 && liveActionSide === 'LONG') return 'BULLISH_LONG';
    if (liveBullishScore <= 45 && liveActionSide === 'SHORT') return 'BEARISH_SHORT';
    return 'NETRAL_TUNGGU';
  }, [decisionThreshold, liveBullishScore, liveActionSide]);

  // Automatically package local PyTorch tensor weights into ABI calldata whenever weights/score update
  const packaged = useMemo(
    () =>
      packagePyTorchWeightsToCalldata({
        coin,
        tf,
        score: liveBullishScore,
        decisionLabel,
        weights,
        trainedModel,
      }),
    [coin, tf, liveBullishScore, decisionLabel, weights, trainedModel]
  );

  const refreshAmoyGasEstimate = useCallback(async () => {
    if (!isValidEvmAddress(contractAddress)) {
      setGasEst(null);
      return;
    }
    setEstimating(true);
    try {
      const est = await estimateOracleCalldataGas({
        rpcUrl: POLYGON_AMOY_PRESET.rpcUrl,
        contractAddress,
        calldataHex: packaged.calldataHex,
        fromAddress: walletAddr || undefined,
      });
      setGasEst(est);
    } catch {
      setGasEst(null);
    } finally {
      setEstimating(false);
    }
  }, [contractAddress, packaged.calldataHex, walletAddr]);

  useEffect(() => {
    void refreshAmoyGasEstimate();
  }, [refreshAmoyGasEstimate]);

  const handleRunSafeCheck = async () => {
    setSafeChecking(true);
    setBridgeNotice(null);
    const items: SafeCheckItem[] = [];

    // 1. Validate HTTPS RPC Endpoint (anti-SSRF)
    try {
      const safeRpc = assertSafeRpcUrl(POLYGON_AMOY_PRESET.rpcUrl);
      items.push({
        label: 'Endpoint RPC HTTPS Aman',
        status: 'pass',
        detail: `Tervalidasi: ${safeRpc} (anti-SSRF aktif).`,
      });
    } catch (err) {
      items.push({
        label: 'Endpoint RPC HTTPS Aman',
        status: 'fail',
        detail: err instanceof Error ? err.message : 'RPC tidak valid.',
      });
    }

    // 2. Validate Contract Address format
    const cleanAddr = contractAddress.trim();
    const addrOk = isValidEvmAddress(cleanAddr);
    items.push({
      label: 'Format Alamat AIOracle (0x...)',
      status: addrOk ? 'pass' : 'fail',
      detail: addrOk
        ? `Alamat valid (${cleanAddr.slice(0, 8)}…${cleanAddr.slice(-6)}).`
        : 'Masukkan alamat kontrak EVM valid 42 karakter berawalan 0x.',
    });

    // 3. Calldata Integrity Check (Local, zero gas)
    items.push({
      label: 'Integritas Calldata PyTorch',
      status: packaged.calldataByteLength > 32 ? 'pass' : 'warn',
      detail: `Selector ${packaged.functionSelector} · ${packaged.calldataByteLength} bytes · Skor ${packaged.score}/100 (${packaged.packedStatus}).`,
    });

    // 4. Web3 Security Freeze State
    items.push({
      label: 'Status Kunci Keamanan Web3',
      status: freezeWeb3Execution ? 'warn' : 'pass',
      detail: freezeWeb3Execution
        ? 'Transaksi sedang dibekukan Developer — hanya cek baca (read-only) yang diizinkan.'
        : 'Kunci tidak aktif; penandatanganan tetap membutuhkan konfirmasi wallet pribadi Anda.',
    });

    // 5. Read-Only On-Chain Contract Probe (no signing, no tx sent)
    if (addrOk) {
      try {
        const state = await readAiOracleState(POLYGON_AMOY_PRESET.rpcUrl, cleanAddr);
        const chainOk = state.chainId === POLYGON_AMOY_PRESET.chainId;
        items.push({
          label: 'Cek Kontrak Read-Only Polygon Amoy',
          status: chainOk ? 'pass' : 'warn',
          detail: `Chain ${state.chainId} · Blok #${state.blockNumber} · aiOperator ${state.aiOperator.slice(0, 8)}… · Skor tersimpan: ${state.latestPrediction}.`,
        });
      } catch (err) {
        items.push({
          label: 'Cek Kontrak Read-Only Polygon Amoy',
          status: 'fail',
          detail:
            err instanceof Error
              ? `Kontrak belum terbaca di Amoy (pastikan sudah di-deploy di Chain 80002): ${err.message.slice(0, 120)}`
              : 'Gagal membaca state kontrak AIOracle.',
        });
      }
    }

    setSafeCheckResults(items);
    const hasFail = items.some(i => i.status === 'fail');
    recordSecurityEvent({
      type: 'SAFE_CHECK',
      severity: hasFail ? 'warn' : 'info',
      title: 'Cek Aman Web3 (Read-Only) Selesai',
      detail: `${items.filter(i => i.status === 'pass').length}/${items.length} pemeriksaan lulus tanpa mengirim transaksi.`,
    });
    setSafeChecking(false);
  };

  const handleSubmitPolygonAmoy = async () => {
    if (freezeWeb3Execution) {
      setBridgeNotice({
        type: 'err',
        text: 'Eksekusi Web3 sedang dibekukan sementara oleh Developer. Gunakan Mode Cek Aman (Read-Only).',
      });
      return;
    }
    setSubmitting(true);
    setBridgeNotice(null);
    try {
      const res = await submitCalldataToPolygonAmoy({
        contractAddress,
        calldataHex: packaged.calldataHex,
        autoSwitchToAmoy: true,
      });
      setWalletAddr(res.operator);
      setWalletChainId(POLYGON_AMOY_PRESET.chainId);

      // Record confirmed Polygon Amoy tx receipt + tensor hash into shared Consensus Feed & Yield Tracker
      onAddReceipt({
        id: `amoy-${res.txHash}`,
        source: 'onchain-tx',
        chainId: POLYGON_AMOY_PRESET.chainId,
        contractAddress: contractAddress.trim(),
        txHash: res.txHash,
        blockNumber: res.blockNumber,
        timestampMs: res.timestampMs,
        coin,
        score: packaged.score,
        statusText: packaged.packedStatus,
        operator: res.operator,
        gasUsed: res.gasUsed,
        gasPriceGwei: res.gasPriceGwei,
        txFeeNative: res.txFeeNative,
        currencySymbol: POLYGON_AMOY_PRESET.currencySymbol,
        sigR: res.sigR,
        sigS: res.sigS,
        sigV: res.sigV,
        weightHash: packaged.tensorDigest,
      });

      // Refresh on-chain state & share to public Firebase registry if signed in
      readAiOracleState(POLYGON_AMOY_PRESET.rpcUrl, contractAddress).catch(() => {});
      if (auth.currentUser?.emailVerified) {
        await publishOracleDeploymentRecord({
          chainId: POLYGON_AMOY_PRESET.chainId,
          networkName: POLYGON_AMOY_PRESET.name,
          contractAddress,
          operatorAddress: res.operator,
          coin,
          latestScore: packaged.score,
          latestStatus: packaged.packedStatus,
          lastTxHash: res.txHash,
        }).catch(() => {});
      }

      setBridgeNotice({
        type: 'ok',
        txHash: res.txHash,
        text: isId
          ? `Calldata PyTorch (${packaged.calldataByteLength} bytes) terkirim ke Polygon Amoy di blok #${res.blockNumber}! Gas ${res.gasUsed} (${res.txFeeNative} POL).`
          : `PyTorch calldata (${packaged.calldataByteLength} bytes) confirmed on Polygon Amoy block #${res.blockNumber}.`,
      });
    } catch (err) {
      setBridgeNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengirim calldata ke Polygon Amoy.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConnectAmoy = async () => {
    setBridgeNotice(null);
    try {
      const conn = await connectEvmWallet();
      setWalletAddr(conn.address);
      setWalletChainId(conn.chainId);
      if (conn.chainId !== POLYGON_AMOY_PRESET.chainId) {
        await switchWalletChain(POLYGON_AMOY_PRESET);
        const updated = await connectEvmWallet();
        setWalletAddr(updated.address);
        setWalletChainId(updated.chainId);
      }
    } catch (err) {
      setBridgeNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghubungkan wallet ke Polygon Amoy.',
      });
    }
  };

  const copyCalldata = () => {
    navigator.clipboard.writeText(packaged.calldataHex).then(() => {
      setCopiedCalldata(true);
      window.setTimeout(() => setCopiedCalldata(false), 1600);
    });
  };

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0f17] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#080b12]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#2962ff]/12 border border-[#2962ff]/30 flex items-center justify-center text-[#7aa7ff] shrink-0">
            <Binary size={16} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white tracking-tight">
              {isId
                ? 'Smart Contract Training Bridge (PyTorch Tensor → Calldata → Polygon Amoy)'
                : 'Smart Contract Training Bridge (Polygon Amoy 80002)'}
            </h3>
            <p className="text-[11px] text-slate-400">
              {isId
                ? 'Mengemas bobot tensor PyTorch lokal ke EVM ABI calldata (updatePrediksiAI) & mengirim langsung ke Polygon Amoy'
                : 'Packages local PyTorch tensor weights into EVM ABI calldata and submits AIOracle txs directly to Polygon Amoy'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setShowSetupGuide(v => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-white/[0.04] hover:bg-white/[0.09] text-slate-200 border border-white/[0.09] transition-colors whitespace-nowrap shrink-0"
          >
            <BookOpen size={13} className="text-[#7aa7ff]" />
            <span>{showSetupGuide ? 'Tutup Panduan' : 'Panduan Setup'}</span>
          </button>

          <button
            type="button"
            disabled={safeChecking}
            onClick={() => void handleRunSafeCheck()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-emerald-400/15 hover:bg-emerald-400/25 text-emerald-200 border border-emerald-400/40 transition-colors whitespace-nowrap shrink-0"
          >
            {safeChecking ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
            <span>Mode Cek Aman (Read-Only)</span>
          </button>

          <button
            type="button"
            onClick={() => void handleConnectAmoy()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.09] transition-colors whitespace-nowrap shrink-0"
          >
            <PackageCheck size={13} className="text-emerald-400" />
            <span>
              {walletAddr
                ? walletChainId === POLYGON_AMOY_PRESET.chainId
                  ? `Amoy Ready · ${walletAddr.slice(0, 6)}…${walletAddr.slice(-4)}`
                  : `Switch Amoy (${walletAddr.slice(0, 6)}…)`
                : isId
                ? 'Siapkan Wallet Polygon Amoy'
                : 'Prepare Amoy Wallet'}
            </span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {freezeWeb3Execution && (
          <div className="rounded-lg border border-amber-400/40 bg-amber-400/[0.08] px-3 py-2 text-xs text-amber-100 flex items-center gap-2">
            <Lock size={14} className="text-amber-300 shrink-0" />
            <span>
              <strong>Eksekusi Web3 Dibekukan:</strong> Pengiriman transaksi ke smart contract dikunci sementara oleh Developer. Anda tetap bisa menjalankan <strong>Mode Cek Aman (Read-Only)</strong> tanpa biaya gas atau tanda tangan.
            </span>
          </div>
        )}

        {showSetupGuide && (
          <div className="rounded-lg border border-[#2962ff]/35 bg-[#2962ff]/[0.06] p-3.5 text-xs space-y-2.5">
            <div className="font-semibold text-white flex items-center gap-2">
              <BookOpen size={14} className="text-[#7aa7ff]" />
              <span>Panduan Setup Langkah demi Langkah (Polygon Amoy Testnet &amp; AIOracle)</span>
            </div>
            <ol className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px] text-slate-300">
              <li className="rounded-md bg-[#080b12] border border-white/[0.07] p-2.5 space-y-1">
                <div className="font-bold text-[#8cb4ff]">1. Tambah Jaringan Amoy</div>
                <p>Klik <strong>Siapkan Wallet Polygon Amoy</strong> agar MetaMask otomatis memakai Chain ID <code>80002</code> (RPC HTTPS resmi).</p>
              </li>
              <li className="rounded-md bg-[#080b12] border border-white/[0.07] p-2.5 space-y-1">
                <div className="font-bold text-[#8cb4ff]">2. Ambil POL Testnet</div>
                <p>Gunakan faucet resmi Polygon Amoy untuk mendapatkan saldo uji <code>POL</code> gratis (jangan pakai dana asli mainnet saat tes).</p>
              </li>
              <li className="rounded-md bg-[#080b12] border border-white/[0.07] p-2.5 space-y-1">
                <div className="font-bold text-[#8cb4ff]">3. Deploy AIOracle.sol</div>
                <p>Compile &amp; deploy file <code>contracts/AIOracle.sol</code> di Remix IDE menggunakan wallet operator Anda pada jaringan 80002.</p>
              </li>
              <li className="rounded-md bg-[#080b12] border border-white/[0.07] p-2.5 space-y-1">
                <div className="font-bold text-[#8cb4ff]">4. Uji Mode Cek Aman</div>
                <p>Tempel alamat kontrak <code>0x…</code> di bawah lalu klik <strong>Mode Cek Aman (Read-Only)</strong> sebelum mengirim transaksi apa pun.</p>
              </li>
            </ol>
          </div>
        )}

        {safeCheckResults && (
          <div className="rounded-lg border border-white/[0.1] bg-[#080b12] p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-emerald-400" />
                <span>Hasil Mode Cek Aman (Tanpa Transaksi &amp; Tanpa Gas)</span>
              </span>
              <button
                type="button"
                onClick={() => setSafeCheckResults(null)}
                className="text-[11px] text-slate-400 hover:text-white"
              >
                Tutup
              </button>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {safeCheckResults.map(item => (
                <div
                  key={item.label}
                  className={`rounded-md border px-2.5 py-2 text-[11px] space-y-0.5 ${
                    item.status === 'pass'
                      ? 'border-emerald-400/30 bg-emerald-500/[0.06]'
                      : item.status === 'warn'
                      ? 'border-amber-400/35 bg-amber-400/[0.06]'
                      : 'border-rose-500/40 bg-rose-500/[0.07]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-white">
                    {item.status === 'pass' ? (
                      <CheckCircle2 size={12} className="text-emerald-400 shrink-0" />
                    ) : (
                      <AlertTriangle
                        size={12}
                        className={item.status === 'warn' ? 'text-amber-300 shrink-0' : 'text-rose-400 shrink-0'}
                      />
                    )}
                    <span className="truncate">{item.label}</span>
                  </div>
                  <p className="text-[10px] text-slate-300 leading-relaxed">{item.detail}</p>
                </div>
              ))}
            </div>
          </div>
        )}
        {/* Target Contract + Threshold Rule + Live Amoy Gas Estimation */}
        <div className="grid md:grid-cols-12 gap-3 text-xs">
          <label className="md:col-span-5 block">
            <span className="text-slate-400 block mb-1">
              {isId
                ? 'Alamat Kontrak AIOracle (Polygon Amoy · Chain 80002)'
                : 'Polygon Amoy AIOracle Address (Chain 80002)'}
            </span>
            <input
              type="text"
              value={contractAddress}
              onChange={e => setContractAddress(e.target.value)}
              placeholder="0xAlamatSmartContractDiPolygonAmoy"
              className="w-full px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/[0.08] text-white font-mono text-xs focus:outline-none focus:border-emerald-400/50"
            />
          </label>

          <label className="md:col-span-4 block">
            <span className="text-slate-400 block mb-1">
              {isId ? 'Encoding Keputusan & Tensor' : 'Decision & Tensor Encoding'}
            </span>
            <select
              value={decisionThreshold}
              onChange={e => setDecisionThreshold(e.target.value as 'disetujui70' | 'bullish55')}
              className="w-full px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/[0.08] text-white focus:outline-none focus:border-emerald-400/50"
            >
              <option value="disetujui70" className="bg-[#0b0f17]">
                Skor ≥ 70 → DISETUJUI / DITOLAK + TensorHash
              </option>
              <option value="bullish55" className="bg-[#0b0f17]">
                Market Signal (BULLISH / BEARISH) + TensorHash
              </option>
            </select>
          </label>

          <div className="md:col-span-3 rounded-lg bg-white/[0.025] border border-white/[0.06] px-3 py-2 flex items-center justify-between tabular">
            <div>
              <div className="text-[11px] text-slate-400 flex items-center gap-1">
                <Fuel size={11} className="text-amber-400" />
                <span>Amoy Est. Gas</span>
              </div>
              <div className="text-xs font-semibold text-white mt-0.5">
                {gasEst ? `${gasEst.gasUnits} units (${gasEst.estFeeNative} POL)` : '—'}
              </div>
            </div>
            <button
              type="button"
              disabled={estimating || !isValidEvmAddress(contractAddress)}
              onClick={() => void refreshAmoyGasEstimate()}
              title="Refresh Amoy Gas Estimate"
              className="p-1.5 rounded bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 disabled:opacity-40"
            >
              <RefreshCw size={12} className={estimating ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Packaged PyTorch Tensor & Encoded Calldata Inspector */}
        <div className="grid lg:grid-cols-2 gap-4 text-xs">
          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">
                {isId
                  ? '1. Kuantisasi Tensor Bobot PyTorch (int256[5] × 1e4)'
                  : '1. Quantized PyTorch Tensor Vector (int256[5] × 1e4)'}
              </span>
              <span className="text-[11px] font-mono text-emerald-400">
                {packaged.calldataByteLength} bytes
              </span>
            </div>

            <div className="grid grid-cols-5 gap-1.5 text-center tabular">
              {(
                [
                  ['t[0] Ord', packaged.tensorScaled[0]],
                  ['t[1] Fnd', packaged.tensorScaled[1]],
                  ['t[2] Whl', packaged.tensorScaled[2]],
                  ['t[3] Div', packaged.tensorScaled[3]],
                  ['t[4] Trd', packaged.tensorScaled[4]],
                ] as const
              ).map(([label, val]) => (
                <div
                  key={label}
                  className="rounded bg-white/[0.03] border border-white/[0.06] py-1.5 px-1"
                >
                  <div className="text-[10px] text-slate-400">{label}</div>
                  <div className="font-mono font-semibold text-white mt-0.5">{val}</div>
                </div>
              ))}
            </div>

            <div className="text-[11px] text-slate-400 space-y-1 font-mono">
              <div className="truncate">
                <span className="text-slate-500">keccak256(tensor): </span>
                <span className="text-slate-200">{packaged.tensorDigest}</span>
              </div>
              <div className="truncate">
                <span className="text-slate-500">_skor / _status: </span>
                <span className="text-emerald-300">
                  ({packaged.score}, "{packaged.packedStatus}")
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.08] bg-[#080b12] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">
                {isId
                  ? `2. Calldata EVM Siap Kirim (Selector ${packaged.functionSelector})`
                  : `2. Encoded EVM Calldata (${packaged.functionSelector})`}
              </span>
              <button
                type="button"
                onClick={copyCalldata}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-slate-200 transition-colors"
              >
                {copiedCalldata ? (
                  <Check size={11} className="text-emerald-400" />
                ) : (
                  <Copy size={11} />
                )}
                <span>{copiedCalldata ? 'Disalin' : 'Copy Calldata'}</span>
              </button>
            </div>

            <div className="rounded bg-[#06080c] border border-white/[0.06] p-2.5 font-mono text-[10px] text-slate-300 break-all max-h-20 overflow-y-auto leading-relaxed">
              {packaged.calldataHex}
            </div>

            <button
              type="button"
              disabled={submitting || freezeWeb3Execution || !isValidEvmAddress(contractAddress)}
              onClick={() => void handleSubmitPolygonAmoy()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#2962ff]/25 text-[#8cb4ff] border border-[#2962ff]/45 hover:bg-[#2962ff]/35 disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              {submitting ? (
                <Loader2 size={14} className="animate-spin" />
              ) : freezeWeb3Execution ? (
                <Lock size={14} />
              ) : (
                <Send size={14} />
              )}
              <span>
                {freezeWeb3Execution
                  ? 'Submit Dikunci (Mode Freeze Web3 Aktif)'
                  : isId
                  ? `Submit Calldata AIOracle ke Polygon Amoy (Chain 80002)`
                  : `Submit Packaged Calldata to Polygon Amoy (80002)`}
              </span>
            </button>
          </div>
        </div>

        {bridgeNotice && (
          <div
            className={`rounded-lg px-3 py-2 text-xs border flex flex-wrap items-center justify-between gap-2 ${
              bridgeNotice.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            <span>{bridgeNotice.text}</span>
            {bridgeNotice.txHash && txExplorerUrl(POLYGON_AMOY_PRESET, bridgeNotice.txHash) && (
              <a
                href={txExplorerUrl(POLYGON_AMOY_PRESET, bridgeNotice.txHash)!}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 underline font-medium"
              >
                <span>Amoy PolygonScan</span>
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
