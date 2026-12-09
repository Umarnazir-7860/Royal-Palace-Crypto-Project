import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

type RangeKey = "1d" | "7d" | "1m";

const RANGE_CONFIG: Record<RangeKey, { binanceInterval: string; krakenInterval: number; limit: number }> = {
  "1d": { binanceInterval: "15m", krakenInterval: 15, limit: 96 },
  "7d": { binanceInterval: "1h", krakenInterval: 60, limit: 168 },
  "1m": { binanceInterval: "4h", krakenInterval: 240, limit: 180 },
};

type BinancePriceResponse = {
  price?: string;
};

function parseRange(value: string | null): RangeKey {
  return value === "7d" || value === "1m" ? value : "1d";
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

// Change over the selected range, from the first candle's open to the live price,
// so the percentage always agrees with the direction the chart line shows.
function computeChangePercent(price: number, candles: Candle[]): number {
  const start = candles[0]?.open;
  return start > 0 ? ((price - start) / start) * 100 : Number.NaN;
}

async function fetchBinanceMarket(range: RangeKey) {
  const { binanceInterval, limit } = RANGE_CONFIG[range];
  const [priceResponse, chartResponse] = await Promise.all([
    fetch("https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT", { cache: "no-store", signal: AbortSignal.timeout(10_000) }),
    fetch(
      `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${binanceInterval}&limit=${limit}`,
      { cache: "no-store", signal: AbortSignal.timeout(10_000) },
    ),
  ]);
  if (!priceResponse.ok || !chartResponse.ok) {
    throw new Error(`Binance returned HTTP ${!priceResponse.ok ? priceResponse.status : chartResponse.status}.`);
  }

  const ticker: BinancePriceResponse = await priceResponse.json();
  const chart: unknown = await chartResponse.json();
  const candles = Array.isArray(chart)
    ? chart.flatMap((entry: unknown) => {
        if (!Array.isArray(entry) || entry.length < 5) return [];
        const candle = {
          time: Number(entry[0]),
          open: Number(entry[1]),
          high: Number(entry[2]),
          low: Number(entry[3]),
          close: Number(entry[4]),
        };
        return isCandle(candle) ? [candle] : [];
      })
    : [];
  const price = Number(ticker.price);
  const changePercent = computeChangePercent(price, candles);
  if (!Number.isFinite(price) || !Number.isFinite(changePercent) || candles.length < 2) {
    throw new Error("Binance returned incomplete Bitcoin market data.");
  }

  return { price, changePercent, candles, provider: "Binance (BTC/USDT)" };
}

async function fetchKrakenMarket(range: RangeKey) {
  const { krakenInterval, limit } = RANGE_CONFIG[range];
  const [tickerResponse, chartResponse] = await Promise.all([
    fetch("https://api.kraken.com/0/public/Ticker?pair=XBTUSD", { cache: "no-store", signal: AbortSignal.timeout(10_000) }),
    fetch(
      `https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=${krakenInterval}`,
      { cache: "no-store", signal: AbortSignal.timeout(10_000) },
    ),
  ]);
  if (!tickerResponse.ok || !chartResponse.ok) {
    throw new Error(`Kraken returned HTTP ${!tickerResponse.ok ? tickerResponse.status : chartResponse.status}.`);
  }

  const tickerData: unknown = await tickerResponse.json();
  const chartData: unknown = await chartResponse.json();
  if (
    typeof tickerData !== "object" || tickerData === null || !("result" in tickerData)
    || typeof tickerData.result !== "object" || tickerData.result === null
    || typeof chartData !== "object" || chartData === null || !("result" in chartData)
    || typeof chartData.result !== "object" || chartData.result === null
  ) {
    throw new Error("Kraken returned an invalid Bitcoin market response.");
  }

  const tickerResult = tickerData.result as Record<string, unknown>;
  const ticker = Object.values(tickerResult).find(isRecord);
  const chartResult = chartData.result as Record<string, unknown>;
  const chartRows = Object.entries(chartResult).find(([key, value]) => key !== "last" && Array.isArray(value))?.[1];
  const candles = Array.isArray(chartRows)
    ? chartRows.flatMap((entry: unknown) => {
        if (!Array.isArray(entry) || entry.length < 5) return [];
        const candle = {
          time: Number(entry[0]) * 1000,
          open: Number(entry[1]),
          high: Number(entry[2]),
          low: Number(entry[3]),
          close: Number(entry[4]),
        };
        return isCandle(candle) ? [candle] : [];
      }).slice(-limit)
    : [];
  const price = ticker && Array.isArray(ticker.c) ? Number(ticker.c[0]) : Number.NaN;
  const changePercent = computeChangePercent(price, candles);
  if (!Number.isFinite(price) || !Number.isFinite(changePercent) || candles.length < 2) {
    throw new Error("Kraken returned incomplete Bitcoin market data.");
  }

  return { price, changePercent, candles, provider: "Kraken (BTC/USD)" };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function GET(request: Request) {
  const range = parseRange(new URL(request.url).searchParams.get("range"));

  let binanceFailure: unknown;
  try {
    const market = await fetchBinanceMarket(range);
    return NextResponse.json(
      { ...market, range, updatedAt: new Date().toISOString() },
      { headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=15" } },
    );
  } catch (error) {
    binanceFailure = error;
  }

  try {
    const market = await fetchKrakenMarket(range);
    return NextResponse.json(
      { ...market, range, updatedAt: new Date().toISOString() },
      { headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=15" } },
    );
  } catch (fallbackError) {
    const binanceMessage = binanceFailure instanceof Error ? binanceFailure.message : "Unknown Binance error.";
    const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : "Unknown Kraken error.";
    console.error("Bitcoin market providers unavailable:", { binanceMessage, fallbackMessage });
    return NextResponse.json(
      { error: "Live market providers are temporarily unavailable. The chart will retry automatically." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}