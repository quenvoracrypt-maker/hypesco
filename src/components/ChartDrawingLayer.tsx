import { useCallback, useEffect, useState } from 'react';
import type { IChartApi, ISeriesApi, Logical, Time } from 'lightweight-charts';
import { fmtPx } from '../api';
import type { ChartDrawing, ChartPoint, DrawingTool } from '../chartTypes';
import type { ParsedCandle } from '../indicators';

interface ChartDrawingLayerProps {
  chart: IChartApi | null;
  series: ISeriesApi<'Candlestick'> | null;
  candles: ParsedCandle[];
  tfSeconds: number;
  tool: DrawingTool;
  drawings: ChartDrawing[];
  hidden?: boolean;
  locked?: boolean;
  magnet?: boolean;
  theme?: 'light' | 'dark';
  paneHeight?: number;
  onAddDrawing: (d: ChartDrawing) => void;
  onDeleteDrawing: (id: string) => void;
  onFinishTool: () => void;
}

const FIB_LEVELS = [
  { ratio: 0, color: '#787b86' },
  { ratio: 0.236, color: '#2962ff' },
  { ratio: 0.382, color: '#089981' },
  { ratio: 0.5, color: '#f59e0b' },
  { ratio: 0.618, color: '#d97706' },
  { ratio: 0.786, color: '#9c27b0' },
  { ratio: 1, color: '#787b86' },
] as const;

