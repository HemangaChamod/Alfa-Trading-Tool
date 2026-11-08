import test from "node:test";
import assert from "node:assert/strict";
import {
  sma,
  ema,
  rsi,
  atr,
  bollinger,
  macd,
  obv,
  swingPoints,
  divergences,
  candlePatterns,
  pivotLevels,
  supertrend,
} from "../src/indicators.js";

const candle = (close, i, extra = {}) => ({
  time: Date.UTC(2025, 0, 1) + i * 86400000,
  closeTime: Date.UTC(2025, 0, 2) + i * 86400000 - 1,
  open: close - 0.5,
  high: close + 1,
  low: close - 1,
  close,
  volume: 100 + i,
  closed: true,
  ...extra,
});

test("SMA uses a complete rolling window and exposes warm-up nulls", () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
});
test("SMA resets across missing data rather than inventing a value", () => {
  assert.deepEqual(sma([1, 2, null, 4, 5, 6], 3), [
    null,
    null,
    null,
    null,
    null,
    5,
  ]);
});
test("EMA seeds with the arithmetic mean, then uses the standard multiplier", () => {
  const out = ema([1, 2, 3, 4, 5], 3);
  assert.deepEqual(out.slice(0, 3), [null, null, 2]);
  assert.equal(out[3], 3);
  assert.equal(out[4], 4);
});
test("RSI gives 100 for an uninterrupted rising reference series after warm-up", () => {
  const out = rsi([1, 2, 3, 4, 5, 6], 3);
  assert.equal(out[3], 100);
  assert.equal(out[5], 100);
});
test("ATR includes gaps from the previous close", () => {
  const rows = [
    candle(10, 0, { high: 11, low: 9 }),
    candle(15, 1, { high: 16, low: 14 }),
  ];
  const out = atr(rows, 1);
  assert.equal(out[0], 2);
  assert.equal(out[1], 6);
});
test("Bollinger basis and population deviation match a reference window", () => {
  const b = bollinger([1, 2, 3], 3, 2);
  assert.equal(b.mid[2], 2);
  assert.ok(Math.abs(b.upper[2] - (2 + 2 * Math.sqrt(2 / 3))) < 1e-12);
});
test("MACD preserves warm-up and returns aligned arrays", () => {
  const m = macd(Array.from({ length: 50 }, (_, i) => i + 1));
  assert.equal(m.line.length, 50);
  assert.equal(m.signal.length, 50);
  assert.equal(m.histogram.length, 50);
  assert.equal(m.line[24], null);
  assert.ok(Number.isFinite(m.histogram[40]));
});
test("OBV uses base volume sign from close-to-close movement", () => {
  const rows = [
    candle(10, 0, { volume: 5 }),
    candle(11, 1, { volume: 8 }),
    candle(9, 2, { volume: 3 }),
    candle(9, 3, { volume: 10 }),
  ];
  assert.deepEqual(obv(rows), [0, 8, 5, 5]);
});
test("Swing points expose their confirmation index to prevent future leakage", () => {
  const rows = [1, 2, 5, 2, 1].map((x, i) => candle(x, i, { high: x, low: x }));
  const pts = swingPoints(rows, 2, 2);
  assert.deepEqual(
    pts.find((p) => p.type === "high"),
    { index: 2, detectedAt: 4, price: 5, type: "high" },
  );
});
test("Divergence cannot be detected before the right-side confirmation bars", () => {
  const closes = [5, 3, 2, 3, 5, 4, 1, 4, 6];
  const rows = closes.map((x, i) =>
    candle(x, i, { high: x + 0.2, low: x - 0.2 }),
  );
  const series = [50, 35, 20, 35, 55, 40, 30, 45, 60];
  const events = divergences(rows, series, 1, 1);
  const bull = events.find((e) => e.kind === "regular bullish");
  assert.ok(bull);
  assert.equal(bull.to, 6);
  assert.equal(bull.detectedAt, 7);
});
test("Candle patterns are attributed to the candle close, not a future candle", () => {
  const rows = [
    candle(10, 0, { open: 11, close: 10, high: 11.2, low: 9.8 }),
    candle(11, 1, { open: 9.8, close: 11.2, high: 11.3, low: 9.7 }),
  ];
  const e = candlePatterns(rows).find((x) => x.type === "bullish");
  assert.equal(e.index, 1);
  assert.equal(e.detectedAt, 1);
});
test("Daily pivots use only the previous UTC day and belong to the next day", () => {
  const rows = [
    candle(10, 0, { high: 12, low: 8, close: 11 }),
    candle(20, 1, { high: 22, low: 18, close: 21 }),
  ];
  const sessions = pivotLevels(rows, "traditional");
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].levels.P, (12 + 8 + 11) / 3);
  assert.equal(sessions[0].day, "2025-01-02");
});
test("Supertrend returns aligned values and does not emit before ATR warm-up", () => {
  const rows = Array.from({ length: 20 }, (_, i) => candle(100 + i, i));
  const s = supertrend(rows, 10, 3);
  assert.equal(s.value.length, 20);
  assert.equal(s.value[8], null);
  assert.ok(Number.isFinite(s.value[12]));
});
test("Changing an unfinished last candle does not alter earlier confirmed EMA values", () => {
  const a = Array.from({ length: 30 }, (_, i) => i + 1),
    b = [...a];
  b[29] = 999;
  assert.deepEqual(ema(a, 10).slice(0, 29), ema(b, 10).slice(0, 29));
});
