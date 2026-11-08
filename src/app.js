import {
  MarketData,
  applyAggregateTradeToCandle,
  intervalMs as intervalToMs,
} from "./data.js";
import { AlfaChart } from "./chart.js";
import { calculate } from "./indicators.js";
import { calculateAdvanced } from "./advanced-indicators.js";
import { TOOL_GROUPS, TOOLS } from "./tools.js";

const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const data = new MarketData();
let market = null,
  interval = "4h",
  candles = [],
  filter = "all",
  loadingOlder = false,
  asOf = false,
  hoverIndex = null,
  toastTimer;
let active = [];
const TRADE_TOOL_IDS = new Set([
  "fixed_profile",
  "session_profile",
  "visible_profile",
  "profile_levels",
  "footprint",
]);
const VISIBLE_TRADE_TOOL_IDS = new Set([
  "visible_profile",
  "profile_levels",
  "footprint",
]);
let auxiliary = { depth: null, tradeStudies: new Map() };
let depthTimer = null;
let realtimeFrame = null;
let tradeRenderTimer = null;
let visibleReloadTimer = null;
let lastRealtimeAt = 0;
const tradeControllers = new Map();

const chart = new AlfaChart($("#chartCanvas"), {
  onHover: (c, i) => {
    hoverIndex = i;
    $("#ohlcReadout").textContent =
      `${new Date(c.time).toISOString().replace(".000Z", "Z")}  O ${fmt(c.open)}  H ${fmt(c.high)}  L ${fmt(c.low)}  C ${fmt(c.close)}  V ${fmt(c.volume)}  ${c.closed ? "CLOSED" : "FORMING"}`;
  },
  onRangeNeed: () => loadOlder(),
});

function fmt(v) {
  return Number(v).toLocaleString(undefined, {
    maximumFractionDigits: Math.abs(v) < 10 ? 6 : 2,
  });
}
function toast(message) {
  clearTimeout(toastTimer);
  $("#toast").textContent = message;
  $("#toast").classList.remove("hidden");
  toastTimer = setTimeout(() => $("#toast").classList.add("hidden"), 3200);
}
function state(text, type = "pending") {
  $("#connectionStatus").className = `connection ${type}`;
  $("#connectionStatus span").textContent = text;
}
function showLoading(show, text = "Loading exact market candles") {
  $("#loadingOverlay").classList.toggle("hidden", !show);
  if (show) $("#loadingOverlay strong").textContent = text;
}
function notice(message) {
  $("#chartNotice").textContent = message;
  $("#chartNotice").classList.toggle("hidden", !message);
}

function renderGroups(query = "") {
  const q = query.trim().toLowerCase();
  $("#toolGroups").innerHTML =
    TOOL_GROUPS.map((group) => {
      const tools = group.tools.filter(
        (t) =>
          !q ||
          t.name.toLowerCase().includes(q) ||
          group.name.toLowerCase().includes(q),
      );
      if (!tools.length) return "";
      return `<article class="tool-group"><h3>${esc(group.name)}</h3><div class="tool-list">${tools.map((t) => `<button class="tool-chip ${active.some((a) => a.id === t.id) ? "active" : ""} ${t.available ? "" : "unavailable"}" data-tool="${t.id}" title="${esc(t.available ? t.description || "Click to apply automatically" : t.reason)}">${esc(t.name)}</button>`).join("")}</div></article>`;
    }).join("") || '<div class="empty-state">No tools match that search.</div>';
  document
    .querySelectorAll("[data-tool]")
    .forEach((b) =>
      b.addEventListener("click", () => toggleTool(b.dataset.tool)),
    );
}

function renderActive() {
  const root = $("#activeTools");
  root.innerHTML = active
    .map(
      (a, i) =>
        `<div class="active-item ${a.visible === false ? "hidden-tool" : ""}"><span>${esc(TOOLS.get(a.id)?.name || a.id)}</span><button data-action="visibility" data-index="${i}" title="Hide/show">${a.visible === false ? "○" : "●"}</button><button data-action="settings" data-index="${i}" title="Settings">⚙</button><button data-action="remove" data-index="${i}" title="Remove">×</button></div>`,
    )
    .join("");
  $("#clearAll").classList.toggle("hidden", !active.length);
  root.querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => {
      const i = Number(b.dataset.index),
        action = b.dataset.action;
      if (action === "remove") {
        const [removed] = active.splice(i, 1);
        tradeControllers.get(removed.id)?.abort();
        tradeControllers.delete(removed.id);
        auxiliary.tradeStudies.delete(removed.id);
      }
      if (action === "visibility")
        active[i].visible = active[i].visible === false;
      if (action === "settings") return openSettings(i);
      syncDepthTimer();
      recalculate();
    }),
  );
  renderGroups($("#toolSearch").value);
  saveLayout(false);
}

