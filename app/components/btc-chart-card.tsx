"use client";

import { Bitcoin, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";

type RangeKey = "1d" | "7d" | "1m";

type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

type BitcoinMarket = {
  price: number;
  changePercent: number;
  candles: Candle[];
  provider: string;
  updatedAt: Date;
};

const RANGES: { key: RangeKey; label: string; changeLabel: string }[] = [
  { key: "1d", label: "1D", changeLabel: "24h change" },
  { key: "7d", label: "7D", changeLabel: "7d change" },
  { key: "1m", label: "1M", changeLabel: "30d change" },
];

const AXIS_WIDTH = 58;
const TIME_AXIS_HEIGHT = 18;
const PLOT_TOP = 10;
const UP_COLOR = "#a3ff12";
const DOWN_COLOR = "#ef5350";

export function BtcChartCard() {
  const [range, setRange] = useState<RangeKey>("1d");
  const [market, setMarket] = useState<BitcoinMarket | null>(null);
  const [error, setError] = useState("");
  const [isUpdating, setIsUpdating] = useState(true);
  const [isStale, setIsStale] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const gradientId = `btc-fill-${useId().replace(/:/g, "")}`;

  // Measure the real chart area so the SVG is drawn 1:1 (no stretched text).
  useEffect(() => {
    const element = chartRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    let requestActive = false;
    let timeoutId: number | undefined;
    let retryDelay = 60_000;

    async function refreshMarket() {
      if (requestActive) return;
      requestActive = true;
      setIsUpdating(true);
      try {
        const response = await fetch(`/api/bitcoin-market?range=${range}`, { cache: "no-store" });
        const result: unknown = await response.json();
        if (!response.ok) {
          const message =
            typeof result === "object" && result !== null && "error" in result && typeof result.error === "string"
              ? result.error
              : `Bitcoin market request failed (HTTP ${response.status}).`;
          throw new Error(message);
        }
        if (
          typeof result !== "object" || result === null ||
          !("price" in result) || typeof result.price !== "number" ||
          !("changePercent" in result) || typeof result.changePercent !== "number" ||
          !("candles" in result) || !Array.isArray(result.candles) ||
          !result.candles.every(isCandle) ||
          !("provider" in result) || typeof result.provider !== "string"
        ) {
          throw new Error("Bitcoin market service returned data in an unexpected format.");
        }
        if (result.candles.length < 2) throw new Error("Not enough price history to draw the chart.");

        if (active) {
          setMarket({
            price: result.price,
            changePercent: result.changePercent,
            candles: result.candles,
            provider: result.provider,
            updatedAt: "updatedAt" in result && typeof result.updatedAt === "string" ? new Date(result.updatedAt) : new Date(),
          });
          setError("");
          setIsStale(false);
          retryDelay = 30_000;
        }
      } catch (fetchError) {
        const message = fetchError instanceof Error ? fetchError.message : "Unknown market-data error.";
        if (active) {
          console.error("Bitcoin market update failed:", message);
          setError(message);
          setIsStale(true);
          retryDelay = Math.min(retryDelay * 2, 5 * 60_000);
        }
      } finally {
        if (active) {
          setIsUpdating(false);
          timeoutId = window.setTimeout(() => void refreshMarket(), retryDelay);
        }
        requestActive = false;
      }
    }

    function refreshWhenAvailable() {
      if (document.visibilityState !== "visible" || requestActive) return;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      void refreshMarket();
    }

    void refreshMarket();
    window.addEventListener("online", refreshWhenAvailable);
    document.addEventListener("visibilitychange", refreshWhenAvailable);
    return () => {
      active = false;
      window.removeEventListener("online", refreshWhenAvailable);
      document.removeEventListener("visibilitychange", refreshWhenAvailable);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [refreshCount, range]);

  function changeRange(next: RangeKey) {
    if (next === range) return;
    setRange(next);
    setMarket(null);
    setHoverIndex(null);
    setError("");
  }

  const rangeInfo = RANGES.find((item) => item.key === range) ?? RANGES[0];
  const positive = (market?.changePercent ?? 0) >= 0;
  const trendColor = positive ? UP_COLOR : DOWN_COLOR;

  const { width, height } = size;
  const plotWidth = Math.max(0, width - AXIS_WIDTH);
  const plotBottom = Math.max(PLOT_TOP + 1, height - TIME_AXIS_HEIGHT);
  const candles = market?.candles ?? [];
  const hasChart = market !== null && plotWidth > 0 && height > 0 && candles.length > 1;

  // The line follows each candle's close; the last point is the live price.
  const points = candles.map((candle) => candle.close);
  if (market && points.length) points[points.length - 1] = market.price;
  const count = points.length;

  let yMin = 0;
  let yMax = 1;
  const ticks: number[] = [];
  if (hasChart) {
    const low = Math.min(...points);
    const high = Math.max(...points);
    const padding = (high - low || high * 0.001 || 1) * 0.08;
    yMin = low - padding;
    yMax = high + padding;
    const step = niceStep((yMax - yMin) / 5);
    for (let value = Math.ceil(yMin / step) * step; value <= yMax; value += step) ticks.push(value);
  }

  const chartX = (index: number) => (count > 1 ? (index / (count - 1)) * plotWidth : 0);
  const chartY = (price: number) => plotBottom - ((price - yMin) / (yMax - yMin)) * (plotBottom - PLOT_TOP);

  const linePath = hasChart
    ? points.map((value, index) => `${index === 0 ? "M" : "L"}${chartX(index).toFixed(1)} ${chartY(value).toFixed(1)}`).join(" ")
    : "";
  const areaPath = hasChart ? `${linePath} L${plotWidth} ${plotBottom} L0 ${plotBottom} Z` : "";
  const timeTicks = hasChart ? [0, 1, 2, 3, 4].map((step) => Math.round((step * (count - 1)) / 4)) : [];
  const priceY = hasChart ? chartY(market.price) : 0;

  const hoverCandle = hoverIndex !== null ? candles[hoverIndex] : undefined;
  const hoverValue = hoverIndex !== null ? points[hoverIndex] : undefined;
  const hoverX = hoverIndex !== null ? chartX(hoverIndex) : 0;
  const hoverY = hoverValue !== undefined ? chartY(hoverValue) : 0;

  function handlePointerMove(event: PointerEvent<SVGSVGElement>) {
    if (count < 2 || plotWidth <= 0) return;
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    if (x < 0 || x > plotWidth) {
      setHoverIndex(null);
      return;
    }
    setHoverIndex(Math.max(0, Math.min(count - 1, Math.round((x / plotWidth) * (count - 1)))));
  }

  return (
    <section
      aria-label="Bitcoin live price"
      className="mt-5 overflow-hidden rounded-2xl border border-white/10 bg-[#10140f] p-4 shadow-[0_16px_50px_rgba(0,0,0,.16)] sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f7931a]/15 text-[#f7931a]">
              <Bitcoin size={18} strokeWidth={2.5} />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-white">Bitcoin</h2>
              <p className="text-[10px] tracking-wide text-white/45">BTC / USD</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <p className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {market
                ? market.price.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : "--"}
            </p>
            {market && (
              <span className={`inline-flex items-center gap-1 text-xs font-medium ${positive ? "text-[#a3ff12]" : "text-red-400"}`}>
                {positive ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                {positive ? "+" : ""}{market.changePercent.toFixed(2)}%
              </span>
            )}
          </div>
          {market && (
            <p className="mt-1 text-[10px] text-white/35">
              {rangeInfo.changeLabel} · Updated {market.updatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Refresh Bitcoin market data"
            onClick={() => setRefreshCount((value) => value + 1)}
            disabled={isUpdating}
            className="rounded-full p-1 text-white/35 transition hover:text-[#a3ff12] disabled:opacity-40"
          >
            <RefreshCw size={13} className={isUpdating ? "animate-spin" : ""} />
          </button>
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[9px] font-medium ${
            isStale ? "border-amber-300/20 bg-amber-300/[0.05] text-amber-200/80" : "border-[#a3ff12]/15 bg-[#a3ff12]/[0.05] text-[#bdff79]"
          }`}>
            <span className={`h-1.5 w-1.5 rounded-full bg-[#a3ff12] ${isUpdating ? "animate-pulse" : ""}`} />
            {isUpdating ? "UPDATING" : isStale ? "STALE" : "LIVE"}
          </span>
        </div>
      </div>

      <div className="mt-4 flex gap-1" role="group" aria-label="Chart range">
        {RANGES.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={item.key === range}
            onClick={() => changeRange(item.key)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
              item.key === range ? "bg-white/10 text-white" : "text-white/45 hover:text-white/80"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div ref={chartRef} className="relative mt-3 h-48 overflow-hidden sm:h-60">
        {hasChart ? (
          <>
            <svg
              className="block h-full w-full touch-pan-y select-none"
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label={`Bitcoin price chart, ${rangeInfo.label} range`}
              onPointerMove={handlePointerMove}
              onPointerLeave={() => setHoverIndex(null)}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={trendColor} stopOpacity="0.28" />
                  <stop offset="100%" stopColor={trendColor} stopOpacity="0" />
                </linearGradient>
              </defs>

              {ticks.map((tick) => {
                const y = chartY(tick);
                return (
                  <g key={tick}>
                    <line x1="0" x2={plotWidth} y1={y} y2={y} stroke="white" strokeOpacity=".07" strokeDasharray="3 5" />
                    <text x={plotWidth + 8} y={y + 3} fill="white" fillOpacity=".4" fontSize="10">
                      {tick.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                    </text>
                  </g>
                );
              })}

              <path d={areaPath} fill={`url(#${gradientId})`} />
              <path d={linePath} fill="none" stroke={trendColor} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />

              <line x1="0" x2={plotWidth} y1={priceY} y2={priceY} stroke={trendColor} strokeOpacity=".5" strokeDasharray="4 3" />
              <rect x={plotWidth + 2} y={priceY - 8} width={AXIS_WIDTH - 4} height="16" rx="3" fill={trendColor} />
              <text
                x={plotWidth + AXIS_WIDTH / 2}
                y={priceY + 3.5}
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fill={positive ? "#0b0f0a" : "#ffffff"}
              >
                {market.price.toLocaleString("en-US", { maximumFractionDigits: 0 })}
              </text>

              {timeTicks.map((pointIndex, step) => (
                <text
                  key={step}
                  x={chartX(pointIndex)}
                  y={height - 4}
                  textAnchor={step === 0 ? "start" : step === 4 ? "end" : "middle"}
                  fill="white"
                  fillOpacity=".35"
                  fontSize="9"
                >
                  {formatAxisTime(candles[pointIndex].time, range)}
                </text>
              ))}

              {hoverIndex !== null && hoverValue !== undefined && (
                <g>
                  <line x1={hoverX} x2={hoverX} y1={PLOT_TOP} y2={plotBottom} stroke="white" strokeOpacity=".3" strokeDasharray="2 3" />
                  <line x1="0" x2={plotWidth} y1={hoverY} y2={hoverY} stroke="white" strokeOpacity=".2" strokeDasharray="2 3" />
                  <circle cx={hoverX} cy={hoverY} r="4" fill={trendColor} stroke="#10140f" strokeWidth="2" />
                  <rect x={plotWidth + 2} y={hoverY - 8} width={AXIS_WIDTH - 4} height="16" rx="3" fill="#2b323a" />
                  <text x={plotWidth + AXIS_WIDTH / 2} y={hoverY + 3.5} textAnchor="middle" fontSize="10" fontWeight="600" fill="#ffffff">
                    {hoverValue.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                  </text>
                </g>
              )}
            </svg>

            {hoverCandle && hoverValue !== undefined && (
              <div
                className="pointer-events-none absolute top-1 z-10 min-w-[150px] rounded-lg border border-white/10 bg-[#1b2128]/95 px-3 py-2 shadow-lg"
                style={{
                  left: hoverX,
                  transform: hoverX > plotWidth * 0.6 ? "translateX(calc(-100% - 12px))" : "translateX(12px)",
                }}
              >
                <p className="flex items-center justify-between gap-4 text-[10px] text-white/50">
                  <span>{new Date(hoverCandle.time).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
                  <span>{new Date(hoverCandle.time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
                </p>
                <p className="mt-1 text-sm font-semibold text-white">
                  {hoverValue.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            )}
          </>
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-white/40">
            {isUpdating ? <RefreshCw size={15} className="mr-2 animate-spin" /> : null}
            {isUpdating ? "Loading live Bitcoin market data..." : error || "Chart unavailable right now."}
          </div>
        )}
      </div>
      <p className="mt-1 text-center text-[9px] text-white/30">
        {error ? `${market?.provider ?? "Market data"} · ${error}` : `Live · ${market?.provider ?? "market data"}`}
      </p>
    </section>
  );
}

function formatAxisTime(time: number, range: RangeKey): string {
  const date = new Date(time);
  return range === "1d"
    ? date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// Round a raw step up to 1, 2, 5 or 10 times a power of ten so axis labels are clean numbers.
function niceStep(rawStep: number): number {
  if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return nice * magnitude;
}

function isCandle(value: unknown): value is Candle {
  if (typeof value !== "object" || value === null) return false;
  const candle = value as Record<string, unknown>;
  return typeof candle.time === "number"
    && Number.isFinite(candle.time)
    && typeof candle.open === "number"
    && Number.isFinite(candle.open)
    && typeof candle.high === "number"
    && Number.isFinite(candle.high)
    && typeof candle.low === "number"
    && Number.isFinite(candle.low)
    && typeof candle.close === "number"
    && Number.isFinite(candle.close)
    && candle.high >= Math.max(candle.open, candle.close)
    && candle.low <= Math.min(candle.open, candle.close);
}