const nils = (n) => Array(n).fill(null);
const finite = (v) => Number.isFinite(v);
export const source = (candles, key = "close") => candles.map((c) => c[key]);

export function sma(values, period = 20) {
  const out = nils(values.length);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    if (finite(values[i])) {
      sum += values[i];
      count++;
    }
    if (i >= period && finite(values[i - period])) {
      sum -= values[i - period];
      count--;
    }
    if (i >= period - 1 && count === period) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period = 20) {
  const out = nils(values.length);
  const k = 2 / (period + 1);
  let seed = 0;
  let count = 0;
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!finite(v)) {
      prev = null;
      seed = 0;
      count = 0;
      continue;
    }
    if (prev == null) {
      seed += v;
      count++;
      if (count === period) {
        prev = seed / period;
        out[i] = prev;
      }
    } else {
      prev = v * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

export function wma(values, period = 20) {
  const out = nils(values.length);
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0;
    let ok = true;
    for (let j = 0; j < period; j++) {
      const v = values[i - period + 1 + j];
      if (!finite(v)) {
        ok = false;
        break;
      }
      sum += v * (j + 1);
    }
    if (ok) out[i] = sum / denom;
  }
  return out;
}

export function hma(values, period = 20) {
  const half = Math.max(1, Math.round(period / 2));
  const root = Math.max(1, Math.round(Math.sqrt(period)));
  const a = wma(values, half),
    b = wma(values, period);
  return wma(
    values.map((_, i) =>
      finite(a[i]) && finite(b[i]) ? 2 * a[i] - b[i] : null,
    ),
    root,
  );
}

export function kama(values, period = 10, fast = 2, slow = 30) {
  const out = nils(values.length);
  const fastSC = 2 / (fast + 1),
    slowSC = 2 / (slow + 1);
  for (let i = period; i < values.length; i++) {
    if (!finite(values[i]) || !finite(values[i - period])) continue;
    let vol = 0,
      ok = true;
    for (let j = i - period + 1; j <= i; j++) {
      if (!finite(values[j]) || !finite(values[j - 1])) {
        ok = false;
        break;
      }
      vol += Math.abs(values[j] - values[j - 1]);
    }
    if (!ok) continue;
    const er = vol === 0 ? 0 : Math.abs(values[i] - values[i - period]) / vol;
    const sc = (er * (fastSC - slowSC) + slowSC) ** 2;
    const prior = finite(out[i - 1]) ? out[i - 1] : values[i - 1];
    out[i] = prior + sc * (values[i] - prior);
  }
  return out;
}

export function trueRange(candles) {
  return candles.map((c, i) =>
    i === 0
      ? c.high - c.low
      : Math.max(
          c.high - c.low,
          Math.abs(c.high - candles[i - 1].close),
          Math.abs(c.low - candles[i - 1].close),
        ),
  );
}

export function rma(values, period = 14) {
  const out = nils(values.length);
  let sum = 0;
  let count = 0;
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!finite(v)) {
      sum = 0;
      count = 0;
      prev = null;
      continue;
    }
    if (prev == null) {
      sum += v;
      count++;
      if (count === period) {
        prev = sum / period;
        out[i] = prev;
      }
    } else {
      prev = (prev * (period - 1) + v) / period;
      out[i] = prev;
    }
  }
  return out;
}
export const atr = (candles, period = 14) => rma(trueRange(candles), period);

export function rsi(values, period = 14) {
  const gains = nils(values.length),
    losses = nils(values.length);
  for (let i = 1; i < values.length; i++)
    if (finite(values[i]) && finite(values[i - 1])) {
      const d = values[i] - values[i - 1];
      gains[i] = Math.max(d, 0);
      losses[i] = Math.max(-d, 0);
    }
  const ag = rma(gains, period),
    al = rma(losses, period);
  return values.map((_, i) =>
    finite(ag[i]) && finite(al[i])
      ? al[i] === 0
        ? 100
        : 100 - 100 / (1 + ag[i] / al[i])
      : null,
  );
}

