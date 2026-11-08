const SPOT_REST = "https://api.binance.com";
const FUTURES_REST = "https://fapi.binance.com";
const SPOT_WS = "wss://stream.binance.com:9443/ws";
const FUTURES_WS = "wss://fstream.binance.com/ws";

const COMMON_NAMES = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  BNB: "BNB",
  SOL: "Solana",
  XRP: "XRP",
  ADA: "Cardano",
  DOGE: "Dogecoin",
  AVAX: "Avalanche",
  DOT: "Polkadot",
  LINK: "Chainlink",
  LTC: "Litecoin",
  BCH: "Bitcoin Cash",
  TRX: "TRON",
  TON: "Toncoin",
  SHIB: "Shiba Inu",
  SUI: "Sui",
  APT: "Aptos",
  ARB: "Arbitrum",
  OP: "Optimism",
  NEAR: "NEAR Protocol",
  ATOM: "Cosmos",
  UNI: "Uniswap",
  AAVE: "Aave",
  PEPE: "Pepe",
  ETC: "Ethereum Classic",
  XLM: "Stellar",
  FIL: "Filecoin",
  INJ: "Injective",
  ICP: "Internet Computer",
  RENDER: "Render",
  FET: "Artificial Superintelligence Alliance",
};

function marketFromSymbol(s, type) {
  const quote = s.quoteAsset;
  return {
    id: `binance:${type}:${s.symbol}`,
    symbol: s.symbol,
    base: s.baseAsset,
    quote,
    pair: `${s.baseAsset}/${quote}`,
    name: COMMON_NAMES[s.baseAsset] || s.baseAsset,
    venue: type === "spot" ? "Binance" : "Binance Futures",
    type,
    typeLabel: type === "spot" ? "Spot" : "USDT-M Perpetual",
    status: s.status,
    pricePrecision: s.quotePrecision ?? s.pricePrecision ?? 8,
    volumeUnit: `${s.baseAsset} base volume`,
  };
}

