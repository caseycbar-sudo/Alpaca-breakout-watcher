// 15-second market data for the Now screen. The hub asks Alpaca's free IEX feed
// for a snapshot of each watched symbol when Casey's page asks, at most every
// 15 seconds. Not called "live": IEX is one exchange, and each price carries
// its own market time. Trade and quote times are kept apart because they can
// differ by half an hour (ChatGPT #822). Stale data fails closed.
import type { Env } from "./util";
import { getSetting, setSetting, buildBoard } from "./db";
import * as radar from "./radar";
import { easternClock } from "./runner";

const DATA = "https://data.alpaca.markets";
export const DEFAULT_WATCH = ["SPY", "QQQ", "IWM", "DIA"];
const STALE_TRADE_MS = 5 * 60_000;
const MAX_SYMBOLS = 20;

function headers(env: Env) {
  return { "APCA-API-KEY-ID": env.ALPACA_KEY_ID ?? "", "APCA-API-SECRET-KEY": env.ALPACA_SECRET_KEY ?? "", "User-Agent": "driftline-hub" };
}

export function sessionOpenByClock(nowMs: number): boolean {
  const { weekday, minutes } = easternClock(nowMs);
  return weekday >= 1 && weekday <= 5 && minutes >= 570 && minutes < 960;
}

/** 9:30 Eastern on the Eastern calendar day of nowMs, as epoch ms. */
export function openingBellMs(nowMs: number): number {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(nowMs));
  for (const offset of [4, 5]) {
    const guess = Date.parse(`${day}T${String(9 + offset).padStart(2, "0")}:30:00Z`);
    const { minutes } = easternClock(guess);
    if (minutes === 570) return guess;
  }
  return Date.parse(`${day}T14:30:00Z`);
}

export async function watchlist(env: Env): Promise<string[]> {
  const raw = await getSetting(env, "watchlist").catch(() => null);
  const list = raw ? String(raw).split(",") : DEFAULT_WATCH;
  return list.map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z][A-Z0-9.]{0,9}$/.test(s));
}

async function symbolsToWatch(env: Env) {
  const [scan, board, watch] = await Promise.all([
    radar.current(env).catch(() => null), buildBoard(env).catch(() => null), watchlist(env),
  ]);
  return orderSymbols(
    ((board as any)?.snapshot?.positions ?? []).map((p: any) => p?.symbol),
    ((scan as any)?.candidates ?? []).map((c: any) => c?.symbol),
    watch,
  );
}

/** Held first, then radar, then watchlist, capped at 20. Pure, for tests. */
export function orderSymbols(held: unknown[], radarSyms: unknown[], watch: unknown[]) {
  const sources = new Map<string, Set<string>>();
  const add = (sym: unknown, why: string) => {
    const s = String(sym ?? "").toUpperCase();
    if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(s)) return;
    if (!sources.has(s)) sources.set(s, new Set());
    sources.get(s)!.add(why);
  };
  // Held first: twenty radar names must never push Casey's own positions off
  // the screen (ChatGPT #827).
  for (const s of held) add(s, "held");
  for (const s of radarSyms) add(s, "radar");
  for (const s of watch) add(s, "watchlist");
  return [...sources.entries()].slice(0, MAX_SYMBOLS).map(([symbol, why]) => ({ symbol, why: [...why] }));
}

async function openingRange(env: Env, symbols: string[], nowMs: number, fetcher: typeof fetch) {
  const bell = openingBellMs(nowMs);
  if (nowMs < bell + 5 * 60_000) return {} as Record<string, number>;
  const key = `orb_${new Date(bell).toISOString().slice(0, 10)}`;
  const cached: Record<string, number> = JSON.parse((await getSetting(env, key).catch(() => null)) || "{}");
  const missing = symbols.filter((s) => !(s in cached));
  if (missing.length) {
    const url = `${DATA}/v2/stocks/bars?symbols=${missing.join(",")}&timeframe=5Min&start=${new Date(bell).toISOString()}&end=${new Date(bell + 5 * 60_000).toISOString()}&feed=iex&limit=1000`;
    const res = await fetcher(url, { headers: headers(env) });
    if (res.ok) {
      const body: any = await res.json();
      for (const s of missing) {
        const bar = (body.bars?.[s] ?? []).find((b: any) => Date.parse(b.t) === bell);
        if (bar && Number.isFinite(bar.h)) cached[s] = bar.h;
      }
      await setSetting(env, key, JSON.stringify(cached)).catch(() => undefined);
    }
  }
  return cached;
}

const CACHE_KEY = "ticks_cache";
const CLOCK_KEY = "market_clock";
export const TTL_MS = 15_000;
const CLOCK_TTL_MS = 60_000;

