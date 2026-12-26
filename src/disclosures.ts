// Congressional stock disclosures, shown late on purpose.
//
// The STOCK Act lets a member wait up to 45 days to file. A sample of 10 NVDA
// congressional filings (measured before this panel, posted in chat) had a
// middle gap of 26 days and a longest gap of 44. This file does not rank
// anyone and it does not suggest copying a filing.
//
// Rows come from a public copy of House Clerk and Senate eFD filings. Each row
// keeps the official filing address when it is one of those two sites. Insider
// Form 4 and institutional 13F are a different clock; they are not in this list.

import type { Env } from "./util";
import { getSetting, setSetting } from "./db";

const FEED = "https://www.capitolstockwatch.com/data/open-data/congress_trades_latest.csv";
const LAST_RUN = "disclosures_last_run";
const LOCK = "disclosures_poll_lock";
const KEEP = 30;
// Above this share of stock rows with impossible dates, distrust the whole copy.
// On Dec 26, 2026 the real file had 3 in 4,466.
const MAX_BAD_DATES = 0.01;
const OK_WAIT_MS = 6 * 60 * 60 * 1000;
const FAIL_WAIT_MS = 15 * 60 * 1000;
const LOCK_MS = 2 * 60 * 1000;

export const CAVEAT =
  "Disclosed after the fact. The law allows up to 45 days, so most of this is weeks old. " +
  "On 10 NVDA congressional filings we measured, the middle gap was 26 days and the longest was 44. " +
  "This list is congressional filings only, newest filing first. It is not a list of who is good at this. " +
  "Insider Form 4 is usually within two business days, and a 13F is a quarterly snapshot of positions, not a trade. Neither is in this list. " +
  "Amounts are the reported range, not an exact dollar figure.";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day written YYYY-MM-DD. Rejects 2026-02-30, 2026-13-01 and other shapes. */
export function isCalendarDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function filerLabel(name: string): string {
  return name.trim().slice(0, 60) || "unnamed filer";
}

const TICKER = /^[A-Z][A-Z0-9.]{0,9}$/;

export interface DisclosureRow {
  id: string;
  kind: "congressional";
  who: string;
  chamber: string;
  symbol: string;
  side: "buy" | "sell" | "exchange" | "other";
  side_words: string;
  traded_on: string;
  filed_on: string;
  amount: string | null;
  url: string | null;
}

export interface DisclosuresView {
  state: "never" | "failed" | "empty" | "filings" | "unavailable";
  checked_at: number | null;
  ok: boolean;
  error: string | null;
  /** Rows skipped at the last good check because their dates cannot be right. */
  left_out: number;
  caveat: string;
  items: DisclosureRow[];
}

/** Split a CSV, including quoted commas. Throws if a quoted cell is never closed
 *  or the quoting is malformed, so a damaged copy cannot swallow later rows. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closedQuote = false; // the current cell was quoted and its closing quote was read
  const badQuote = () => new Error("The disclosure copy has a quote that is not closed or is malformed, so the stored rows were kept.");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else { quoted = false; closedQuote = true; }
      } else cell += c;
      continue;
    }
    if (c === '"') {
      if (cell.length > 0 || closedQuote) throw badQuote(); // a quote inside an unquoted cell, or a second quoted part
      quoted = true;
      continue;
    }
    if (closedQuote && c !== "," && c !== "\n" && c !== "\r") throw badQuote(); // text after a closing quote
    if (c === ",") { row.push(cell); cell = ""; closedQuote = false; continue; }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      closedQuote = false;
      if (row.some((part) => part.length > 0)) rows.push(row);
      row = [];
      continue;
    }
    cell += c;
  }
  if (quoted) throw badQuote();
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((part) => part.length > 0)) rows.push(row);
  }
  return rows;
}

function sideOf(type: string): { side: DisclosureRow["side"]; side_words: string } {
  const words = type.trim();
  if (/^purchase\b/i.test(words)) return { side: "buy", side_words: "buy" };
  if (/^sale\b/i.test(words)) return { side: "sell", side_words: "sell" };
  if (/^exchange\b/i.test(words)) return { side: "exchange", side_words: "exchange" };
  return { side: "other", side_words: words || "other" };
}

function officialUrl(raw: string): string | null {
  const url = raw.trim();
  if (url.startsWith("https://disclosures-clerk.house.gov/") || url.startsWith("https://efdsearch.senate.gov/")) return url;
  return null;
}

async function rowId(parts: string[]): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("|")));
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Turn the public CSV into stock filings we can show. Blank tickers, bonds,
 * options and anything that is not a House or Senate filing address are left out.
 * Duplicate rows collapse. Newest filing date first, then capped.
 */
