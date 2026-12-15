import { test, assert } from "vitest";
import { budgetReplay } from "../src/research";

const row = { date: "2026-11-18", entry_time: "2026-11-18T10:00:00-05:00",
  symbol: "BBB", setup: "A", entry: 10, exit: 11, r_multiple: 1 };
const report = {
  schema_version: 2,
  patterns: { unseen_range: [row.date, row.date], baseline: { unseen: { n: 3, total_r: 1 } } },
  trade_ledger: [row, { ...row, symbol: "AAA", exit: 9, r_multiple: -1 },
    { ...row, entry_time: "2026-11-18T09:45:00-05:00", entry: 40, exit: 41 }]
};
test("budget skips unaffordable entries, breaks ties by symbol and charges both sides", () => {
  const result = budgetReplay(report);
  assert.equal(result?.trades, 1);
  assert.equal(result?.net, -3.02);
  assert.equal(result?.without_worst, null);
  assert.deepEqual(result, budgetReplay({ ...report, trade_ledger: [...report.trade_ledger].reverse() }));
});
test("missing, duplicate or inconsistent held-out data suppresses the result", () => {
  const [first, second] = report.trade_ledger;
  for (const trade_ledger of [[first], [first, second, first], [first, second, { ...row, symbol: "CCC", r_multiple: 0 }]]) {
    assert.equal(budgetReplay({ ...report, trade_ledger }), null);
  }
});
