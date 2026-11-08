import {
  source,
  sma,
  ema,
  rma,
  atr,
  rsi,
  stddev,
  macd,
  stochastic,
  obv,
  accumulationDistribution,
  swingPoints,
  trueRange,
  divergences,
} from "./indicators.js";

const finite = Number.isFinite;
const nils = (n) => Array(n).fill(null);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const line = (values, color, label) => ({ values, color, label });
const pane = (lines, extra = {}) => ({ kind: "pane", lines, ...extra });
const overlay = (lines, extra = {}) => ({ kind: "overlay", lines, ...extra });
const patterns = (events) => ({ kind: "patterns", events });

function rolling(values, period, reducer) {
  const out = nils(values.length);
  for (let i = period - 1; i < values.length; i++) {
    const w = values.slice(i - period + 1, i + 1);
    if (w.every(finite)) out[i] = reducer(w);
  }
  return out;
}
const highest = (v, p) => rolling(v, p, (w) => Math.max(...w));
const lowest = (v, p) => rolling(v, p, (w) => Math.min(...w));
const rollingSum = (v, p) => rolling(v, p, (w) => w.reduce((a, b) => a + b, 0));
const subtract = (a, b) =>
  a.map((v, i) => (finite(v) && finite(b[i]) ? v - b[i] : null));
const divide = (a, b, mult = 1) =>
  a.map((v, i) =>
    finite(v) && finite(b[i]) && b[i] !== 0 ? (v / b[i]) * mult : null,
  );

export function parabolicSar(candles, step = 0.02, maxStep = 0.2) {
  const out = nils(candles.length),
    dir = nils(candles.length);
  if (candles.length < 2) return { value: out, direction: dir };
  let up = candles[1].close >= candles[0].close,
    af = step,
    ep = up
      ? Math.max(candles[0].high, candles[1].high)
      : Math.min(candles[0].low, candles[1].low),
    sar = up
      ? Math.min(candles[0].low, candles[1].low)
      : Math.max(candles[0].high, candles[1].high);
  for (let i = 1; i < candles.length; i++) {
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(
        sar,
        candles[i - 1].low,
        i > 1 ? candles[i - 2].low : candles[i - 1].low,
      );
      if (candles[i].low < sar) {
        up = false;
        sar = ep;
        ep = candles[i].low;
        af = step;
      } else if (candles[i].high > ep) {
        ep = candles[i].high;
        af = Math.min(maxStep, af + step);
      }
    } else {
      sar = Math.max(
        sar,
        candles[i - 1].high,
        i > 1 ? candles[i - 2].high : candles[i - 1].high,
      );
      if (candles[i].high > sar) {
        up = true;
        sar = ep;
        ep = candles[i].high;
        af = step;
      } else if (candles[i].low < ep) {
        ep = candles[i].low;
        af = Math.min(maxStep, af + step);
      }
    }
    out[i] = sar;
    dir[i] = up ? 1 : -1;
  }
  return { value: out, direction: dir };
}

export function ichimoku(
  candles,
  tenkan = 9,
  kijun = 26,
  spanB = 52,
  displacement = 26,
) {
  const hi = source(candles, "high"),
    lo = source(candles, "low"),
    mid = (p) => {
      const h = highest(hi, p),
        l = lowest(lo, p);
      return h.map((v, i) => (finite(v) ? (v + l[i]) / 2 : null));
    };
  const conversion = mid(tenkan),
    base = mid(kijun),
    rawA = conversion.map((v, i) =>
      finite(v) && finite(base[i]) ? (v + base[i]) / 2 : null,
    ),
    rawB = mid(spanB),
    leadA = nils(candles.length),
    leadB = nils(candles.length),
    lag = nils(candles.length);
  for (let i = 0; i < candles.length; i++) {
    if (i + displacement < candles.length) {
      leadA[i + displacement] = rawA[i];
      leadB[i + displacement] = rawB[i];
    }
    if (i - displacement >= 0) lag[i - displacement] = candles[i].close;
  }
  return { conversion, base, leadA, leadB, lag };
}

export function regression(values, period = 100, deviations = 2) {
  const mid = nils(values.length),
    upper = nils(values.length),
    lower = nils(values.length);
  for (let i = period - 1; i < values.length; i++) {
    const w = values.slice(i - period + 1, i + 1);
    if (!w.every(finite)) continue;
    const n = period,
      xm = (n - 1) / 2,
      ym = w.reduce((a, b) => a + b, 0) / n;
    let num = 0,
      den = 0;
    for (let j = 0; j < n; j++) {
      num += (j - xm) * (w[j] - ym);
      den += (j - xm) ** 2;
    }
    const slope = num / den,
      intercept = ym - slope * xm,
      res = Math.sqrt(
        w.reduce((s, y, j) => s + (y - (intercept + slope * j)) ** 2, 0) / n,
      );
    mid[i] = intercept + slope * (n - 1);
    upper[i] = mid[i] + deviations * res;
    lower[i] = mid[i] - deviations * res;
  }
  return { mid, upper, lower };
}

