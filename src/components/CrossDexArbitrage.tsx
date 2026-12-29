import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, ArrowUpRight, Search } from 'lucide-react';
import { fmtPx, pc, tradeUrl, usd, type Market, type PerpDex } from '../api';
import { useLocal } from '../hooks';

interface CrossDexArbitrageProps {
  markets: Market[];
  dexs: PerpDex[];
  onPickCoin: (coin: string) => void;
  onOpenTerminal?: (coin: string) => void;
}

interface ArbitragePair {
  id: string;
  underlying: string;
  exactMatch: boolean;
  longLeg: Market;
  shortLeg: Market;
  netHourlyPct: number;
  spreadApr: number;
  priceGapPct: number;
  minOi: number;
  minVol: number;
  flagged: boolean;
}

function normalizeTicker(coin: string): string {
  const base = coin.includes(':') ? coin.split(':')[1] : coin;
  const upper = base.toUpperCase().replace(/^K(?=[A-Z]{3,})/, '').replace(/^1000/, '');
  // Map common wrapped/commodity aliases so Core vs HIP-3 pairs match cleanly
  if (upper === 'PAXG') return 'GOLD';
  if (upper === 'XAU') return 'GOLD';
  if (upper === 'XAG') return 'SILVER';
  if (upper === 'WTI' || upper === 'USOIL') return 'CL';
  return upper;
}