async function toggleTool(id) {
  const tool = TOOLS.get(id);
  if (!tool?.available) {
    toast(tool?.reason || "Unavailable for this market/data source");
    return;
  }
  const existing = active.findIndex((a) => a.id === id);
  if (existing >= 0) {
    active.splice(existing, 1);
    tradeControllers.get(id)?.abort();
    tradeControllers.delete(id);
    auxiliary.tradeStudies.delete(id);
  }
  else {
    if (id === "orderbook_depth") {
      if (!market) {
        toast("Select a market first");
        return;
      }
      toast("Loading the current exact order-book snapshot…");
      try {
        auxiliary.depth = await data.depth(market);
      } catch (e) {
        toast(e.message);
        return;
      }
    }
    active.push({
      id,
      settings: { ...tool.defaults },
      visible: true,
      result: null,
    });
  }
  syncDepthTimer();
  recalculate();
  $("#toolsTray").classList.add("hidden");
  $("#toolsButton").setAttribute("aria-expanded", "false");
  if (existing < 0 && TRADE_TOOL_IDS.has(id)) loadTradeStudy(id, true);
}

function recalculate(updateControls = true, includeTradeStudies = true) {
  for (const a of active) {
    if (TRADE_TOOL_IDS.has(a.id) && !includeTradeStudies && a.result) continue;
    try {
      a.result =
        calculate(a.id, candles, a.settings) ||
        calculateAdvanced(a.id, candles, a.settings, {
          intervalMs: intervalToMs(interval),
          market,
          depth: auxiliary.depth,
          tradeData: auxiliary.tradeStudies.get(a.id),
          toolName: TOOLS.get(a.id)?.name,
        });
      if (!a.result) throw new Error("No calculation registered");
    } catch (e) {
      console.error(e);
      a.result = null;
      toast(`${TOOLS.get(a.id)?.name}: calculation failed`);
    }
  }
  chart.setStudies(active.map((a) => ({ ...a, tool: TOOLS.get(a.id) })));
  if (updateControls) renderActive();
}

function tradeRange(id, settings = {}) {
  if (!candles.length) return null;
  const now = Math.min(Date.now(), candles.at(-1).closeTime);
  if (id === "fixed_profile") {
    const count = Math.max(1, Number(settings.rangeCandles) || 30);
    const startIndex = Math.max(0, candles.length - count);
    return { startTime: candles[startIndex].time, endTime: now };
  }
  if (id === "session_profile") {
    const latest = new Date(candles.at(-1).time);
    const startTime = Date.UTC(
      latest.getUTCFullYear(),
      latest.getUTCMonth(),
      latest.getUTCDate(),
    );
    return { startTime, endTime: now };
  }
  const visible = chart.range();
  const first = candles[visible.start];
  const last = candles[Math.max(visible.start, visible.end - 1)];
  return first && last
    ? { startTime: first.time, endTime: Math.min(now, last.closeTime) }
    : null;
}

async function loadTradeStudy(id, force = false) {
  const item = active.find((entry) => entry.id === id);
  if (!item || !market || !TRADE_TOOL_IDS.has(id)) return;
  const range = tradeRange(id, item.settings);
  if (!range || range.endTime <= range.startTime) return;
  const previous = auxiliary.tradeStudies.get(id);
  if (
    !force &&
    previous?.complete &&
    previous.startTime === range.startTime &&
    Math.abs(previous.endTime - range.endTime) < 1000
  )
    return;

  tradeControllers.get(id)?.abort();
  const controller = new AbortController();
  tradeControllers.set(id, controller);
  auxiliary.tradeStudies.set(id, {
    loading: true,
    complete: false,
    trades: [],
    progress: { trades: 0 },
    ...range,
    marketId: market.id,
    interval,
  });
  recalculate(false, true);
  try {
    const result = await data.aggregateTrades(market, range.startTime, range.endTime, {
      maxTrades: 100000,
      signal: controller.signal,
      onProgress: (progress) => {
        const current = auxiliary.tradeStudies.get(id);
        if (current) current.progress = progress;
      },
    });
    if (controller.signal.aborted || tradeControllers.get(id) !== controller)
      return;
    auxiliary.tradeStudies.set(id, {
      ...result,
      loading: false,
      marketId: market.id,
      interval,
      ids: new Set(result.trades.map((trade) => trade.id)),
    });
    recalculate(false, true);
  } catch (error) {
    if (error.name === "AbortError") return;
    auxiliary.tradeStudies.set(id, {
      loading: false,
      complete: false,
      trades: [],
      ...range,
      error: error.message,
    });
    recalculate(false, true);
  }
}