export function stddev(values, period = 20) {
  const mean = sma(values, period);
  return values.map((_, i) => {
    if (!finite(mean[i])) return null;
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += (values[j] - mean[i]) ** 2;
    return Math.sqrt(sum / period);
  });
}
export function bollinger(values, period = 20, mult = 2) {
  const mid = sma(values, period),
    dev = stddev(values, period);
  return {
    mid,
    upper: mid.map((v, i) => (finite(v) ? v + mult * dev[i] : null)),
    lower: mid.map((v, i) => (finite(v) ? v - mult * dev[i] : null)),
    bandwidth: mid.map((v, i) =>
      finite(v) && v !== 0 ? ((2 * mult * dev[i]) / v) * 100 : null,
    ),
    percentB: values.map((v, i) =>
      finite(mid[i]) && dev[i] !== 0
        ? (v - (mid[i] - mult * dev[i])) / (2 * mult * dev[i])
        : null,
    ),
  };
}

export function macd(values, fast = 12, slow = 26, signalPeriod = 9) {
  const f = ema(values, fast),
    s = ema(values, slow);
  const line = values.map((_, i) =>
    finite(f[i]) && finite(s[i]) ? f[i] - s[i] : null,
  );
  const signal = ema(line, signalPeriod);
  return {
    line,
    signal,
    histogram: line.map((v, i) =>
      finite(v) && finite(signal[i]) ? v - signal[i] : null,
    ),
  };
}

export function stochastic(candles, period = 14, smooth = 3) {
  const k = nils(candles.length);
  for (let i = period - 1; i < candles.length; i++) {
    let hi = -Infinity,
      lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      hi = Math.max(hi, candles[j].high);
      lo = Math.min(lo, candles[j].low);
    }
    k[i] = hi === lo ? 50 : ((candles[i].close - lo) / (hi - lo)) * 100;
  }
  return { k, d: sma(k, smooth) };
}

export function roc(values, period = 12) {
  return values.map((v, i) =>
    i >= period &&
    finite(v) &&
    finite(values[i - period]) &&
    values[i - period] !== 0
      ? (v / values[i - period] - 1) * 100
      : null,
  );
}
export function momentum(values, period = 10) {
  return values.map((v, i) =>
    i >= period && finite(v) && finite(values[i - period])
      ? v - values[i - period]
      : null,
  );
}

export function obv(candles) {
  const out = nils(candles.length);
  if (!candles.length) return out;
  out[0] = 0;
  for (let i = 1; i < candles.length; i++)
    out[i] =
      out[i - 1] +
      (candles[i].close > candles[i - 1].close
        ? candles[i].volume
        : candles[i].close < candles[i - 1].close
          ? -candles[i].volume
          : 0);
  return out;
}
export function accumulationDistribution(candles) {
  let acc = 0;
  return candles.map((c) => {
    const mfm =
      c.high === c.low
        ? 0
        : (c.close - c.low - (c.high - c.close)) / (c.high - c.low);
    acc += mfm * c.volume;
    return acc;
  });
}

export function cmf(candles, period = 20) {
  const mfv = candles.map(
    (c) =>
      (c.high === c.low
        ? 0
        : (c.close - c.low - (c.high - c.close)) / (c.high - c.low)) * c.volume,
  );
  const out = nils(candles.length);
  for (let i = period - 1; i < candles.length; i++) {
    let m = 0,
      v = 0;
    for (let j = i - period + 1; j <= i; j++) {
      m += mfv[j];
      v += candles[j].volume;
    }
    out[i] = v ? m / v : null;
  }
  return out;
}

export function mfi(candles, period = 14) {
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3),
    pos = nils(candles.length),
    neg = nils(candles.length);
  for (let i = 1; i < candles.length; i++) {
    const flow = tp[i] * candles[i].volume;
    pos[i] = tp[i] > tp[i - 1] ? flow : 0;
    neg[i] = tp[i] < tp[i - 1] ? flow : 0;
  }
  const out = nils(candles.length);
  for (let i = period; i < candles.length; i++) {
    let p = 0,
      n = 0;
    for (let j = i - period + 1; j <= i; j++) {
      p += pos[j] || 0;
      n += neg[j] || 0;
    }
    out[i] = n === 0 ? 100 : 100 - 100 / (1 + p / n);
  }
  return out;
}

export function vwap(candles) {
  let pv = 0,
    vol = 0,
    day = "";
  return candles.map((c) => {
    const d = new Date(c.time).toISOString().slice(0, 10);
    if (d !== day) {
      pv = 0;
      vol = 0;
      day = d;
    }
    const typical = (c.high + c.low + c.close) / 3;
    pv += typical * c.volume;
    vol += c.volume;
    return vol ? pv / vol : null;
  });
}

