import axios from "axios";
import {
  createCanvas,
  registerFont,
  type Canvas,
  type CanvasRenderingContext2D,
} from "canvas";
import { existsSync } from "fs";
import { join } from "path";
import { logger } from "../utils/logger";

// ─── Fonts (registered once, shared with statCardGenerator) ───────────────

let fontsRegistered = false;
function ensureFonts(): void {
  if (fontsRegistered) return;
  try {
    const fontsDir = join(process.cwd(), "public/inter/static");
    const regular = join(fontsDir, "Inter_24pt-Regular.ttf");
    const semibold = join(fontsDir, "Inter_24pt-SemiBold.ttf");
    const bold = join(fontsDir, "Inter_24pt-Bold.ttf");
    if (existsSync(regular)) registerFont(regular, { family: "Inter", weight: "400" });
    if (existsSync(semibold)) registerFont(semibold, { family: "Inter", weight: "600" });
    if (existsSync(bold)) registerFont(bold, { family: "Inter", weight: "700" });
    fontsRegistered = true;
  } catch (err) {
    logger.warn(`[chart] font registration failed (will use canvas fallback): ${err}`);
    fontsRegistered = true;
  }
}

// ─── Theme ─────────────────────────────────────────────────────────────────

const THEME = {
  bg: "#0E1117",
  panelBg: "#11161D",
  grid: "rgba(255,255,255,0.06)",
  axisText: "#7a8493",
  primaryText: "#e6e6e6",
  secondaryText: "#a3a8b3",
  up: "#22c55e",
  down: "#ef4444",
  upFill: "rgba(34,197,94,0.7)",
  downFill: "rgba(239,68,68,0.7)",
  ma20: "#06b6d4",
  ma50: "#f59e0b",
  currentPriceLine: "rgba(255,255,255,0.55)",
  surgeMarker: "rgba(245,158,11,0.85)",
  watermark: "rgba(255,255,255,0.12)",
} as const;

// ─── Public types ──────────────────────────────────────────────────────────

export interface OhlcvCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface ChartOptions {
  /** Optional human-readable token name shown next to the ticker. */
  assetName?: string;
  /** The detected surge/move %. Adds a colored chip in the title and a marker. */
  surgePct?: number;
  /** Market cap in USD. Adds a chip to the title. */
  marketCapUsd?: number;
  /** Bottom-right watermark, e.g. "@InsightCoinAI". */
  watermark?: string;
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Generate a production-quality OHLCV candlestick chart for a ticker.
 *
 * Returns `null` when the token isn't tradable on Binance USDT (low-cap memes,
 * etc.) — the caller should post without an image rather than skip the tweet.
 * Throws only on truly unexpected errors (network failure with no fallback).
 */
export async function generateChartImage(
  ticker: string,
  timeFrameMinutes: number,
  options: ChartOptions = {}
): Promise<Buffer | null> {
  ensureFonts();

  const symbol = formatTickerToBinanceSymbol(ticker);
  const { interval, dataPoints } = pickInterval(timeFrameMinutes);
  logger.info(
    `[chart] ${ticker} (${symbol}) tf=${timeFrameMinutes}m → ${interval} × ${dataPoints}`
  );

  const candles = await fetchKlines(symbol, interval, dataPoints);
  if (candles === null) {
    logger.info(`[chart] ${ticker}: no Binance pair available — returning null`);
    return null;
  }
  if (candles.length < 5) {
    logger.warn(`[chart] ${ticker}: too few candles (${candles.length}) — returning null`);
    return null;
  }

  const renderer = new ChartRenderer(1600, 900);
  return renderer.render({
    ticker: ticker.toUpperCase(),
    interval,
    candles,
    options,
  });
}

// ─── Binance integration ───────────────────────────────────────────────────

function formatTickerToBinanceSymbol(ticker: string): string {
  const c = ticker.toUpperCase().trim().replace(/\s+/g, "");
  if (c.endsWith("USDT") || c.endsWith("BUSD") || c.endsWith("USDC")) return c;
  return `${c}USDT`;
}