function loadActiveTradeStudies(force = false) {
  for (const item of active)
    if (TRADE_TOOL_IDS.has(item.id)) loadTradeStudy(item.id, force);
}

function scheduleVisibleTradeReload() {
  clearTimeout(visibleReloadTimer);
  visibleReloadTimer = setTimeout(() => {
    for (const item of active)
      if (VISIBLE_TRADE_TOOL_IDS.has(item.id)) loadTradeStudy(item.id);
  }, 450);
}
async function refreshDepth() {
  if (!market || !active.some((a) => a.id === "orderbook_depth")) return;
  try {
    auxiliary.depth = await data.depth(market);
    recalculate();
  } catch (e) {
    toast(e.message);
  }
}
function syncDepthTimer() {
  const needed = active.some((a) => a.id === "orderbook_depth");
  if (needed && !depthTimer) depthTimer = setInterval(refreshDepth, 5000);
  if (!needed && depthTimer) {
    clearInterval(depthTimer);
    depthTimer = null;
  }
}

function settingsInputs(tool, a) {
  const s = a.settings || {};
  if (tool.id === "pivots")
    return `<label>Pivot variant<select id="set_variant"><option value="traditional" ${s.variant === "traditional" ? "selected" : ""}>Traditional</option><option value="fibonacci" ${s.variant === "fibonacci" ? "selected" : ""}>Fibonacci</option><option value="woodie" ${s.variant === "woodie" ? "selected" : ""}>Woodie</option><option value="camarilla" ${s.variant === "camarilla" ? "selected" : ""}>Camarilla</option></select></label>`;
  return (
    Object.entries(tool.defaults || {})
      .map(
        ([k, v]) =>
          `<label>${esc(k[0].toUpperCase() + k.slice(1))}<input id="set_${k}" type="number" min="1" step="${k === "multiplier" ? ".1" : "1"}" value="${esc(s[k] ?? v)}"></label>`,
      )
      .join("") ||
    '<p class="empty-state">This study uses its documented fixed defaults.</p>'
  );
}
function openSettings(i) {
  const a = active[i],
    tool = TOOLS.get(a.id);
  $("#settingsTitle").textContent = tool.name;
  $("#settingsDescription").textContent =
    tool.description || "Changes recalculate across all loaded candles.";
  $("#settingsFields").innerHTML = settingsInputs(tool, a);
  $("#settingsDialog").dataset.index = i;
  $("#settingsDialog").showModal();
}
$("#settingsApply").addEventListener("click", (e) => {
  e.preventDefault();
  const i = Number($("#settingsDialog").dataset.index),
    a = active[i],
    tool = TOOLS.get(a.id);
  for (const key of Object.keys(tool.defaults || {})) {
    const input = $(`#set_${key}`);
    if (input)
      a.settings[key] =
        input.type === "number" ? Number(input.value) : input.value;
  }
  if (tool.id === "pivots") a.settings.variant = $("#set_variant").value;
  $("#settingsDialog").close();
  recalculate();
  if (TRADE_TOOL_IDS.has(tool.id)) loadTradeStudy(tool.id, true);
});

function renderSearch() {
  const list = data.search($("#searchInput").value, filter);
  $("#searchResults").innerHTML = list.length
    ? list
        .map(
          (m) =>
            `<button class="market-result" data-market="${esc(m.id)}"><span class="coin-avatar">${esc(m.base.slice(0, 4))}</span><span class="result-main"><strong>${esc(m.pair)}</strong><small>${esc(m.name)}</small></span><span class="result-meta"><span>${esc(m.venue)}</span><small>${esc(m.typeLabel)}</small></span></button>`,
        )
        .join("")
    : '<div class="empty-state">No supported usable markets match this search.</div>';
  document.querySelectorAll("[data-market]").forEach((b) =>
    b.addEventListener("click", () => {
      const m = data.markets.find((x) => x.id === b.dataset.market);
      if (m) selectMarket(m);
    }),
  );
}