export function supertrend(candles, period = 10, multiplier = 3) {
  const a = atr(candles, period),
    value = nils(candles.length),
    direction = nils(candles.length);
  let finalUpper = null,
    finalLower = null,
    prevTrend = 1;
  for (let i = 0; i < candles.length; i++) {
    if (!finite(a[i])) continue;
    const mid = (candles[i].high + candles[i].low) / 2,
      basicUpper = mid + multiplier * a[i],
      basicLower = mid - multiplier * a[i];
    if (i === 0 || finalUpper == null) {
      finalUpper = basicUpper;
      finalLower = basicLower;
    } else {
      finalUpper =
        basicUpper < finalUpper || candles[i - 1].close > finalUpper
          ? basicUpper
          : finalUpper;
      finalLower =
        basicLower > finalLower || candles[i - 1].close < finalLower
          ? basicLower
          : finalLower;
    }
    const trend =
      candles[i].close > finalUpper
        ? 1
        : candles[i].close < finalLower
          ? -1
          : prevTrend;
    value[i] = trend === 1 ? finalLower : finalUpper;
    direction[i] = trend;
    prevTrend = trend;
  }
  return { value, direction };
}

export function donchian(candles, period = 20) {
  const upper = nils(candles.length),
    lower = nils(candles.length);
  for (let i = period - 1; i < candles.length; i++) {
    let hi = -Infinity,
      lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      hi = Math.max(hi, candles[j].high);
      lo = Math.min(lo, candles[j].low);
    }
    upper[i] = hi;
    lower[i] = lo;
  }
  return {
    upper,
    lower,
    mid: upper.map((v, i) => (finite(v) ? (v + lower[i]) / 2 : null)),
  };
}

export function swingPoints(candles, left = 3, right = 3) {
  const points = [];
  for (let i = left; i < candles.length - right; i++) {
    let high = true,
      low = true;
    for (let j = i - left; j <= i + right; j++)
      if (j !== i) {
        if (candles[j].high >= candles[i].high) high = false;
        if (candles[j].low <= candles[i].low) low = false;
      }
    if (high)
      points.push({
        index: i,
        detectedAt: i + right,
        price: candles[i].high,
        type: "high",
      });
    if (low)
      points.push({
        index: i,
        detectedAt: i + right,
        price: candles[i].low,
        type: "low",
      });
  }
  return points.sort((a, b) => a.index - b.index);
}

export function divergences(candles, series, left = 3, right = 3) {
  const swings = swingPoints(candles, left, right),
    out = [];
  for (const type of ["high", "low"]) {
    const pts = swings.filter(
      (p) => p.type === type && finite(series[p.index]),
    );
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1],
        b = pts[i],
        priceHigher = b.price > a.price,
        indHigher = series[b.index] > series[a.index];
      let kind = null;
      if (type === "low" && !priceHigher && indHigher) kind = "regular bullish";
      if (type === "high" && priceHigher && !indHigher)
        kind = "regular bearish";
      if (type === "low" && priceHigher && !indHigher) kind = "hidden bullish";
      if (type === "high" && !priceHigher && indHigher) kind = "hidden bearish";
      if (kind)
        out.push({
          from: a.index,
          to: b.index,
          detectedAt: b.detectedAt,
          kind,
          type,
          price1: a.price,
          price2: b.price,
        });
    }
  }
  return out;
}

export function candlePatterns(candles) {
  const out = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i],
      p = candles[i - 1],
      body = Math.abs(c.close - c.open),
      range = c.high - c.low || 1,
      upper = c.high - Math.max(c.open, c.close),
      lower = Math.min(c.open, c.close) - c.low;
    if (body / range <= 0.1)
      out.push({ index: i, detectedAt: i, type: "doji", label: "Doji" });
    if (lower >= body * 2 && upper <= body && c.close >= c.open)
      out.push({ index: i, detectedAt: i, type: "hammer", label: "Hammer" });
    if (c.high < p.high && c.low > p.low)
      out.push({ index: i, detectedAt: i, type: "inside", label: "Inside" });
    if (c.high > p.high && c.low < p.low)
      out.push({ index: i, detectedAt: i, type: "outside", label: "Outside" });
    if (
      c.close > c.open &&
      p.close < p.open &&
      c.open <= p.close &&
      c.close >= p.open
    )
      out.push({
        index: i,
        detectedAt: i,
        type: "bullish",
        label: "Bull Engulf",
      });
    if (
      c.close < c.open &&
      p.close > p.open &&
      c.open >= p.close &&
      c.close <= p.open
    )
      out.push({
        index: i,
        detectedAt: i,
        type: "bearish",
        label: "Bear Engulf",
      });
  }
  return out;
}

