const finite = (v) => Number.isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (v, d = 2) =>
  !finite(v)
    ? "—"
    : Math.abs(v) >= 1e6
      ? (v / 1e6).toFixed(2) + "M"
      : Math.abs(v) >= 1e3
        ? (v / 1e3).toFixed(2) + "K"
        : v.toLocaleString(undefined, { maximumFractionDigits: d });

export class AlfaChart {
  constructor(canvas, { onHover, onRangeNeed } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onHover = onHover;
    this.onRangeNeed = onRangeNeed;
    this.candles = [];
    this.studies = [];
    this.type = "candles";
    this.right = 0;
    this.visible = 140;
    this.cross = null;
    this.asOf = null;
    this.drag = null;
    this.priceScale = 1;
    this.paneHeights = new Map();
    this.bind();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement);
    this.resize();
  }
  bind() {
    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect(),
          ratio = (e.clientX - rect.left) / (rect.width - 72);
        const old = this.visible;
        this.visible = clamp(
          this.visible * Math.exp(e.deltaY * 0.0014),
          25,
          Math.max(40, this.candles.length),
        );
        const anchor = this.right - old * (1 - ratio);
        this.right = anchor + this.visible * (1 - ratio);
        this.clampRange();
        this.draw();
      },
      { passive: false },
    );
    this.canvas.addEventListener("pointerdown", (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      const r = this.canvas.getBoundingClientRect(),
        localY = e.clientY - r.top,
        panes = this.panes(),
        boundary = panes.items.findIndex((p) => Math.abs(localY - p.top) <= 6);
      if (boundary >= 0) {
        const ids = panes.items.map((p) => p.study.id);
        this.drag = {
          mode: "separator",
          boundary,
          y: e.clientY,
          ids,
          heights: ids.map((id) => this.paneHeights.get(id) || 120),
        };
        return;
      }
      this.drag = {
        mode: "chart",
        x: e.clientX,
        y: e.clientY,
        right: this.right,
        priceScale: this.priceScale,
      };
    });
    this.canvas.addEventListener("pointermove", (e) => {
      const r = this.canvas.getBoundingClientRect();
      this.cross = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (this.drag?.mode === "separator") {
        const dy = e.clientY - this.drag.y,
          i = this.drag.boundary;
        if (i === 0) {
          this.paneHeights.set(
            this.drag.ids[0],
            clamp(this.drag.heights[0] - dy, 70, 260),
          );
        } else {
          const total = this.drag.heights[i - 1] + this.drag.heights[i],
            above = clamp(this.drag.heights[i - 1] + dy, 70, total - 70);
          this.paneHeights.set(this.drag.ids[i - 1], above);
          this.paneHeights.set(this.drag.ids[i], total - above);
        }
        this.canvas.style.cursor = "row-resize";
        this.draw();
        return;
      }
      if (this.drag?.mode === "chart") {
        const dx = e.clientX - this.drag.x;
        if (this.drag.x - r.left > r.width - 70) {
          this.priceScale = clamp(
            this.drag.priceScale * Math.exp((e.clientY - this.drag.y) * 0.006),
            0.25,
            4,
          );
        } else {
          this.right = this.drag.right - (dx / (r.width - 72)) * this.visible;
          this.clampRange();
          if (this.right - this.visible < 8) this.onRangeNeed?.();
        }
      } else {
        const near = this.panes().items.some(
          (p) => Math.abs(this.cross.y - p.top) <= 6,
        );
        this.canvas.style.cursor = near ? "row-resize" : "crosshair";
      }
      this.hover();
      this.draw();
    });
    this.canvas.addEventListener("pointerup", () => {
      this.drag = null;
      this.canvas.style.cursor = "crosshair";
    });
    this.canvas.addEventListener("pointerleave", () => {
      if (!this.drag) this.cross = null;
      this.draw();
    });
    this.canvas.addEventListener("dblclick", () => this.latest());
    window.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") {
        this.right -= 3;
        this.clampRange();
        this.draw();
      }
      if (e.key === "ArrowRight") {
        this.right += 3;
        this.clampRange();
        this.draw();
      }
      if (
        (e.key === "+" || e.key === "=") &&
        document.activeElement === this.canvas
      ) {
        this.visible = clamp(this.visible * 0.8, 25, this.candles.length);
        this.draw();
      }
      if (e.key === "-" && document.activeElement === this.canvas) {
        this.visible = clamp(this.visible * 1.25, 25, this.candles.length);
        this.draw();
      }
    });
  }
  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect(),
      dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(r.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(r.height * dpr));
    this.canvas.style.width = r.width + "px";
    this.canvas.style.height = r.height + "px";
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = r.width;
    this.height = r.height;
    this.draw();
  }
  setData(candles, preserve = true) {
    const wasLatest =
      this.right >= this.candles.length - 2 || !this.candles.length;
    this.candles = candles;
    if (!preserve || wasLatest) this.right = candles.length;
    this.clampRange();
    this.draw();
  }
  setStudies(studies) {
    this.studies = studies.filter((s) => s.visible !== false && s.result);
    this.draw();
  }
  setType(t) {
    this.type = t;
    this.draw();
  }
  setAsOf(index) {
    this.asOf = index;
    this.clampRange();
    this.draw();
  }
  latest() {
    this.right = this.asOf == null ? this.candles.length : this.asOf + 1;
    this.draw();
  }
  fit() {
    this.visible = clamp(
      Math.min(180, this.candles.length),
      25,
      Math.max(25, this.candles.length),
    );
    this.right = this.asOf == null ? this.candles.length : this.asOf + 1;
    this.priceScale = 1;
    this.draw();
  }
  jumpTo(time) {
    if (!this.candles.length) return;
    let idx = this.candles.findIndex((c) => c.time >= time);
    if (idx < 0) idx = this.candles.length - 1;
    this.right = idx + this.visible / 2;
    this.clampRange();
    this.draw();
    return idx;
  }
  clampRange() {
    const max = this.asOf == null ? this.candles.length : this.asOf + 1;
    this.right = clamp(
      this.right,
      Math.min(this.visible, max),
      max + this.visible * 0.15,
    );
  }
  range() {
    const end = Math.min(
      this.asOf == null ? this.candles.length : this.asOf + 1,
      Math.ceil(this.right),
    );
    return { start: Math.max(0, Math.floor(this.right - this.visible)), end };
  }
  panes() {
    const panes = this.studies.filter((s) => s.result.kind === "pane"),
      usable = this.height - 56;
    for (const s of panes)
      if (!this.paneHeights.has(s.id))
        this.paneHeights.set(
          s.id,
          clamp(usable * (0.37 / Math.max(1, panes.length)), 80, 150),
        );
    let heights = panes.map((s) => this.paneHeights.get(s.id));
    let total = heights.reduce((a, b) => a + b, 0),
      maxTotal = Math.max(70, usable - 150);
    if (total > maxTotal) {
      const scale = maxTotal / total;
      heights = heights.map((h) => Math.max(70, h * scale));
      total = heights.reduce((a, b) => a + b, 0);
    }
    let top = this.height - 25 - total;
    const items = panes.map((s, i) => {
      const item = { study: s, top, bottom: top + heights[i] };
      top = item.bottom;
      return item;
    });
    return {
      price: { top: 31, bottom: Math.max(150, this.height - 25 - total) },
      items,
    };
  }
  xFor(i, start, end) {
    return ((i - start + 0.5) / (end - start)) * (this.width - 72);
  }
  priceBounds(start, end, studies) {
    let lo = Infinity,
      hi = -Infinity;
    for (let i = start; i < end; i++) {
      const c = this.candles[i];
      if (c) {
        lo = Math.min(lo, c.low);
        hi = Math.max(hi, c.high);
      }
    }
    for (const s of studies) {
      if (s.result.kind === "overlay")
        for (const line of s.result.lines)
          for (let i = start; i < end; i++)
            if (finite(line.values[i])) {
              lo = Math.min(lo, line.values[i]);
              hi = Math.max(hi, line.values[i]);
            }
      if (s.result.kind === "levels")
        for (const session of s.result.sessions || []) {
          const visible =
            session.end >= this.candles[start]?.time &&
            session.start <= this.candles[Math.max(start, end - 1)]?.closeTime;
          if (visible)
            for (const value of Object.values(session.levels || {}))
              if (finite(value)) {
                lo = Math.min(lo, value);
                hi = Math.max(hi, value);
              }
        }
    }
    if (!finite(lo) || lo === hi) {
      lo = 0;
      hi = 1;
    }
    const mid = (lo + hi) / 2,
      span = (hi - lo) * 1.12 * this.priceScale;
    return { lo: mid - span / 2, hi: mid + span / 2 };
  }
  yFor(v, b, top, bottom) {
    return top + ((b.hi - v) / (b.hi - b.lo)) * (bottom - top);
  }
  draw() {
    if (!this.width || !this.height) return;
    const g = this.ctx;
    g.clearRect(0, 0, this.width, this.height);
    g.fillStyle = "#080b10";
    g.fillRect(0, 0, this.width, this.height);
    if (!this.candles.length) {
      g.fillStyle = "#65738a";
      g.font = "12px system-ui";
      g.fillText("Waiting for market data…", 20, 70);
      return;
    }
    const { start, end } = this.range();
    if (end <= start) return;
    const panes = this.panes(),
      priceStudies = this.studies.filter((s) => s.result.kind !== "pane"),
      b = this.priceBounds(start, end, priceStudies);
    this.grid(panes.price, b, start, end);
    this.drawCandles(start, end, panes.price, b);
    for (const s of priceStudies) this.drawStudy(s, start, end, panes.price, b);
    for (const p of panes.items) this.drawPane(p.study, start, end, p);
    this.axes(start, end, panes.price, b, panes.items);
    this.crosshair(start, end, panes.price, b);
  }
  grid(rect, b, start, end) {
    const g = this.ctx;
    g.strokeStyle = "#18212d";
    g.lineWidth = 1;
    g.font = "10px ui-monospace";
    for (let i = 0; i <= 5; i++) {
      const y = rect.top + ((rect.bottom - rect.top) * i) / 5;
      g.beginPath();
      g.moveTo(0, Math.round(y) + 0.5);
      g.lineTo(this.width - 72, Math.round(y) + 0.5);
      g.stroke();
    }
    for (let i = 0; i <= 7; i++) {
      const x = ((this.width - 72) * i) / 7;
      g.beginPath();
      g.moveTo(Math.round(x) + 0.5, rect.top);
      g.lineTo(Math.round(x) + 0.5, this.height - 25);
      g.stroke();
    }
  }
  drawCandles(start, end, rect, b) {
    const g = this.ctx,
      w = Math.max(1, ((this.width - 72) / (end - start)) * 0.68);
    if (this.type === "line") {
      g.strokeStyle = "#7e9ed9";
      g.lineWidth = 1.5;
      g.beginPath();
      let begun = false;
      for (let i = start; i < end; i++) {
        const x = this.xFor(i, start, end),
          y = this.yFor(this.candles[i].close, b, rect.top, rect.bottom);
        begun ? g.lineTo(x, y) : (g.moveTo(x, y), (begun = true));
      }
      g.stroke();
      return;
    }
    for (let i = start; i < end; i++) {
      const c = this.candles[i],
        x = this.xFor(i, start, end),
        up = c.close >= c.open,
        color = up ? "#20c997" : "#ff5c77";
      g.strokeStyle = color;
      g.fillStyle =
        c.closed === false
          ? up
            ? "rgba(32,201,151,.36)"
            : "rgba(255,92,119,.36)"
          : color;
      g.beginPath();
      g.moveTo(x, this.yFor(c.high, b, rect.top, rect.bottom));
      g.lineTo(x, this.yFor(c.low, b, rect.top, rect.bottom));
      g.stroke();
      const yo = this.yFor(c.open, b, rect.top, rect.bottom),
        yc = this.yFor(c.close, b, rect.top, rect.bottom);
      g.fillRect(
        x - w / 2,
        Math.min(yo, yc),
        w,
        Math.max(1, Math.abs(yc - yo)),
      );
      if (c.closed === false) {
        g.strokeStyle = "#dce7f7";
        g.strokeRect(
          x - w / 2,
          Math.min(yo, yc),
          w,
          Math.max(1, Math.abs(yc - yo)),
        );
      }
    }
  }
  line(values, color, start, end, rect, b, width = 1.4, colorBy) {
    const g = this.ctx;
    let prev = false;
    g.lineWidth = width;
    for (let i = start; i < end; i++) {
      const v = values[i];
      if (!finite(v)) {
        prev = false;
        continue;
      }
      const x = this.xFor(i, start, end),
        y = this.yFor(v, b, rect.top, rect.bottom);
      g.strokeStyle = colorBy
        ? colorBy[i] >= 0
          ? "#20c997"
          : "#ff5c77"
        : color;
      g.beginPath();
      if (prev) {
        g.moveTo(prev.x, prev.y);
        g.lineTo(x, y);
        g.stroke();
      }
      prev = { x, y };
    }
  }
  drawStudy(s, start, end, rect, b) {
    const r = s.result,
      g = this.ctx;
    if (r.kind === "studyStatus") {
      g.save();
      g.font = "10px system-ui";
      const width = Math.min(430, g.measureText(r.message).width + 18);
      g.fillStyle = "rgba(12,19,29,.9)";
      g.strokeStyle = "#34425a";
      g.fillRect(8, rect.top + 8, width, 28);
      g.strokeRect(8.5, rect.top + 8.5, width - 1, 27);
      g.fillStyle = "#a9b8cc";
      g.textAlign = "left";
      g.fillText(r.message, 17, rect.top + 26);
      g.restore();
      return;
    }
    if (r.kind === "volumeProfile") {
      const edge = this.width - 72;
      const maxWidth = Math.min(260, (this.width - 72) * 0.3);
      const maxVolume = Math.max(1, ...r.bins.map((bin) => bin.total));
      for (const bin of r.bins) {
        const top = this.yFor(bin.high, b, rect.top, rect.bottom);
        const bottom = this.yFor(bin.low, b, rect.top, rect.bottom);
        const height = Math.max(1, bottom - top);
        const width = (bin.total / maxVolume) * maxWidth;
        const buyWidth = bin.total ? width * (bin.buy / bin.total) : 0;
        g.fillStyle = "rgba(255,92,119,.34)";
        g.fillRect(edge - width, top, width - buyWidth, height);
        g.fillStyle = "rgba(32,201,151,.42)";
        g.fillRect(edge - buyWidth, top, buyWidth, height);
      }
      for (const [name, price] of [
        ["POC", r.poc],
        ["VAH", r.vah],
        ["VAL", r.val],
      ]) {
        const y = this.yFor(price, b, rect.top, rect.bottom);
        g.strokeStyle = name === "POC" ? "#f5b942" : "#7084a3";
        g.setLineDash(name === "POC" ? [] : [4, 3]);
        g.beginPath();
        g.moveTo(edge - maxWidth, y);
        g.lineTo(edge, y);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = name === "POC" ? "#f5b942" : "#8fa1bb";
        g.font = "9px ui-monospace";
        g.textAlign = "right";
        g.fillText(name, edge - 4, y - 2);
      }
      g.fillStyle = "#8290a4";
      g.font = "9px system-ui";
      g.textAlign = "right";
      g.fillText(
        `${r.label.toUpperCase()} · ${r.tradeCount.toLocaleString()} TRADES`,
        edge - 5,
        rect.top + 13,
      );
      return;
    }
    if (r.kind === "footprint") {
      const candleWidth = (this.width - 72) / Math.max(1, end - start);
      for (const row of r.rows) {
        if (row.index < start || row.index >= end) continue;
        const x = this.xFor(row.index, start, end);
        for (const cell of row.cells) {
          const top = this.yFor(
            cell.price + r.step,
            b,
            rect.top,
            rect.bottom,
          );
          const bottom = this.yFor(cell.price, b, rect.top, rect.bottom);
          const alpha = 0.12 + 0.58 * (cell.total / r.maxCellVolume);
          g.fillStyle =
            cell.buy >= cell.sell
              ? `rgba(32,201,151,${alpha})`
              : `rgba(255,92,119,${alpha})`;
          g.fillRect(
            x - candleWidth * 0.46,
            top,
            candleWidth * 0.92,
            Math.max(1, bottom - top),
          );
          if (candleWidth >= 46 && bottom - top >= 9) {
            g.fillStyle = "#e3ebf7";
            g.font = "8px ui-monospace";
            g.textAlign = "center";
            g.fillText(
              `${fmt(cell.sell, 3)} | ${fmt(cell.buy, 3)}`,
              x,
              top + Math.min(9, bottom - top - 1),
            );
          }
        }
      }
      g.fillStyle = "#8290a4";
      g.font = "9px system-ui";
      g.textAlign = "right";
      g.fillText(
        `FOOTPRINT · ${r.tradeCount.toLocaleString()} EXACT TRADES`,
        this.width - 77,
        rect.top + 13,
      );
      return;
    }
    if (r.kind === "overlay") {
      for (const l of r.lines)
        this.line(
          l.values,
          l.color || "#8aa7d8",
          start,
          end,
          rect,
          b,
          1.4,
          l.colorBy,
        );
      return;
    }
    if (r.kind === "depth") {
      const rows = [
          ...(r.bids || []).map((x) => [...x, "bid"]),
          ...(r.asks || []).map((x) => [...x, "ask"]),
        ].filter(([price]) => price >= b.lo && price <= b.hi),
        max = Math.max(1, ...rows.map((x) => x[1])),
        edge = this.width - 72,
        maxWidth = (this.width - 72) * 0.24;
      for (const [price, qty, side] of rows) {
        const y = this.yFor(price, b, rect.top, rect.bottom),
          w = (qty / max) * maxWidth;
        g.fillStyle =
          side === "bid" ? "rgba(32,201,151,.18)" : "rgba(255,92,119,.18)";
        g.fillRect(edge - w, y - 1, w, 2);
      }
      g.fillStyle = "#8290a4";
      g.font = "9px system-ui";
      g.textAlign = "right";
      g.fillText(
        `CURRENT DEPTH · ${new Date(r.receivedAt).toISOString().slice(11, 19)} UTC`,
        edge - 5,
        rect.top + 13,
      );
      return;
    }
    if (r.kind === "markers") {
      for (const p of r.points)
        if (
          p.index >= start &&
          p.index < end &&
          (this.asOf == null || p.detectedAt <= this.asOf)
        ) {
          const x = this.xFor(p.index, start, end),
            y = this.yFor(p.price, b, rect.top, rect.bottom);
          g.fillStyle = p.type === "high" ? "#ff8ca0" : "#4de0b2";
          g.beginPath();
          g.moveTo(x, y + (p.type === "high" ? -7 : 7));
          g.lineTo(x - 4, y + (p.type === "high" ? -2 : 2));
          g.lineTo(x + 4, y + (p.type === "high" ? -2 : 2));
          g.fill();
        }
      return;
    }
    if (r.kind === "zigzag") {
      const pts = r.points.filter(
        (p) =>
          p.index >= start - 20 &&
          p.index < end &&
          (this.asOf == null || p.detectedAt <= this.asOf),
      );
      g.strokeStyle = "#d3a4ff";
      g.lineWidth = 1.3;
      g.beginPath();
      pts.forEach((p, i) => {
        const x = this.xFor(p.index, start, end),
          y = this.yFor(p.price, b, rect.top, rect.bottom);
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      });
      g.stroke();
      return;
    }
    if (r.kind === "patterns") {
      g.font = "9px system-ui";
      for (const e of r.events)
        if (
          e.index >= start &&
          e.index < end &&
          (this.asOf == null || e.detectedAt <= this.asOf)
        ) {
          const c = this.candles[e.index],
            x = this.xFor(e.index, start, end),
            bull = ["bullish", "hammer"].includes(e.type),
            y =
              this.yFor(bull ? c.low : c.high, b, rect.top, rect.bottom) +
              (bull ? 12 : -7);
          g.fillStyle = bull ? "#52d9b0" : "#ff8ca0";
          g.textAlign = "center";
          g.fillText(e.label, x, y);
        }
      return;
    }
    if (r.kind === "divergence") {
      for (const e of r.events)
        if (
          e.to >= start &&
          e.from < end &&
          (this.asOf == null || e.detectedAt <= this.asOf)
        ) {
          g.strokeStyle = e.kind.includes("bullish") ? "#20c997" : "#ff5c77";
          g.setLineDash(e.kind.startsWith("hidden") ? [4, 3] : []);
          g.beginPath();
          g.moveTo(
            this.xFor(e.from, start, end),
            this.yFor(e.price1, b, rect.top, rect.bottom),
          );
          g.lineTo(
            this.xFor(e.to, start, end),
            this.yFor(e.price2, b, rect.top, rect.bottom),
          );
          g.stroke();
          g.setLineDash([]);
        }
      return;
    }
    if (r.kind === "levels") {
      g.font = "8px ui-monospace";
      for (const sess of r.sessions) {
        const si = this.candles.findIndex((c) => c.time >= sess.start),
          ei = this.candles.findIndex((c) => c.time > sess.end);
        if (si >= end || (ei >= 0 && ei < start)) continue;
        for (const [name, val] of Object.entries(sess.levels)) {
          const x1 = this.xFor(Math.max(start, si), start, end),
            x2 = this.xFor(Math.min(end, ei < 0 ? end : ei), start, end),
            y = this.yFor(val, b, rect.top, rect.bottom);
          g.strokeStyle =
            name === "P" || name === "POC" ? "#f5b942" : "#4d6282";
          g.beginPath();
          g.moveTo(x1, y);
          g.lineTo(x2, y);
          g.stroke();
          g.fillStyle = "#8597b2";
          g.fillText(name, x1 + 2, y - 2);
        }
      }
    }
  }
  drawPane(s, start, end, rect) {
    const g = this.ctx,
      r = s.result;
    g.fillStyle = "#090e15";
    g.fillRect(0, rect.top, this.width - 72, rect.bottom - rect.top);
    g.strokeStyle = "#273244";
    g.beginPath();
    g.moveTo(0, rect.top + 0.5);
    g.lineTo(this.width, rect.top + 0.5);
    g.stroke();
    let vals = [];
    for (const l of r.lines || [])
      vals.push(...l.values.slice(start, end).filter(finite));
    if (r.histogram) vals.push(...r.histogram.slice(start, end).filter(finite));
    if (r.volume) vals.push(...r.volume.slice(start, end).filter(finite));
    let lo = r.min ?? Math.min(...vals),
      hi = r.max ?? Math.max(...vals);
    if (r.zero) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0);
    }
    if (!finite(lo) || lo === hi) {
      lo = 0;
      hi = 1;
    }
    const pad = (hi - lo) * 0.12;
    b: {
      const b = { lo: lo - pad, hi: hi + pad };
      for (const guide of r.guides || []) {
        const y = this.yFor(guide, b, rect.top, rect.bottom);
        g.strokeStyle = "#283245";
        g.setLineDash([3, 3]);
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(this.width - 72, y);
        g.stroke();
        g.setLineDash([]);
      }
      if (r.volume) {
        const w = Math.max(1, ((this.width - 72) / (end - start)) * 0.65);
        for (let i = start; i < end; i++) {
          const v = r.volume[i],
            x = this.xFor(i, start, end),
            y = this.yFor(v, b, rect.top, rect.bottom);
          g.fillStyle =
            this.candles[i].close >= this.candles[i].open
              ? "rgba(32,201,151,.45)"
              : "rgba(255,92,119,.45)";
          g.fillRect(x - w / 2, y, w, rect.bottom - y);
        }
      }
      if (r.histogram) {
        const zero = this.yFor(0, b, rect.top, rect.bottom),
          w = Math.max(1, ((this.width - 72) / (end - start)) * 0.62);
        for (let i = start; i < end; i++) {
          const v = r.histogram[i];
          if (!finite(v)) continue;
          const x = this.xFor(i, start, end),
            y = this.yFor(v, b, rect.top, rect.bottom);
          g.fillStyle =
            v >= 0 ? "rgba(32,201,151,.55)" : "rgba(255,92,119,.55)";
          g.fillRect(x - w / 2, Math.min(y, zero), w, Math.abs(y - zero));
        }
      }
      for (const l of r.lines || [])
        this.line(l.values, l.color || "#8aa7d8", start, end, rect, b, 1.2);
      g.fillStyle = "#7f90a9";
      g.font = "9px system-ui";
      g.fillText(s.tool.name, 7, rect.top + 12);
      break b;
    }
  }
  axes(start, end, rect, b, panes) {
    const g = this.ctx;
    g.fillStyle = "#0b1017";
    g.fillRect(this.width - 72, 31, 72, this.height - 31);
    g.strokeStyle = "#253044";
    g.beginPath();
    g.moveTo(this.width - 72, 31);
    g.lineTo(this.width - 72, this.height);
    g.stroke();
    g.fillStyle = "#78869b";
    g.font = "10px ui-monospace";
    g.textAlign = "left";
    for (let i = 0; i <= 5; i++) {
      const y = rect.top + ((rect.bottom - rect.top) * i) / 5,
        val = b.hi - ((b.hi - b.lo) * i) / 5;
      g.fillText(fmt(val, Math.abs(val) < 10 ? 5 : 2), this.width - 67, y + 3);
    }
    g.textAlign = "center";
    for (let i = 0; i <= 6; i++) {
      const idx = Math.floor(start + ((end - start) * i) / 6),
        c = this.candles[Math.min(idx, this.candles.length - 1)];
      if (c) {
        const d = new Date(c.time);
        g.fillText(
          `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:00`,
          this.xFor(idx, start, end),
          this.height - 8,
        );
      }
    }
  }
  crosshair(start, end, rect, b) {
    if (!this.cross || this.cross.x > this.width - 72) return;
    const g = this.ctx,
      idx = clamp(
        Math.floor(start + (this.cross.x / (this.width - 72)) * (end - start)),
        start,
        end - 1,
      ),
      x = this.xFor(idx, start, end);
    g.strokeStyle = "#6b7890";
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(x, 31);
    g.lineTo(x, this.height - 25);
    g.moveTo(0, this.cross.y);
    g.lineTo(this.width - 72, this.cross.y);
    g.stroke();
    g.setLineDash([]);
    const c = this.candles[idx];
    if (c) {
      const val =
        b.hi -
        ((this.cross.y - rect.top) / (rect.bottom - rect.top)) * (b.hi - b.lo);
      g.fillStyle = "#35445a";
      g.fillRect(this.width - 72, this.cross.y - 9, 72, 18);
      g.fillStyle = "#fff";
      g.font = "10px ui-monospace";
      g.textAlign = "center";
      g.fillText(
        fmt(val, Math.abs(val) < 10 ? 5 : 2),
        this.width - 36,
        this.cross.y + 4,
      );
    }
  }
  hover() {
    if (!this.cross || !this.candles.length) return;
    const { start, end } = this.range(),
      idx = clamp(
        Math.floor(start + (this.cross.x / (this.width - 72)) * (end - start)),
        start,
        end - 1,
      );
    this.onHover?.(this.candles[idx], idx);
  }
}