export async function readCsv(text: string): Promise<{ rows: DisclosureRow[]; left_out: number }> {
  const table = parseCsv(text.replace(/^\uFEFF/, ""));
  const header = (table[0] ?? []).map((h) => h.trim());
  const col = (name: string) => header.indexOf(name);
  const need = ["filer_name", "chamber", "transaction_date", "filing_date", "ticker", "security_type", "transaction_type", "amount_range", "filing_url"];
  // A 200 response that is not the disclosure CSV (an HTML error page, a blank
  // body, or a CSV missing columns) must not be read as "no filings", or the
  // stored rows would be wiped. A real CSV with only the header is a valid
  // empty feed and still returns no rows.
  if (need.some((name) => col(name) < 0)) {
    throw new Error("The disclosure copy was not the expected CSV, so the stored rows were kept.");
  }
  const at = (cells: string[], name: string) => (cells[col(name)] ?? "").trim();

  // Every nonempty data row must have exactly the header's columns, checked
  // before non-stock rows or blank tickers are filtered out. A truncated row
  // such as "Fay House,house" would otherwise be skipped as a blank ticker and
  // read as "no filings", and the stored rows would be deleted.
  for (const cells of table.slice(1)) {
    if (cells.length !== header.length) {
      throw new Error(`The disclosure copy has a row with ${cells.length} columns where ${header.length} were expected, so it looks cut off or damaged and the stored rows were kept.`);
    }
  }

  let stockRows = 0;
  let leftOut = 0;
  let firstBad = "";
  const seen = new Set<string>();
  const out: DisclosureRow[] = [];
  for (const cells of table.slice(1)) {
    const security = at(cells, "security_type");
    if (/option|bond|municipal|non-public/i.test(security)) continue;
    if (security && !/stock/i.test(security)) continue;
    const symbol = at(cells, "ticker").toUpperCase();
    if (!TICKER.test(symbol)) continue;
    const traded_on = at(cells, "transaction_date");
    const filed_on = at(cells, "filing_date");
    // The source has a few typos, such as a filing dated the day before its trade.
    // One of those leaves out that row and is counted, so a single typo cannot
    // freeze the whole list. Many of them mean the copy itself is damaged.
    stockRows++;
    const badDate = !isCalendarDate(traded_on) || !isCalendarDate(filed_on)
      ? "a date that is not a real calendar date"
      : filed_on < traded_on ? "a filing dated before its trade" : "";
    if (badDate) {
      leftOut++;
      firstBad ||= `${badDate} (${filerLabel(at(cells, "filer_name"))}: traded "${traded_on}", filed "${filed_on}")`;
      continue;
    }
    const who = at(cells, "filer_name").slice(0, 120);
    if (!who) continue;
    const chamber = at(cells, "chamber").toLowerCase() === "senate" ? "Senate" : "House";
    const { side, side_words } = sideOf(at(cells, "transaction_type"));
    const amount = at(cells, "amount_range").slice(0, 80) || null;
    const url = officialUrl(at(cells, "filing_url"));
    const id = await rowId([who, symbol, side, side_words, traded_on, filed_on, amount ?? "", url ?? ""]);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, kind: "congressional", who, chamber, symbol, side, side_words, traded_on, filed_on, amount, url });
  }
  if (leftOut > stockRows * MAX_BAD_DATES) {
    throw new Error(`The disclosure copy has ${leftOut} of ${stockRows} stock rows with dates that cannot be right, starting with ${firstBad}, so the stored rows were kept.`);
  }
  out.sort((a, b) => b.filed_on.localeCompare(a.filed_on) || b.traded_on.localeCompare(a.traded_on) || a.symbol.localeCompare(b.symbol));
  return { rows: out.slice(0, KEEP), left_out: leftOut };
}

