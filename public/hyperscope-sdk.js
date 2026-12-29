/**
 * HyperScope Public Client SDK (v1.0.0)
 * Zero-dependency JavaScript SDK for embedding HyperScope real-time Hyperliquid
 * analytics, L2 order book distribution, signals, and HyperEVM monitoring
 * into any external website.
 *
 * Usage:
 *   <script src="https://YOUR_HYPERSCOPE_URL/hyperscope-sdk.js"></script>
 *   <script>
 *     const hs = HyperScope.createClient({ baseUrl: 'https://YOUR_HYPERSCOPE_URL' });
 *     hs.getSignals('BTC', { tf: '1h', maxDd: 10, targetTp: 20 }).then(console.log);
 *   </script>
 */
(function (root) {
  'use strict';

  function detectDefaultBaseUrl() {
    if (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) {
      try {
        return new URL(document.currentScript.src).origin;
      } catch (_) {}
    }
    if (typeof window !== 'undefined' && window.location && window.location.origin) {
      return window.location.origin;
    }
    return '';
  }

  function qs(params) {
    const sp = new URLSearchParams();
    Object.keys(params || {}).forEach(function (k) {
      const v = params[k];
      if (v !== undefined && v !== null && v !== '') {
        sp.set(k, String(v));
      }
    });
    const out = sp.toString();
    return out ? '?' + out : '';
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function fmtUsd(v) {
    const n = Number(v || 0);
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (abs >= 1e9) return sign + '$' + (abs / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return sign + '$' + (abs / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return sign + '$' + (abs / 1e3).toFixed(2) + 'K';
    return sign + '$' + abs.toFixed(2);
  }

  function createClient(options) {
    const opts = options || {};
    const baseUrl = String(opts.baseUrl || detectDefaultBaseUrl()).replace(/\/+$/, '');

    async function request(path, params) {
      const res = await fetch(baseUrl + '/api/v1' + path + qs(params), {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'HyperScope API HTTP ' + res.status);
      }
      return json;
    }

    const client = {
      baseUrl: baseUrl,
      health: function () { return request('/health'); },
      getMarkets: function (params) { return request('/markets', params); },
      getFunding: function (params) { return request('/funding', params); },
      getSpot: function (params) { return request('/spot', params); },
      getOrderbook: function (coin, params) {
        return request('/orderbook/' + encodeURIComponent(coin || 'BTC'), params);
      },
      getSignals: function (coin, params) {
        return request('/signals/' + encodeURIComponent(coin || 'BTC'), params);
      },
      getWallet: function (address) {
        return request('/wallet/' + encodeURIComponent(address));
      },
      getDevWallet: function () { return request('/dev-wallet'); },
      getWhales: function (params) { return request('/whales', params); },
      getHyperEvm: function () { return request('/hyperevm'); },
      getValidators: function () { return request('/validators'); },
      getAuction: function () { return request('/auction'); },

      /**
       * Safely mounts a live read-only ticker card (uses textContent, zero innerHTML)
       */
      mountTickerWidget: async function (selectorOrEl, coin) {
        const host = typeof selectorOrEl === 'string' ? document.querySelector(selectorOrEl) : selectorOrEl;
        if (!host) throw new Error('Container element not found');
        const symbol = String(coin || 'BTC');
        const resp = await client.getSignals(symbol, { tf: '1h', maxDd: 10, targetTp: 20, breakeven: 10 });
        const d = resp.data;
        host.textContent = '';

        const wrap = makeEl('div');
        wrap.style.cssText = 'font-family:system-ui,-apple-system,sans-serif;background:#0b0f17;color:#f1f5f9;border:1px solid rgba(255,255,255,0.12);border-radius:12px;padding:12px 14px;max-width:340px;box-sizing:border-box;';

        const top = makeEl('div');
        top.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;';
        top.appendChild(makeEl('strong', '', d.coin + '-PERP · ' + d.tf));
        const badge = makeEl('span', '', d.side + ' (' + d.confidenceScore + '/100)');
        badge.style.cssText = 'font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;' +
          (d.side === 'LONG'
            ? 'background:rgba(16,185,129,0.18);color:#6ee7b7;'
            : d.side === 'SHORT'
            ? 'background:rgba(244,63,94,0.18);color:#fda4af;'
            : 'background:rgba(148,163,184,0.18);color:#cbd5e1;');
        top.appendChild(badge);
        wrap.appendChild(top);

        const price = makeEl('div', '', '$' + Number(d.indicators.price).toLocaleString('en-US', { maximumFractionDigits: 4 }));
        price.style.cssText = 'font-size:20px;font-weight:700;margin-bottom:8px;';
        wrap.appendChild(price);

        const meta = makeEl('div', '', 'SL -' + d.riskPlan.maxDrawdownRoePct + '%: $' + Number(d.riskPlan.stopLossPx).toLocaleString('en-US', { maximumFractionDigits: 4 }) + '  |  TP +' + d.riskPlan.targetTakeProfitRoePct + '%: $' + Number(d.riskPlan.takeProfitPx).toLocaleString('en-US', { maximumFractionDigits: 4 }));
        meta.style.cssText = 'font-size:11px;color:#94a3b8;';
        wrap.appendChild(meta);

        const foot = makeEl('div', '', 'RSI(14): ' + d.indicators.rsi14 + ' · Auto BE @ +' + d.riskPlan.autoBreakevenTriggerRoePct + '% · HyperScope');
        foot.style.cssText = 'font-size:10px;color:#64748b;margin-top:6px;';
        wrap.appendChild(foot);

        host.appendChild(wrap);
        return d;
      },

      /**
       * Safely mounts a live L2 order book imbalance & wall card
       */
      mountOrderbookWidget: async function (selectorOrEl, coin, depth) {
        const host = typeof selectorOrEl === 'string' ? document.querySelector(selectorOrEl) : selectorOrEl;
        if (!host) throw new Error('Container element not found');
        const resp = await client.getOrderbook(coin || 'BTC', { depth: depth || 15 });
        const d = resp.data;
        host.textContent = '';

        const wrap = makeEl('div');
        wrap.style.cssText = 'font-family:system-ui,-apple-system,sans-serif;background:#0b0f17;color:#f1f5f9;border:1px solid rgba(255,255,255,0.12);border-radius:12px;padding:12px 14px;max-width:360px;box-sizing:border-box;';

        wrap.appendChild(makeEl('div', '', d.coin + ' Order Book L2 · Spread ' + d.spreadBps + ' bps')).style.cssText = 'font-size:12px;font-weight:700;margin-bottom:8px;';

        const bar = makeEl('div');
        bar.style.cssText = 'display:flex;height:8px;border-radius:99px;overflow:hidden;background:rgba(255,255,255,0.08);margin-bottom:8px;';
        const bidSeg = makeEl('div');
        bidSeg.style.cssText = 'background:#10b981;width:' + d.bidSharePct + '%;';
        const askSeg = makeEl('div');
        askSeg.style.cssText = 'background:#f43f5e;width:' + d.askSharePct + '%;';
        bar.appendChild(bidSeg);
        bar.appendChild(askSeg);
        wrap.appendChild(bar);

        const row = makeEl('div', '', 'BID ' + fmtUsd(d.totalBidUsd) + ' (' + d.bidSharePct + '%) vs ASK ' + fmtUsd(d.totalAskUsd) + ' (' + d.askSharePct + '%)');
        row.style.cssText = 'font-size:11px;color:#cbd5e1;margin-bottom:4px;';
        wrap.appendChild(row);

        const walls = makeEl('div', '', 'Bid Wall: $' + d.bidWall.px + ' (' + fmtUsd(d.bidWall.notionalUsd) + ') · Ask Wall: $' + d.askWall.px + ' (' + fmtUsd(d.askWall.notionalUsd) + ')');
        walls.style.cssText = 'font-size:10px;color:#94a3b8;';
        wrap.appendChild(walls);

        host.appendChild(wrap);
        return d;
      },
    };

    return client;
  }

  root.HyperScope = {
    version: '1.0.0',
    createClient: createClient,
  };
})(typeof window !== 'undefined' ? window : globalThis);