async function selectMarket(next) {
  market = next;
  auxiliary.depth = null;
  for (const controller of tradeControllers.values()) controller.abort();
  tradeControllers.clear();
  auxiliary.tradeStudies.clear();
  $("#searchPopover").classList.add("hidden");
  $("#searchLabel").textContent = next.pair;
  $("#pairLabel").textContent = next.pair;
  $("#venueLabel").textContent =
    `${next.venue.toUpperCase()} · ${next.typeLabel.toUpperCase()}`;
  $("#dataMeta").textContent = `UTC candle boundaries · ${next.volumeUnit}`;
  showLoading(true, `Loading ${next.venue} ${next.pair} ${interval} candles`);
  notice("");
  state("Loading", "pending");
  try {
    candles = await data.loadInitial(next, interval, 1000);
    if (market !== next) return;
    if (!candles.length)
      throw new Error("The source returned no candles for this market.");
    if (active.some((a) => a.id === "orderbook_depth"))
      try {
        auxiliary.depth = await data.depth(next);
      } catch (e) {
        toast(e.message);
      }
    chart.setData(candles, false);
    recalculate();
    loadActiveTradeStudies(true);
    syncDepthTimer();
    updateCandleState();
    data.stream(
      next,
      interval,
      onLive,
      (s) =>
        state(
          s === "live"
            ? "Live"
            : s === "error"
              ? "Stream error"
              : s === "connecting"
                ? "Connecting"
                : "Reconnecting",
          s === "live" ? "live" : s === "error" ? "error" : "pending",
        ),
      onTrade,
      ({ latency }) => {
        lastRealtimeAt = Date.now();
        state(`Live · ${latency}ms`, "live");
      },
    );
    showLoading(false);
  } catch (e) {
    if (e.name === "AbortError") return;
    showLoading(false);
    state("Source error", "error");
    notice(`${e.message} No candle values were invented or substituted.`);
  }
}

function onLive(c) {
  const last = candles.at(-1);
  if (!last || c.time > last.time) candles.push(c);
  else if (c.time === last.time) candles[candles.length - 1] = c;
  else return;
  scheduleRealtimeRender();
}
function onTrade(trade) {
  const last = candles.at(-1);
  if (!last) return;
  if (trade.time >= last.time && trade.time <= last.closeTime) {
    candles[candles.length - 1] = applyAggregateTradeToCandle(last, trade);
  } else if (trade.time > last.closeTime) {
    const duration = intervalToMs(interval);
    const time = last.closeTime + 1;
    candles.push(
      applyAggregateTradeToCandle(
        {
          time,
          open: last.close,
          high: last.close,
          low: last.close,
          close: last.close,
          volume: 0,
          quoteVolume: 0,
          trades: 0,
          takerBuyBase: 0,
          closeTime: time + duration - 1,
          closed: false,
        },
        trade,
      ),
    );
  }

  let tradeStudyChanged = false;
  for (const item of active) {
    if (!TRADE_TOOL_IDS.has(item.id) || item.id === "fixed_profile") continue;
    const study = auxiliary.tradeStudies.get(item.id);
    const visibleAtLatest = chart.range().end >= candles.length - 1;
    if (
      !study?.complete ||
      trade.time < study.startTime ||
      (VISIBLE_TRADE_TOOL_IDS.has(item.id) &&
        trade.time > study.endTime &&
        !visibleAtLatest)
    )
      continue;
    study.ids ||= new Set(study.trades.map((entry) => entry.id));
    if (study.ids.has(trade.id)) continue;
    study.ids.add(trade.id);
    study.trades.push(trade);
    study.endTime = Math.max(study.endTime, trade.time);
    tradeStudyChanged = true;
  }
  scheduleRealtimeRender();
  if (tradeStudyChanged) scheduleTradeRender();
}

function scheduleRealtimeRender() {
  if (realtimeFrame) return;
  realtimeFrame = requestAnimationFrame(() => {
    realtimeFrame = null;
    chart.setData(candles, true);
    recalculate(false, false);
    updateCandleState();
  });
}