export function pivotLevels(candles, variant = "traditional") {
  const byDay = new Map();
  for (const c of candles) {
    const day = new Date(c.time).toISOString().slice(0, 10);
    if (!byDay.has(day))
      byDay.set(day, {
        high: c.high,
        low: c.low,
        close: c.close,
        start: c.time,
        end: c.closeTime,
      });
    const d = byDay.get(day);
    d.high = Math.max(d.high, c.high);
    d.low = Math.min(d.low, c.low);
    d.close = c.close;
    d.end = c.closeTime;
  }
  const days = [...byDay.entries()];
  const out = [];
  for (let i = 1; i < days.length; i++) {
    const [day, current] = days[i],
      prev = days[i - 1][1],
      p =
        variant === "woodie"
          ? (prev.high + prev.low + 2 * prev.close) / 4
          : (prev.high + prev.low + prev.close) / 3;
    const range = prev.high - prev.low;
    let levels;
    if (variant === "fibonacci")
      levels = {
        P: p,
        R1: p + 0.382 * range,
        S1: p - 0.382 * range,
        R2: p + 0.618 * range,
        S2: p - 0.618 * range,
      };
    else if (variant === "camarilla")
      levels = {
        P: p,
        R1: prev.close + (range * 1.1) / 12,
        S1: prev.close - (range * 1.1) / 12,
        R2: prev.close + (range * 1.1) / 6,
        S2: prev.close - (range * 1.1) / 6,
      };
    else
      levels = {
        P: p,
        R1: 2 * p - prev.low,
        S1: 2 * p - prev.high,
        R2: p + range,
        S2: p - range,
      };
    out.push({ day, start: current.start, end: current.end, levels });
  }
  return out;
}