export function adx(candles, period = 14) {
  const tr = trueRange(candles),
    plus = nils(candles.length),
    minus = nils(candles.length);
  for (let i = 1; i < candles.length; i++) {
    const up = candles[i].high - candles[i - 1].high,
      down = candles[i - 1].low - candles[i].low;
    plus[i] = up > down && up > 0 ? up : 0;
    minus[i] = down > up && down > 0 ? down : 0;
  }
  const at = rma(tr, period),
    pdm = rma(plus, period),
    mdm = rma(minus, period),
    plusDI = divide(pdm, at, 100),
    minusDI = divide(mdm, at, 100),
    dx = plusDI.map((v, i) =>
      finite(v) && finite(minusDI[i]) && v + minusDI[i] !== 0
        ? (Math.abs(v - minusDI[i]) / (v + minusDI[i])) * 100
        : null,
    );
  return { adx: rma(dx, period), plusDI, minusDI };
}
export function aroon(candles, period = 25) {
  const up = nils(candles.length),
    down = nils(candles.length);
  for (let i = period; i < candles.length; i++) {
    let hi = 0,
      lo = 0;
    for (let j = 1; j <= period; j++) {
      if (candles[i - j].high > candles[i - hi].high) hi = j;
      if (candles[i - j].low < candles[i - lo].low) lo = j;
    }
    up[i] = ((period - hi) / period) * 100;
    down[i] = ((period - lo) / period) * 100;
  }
  return { up, down, osc: subtract(up, down) };
}
export function vortex(candles, period = 14) {
  const tr = trueRange(candles),
    vp = nils(candles.length),
    vm = nils(candles.length);
  for (let i = 1; i < candles.length; i++) {
    vp[i] = Math.abs(candles[i].high - candles[i - 1].low);
    vm[i] = Math.abs(candles[i].low - candles[i - 1].high);
  }
  const trs = rollingSum(tr, period);
  return {
    plus: divide(rollingSum(vp, period), trs),
    minus: divide(rollingSum(vm, period), trs),
  };
}
export function choppiness(candles, period = 14) {
  const trs = rollingSum(trueRange(candles), period),
    hi = highest(source(candles, "high"), period),
    lo = lowest(source(candles, "low"), period);
  return trs.map((v, i) =>
    finite(v) && hi[i] !== lo[i]
      ? (100 * Math.log10(v / (hi[i] - lo[i]))) / Math.log10(period)
      : null,
  );
}
export function efficiency(values, period = 10) {
  const out = nils(values.length);
  for (let i = period; i < values.length; i++) {
    let noise = 0;
    for (let j = i - period + 1; j <= i; j++)
      noise += Math.abs(values[j] - values[j - 1]);
    out[i] = noise ? Math.abs(values[i] - values[i - period]) / noise : null;
  }
  return out;
}
export function vhf(values, period = 28) {
  const hi = highest(values, period),
    lo = lowest(values, period),
    out = nils(values.length);
  for (let i = period; i < values.length; i++) {
    let den = 0;
    for (let j = i - period + 1; j <= i; j++)
      den += Math.abs(values[j] - values[j - 1]);
    out[i] = den ? (hi[i] - lo[i]) / den : null;
  }
  return out;
}

export function cci(candles, period = 20) {
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3),
    basis = sma(tp, period);
  return tp.map((v, i) => {
    if (!finite(basis[i])) return null;
    let dev = 0;
    for (let j = i - period + 1; j <= i; j++) dev += Math.abs(tp[j] - basis[i]);
    dev /= period;
    return dev ? (v - basis[i]) / (0.015 * dev) : 0;
  });
}
export function williamsR(candles, period = 14) {
  const hi = highest(source(candles, "high"), period),
    lo = lowest(source(candles, "low"), period);
  return candles.map((c, i) =>
    finite(hi[i]) && hi[i] !== lo[i]
      ? ((hi[i] - c.close) / (hi[i] - lo[i])) * -100
      : null,
  );
}
export function stochRsi(values, period = 14, smoothK = 3, smoothD = 3) {
  const rs = rsi(values, period),
    hi = highest(rs, period),
    lo = lowest(rs, period),
    raw = rs.map((v, i) =>
      finite(v) && hi[i] !== lo[i]
        ? ((v - lo[i]) / (hi[i] - lo[i])) * 100
        : null,
    ),
    k = sma(raw, smoothK);
  return { k, d: sma(k, smoothD) };
}
export function tsi(values, long = 25, short = 13, signal = 7) {
  const mom = values.map((v, i) => (i ? v - values[i - 1] : null)),
    abs = mom.map((v) => (finite(v) ? Math.abs(v) : null)),
    num = ema(ema(mom, long), short),
    den = ema(ema(abs, long), short),
    value = divide(num, den, 100);
  return { value, signal: ema(value, signal) };
}
export function trix(values, period = 15, signal = 9) {
  const triple = ema(ema(ema(values, period), period), period),
    value = triple.map((v, i) =>
      i && finite(v) && finite(triple[i - 1]) && triple[i - 1] !== 0
        ? (v / triple[i - 1] - 1) * 100
        : null,
    );
  return { value, signal: ema(value, signal) };
}
export function ultimate(candles, s1 = 7, s2 = 14, s3 = 28) {
  const bp = nils(candles.length),
    tr = nils(candles.length);
  for (let i = 1; i < candles.length; i++) {
    bp[i] = candles[i].close - Math.min(candles[i].low, candles[i - 1].close);
    tr[i] =
      Math.max(candles[i].high, candles[i - 1].close) -
      Math.min(candles[i].low, candles[i - 1].close);
  }
  const avg = (p) => divide(rollingSum(bp, p), rollingSum(tr, p));
  const a = avg(s1),
    b = avg(s2),
    c = avg(s3);
  return a.map((v, i) =>
    finite(v) && finite(b[i]) && finite(c[i])
      ? (100 * (4 * v + 2 * b[i] + c[i])) / 7
      : null,
  );
}
export function fisher(candles, period = 10) {
  const med = candles.map((c) => (c.high + c.low) / 2),
    hi = highest(med, period),
    lo = lowest(med, period),
    value = nils(candles.length),
    signal = nils(candles.length);
  let prev = 0;
  for (let i = 0; i < med.length; i++) {
    if (!finite(hi[i]) || hi[i] === lo[i]) continue;
    const x = clamp(
      0.33 * 2 * ((med[i] - lo[i]) / (hi[i] - lo[i]) - 0.5) + 0.67 * prev,
      -0.999,
      0.999,
    );
    value[i] =
      0.5 * Math.log((1 + x) / (1 - x)) +
      (finite(value[i - 1]) ? 0.5 * value[i - 1] : 0);
    signal[i] = i ? value[i - 1] : null;
    prev = x;
  }
  return { value, signal };
}
export function schaff(values, fast = 23, slow = 50, cycle = 10) {
  const m = macd(values, fast, slow, 9).line;
  const stochasticize = (v) => {
    const hi = highest(v, cycle),
      lo = lowest(v, cycle);
    return v.map((x, i) =>
      finite(x) && hi[i] !== lo[i]
        ? ((x - lo[i]) / (hi[i] - lo[i])) * 100
        : null,
    );
  };
  return ema(stochasticize(ema(stochasticize(m), 3)), 3);
}
export function waveTrend(candles, channel = 10, average = 21) {
  const ap = candles.map((c) => (c.high + c.low + c.close) / 3),
    esa = ema(ap, channel),
    d = ema(
      ap.map((v, i) => (finite(esa[i]) ? Math.abs(v - esa[i]) : null)),
      channel,
    ),
    ci = ap.map((v, i) =>
      finite(esa[i]) && finite(d[i]) && d[i]
        ? (v - esa[i]) / (0.015 * d[i])
        : null,
    ),
    wt1 = ema(ci, average);
  return { wt1, wt2: sma(wt1, 4) };
}

