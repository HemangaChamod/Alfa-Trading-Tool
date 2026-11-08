import test from "node:test";
import assert from "node:assert/strict";
import { TOOL_GROUPS, TOOLS } from "../src/tools.js";
import { calculate } from "../src/indicators.js";
import {
  calculateAdvanced,
  adx,
  buildFootprint,
  buildVolumeProfile,
  cci,
  ichimoku,
  parabolicSar,
  volumeDelta,
} from "../src/advanced-indicators.js";

function series(n = 600) {
  let previous = 100;
  return Array.from({ length: n }, (_, i) => {
    const close = 100 + i * 0.04 + Math.sin(i / 8) * 2 + Math.sin(i / 31) * 5,
      open = previous,
      high = Math.max(open, close) + 1 + Math.abs(Math.sin(i)),
      low = Math.min(open, close) - 1 - Math.abs(Math.cos(i)),
      volume = 1000 + i + 200 * Math.sin(i / 5);
    previous = close;
    return {
      time: Date.UTC(2025, 0, 1) + i * 3600000,
      closeTime: Date.UTC(2025, 0, 1) + (i + 1) * 3600000 - 1,
      open,
      high,
      low,
      close,
      volume,
      quoteVolume: volume * close,
      takerBuyBase: volume * (0.45 + 0.1 * Math.sin(i / 7)),
      closed: i < n - 1,
    };
  });
}

test("every enabled tray item has a real calculation result", () => {
  const candles = series(),
    failures = [],
    depth = {
      bids: [
        [100, 5],
        [99, 8],
      ],
      asks: [
        [101, 4],
        [102, 9],
      ],
      receivedAt: Date.now(),
    },
    tradeData = {
      loading: false,
      complete: true,
      startTime: candles.at(-10).time,
      endTime: candles.at(-1).closeTime,
      trades: [
        { id: 1, price: 120, quantity: 2, time: candles.at(-3).time, buyerMaker: false },
        { id: 2, price: 121, quantity: 3, time: candles.at(-2).time, buyerMaker: true },
      ],
    };
  for (const tool of TOOLS.values()) {
    if (!tool.available) continue;
    try {
      const result =
        calculate(tool.id, candles, tool.defaults) ||
        calculateAdvanced(tool.id, candles, tool.defaults, {
          intervalMs: 3600000,
          depth,
          tradeData,
          market: { tickSize: 0.01 },
          toolName: tool.name,
        });
      if (!result?.kind) failures.push(tool.id);
    } catch (error) {
      failures.push(`${tool.id}: ${error.message}`);
    }
  }
  assert.deepEqual(failures, []);
});
test("all requested volume-by-price and order-flow tools are enabled", () => {
  for (const id of [
    "fixed_profile",
    "session_profile",
    "visible_profile",
    "profile_levels",
    "footprint",
  ])
    assert.equal(TOOLS.get(id).available, true, id);
});
test("volume profile uses exact trade-side volume and a 70% value area", () => {
  const profile = buildVolumeProfile(
    [
      { price: 100, quantity: 2, buyerMaker: false },
      { price: 100, quantity: 3, buyerMaker: true },
      { price: 101, quantity: 1, buyerMaker: false },
    ],
    10,
    1,
  );
  assert.equal(profile.totalVolume, 6);
  assert.equal(profile.bins[0].buy, 2);
  assert.equal(profile.bins[0].sell, 3);
  assert.equal(profile.poc, 100.5);
  assert.ok(profile.val <= profile.poc && profile.vah >= profile.poc);
});
test("footprint maps buyer- and seller-initiated trades to their candle", () => {
  const candles = series(2);
  const footprint = buildFootprint(
    [
      { price: 100, quantity: 2, time: candles[0].time + 1, buyerMaker: false },
      { price: 100, quantity: 1, time: candles[0].time + 2, buyerMaker: true },
    ],
    candles,
    1,
    20,
  );
  assert.equal(footprint.rows[0].index, 0);
  assert.equal(footprint.rows[0].cells[0].buy, 2);
  assert.equal(footprint.rows[0].cells[0].sell, 1);
});
test("all ten requested tool groups remain present", () => {
  assert.equal(TOOL_GROUPS.length, 10);
  assert.deepEqual(
    TOOL_GROUPS.map((g) => g.name[0]),
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "1"],
  );
});
test("ADX separates positive and negative directional movement in a steady uptrend", () => {
  const candles = Array.from({ length: 80 }, (_, i) => ({
      time: i,
      closeTime: i,
      open: 100 + i,
      high: 102 + i,
      low: 99 + i,
      close: 101 + i,
      volume: 100,
      takerBuyBase: 55,
      closed: true,
    })),
    x = adx(candles, 14);
  assert.ok(x.plusDI.at(-1) > x.minusDI.at(-1));
  assert.ok(x.adx.at(-1) > 50);
});
test("CCI is zero after warm-up when typical price is constant", () => {
  const candles = Array.from({ length: 30 }, (_, i) => ({
    time: i,
    closeTime: i,
    open: 10,
    high: 11,
    low: 9,
    close: 10,
    volume: 100,
    takerBuyBase: 50,
    closed: true,
  }));
  assert.equal(cci(candles, 20).at(-1), 0);
});
test("Ichimoku leading span is displaced forward by 26 candles", () => {
  const candles = series(120),
    x = ichimoku(candles);
  assert.equal(x.leadA[25], null);
  assert.ok(Number.isFinite(x.leadA[60]));
  assert.ok(Number.isFinite(x.conversion[60]));
});
test("Parabolic SAR outputs an aligned direction and price series", () => {
  const x = parabolicSar(series(80));
  assert.equal(x.value.length, 80);
  assert.equal(x.direction.length, 80);
  assert.ok([-1, 1].includes(x.direction.at(-1)));
  assert.ok(Number.isFinite(x.value.at(-1)));
});
test("volume delta uses exact Binance taker-buy base volume identity", () => {
  const candles = [
    { volume: 100, takerBuyBase: 65 },
    { volume: 100, takerBuyBase: 40 },
  ];
  assert.deepEqual(volumeDelta(candles), [30, -20]);
});
test("multi-timeframe divergence ignores an incomplete forming higher-timeframe candle", () => {
  const candles = series(301),
    result = calculateAdvanced(
      "mtf_divergence",
      candles,
      { factor: 4 },
      { intervalMs: 3600000 },
    );
  assert.equal(result.kind, "divergence");
  assert.ok(result.events.every((e) => e.detectedAt < 300));
});
test("confirmed pattern engines never claim detection before the pivot candle", () => {
  const candles = series(),
    ids = [
      "double_patterns",
      "head_shoulders",
      "triangles",
      "wedges",
      "elliott",
      "harmonic",
      "market_structure",
      "equal_levels",
    ];
  for (const id of ids) {
    const result = calculateAdvanced(id, candles);
    assert.ok(
      (result.events || []).every((e) => e.detectedAt >= e.index),
      id,
    );
  }
});
