export type DrawingTool =
  | 'cursor'
  | 'trendline'
  | 'ray'
  | 'hline'
  | 'fib'
  | 'range'
  | 'measure'
  | 'brush'
  | 'text';

export type ChartStyle = 'candles' | 'hollow' | 'heikin' | 'line' | 'area';

export interface ChartPoint {
  timeSec: number;
  price: number;
}

export type ChartDrawing =
  | {
      id: string;
      type: 'hline';
      price: number;
      color: string;
    }
  | {
      id: string;
      type: 'trendline' | 'ray' | 'fib' | 'range' | 'measure';
      p1: ChartPoint;
      p2: ChartPoint;
      color?: string;
    }
  | {
      id: string;
      type: 'brush';
      points: ChartPoint[];
      color?: string;
    }
  | {
      id: string;
      type: 'text';
      point: ChartPoint;
      label: string;
      color?: string;
    };

export interface SavedCoinChartState {
  tf: '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
  chartStyle: ChartStyle;
  drawingsHidden: boolean;
  drawingsLocked: boolean;
  overlays: {
    ema: boolean;
    ribbon: boolean;
    vwap: boolean;
    bb: boolean;
    vol: boolean;
    rsi: boolean;
    macd: boolean;
    signals: boolean;
  };
  drawings: ChartDrawing[];
  planner: {
    side: 'long' | 'short';
    entry: string;
    sl: string;
    tp: string;
    leverage: number;
  };
  updatedAt: number;
}

export const DEFAULT_COIN_CHART_STATE: SavedCoinChartState = {
  tf: '15m',
  chartStyle: 'candles',
  drawingsHidden: false,
  drawingsLocked: false,
  overlays: {
    ema: true,
    ribbon: false,
    vwap: true,
    bb: false,
    vol: true,
    rsi: true,
    macd: false,
    signals: true,
  },
  drawings: [],
  planner: {
    side: 'long',
    entry: '',
    sl: '',
    tp: '',
    leverage: 10,
  },
  updatedAt: 0,
};

export function loadCoinChartState(coin: string, maxLev = 50): SavedCoinChartState {
  try {
    const raw = localStorage.getItem(`hs_chart_state_${coin}`);
    if (!raw) {
      return {
        ...DEFAULT_COIN_CHART_STATE,
        planner: { ...DEFAULT_COIN_CHART_STATE.planner, leverage: Math.min(10, maxLev) },
      };
    }
    const parsed = JSON.parse(raw) as Partial<SavedCoinChartState>;
    return {
      tf: parsed.tf || DEFAULT_COIN_CHART_STATE.tf,
      chartStyle: parsed.chartStyle || DEFAULT_COIN_CHART_STATE.chartStyle,
      drawingsHidden: Boolean(parsed.drawingsHidden),
      drawingsLocked: Boolean(parsed.drawingsLocked),
      overlays: { ...DEFAULT_COIN_CHART_STATE.overlays, ...(parsed.overlays || {}) },
      drawings: Array.isArray(parsed.drawings) ? parsed.drawings : [],
      planner: {
        ...DEFAULT_COIN_CHART_STATE.planner,
        ...(parsed.planner || {}),
        leverage: Math.min(maxLev, Math.max(1, parsed.planner?.leverage || 10)),
      },
      updatedAt: parsed.updatedAt || Date.now(),
    };
  } catch {
    return { ...DEFAULT_COIN_CHART_STATE };
  }
}

export function saveCoinChartState(coin: string, state: SavedCoinChartState): void {
  try {
    localStorage.setItem(
      `hs_chart_state_${coin}`,
      JSON.stringify({ ...state, updatedAt: Date.now() })
    );
  } catch {
    // ignore storage quota
  }
}