export function keltner(candles, period = 20, mult = 2) {
  const mid = ema(source(candles), period),
    a = atr(candles, period);
  return {
    mid,
    upper: mid.map((v, i) =>
      finite(v) && finite(a[i]) ? v + mult * a[i] : null,
    ),
    lower: mid.map((v, i) =>
      finite(v) && finite(a[i]) ? v - mult * a[i] : null,
    ),
  };
}
export function dailyRange(candles, period = 14) {
  const days = new Map();
  for (const c of candles) {
    const d = new Date(c.time).toISOString().slice(0, 10),
      x = days.get(d) || { hi: -Infinity, lo: Infinity };
    x.hi = Math.max(x.hi, c.high);
    x.lo = Math.min(x.lo, c.low);
    days.set(d, x);
  }
  const keys = [...days.keys()],
    ranges = keys.map((k) => days.get(k).hi - days.get(k).lo),
    aver = sma(ranges, period),
    map = new Map(keys.map((k, i) => [k, aver[i]]));
  return candles.map(
    (c) => map.get(new Date(c.time).toISOString().slice(0, 10)) ?? null,
  );
}
export function historicalVol(values, period = 20, intervalMs = 86400000) {
  const ret = values.map((v, i) =>
      i && v > 0 && values[i - 1] > 0 ? Math.log(v / values[i - 1]) : null,
    ),
    dev = stddev(ret, period),
    annual = Math.sqrt((365 * 86400000) / intervalMs);
  return dev.map((v) => (finite(v) ? v * annual * 100 : null));
}

export function pvt(candles) {
  let value = 0;
  return candles.map((c, i) => {
    if (i && candles[i - 1].close)
      value +=
        ((c.close - candles[i - 1].close) / candles[i - 1].close) * c.volume;
    return value;
  });
}
export function elderForce(candles, period = 13) {
  const raw = candles.map((c, i) =>
    i ? (c.close - candles[i - 1].close) * c.volume : null,
  );
  return ema(raw, period);
}
export function anchoredVwap(candles, lookback = 100) {
  const start = Math.max(0, candles.length - lookback),
    out = nils(candles.length);
  let pv = 0,
    v = 0;
  for (let i = start; i < candles.length; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    pv += tp * candles[i].volume;
    v += candles[i].volume;
    out[i] = v ? pv / v : null;
  }
  return out;
}
export function volumeDelta(candles) {
  return candles.map((c) =>
    finite(c.takerBuyBase) ? 2 * c.takerBuyBase - c.volume : null,
  );
}
export function cumulative(values) {
  let total = 0;
  return values.map((v) => (finite(v) ? (total += v) : null));
}

function trendLines(candles, channel = false) {
  const pts = swingPoints(candles, 3, 3),
    values = nils(candles.length),
    upper = nils(candles.length),
    lower = nils(candles.length),
    highs = pts.filter((p) => p.type === "high").slice(-2),
    lows = pts.filter((p) => p.type === "low").slice(-2);
  const project = (arr, target) => {
    if (arr.length < 2) return;
    const [a, b] = arr,
      slope = (b.price - a.price) / (b.index - a.index);
    for (let i = a.index; i < candles.length; i++)
      target[i] = a.price + slope * (i - a.index);
  };
  project(lows, values);
  project(highs, upper);
  if (channel) {
    project(lows, lower);
    return overlay([
      line(upper, "#ff7b91", "Upper trend"),
      line(lower, "#43d6aa", "Lower trend"),
    ]);
  }
  return overlay([line(values, "#5a8cff", "Swing trendline")]);
}
function fibonacci(candles, extension = false) {
  const pts = swingPoints(candles, 5, 5).slice(-2);
  if (pts.length < 2) return { kind: "levels", sessions: [] };
  const [a, b] = pts,
    lo = Math.min(a.price, b.price),
    hi = Math.max(a.price, b.price),
    range = hi - lo,
    ratios = extension
      ? [0, 1, 1.272, 1.618, 2]
      : [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1],
    levels = {};
  for (const r of ratios)
    levels[String(r)] = b.type === "high" ? hi - range * r : lo + range * r;
  return {
    kind: "levels",
    sessions: [
      {
        start: candles[Math.min(a.index, b.index)].time,
        end: candles.at(-1).closeTime,
        levels,
      },
    ],
  };
}
function previousPeriodLevels(candles, weekly = false, onlyOpen = false) {
  const groups = new Map();
  for (const c of candles) {
    const d = new Date(c.time),
      key = weekly
        ? `${d.getUTCFullYear()}-${Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 604800000)}`
        : d.toISOString().slice(0, 10),
      x = groups.get(key) || {
        start: c.time,
        end: c.closeTime,
        high: c.high,
        low: c.low,
        open: c.open,
      };
    x.high = Math.max(x.high, c.high);
    x.low = Math.min(x.low, c.low);
    x.end = c.closeTime;
    groups.set(key, x);
  }
  const rows = [...groups.values()],
    sessions = [];
  for (let i = 1; i < rows.length; i++)
    sessions.push({
      start: rows[i].start,
      end: rows[i].end,
      levels: onlyOpen
        ? { Open: rows[i].open }
        : { High: rows[i - 1].high, Low: rows[i - 1].low },
    });
  return { kind: "levels", sessions };
}

