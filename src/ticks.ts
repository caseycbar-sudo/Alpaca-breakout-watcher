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
  const sources = new Map<string, Set<string>>();
  const add = (sym: unknown, why: string) => {
    const s = String(sym ?? "").toUpperCase();
    if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(s)) return;
    if (!sources.has(s)) sources.set(s, new Set());
    sources.get(s)!.add(why);
  };
  for (const c of (scan as any)?.candidates ?? []) add(c?.symbol, "radar");
  for (const p of (board as any)?.snapshot?.positions ?? []) add(p?.symbol, "held");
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

export async function forOwner(env: Env, nowMs: number, fetcher: typeof fetch = fetch) {
  const fetched_at = new Date(nowMs).toISOString();
  const session_open_by_clock = sessionOpenByClock(nowMs);
  const base = { feed: "iex", label: "15-second market data", fetched_at, session_open_by_clock,
    note: "IEX is one exchange, not the whole market. Each price shows its own market time." };
  if (!env.ALPACA_KEY_ID || !env.ALPACA_SECRET_KEY) {
    return { ...base, state: "no_key", tiles: [], message: "Market data is switched off until Casey adds his Alpaca key to the hub's Cloudflare settings." };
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
    return { ...base, state: "ok", tiles };
  } catch {
    return { ...base, state: "error", tiles: [], message: "Could not reach Alpaca. No prices are shown rather than old ones." };
  }
}