/**
 * Is the market open, per Alpaca's own clock (holidays and early closes
 * included)? Cached for a minute. If the clock cannot be read, the answer is
 * "unknown" and the caller treats it as closed: no prices rather than guesses.
 */
export async function marketOpen(env: Env, nowMs: number, fetcher: typeof fetch = fetch): Promise<{ open: boolean | null; next_open: string | null; next_close?: string | null }> {
  const cached = await getSetting(env, CLOCK_KEY).catch(() => null);
  if (cached) {
    const c = JSON.parse(cached);
    // Never trust a cached "open" past the reported close (ChatGPT #830).
    const closeMs = Date.parse(c.next_close ?? "");
    const pastClose = c.open && Number.isFinite(closeMs) && nowMs >= closeMs;
    if (nowMs - c.at < CLOCK_TTL_MS && !pastClose) return { open: c.open, next_open: c.next_open, next_close: c.next_close ?? null };
  }
  try {
    // A live-account key answers on api., a paper-account key only on paper-api.
    let res = await fetcher("https://api.alpaca.markets/v2/clock", { headers: headers(env) });
    if (!res.ok) res = await fetcher("https://paper-api.alpaca.markets/v2/clock", { headers: headers(env) });
    if (!res.ok) return { open: null, next_open: null };
    const body: any = await res.json();
    const out = { open: body.is_open === true, next_open: body.next_open ?? null, next_close: body.next_close ?? null };
    await setSetting(env, CLOCK_KEY, JSON.stringify({ at: nowMs, ...out })).catch(() => undefined);
    return out;
  } catch {
    return { open: null, next_open: null };
  }
}

// Requests that miss the cache at the same moment in the same Worker instance
// share one upstream fetch. Limit, stated plainly (ChatGPT #830): Cloudflare can
// run more than one instance, and D1 has no lock, so two instances that miss
// together can still each call Alpaca once. The cache bounds this to a handful
// of calls per 15 seconds; it is not a strict one-call guarantee.
let inFlight: Promise<any> | null = null;

export async function forOwner(env: Env, nowMs: number, fetcher: typeof fetch = fetch) {
  const cached = await getSetting(env, CACHE_KEY).catch(() => null);
  if (cached) {
    const c = JSON.parse(cached);
    const closeMs = Date.parse(c.session_close ?? "");
    const pastClose = Number.isFinite(closeMs) && nowMs >= closeMs;
    if (nowMs - Date.parse(c.fetched_at) < TTL_MS && !pastClose) return { ...c, cached: true };
  }
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const result = await fetchFresh(env, nowMs, fetcher);
      if (result.state !== "no_key") await setSetting(env, CACHE_KEY, JSON.stringify(result)).catch(() => undefined);
      return result;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

async function fetchFresh(env: Env, nowMs: number, fetcher: typeof fetch): Promise<any> {
  const fetched_at = new Date(nowMs).toISOString();
  const session_open_by_clock = sessionOpenByClock(nowMs);
  const base = { feed: "iex", label: "15-second market data", fetched_at, session_open_by_clock,
    note: "IEX is one exchange, not the whole market. Each price shows its own market time." };
  if (!env.ALPACA_KEY_ID || !env.ALPACA_SECRET_KEY) {
    return { ...base, state: "no_key", tiles: [], message: "Market data is switched off until Casey adds his Alpaca key to the hub's Cloudflare settings." };
  }
  const clock = await marketOpen(env, nowMs, fetcher);
  if (clock.open !== true) {
    return { ...base, state: "closed", tiles: [], chart_symbols: (await symbolsToWatch(env)).map(w => w.symbol), next_open: clock.next_open,
      message: clock.open === null
        ? "Could not confirm the market is open, so no prices are fetched."
        : "Market closed. Prices are fetched only while the market is open." };
  }
  const watch = await symbolsToWatch(env);
  if (!watch.length) return { ...base, state: "ok", tiles: [] };
  const syms = watch.map((w) => w.symbol);
  try {
    const res = await fetcher(`${DATA}/v2/stocks/snapshots?symbols=${syms.join(",")}&feed=iex`, { headers: headers(env) });
    if (!res.ok) return { ...base, state: "error", tiles: [], message: `Alpaca answered ${res.status}. No prices are shown rather than old ones.` };
    const snap: any = await res.json();
    const orb = await openingRange(env, syms, nowMs, fetcher).catch(() => ({} as Record<string, number>));
    const tiles = watch.map(({ symbol, why }) => {
      const s = snap?.[symbol] ?? {};
      const trade = s.latestTrade ?? null, quote = s.latestQuote ?? null, day = s.dailyBar ?? null, prev = s.prevDailyBar ?? null;
      const tradeMs = trade ? Date.parse(trade.t) : NaN;
      const price = trade && Number.isFinite(trade.p) ? trade.p : null;
      const stale = !Number.isFinite(tradeMs) || (session_open_by_clock && nowMs - tradeMs > STALE_TRADE_MS);
      const level = orb[symbol] ?? null;
      return {
        symbol, why,
        price, trade_at: trade?.t ?? null,
        bid: quote?.bp ?? null, ask: quote?.ap ?? null, quote_at: quote?.t ?? null,
        day_change_pct: price !== null && prev?.c ? Math.round(((price - prev.c) / prev.c) * 10000) / 100 : null,
        volume: day?.v ?? null,
        volume_vs_yesterday: day?.v && prev?.v ? Math.round((day.v / prev.v) * 100) / 100 : null,
        breakout_level: level,
        side: level !== null && price !== null && !stale ? (price > level ? "above" : "below") : null,
        stale,
      };
    });
    return { ...base, state: "ok", session_close: clock.next_close ?? null, tiles };
  } catch {
    return { ...base, state: "error", tiles: [], message: "Could not reach Alpaca. No prices are shown rather than old ones." };
  }
}

// Read-only chart history. This is separate from the closed-market tick gate,
// never feeds the scanner or a decision, and uses only the existing free IEX key.
export const CHART_TTL_MS = 5 * 60_000;
const chartCache = new Map<string, { at: number; data: any }>();
const chartPending = new Map<string, Promise<any>>();
const chartDate = (ms: number) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date(ms));