function marketEvents(candles, mode) {
  const pts = swingPoints(candles, 3, 3),
    events = [],
    a = atr(candles, 14);
  if (mode === "structure") {
    for (const type of ["high", "low"]) {
      const list = pts.filter((p) => p.type === type);
      for (let i = 1; i < list.length; i++) {
        const p = list[i],
          prev = list[i - 1],
          up = p.price > prev.price;
        events.push({
          index: p.index,
          detectedAt: p.detectedAt,
          type: type === "low" ? "bullish" : "bearish",
          label: type === "high" ? (up ? "HH" : "LH") : up ? "HL" : "LL",
        });
      }
    }
    return patterns(events);
  }
  return marketEventsTail(candles, mode, pts, events, a);
}

export function buildVolumeProfile(trades, binCount = 48, tickSize = 0.01) {
  if (!Array.isArray(trades) || !trades.length) return null;
  const prices = trades.map((trade) => trade.price);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.01;
  const rawStep = Math.max(safeTick, (maxPrice - minPrice) / binCount);
  const step = Math.max(
    safeTick,
    Math.ceil(rawStep / safeTick) * safeTick,
  );
  const buckets = new Map();

  for (const trade of trades) {
    const bucketIndex = Math.floor((trade.price - minPrice) / step);
    const price = minPrice + bucketIndex * step;
    const bucket = buckets.get(bucketIndex) || {
      price,
      low: price,
      high: price + step,
      buy: 0,
      sell: 0,
      total: 0,
      trades: 0,
    };
    if (trade.buyerMaker) bucket.sell += trade.quantity;
    else bucket.buy += trade.quantity;
    bucket.total += trade.quantity;
    bucket.trades += 1;
    buckets.set(bucketIndex, bucket);
  }

  const bins = [...buckets.values()].sort((a, b) => a.price - b.price);
  const totalVolume = bins.reduce((sum, bin) => sum + bin.total, 0);
  const pocIndex = bins.reduce(
    (best, bin, index) => (bin.total > bins[best].total ? index : best),
    0,
  );
  const included = new Set([pocIndex]);
  let valueVolume = bins[pocIndex].total;
  let lower = pocIndex - 1;
  let upper = pocIndex + 1;

  while (valueVolume < totalVolume * 0.7 && (lower >= 0 || upper < bins.length)) {
    const lowerVolume = lower >= 0 ? bins[lower].total : -1;
    const upperVolume = upper < bins.length ? bins[upper].total : -1;
    if (upperVolume >= lowerVolume) {
      included.add(upper);
      valueVolume += bins[upper].total;
      upper += 1;
    } else {
      included.add(lower);
      valueVolume += bins[lower].total;
      lower -= 1;
    }
  }

  const valueIndexes = [...included].sort((a, b) => a - b);
  return {
    bins,
    step,
    totalVolume,
    poc: bins[pocIndex].price + step / 2,
    val: bins[valueIndexes[0]].low,
    vah: bins[valueIndexes.at(-1)].high,
  };
}

export function buildFootprint(
  trades,
  candles,
  tickSize = 0.01,
  priceRows = 40,
) {
  if (!Array.isArray(trades) || !trades.length || !candles.length) return null;
  const minPrice = Math.min(...trades.map((trade) => trade.price));
  const maxPrice = Math.max(...trades.map((trade) => trade.price));
  const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.01;
  const rawStep = Math.max(safeTick, (maxPrice - minPrice) / priceRows);
  const step = Math.max(
    safeTick,
    Math.ceil(rawStep / safeTick) * safeTick,
  );
  const byCandle = new Map();
  let maxCellVolume = 0;
  let candleIndex = 0;

  for (const trade of trades) {
    while (
      candleIndex < candles.length - 1 &&
      candles[candleIndex].closeTime < trade.time
    ) {
      candleIndex += 1;
    }
    const candle = candles[candleIndex];
    if (!candle || trade.time < candle.time || trade.time > candle.closeTime) {
      continue;
    }
    const bucket = Math.floor(trade.price / step) * step;
    const candleCells = byCandle.get(candleIndex) || new Map();
    const cell = candleCells.get(bucket) || {
      price: bucket,
      buy: 0,
      sell: 0,
      total: 0,
    };
    if (trade.buyerMaker) cell.sell += trade.quantity;
    else cell.buy += trade.quantity;
    cell.total += trade.quantity;
    maxCellVolume = Math.max(maxCellVolume, cell.total);
    candleCells.set(bucket, cell);
    byCandle.set(candleIndex, candleCells);
  }

  return {
    rows: [...byCandle.entries()].map(([index, cells]) => ({
      index,
      cells: [...cells.values()].sort((a, b) => a.price - b.price),
    })),
    step,
    maxCellVolume,
  };
}

function tradeStudyStatus(data, name) {
  if (!data) {
    return {
      kind: "studyStatus",
      message: `${name}: waiting for exact aggregate trades`,
    };
  }
  if (data.loading) {
    return {
      kind: "studyStatus",
      message: `${name}: loading ${data.progress?.trades?.toLocaleString() || 0} trades…`,
    };
  }
  if (data.error) {
    return { kind: "studyStatus", message: `${name}: ${data.error}` };
  }
  if (!data.complete) {
    return {
      kind: "studyStatus",
      message: `${name}: trade range is not complete`,
    };
  }
  return null;
}