export function CrossDexArbitrage({
  markets,
  dexs,
  onPickCoin,
  onOpenTerminal,
}: CrossDexArbitrageProps) {
  const [notionalPerLeg, setNotionalPerLeg] = useLocal<number>('hs_arb_notional', 10000);
  const [leverage, setLeverage] = useLocal<number>('hs_arb_lev', 3);
  const [feePerSidePct, setFeePerSidePct] = useLocal<number>('hs_arb_fee', 0.045); // HL base perp taker 0.045%
  const [flagAprMin, setFlagAprMin] = useLocal<number>('hs_arb_flag_apr', 15);
  const [minOi, setMinOi] = useState<number>(100000);
  const [pairMode, setPairMode] = useState<'coreVsHip3' | 'exactOnly'>('coreVsHip3');
  const [search, setSearch] = useState('');

  const [selectedLongCoin, setSelectedLongCoin] = useState<string>('');
  const [selectedShortCoin, setSelectedShortCoin] = useState<string>('');

  const coreMarkets = useMemo(() => markets.filter(m => m.dex === ''), [markets]);
  const hip3Markets = useMemo(() => markets.filter(m => m.dex !== ''), [markets]);

  // Build auto-flagged Core vs HIP-3 and Cross-DEX pairs
  const pairs: ArbitragePair[] = useMemo(() => {
    const eligible = markets.filter(m => m.oi >= minOi && m.px > 0);
    const eligibleCore = eligible.filter(m => m.dex === '');
    const eligibleHip3 = eligible.filter(m => m.dex !== '');

    const out: ArbitragePair[] = [];
    const seenIds = new Set<string>();

    const addPair = (a: Market, b: Market, exactMatch: boolean, underlying: string) => {
      // Long lower funding, Short higher funding -> collect (short.funding - long.funding)
      const [longLeg, shortLeg] = a.funding <= b.funding ? [a, b] : [b, a];
      const key = `${longLeg.coin}__${shortLeg.coin}`;
      if (seenIds.has(key) || longLeg.coin === shortLeg.coin) return;
      seenIds.add(key);

      const netHourlyPct = shortLeg.funding - longLeg.funding;
      const spreadApr = netHourlyPct * 24 * 365;
      const priceGapPct = longLeg.px > 0 ? ((shortLeg.px - longLeg.px) / longLeg.px) * 100 : 0;

      out.push({
        id: key,
        underlying,
        exactMatch,
        longLeg,
        shortLeg,
        netHourlyPct,
        spreadApr,
        priceGapPct,
        minOi: Math.min(longLeg.oi, shortLeg.oi),
        minVol: Math.min(longLeg.vol, shortLeg.vol),
        flagged: spreadApr >= flagAprMin,
      });
    };

    // 1. Exact underlying matches across any distinct Hyperliquid DEX venues (Core <-> HIP-3 & HIP-3 <-> HIP-3)
    const bySymbol = new Map<string, Market[]>();
    for (const m of eligible) {
      const sym = normalizeTicker(m.coin);
      const arr = bySymbol.get(sym) || [];
      arr.push(m);
      bySymbol.set(sym, arr);
    }

    for (const [sym, list] of bySymbol.entries()) {
      if (list.length < 2) continue;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          if (list[i].dex === list[j].dex) continue;
          addPair(list[i], list[j], true, sym);
        }
      }
    }

    // 2. Core vs HIP-3 cross-venue carry spreads (pairing top Core anchors/extremes with extreme HIP-3 perps)
    if (pairMode === 'coreVsHip3' && eligibleCore.length && eligibleHip3.length) {
      const topHip3ByFunding = [...eligibleHip3]
        .sort((a, b) => Math.abs(b.fundingApr) - Math.abs(a.fundingApr))
        .slice(0, 28);
      const topCoreByFunding = [...eligibleCore]
        .sort((a, b) => Math.abs(b.fundingApr) - Math.abs(a.fundingApr))
        .slice(0, 20);
      const coreMajors = eligibleCore.filter(m => ['BTC', 'ETH', 'SOL', 'HYPE'].includes(m.coin));
      const corePool = Array.from(new Map([...coreMajors, ...topCoreByFunding].map(m => [m.coin, m])).values());

      for (const h of topHip3ByFunding) {
        for (const c of corePool) {
          if (Math.abs(h.fundingApr - c.fundingApr) < 5) continue;
          const exact = normalizeTicker(h.coin) === normalizeTicker(c.coin);
          addPair(c, h, exact, `${normalizeTicker(c.coin)} / ${normalizeTicker(h.coin)}`);
        }
      }
    }

    const q = search.trim().toLowerCase();
    return out
      .filter(p => {
        if (!q) return true;
        return (
          p.longLeg.coin.toLowerCase().includes(q) ||
          p.shortLeg.coin.toLowerCase().includes(q) ||
          p.longLeg.dexLabel.toLowerCase().includes(q) ||
          p.shortLeg.dexLabel.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.exactMatch !== b.exactMatch) return a.exactMatch ? -1 : 1;
        return b.spreadApr - a.spreadApr;
      })
      .slice(0, 80);
  }, [markets, minOi, flagAprMin, pairMode, search]);

  // Auto-select top flagged pair in calculator if none selected yet
  useEffect(() => {
    if ((!selectedLongCoin || !selectedShortCoin) && pairs.length > 0) {
      setSelectedLongCoin(pairs[0].longLeg.coin);
      setSelectedShortCoin(pairs[0].shortLeg.coin);
    } else if ((!selectedLongCoin || !selectedShortCoin) && coreMarkets.length && hip3Markets.length) {
      setSelectedLongCoin(coreMarkets[0].coin);
      setSelectedShortCoin(hip3Markets[0].coin);
    }
  }, [pairs, coreMarkets, hip3Markets, selectedLongCoin, selectedShortCoin]);

  const longMarket = useMemo(
    () => markets.find(m => m.coin === selectedLongCoin) || pairs[0]?.longLeg || coreMarkets[0] || null,
    [markets, selectedLongCoin, pairs, coreMarkets]
  );
  const shortMarket = useMemo(
    () => markets.find(m => m.coin === selectedShortCoin) || pairs[0]?.shortLeg || hip3Markets[0] || null,
    [markets, selectedShortCoin, pairs, hip3Markets]
  );

  const calc = useMemo(() => {
    if (!longMarket || !shortMarket) return null;
    const maxSafeLev = Math.max(1, Math.min(longMarket.maxLev, shortMarket.maxLev));
    const effectiveLev = Math.min(maxSafeLev, Math.max(1, leverage));
    // Collecting short funding minus paying long funding
    const netHourlyPct = shortMarket.funding - longMarket.funding;
    const spreadApr = netHourlyPct * 24 * 365;
    const marginRequired = (notionalPerLeg * 2) / effectiveLev;
    const hourlyUsd = (notionalPerLeg * netHourlyPct) / 100;
    const dailyUsd = hourlyUsd * 24;
    const monthlyUsd = dailyUsd * 30;
    const annualUsd = hourlyUsd * 24 * 365;
    const marginRoeApr = marginRequired > 0 ? (annualUsd / marginRequired) * 100 : 0;
    // 4 executions round-trip (open + close on both legs)
    const roundTripFeesUsd = notionalPerLeg * 4 * (feePerSidePct / 100);
    const breakevenHours = hourlyUsd > 0 ? roundTripFeesUsd / hourlyUsd : null;
    const priceSpreadPct =
      longMarket.px > 0 ? ((shortMarket.px - longMarket.px) / longMarket.px) * 100 : 0;

    return {
      maxSafeLev,
      effectiveLev,
      netHourlyPct,
      spreadApr,
      marginRequired,
      hourlyUsd,
      dailyUsd,
      monthlyUsd,
      annualUsd,
      marginRoeApr,
      roundTripFeesUsd,
      breakevenHours,
      priceSpreadPct,
    };
  }, [longMarket, shortMarket, notionalPerLeg, leverage, feePerSidePct]);

  const flaggedCount = useMemo(() => pairs.filter(p => p.flagged).length, [pairs]);
  const exactCount = useMemo(() => pairs.filter(p => p.exactMatch).length, [pairs]);

  const sortedAllMarkets = useMemo(
    () => [...markets].sort((a, b) => a.coin.localeCompare(b.coin)),
    [markets]
  );

  return (
    <div className="surface overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-white">
              Cross-DEX Funding Rate Arbitrage Calculator
            </h3>
            <span className="text-xs text-emerald-300 tabular font-medium">
              {flaggedCount} flagged ≥ {flagAprMin}% APR · {exactCount} exact asset pairs
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Annualized carry spreads between Hyperliquid Core & HIP-3 Perp DEXes ({dexs.length} venues live)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Filter ticker or DEX…"
              className="pl-8 pr-2.5 py-1.5 w-40 rounded-lg text-xs bg-white/[0.03] border border-white/[0.08] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
            />
          </div>

          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white/[0.03] border border-white/[0.06] text-xs">
            <button
              onClick={() => setPairMode('coreVsHip3')}
              className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                pairMode === 'coreVsHip3' ? 'bg-emerald-400/15 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Core ↔ HIP-3 Spreads
            </button>
            <button
              onClick={() => setPairMode('exactOnly')}
              className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                pairMode === 'exactOnly' ? 'bg-emerald-400/15 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Same-Asset Arb Only
            </button>
          </div>

          <select
            value={minOi}
            onChange={e => setMinOi(+e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-[#0d1118] border border-white/[0.08] text-slate-200 tabular focus:outline-none focus:border-emerald-400/50"
          >
            <option value={0}>Any OI</option>
            <option value={100000}>Min OI $100K</option>
            <option value={500000}>Min OI $500K</option>
            <option value={1000000}>Min OI $1M</option>
          </select>

          <select
            value={flagAprMin}
            onChange={e => setFlagAprMin(+e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-[#0d1118] border border-white/[0.08] text-slate-200 tabular focus:outline-none focus:border-emerald-400/50"
          >
            <option value={10}>Flag ≥ 10% APR</option>
            <option value={15}>Flag ≥ 15% APR</option>
            <option value={25}>Flag ≥ 25% APR</option>
            <option value={50}>Flag ≥ 50% APR</option>
          </select>
        </div>
      </div>

      {/* Interactive 2-Leg Spread & Yield Calculator */}
      {longMarket && shortMarket && calc && (
        <div className="p-4 border-b border-white/[0.08] bg-white/[0.015] space-y-3">
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <label className="block">
              <span className="text-emerald-400 font-medium block mb-1">
                Long Leg (Pay/Collect Lower Fund)
              </span>
              <select
                value={longMarket.coin}
                onChange={e => setSelectedLongCoin(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d1118] border border-emerald-400/30 text-white tabular focus:outline-none focus:border-emerald-400"
              >
                {sortedAllMarkets.map(m => (
                  <option key={`L-${m.coin}`} value={m.coin}>
                    {m.coin} ({m.dexLabel}) · {m.fundingApr >= 0 ? '+' : ''}{m.fundingApr.toFixed(1)}%
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-rose-400 font-medium block mb-1">
                Short Leg (Collect Higher Fund)
              </span>
              <select
                value={shortMarket.coin}
                onChange={e => setSelectedShortCoin(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d1118] border border-rose-400/30 text-white tabular focus:outline-none focus:border-rose-400"
              >
                {sortedAllMarkets.map(m => (
                  <option key={`S-${m.coin}`} value={m.coin}>
                    {m.coin} ({m.dexLabel}) · {m.fundingApr >= 0 ? '+' : ''}{m.fundingApr.toFixed(1)}%
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-slate-400 block mb-1">Size per Leg ($)</span>
              <input
                type="number"
                min={100}
                step={500}
                value={notionalPerLeg}
                onChange={e => setNotionalPerLeg(Math.max(0, +e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-white tabular focus:outline-none focus:border-emerald-400/50"
              />
            </label>

            <label className="block">
              <span className="text-slate-400 block mb-1">
                Leverage (max {calc.maxSafeLev}x)
              </span>
              <input
                type="number"
                min={1}
                max={calc.maxSafeLev}
                value={calc.effectiveLev}
                onChange={e => setLeverage(Math.max(1, Math.min(calc.maxSafeLev, +e.target.value)))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.08] text-white tabular focus:outline-none focus:border-emerald-400/50"
              />
            </label>

            <label className="block">
              <span className="text-slate-400 block mb-1">Fee Tier (Per Side)</span>
              <select
                value={feePerSidePct}
                onChange={e => setFeePerSidePct(+e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d1118] border border-white/[0.08] text-white tabular focus:outline-none focus:border-emerald-400/50"
              >
                <option value={0.045}>Taker 0.045% (0.18% RT)</option>
                <option value={0.028}>Mixed 0.028% (0.11% RT)</option>
                <option value={0.01}>Maker 0.010% (0.04% RT)</option>
              </select>
            </label>
          </div>

          {/* Calculated Yield & Breakeven Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1">
            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2">
              <div className="text-[11px] text-slate-400">Net Spread APR</div>
              <div className={`text-base font-semibold tabular ${pc(calc.spreadApr)}`}>
                {calc.spreadApr >= 0 ? '+' : ''}{calc.spreadApr.toFixed(2)}%
              </div>
              <div className="text-[11px] text-slate-500 tabular">
                {calc.netHourlyPct >= 0 ? '+' : ''}{calc.netHourlyPct.toFixed(4)}% / 1h
              </div>
            </div>

            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2">
              <div className="text-[11px] text-slate-400">Margin ROE APR ({calc.effectiveLev}x)</div>
              <div className={`text-base font-semibold tabular ${pc(calc.marginRoeApr)}`}>
                {calc.marginRoeApr >= 0 ? '+' : ''}{calc.marginRoeApr.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500 tabular">
                Margin {usd(calc.marginRequired)}
              </div>
            </div>

            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2">
              <div className="text-[11px] text-slate-400">Est. 30-Day Yield</div>
              <div className={`text-base font-semibold tabular ${pc(calc.monthlyUsd)}`}>
                {calc.monthlyUsd >= 0 ? '+' : ''}{usd(calc.monthlyUsd)}
              </div>
              <div className="text-[11px] text-slate-500 tabular">
                {calc.dailyUsd >= 0 ? '+' : ''}{usd(calc.dailyUsd)} / day
              </div>
            </div>

            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2">
              <div className="text-[11px] text-slate-400">Annualized Carry</div>
              <div className={`text-base font-semibold tabular ${pc(calc.annualUsd)}`}>
                {calc.annualUsd >= 0 ? '+' : ''}{usd(calc.annualUsd)}
              </div>
              <div className="text-[11px] text-slate-500 tabular">
                {calc.hourlyUsd >= 0 ? '+' : ''}{usd(calc.hourlyUsd)} / hr
              </div>
            </div>

            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2">
              <div className="text-[11px] text-slate-400">Fee Breakeven</div>
              <div className="text-base font-semibold tabular text-amber-300">
                {calc.breakevenHours !== null
                  ? calc.breakevenHours >= 24
                    ? `${(calc.breakevenHours / 24).toFixed(1)}d`
                    : `${calc.breakevenHours.toFixed(1)}h`
                  : 'Neg Spread'}
              </div>
              <div className="text-[11px] text-slate-500 tabular">
                RT Fees {usd(calc.roundTripFeesUsd)}
              </div>
            </div>

            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2 flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Swap / Execute</span>
                <button
                  type="button"
                  onClick={() => {
                    const a = longMarket.coin;
                    setSelectedLongCoin(shortMarket.coin);
                    setSelectedShortCoin(a);
                  }}
                  className="text-slate-300 hover:text-white inline-flex items-center gap-0.5"
                  title="Flip Long / Short legs"
                >
                  <ArrowRightLeft size={11} />
                  <span>Flip</span>
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs pt-1">
                <a
                  href={tradeUrl(longMarket.coin)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-semibold text-emerald-400 hover:text-emerald-300 truncate"
                >
                  <span>L {longMarket.displayCoin}</span>
                  <ArrowUpRight size={11} />
                </a>
                <a
                  href={tradeUrl(shortMarket.coin)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-semibold text-rose-400 hover:text-rose-300 truncate"
                >
                  <span>S {shortMarket.displayCoin}</span>
                  <ArrowUpRight size={11} />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Auto-Flagged Spreads Table */}
      <div className="overflow-x-auto max-h-[400px]">
        <table className="w-full">
          <thead className="sticky top-0 bg-[#0d1118] z-10">
            <tr className="border-b border-white/[0.06]">
              <th>Pair / Match</th>
              <th>Long Leg (Venue · Fund APR)</th>
              <th>Short Leg (Venue · Fund APR)</th>
              <th className="text-right">1h Spread</th>
              <th className="text-right">Annual Spread</th>
              <th className="text-right">30d Carry ({usd(notionalPerLeg)})</th>
              <th className="text-right">Basis Gap</th>
              <th className="text-right">Min OI</th>
              <th className="text-right">Chart</th>
            </tr>
          </thead>
          <tbody>
            {pairs.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-xs text-slate-500">
                  No Cross-DEX funding arbitrage spreads match the current OI / mode filter.
                </td>
              </tr>
            ) : (
              pairs.map(p => {
                const isSelected =
                  longMarket?.coin === p.longLeg.coin && shortMarket?.coin === p.shortLeg.coin;
                const carry30d = ((notionalPerLeg * p.netHourlyPct) / 100) * 24 * 30;
                return (
                  <tr
                    key={p.id}
                    onClick={() => {
                      setSelectedLongCoin(p.longLeg.coin);
                      setSelectedShortCoin(p.shortLeg.coin);
                    }}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-emerald-400/[0.09]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td>
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-white">{p.underlying}</span>
                        {p.exactMatch && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-400/15 text-sky-300">
                            SAME ASSET
                          </span>
                        )}
                        {p.flagged && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-400/15 text-emerald-300">
                            FLAGGED
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="tabular">
                      <span className="font-medium text-emerald-400">{p.longLeg.coin}</span>{' '}
                      <span className="text-xs text-slate-500">({p.longLeg.dexLabel})</span>{' '}
                      <span className={`text-xs ${pc(p.longLeg.fundingApr)}`}>
                        {p.longLeg.fundingApr >= 0 ? '+' : ''}{p.longLeg.fundingApr.toFixed(1)}%
                      </span>
                    </td>

                    <td className="tabular">
                      <span className="font-medium text-rose-400">{p.shortLeg.coin}</span>{' '}
                      <span className="text-xs text-slate-500">({p.shortLeg.dexLabel})</span>{' '}
                      <span className={`text-xs ${pc(p.shortLeg.fundingApr)}`}>
                        {p.shortLeg.fundingApr >= 0 ? '+' : ''}{p.shortLeg.fundingApr.toFixed(1)}%
                      </span>
                    </td>

                    <td className={`text-right tabular ${pc(p.netHourlyPct)}`}>
                      {p.netHourlyPct >= 0 ? '+' : ''}{p.netHourlyPct.toFixed(4)}%
                    </td>

                    <td className={`text-right tabular font-semibold ${pc(p.spreadApr)}`}>
                      {p.spreadApr >= 0 ? '+' : ''}{p.spreadApr.toFixed(2)}%
                    </td>

                    <td className={`text-right tabular font-medium ${pc(carry30d)}`}>
                      {carry30d >= 0 ? '+' : ''}{usd(carry30d)}
                    </td>

                    <td className="text-right tabular text-xs text-slate-400">
                      {p.exactMatch
                        ? `${p.priceGapPct >= 0 ? '+' : ''}${p.priceGapPct.toFixed(2)}%`
                        : `${fmtPx(p.longLeg.px)} / ${fmtPx(p.shortLeg.px)}`}
                    </td>

                    <td className="text-right tabular text-slate-300">{usd(p.minOi)}</td>

                    <td className="text-right" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenTerminal
                            ? onOpenTerminal(p.shortLeg.dex ? p.shortLeg.coin : p.longLeg.coin)
                            : onPickCoin(p.shortLeg.dex ? p.shortLeg.coin : p.longLeg.coin)
                        }
                        className="text-xs text-emerald-400 hover:text-emerald-300 font-medium"
                      >
                        Terminal →
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