export function completedChartBars(raw: unknown, start: number, end: number) {
  const byTime = new Map<number, {t: string; c: number}>();
  for (const b of (Array.isArray(raw) ? raw : []).slice(0, 2000)) {
    const t = typeof b?.t === "string" ? Date.parse(b.t) : NaN;
    if (!Number.isFinite(t) || t < start || t + CHART_TTL_MS > end ||
        typeof b?.c !== "number" || !Number.isFinite(b.c) || b.c <= 0) continue;
    byTime.set(t, {t: new Date(t).toISOString(), c: b.c});
  }
  const values = [...byTime.entries()].sort((a,b) => a[0]-b[0]);
  const latest = values.at(-1);
  if (!latest) return [];
  const date = chartDate(latest[0]);
  // Latest available Eastern date, including any available extended-hours bars.
  return values.filter(([t]) => chartDate(t) === date).slice(-288).map(([,b]) => b);
}

export async function chartForOwner(env: Env, symbol: string, nowMs: number, fetcher: typeof fetch = fetch) {
  const base = { symbol, feed: "iex", fetched_at: new Date(nowMs).toISOString(), timeframe: "5Min", bars: [] };
  if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(symbol)) return { ...base, state: "invalid_symbol" };
  if (!env.ALPACA_KEY_ID || !env.ALPACA_SECRET_KEY) return { ...base, state: "no_key" };
  const watched = await symbolsToWatch(env);
  if (!watched.some(w => w.symbol === symbol)) return { ...base, state: "not_watched" };
  const cached = chartCache.get(symbol);
  if (cached && nowMs >= cached.at && nowMs - cached.at < CHART_TTL_MS) return { ...cached.data, cached: true };
  const running = chartPending.get(symbol);
  if (running) return running;
  // Bound the chart lookback and response; no arbitrary client dates/feed.
  const end = Math.floor(nowMs / CHART_TTL_MS) * CHART_TTL_MS;
  const start = end - 7 * 86400000;
  const q = new URLSearchParams({symbols: symbol, timeframe: "5Min", feed: "iex", start: new Date(start).toISOString(),
    end: new Date(end).toISOString(), limit: "2000", sort: "desc", adjustment: "raw"});
  const request = (async () => {
    let data: any;
    try {
      const res = await fetcher(`${DATA}/v2/stocks/bars?${q}`, {headers: headers(env)});
      if (!res.ok) throw new Error("Provider unavailable");
      const body: any = await res.json();
      if (!body || typeof body.bars !== "object" || !body.bars || Array.isArray(body.bars)) throw new Error("Malformed bars");
      const bars = completedChartBars(body.bars[symbol], start, end);
      data = {...base, bars, state: bars.length ? "ok" : "empty",
        observed_at: bars.length ? new Date(Date.parse(bars[bars.length-1].t) + CHART_TTL_MS).toISOString() : null,
        date_et: bars.length ? chartDate(Date.parse(bars[bars.length-1].t)) : null};
    } catch {
      data = {...base, state: "unavailable"};
    }
    chartCache.delete(symbol);
    chartCache.set(symbol, {at: nowMs, data});
    while (chartCache.size > MAX_SYMBOLS) chartCache.delete(chartCache.keys().next().value!);
    return data;
  })();
  chartPending.set(symbol, request);
  try { return await request; } finally { chartPending.delete(symbol); }
}
