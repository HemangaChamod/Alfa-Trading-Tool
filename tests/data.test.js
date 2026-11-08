import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCandles, intervalMs } from "../src/data.js";

const row = (t, o = "1", h = "3", l = "0.5", c = "2", v = "10") => [
  t,
  o,
  h,
  l,
  c,
  v,
  t + 59999,
  "20",
  2,
  "4",
];
test("normalization sorts candles, removes duplicate timestamps, and parses units", () => {
  const out = normalizeCandles([
    row(2000),
    row(1000),
    row(1000, "2", "4", "1", "3", "8"),
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(
    out.map((c) => c.time),
    [1000, 2000],
  );
  assert.equal(out[0].open, 2);
  assert.equal(out[0].volume, 8);
  assert.equal(out[0].quoteVolume, 20);
});
test("normalization rejects malformed OHLC and volume rows", () => {
  assert.equal(
    normalizeCandles([
      row(1000, "x"),
      row(2000, "1", "0", "2", "1"),
      row(3000, "1", "2", "0", "1", "-2"),
    ]).length,
    0,
  );
});
test("timeframe mapping uses exact millisecond candle widths", () => {
  assert.equal(intervalMs("1m"), 60000);
  assert.equal(intervalMs("4h"), 14400000);
  assert.equal(intervalMs("1d"), 86400000);
  assert.equal(intervalMs("1w"), 604800000);
});