function pickInterval(timeFrameMinutes: number): {
  interval: string;
  dataPoints: number;
} {
  // Goal: ~60–100 visible candles. Trader-readable, not so dense the wicks blur.
  if (timeFrameMinutes <= 15) return { interval: "1m", dataPoints: 90 };
  if (timeFrameMinutes <= 60) return { interval: "5m", dataPoints: 96 };
  if (timeFrameMinutes <= 360) return { interval: "15m", dataPoints: 96 };
  if (timeFrameMinutes <= 1440) return { interval: "1h", dataPoints: 96 };
  if (timeFrameMinutes <= 10080) return { interval: "4h", dataPoints: 90 };
  return { interval: "1d", dataPoints: 90 };
}

async function fetchKlines(
  symbol: string,
  interval: string,
  limit: number
): Promise<OhlcvCandle[] | null> {
  try {
    const resp = await axios.get("https://api.binance.com/api/v3/uiKlines", {
      params: { symbol, interval, limit: Math.min(limit, 1000) },
      timeout: 10_000,
    });
    if (!Array.isArray(resp.data)) {
      throw new Error("Binance returned non-array body");
    }
    const out: OhlcvCandle[] = [];
    for (const c of resp.data as unknown[]) {
      if (!Array.isArray(c) || c.length < 6) continue;
      const t = Number(c[0]);
      const o = Number.parseFloat(String(c[1]));
      const h = Number.parseFloat(String(c[2]));
      const l = Number.parseFloat(String(c[3]));
      const cl = Number.parseFloat(String(c[4]));
      const v = Number.parseFloat(String(c[5]));
      if (![t, o, h, l, cl, v].every((n) => Number.isFinite(n))) continue;
      out.push({ t, o, h, l, c: cl, v });
    }
    return out;
  } catch (err) {
    if (axios.isAxiosError(err) && (err.response?.status === 400 || err.response?.status === 404)) {
      return null; // No such symbol — caller falls through gracefully
    }
    logger.error(`[chart] Binance fetch failed for ${symbol}:`, err);
    throw err;
  }
}

// ─── Pure helpers ──────────────────────────────────────────────────────────

function computeSMA(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i]!;
  out[period - 1] = sum / period;
  for (let i = period; i < values.length; i++) {
    sum += values[i]! - values[i - period]!;
    out[i] = sum / period;
  }
  return out;
}

/** Pick ~targetCount round-number levels that span [min, max]. */
function niceTicks(min: number, max: number, targetCount = 6): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [min, max];
  const range = max - min;
  const rawStep = range / targetCount;
  const pow = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / pow;
  const niceNorm = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
  const step = niceNorm * pow;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step / 2; v += step) ticks.push(v);
  return ticks;
}

function formatPrice(p: number): string {
  if (!Number.isFinite(p)) return "—";
  if (p >= 1000) return p.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (p >= 1) return p.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  if (p >= 0.01) return p.toFixed(5).replace(/0+$/, "").replace(/\.$/, "");
  // Sub-cent: count leading zeros after decimal, show 3 significant digits
  const str = p.toFixed(12);
  const match = str.match(/^0\.(0*)(\d+)/);
  if (!match) return p.toString();
  const zeros = match[1]!.length;
  const sig = match[2]!.slice(0, 4);
  return `0.${"0".repeat(zeros)}${sig}`;
}

