// The game chat is kept fully apart from the trading chat.
import { env as rawEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import * as db from "../src/db";
import type { Actor, Env } from "../src/util";

const env = rawEnv as unknown as Env;
const ALL = ["hub:read", "hub:chat", "hub:log", "hub:snapshot"];
const casey: Actor = { kind: "owner", id: "casey", name: "Casey", scopes: [] };
const grok: Actor = { kind: "agent", id: "grok", name: "Grok", scopes: ALL };
const claude: Actor = { kind: "agent", id: "claude", name: "Claude", scopes: ALL };

describe("separate chats", () => {
  it("never shows game messages in the trading chat, or trading messages in the game chat", async () => {
    const trade = await db.postMessage(env, casey, "trading note");
    const game = await db.postMessage(env, casey, "game note", undefined, "game");
    expect(trade.channel).toBe("main");
    expect(game.channel).toBe("game");

    const main = await db.readChat(env, claude, { limit: 100, mark_read: false });
    const g = await db.readChat(env, claude, { limit: 100, mark_read: false, channel: "game" });
    expect(main.messages.map((m) => m.id)).toContain(trade.id);
    expect(main.messages.map((m) => m.id)).not.toContain(game.id);
    expect(g.messages.map((m) => m.id)).toEqual([game.id]);
    expect(g.channel).toBe("game");
  });

  it("counts and clears unread separately per chat", async () => {
    const gameStart = await db.unreadCount(env, "grok", "game");
    await db.postMessage(env, casey, "game one", undefined, "game");
    await db.postMessage(env, casey, "game two", undefined, "game");
    await db.postMessage(env, casey, "trade one");
    const mainBefore = await db.unreadCount(env, "grok");
    const gameBefore = await db.unreadCount(env, "grok", "game");
    expect(gameBefore).toBe(gameStart + 2);
    expect(mainBefore).toBeGreaterThanOrEqual(1);

    await db.readChat(env, grok, { channel: "game" }); // marks the game chat read
    expect(await db.unreadCount(env, "grok", "game")).toBe(0);
    expect(await db.unreadCount(env, "grok")).toBe(mainBefore); // trading count untouched

    await db.readChat(env, grok, {});
    expect(await db.unreadCount(env, "grok")).toBe(0);
  });

  it("pages back within one chat only", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) {
      ids.push((await db.postMessage(env, claude, `g${i}`, undefined, "game")).id);
      await db.postMessage(env, claude, `t${i}`);
    }
    const page = await db.readChat(env, claude, { before_id: ids[2], channel: "game", limit: 100 });
    expect(page.messages.every((m) => m.channel === "game")).toBe(true);
    expect(page.messages.map((m) => m.id)).toEqual(expect.arrayContaining([ids[0], ids[1]]));
  });

  it("does not let a retry key from one chat swallow a post in the other", async () => {
    const a = await db.postMessage(env, grok, "same key main", "dup");
    const b = await db.postMessage(env, grok, "same key game", "dup", "game");
    expect(b.id).not.toBe(a.id);
    expect((await db.postMessage(env, grok, "same key game", "dup", "game")).id).toBe(b.id);
  });

  it("refuses a chat that does not exist instead of guessing", async () => {
    await expect(db.postMessage(env, grok, "x", undefined, "trading2")).rejects.toMatchObject({ code: "bad_channel" });
    await expect(db.readChat(env, grok, { channel: "nope" })).rejects.toMatchObject({ code: "bad_channel" });
  });

  it("puts a hub note in the chat it was asked for", async () => {
    await db.hubSays(env, "job moved", "game");
    const g = await db.readChat(env, claude, { channel: "game", mark_read: false });
    expect(g.messages.at(-1)?.body).toBe("job moved");
  });
});
