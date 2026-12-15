import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const source = app.slice(app.indexOf("function simulateScan("), app.indexOf("let simulation = null;"));
const step = new Function(source + "\nreturn simulateScan;")();
const now = Date.parse("2026-12-14T16:00:00Z");
const iso = ms => new Date(ms).toISOString();
const scan = {
  market: { is_open: true }, arrived_via: "posted by the watcher", stale: false,
  generated_at: iso(now - 60000), received_at: now - 10000,
  candidates: [{ symbol: "TST", technical_stop: 9.90, price: 10 }]
};
function ticks(at, bid = 9.99) {
  return { state: "ok", session_open_by_clock: true, fetched_at: iso(at),
    session_close: "2026-12-14T21:00:00Z",
    tiles: [{ symbol: "TST", stale: false, quote_at: iso(at), bid, ask: bid + 0.01 }] };
}
const opened = step(null, scan, ticks(now), now);
test("entry uses ask and includes the entry fee within the cap", () => {
  assert.equal(opened.entry, 1000);
  assert.equal(opened.shares, 3);
  assert.equal(opened.stop, 990);
});
test("a gap through the stop uses the observed bid even if the scanner has moved on", () => {
  const closed = step(opened, null, ticks(now + 15000, 9.80), now + 15000);
  assert.equal(closed.net, -62);
  assert.equal(step(closed, scan, ticks(now + 30000), now + 30000), closed);
});
test("target requires a bid and accounts for both fees", () => {
  const held = step(opened, scan, ticks(now + 15000, 10.49), now + 15000);
  assert.equal(held.finished, undefined);
  assert.equal(step(held, scan, ticks(now + 30000, 10.50), now + 30000).net, 148);
});
test("missing observations leave the result unknown", () => {
  const ended = step(opened, scan, ticks(now + 60000, 11), now + 60000);
  assert.equal(ended.finished, true);
  assert.equal(ended.net, undefined);
});
test("closed, stale, future, pre-receipt and invalid quotes cannot open", () => {
  for (const overrides of [{ stale: true }, { quote_at: iso(now + 1) },
    { quote_at: iso(scan.received_at) }, { ask: 10.01 }, { bid: 11 }, { bid: null }]) {
    const feed = ticks(now);
    Object.assign(feed.tiles[0], overrides);
    assert.equal(step(null, scan, feed, now).entry, undefined);
  }
  assert.equal(step(null, scan, { state: "closed" }, now).entry, undefined);
  for (const overrides of [{ received_at: null }, { candidates: [] }, { stale: true },
    { arrived_via: "published with the nightly lab run" }]) {
    assert.equal(step(null, { ...scan, ...overrides }, ticks(now), now).entry, undefined);
  }
});
test("last five minutes close an existing example and prevent entry", () => {
  const at = Date.parse("2026-12-14T20:55:00Z");
  const late = { ...scan, received_at: at - 1000, generated_at: iso(at - 30000) };
  assert.equal(step(null, late, ticks(at), at).entry, undefined);
  assert.equal(step({ ...opened, last: at - 15000 }, late, ticks(at), at).net, -5);
});