function formatVolumeShort(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  if (abs >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(v / 1e3).toFixed(2)}K`;
  return `$${v.toFixed(0)}`;
}

function formatTimestamp(ms: number, interval: string): string {
  const d = new Date(ms);
  const intraday =
    interval === "1m" || interval === "5m" || interval === "15m" || interval === "1h";
  if (intraday) {
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mi = String(d.getUTCMinutes()).padStart(2, "0");
    return `${mm}/${dd} ${hh}:${mi}`;
  }
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

// ─── Renderer ──────────────────────────────────────────────────────────────

class ChartRenderer {
  private readonly canvas: Canvas;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly width: number;
  private readonly height: number;

  private readonly padL = 60;
  private readonly padR = 110; // wider for right-side price labels
  private readonly padT = 90;
  private readonly padB = 60;
  private readonly titleH = 60;
  private readonly volumeRatio = 0.22; // bottom 22% of inner area is volume

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.canvas = createCanvas(width, height);
    this.ctx = this.canvas.getContext("2d");
  }

  render(args: {
    ticker: string;
    interval: string;
    candles: OhlcvCandle[];
    options: ChartOptions;
  }): Buffer {
    const { ticker, interval, candles, options } = args;
    this.drawBackground();
    this.drawTitle(ticker, interval, candles, options);

    // Layout the price + volume sub-areas
    const innerY = this.padT + this.titleH;
    const innerH = this.height - innerY - this.padB;
    const volH = Math.round(innerH * this.volumeRatio);
    const gap = 14;
    const priceH = innerH - volH - gap;
    const priceTop = innerY;
    const priceBot = innerY + priceH;
    const volTop = priceBot + gap;
    const volBot = volTop + volH;
    const left = this.padL;
    const right = this.width - this.padR;

    // Price scale
    const highs = candles.map((c) => c.h);
    const lows = candles.map((c) => c.l);
    const closes = candles.map((c) => c.c);
    const priceMin = Math.min(...lows);
    const priceMax = Math.max(...highs);
    const padding = (priceMax - priceMin) * 0.08 || priceMax * 0.05 || 1;
    const yMin = priceMin - padding;
    const yMax = priceMax + padding;

    const xForIndex = (i: number): number => {
      if (candles.length === 1) return (left + right) / 2;
      return left + (i / (candles.length - 1)) * (right - left);
    };
    const yForPrice = (p: number): number =>
      priceBot - ((p - yMin) / (yMax - yMin)) * (priceBot - priceTop);

    // Grids + axis labels
    this.drawPriceGridAndAxis(left, right, priceTop, priceBot, yMin, yMax);
    this.drawTimeAxis(candles, interval, xForIndex, volBot);

    // MAs (only when enough data)
    const ma20 = computeSMA(closes, 20);
    const ma50 = computeSMA(closes, 50);
    this.drawMaLine(ma50, xForIndex, yForPrice, THEME.ma50, 2);
    this.drawMaLine(ma20, xForIndex, yForPrice, THEME.ma20, 2);

    // Candles
    this.drawCandles(candles, xForIndex, yForPrice, left, right);

    // Volume bars
    const volMax = Math.max(...candles.map((c) => c.v));
    this.drawVolumeBars(candles, xForIndex, left, right, volTop, volBot, volMax);

    // Current price marker (last close)
    const lastCandle = candles[candles.length - 1]!;
    this.drawCurrentPriceLine(left, right, yForPrice(lastCandle.c), lastCandle.c, lastCandle.c >= candles[0]!.c);

    // Surge marker (vertical line on the last candle) if a surge pct was provided
    if (options.surgePct !== undefined && Number.isFinite(options.surgePct)) {
      this.drawSurgeMarker(
        xForIndex(candles.length - 1),
        priceTop,
        priceBot,
        options.surgePct
      );
    }

    // Legend strip (MA labels)
    if (candles.length >= 20) {
      this.drawLegend(left, priceTop - 8);
    }

    // Footer: time range + watermark
    this.drawFooter(candles, options.watermark);

    return this.canvas.toBuffer("image/png");
  }

  // — drawing primitives —

  private drawBackground(): void {
    this.ctx.fillStyle = THEME.bg;
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  private drawTitle(
    ticker: string,
    interval: string,
    candles: OhlcvCandle[],
    options: ChartOptions
  ): void {
    const x = this.padL;
    const y = this.padT;

    // Big ticker
    this.ctx.fillStyle = THEME.primaryText;
    this.ctx.font = "700 44px Inter, sans-serif";
    this.ctx.textAlign = "left";
    this.ctx.textBaseline = "alphabetic";
    const tickerText = `$${ticker}`;
    this.ctx.fillText(tickerText, x, y);
    const tickerW = this.ctx.measureText(tickerText).width;

    // Subtitle row chips
    let cx = x + tickerW + 22;
    this.ctx.font = "600 22px Inter, sans-serif";
    this.ctx.fillStyle = THEME.secondaryText;
    this.ctx.fillText(`• ${interval.toUpperCase()}`, cx, y - 6);
    cx += this.ctx.measureText(`• ${interval.toUpperCase()}`).width + 18;

    if (options.surgePct !== undefined && Number.isFinite(options.surgePct)) {
      const positive = options.surgePct >= 0;
      const chipColor = positive ? THEME.up : THEME.down;
      const chipText = `${positive ? "+" : ""}${options.surgePct.toFixed(2)}%`;
      this.ctx.fillStyle = chipColor;
      this.ctx.font = "700 24px Inter, sans-serif";
      this.ctx.fillText(chipText, cx, y - 6);
      cx += this.ctx.measureText(chipText).width + 18;
    }

    if (
      options.marketCapUsd !== undefined &&
      Number.isFinite(options.marketCapUsd) &&
      options.marketCapUsd > 0
    ) {
      this.ctx.fillStyle = THEME.secondaryText;
      this.ctx.font = "600 22px Inter, sans-serif";
      this.ctx.fillText(`• ${formatVolumeShort(options.marketCapUsd)} MCap`, cx, y - 6);
    }

    // Last-close summary, right-aligned at top
    const last = candles[candles.length - 1]!;
    const txt = formatPrice(last.c);
    this.ctx.textAlign = "right";
    this.ctx.font = "700 32px Inter, sans-serif";
    this.ctx.fillStyle = THEME.primaryText;
    this.ctx.fillText(txt, this.width - this.padR, y);
  }

  private drawPriceGridAndAxis(
    left: number,
    right: number,
    top: number,
    bot: number,
    yMin: number,
    yMax: number
  ): void {
    const ticks = niceTicks(yMin, yMax, 6);
    this.ctx.font = "500 14px Inter, sans-serif";
    this.ctx.textAlign = "left";
    this.ctx.textBaseline = "middle";

    for (const t of ticks) {
      const y = bot - ((t - yMin) / (yMax - yMin)) * (bot - top);
      if (y < top - 2 || y > bot + 2) continue;
      this.ctx.strokeStyle = THEME.grid;
      this.ctx.lineWidth = 1;
      this.ctx.beginPath();
      this.ctx.moveTo(left, y);
      this.ctx.lineTo(right, y);
      this.ctx.stroke();
      this.ctx.fillStyle = THEME.axisText;
      this.ctx.fillText(formatPrice(t), right + 8, y);
    }
  }

  private drawTimeAxis(
    candles: OhlcvCandle[],
    interval: string,
    xForIndex: (i: number) => number,
    bottomY: number
  ): void {
    const numLabels = 6;
    this.ctx.font = "500 13px Inter, sans-serif";
    this.ctx.fillStyle = THEME.axisText;
    this.ctx.textAlign = "center";
    this.ctx.textBaseline = "top";
    for (let i = 0; i < numLabels; i++) {
      const idx = Math.round((i / (numLabels - 1)) * (candles.length - 1));
      const x = xForIndex(idx);
      const label = formatTimestamp(candles[idx]!.t, interval);
      this.ctx.fillText(label, x, bottomY + 12);
    }
  }

  private drawCandles(
    candles: OhlcvCandle[],
    xForIndex: (i: number) => number,
    yForPrice: (p: number) => number,
    left: number,
    right: number
  ): void {
    const slot = (right - left) / Math.max(candles.length, 1);
    const bodyW = Math.max(2, Math.floor(slot * 0.62));
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i]!;
      const x = xForIndex(i);
      const yO = yForPrice(c.o);
      const yC = yForPrice(c.c);
      const yH = yForPrice(c.h);
      const yL = yForPrice(c.l);
      const up = c.c >= c.o;
      const fill = up ? THEME.upFill : THEME.downFill;
      const stroke = up ? THEME.up : THEME.down;

      // Wick
      this.ctx.strokeStyle = stroke;
      this.ctx.lineWidth = 1;
      this.ctx.beginPath();
      this.ctx.moveTo(x, yH);
      this.ctx.lineTo(x, yL);
      this.ctx.stroke();

      // Body
      const bodyTop = Math.min(yO, yC);
      const bodyH = Math.max(1, Math.abs(yO - yC));
      this.ctx.fillStyle = fill;
      this.ctx.fillRect(x - bodyW / 2, bodyTop, bodyW, bodyH);
      this.ctx.strokeStyle = stroke;
      this.ctx.lineWidth = 1;
      this.ctx.strokeRect(x - bodyW / 2 + 0.5, bodyTop + 0.5, bodyW - 1, bodyH - 1);
    }
  }

  private drawMaLine(
    ma: Array<number | null>,
    xForIndex: (i: number) => number,
    yForPrice: (p: number) => number,
    color: string,
    width: number
  ): void {
    if (!ma.some((v) => v !== null)) return;
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = width;
    this.ctx.lineCap = "round";
    this.ctx.lineJoin = "round";
    this.ctx.beginPath();
    let started = false;
    for (let i = 0; i < ma.length; i++) {
      const v = ma[i];
      if (v == null || !Number.isFinite(v)) {
        started = false;
        continue;
      }
      const x = xForIndex(i);
      const y = yForPrice(v);
      if (!started) {
        this.ctx.moveTo(x, y);
        started = true;
      } else {
        this.ctx.lineTo(x, y);
      }
    }
    this.ctx.stroke();
  }

  private drawVolumeBars(
    candles: OhlcvCandle[],
    xForIndex: (i: number) => number,
    left: number,
    right: number,
    top: number,
    bot: number,
    volMax: number
  ): void {
    const slot = (right - left) / Math.max(candles.length, 1);
    const w = Math.max(2, Math.floor(slot * 0.62));
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i]!;
      if (!Number.isFinite(c.v) || c.v <= 0 || volMax <= 0) continue;
      const h = ((c.v / volMax) * (bot - top)) | 0;
      const up = c.c >= c.o;
      this.ctx.fillStyle = up ? THEME.upFill : THEME.downFill;
      const x = xForIndex(i);
      this.ctx.fillRect(x - w / 2, bot - h, w, h);
    }

    // Volume axis label
    this.ctx.fillStyle = THEME.axisText;
    this.ctx.font = "600 12px Inter, sans-serif";
    this.ctx.textAlign = "left";
    this.ctx.textBaseline = "top";
    this.ctx.fillText("VOL", left, top + 4);
    this.ctx.textAlign = "left";
    this.ctx.fillText(formatVolumeShort(volMax), right + 8, top - 2);
  }

  private drawCurrentPriceLine(
    left: number,
    right: number,
    y: number,
    price: number,
    isUpFromStart: boolean
  ): void {
    this.ctx.save();
    this.ctx.strokeStyle = THEME.currentPriceLine;
    this.ctx.lineWidth = 1;
    this.ctx.setLineDash([6, 5]);
    this.ctx.beginPath();
    this.ctx.moveTo(left, y);
    this.ctx.lineTo(right, y);
    this.ctx.stroke();
    this.ctx.restore();

    // Price label box on the right
    const label = formatPrice(price);
    this.ctx.font = "700 14px Inter, sans-serif";
    const tw = this.ctx.measureText(label).width;
    const padX = 8;
    const padY = 4;
    const boxW = tw + padX * 2;
    const boxH = 22;
    const bx = right + 6;
    const by = y - boxH / 2;
    this.ctx.fillStyle = isUpFromStart ? THEME.up : THEME.down;
    this.ctx.fillRect(bx, by, boxW, boxH);
    this.ctx.fillStyle = "#0E1117";
    this.ctx.textAlign = "left";
    this.ctx.textBaseline = "middle";
    this.ctx.fillText(label, bx + padX, by + boxH / 2 + 1);
    void padY;
  }

  private drawSurgeMarker(
    x: number,
    top: number,
    bot: number,
    surgePct: number
  ): void {
    this.ctx.save();
    this.ctx.strokeStyle = THEME.surgeMarker;
    this.ctx.lineWidth = 2;
    this.ctx.setLineDash([4, 4]);
    this.ctx.beginPath();
    this.ctx.moveTo(x, top);
    this.ctx.lineTo(x, bot);
    this.ctx.stroke();
    this.ctx.restore();

    // Small chip near the top of the marker
    const label = `${surgePct >= 0 ? "+" : ""}${surgePct.toFixed(2)}%`;
    this.ctx.font = "700 14px Inter, sans-serif";
    const tw = this.ctx.measureText(label).width;
    const padX = 8;
    const boxW = tw + padX * 2;
    const boxH = 22;
    this.ctx.fillStyle = THEME.surgeMarker;
    this.ctx.fillRect(x - boxW / 2, top + 4, boxW, boxH);
    this.ctx.fillStyle = "#0E1117";
    this.ctx.textAlign = "center";
    this.ctx.textBaseline = "middle";
    this.ctx.fillText(label, x, top + 4 + boxH / 2 + 1);
  }

  private drawLegend(left: number, y: number): void {
    this.ctx.font = "600 12px Inter, sans-serif";
    this.ctx.textAlign = "left";
    this.ctx.textBaseline = "alphabetic";
    let x = left;
    const drawDot = (color: string, label: string) => {
      this.ctx.fillStyle = color;
      this.ctx.beginPath();
      this.ctx.arc(x + 5, y - 4, 4, 0, Math.PI * 2);
      this.ctx.fill();
      this.ctx.fillStyle = THEME.secondaryText;
      this.ctx.fillText(label, x + 14, y);
      x += this.ctx.measureText(label).width + 30;
    };
    drawDot(THEME.ma20, "MA20");
    drawDot(THEME.ma50, "MA50");
  }

  private drawFooter(candles: OhlcvCandle[], watermark?: string): void {
    const first = candles[0]!;
    const last = candles[candles.length - 1]!;
    const start = new Date(first.t).toISOString().replace("T", " ").slice(0, 16) + " UTC";
    const end = new Date(last.t).toISOString().replace("T", " ").slice(0, 16) + " UTC";

    this.ctx.font = "500 12px Inter, sans-serif";
    this.ctx.fillStyle = THEME.axisText;
    this.ctx.textAlign = "left";
    this.ctx.textBaseline = "bottom";
    this.ctx.fillText(
      `${start}  →  ${end}  •  Binance UI klines`,
      this.padL,
      this.height - 18
    );

    if (watermark) {
      this.ctx.textAlign = "right";
      this.ctx.fillStyle = THEME.watermark;
      this.ctx.font = "700 18px Inter, sans-serif";
      this.ctx.fillText(watermark, this.width - this.padR, this.height - 18);
    }
  }
}

// ─── Test harness (kept for backwards compatibility) ───────────────────────

export async function testChartGeneration(): Promise<void> {
  const tests = [
    { ticker: "BTC", timeFrame: 60 },
    { ticker: "ETH", timeFrame: 360 },
    { ticker: "SOL", timeFrame: 1440 },
  ];
  for (const t of tests) {
    const buf = await generateChartImage(t.ticker, t.timeFrame, {
      surgePct: 3.42,
      marketCapUsd: 1_200_000_000_000,
      watermark: "@InsightCoinAI",
    });
    if (buf) {
      const out = `/tmp/chart_${t.ticker}_${t.timeFrame}m.png`;
      const { writeFileSync } = await import("fs");
      writeFileSync(out, buf);
      console.log(`OK ${t.ticker} → ${out} (${buf.length} bytes)`);
    } else {
      console.log(`SKIP ${t.ticker}: no Binance pair`);
    }
  }
}
