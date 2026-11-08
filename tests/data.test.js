import test from "node:test";
import assert from "node:assert/strict";
import {
  applyAggregateTradeToCandle,
  intervalMs,
  normalizeAggregateTrade,
  normalizeCandles,
} from "../src/data.js";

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
test("aggregate trades preserve Binance aggressor-side fields", () => {
  assert.deepEqual(
    normalizeAggregateTrade({ a: 7, p: "101.5", q: "2.25", T: 1234, m: true }),
    { id: 7, price: 101.5, quantity: 2.25, time: 1234, buyerMaker: true },
  );
  assert.equal(normalizeAggregateTrade({ a: 8, p: "bad", q: "1", T: 1 }), null);
});
test("live aggregate trades update the forming candle without inventing volume", () => {
  const candle = {
    open: 100,
    high: 102,
    low: 99,
    close: 101,
    volume: 10,
    quoteVolume: 1000,
    trades: 3,
    takerBuyBase: 4,
    closed: false,
  };
  const updated = applyAggregateTradeToCandle(candle, {
    price: 103,
    quantity: 2,
    time: 5000,
    buyerMaker: false,
  });
  assert.equal(updated.high, 103);
  assert.equal(updated.close, 103);
  assert.equal(updated.volume, 12);
  assert.equal(updated.quoteVolume, 1206);
  assert.equal(updated.trades, 4);
  assert.equal(updated.takerBuyBase, 6);
});