function scheduleTradeRender() {
  if (tradeRenderTimer) return;
  tradeRenderTimer = setTimeout(() => {
    tradeRenderTimer = null;
    recalculate(false, true);
  }, 300);
}
function updateCandleState() {
  const c = candles.at(-1);
  $("#candleState").textContent = c
    ? `${c.closed ? "Latest closed" : "Forming candle"} · ${new Date(c.time).toISOString().replace(".000Z", "Z")} · updated ${new Date(c.eventTime || Date.now()).toISOString().slice(11, 23)} UTC · ${candles.length} loaded`
    : "No candles";
}
async function loadOlder() {
  if (loadingOlder || !market || !candles.length) return;
  loadingOlder = true;
  state("Loading history", "pending");
  try {
    const before = candles[0].time,
      older = await data.loadOlder(market, interval, before, 700);
    const fresh = older.filter((c) => c.time < before);
    if (fresh.length) {
      const oldRight = chart.right;
      candles = [...fresh, ...candles];
      chart.setData(candles, true);
      chart.right = oldRight + fresh.length;
      recalculate();
      scheduleVisibleTradeReload();
      toast(`Loaded ${fresh.length} older candles`);
    } else toast("No more history returned by this source");
    state("Live", "live");
  } catch (e) {
    state("History error", "error");
    toast(e.message);
  } finally {
    loadingOlder = false;
  }
}

async function initMarkets() {
  state("Market directory", "pending");
  try {
    await data.loadMarkets();
  } catch (e) {
    data.markets = fallbackMarkets();
    notice(
      `Market directory unavailable (${e.message}). Showing a limited exact-symbol fallback list; candles still come directly from Binance.`,
    );
  }
  renderSearch();
  const saved = loadSaved();
  const chosen =
    data.markets.find((m) => m.id === saved?.marketId) ||
    data.markets.find((m) => m.id === "binance:spot:BTCUSDT") ||
    data.markets[0];
  if (
    saved?.interval &&
    [...$("#timeframe").options].some((o) => o.value === saved.interval)
  ) {
    interval = saved.interval;
    $("#timeframe").value = interval;
  }
  if (saved?.active)
    active = saved.active
      .filter((a) => TOOLS.get(a.id)?.available)
      .map((a) => ({ ...a, result: null }));
  if (chosen) selectMarket(chosen);
  else {
    showLoading(false);
    notice("No supported markets are available from the selected free source.");
    state("Unavailable", "error");
  }
}
function fallbackMarkets() {
  const bases = ["BTC", "ETH", "BNB", "SOL", "XRP", "ADA", "DOGE", "LINK"];
  return bases.flatMap((base) =>
    ["spot", "perpetual"].map((type) => ({
      id: `binance:${type}:${base}USDT`,
      symbol: `${base}USDT`,
      base,
      quote: "USDT",
      pair: `${base}/USDT`,
      name: {
        BTC: "Bitcoin",
        ETH: "Ethereum",
        BNB: "BNB",
        SOL: "Solana",
        XRP: "XRP",
        ADA: "Cardano",
        DOGE: "Dogecoin",
        LINK: "Chainlink",
      }[base],
      venue: type === "spot" ? "Binance" : "Binance Futures",
      type,
      typeLabel: type === "spot" ? "Spot" : "USDT-M Perpetual",
      status: "TRADING",
      volumeUnit: `${base} base volume`,
      tickSize: { BTC: 0.01, ETH: 0.01, BNB: 0.01 }[base] || 0.0001,
    })),
  );
}

function saveLayout(show = true) {
  if (!market) return;
  localStorage.setItem(
    "alfa-chart-layout",
    JSON.stringify({
      marketId: market.id,
      interval,
      chartType: $("#chartType").value,
      active: active.map(({ id, settings, visible }) => ({
        id,
        settings,
        visible,
      })),
    }),
  );
  if (show) toast("Chart layout saved in this browser");
}
function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem("alfa-chart-layout"));
  } catch {
    return null;
  }
}
function restoreDefault() {
  localStorage.removeItem("alfa-chart-layout");
  active = [];
  for (const controller of tradeControllers.values()) controller.abort();
  tradeControllers.clear();
  auxiliary.tradeStudies.clear();
  syncDepthTimer();
  interval = "4h";
  $("#timeframe").value = interval;
  $("#chartType").value = "candles";
  chart.setType("candles");
  const m =
    data.markets.find((x) => x.id === "binance:spot:BTCUSDT") ||
    data.markets[0];
  renderActive();
  if (m) selectMarket(m);
  toast("Default layout restored");
}