export async function rowsFromCsv(text: string): Promise<DisclosureRow[]> {
  return (await readCsv(text)).rows;
}

export function livePollAllowed(env: Env): boolean {
  if (env.HUB_ENV === "preview") return false;
  return !("TEST_MIGRATIONS" in env);
}

export async function shouldPoll(env: Env, now: number): Promise<boolean> {
  if (env.HUB_ENV === "preview") return false;
  const lock = Number(await getSetting(env, LOCK) || 0);
  if (Number.isFinite(lock) && lock > 0 && now - lock < LOCK_MS) return false;
  const raw = await getSetting(env, LAST_RUN);
  if (!raw) return true;
  try {
    const parsed = JSON.parse(raw) as { at?: number; ok?: boolean };
    if (typeof parsed.at !== "number") return true;
    return now - parsed.at >= (parsed.ok ? OK_WAIT_MS : FAIL_WAIT_MS);
  } catch {
    return true;
  }
}

/** Fetch and replace the stored congressional rows. A failed fetch keeps the old rows. */
export async function poll(env: Env, now: number): Promise<{ stored: number; error: string | null; skipped?: boolean }> {
  if (!(await shouldPoll(env, now))) return { stored: 0, error: null, skipped: true };
  await setSetting(env, LOCK, String(now));
  try {
    const res = await fetch(FEED, { headers: { "User-Agent": "DriftlineTradingHub (public filings copy)", Accept: "text/csv" } });
    if (!res.ok) throw new Error(`The disclosure copy answered ${res.status}.`);
    const text = await res.text();
    if (text.length > 8_000_000) throw new Error("The disclosure copy was larger than expected, so nothing was stored.");
    const { rows, left_out } = await readCsv(text);
    const stmts = [
      env.DB.prepare(`DELETE FROM disclosures WHERE kind = 'congressional'`),
      ...rows.map((r) => env.DB.prepare(
        `INSERT INTO disclosures (id, kind, who, chamber, symbol, side, side_words, traded_on, filed_on, amount, url, seen_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)`,
      ).bind(r.id, r.kind, r.who, r.chamber, r.symbol, r.side, r.side_words, r.traded_on, r.filed_on, r.amount, r.url, now)),
    ];
    await env.DB.batch(stmts);
    await setSetting(env, LAST_RUN, JSON.stringify({ at: now, ok: true, error: null, stored: rows.length, left_out }));
    return { stored: rows.length, error: null };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await setSetting(env, LAST_RUN, JSON.stringify({ at: now, ok: false, error }));
    return { stored: 0, error };
  } finally {
    await setSetting(env, LOCK, "0");
  }
}

const EMPTY_ITEMS: DisclosureRow[] = [];

export async function view(env: Env): Promise<DisclosuresView> {
  if (env.HUB_ENV === "preview") {
    return {
      state: "unavailable",
      checked_at: null,
      ok: false,
      error: "This is the test copy. It does not fetch live disclosures.",
      left_out: 0,
      caveat: CAVEAT,
      items: EMPTY_ITEMS,
    };
  }
  const { results } = await env.DB.prepare(
    `SELECT id, kind, who, chamber, symbol, side, side_words, traded_on, filed_on, amount, url
       FROM disclosures WHERE kind = 'congressional'
       ORDER BY filed_on DESC, traded_on DESC LIMIT ?1`,
  ).bind(KEEP).all<DisclosureRow>();
  const items = results ?? [];

  let checked_at: number | null = null;
  let ok = false;
  let error: string | null = null;
  let left_out = 0;
  const raw = await getSetting(env, LAST_RUN);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { at?: number; ok?: boolean; error?: string | null; left_out?: number };
      checked_at = typeof parsed.at === "number" ? parsed.at : null;
      ok = parsed.ok === true;
      error = parsed.error ?? null;
      left_out = Number.isSafeInteger(parsed.left_out) && parsed.left_out! > 0 ? parsed.left_out! : 0;
    } catch { /* a corrupt record reads as never checked */ }
  }

  const state: DisclosuresView["state"] = !checked_at ? "never" : !ok ? "failed" : items.length ? "filings" : "empty";
  return { state, checked_at, ok, error, left_out, caveat: CAVEAT, items };
}