function calculateTradeStudy(id, candles, settings, context) {
  const data = context.tradeData;
  const name = context.toolName || "Trade study";
  const status = tradeStudyStatus(data, name);
  if (status) return status;
  const tickSize = context.market?.tickSize || 0.01;

  if (id === "footprint") {
    const footprint = buildFootprint(
      data.trades,
      candles,
      tickSize,
      Number(settings.priceRows) || 40,
    );
    return footprint
      ? {
          kind: "footprint",
          ...footprint,
          startTime: data.startTime,
          endTime: data.endTime,
          tradeCount: data.trades.length,
        }
      : { kind: "studyStatus", message: `${name}: no trades in range` };
  }

  const profile = buildVolumeProfile(
    data.trades,
    Number(settings.bins) || 48,
    tickSize,
  );
  if (!profile) {
    return { kind: "studyStatus", message: `${name}: no trades in range` };
  }
  if (id === "profile_levels") {
    return {
      kind: "levels",
      sessions: [
        {
          start: data.startTime,
          end: data.endTime,
          levels: { POC: profile.poc, VAH: profile.vah, VAL: profile.val },
        },
      ],
    };
  }
  return {
    kind: "volumeProfile",
    ...profile,
    startTime: data.startTime,
    endTime: data.endTime,
    tradeCount: data.trades.length,
    label: name,
  };
}

function marketEventsTail(candles, mode, pts, events, a) {
  if (mode === "bos" || mode === "choch") {
    let trend = 0;
    for (const p of pts) {
      const i = p.detectedAt;
      if (i >= candles.length) continue;
      const broken =
        p.type === "high"
          ? candles[i].close > p.price
          : candles[i].close < p.price;
      if (broken) {
        const dir = p.type === "high" ? 1 : -1;
        const change = trend && dir !== trend;
        events.push({
          index: i,
          detectedAt: i,
          type: dir > 0 ? "bullish" : "bearish",
          label: change ? "CHoCH" : "BOS",
        });
        trend = dir;
      }
    }
    return patterns(
      events.filter((e) =>
        mode === "choch" ? e.label === "CHoCH" : e.label === "BOS",
      ),
    );
  }
  if (mode === "sweep") {
    for (const p of pts) {
      for (
        let i = p.detectedAt + 1;
        i < Math.min(candles.length, p.detectedAt + 30);
        i++
      ) {
        if (
          p.type === "high" &&
          candles[i].high > p.price &&
          candles[i].close < p.price
        ) {
          events.push({
            index: i,
            detectedAt: i,
            type: "bearish",
            label: "High sweep",
          });
          break;
        }
        if (
          p.type === "low" &&
          candles[i].low < p.price &&
          candles[i].close > p.price
        ) {
          events.push({
            index: i,
            detectedAt: i,
            type: "bullish",
            label: "Low sweep",
          });
          break;
        }
      }
    }
  }
  if (mode === "equal") {
    const tol = (i) =>
      finite(a[i]) ? a[i] * 0.12 : Math.abs(candles[i].close) * 0.001;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i],
        prev = [...pts.slice(0, i)].reverse().find((x) => x.type === p.type);
      if (prev && Math.abs(p.price - prev.price) <= tol(p.index))
        events.push({
          index: p.index,
          detectedAt: p.detectedAt,
          type: p.type === "low" ? "bullish" : "bearish",
          label: p.type === "high" ? "Equal highs" : "Equal lows",
        });
    }
  }
  if (mode === "fvg") {
    for (let i = 2; i < candles.length; i++) {
      if (candles[i].low > candles[i - 2].high)
        events.push({
          index: i,
          detectedAt: i,
          type: "bullish",
          label: "Bull FVG",
        });
      if (candles[i].high < candles[i - 2].low)
        events.push({
          index: i,
          detectedAt: i,
          type: "bearish",
          label: "Bear FVG",
        });
    }
  }
  if (["orderblock", "breaker", "mitigation"].includes(mode)) {
    for (let i = 2; i < candles.length; i++) {
      const body = Math.abs(candles[i].close - candles[i].open);
      if (finite(a[i]) && body > 1.5 * a[i]) {
        const prev = candles[i - 1],
          bull = candles[i].close > candles[i].open;
        if (
          (bull && prev.close < prev.open) ||
          (!bull && prev.close > prev.open)
        )
          events.push({
            index: i - 1,
            detectedAt: i,
            type: bull ? "bullish" : "bearish",
            label:
              mode === "orderblock"
                ? bull
                  ? "Bull OB"
                  : "Bear OB"
                : mode === "breaker"
                  ? "Breaker candidate"
                  : "Mitigation candidate",
          });
      }
    }
  }
  if (mode === "displacement") {
    for (let i = 0; i < candles.length; i++) {
      const body = Math.abs(candles[i].close - candles[i].open);
      if (finite(a[i]) && body >= 1.5 * a[i])
        events.push({
          index: i,
          detectedAt: i,
          type: candles[i].close > candles[i].open ? "bullish" : "bearish",
          label: "Displacement",
        });
    }
  }
  return patterns(events);
}

