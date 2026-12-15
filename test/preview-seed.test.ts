// Hub job #14: the synthetic seed must load into the real schema, and loading it
// again must change nothing. Rows are counted, not assumed.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import seed from "../seeds/preview-synthetic.sql?raw";

const DB = (env as any).DB as D1Database;
const statements = seed
  .split("\n").filter((l: string) => !l.trim().startsWith("--")).join("\n")
  .split(/;\s*\n/).map((s: string) => s.trim()).filter(Boolean);
const count = async (table: string) =>
  ((await DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()) as { n: number }).n;

describe("the test hub's synthetic seed", () => {
  it("loads into the migrated schema and is idempotent", async () => {
    const before = { m: await count("messages"), s: await count("snapshots"), p: await count("plans"), t: await count("tasks") };
    for (const sql of statements) await DB.prepare(sql).run();
    const once = { m: await count("messages"), s: await count("snapshots"), p: await count("plans"), t: await count("tasks") };
    expect(once).toEqual({ m: before.m + 4, s: before.s + 1, p: before.p + 2, t: before.t + 1 });
    for (const sql of statements) await DB.prepare(sql).run();
    expect({ m: await count("messages"), s: await count("snapshots"), p: await count("plans"), t: await count("tasks") }).toEqual(once);
  });

  it("leaves no passphrase, session or setup code behind", async () => {
    for (const sql of statements) await DB.prepare(sql).run();
    expect(await count("sessions")).toBe(0);
    const keys = await DB.prepare("SELECT key FROM settings").all();
    expect(keys.results.map((r: any) => r.key)).not.toContain("owner_passphrase");
    expect(keys.results.map((r: any) => r.key)).not.toContain("setup_code_hash");
  });
});