export function calculate(toolId, candles, settings = {}) {
  const close = source(candles);
  const p = Number(settings.period);
  switch (toolId) {
    case "sma":
      return {
        kind: "overlay",
        lines: [
          {
            values: sma(close, p || 20),
            color: "#5a8cff",
            label: `SMA ${p || 20}`,
          },
        ],
      };
    case "ema":
      return {
        kind: "overlay",
        lines: [
          {
            values: ema(close, p || 20),
            color: "#f5b942",
            label: `EMA ${p || 20}`,
          },
        ],
      };
    case "wma":
      return {
        kind: "overlay",
        lines: [
          {
            values: wma(close, p || 20),
            color: "#a879ff",
            label: `WMA ${p || 20}`,
          },
        ],
      };
    case "hma":
      return {
        kind: "overlay",
        lines: [
          {
            values: hma(close, p || 20),
            color: "#e66fd0",
            label: `HMA ${p || 20}`,
          },
        ],
      };
    case "kama":
      return {
        kind: "overlay",
        lines: [
          {
            values: kama(close, p || 10),
            color: "#57d3ff",
            label: `KAMA ${p || 10}`,
          },
        ],
      };
    case "supertrend": {
      const s = supertrend(candles, p || 10, Number(settings.multiplier) || 3);
      return {
        kind: "overlay",
        lines: [{ values: s.value, colorBy: s.direction, label: "Supertrend" }],
      };
    }
    case "rsi":
      return {
        kind: "pane",
        min: 0,
        max: 100,
        guides: [30, 70],
        lines: [
          {
            values: rsi(close, p || 14),
            color: "#a879ff",
            label: `RSI ${p || 14}`,
          },
        ],
      };
    case "macd": {
      const m = macd(close, 12, 26, 9);
      return {
        kind: "pane",
        zero: true,
        lines: [
          { values: m.line, color: "#5a8cff", label: "MACD" },
          { values: m.signal, color: "#f5b942", label: "Signal" },
        ],
        histogram: m.histogram,
      };
    }
    case "stochastic": {
      const s = stochastic(candles, p || 14, 3);
      return {
        kind: "pane",
        min: 0,
        max: 100,
        guides: [20, 80],
        lines: [
          { values: s.k, color: "#5a8cff", label: "%K" },
          { values: s.d, color: "#f5b942", label: "%D" },
        ],
      };
    }
    case "roc":
      return {
        kind: "pane",
        zero: true,
        lines: [
          {
            values: roc(close, p || 12),
            color: "#57d3ff",
            label: `ROC ${p || 12}`,
          },
        ],
      };
    case "momentum":
      return {
        kind: "pane",
        zero: true,
        lines: [
          {
            values: momentum(close, p || 10),
            color: "#e66fd0",
            label: `Momentum ${p || 10}`,
          },
        ],
      };
    case "atr":
      return {
        kind: "pane",
        lines: [
          {
            values: atr(candles, p || 14),
            color: "#f5b942",
            label: `ATR ${p || 14}`,
          },
        ],
      };
    case "natr": {
      const a = atr(candles, p || 14);
      return {
        kind: "pane",
        lines: [
          {
            values: a.map((v, i) =>
              finite(v) ? (v / candles[i].close) * 100 : null,
            ),
            color: "#f5b942",
            label: "NATR %",
          },
        ],
      };
    }
    case "bollinger": {
      const b = bollinger(close, p || 20, Number(settings.multiplier) || 2);
      return {
        kind: "overlay",
        fill: true,
        lines: [
          { values: b.upper, color: "#657fae", label: "BB Upper" },
          { values: b.mid, color: "#8295b4", label: "BB Basis" },
          { values: b.lower, color: "#657fae", label: "BB Lower" },
        ],
      };
    }
    case "bandwidth": {
      const b = bollinger(close, p || 20, 2);
      return {
        kind: "pane",
        lines: [{ values: b.bandwidth, color: "#57d3ff", label: "BB Width %" }],
      };
    }
    case "percentb": {
      const b = bollinger(close, p || 20, 2);
      return {
        kind: "pane",
        min: 0,
        max: 1,
        guides: [0, 1],
        lines: [{ values: b.percentB, color: "#a879ff", label: "BB %B" }],
      };
    }
    case "donchian": {
      const d = donchian(candles, p || 20);
      return {
        kind: "overlay",
        fill: true,
        lines: [
          { values: d.upper, color: "#527aa9", label: "Donchian High" },
          { values: d.mid, color: "#7488a4", label: "Donchian Mid" },
          { values: d.lower, color: "#527aa9", label: "Donchian Low" },
        ],
      };
    }
    case "volume":
      return {
        kind: "pane",
        volume: candles.map((c) => c.volume),
        label: "Base volume",
      };
    case "volume_ma":
      return {
        kind: "pane",
        volume: candles.map((c) => c.volume),
        lines: [
          {
            values: sma(
              candles.map((c) => c.volume),
              p || 20,
            ),
            color: "#f5b942",
            label: "Volume MA",
          },
        ],
      };
    case "obv":
      return {
        kind: "pane",
        lines: [{ values: obv(candles), color: "#5a8cff", label: "OBV" }],
      };
    case "ad":
      return {
        kind: "pane",
        lines: [
          {
            values: accumulationDistribution(candles),
            color: "#57d3ff",
            label: "A/D",
          },
        ],
      };
    case "cmf":
      return {
        kind: "pane",
        zero: true,
        lines: [
          { values: cmf(candles, p || 20), color: "#20c997", label: "CMF" },
        ],
      };
    case "mfi":
      return {
        kind: "pane",
        min: 0,
        max: 100,
        guides: [20, 80],
        lines: [
          { values: mfi(candles, p || 14), color: "#a879ff", label: "MFI" },
        ],
      };
    case "vwap":
      return {
        kind: "overlay",
        lines: [
          {
            values: vwap(candles),
            color: "#f5b942",
            label: "Session VWAP (UTC)",
          },
        ],
      };
    case "swings":
      return {
        kind: "markers",
        points: swingPoints(
          candles,
          Number(settings.left) || 3,
          Number(settings.right) || 3,
        ),
      };
    case "divergence_rsi":
      return {
        kind: "divergence",
        series: rsi(close, Number(settings.period) || 14),
        events: divergences(
          candles,
          rsi(close, Number(settings.period) || 14),
          3,
          3,
        ),
      };
    case "candles":
      return { kind: "patterns", events: candlePatterns(candles) };
    case "pivots":
      return {
        kind: "levels",
        sessions: pivotLevels(candles, settings.variant || "traditional"),
      };
    case "zigzag":
      return {
        kind: "zigzag",
        points: swingPoints(
          candles,
          Number(settings.left) || 5,
          Number(settings.right) || 5,
        ),
      };
    default:
      return null;
  }
}