function premiumDiscount(candles, period = 100) {
  const hi = highest(source(candles, "high"), period),
    lo = lowest(source(candles, "low"), period),
    mid = hi.map((v, i) => (finite(v) ? (v + lo[i]) / 2 : null));
  return overlay([
    line(hi, "#8c5770", "Premium"),
    line(mid, "#9b8b62", "Equilibrium"),
    line(lo, "#3d806f", "Discount"),
  ]);
}
function supportResistance(candles) {
  const pts = swingPoints(candles, 5, 5).slice(-12),
    values = pts.map((p) => ({
      start: candles[p.index].time,
      end: candles.at(-1).closeTime,
      levels: { [p.type === "high" ? "Resistance" : "Support"]: p.price },
    }));
  return { kind: "levels", sessions: values };
}
function multiTimeframeDivergence(candles, factor = 4, baseMs = 3600000) {
  const width = baseMs * factor,
    groups = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i],
      key = Math.floor(c.time / width) * width,
      last = groups.at(-1);
    if (!last || last.time !== key)
      groups.push({
        time: key,
        closeTime: key + width - 1,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        allClosed: c.closed !== false,
        sourceStart: i,
        sourceEnd: i,
      });
    else {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
      last.volume += c.volume;
      last.allClosed = last.allClosed && c.closed !== false;
      last.sourceEnd = i;
    }
  }
  const complete = groups.filter(
    (g) => g.allClosed && g.sourceEnd - g.sourceStart + 1 === factor,
  );
  for (const g of complete) g.closed = true;
  const series = rsi(
      complete.map((c) => c.close),
      14,
    ),
    events = divergences(complete, series, 2, 2).map((e) => ({
      ...e,
      from: complete[e.from].sourceEnd,
      to: complete[e.to].sourceEnd,
      detectedAt: complete[e.detectedAt]?.sourceEnd ?? candles.length,
      price1: e.price1,
      price2: e.price2,
    }));
  return { kind: "divergence", series, events };
}

function geometricPatterns(candles, mode) {
  const pts = swingPoints(candles, 3, 3),
    events = [];
  const tol = (a, b) =>
    Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)) < 0.025;
  if (mode === "double") {
    for (let i = 2; i < pts.length; i++) {
      const a = pts[i - 2],
        b = pts[i - 1],
        c = pts[i];
      if (a.type === c.type && a.type !== b.type && tol(a.price, c.price))
        events.push({
          index: c.index,
          detectedAt: c.detectedAt,
          type: c.type === "low" ? "bullish" : "bearish",
          label: c.type === "high" ? "Double top?" : "Double bottom?",
        });
    }
  }
  if (mode === "headshoulders") {
    for (let i = 4; i < pts.length; i++) {
      const p = pts.slice(i - 4, i + 1);
      if (
        p[0].type === "high" &&
        p[2].price > p[0].price &&
        p[2].price > p[4].price &&
        tol(p[0].price, p[4].price)
      )
        events.push({
          index: p[4].index,
          detectedAt: p[4].detectedAt,
          type: "bearish",
          label: "H&S candidate",
        });
      if (
        p[0].type === "low" &&
        p[2].price < p[0].price &&
        p[2].price < p[4].price &&
        tol(p[0].price, p[4].price)
      )
        events.push({
          index: p[4].index,
          detectedAt: p[4].detectedAt,
          type: "bullish",
          label: "Inverse H&S?",
        });
    }
  }
  if (["triangle", "wedge"].includes(mode) && pts.length >= 6) {
    const last = pts.slice(-6),
      hs = last.filter((p) => p.type === "high"),
      ls = last.filter((p) => p.type === "low");
    if (hs.length >= 2 && ls.length >= 2) {
      const hslope =
          (hs.at(-1).price - hs[0].price) / (hs.at(-1).index - hs[0].index),
        lslope =
          (ls.at(-1).price - ls[0].price) / (ls.at(-1).index - ls[0].index),
        converging = hslope < lslope;
      if (converging || mode === "wedge")
        events.push({
          index: last.at(-1).index,
          detectedAt: last.at(-1).detectedAt,
          type: "inside",
          label: mode === "triangle" ? "Triangle candidate" : "Wedge candidate",
        });
    }
  }
  if (mode === "flag") {
    const a = atr(candles, 14);
    for (let i = 12; i < candles.length; i++) {
      const impulse = Math.abs(candles[i - 10].close - candles[i - 12].close),
        range =
          Math.max(...candles.slice(i - 9, i + 1).map((c) => c.high)) -
          Math.min(...candles.slice(i - 9, i + 1).map((c) => c.low));
      if (finite(a[i]) && impulse > 3 * a[i] && range < impulse * 0.65)
        events.push({
          index: i,
          detectedAt: i,
          type:
            candles[i - 10].close > candles[i - 12].close
              ? "bullish"
              : "bearish",
          label: "Flag candidate",
        });
    }
  }
  if (mode === "wyckoff") {
    const vol = candles.map((c) => c.volume),
      rv = divide(vol, sma(vol, 20));
    for (let i = 20; i < candles.length; i++) {
      const spread = candles[i].high - candles[i].low;
      if (
        rv[i] > 2 &&
        spread > 0 &&
        Math.abs(candles[i].close - candles[i].open) / spread < 0.35
      )
        events.push({
          index: i,
          detectedAt: i,
          type: "inside",
          label: "Wyckoff event candidate",
        });
    }
  }
  if (mode === "elliott" && pts.length >= 6) {
    for (const [n, p] of pts.slice(-6).entries())
      events.push({
        index: p.index,
        detectedAt: p.detectedAt,
        type: p.type === "low" ? "bullish" : "bearish",
        label: `Wave ${n === 5 ? "A?" : n + 1 + "?"}`,
      });
  }
  if (mode === "harmonic") {
    for (let i = 4; i < pts.length; i++) {
      const p = pts.slice(i - 4, i + 1),
        ab = Math.abs(p[2].price - p[1].price),
        xa = Math.abs(p[1].price - p[0].price),
        bc = Math.abs(p[3].price - p[2].price),
        cd = Math.abs(p[4].price - p[3].price);
      if (
        xa &&
        ab &&
        bc &&
        ab / xa > 0.5 &&
        ab / xa < 0.8 &&
        bc / ab > 0.35 &&
        bc / ab < 0.9 &&
        cd / bc > 1.1 &&
        cd / bc < 2
      )
        events.push({
          index: p[4].index,
          detectedAt: p[4].detectedAt,
          type: p[4].type === "low" ? "bullish" : "bearish",
          label: "Harmonic candidate",
        });
    }
  }
  return patterns(events);
}

