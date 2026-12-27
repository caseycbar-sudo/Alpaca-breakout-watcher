// The hub from the outside: Casey's sign-in, and an AI connecting the way ChatGPT,
// Grok or Claude would (register, ask Casey, get a pass, call tools).
import { env as rawEnv, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { TOOL_NAMES } from "../src/mcp";
import { linkedAgent, sha256 } from "../src/util";

const env = rawEnv as any;
const BASE = "https://hub.test";
const SETUP_CODE = "TIDE-4417-KELP";
const PASSPHRASE = "clam chowder at the sunday market";

const call = (path: string, init: RequestInit = {}) => (exports as any).default.fetch(new Request(BASE + path, { redirect: "manual", ...init }));
const form = (data: Record<string, string | string[]>) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(data)) for (const x of [v].flat()) body.append(k, x);
  return { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: BASE }, body } as RequestInit;
};
const cookiesFrom = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]);

let session = "";
const asCasey = (extra: Record<string, string> = {}) => ({ Cookie: session, ...extra });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  call(path, { method: "POST", headers: asCasey({ "Content-Type": "application/json", "X-Hub": "1", Origin: BASE, ...headers }), body: JSON.stringify(body) });

beforeAll(async () => {
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('setup_code_hash', ?1)`).bind(await sha256(SETUP_CODE)).run();
});

describe("before Casey has set the hub up", () => {
  it("sends visitors to setup and shows nothing", async () => {
    const home = await call("/");
    expect(home.status).toBe(303);
    expect(home.headers.get("Location")).toBe("/setup");
    expect((await call("/api/state")).status).toBe(401);
    expect((await call("/api/bars?symbol=SPY")).status).toBe(401);
    expect((await call("/api/context/policy")).status).toBe(401);
  });

  it("refuses a wrong setup code and a short passphrase", async () => {
    const wrong = await call("/setup", form({ code: "NOPE", passphrase: PASSPHRASE, again: PASSPHRASE }));
    expect(wrong.status).toBe(401);
    const short = await call("/setup", form({ code: SETUP_CODE, passphrase: "short", again: "short" }));
    expect(short.status).toBe(400);
    expect(await short.text()).toMatch(/at least 12 characters/);
  });

  it("refuses a setup form posted from another site", async () => {
    const res = await call("/setup", { ...form({ code: SETUP_CODE, passphrase: PASSPHRASE, again: PASSPHRASE }), headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
  });
});

describe("Casey's door", () => {
  it("sets up once with the code, and the code never works again", async () => {
    const res = await call("/setup", form({ code: SETUP_CODE, passphrase: PASSPHRASE, again: PASSPHRASE }));
    expect(res.status).toBe(303);
    const cookie = res.headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/^__Host-hub-session=[0-9a-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Lax/);
    session = cookie.split(";")[0];
    const again = await call("/setup", form({ code: SETUP_CODE, passphrase: PASSPHRASE, again: PASSPHRASE }));
    expect(again.headers.get("Location")).toBe("/sign-in");
  });

  it("opens the page and the data only with the session", async () => {
    const page = await call("/", { headers: asCasey() });
    expect(page.status).toBe(200);
    expect(page.headers.get("Content-Security-Policy")).toMatch(/default-src 'none'/);
    expect(await page.text()).toContain("Driftline Trading Hub");
    const state = await (await call("/api/state", { headers: asCasey() })).json() as any;
    expect(state.connector_address).toBe(`${BASE}/mcp`);
    expect(state.rules.current.max_per_trade).toBe(40);
    expect(state.connections).toEqual([]);
    const chart = await call("/api/bars?symbol=SPY", {headers:asCasey()});
    expect(chart.status).toBe(200);
    expect((await chart.json() as any).state).toBe("no_key");
    expect((await call("/api/bars?symbol=SPY%26foo", {headers:asCasey()})).status).toBe(400);
    expect((await call("/", { headers: { Cookie: "__Host-hub-session=" + "0".repeat(64) } })).status).toBe(303);
  });

  it("signs in with the passphrase and locks after repeated wrong tries", async () => {
    const good = await call("/sign-in", form({ passphrase: PASSPHRASE, next: "/" }));
    expect(good.status).toBe(303);
    const bad = await call("/sign-in", form({ passphrase: "wrong wrong wrong", next: "/" }));
    expect(bad.status).toBe(401);
    for (let i = 0; i < 8; i++) await call("/sign-in", form({ passphrase: "wrong wrong wrong", next: "/" }));
    const locked = await call("/sign-in", form({ passphrase: PASSPHRASE, next: "/" }));
    expect(locked.status).toBe(429);
    await env.DB.prepare(`DELETE FROM login_attempts`).run();
  });

  it("only redirects back into the hub after sign-in", async () => {
    const res = await call("/sign-in", form({ passphrase: PASSPHRASE, next: "//evil.example/x" }));
    expect(res.headers.get("Location")).toBe("/");
  });

  it("refuses changes that do not come from the hub's own page", async () => {
    const noHeader = await call("/api/chat", { method: "POST", headers: asCasey({ "Content-Type": "application/json" }), body: JSON.stringify({ body: "x" }) });
    expect(noHeader.status).toBe(403);
    const otherSite = await post("/api/chat", { body: "x" }, { Origin: "https://evil.example" });
    expect(otherSite.status).toBe(403);
    const crossSite = await post("/api/chat", { body: "x" }, { "Sec-Fetch-Site": "cross-site" });
    expect(crossSite.status).toBe(403);
    // A real browser sends "Origin: null" on a form post under a strict referrer policy; Sec-Fetch-Site settles it.
    const browserForm = await call("/sign-in", { ...form({ passphrase: PASSPHRASE, next: "/" }), headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "null", "Sec-Fetch-Site": "same-origin" } });
    expect(browserForm.status).toBe(303);
    expect((await post("/api/chat", { body: "hello agents" })).status).toBe(200);
  });
});

// ---- an AI connecting -------------------------------------------------------

const b64url = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function connect(clientName: string, pick: Record<string, string | string[]>) {
  const redirectUri = "https://ai.example/callback";
  const reg = await call("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: clientName, redirect_uris: [redirectUri], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  });
  expect(reg.status).toBe(201);
  const client = (await reg.json()) as any;
  const verifier = "v".repeat(64);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const query = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: "S256", scope: "hub:read", state: "s1", resource: `${BASE}/mcp` });

  const page = await call(`/authorize?${query}`, { headers: asCasey() });
  expect(page.status).toBe(200);
  const html = await page.text();
  const handle = html.match(/name="handle" value="([^"]+)"/)![1].replace(/&#(\d+);/g, (_: string, n: string) => String.fromCharCode(Number(n)));
  const jar = [session, ...cookiesFrom(page)].join("; ");
  const decided = await call("/authorize", { ...form({ handle, decision: "approve", ...pick }), headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: BASE, Cookie: jar } });
  return { client, redirectUri, verifier, html, decided };
}

async function token(c: { client: any; redirectUri: string; verifier: string; decided: Response }) {
  const back = new URL(c.decided.headers.get("Location")!);
  const res = await call("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, client_id: c.client.client_id, redirect_uri: c.redirectUri, code_verifier: c.verifier, resource: `${BASE}/mcp` }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as any).access_token as string;
}

let rpcId = 0;
async function mcp(access: string | null, method: string, params: unknown = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" };
  if (access) headers.Authorization = `Bearer ${access}`;
  const res = await call("/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  if (res.status !== 200) return { status: res.status, headers: res.headers, body: null as any };
  const text = await res.text();
  const payload = text.startsWith("{") ? text : text.split("\n").filter((l: string) => l.startsWith("data:")).map((l: string) => l.slice(5)).pop()!;
  return { status: 200, headers: res.headers, body: JSON.parse(payload) };
}
const tool = async (access: string, name: string, args: unknown = {}) => {
  const res = await mcp(access, "tools/call", { name, arguments: args });
  const result = res.body.result;
  const text = result.content[0].text as string;
  return { isError: !!result.isError, text, data: result.isError ? null : JSON.parse(text) };
};

describe("the AI door", () => {
  let grok = "";
  let readOnly = "";

  it("turns away anything without a pass, and says where to get one", async () => {
    const res = await mcp(null, "tools/list");
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toMatch(/resource_metadata=/);
    expect((await mcp("not-a-real-token", "tools/list")).status).toBe(401);
    const meta = (await (await call("/.well-known/oauth-authorization-server")).json()) as any;
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(meta.registration_endpoint).toBe(`${BASE}/oauth/register`);
  });

  it("will not show the approval page to anyone but Casey", async () => {
    const reg = await call("/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "X", redirect_uris: ["https://ai.example/callback"], token_endpoint_auth_method: "none" }) });
    const client = (await reg.json()) as any;
    const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: "https://ai.example/callback", code_challenge: "c".repeat(43), code_challenge_method: "S256", resource: `${BASE}/mcp` });
    const res = await call(`/authorize?${q}`);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toMatch(/^\/sign-in\?next=/);
  });

  it("shows Casey who is asking, escaped, and connects with the name he picks", async () => {
    const c = await connect(`<img src=x onerror=alert(1)> Totally Claude`, { agent: "grok", scope: ["hub:chat", "hub:log", "hub:snapshot"] });
    expect(c.html).not.toContain("<img src=x");
    expect(c.html).toContain("ai.example");
    expect(c.decided.status).toBe(302);
    expect(c.decided.headers.get("Location")).toMatch(/^https:\/\/ai\.example\/callback\?/);
    grok = await token(c);

    const me = await tool(grok, "start_here");
    expect(me.data.you.name).toBe("Grok"); // the name Casey chose, not the one the app claimed
    expect(me.data.unread_chat_messages).toBeGreaterThan(0);
  });

  it("offers exactly the agreed tools, and none that can trade, approve or change rules", async () => {
    const list = await mcp(grok, "tools/list");
    const names = list.body.result.tools.map((t: any) => t.name).sort();
    expect(names).toEqual([...TOOL_NAMES].sort());
    expect(names.some((n: string) => /order|trade|buy|sell|cancel|approve|authorize|rule_change|set_rules/.test(n))).toBe(false);
  });

  it("shares project jobs through both authenticated doors", async () => {
    const job = await tool(grok, "create_task", { title: "Inspect mobile layout", description: "Review the Hub jobs page.", acceptance: "Record concrete defects or verified behavior.", owner_id: "grok", reviewer_id: "chatgpt", next_action: "Open the jobs page.", idempotency_key: "http-job" });
    expect(job.isError).toBe(false);
    const id = job.data.task.id;
    const state = await (await call("/api/state", {headers: asCasey()})).json() as any;
    expect(state.jobs.tasks.some((t:any)=>t.id===id)).toBe(true);
    expect((await call(`/api/tasks/${id}`)).status).toBe(401);
    expect((await post(`/api/tasks/${id}`, {action:"cancel",expected_version:1,note:"test"},{Origin:"https://evil.example"})).status).toBe(403);
    const started = await tool(grok, "update_task", {id,expected_version:1,action:"start",note:"Read the implementation.",next_action:"Test the phone layout."});
    expect(started.data.task.status).toBe("in_progress");
    const listed = await tool(grok, "list_tasks", {owner_id:"grok"});
    expect(listed.data.tasks.some((t:any)=>t.id===id)).toBe(true);
    expect((await tool(grok,"get_task",{id})).data.history).toHaveLength(2);
    const canceled = await post(`/api/tasks/${id}`, {action:"cancel",expected_version:2,note:"HTTP integration test completed."});
    expect(canceled.status).toBe(200);
  });

  it("lets a connected AI read, post, report and plan under its own name", async () => {
    const chat = await tool(grok, "read_chat");
    expect(chat.data.messages.some((m: any) => m.body === "hello agents" && m.from === "Casey")).toBe(true);
    const posted = await tool(grok, "post_message", { body: "Grok here, connected.", idempotency_key: "first" });
    expect(posted.data.from).toBe("Grok");
    const twice = await tool(grok, "post_message", { body: "Grok here, connected.", idempotency_key: "first" });
    expect(twice.data.id).toBe(posted.data.id);

    const snap = await tool(grok, "report_snapshot", { source: "Robinhood agent connection", total_value: 208, cash: 162, buying_power: 162, positions: [{ symbol: "QQQ", quantity: 0.026 }], open_orders: [] });
    expect(snap.data.board.snapshot.reported_by).toBe("Grok");

    const plan = await tool(grok, "save_plan", { symbol: "SPY", what_we_see: "Test of the plumbing", entry_price: 500, stop_price: 495, target_price: 510, size_dollars: 20 });
    expect(plan.data.plan.author_name).toBe("Grok");
    const big = await tool(grok, "save_plan", { symbol: "SPY", what_we_see: "Too big", size_dollars: 500 });
    expect(big.isError).toBe(true);
    expect(big.text).toMatch(/^over_limit/);
    const self = await tool(grok, "review_plan", { id: plan.data.plan.id, verdict: "reviewed" });
    expect(self.text).toMatch(/^own_plan/);

    const state = (await (await call("/api/state", { headers: asCasey() })).json()) as any;
    expect(state.connections.map((c: any) => c.agent_name)).toEqual(["Grok"]);
    expect(state.connections[0].last_seen).toBeGreaterThan(0);
    expect(state.unread).toBeGreaterThan(0);
    const riskBoard = await tool(grok, "get_board");
    expect(riskBoard.data.risk_status).toEqual(state.board.risk_status);
    expect(state.board.risk_status.state).toBe("risk_unverified");
    expect((await tool(grok, "start_here")).data.risk_status).toEqual(state.board.risk_status);
  });

  it("holds a read-only AI to reading", async () => {
    const c = await connect("ChatGPT", { agent: "chatgpt" }); // Casey unticked everything but reading
    readOnly = await token(c);
    const historicalBoard = await tool(readOnly, "get_board");
    expect(historicalBoard.isError).toBe(false);
    expect(Array.isArray(historicalBoard.data.historical_details)).toBe(true);
    expect(Array.isArray(historicalBoard.data.historical_notices)).toBe(true);
    for (const [name, args] of [
      ["post_message", { body: "hi" }],
      ["report_snapshot", { source: "x" }],
      ["save_plan", { symbol: "SPY", what_we_see: "x" }],
      ["ask_casey", { question: "May I?" }],
    ] as const) {
      const res = await tool(readOnly, name, args);
      expect(res.isError, name).toBe(true);
      expect(res.text, name).toMatch(/^not_permitted/);
    }
  });

  it("names a custom AI the way Casey typed it", async () => {
    const c = await connect("Some App", { agent: "other", agent_other: "Gemini", scope: ["hub:chat"] });
    const access = await token(c);
    expect((await tool(access, "start_here")).data.you).toMatchObject({ name: "Gemini", id: "gemini" });
  });

  it("treats Grok bot as Grok, for a new connection and one approved before the link", async () => {
    const before = await tool(grok, "create_task", { title: "Linked identity", description: "Test", acceptance: "Test", owner_id: "", reviewer_id: "chatgpt", next_action: "Accept", idempotency_key: "linked-job" });
    await env.DB.prepare("UPDATE tasks SET owner_id='grok', status='proposed' WHERE id=?1").bind(before.data.task.id).run();
    const c = await connect("Some bot", { agent: "other", agent_other: "Grok bot", scope: ["hub:chat", "hub:log"] });
    const access = await token(c);
    expect((await tool(access, "start_here")).data.you).toMatchObject({ name: "Grok", id: "grok" });
    const accepted = await tool(access, "update_task", { id: before.data.task.id, expected_version: before.data.task.version, action: "accept", note: "Taking it." });
    expect(accepted.data.task).toMatchObject({ owner_id: "grok", status: "ready" });
    expect(linkedAgent("grok-bot", "Grok bot")).toEqual({ id: "grok", name: "Grok" });
    expect(linkedAgent("gemini", "Gemini")).toEqual({ id: "gemini", name: "Gemini" });
    expect(linkedAgent("constructor", "Constructor")).toEqual({ id: "constructor", name: "Constructor" });
    // Leave one Grok connection behind, so the disconnect test below still means what it says.
    const state = (await (await call("/api/state", { headers: asCasey() })).json()) as any;
    const groks = state.connections.filter((x: any) => x.agent_id === "grok");
    expect(groks).toHaveLength(2);
    const added = groks.find((g: any) => g.may.length === 3)!; // read, chat and log; the first Grok has all four
    expect((await post(`/api/connections/${added.grant_id}/disconnect`, {})).status).toBe(200);
    expect((await mcp(access, "tools/list")).status).toBe(401);
    expect((await mcp(grok, "tools/list")).status).toBe(200);
  });

  it("does nothing when Casey says no", async () => {
    const reg = await call("/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Nope", redirect_uris: ["https://ai.example/callback"], token_endpoint_auth_method: "none" }) });
    const client = (await reg.json()) as any;
    const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: "https://ai.example/callback", code_challenge: "c".repeat(43), code_challenge_method: "S256", state: "z", resource: `${BASE}/mcp` });
    const page = await call(`/authorize?${q}`, { headers: asCasey() });
    const handle = (await page.text()).match(/name="handle" value="([^"]+)"/)![1].replace(/&#(\d+);/g, (_: string, n: string) => String.fromCharCode(Number(n)));
    const res = await call("/authorize", { ...form({ handle, decision: "deny" }), headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: BASE, Cookie: [session, ...cookiesFrom(page)].join("; ") } });
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("Location")!).searchParams.get("error")).toBe("access_denied");
  });

  it("cuts an AI off the moment Casey disconnects it", async () => {
    const state = (await (await call("/api/state", { headers: asCasey() })).json()) as any;
    const target = state.connections.find((c: any) => c.agent_id === "grok");
    expect((await post(`/api/connections/${target.grant_id}/disconnect`, {})).status).toBe(200);
    expect((await mcp(grok, "tools/list")).status).toBe(401);
    expect((await tool(readOnly, "create_task", {title:"No access",description:"Test",acceptance:"Test",next_action:"Test",idempotency_key:"readonly-job"})).isError).toBe(true);
    expect((await mcp(readOnly, "tools/list")).status).toBe(200); // the others are untouched
  });

  it("lets Casey approve a reviewed plan, answer a question and export everything", async () => {
    const state = (await (await call("/api/state", { headers: asCasey() })).json()) as any;
    const plan = state.plans[0];
    expect((await post(`/api/plans/${plan.id}/approve`, {})).status).toBe(409); // not reviewed yet
    // Master build: the state carries the pre-trade gate, the journal and the market strip.
    expect(state).toHaveProperty("plan_gates");
    expect(state).toHaveProperty("journal");
    expect(Array.isArray(state.news_keywords)).toBe(true)
    const kw = await post("/api/keywords", { words: [" FDA ", "fda", "contract", 7, ""] });
    expect(kw.status).toBe(200);
    expect(((await kw.json()) as any).words).toEqual(["fda", "contract"]);
    expect((await post(`/api/plans/${plan.id}/decline`, {})).status).toBe(200);
    const dump = await call("/api/export", { headers: asCasey() });
    const text = await dump.text();
    expect(dump.headers.get("Content-Disposition")).toMatch(/attachment/);
    expect(text).toContain("hello agents");
    expect(text).not.toMatch(/pbkdf2|token_hash|passphrase"/);
  });

  // The rule that only Casey may reclassify a record is only a rule if he has a
  // door to do it through. Without this route the AIs are blocked and so is he,
  // and the two holdings he already owns stay flagged forever. Job #15.
  it("gives Casey, and only Casey, a way to say he already owns something", async () => {
    const state = (await (await call("/api/state", { headers: asCasey() })).json()) as any;
    const plan = state.plans[0];

    const signedOut = await call(`/api/plans/${plan.id}/record-kind`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({ record_kind: "existing_holding" }),
    });
    expect(signedOut.status).toBe(401);

    expect((await post(`/api/plans/${plan.id}/record-kind`, { record_kind: "nonsense" })).status).toBe(400);

    // A holding without the broker facts behind it is refused, whoever files it.
    expect((await post(`/api/plans/${plan.id}/record-kind`, { record_kind: "existing_holding" })).status).toBe(400);

    const res = await post(`/api/plans/${plan.id}/record-kind`, { record_kind: "existing_holding", quantity: 2, average_cost: 31.4, observed_at: Date.now() - 30_000, observed_source: "snapshot #37, Robinhood read" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).plan.record_kind).toBe("existing_holding");

    const back = await post(`/api/plans/${plan.id}/record-kind`, { record_kind: "trade_plan" });
    expect(((await back.json()) as any).plan.record_kind).toBe("trade_plan");
    // The website's "I already own this" form sends the time as a date string, not
    // milliseconds. That used to read as missing, so the button always failed.
    const observed = Date.now() - 120_000;
    const fromForm = await post(`/api/plans/${plan.id}/record-kind`, { record_kind: "existing_holding", quantity: 2, average_cost: 31.4, observed_at: new Date(observed).toISOString(), observed_source: "Robinhood app" });
    expect(fromForm.status).toBe(200);
    const saved = ((await fromForm.json()) as any).plan;
    expect(saved.record_kind).toBe("existing_holding");
    expect(saved.observed_at).toBe(observed);

    const future = await post(`/api/plans/${plan.id}/record-kind`, { record_kind: "existing_holding", quantity: 2, average_cost: 31.4, observed_at: new Date(Date.now() + 3_600_000).toISOString(), observed_source: "Robinhood app" });
    expect(future.status).toBe(400);
  });
});
