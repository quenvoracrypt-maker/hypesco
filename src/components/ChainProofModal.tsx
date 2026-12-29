import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Search, ShieldCheck, X } from 'lucide-react';
import {
  explorerAddressUrl,
  explorerTxUrl,
  getBlockDetails,
  getTxDetails,
  getValidatorSummaries,
  short,
  type OnChainBlockDetails,
  type OnChainTxDetails,
  type PerpDex,
  type ValidatorSummary,
} from '../api';

interface ChainProofModalProps {
  open: boolean;
  initialTxHash: string | null;
  dexs: PerpDex[];
  onClose: () => void;
  onInspectWallet: (addr: string) => void;
}

export function ChainProofModal({
  open,
  initialTxHash,
  dexs,
  onClose,
  onInspectWallet,
}: ChainProofModalProps) {
  const [tab, setTab] = useState<'tx' | 'validators'>(initialTxHash ? 'tx' : 'validators');
  const [query, setQuery] = useState(initialTxHash || '');
  const [loadingTx, setLoadingTx] = useState(false);
  const [txError, setTxError] = useState('');
  const [txDetails, setTxDetails] = useState<OnChainTxDetails | null>(null);
  const [blockDetails, setBlockDetails] = useState<OnChainBlockDetails | null>(null);

  const [validators, setValidators] = useState<ValidatorSummary[]>([]);
  const [loadingVals, setLoadingVals] = useState(false);
  const [valsError, setValsError] = useState('');

  useEffect(() => {
    if (!open) return;
    if (initialTxHash) {
      setTab('tx');
      setQuery(initialTxHash);
    } else {
      setTab('validators');
    }
  }, [open, initialTxHash]);

  // Query live Hyperliquid L1 RPC for Tx / Block details
  const lookupChain = async (rawInput: string) => {
    const clean = rawInput.trim();
    if (!clean) return;
    setLoadingTx(true);
    setTxError('');
    setTxDetails(null);
    setBlockDetails(null);

    try {
      if (/^0x[a-fA-F0-9]{64}$/.test(clean)) {
        const tx = await getTxDetails(clean);
        if (!tx) {
          setTxError('Transaction hash not indexed yet on Hyperliquid L1 RPC.');
        } else {
          setTxDetails(tx);
          if (tx.block) {
            const blk = await getBlockDetails(tx.block).catch(() => null);
            setBlockDetails(blk);
          }
        }
      } else if (/^\d+$/.test(clean)) {
        const blk = await getBlockDetails(+clean);
        if (!blk) {
          setTxError(`Block #${clean} not found on Hyperliquid L1 RPC.`);
        } else {
          setBlockDetails(blk);
        }
      } else {
        setTxError('Paste a 66-character L1 Tx Hash (0x…) or numeric L1 Block Height.');
      }
    } catch (e) {
      setTxError(e instanceof Error ? e.message : 'Failed to query Hyperliquid L1 RPC');
    } finally {
      setLoadingTx(false);
    }
  };

  useEffect(() => {
    if (!open || !initialTxHash) return;
    lookupChain(initialTxHash);
  }, [open, initialTxHash]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingVals(true);
    setValsError('');
    getValidatorSummaries()
      .then(list => {
        if (!active) return;
        setValidators([...list].sort((a, b) => b.stake - a.stake));
      })
      .catch(e => {
        if (!active) return;
        setValsError(e instanceof Error ? e.message : 'Failed to fetch L1 validators');
      })
      .finally(() => {
        if (active) setLoadingVals(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const activeValidators = useMemo(() => validators.filter(v => !v.isJailed), [validators]);
  const totalStake = useMemo(
    () => activeValidators.reduce((s, v) => s + (v.stake || 0), 0),
    [activeValidators]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-xl bg-[#0d1118] border border-white/[0.12] shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck size={16} className="text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white truncate">
                Hyperliquid L1 On-Chain Verification
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                Live data queried directly from rpc.hyperliquid.xyz/explorer &amp; api.hyperliquid.xyz/info
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg bg-white/[0.03] border border-white/[0.06] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTab('tx')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  tab === 'tx' ? 'bg-emerald-400/15 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Tx / Block RPC
              </button>
              <button
                type="button"
                onClick={() => setTab('validators')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  tab === 'validators' ? 'bg-emerald-400/15 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                L1 Validators &amp; DEX Deployers
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06]"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === 'tx' ? (
            <>
              <form
                onSubmit={e => {
                  e.preventDefault();
                  lookupChain(query);
                }}
                className="flex flex-wrap gap-2"
              >
                <div className="relative flex-1 min-w-[240px]">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="Paste Hyperliquid L1 Tx Hash (0x…) or Block Height…"
                    className="w-full pl-8 pr-3 py-2 rounded-lg text-xs bg-white/[0.03] border border-white/[0.08] text-slate-100 placeholder:text-slate-500 tabular focus:outline-none focus:border-emerald-400/50"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loadingTx}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-400 text-slate-950 hover:bg-emerald-300 disabled:opacity-50 transition-colors"
                >
                  {loadingTx ? 'Querying L1…' : 'Verify on L1'}
                </button>
              </form>

              {txError && (
                <div className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-xs text-rose-300">
                  {txError}
                </div>
              )}

              {!txDetails && !blockDetails && !loadingTx && !txError && (
                <div className="py-10 text-center text-xs text-slate-400">
                  Click any Tx Hash in Live Trades, Whale Alerts, or Wallet Fills—or paste a Hyperliquid L1 hash above—to inspect its L1 block inclusion, proposer validator, and signed action payload.
                </div>
              )}

              {(txDetails || blockDetails) && (
                <div className="space-y-3">
                  {blockDetails && (
                    <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">
                          Hyperliquid L1 Block #{blockDetails.height.toLocaleString('en-US')}
                        </span>
                        <span className="text-xs text-emerald-300 tabular">
                          {blockDetails.numTxs} Txs in Block
                        </span>
                      </div>
                      <div className="grid sm:grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-slate-500 block">Block Hash</span>
                          <span className="tabular text-slate-200 break-all">{blockDetails.hash}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Block Proposer</span>
                          <a
                            href={explorerAddressUrl(blockDetails.proposer)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 tabular text-emerald-400 hover:text-emerald-300"
                          >
                            <span>{short(blockDetails.proposer)}</span>
                            <ArrowUpRight size={11} />
                          </a>
                          <span className="text-slate-500 ml-2 tabular">
                            {new Date(blockDetails.blockTime).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {txDetails && (
                    <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">
                          On-Chain L1 Transaction ({String(txDetails.action?.type || 'action')})
                        </span>
                        <a
                          href={explorerTxUrl(txDetails.hash)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 hover:text-emerald-300"
                        >
                          <span>Open Official Explorer</span>
                          <ArrowUpRight size={12} />
                        </a>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-3 text-xs">
                        <div>
                          <span className="text-slate-500 block">Transaction Hash</span>
                          <span className="tabular text-slate-200 break-all">{txDetails.hash}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Signer / Wallet</span>
                          <div className="flex items-center gap-3 mt-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                onInspectWallet(txDetails.user);
                                onClose();
                              }}
                              className="tabular text-emerald-400 hover:text-emerald-300 underline decoration-white/20 underline-offset-2"
                            >
                              {txDetails.user}
                            </button>
                          </div>
                        </div>
                        <div>
                          <span className="text-slate-500 block">L1 Block &amp; Timestamp</span>
                          <span className="tabular text-slate-200">
                            #{txDetails.block.toLocaleString('en-US')} · {new Date(txDetails.time).toLocaleString()}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Execution Status</span>
                          <span className={txDetails.error ? 'text-rose-400 font-medium' : 'text-emerald-400 font-medium'}>
                            {txDetails.error ? `Failed: ${txDetails.error}` : 'Confirmed on Hyperliquid L1'}
                          </span>
                        </div>
                      </div>

                      <div>
                        <span className="text-[11px] text-slate-500 block mb-1">Raw On-Chain Action Payload</span>
                        <pre className="p-2.5 rounded-lg bg-[#07090d] border border-white/[0.06] text-[11px] text-slate-300 tabular overflow-x-auto max-h-48">
                          {JSON.stringify(txDetails.action, null, 2)}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              {/* HIP-3 Perp DEX On-Chain Deployers */}
              <div>
                <h4 className="text-xs font-semibold text-white mb-2">
                  Active Hyperliquid Perp DEX Venues &amp; On-Chain Deployers ({dexs.length})
                </h4>
                <div className="overflow-x-auto rounded-lg border border-white/[0.08]">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-white/[0.06] bg-white/[0.02]">
                        <th>DEX Namespace</th>
                        <th>Full Name</th>
                        <th>Deployer Address</th>
                        <th className="text-right">Explorer</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dexs.map(d => (
                        <tr key={d.name || 'core'}>
                          <td className="font-semibold text-white tabular">{d.name || 'core'}</td>
                          <td className="text-xs text-slate-300">{d.fullName}</td>
                          <td className="text-xs tabular text-slate-400">
                            {d.deployer ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onInspectWallet(d.deployer!);
                                  onClose();
                                }}
                                className="hover:text-emerald-300 underline decoration-white/15 underline-offset-2"
                              >
                                {d.deployer}
                              </button>
                            ) : (
                              'Native L1 Core Clearinghouse'
                            )}
                          </td>
                          <td className="text-right">
                            {d.deployer ? (
                              <a
                                href={explorerAddressUrl(d.deployer)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
                              >
                                <span>Verify</span>
                                <ArrowUpRight size={11} />
                              </a>
                            ) : (
                              <a
                                href="https://app.hyperliquid.xyz/explorer"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
                              >
                                <span>Explorer</span>
                                <ArrowUpRight size={11} />
                              </a>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Active Hyperliquid L1 Validators */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h4 className="text-xs font-semibold text-white">
                    Hyperliquid L1 Consensus Validators ({activeValidators.length} active)
                  </h4>
                  <span className="text-xs text-slate-400 tabular">
                    Total Active Stake: {(totalStake / 1e6).toFixed(2)}M HYPE
                  </span>
                </div>

                {valsError && <p className="text-xs text-rose-400 mb-2">{valsError}</p>}

                <div className="overflow-x-auto max-h-64 rounded-lg border border-white/[0.08]">
                  <table className="w-full">
                    <thead className="sticky top-0 bg-[#0d1118]">
                      <tr className="border-b border-white/[0.06]">
                        <th>Validator</th>
                        <th>Address</th>
                        <th className="text-right">Recent Blocks</th>
                        <th className="text-right">Fee</th>
                        <th className="text-right">Stake (HYPE)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loadingVals && !validators.length ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                            Querying Hyperliquid L1 validator consensus…
                          </td>
                        </tr>
                      ) : (
                        activeValidators.slice(0, 30).map(v => (
                          <tr key={v.validator}>
                            <td className="font-medium text-white text-xs">{v.name || short(v.validator)}</td>
                            <td className="text-xs tabular">
                              <a
                                href={explorerAddressUrl(v.validator)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-slate-400 hover:text-emerald-300"
                              >
                                <span>{short(v.validator)}</span>
                                <ArrowUpRight size={11} />
                              </a>
                            </td>
                            <td className="text-right tabular text-xs text-slate-300">
                              {v.nRecentBlocks.toLocaleString('en-US')}
                            </td>
                            <td className="text-right tabular text-xs text-slate-400">
                              {(+v.commission * 100).toFixed(1)}%
                            </td>
                            <td className="text-right tabular text-xs text-emerald-300">
                              {(v.stake / 1e6).toFixed(2)}M
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