export class MarketData {
  constructor() {
    this.markets = [];
    this.socket = null;
    this.controller = null;
  }
  async loadMarkets() {
    const signal = AbortSignal.timeout(8000);
    const requests = [
      fetch(`${SPOT_REST}/api/v3/exchangeInfo`, { signal })
        .then((r) => {
          if (!r.ok) throw Error(`Spot ${r.status}`);
          return r.json();
        })
        .then((x) =>
          x.symbols
            .filter(
              (s) =>
                s.status === "TRADING" &&
                ["USDT", "USDC", "FDUSD", "BTC", "ETH"].includes(s.quoteAsset),
            )
            .map((s) => marketFromSymbol(s, "spot")),
        ),
      fetch(`${FUTURES_REST}/fapi/v1/exchangeInfo`, { signal })
        .then((r) => {
          if (!r.ok) throw Error(`Futures ${r.status}`);
          return r.json();
        })
        .then((x) =>
          x.symbols
            .filter(
              (s) => s.status === "TRADING" && s.contractType === "PERPETUAL",
            )
            .map((s) => marketFromSymbol(s, "perpetual")),
        ),
    ];
    const settled = await Promise.allSettled(requests);
    this.markets = settled.flatMap((r) =>
      r.status === "fulfilled" ? r.value : [],
    );
    if (!this.markets.length)
      throw new Error(
        settled.map((r) => r.reason?.message).join(", ") ||
          "No market directory available",
      );
    return this.markets;
  }
  search(text = "", filter = "all", limit = 80) {
    const q = text.trim().toUpperCase();
    return this.markets
      .filter(
        (m) =>
          (filter === "all" || m.type === filter) &&
          (!q ||
            m.symbol.includes(q) ||
            m.base.includes(q) ||
            m.quote.includes(q) ||
            m.name.toUpperCase().includes(q)),
      )
      .sort((a, b) => {
        const score = (m) =>
          m.base === q
            ? 0
            : m.symbol === q
              ? 1
              : m.name.toUpperCase() === q
                ? 2
                : m.quote === "USDT"
                  ? 3
                  : 4;
        return score(a) - score(b) || a.symbol.localeCompare(b.symbol);
      })
      .slice(0, limit);
  }
  endpoint(market) {
    return market.type === "spot" ? SPOT_REST : FUTURES_REST;
  }
  async candles(market, interval, { limit = 1000, endTime, signal } = {}) {
    const path = market.type === "spot" ? "/api/v3/klines" : "/fapi/v1/klines";
    const q = new URLSearchParams({
      symbol: market.symbol,
      interval,
      limit: String(Math.min(limit || 1000, 1000)),
    });
    if (endTime) q.set("endTime", String(endTime));
    const timeout = AbortSignal.timeout(12000),
      requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let r;
    try {
      r = await fetch(`${this.endpoint(market)}${path}?${q}`, {
        signal: requestSignal,
      });
    } catch (e) {
      if (e.name === "TimeoutError")
        throw new Error(`${market.venue} candle request timed out`);
      throw e;
    }
    if (!r.ok)
      throw new Error(`${market.venue} candle request failed (${r.status})`);
    const rows = await r.json();
    return normalizeCandles(rows);
  }
  async loadInitial(market, interval, limit = 1000) {
    this.controller?.abort();
    this.controller = new AbortController();
    return this.candles(market, interval, {
      limit,
      signal: this.controller.signal,
    });
  }
  async loadOlder(market, interval, before, limit = 700) {
    return this.candles(market, interval, { limit, endTime: before - 1 });
  }
  async depth(market, limit = 500) {
    const path = market.type === "spot" ? "/api/v3/depth" : "/fapi/v1/depth",
      signal = AbortSignal.timeout(8000),
      r = await fetch(
        `${this.endpoint(market)}${path}?symbol=${encodeURIComponent(market.symbol)}&limit=${limit}`,
        { signal },
      );
    if (!r.ok)
      throw new Error(`${market.venue} depth request failed (${r.status})`);
    const d = await r.json(),
      parse = (rows) =>
        (rows || [])
          .map(([price, quantity]) => [Number(price), Number(quantity)])
          .filter((x) => x.every(Number.isFinite) && x[1] >= 0);
    return {
      lastUpdateId: d.lastUpdateId ?? d.E,
      bids: parse(d.bids),
      asks: parse(d.asks),
      receivedAt: Date.now(),
    };
  }
  stream(market, interval, onCandle, onState) {
    this.closeStream();
    const base = market.type === "spot" ? SPOT_WS : FUTURES_WS;
    const url = `${base}/${market.symbol.toLowerCase()}@kline_${interval}`;
    const ws = new WebSocket(url);
    this.socket = ws;
    ws.onopen = () => onState?.("live");
    ws.onclose = () => onState?.("closed");
    ws.onerror = () => onState?.("error");
    ws.onmessage = (e) => {
      try {
        const d = JSON.parse(e.data),
          k = d.k;
        if (!k) return;
        onCandle({
          time: Number(k.t),
          open: Number(k.o),
          high: Number(k.h),
          low: Number(k.l),
          close: Number(k.c),
          volume: Number(k.v),
          quoteVolume: Number(k.q),
          trades: Number(k.n),
          takerBuyBase: Number(k.V),
          closeTime: Number(k.T),
          closed: Boolean(k.x),
        });
      } catch {}
    };
    return ws;
  }
  closeStream() {
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }
  }
}

export function normalizeCandles(rows) {
  const map = new Map();
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 7) continue;
    const c = {
      time: Number(r[0]),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5]),
      closeTime: Number(r[6]),
      quoteVolume: Number(r[7] || 0),
      trades: Number(r[8] || 0),
      takerBuyBase: Number(r[9] || 0),
      closed: Number(r[6]) < Date.now(),
    };
    if (
      [c.time, c.open, c.high, c.low, c.close, c.volume, c.closeTime].every(
        Number.isFinite,
      ) &&
      c.high >= c.low &&
      c.volume >= 0
    )
      map.set(c.time, c);
  }
  return [...map.values()].sort((a, b) => a.time - b.time);
}

export const intervalMs = (value) =>
  ({
    "1m": 60000,
    "3m": 180000,
    "5m": 300000,
    "15m": 900000,
    "30m": 1800000,
    "1h": 3600000,
    "2h": 7200000,
    "4h": 14400000,
    "6h": 21600000,
    "8h": 28800000,
    "12h": 43200000,
    "1d": 86400000,
    "3d": 259200000,
    "1w": 604800000,
  })[value] || 3600000;
