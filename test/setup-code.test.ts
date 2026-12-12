// The setup code box asks phones to capitalise what is typed, and the codes that
// scripts/preview-db.mjs issues are lowercase. A right code must still work.
import { env as rawEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import * as auth from "../src/auth";
import { sha256, type Env } from "../src/util";

const env = rawEnv as unknown as Env;

describe("setup code", () => {
  it("accepts a lowercase code typed in capitals, and only once", async () => {
    await env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('setup_code_hash', ?1)`)
      .bind(await sha256("m4uu-xq2d-drz7")).run();
    await expect(auth.setUp(env, "M4UU-XQ2D-DRZX", "a long enough passphrase")).rejects.toMatchObject({ code: "wrong_code" });
    const cookie = await auth.setUp(env, " M4UU-XQ2D-DRZ7 ", "a long enough passphrase");
    expect(cookie).toMatch(/hub-session=/);
    await expect(auth.setUp(env, "m4uu-xq2d-drz7", "a long enough passphrase")).rejects.toMatchObject({ code: "already_set_up" });
  });
});