export function ChartDrawingLayer({
  chart,
  series,
  candles,
  tfSeconds,
  tool,
  drawings,
  hidden = false,
  locked = false,
  magnet = false,
  theme = 'dark',
  paneHeight,
  onAddDrawing,
  onDeleteDrawing,
  onFinishTool,
}: ChartDrawingLayerProps) {
  const [draftP1, setDraftP1] = useState<ChartPoint | null>(null);
  const [hoverPt, setHoverPt] = useState<ChartPoint | null>(null);
  const [brushPoints, setBrushPoints] = useState<ChartPoint[] | null>(null);
  const [pendingText, setPendingText] = useState<{
    pt: ChartPoint;
    x: number;
    y: number;
    value: string;
  } | null>(null);
  const [dims, setDims] = useState({ width: 0, height: 0 });
  const [, setTick] = useState(0);

  const isLight = theme === 'light';
  const tagBg = isLight ? '#ffffff' : '#131722';
  const tagText = isLight ? '#131722' : '#e2e8f0';
  const closeBg = isLight ? '#f0f3fa' : '#1e222d';
  const closeStroke = isLight ? '#cbd5e1' : '#475569';
  const closeText = isLight ? '#334155' : '#cbd5e1';

  useEffect(() => {
    setDraftP1(null);
    setHoverPt(null);
    setBrushPoints(null);
    setPendingText(null);
  }, [tool]);

  useEffect(() => {
    if (!chart) return;
    const bump = () => setTick(t => (t + 1) % 100000);
    const ts = chart.timeScale();
    ts.subscribeVisibleLogicalRangeChange(bump);
    ts.subscribeVisibleTimeRangeChange(bump);
    return () => {
      ts.unsubscribeVisibleLogicalRangeChange(bump);
      ts.unsubscribeVisibleTimeRangeChange(bump);
    };
  }, [chart]);

  // Snap to nearest OHLC when Magnet mode is enabled
  const snapToOhlc = useCallback(
    (timeSec: number, rawPrice: number): number => {
      if (!magnet || !candles.length) return rawPrice;
      let bestCandle = candles[0];
      let bestTimeDist = Math.abs((candles[0].time as number) - timeSec);
      for (let i = 1; i < candles.length; i++) {
        const d = Math.abs((candles[i].time as number) - timeSec);
        if (d < bestTimeDist) {
          bestTimeDist = d;
          bestCandle = candles[i];
        }
      }
      if (bestTimeDist > tfSeconds * 2) return rawPrice;
      const candidates = [bestCandle.open, bestCandle.high, bestCandle.low, bestCandle.close];
      let snapped = candidates[0];
      let minDiff = Math.abs(candidates[0] - rawPrice);
      for (let i = 1; i < candidates.length; i++) {
        const diff = Math.abs(candidates[i] - rawPrice);
        if (diff < minDiff) {
          minDiff = diff;
          snapped = candidates[i];
        }
      }
      return snapped;
    },
    [magnet, candles, tfSeconds]
  );

  const pixelToPoint = useCallback(
    (x: number, y: number, allowSnap = true): ChartPoint | null => {
      if (!chart || !series || !candles.length) return null;
      const price = series.coordinateToPrice(y);
      if (price === null) return null;

      const ts = chart.timeScale();
      const directTime = ts.coordinateToTime(x);
      let timeSec: number;
      if (directTime !== null) {
        timeSec = directTime as number;
      } else {
        const logical = ts.coordinateToLogical(x);
        if (logical === null) return null;
        const lastIdx = candles.length - 1;
        const lastTime = candles[lastIdx].time as number;
        const diffBars = Number(logical) - lastIdx;
        timeSec = Math.round(lastTime + diffBars * tfSeconds);
      }

      return {
        timeSec,
        price: allowSnap ? snapToOhlc(timeSec, Number(price)) : Number(price),
      };
    },
    [chart, series, candles, tfSeconds, snapToOhlc]
  );

  const pointToPixel = useCallback(
    (pt: ChartPoint): { x: number; y: number } | null => {
      if (!chart || !series || !candles.length) return null;
      const y = series.priceToCoordinate(pt.price);
      if (y === null) return null;

      const ts = chart.timeScale();
      const directX = ts.timeToCoordinate(pt.timeSec as Time);
      if (directX !== null) {
        return { x: Number(directX), y: Number(y) };
      }

      const lastIdx = candles.length - 1;
      const lastTime = candles[lastIdx].time as number;
      const firstTime = candles[0].time as number;
      if (pt.timeSec > lastTime) {
        const logical = (lastIdx + (pt.timeSec - lastTime) / tfSeconds) as Logical;
        const lx = ts.logicalToCoordinate(logical);
        if (lx !== null) return { x: Number(lx), y: Number(y) };
      } else if (pt.timeSec < firstTime) {
        const logical = ((pt.timeSec - firstTime) / tfSeconds) as Logical;
        const lx = ts.logicalToCoordinate(logical);
        if (lx !== null) return { x: Number(lx), y: Number(y) };
      } else {
        let lo = 0;
        let hi = lastIdx;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if ((candles[mid].time as number) < pt.timeSec) lo = mid + 1;
          else hi = mid;
        }
        const lx = ts.logicalToCoordinate(lo as Logical);
        if (lx !== null) return { x: Number(lx), y: Number(y) };
      }

      return null;
    },
    [chart, series, candles, tfSeconds]
  );

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setDims({ width: rect.width, height: rect.height });
    if (tool === 'cursor' || locked) return;

    if (tool === 'brush' && brushPoints) {
      const pt = pixelToPoint(e.clientX - rect.left, e.clientY - rect.top, false);
      if (pt) {
        setBrushPoints(prev => (prev ? [...prev, pt] : [pt]));
      }
      return;
    }

    const pt = pixelToPoint(e.clientX - rect.left, e.clientY - rect.top);
    if (pt) setHoverPt(pt);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool === 'cursor' || locked) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setDims({ width: rect.width, height: rect.height });
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (tool === 'brush') {
      const pt = pixelToPoint(x, y, false);
      if (pt) {
        e.currentTarget.setPointerCapture(e.pointerId);
        setBrushPoints([pt]);
      }
      return;
    }

    const pt = pixelToPoint(x, y);
    if (!pt) return;

    if (tool === 'text') {
      setPendingText({ pt, x, y, value: '' });
      return;
    }

    if (tool === 'hline') {
      onAddDrawing({
        id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'hline',
        price: pt.price,
        color: '#2962ff',
      });
      onFinishTool();
      return;
    }

    if (!draftP1) {
      setDraftP1(pt);
      return;
    }

    onAddDrawing({
      id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: tool,
      p1: draftP1,
      p2: pt,
      color: tool === 'trendline' ? '#2962ff' : tool === 'ray' ? '#f59e0b' : undefined,
    });
    setDraftP1(null);
    setHoverPt(null);
    onFinishTool();
  };

  const handlePointerUp = () => {
    if (tool === 'brush' && brushPoints) {
      if (brushPoints.length >= 2) {
        onAddDrawing({
          id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'brush',
          points: brushPoints,
          color: '#38bdf8',
        });
      }
      setBrushPoints(null);
      onFinishTool();
    }
  };

  const commitPendingText = () => {
    if (!pendingText) return;
    const label = pendingText.value.trim();
    if (label) {
      onAddDrawing({
        id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'text',
        point: pendingText.pt,
        label,
        color: '#e2e8f0',
      });
    }
    setPendingText(null);
    onFinishTool();
  };

  const previewDrawing: ChartDrawing | null = (() => {
    if (tool === 'cursor' || locked) return null;
    if (tool === 'brush' && brushPoints && brushPoints.length >= 2) {
      return { id: 'preview', type: 'brush', points: brushPoints, color: '#38bdf8' };
    }
    if (!hoverPt) return null;
    if (tool === 'hline') {
      return { id: 'preview', type: 'hline', price: hoverPt.price, color: '#2962ff' };
    }
    if (
      draftP1 &&
      (tool === 'trendline' ||
        tool === 'ray' ||
        tool === 'fib' ||
        tool === 'range' ||
        tool === 'measure')
    ) {
      return {
        id: 'preview',
        type: tool,
        p1: draftP1,
        p2: hoverPt,
        color: tool === 'trendline' ? '#2962ff' : tool === 'ray' ? '#f59e0b' : undefined,
      };
    }
    return null;
  })();

  const visibleDrawings = hidden ? [] : drawings;
  const allItems = previewDrawing ? [...visibleDrawings, previewDrawing] : visibleDrawings;
  const plotWidth = dims.width || 900;
  const canDelete = !locked && tool === 'cursor';

  return (
    <>
      <svg
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => setHoverPt(null)}
        style={paneHeight ? { height: `${paneHeight}px` } : undefined}
        className={`absolute top-0 left-0 right-0 w-full ${paneHeight ? '' : 'h-full'} z-10 overflow-hidden ${
          tool === 'cursor' || locked
            ? 'pointer-events-none'
            : 'pointer-events-auto cursor-crosshair'
        }`}
      >
        {allItems.map(d => {
          const isPreview = d.id === 'preview';
          const opacity = isPreview ? 0.72 : 1;

          if (d.type === 'hline') {
            if (!series) return null;
            const y = series.priceToCoordinate(d.price);
            if (y === null) return null;
            const yNum = Number(y);
            return (
              <g key={d.id} opacity={opacity}>
                <line
                  x1={0}
                  y1={yNum}
                  x2={plotWidth}
                  y2={yNum}
                  stroke={d.color}
                  strokeWidth={1.3}
                  strokeDasharray="4 4"
                />
                <rect
                  x={10}
                  y={yNum - 18}
                  width={88}
                  height={16}
                  rx={3}
                  fill={tagBg}
                  stroke={d.color}
                  strokeWidth={0.9}
                />
                <text x={16} y={yNum - 6} fill={tagText} fontSize={10} fontFamily="JetBrains Mono, monospace">
                  {fmtPx(d.price)}
                </text>
                {!isPreview && canDelete && (
                  <g
                    className="pointer-events-auto cursor-pointer"
                    onClick={e => {
                      e.stopPropagation();
                      onDeleteDrawing(d.id);
                    }}
                  >
                    <circle cx={106} cy={yNum - 10} r={7} fill={closeBg} stroke={closeStroke} strokeWidth={0.8} />
                    <text x={103} y={yNum - 7} fill={closeText} fontSize={10}>×</text>
                  </g>
                )}
              </g>
            );
          }

          if (d.type === 'brush') {
            const coords = d.points
              .map(pt => pointToPixel(pt))
              .filter((p): p is { x: number; y: number } => p !== null);
            if (coords.length < 2) return null;
            const pathD = coords
              .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
              .join(' ');
            const last = coords[coords.length - 1];
            const col = d.color || '#38bdf8';
            return (
              <g key={d.id} opacity={opacity}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={col}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {!isPreview && canDelete && (
                  <g
                    className="pointer-events-auto cursor-pointer"
                    onClick={e => {
                      e.stopPropagation();
                      onDeleteDrawing(d.id);
                    }}
                  >
                    <circle cx={last.x + 10} cy={last.y - 10} r={7} fill={closeBg} stroke={closeStroke} strokeWidth={0.8} />
                    <text x={last.x + 7} y={last.y - 7} fill={closeText} fontSize={10}>×</text>
                  </g>
                )}
              </g>
            );
          }

          if (d.type === 'text') {
            const c = pointToPixel(d.point);
            if (!c) return null;
            const w = Math.max(54, d.label.length * 6.8 + 16);
            return (
              <g key={d.id} opacity={opacity}>
                <rect
                  x={c.x}
                  y={c.y - 22}
                  width={w}
                  height={22}
                  rx={4}
                  fill={tagBg}
                  stroke="#38bdf8"
                  strokeWidth={0.9}
                />
                <text
                  x={c.x + 8}
                  y={c.y - 8}
                  fill={tagText}
                  fontSize={11}
                  fontFamily="Plus Jakarta Sans, sans-serif"
                  fontWeight={500}
                >
                  {d.label}
                </text>
                {!isPreview && canDelete && (
                  <g
                    className="pointer-events-auto cursor-pointer"
                    onClick={e => {
                      e.stopPropagation();
                      onDeleteDrawing(d.id);
                    }}
                  >
                    <circle cx={c.x + w + 8} cy={c.y - 11} r={7} fill={closeBg} stroke={closeStroke} strokeWidth={0.8} />
                    <text x={c.x + w + 5} y={c.y - 8} fill={closeText} fontSize={10}>×</text>
                  </g>
                )}
              </g>
            );
          }

          const c1 = pointToPixel(d.p1);
          const c2 = pointToPixel(d.p2);
          if (!c1 || !c2) return null;

          if (d.type === 'trendline') {
            const midX = (c1.x + c2.x) / 2;
            const midY = (c1.y + c2.y) / 2;
            const col = d.color || '#2962ff';
            return (
              <g key={d.id} opacity={opacity}>
                <line x1={c1.x} y1={c1.y} x2={c2.x} y2={c2.y} stroke={col} strokeWidth={1.8} />
                <circle cx={c1.x} cy={c1.y} r={3.5} fill={tagBg} stroke={col} strokeWidth={1.5} />
                <circle cx={c2.x} cy={c2.y} r={3.5} fill={tagBg} stroke={col} strokeWidth={1.5} />
                {!isPreview && canDelete && (
                  <g
                    className="pointer-events-auto cursor-pointer"
                    onClick={e => {
                      e.stopPropagation();
                      onDeleteDrawing(d.id);
                    }}
                  >
                    <circle cx={midX} cy={midY - 12} r={7} fill={closeBg} stroke={closeStroke} strokeWidth={0.8} />
                    <text x={midX - 3} y={midY - 9} fill={closeText} fontSize={10}>×</text>
                  </g>
                )}
              </g>
            );
          }

          if (d.type === 'ray') {
            const dx = c2.x - c1.x;
            const dy = c2.y - c1.y;
            let endX = c2.x;
            let endY = c2.y;
            if (Math.abs(dx) > 0.5) {
              const targetX = dx > 0 ? Math.max(plotWidth, 1600) : 0;
              const t = (targetX - c1.x) / dx;
              endX = targetX;
              endY = c1.y + dy * t;
            }
            const col = d.color || '#f59e0b';
            return (
              <g key={d.id} opacity={opacity}>
                <line
                  x1={c1.x}
                  y1={c1.y}
                  x2={endX}
                  y2={endY}
                  stroke={col}
                  strokeWidth={1.6}
                  strokeDasharray="6 3"
                />
                <circle cx={c1.x} cy={c1.y} r={3.5} fill={tagBg} stroke={col} strokeWidth={1.5} />
                <circle cx={c2.x} cy={c2.y} r={3} fill={col} />
                {!isPreview && canDelete && (
                  <g
                    className="pointer-events-auto cursor-pointer"
                    onClick={e => {
                      e.stopPropagation();
                      onDeleteDrawing(d.id);
                    }}
                  >
                    <circle cx={c2.x} cy={c2.y - 12} r={7} fill={closeBg} stroke={closeStroke} strokeWidth={0.8} />
                    <text x={c2.x - 3} y={c2.y - 9} fill={closeText} fontSize={10}>×</text>
                  </g>
                )}
              </g>
            );
          }

          if (d.type === 'fib') {
            if (!series) return null;
            const minX = Math.min(c1.x, c2.x);
            const maxX = Math.max(c1.x, c2.x, minX + 180);
            const diffP = d.p2.price - d.p1.price;

            const p382 = d.p1.price + diffP * 0.382;
            const p618 = d.p1.price + diffP * 0.618;
            const y382 = series.priceToCoordinate(p382);
            const y618 = series.priceToCoordinate(p618);

            return (
              <g key={d.id} opacity={opacity}>
                {y382 !== null && y618 !== null && (
                  <rect
                    x={minX}
                    y={Math.min(Number(y382), Number(y618))}
                    width={maxX - minX}
                    height={Math.abs(Number(y618) - Number(y382))}
                    fill="rgba(245, 158, 11, 0.08)"
                  />
                )}
                <line
                  x1={c1.x}
                  y1={c1.y}
                  x2={c2.x}
                  y2={c2.y}
                  stroke="#94a3b8"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                {FIB_LEVELS.map(lvl => {
                  const lvlPrice = d.p1.price + diffP * lvl.ratio;
                  const yCoord = series.priceToCoordinate(lvlPrice);
                  if (yCoord === null) return null;
                  const yNum = Number(yCoord);
                  return (
                    <g key={lvl.ratio}>
                      <line
                        x1={minX}
                        y1={yNum}
                        x2={maxX}
                        y2={yNum}
                        stroke={lvl.color}
                        strokeWidth={lvl.ratio === 0.618 || lvl.ratio === 0.5 ? 1.4 : 1}
                        strokeOpacity={0.9}
                      />
                      <text
                        x={minX + 4}
                        y={yNum - 3}
                        fill={lvl.color}
                        fontSize={10}
                        fontWeight={600}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {(lvl.ratio * 100).toFixed(1)}% ({fmtPx(lvlPrice)})
                      </text>
                    </g>
                  );
                })}
                {!isPreview && canDelete && (
                  <g
                    className="pointer-events-auto cursor-pointer"
                    onClick={e => {
                      e.stopPropagation();
                      onDeleteDrawing(d.id);
                    }}
                  >
                    <circle cx={maxX - 10} cy={c1.y - 10} r={7} fill={closeBg} stroke={closeStroke} strokeWidth={0.8} />
                    <text x={maxX - 13} y={c1.y - 7} fill={closeText} fontSize={10}>×</text>
                  </g>
                )}
              </g>
            );
          }

          if (d.type === 'range' || d.type === 'measure') {
            const x = Math.min(c1.x, c2.x);
            const y = Math.min(c1.y, c2.y);
            const w = Math.max(4, Math.abs(c2.x - c1.x));
            const h = Math.max(4, Math.abs(c2.y - c1.y));
            const delta = d.p2.price - d.p1.price;
            const pct = d.p1.price > 0 ? (delta / d.p1.price) * 100 : 0;
            const isUp = delta >= 0;
            const stroke = d.type === 'measure' ? '#2962ff' : isUp ? '#089981' : '#f23645';
            const fill =
              d.type === 'measure'
                ? 'rgba(41, 98, 255, 0.12)'
                : isUp
                ? 'rgba(8, 153, 129, 0.12)'
                : 'rgba(242, 54, 69, 0.12)';
            const bars = Math.max(1, Math.round(Math.abs(d.p2.timeSec - d.p1.timeSec) / tfSeconds));
            const boxLabel =
              d.type === 'measure'
                ? `${isUp ? '+' : ''}${pct.toFixed(2)}% · ${bars} bars`
                : `${isUp ? '+' : ''}${pct.toFixed(2)}% (${isUp ? '+' : ''}${fmtPx(delta)})`;
            const boxW = Math.max(128, boxLabel.length * 6.5 + 14);

            return (
              <g key={d.id} opacity={opacity}>
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={1.2}
                  strokeDasharray={d.type === 'measure' ? '4 2' : undefined}
                />
                <rect
                  x={x + w / 2 - boxW / 2}
                  y={y + h / 2 - 12}
                  width={boxW}
                  height={24}
                  rx={4}
                  fill={tagBg}
                  stroke={stroke}
                  strokeWidth={0.9}
                />
                <text
                  x={x + w / 2}
                  y={y + h / 2 + 4}
                  textAnchor="middle"
                  fill={stroke}
                  fontSize={10}
                  fontWeight={600}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {boxLabel}
                </text>
                {!isPreview && canDelete && (
                  <g
                    className="pointer-events-auto cursor-pointer"
                    onClick={e => {
                      e.stopPropagation();
                      onDeleteDrawing(d.id);
                    }}
                  >
                    <circle cx={x + w - 8} cy={y + 8} r={7} fill={closeBg} stroke={closeStroke} strokeWidth={0.8} />
                    <text x={x + w - 11} y={y + 11} fill={closeText} fontSize={10}>×</text>
                  </g>
                )}
              </g>
            );
          }

          return null;
        })}
      </svg>

      {/* Inline Text Annotation Prompt (TradingView style) */}
      {pendingText && (
        <div
          className="absolute z-30 flex items-center gap-1.5 rounded-md border border-sky-400/50 bg-[#131722] p-1.5 shadow-xl"
          style={{
            left: `${Math.max(8, Math.min(plotWidth - 220, pendingText.x))}px`,
            top: `${Math.max(8, pendingText.y - 16)}px`,
          }}
        >
          <input
            autoFocus
            value={pendingText.value}
            onChange={e =>
              setPendingText(prev => (prev ? { ...prev, value: e.target.value } : null))
            }
            onKeyDown={e => {
              if (e.key === 'Enter') commitPendingText();
              if (e.key === 'Escape') {
                setPendingText(null);
                onFinishTool();
              }
            }}
            placeholder="Chart note…"
            className="w-36 px-2 py-1 text-xs rounded bg-[#0b0f17] border border-white/10 text-white focus:outline-none focus:border-sky-400"
          />
          <button
            type="button"
            onClick={commitPendingText}
            className="px-2 py-1 text-xs font-medium rounded bg-[#2962ff] text-white hover:bg-[#1e53e5]"
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingText(null);
              onFinishTool();
            }}
            className="px-1.5 py-1 text-xs text-slate-400 hover:text-white"
          >
            ×
          </button>
        </div>
      )}
    </>
  );
}