export function calculateAdvanced(id, candles, settings = {}, context = {}) {
  const close = source(candles),
    p = Number(settings.period) || 14,
    blue = "#5a8cff",
    amber = "#f5b942",
    purple = "#a879ff",
    green = "#20c997",
    red = "#ff5c77";
  switch (id) {
    case "ma_cross": {
      const fast = ema(close, Number(settings.fast) || 20),
        slow = ema(close, Number(settings.slow) || 50);
      return overlay([
        line(fast, green, "Fast EMA"),
        line(slow, red, "Slow EMA"),
      ]);
    }
    case "psar": {
      const x = parabolicSar(candles);
      return overlay([line(x.value, blue, "Parabolic SAR")]);
    }
    case "ichimoku": {
      const x = ichimoku(candles);
      return overlay(
        [
          line(x.conversion, blue, "Tenkan"),
          line(x.base, red, "Kijun"),
          line(x.leadA, green, "Senkou A"),
          line(x.leadB, purple, "Senkou B"),
          line(x.lag, amber, "Chikou"),
        ],
        { fill: true },
      );
    }
    case "linreg": {
      const x = regression(close, Number(settings.period) || 100);
      return overlay([
        line(x.upper, "#5a6780", "Regression high"),
        line(x.mid, blue, "Linear regression"),
        line(x.lower, "#5a6780", "Regression low"),
      ]);
    }
    case "adx": {
      const x = adx(candles, p);
      return pane([line(x.adx, amber, "ADX")], {
        min: 0,
        max: 100,
        guides: [20, 25],
      });
    }
    case "dmi": {
      const x = adx(candles, p);
      return pane(
        [
          line(x.plusDI, green, "+DI"),
          line(x.minusDI, red, "−DI"),
          line(x.adx, amber, "ADX"),
        ],
        { min: 0, max: 100, guides: [25] },
      );
    }
    case "aroon": {
      const x = aroon(candles, Number(settings.period) || 25);
      return pane(
        [line(x.up, green, "Aroon Up"), line(x.down, red, "Aroon Down")],
        { min: 0, max: 100, guides: [30, 70] },
      );
    }
    case "vortex": {
      const x = vortex(candles, p);
      return pane([line(x.plus, green, "VI+"), line(x.minus, red, "VI−")], {
        guides: [1],
      });
    }
    case "choppiness":
      return pane([line(choppiness(candles, p), purple, "Choppiness")], {
        min: 0,
        max: 100,
        guides: [38.2, 61.8],
      });
    case "efficiency":
      return pane(
        [
          line(
            efficiency(close, Number(settings.period) || 10),
            green,
            "Efficiency ratio",
          ),
        ],
        { min: 0, max: 1, guides: [0.3, 0.6] },
      );
    case "vhf":
      return pane([
        line(vhf(close, Number(settings.period) || 28), blue, "VHF"),
      ]);
    case "stoch_rsi": {
      const x = stochRsi(close, p);
      return pane([line(x.k, blue, "%K"), line(x.d, amber, "%D")], {
        min: 0,
        max: 100,
        guides: [20, 80],
      });
    }
    case "cci":
      return pane(
        [line(cci(candles, Number(settings.period) || 20), purple, "CCI")],
        { zero: true, guides: [-100, 100] },
      );
    case "williams":
      return pane([line(williamsR(candles, p), blue, "Williams %R")], {
        min: -100,
        max: 0,
        guides: [-80, -20],
      });
    case "tsi": {
      const x = tsi(close);
      return pane(
        [line(x.value, blue, "TSI"), line(x.signal, amber, "Signal")],
        { zero: true },
      );
    }
    case "trix": {
      const x = trix(close, Number(settings.period) || 15);
      return pane(
        [line(x.value, blue, "TRIX"), line(x.signal, amber, "Signal")],
        { zero: true },
      );
    }
    case "ultimate":
      return pane([line(ultimate(candles), purple, "Ultimate Oscillator")], {
        min: 0,
        max: 100,
        guides: [30, 70],
      });
    case "awesome": {
      const med = candles.map((c) => (c.high + c.low) / 2);
      return pane(
        [
          line(
            subtract(sma(med, 5), sma(med, 34)),
            green,
            "Awesome Oscillator",
          ),
        ],
        { zero: true },
      );
    }
    case "fisher": {
      const x = fisher(candles, Number(settings.period) || 10);
      return pane(
        [line(x.value, blue, "Fisher"), line(x.signal, amber, "Trigger")],
        { zero: true },
      );
    }
    case "schaff":
      return pane([line(schaff(close), purple, "Schaff Trend Cycle")], {
        min: 0,
        max: 100,
        guides: [25, 75],
      });
    case "wavetrend": {
      const x = waveTrend(candles);
      return pane([line(x.wt1, blue, "WT1"), line(x.wt2, amber, "WT2")], {
        zero: true,
        guides: [-60, 60],
      });
    }
    case "divergence_macd": {
      const s = macd(close).line;
      return {
        kind: "divergence",
        series: s,
        events: divergences(candles, s, 3, 3),
      };
    }
    case "divergence_stoch": {
      const s = stochastic(candles, p, 3).k;
      return {
        kind: "divergence",
        series: s,
        events: divergences(candles, s, 3, 3),
      };
    }
    case "divergence_cci": {
      const s = cci(candles, Number(settings.period) || 20);
      return {
        kind: "divergence",
        series: s,
        events: divergences(candles, s, 3, 3),
      };
    }
    case "divergence_obv": {
      const s = obv(candles);
      return {
        kind: "divergence",
        series: s,
        events: divergences(candles, s, 3, 3),
      };
    }
    case "mtf_divergence":
      return multiTimeframeDivergence(
        candles,
        Number(settings.factor) || 4,
        context.intervalMs || 3600000,
      );
    case "adr":
      return pane([
        line(
          dailyRange(candles, Number(settings.period) || 14),
          amber,
          "Average Daily Range",
        ),
      ]);
    case "keltner": {
      const x = keltner(
        candles,
        Number(settings.period) || 20,
        Number(settings.multiplier) || 2,
      );
      return overlay(
        [
          line(x.upper, "#527aa9", "KC Upper"),
          line(x.mid, amber, "KC Basis"),
          line(x.lower, "#527aa9", "KC Lower"),
        ],
        { fill: true },
      );
    }
    case "standard_deviation":
      return pane([
        line(
          stddev(close, Number(settings.period) || 20),
          blue,
          "Standard Deviation",
        ),
      ]);
    case "historical_vol":
      return pane([
        line(
          historicalVol(
            close,
            Number(settings.period) || 20,
            context.intervalMs || 86400000,
          ),
          purple,
          "Historical Volatility %",
        ),
      ]);
    case "squeeze": {
      const sd = stddev(close, 20),
        a = atr(candles, 20),
        x = sd.map((v, i) =>
          finite(v) && finite(a[i]) ? (2 * v < 1.5 * a[i] ? 1 : 0) : null,
        );
      return pane([line(x, red, "Squeeze on")], {
        min: 0,
        max: 1,
        guides: [1],
      });
    }
    case "relative_volume":
      return pane(
        [
          line(
            divide(
              candles.map((c) => c.volume),
              sma(
                candles.map((c) => c.volume),
                Number(settings.period) || 20,
              ),
            ),
            blue,
            "Relative Volume",
          ),
        ],
        { guides: [1, 2] },
      );
    case "chaikin_osc": {
      const ad = accumulationDistribution(candles);
      return pane(
        [line(subtract(ema(ad, 3), ema(ad, 10)), green, "Chaikin Oscillator")],
        { zero: true },
      );
    }
    case "pvt":
      return pane([line(pvt(candles), blue, "Price Volume Trend")]);
    case "pvo": {
      const v = candles.map((c) => c.volume),
        fast = ema(v, 12),
        slow = ema(v, 26),
        x = fast.map((a, i) =>
          finite(a) && finite(slow[i]) && slow[i]
            ? ((a - slow[i]) / slow[i]) * 100
            : null,
        );
      return pane([line(x, purple, "PVO"), line(ema(x, 9), amber, "Signal")], {
        zero: true,
      });
    }
    case "elder_force":
      return pane(
        [
          line(
            elderForce(candles, Number(settings.period) || 13),
            green,
            "Elder Force",
          ),
        ],
        { zero: true },
      );
    case "anchored_vwap":
      return overlay([
        line(
          anchoredVwap(candles, Number(settings.lookback) || 100),
          amber,
          "Anchored VWAP",
        ),
      ]);
    case "fixed_profile":
    case "session_profile":
    case "visible_profile":
    case "profile_levels":
    case "footprint":
      return calculateTradeStudy(id, candles, settings, context);
    case "volume_delta":
      return pane(
        [line(volumeDelta(candles), blue, "Actual taker volume delta")],
        { zero: true },
      );
    case "cvd":
      return pane(
        [
          line(
            cumulative(volumeDelta(candles)),
            purple,
            "Cumulative volume delta",
          ),
        ],
        { zero: true },
      );
    case "taker_imbalance": {
      const x = candles.map((c) =>
        c.volume && finite(c.takerBuyBase)
          ? ((2 * c.takerBuyBase - c.volume) / c.volume) * 100
          : null,
      );
      return pane([line(x, blue, "Taker imbalance %")], {
        min: -100,
        max: 100,
        zero: true,
      });
    }
    case "orderbook_depth":
      return context.depth ? { kind: "depth", ...context.depth } : null;
    case "support_resistance":
      return supportResistance(candles);
    case "trendlines":
      return trendLines(candles, false);
    case "channels":
      return trendLines(candles, true);
    case "fibonacci":
      return fibonacci(candles, false);
    case "fibonacci_ext":
      return fibonacci(candles, true);
    case "auto_fib":
      return fibonacci(candles, false);
    case "previous_day":
      return previousPeriodLevels(candles, false);
    case "previous_week":
      return previousPeriodLevels(candles, true);
    case "session_open":
      return previousPeriodLevels(candles, false, true);
    case "market_structure":
      return marketEvents(candles, "structure");
    case "bos":
      return marketEvents(candles, "bos");
    case "choch":
      return marketEvents(candles, "choch");
    case "liquidity_sweep":
      return marketEvents(candles, "sweep");
    case "equal_levels":
      return marketEvents(candles, "equal");
    case "fvg":
      return marketEvents(candles, "fvg");
    case "order_blocks":
      return marketEvents(candles, "orderblock");
    case "breaker_blocks":
      return marketEvents(candles, "breaker");
    case "mitigation":
      return marketEvents(candles, "mitigation");
    case "premium_discount":
      return premiumDiscount(candles, Number(settings.period) || 100);
    case "displacement":
      return marketEvents(candles, "displacement");
    case "double_patterns":
      return geometricPatterns(candles, "double");
    case "head_shoulders":
      return geometricPatterns(candles, "headshoulders");
    case "triangles":
      return geometricPatterns(candles, "triangle");
    case "flags":
      return geometricPatterns(candles, "flag");
    case "wedges":
      return geometricPatterns(candles, "wedge");
    case "wyckoff":
      return geometricPatterns(candles, "wyckoff");
    case "elliott":
      return geometricPatterns(candles, "elliott");
    case "harmonic":
      return geometricPatterns(candles, "harmonic");
    default:
      return null;
  }
}
