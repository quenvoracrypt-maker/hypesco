import { useMemo, useState } from 'react';
import * as d3 from 'd3';
import type { ValidatorSummary } from '../api';
import type { OracleConsensusReceipt } from '../blockchainOracle';
import type { OracleDeploymentRecord } from '../federatedAi';

export interface RpcLatencySample {
  label: string;
  chainId: number;
  latencyMs: number;
  blockNumber: number | null;
  blockConfirmSec: number | null;
  measuredAtMs: number;
}

interface OracleD3ConsensusChartProps {
  lang: 'id' | 'en';
  liveBullishScore: number;
  receipts: OracleConsensusReceipt[];
  publicOracles: OracleDeploymentRecord[];
  l1Validators: ValidatorSummary[];
  rpcLatencies: RpcLatencySample[];
  lastProbeMs?: number | null;
}

export function OracleD3ConsensusChart({
  lang,
  liveBullishScore,
  receipts,
  publicOracles,
  l1Validators,
  rpcLatencies,
  lastProbeMs = null,
}: OracleD3ConsensusChartProps) {
  const isId = lang === 'id';
  const [hoveredBin, setHoveredBin] = useState<number | null>(null);
  const [hoveredValIdx, setHoveredValIdx] = useState<number | null>(null);
  const [scoreFilter, setScoreFilter] = useState<'all' | 'onchain'>('all');
  const [latencyAxisMode, setLatencyAxisMode] = useState<'confirm' | 'rpc'>('confirm');

  // 1. D3 Consensus Score Distribution Histogram (0..100 in 5 buckets)
  const histogramData = useMemo(() => {
    const scores: number[] = [];
    for (const r of receipts) {
      if (scoreFilter === 'onchain' && r.source === 'wallet-attestation') continue;
      if (Number.isFinite(r.score)) scores.push(Math.max(0, Math.min(100, r.score)));
    }
    if (scoreFilter === 'all') {
      for (const o of publicOracles) {
        if (Number.isFinite(o.latestScore)) scores.push(Math.max(0, Math.min(100, o.latestScore)));
      }
    }
    if (Number.isFinite(liveBullishScore)) {
      scores.push(Math.max(0, Math.min(100, liveBullishScore)));
    }

    const thresholds = [0, 20, 40, 60, 80];
    const binner = d3
      .bin<number, number>()
      .domain([0, 100])
      .thresholds(thresholds);
    const bins = binner(scores);

    const W = 400;
    const H = 172;
    const padL = 30;
    const padR = 12;
    const padT = 18;
    const padB = 26;

    const xScale = d3
      .scaleBand<string>()
      .domain(bins.map((_, i) => String(i)))
      .range([padL, W - padR])
      .padding(0.24);

    const maxCount = Math.max(1, d3.max(bins, b => b.length) || 1);
    const yScale = d3
      .scaleLinear()
      .domain([0, maxCount])
      .nice()
      .range([H - padB, padT]);

    const xLinear = d3.scaleLinear().domain([0, 100]).range([padL, W - padR]);
    const thresholdX = xLinear(70);
    const liveScoreClamped = Math.max(0, Math.min(100, liveBullishScore));
    const liveScoreX = xLinear(liveScoreClamped);
    const approvalRatePct =
      scores.length > 0 ? (scores.filter(s => s >= 70).length / scores.length) * 100 : 0;

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      bins,
      totalSamples: scores.length,
      avgScore: d3.mean(scores) ?? liveBullishScore,
      approvalRatePct,
      xScale,
      yScale,
      thresholdX,
      liveScoreX,
      liveScoreClamped,
    };
  }, [receipts, publicOracles, liveBullishScore, scoreFilter]);

  // 2. D3 Validator Stake Weights & Real-Time Block Confirmation Times / RPC Latency
  const validatorChart = useMemo(() => {
    const W = 440;
    const H = 172;
    const padL = 44;
    const padR = 16;
    const padT = 18;
    const padB = 26;

    const totalL1Stake = d3.sum(l1Validators, v => Number(v.stake) || 0) || 1;
    const sorted = [...l1Validators]
      .filter(v => !v.isJailed)
      .sort((a, b) => Number(b.stake) - Number(a.stake))
      .slice(0, 10);

    // Real block confirmation intervals from on-chain tx receipts
    const onChainDeltasSec: number[] = [];
    const sortedOnChain = receipts
      .filter(r => r.blockNumber > 0 && r.timestampMs > 0)
      .sort((a, b) => a.blockNumber - b.blockNumber);
    for (let i = 1; i < sortedOnChain.length; i++) {
      const dBlocks = sortedOnChain[i].blockNumber - sortedOnChain[i - 1].blockNumber;
      const dSec = (sortedOnChain[i].timestampMs - sortedOnChain[i - 1].timestampMs) / 1000;
      if (dBlocks > 0 && dSec > 0 && dSec < 120) {
        onChainDeltasSec.push(dSec / dBlocks);
      }
    }

    const validRpcSamples = rpcLatencies.filter(r => r.latencyMs > 0);
    const validConfirmSamples = rpcLatencies.filter(
      r => r.blockConfirmSec !== null && r.blockConfirmSec > 0
    );

    const avgRpcMs =
      validRpcSamples.length > 0 ? d3.mean(validRpcSamples, r => r.latencyMs) ?? 220 : 220;
    const avgBlockConfirmSec =
      validConfirmSamples.length > 0
        ? d3.mean(validConfirmSamples, r => r.blockConfirmSec as number) ?? 2.2
        : onChainDeltasSec.length > 0
        ? d3.mean(onChainDeltasSec) ?? 2.2
        : 2.2;

    const points = sorted.map((v, idx) => {
      const stakeHypeM = Number(v.stake) / 1e8;
      const stakePct = (Number(v.stake) / totalL1Stake) * 100;
      const commissionPct = Number(v.commission || 0) * 100;
      const rpcSample =
        validRpcSamples.length > 0 ? validRpcSamples[idx % validRpcSamples.length] : null;
      const latencyMs = rpcSample ? Math.round(rpcSample.latencyMs) : Math.round(avgRpcMs);
      const confirmSec =
        rpcSample?.blockConfirmSec && rpcSample.blockConfirmSec > 0
          ? +rpcSample.blockConfirmSec.toFixed(2)
          : +avgBlockConfirmSec.toFixed(2);
      const xVal = latencyAxisMode === 'confirm' ? confirmSec : latencyMs;

      return {
        name: v.name || `${v.validator.slice(0, 8)}…`,
        stakeHypeM,
        stakePct,
        commissionPct,
        latencyMs,
        confirmSec,
        xVal,
        rpcLabel: rpcSample?.label || 'L1 RPC',
        blockNumber: rpcSample?.blockNumber ?? null,
      };
    });

    const maxStakePct = Math.max(5, d3.max(points, p => p.stakePct) || 20);
    const maxXVal =
      latencyAxisMode === 'confirm'
        ? Math.max(4, (d3.max(points, p => p.confirmSec) || 6) * 1.2)
        : Math.max(250, (d3.max(points, p => p.latencyMs) || 350) * 1.15);

    const xScale = d3
      .scaleLinear()
      .domain([0, maxXVal])
      .nice()
      .range([padL, W - padR]);

    const yScale = d3
      .scaleLinear()
      .domain([0, maxStakePct * 1.15])
      .nice()
      .range([H - padB, padT]);

    const rScale = d3
      .scaleSqrt()
      .domain([0, maxStakePct])
      .range([4, 14]);

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      points,
      xScale,
      yScale,
      rScale,
      avgRpcMs: Math.round(avgRpcMs),
      avgBlockConfirmSec: +avgBlockConfirmSec.toFixed(2),
    };
  }, [l1Validators, receipts, rpcLatencies, latencyAxisMode]);

  const activeBin =
    hoveredBin !== null && histogramData.bins[hoveredBin]
      ? histogramData.bins[hoveredBin]
      : null;
  const activeVal =
    hoveredValIdx !== null && validatorChart.points[hoveredValIdx]
      ? validatorChart.points[hoveredValIdx]
      : null;

  return (
    <div className="space-y-2.5">
      <div className="grid lg:grid-cols-2 gap-3 text-xs">
        {/* Left D3 Chart: Consensus Score Distribution */}
        <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-white">
                {isId
                  ? 'Distribusi Konsensus Skor AI (D3 Histogram)'
                  : 'AI Consensus Score Distribution (D3)'}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {activeBin ? (
                  <span>
                    Range {activeBin.x0}–{activeBin.x1} ·{' '}
                    <strong className="text-emerald-400">{activeBin.length}</strong> prediksi (
                    {((activeBin.length / Math.max(1, histogramData.totalSamples)) * 100).toFixed(0)}%)
                  </span>
                ) : (
                  <span>
                    {histogramData.totalSamples} sampel · Avg{' '}
                    <strong className="text-white">{histogramData.avgScore.toFixed(1)}</strong> · Pass ≥70:{' '}
                    <strong className="text-emerald-400">
                      {histogramData.approvalRatePct.toFixed(0)}%
                    </strong>
                  </span>
                )}
              </div>
            </div>

            <div className="inline-flex p-0.5 rounded bg-white/[0.03] border border-white/[0.08] text-[10px]">
              <button
                type="button"
                onClick={() => setScoreFilter('all')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  scoreFilter === 'all' ? 'bg-emerald-400/20 text-emerald-300' : 'text-slate-400 hover:text-white'
                }`}
              >
                {isId ? 'Semua' : 'All'}
              </button>
              <button
                type="button"
                onClick={() => setScoreFilter('onchain')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  scoreFilter === 'onchain' ? 'bg-[#2962ff]/25 text-[#8cb4ff]' : 'text-slate-400 hover:text-white'
                }`}
              >
                On-Chain
              </button>
            </div>
          </div>

          <svg
            viewBox={`0 0 ${histogramData.W} ${histogramData.H}`}
            className="w-full h-44 select-none"
            onMouseLeave={() => setHoveredBin(null)}
          >
            {/* Horizontal grid lines */}
            {histogramData.yScale.ticks(4).map(tick => {
              const y = histogramData.yScale(tick);
              return (
                <g key={tick}>
                  <line
                    x1={histogramData.padL}
                    y1={y}
                    x2={histogramData.W - histogramData.padR}
                    y2={y}
                    stroke="rgba(255,255,255,0.06)"
                    strokeDasharray="2 3"
                  />
                  <text
                    x={histogramData.padL - 5}
                    y={y + 3}
                    textAnchor="end"
                    fill="#64748b"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {tick}
                  </text>
                </g>
              );
            })}

            {/* Threshold line at score = 70 */}
            <line
              x1={histogramData.thresholdX}
              y1={histogramData.padT}
              x2={histogramData.thresholdX}
              y2={histogramData.H - histogramData.padB}
              stroke="#fbbf24"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
            <text
              x={histogramData.thresholdX + 4}
              y={histogramData.padT + 8}
              fill="#fbbf24"
              fontSize="8.5"
              fontFamily="monospace"
            >
              DISETUJUI ≥70
            </text>

            {/* Live Model Score Needle */}
            <line
              x1={histogramData.liveScoreX}
              y1={histogramData.padT}
              x2={histogramData.liveScoreX}
              y2={histogramData.H - histogramData.padB}
              stroke="#38bdf8"
              strokeWidth="1.4"
            />
            <circle
              cx={histogramData.liveScoreX}
              cy={histogramData.padT + 2}
              r={3}
              fill="#38bdf8"
            />
            <text
              x={Math.min(histogramData.W - 44, histogramData.liveScoreX + 4)}
              y={histogramData.padT + 18}
              fill="#38bdf8"
              fontSize="8.5"
              fontFamily="monospace"
            >
              LIVE {Math.round(histogramData.liveScoreClamped)}
            </text>

            {/* Histogram Bars */}
            {histogramData.bins.map((bin, i) => {
              const x = histogramData.xScale(String(i)) ?? 0;
              const bw = histogramData.xScale.bandwidth();
              const y = histogramData.yScale(bin.length);
              const barH = Math.max(2, histogramData.H - histogramData.padB - y);
              const mid = ((bin.x0 ?? 0) + (bin.x1 ?? 0)) / 2;
              const fill = mid >= 70 ? '#34d399' : mid >= 40 ? '#5b9cf6' : '#f43f5e';
              const isHot = hoveredBin === i;

              return (
                <g
                  key={i}
                  onMouseEnter={() => setHoveredBin(i)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x}
                    y={y}
                    width={bw}
                    height={barH}
                    rx={3}
                    fill={fill}
                    fillOpacity={isHot ? 0.92 : 0.65}
                    stroke={isHot ? '#ffffff' : 'none'}
                    strokeWidth={1}
                  />
                  {bin.length > 0 && (
                    <text
                      x={x + bw / 2}
                      y={Math.max(histogramData.padT + 9, y - 3)}
                      textAnchor="middle"
                      fill="#e2e8f0"
                      fontSize="8.5"
                      fontFamily="monospace"
                    >
                      {bin.length}
                    </text>
                  )}
                  <text
                    x={x + bw / 2}
                    y={histogramData.H - 8}
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {bin.x0}–{bin.x1}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Right D3 Chart: Validator Stake Weights vs Block Confirmation Time & RPC Latency */}
        <div className="rounded-lg border border-white/[0.07] bg-[#080b12] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-white">
                {isId
                  ? 'Bobot Stake Validator & Konfirmasi Blok (D3 Live)'
                  : 'Validator Stake Weights & Block Latency (D3)'}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {activeVal ? (
                  <span>
                    <strong className="text-white">{activeVal.name}</strong> ·{' '}
                    <strong className="text-emerald-400">
                      {activeVal.stakeHypeM.toFixed(2)}M HYPE ({activeVal.stakePct.toFixed(1)}%)
                    </strong>{' '}
                    · {activeVal.confirmSec}s/blk · {activeVal.latencyMs}ms ({activeVal.rpcLabel})
                  </span>
                ) : (
                  <span>
                    Avg Confirm{' '}
                    <strong className="text-emerald-300">
                      {validatorChart.avgBlockConfirmSec}s/blk
                    </strong>{' '}
                    · RPC <strong className="text-white">{validatorChart.avgRpcMs}ms</strong> ·{' '}
                    {validatorChart.points.length} validators
                  </span>
                )}
              </div>
            </div>

            <div className="inline-flex p-0.5 rounded bg-white/[0.03] border border-white/[0.08] text-[10px]">
              <button
                type="button"
                onClick={() => setLatencyAxisMode('confirm')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  latencyAxisMode === 'confirm'
                    ? 'bg-emerald-400/20 text-emerald-300'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Block (s)
              </button>
              <button
                type="button"
                onClick={() => setLatencyAxisMode('rpc')}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  latencyAxisMode === 'rpc'
                    ? 'bg-[#2962ff]/25 text-[#8cb4ff]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                RPC (ms)
              </button>
            </div>
          </div>

          <svg
            viewBox={`0 0 ${validatorChart.W} ${validatorChart.H}`}
            className="w-full h-44 select-none"
            onMouseLeave={() => setHoveredValIdx(null)}
          >
            {/* Y-Axis Grid (Stake Share %) */}
            {validatorChart.yScale.ticks(4).map(t => {
              const y = validatorChart.yScale(t);
              return (
                <g key={t}>
                  <line
                    x1={validatorChart.padL}
                    y1={y}
                    x2={validatorChart.W - validatorChart.padR}
                    y2={y}
                    stroke="rgba(255,255,255,0.06)"
                    strokeDasharray="2 3"
                  />
                  <text
                    x={validatorChart.padL - 5}
                    y={y + 3}
                    textAnchor="end"
                    fill="#64748b"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {t}%
                  </text>
                </g>
              );
            })}

            {/* X-Axis Ticks (Block Confirm Sec or RPC Latency ms) */}
            {validatorChart.xScale.ticks(4).map(t => {
              const x = validatorChart.xScale(t);
              return (
                <text
                  key={t}
                  x={x}
                  y={validatorChart.H - 8}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize="9"
                  fontFamily="monospace"
                >
                  {latencyAxisMode === 'confirm' ? `${t}s` : `${t}ms`}
                </text>
              );
            })}

            {/* Validator Stake Bubbles */}
            {validatorChart.points.map((pt, i) => {
              const cx = validatorChart.xScale(pt.xVal);
              const cy = validatorChart.yScale(pt.stakePct);
              const r = validatorChart.rScale(pt.stakePct);
              const isHot = hoveredValIdx === i;
              return (
                <g
                  key={pt.name + i}
                  onMouseEnter={() => setHoveredValIdx(i)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill={pt.commissionPct <= 5 ? '#34d399' : '#7aa7ff'}
                    fillOpacity={isHot ? 0.92 : 0.58}
                    stroke={isHot ? '#ffffff' : '#34d399'}
                    strokeWidth={isHot ? 1.8 : 1}
                  />
                  {r >= 7.5 && (
                    <text
                      x={cx}
                      y={cy - r - 3}
                      textAnchor="middle"
                      fill="#cbd5e1"
                      fontSize="8.5"
                    >
                      {pt.name.slice(0, 10)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Live Measured EVM Block Confirmation & RPC Latency Strip */}
      {rpcLatencies.length > 0 && (
        <div className="grid sm:grid-cols-3 gap-2 text-[11px] tabular-nums">
          {rpcLatencies.map(sample => (
            <div
              key={sample.chainId}
              className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-1.5 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <span className="font-semibold text-slate-200">{sample.label}</span>{' '}
                <span className="text-slate-500 font-mono">
                  {sample.blockNumber ? `#${sample.blockNumber.toLocaleString()}` : ''}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 font-mono">
                <span className="text-emerald-400">
                  {sample.blockConfirmSec !== null ? `${sample.blockConfirmSec.toFixed(2)}s/blk` : '—'}
                </span>
                <span className="text-slate-400">{Math.round(sample.latencyMs)}ms</span>
              </div>
            </div>
          ))}
        </div>
      )}
      {lastProbeMs && (
        <div className="text-[10px] text-slate-500 text-right tabular-nums">
          {isId ? 'Telemetri blok & validator terakhir diukur:' : 'Last validator & block probe:'}{' '}
          {new Date(lastProbeMs).toLocaleTimeString('en-GB')}
        </div>
      )}
    </div>
  );
}