$("#searchButton").addEventListener("click", () => {
  $("#searchPopover").classList.toggle("hidden");
  if (!$("#searchPopover").classList.contains("hidden")) {
    $("#searchInput").focus();
    renderSearch();
  }
});
$("#searchInput").addEventListener("input", renderSearch);
document.querySelectorAll("[data-market-filter]").forEach((b) =>
  b.addEventListener("click", () => {
    filter = b.dataset.marketFilter;
    document
      .querySelectorAll("[data-market-filter]")
      .forEach((x) => x.classList.toggle("active", x === b));
    renderSearch();
  }),
);
$("#toolsButton").addEventListener("click", () => {
  const tray = $("#toolsTray");
  tray.classList.toggle("hidden");
  $("#toolsButton").setAttribute(
    "aria-expanded",
    String(!tray.classList.contains("hidden")),
  );
});
$("#trayClose").addEventListener("click", () => {
  $("#toolsTray").classList.add("hidden");
  $("#toolsButton").setAttribute("aria-expanded", "false");
});
$("#toolSearch").addEventListener("input", (e) => renderGroups(e.target.value));
$("#timeframe").addEventListener("change", (e) => {
  interval = e.target.value;
  if (market) selectMarket(market);
});
$("#chartType").addEventListener("change", (e) =>
  chart.setType(e.target.value),
);
$("#fitButton").addEventListener("click", () => {
  chart.fit();
  scheduleVisibleTradeReload();
});
$("#brandButton").addEventListener("click", () => {
  chart.fit();
  scheduleVisibleTradeReload();
});
$("#latestButton").addEventListener("click", () => {
  chart.latest();
  scheduleVisibleTradeReload();
});
$("#clearAll").addEventListener("click", () => {
  active = [];
  for (const controller of tradeControllers.values()) controller.abort();
  tradeControllers.clear();
  auxiliary.tradeStudies.clear();
  syncDepthTimer();
  recalculate();
});
$("#saveLayout").addEventListener("click", () => saveLayout(true));
$("#restoreLayout").addEventListener("click", restoreDefault);
$("#fullscreenButton").addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) await $("#app").requestFullscreen();
    else await document.exitFullscreen();
  } catch {
    toast("Full-screen mode is not permitted by this browser");
  }
});
$("#jumpButton").addEventListener("click", () => {
  $("#jumpDate").value = new Date(
    candles[Math.max(0, Math.floor(chart.right - chart.visible / 2))]?.time ||
      Date.now(),
  )
    .toISOString()
    .slice(0, 16);
  $("#dateDialog").showModal();
});
$("#jumpApply").addEventListener("click", (e) => {
  e.preventDefault();
  const t = Date.parse($("#jumpDate").value + "Z");
  if (Number.isFinite(t)) {
    chart.jumpTo(t);
    scheduleVisibleTradeReload();
    $("#dateDialog").close();
  } else toast("Enter a valid UTC date");
});
$("#asOfButton").addEventListener("click", () => {
  asOf = !asOf;
  if (asOf) {
    const visible = chart.range();
    const hoveredIsVisible =
      hoverIndex != null &&
      hoverIndex >= visible.start &&
      hoverIndex < visible.end;
    const idx = hoveredIsVisible
      ? hoverIndex
      : Math.max(0, Math.floor((visible.start + visible.end - 1) / 2));
    chart.setAsOf(idx);
    $("#asOfButton").textContent =
      `As-of: ${new Date(candles[idx].time).toISOString().slice(0, 16).replace("T", " ")}`;
    toast(
      "Chart now hides all candles and confirmed signals that were not known at this candle",
    );
  } else {
    chart.setAsOf(null);
    chart.latest();
    scheduleVisibleTradeReload();
    $("#asOfButton").textContent = "As-of: off";
  }
});
document.addEventListener("keydown", (e) => {
  if (
    e.key === "/" &&
    !["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName)
  ) {
    e.preventDefault();
    $("#searchPopover").classList.remove("hidden");
    $("#searchInput").focus();
  }
  if (e.key === "Escape") {
    $("#searchPopover").classList.add("hidden");
    $("#toolsTray").classList.add("hidden");
  }
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".search-wrap"))
    $("#searchPopover").classList.add("hidden");
});

$("#chartCanvas").addEventListener("wheel", scheduleVisibleTradeReload, {
  passive: true,
});
$("#chartCanvas").addEventListener("pointerup", scheduleVisibleTradeReload);
setInterval(() => {
  if (lastRealtimeAt && Date.now() - lastRealtimeAt > 10000)
    state("Live feed stale", "error");
}, 3000);

const saved = loadSaved();
if (saved?.chartType) {
  $("#chartType").value = saved.chartType;
  chart.setType(saved.chartType);
}
renderGroups();
renderActive();
initMarkets();
