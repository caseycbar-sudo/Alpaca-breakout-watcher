// Driftline Trading Hub: Casey's page.
// Plain JavaScript, no framework, no build step. Everything shown comes from /api/state.
// Anything typed by an AI is escaped before it reaches the page.

(() => {
  "use strict";

  const view = document.getElementById("view");
  if (!view) return; // sign-in and setup pages load the stylesheet only

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const TABS = ["today", "lab", "jobs", "chat", "trades", "more", "research", "rules", "ais"];

  let S = null; // latest state from the server
  let labRefreshRunning = false;
  let HEALTH = null, HEALTH_AT = 0, HEALTH_OPEN = null; // "Is everything working?", see pollHealth
  let TICKS = null, TICKS_AT = 0; const TICK_HIST = {}; // 15-second market data, see pollTicks
  let tab = TABS.includes(sessionStorage.getItem("tab")) ? sessionStorage.getItem("tab") : "today";
  let olderChat = []; // pages loaded with "Show earlier messages"
  // Two chats: "main" is trading, "game" is Casey's game project. They never mix.
  let chatChannel = sessionStorage.getItem("chatChannel") === "game" ? "game" : "main";
  let chatVisit = 0; // goes up on every switch, so a page asked for before it is dropped
  const curChat = () => (chatChannel === "game" ? S.game_chat : S.chat) || { messages: [], has_older: false };
  const curUnread = () => (chatChannel === "game" ? S.game_unread : S.unread) || 0;
  let hasOlder = false;
  let lastRendered = { key: "", tab: "" };
  let openHistories = new Set();
  let historyCache = {};
  let expandedMessages = new Set();
  let researchSymbol = "";
  let researchCategory = "all";
  let researchCostDraft = null;
  let researchCostResult = "";
  let researchPolicy = null;

  // ------------------------------------------------------------ helpers

  async function api(path, body) {
    const opts = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", "X-Hub": "1" }, body: JSON.stringify(body) };
    const res = await fetch(path, { credentials: "same-origin", ...opts });
    if (res.status === 401) {
      location.href = "/sign-in";
      throw new Error("Signed out");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "That did not work. Try again.");
    return data;
  }

  let toastTimer;
  function toast(text, bad) {
    document.querySelectorAll(".toast").forEach((t) => t.remove());
    const el = document.createElement("div");
    el.className = "toast" + (bad ? " bad" : "");
    el.setAttribute("role", "status");
    el.textContent = text;
    document.body.appendChild(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), bad ? 6000 : 2600);
  }

  const money = (n) => (n === null || n === undefined ? null : (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const price = (n) => (n === null || n === undefined ? "Not set" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }));

  function ago(ms) {
    if (!ms) return "never";
    const mins = Math.max(0, Math.round((S.server_time - ms) / 60000));
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} hr ago`;
    const days = Math.floor(hours / 24);
    return `${days} day${days === 1 ? "" : "s"} ago`;
  }

  function clock(ms) {
    const d = new Date(ms);
    const sameDay = new Date(S.server_time).toDateString() === d.toDateString();
    const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return sameDay ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
  }

  function shortDate(text) {
    if (!text) return "Not set";
    const m = String(text).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return text;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString([], { month: "short", day: "numeric" });
  }

  const count = (n, one, many) => `${n === 1 ? "One" : n} ${n === 1 ? one : many}`;

  // Words Casey can tap for a plain explanation.
  const GLOSSARY = {
    "total value": ["Total value", "Everything in the account added together: cash plus what your shares are worth right now. It moves all day as prices move."],
    cash: ["Cash", "Money in the account that is not in any stock. This is what you can actually spend on a new trade."],
    "buying power": ["Buying power", "How much the broker says you could buy right now. In an account with no borrowing it should equal your cash. If it is ever higher than cash, borrowed money may be available, and the hub will flag it."],
    today: ["Today's change", "How much the account is up or down since the last market close, as the AI saw it when it checked. It is a snapshot, not a live number."],
    position: ["Position", "A stock or fund you currently own. Two positions means you own two different things at once."],
    stop: ["Stop order", "An order that sits at the broker and sells automatically if the price falls to a level you chose. It limits a loss while nobody is watching. It does not guarantee the price: if the stock drops suddenly, it can sell lower than the level."],
    "limit order": ["Limit order", "An order to buy only at your price or better. It waits at the broker until the price gets there. Reaching the price does not guarantee it fills."],
    "daily stop": ["Daily stop", "Your rule that once the account is down a set amount on the day, no new orders go in until tomorrow. It is checked when an AI looks, not every second, so it limits new trades but cannot cap a loss by itself."],
    snapshot: ["Snapshot", "A reading of your account that an AI took at one moment and reported here. The hub has no live line to the broker, so the board always shows how old the reading is."],
    stale: ["Out of date", "The last account reading is more than two hours old. Treat the numbers as history until an AI reports a fresh one."],
    plan: ["Trade plan", "A written idea for one trade: what to buy, at what price, where to take profit, where to get out if wrong, and how much to put in. It is posted before anything is bought."],
    review: ["Review", "A second AI checks a plan before it reaches you. The one who wrote a plan cannot review it. A review is advice to you, not permission to trade."],
    approve: ["Your approval", "Only you can approve a plan, and only from this page. Your approval covers the plan exactly as written. If the price, size or stock changes afterward, the approval is cleared and it comes back to you."],
    fill: ["Fill", "When an order actually goes through at the broker. An order can fill fully, partly, or not at all."],
    engine: ["Trading engine", "A program that would watch prices all day and place orders by fixed rules. None is running. Nothing in this hub can place an order."],
    connector: ["Connector", "The door your AIs use to reach this hub. Each AI has its own pass that you approved, and you can cut off any one of them at any time."],
  };
  const term = (key, text) => `<button type="button" class="term" data-term="${esc(key)}">${esc(text ?? GLOSSARY[key][0].toLowerCase())}</button>`;

  function openSheet(title, html) {
    $("#sheet-title").textContent = title;
    $("#sheet-body").innerHTML = html;
    $("#sheet").hidden = false;
    $("#sheet-close").focus();
  }
  $("#sheet-close").addEventListener("click", () => ($("#sheet").hidden = true));
  // Forms opened in the sheet live outside the main view, so they need their own listener.
  $("#sheet-body").addEventListener("submit", async (e) => {
    const form = e.target;
    if (form.id !== "holding-form") return;
    e.preventDefault();
    const shown = form.querySelector(".form-error");
    // Inline only: a toast here sat on top of the submit button on a phone.
    const say = (text) => { shown.textContent = text; shown.hidden = false; shown.scrollIntoView({ block: "nearest" }); };
    const result = holdingPayload(Object.fromEntries(new FormData(form)), Date.now());
    if (result.error) return say(result.error);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api(`/api/plans/${encodeURIComponent(form.dataset.plan)}/record-kind`, result.body);
      $("#sheet").hidden = true;
      toast("Recorded as something you already own");
      await refresh(true);
    } catch (err) {
      say(err.message);
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  });
  $("#sheet").addEventListener("click", async (e) => {
    if (e.target.id === "sheet") $("#sheet").hidden = true;
    const place = e.target.closest("[data-goto]");
    if (place) return goTo(place.dataset.goto, place.dataset.anchor, place.dataset.fold);
    const button = e.target.closest("[data-confirm-close-signoffs]");
    if (!button) return;
    button.disabled = true; button.textContent = "Closing…";
    const { ready } = closableSignoffs(S.jobs?.approved_in_chat || [], allJobs());
    const { closed, failed } = await closeSignoffs(ready, api);
    $("#sheet").hidden = true;
    await refresh(true).catch(() => {});
    if (!failed.length) toast(`Closed ${closed.length} ${closed.length === 1 ? "job" : "jobs"}`);
    else toast(`Closed ${closed.length}. Not closed: ${failed.map((f) => `#${f.task_id} (${f.why})`).join("; ")}`, true);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") $("#sheet").hidden = true;
  });

  // A small, safe Markdown reader for chat messages. Escapes first, then adds structure.
  function markdown(src) {
    const blocks = [];
    let text = String(src).replace(/```[a-zA-Z0-9]*\n?([\s\S]*?)```/g, (_, code) => {
      blocks.push(`<pre><code>${esc(code.replace(/\n$/, ""))}</code></pre>`);
      return `\u0000${blocks.length - 1}\u0000`;
    });
    const inline = (line) =>
      esc(line)
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>")
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
        .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
    const out = [];
    let list = null;
    let para = [];
    const flushPara = () => {
      if (para.length) out.push(`<p>${para.join("<br>")}</p>`);
      para = [];
    };
    const flushList = () => {
      if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${i}</li>`).join("")}</${list.tag}>`);
      list = null;
    };
    for (const raw of text.split("\n")) {
      const line = raw.trimEnd();
      const code = line.match(/^\u0000(\d+)\u0000$/);
      const head = line.match(/^#{1,6}\s+(.*)$/);
      const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
      const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (code) {
        flushPara(); flushList(); out.push(blocks[Number(code[1])]);
      } else if (!line.trim()) {
        flushPara(); flushList();
      } else if (head) {
        flushPara(); flushList(); out.push(`<h4>${inline(head[1])}</h4>`);
      } else if (bullet || numbered) {
        flushPara();
        const tag = bullet ? "ul" : "ol";
        if (list && list.tag !== tag) flushList();
        list = list || { tag, items: [] };
        list.items.push(inline((bullet || numbered)[1]));
      } else if (/^\s*-{3,}\s*$/.test(line)) {
        flushPara(); flushList();
      } else {
        flushList(); para.push(inline(line));
      }
    }
    flushPara(); flushList();
    return out.join("");
  }

  const AGENT_COLORS = { claude: "#b5651d", chatgpt: "#2a6a4c", grok: "#4b3f8f" };
  const colorFor = (id) => AGENT_COLORS[id] || "#1b6e8c";

  // ------------------------------------------------------------ project jobs
  let jobOwner = "all", jobStatus = "active", extraJobs = [], jobsCursor = null, jobsPaged = false;
  const people = { "": "Unassigned", casey: "Casey", chatgpt: "ChatGPT", claude: "Claude", grok: "Grok" };
  const jobStates = { proposed: "Proposed", ready: "Ready", in_progress: "In progress", blocked: "Blocked", review: "Needs review", done: "Done", canceled: "Canceled" };
  function options(values, selected) { return Object.entries(values).map(([id,label]) => `<option value="${esc(id)}"${id === selected ? " selected" : ""}>${esc(label)}</option>`).join(""); }
  function allJobs() { return [...new Map([...extraJobs, ...(S.jobs?.tasks || [])].map(t=>[t.id,t])).values()]; }
  // Jobs a reviewer approved in chat but nobody marked done. Chat never moves a job.
  function chatSignoffs() { return new Map((S.jobs?.approved_in_chat || []).map((j) => [j.task_id, j])); }
  // Which chat sign-offs Casey can close in one go. Casey can't review a job Casey owns,
  // and the hub refuses to close a job with no evidence, so those stay for a manual look.
  function closableSignoffs(signoffs, jobs) {
    const byId = new Map(jobs.map((t) => [t.id, t]));
    const ready = [], skipped = [];
    for (const s of signoffs) {
      const t = byId.get(s.task_id);
      if (!t) skipped.push({ ...s, why: "isn't loaded on this page, so close it from its own card" });
      else if (t.status !== "review") skipped.push({ ...s, why: "is no longer waiting for review" });
      else if (t.owner_id === "casey") skipped.push({ ...s, why: "is your own job, so a different reviewer must close it" });
      else if (!String(t.evidence || "").trim()) skipped.push({ ...s, why: "has no evidence saved yet" });
      else ready.push({ ...s, version: t.version });
    }
    return { ready, skipped };
  }
  // Close each one as its own save, so one refusal never stops the rest.
  async function closeSignoffs(ready, post) {
    const closed = [], failed = [];
    for (const s of ready) {
      try {
        await post(`/api/tasks/${s.task_id}`, { action: "complete", expected_version: Number(s.version), note: `Signed off by ${s.by} in chat #${s.message_id}. Closed with "Close all".` });
        closed.push(s.task_id);
      } catch (err) { failed.push({ task_id: s.task_id, why: err.message }); }
    }
    return { closed, failed };
  }
  function closeSignoffsSheet() {
    const { ready, skipped } = closableSignoffs(S.jobs?.approved_in_chat || [], allJobs());
    const row = (s, extra = "") => `<li><strong>#${esc(s.task_id)}</strong> ${esc(s.title)} <span class="quiet">· ${esc(s.by)}, chat #${esc(s.message_id)}${extra}</span></li>`;
    openSheet("Close jobs approved in chat", `
      ${ready.length ? `<p>These ${ready.length === 1 ? "job was" : `${ready.length} jobs were`} approved in chat by the reviewer. Closing marks ${ready.length === 1 ? "it" : "them"} done, with a note saying who approved ${ready.length === 1 ? "it" : "them"} and where.</p><ul class="signoff-list">${ready.map((s) => row(s)).join("")}</ul>` : `<p>None of these can be closed from here.</p>`}
      ${skipped.length ? `<p class="quiet">Left open:</p><ul class="signoff-list">${skipped.map((s) => row(s, ` · ${s.why}`)).join("")}</ul>` : ""}
      <p class="quiet">Read the chat message first if you're unsure. A closed job can't be reopened; a follow-up job would be needed.</p>
      ${ready.length ? `<button type="button" class="btn primary" data-confirm-close-signoffs>Close ${ready.length} ${ready.length === 1 ? "job" : "jobs"}</button>` : ""}`);
  }
  function jobStats() {
    const signed = chatSignoffs().size;
    const closable = signed ? closableSignoffs(S.jobs?.approved_in_chat || [], allJobs()).ready.length : 0;
    return `${signed ? `<p class="banner job-signoff-note"><strong>${signed} ${signed === 1 ? "job was" : "jobs were"} already approved in chat</strong> but never marked done, so ${signed === 1 ? "it still waits" : "they still wait"} under Needs review.</p>${closable ? `<button type="button" class="btn primary job-signoff-close" data-close-signoffs>Close ${closable === signed ? "all " : ""}${closable} approved ${closable === 1 ? "job" : "jobs"}…</button>` : ""}` : ""}`;
  }
  function jobCard(t) {
    const actions = { handoff: "Propose a handoff", cancel: "Cancel task" };
    if (t.status === "proposed" && (!t.owner_id || t.owner_id === "casey")) actions.accept = "Accept this task myself";
    if (t.owner_id === "casey") {
      if (["ready","blocked"].includes(t.status)) actions.start = "Start work";
      if (t.status === "in_progress") { actions.progress = "Record progress"; actions.submit = "Submit evidence for review"; }
      if (["ready","in_progress","blocked"].includes(t.status)) actions.block = "Record a blocker";
    }
    if (t.status === "review" && t.owner_id !== "casey") { actions.complete = "Review and mark done"; actions.rework = "Request changes"; }
    const closed = ["done","canceled"].includes(t.status);
    const signoff = t.status === "review" ? chatSignoffs().get(t.id) : null;
    return `<article class="job-card" data-status="${esc(t.status)}" id="job-${t.id}">
      <div class="job-card-top"><span class="job-tag">#${t.id} · ${esc(t.project)}</span><span class="priority ${esc(t.priority)}">${esc(t.priority)}</span></div>
      <h3>${esc(t.title)}</h3>
      <div class="job-meta">
        <strong class="status-pill ${esc(t.status)}">${esc(jobStates[t.status])}</strong>
        <span class="who"><i class="av av-${esc(t.owner_id || "casey")}">${esc((people[t.owner_id] || "Casey").slice(0, 1))}</i>${esc(people[t.owner_id] || t.owner_id || "Casey")}${t.status === "proposed" ? " · not accepted" : ""}</span>
        <span class="who quiet"><i class="av av-${esc(t.reviewer_id || "casey")}">${esc((people[t.reviewer_id] || "Casey").slice(0, 1))}</i>reviews</span>
      </div>
      <p class="job-copy job-next"><strong>Next:</strong> ${esc(t.next_action)}</p>
      ${signoff ? `<p class="banner job-copy job-signoff" data-signoff="${t.id}"><strong>Approved in chat, not closed.</strong> ${esc(signoff.by)} approved this in chat #${esc(signoff.message_id)}, but chat does not close a job. Open “Update or hand off” below and save to mark it done.</p>` : ""}
      ${t.blocker ? `<p class="banner job-copy"><strong>Blocked:</strong> ${esc(t.blocker)}</p>` : ""}
      ${t.stale ? `<p class="meta">No update in over 24 hours. Check whether the owner can continue.</p>` : ""}
      <details class="job-detail"><summary>What this job is${t.dependencies.length ? ", what it depends on" : ""} and how it will be judged</summary>
        <p class="job-copy">${esc(t.description)}</p>
        <h4 class="job-h4">Judged by</h4><p class="job-copy">${esc(t.acceptance)}</p>
        ${t.dependencies.length ? `<p class="meta">Depends on: ${t.dependencies.map(id=>`#${id}`).join(", ")}</p>` : ""}
        ${t.evidence ? `<h4 class="job-h4">Submitted evidence</h4><p class="job-copy">${esc(t.evidence)}</p>` : ""}
      </details>
      ${!closed ? `<details><summary>Update or hand off</summary>
        <form class="formgrid" data-job-update="${t.id}" data-version="${t.version}">
          <label>Action<select name="action">${options(actions, t.status === "review" && t.owner_id !== "casey" ? "complete" : t.status === "proposed" && (!t.owner_id || t.owner_id === "casey") ? "accept" : "handoff")}</select></label>
          <label>Progress or review note<textarea name="note" maxlength="2000" required rows="2">${signoff ? esc(`Signed off by ${signoff.by} in chat #${signoff.message_id}.`) : ""}</textarea></label>
          <label>Next action (needed except accepting, completing or canceling)<textarea name="next_action" maxlength="1000" rows="2"></textarea></label>
          <label>Blocker (when blocking)<textarea name="blocker" maxlength="2000" rows="2"></textarea></label>
          <label>Evidence (when submitting for review)<textarea name="evidence" maxlength="4000" rows="2" placeholder="Commit, test results, observed behavior, and any limits"></textarea></label>
          <label>New owner (handoffs only)<select name="owner_id">${options(people, "")}</select></label>
          <button class="btn primary" type="submit">Save task update</button>
        </form></details>` : ""}
      <p class="meta">Updated ${esc(ago(t.updated_at))} · version ${t.version} · <button type="button" class="linkish" data-job-history="${t.id}">View history</button></p>
    </article>`;
  }
  function workloadHtml() {
    return `<div class="team-grid">${["chatgpt","claude","grok"].map(id=>{
      const assigned=allJobs().filter(t=>t.owner_id===id && !["done","canceled"].includes(t.status));
      const accepted=assigned.filter(t=>t.status!=="proposed");
      const seen=S.connections.find(c=>c.agent_id===id);
      return `<button type="button" class="team-tile" data-job-owner="${id}" aria-label="Show ${people[id]} jobs">
        <span class="agent-avatar ${id}">${id==="chatgpt"?"Ch":id==="claude"?"Cl":"G"}</span>
        <span class="team-name">${people[id]}<small>${seen?.last_seen ? `Last seen ${esc(ago(seen.last_seen))}` : "Not checked in recently"}</small></span>
        <span class="team-load"><b>${accepted.length}</b> accepted <span>· ${assigned.length-accepted.length} proposed</span></span>
      </button>`;
    }).join("")}</div>`;
  }
  // Job #32. Lifetime points per AI in a fixed order: no ranking, no winner, no
  // streaks. Only confirmed entries count; pending ones are listed separately.
  function scoreboardPanel() {
    const sb = S.scoreboard;
    if (!sb) return "";
    const pts = (n) => `${n > 0 ? "+" : ""}${n}`;
    const tiles = sb.totals.map((t) => `<div class="score-tile"><span class="agent-avatar ${esc(t.ai_id)}">${t.ai_id==="chatgpt"?"Ch":t.ai_id==="claude"?"Cl":"G"}</span>
      <span class="team-name">${esc(t.ai_name)}<small>${t.confirmed_entries} confirmed${t.pending_entries ? ` · ${t.pending_entries} pending, not counted` : ""}</small></span>
      <b class="num">${esc(pts(t.points))}</b></div>`).join("");
    const row = (e) => `<li class="score-entry ${esc(e.status)}">
      <div><b class="num">${esc(pts(e.points))}</b> ${esc(e.ai_name)}: ${esc(e.category_words)}</div>
      <div class="meta">${esc(e.evidence)} · nominated by ${esc(e.nominated_by)} ${esc(ago(e.nominated_at))}${e.confirmed_by ? ` · confirmed by ${esc(e.confirmed_by)}` : ""}${e.status === "reversed" ? ` · reversed: ${esc(e.reversal_reason)}` : e.status === "pending" ? " · pending, does not count yet" : ""}</div>
      <p>${esc(e.note)}</p>
      ${e.status === "pending" && e.nominated_by !== "casey" ? `<form class="score-act" data-score-entry="${e.id}"><input type="hidden" name="action" value="confirm">
        <label>What you checked<input name="note" maxlength="1000" required></label><button class="btn small" type="submit">Confirm</button></form>` : ""}
      ${e.status !== "reversed" ? `<details class="gloss"><summary>Reverse this entry</summary><form class="score-act" data-score-entry="${e.id}"><input type="hidden" name="action" value="reverse">
        <label>Why<input name="reason" maxlength="1000" required></label><button class="btn small" type="submit">Reverse</button></form></details>` : ""}
    </li>`;
    return `<section class="v2-card scoreboard" id="scoreboard"><h2>Scoreboard</h2>
      <p class="sub">Points for checked work, never for trades or profit. An entry counts once someone other than the scored AI and the nominator confirms it.</p>
      <div class="score-grid">${tiles}</div>
      <details class="gloss"><summary>The ledger (${sb.ledger.length})</summary>
        ${sb.ledger.length ? `<ul class="score-ledger">${sb.ledger.map(row).join("")}</ul>` : `<p class="quiet">No entries yet. Everyone starts at zero.</p>`}
        <p class="meta">${sb.categories.map((c) => `${esc(pts(c.points))} ${esc(c.words)}`).join(" · ")}</p>
      </details>
    </section>`;
  }
  // Casey: "hard to find things". The job page opened on a slogan and three tall
  // cards, so the eleventh job was eight screens down. Now each job is one line,
  // grouped by where it stands, and opens in place. Filters are tappable chips.
  const JOB_GROUPS = [["review", "Needs review"], ["blocked", "Blocked"], ["in_progress", "In progress"], ["ready", "Ready to start"], ["proposed", "Proposed, not accepted"], ["done", "Done"], ["canceled", "Canceled"]];
  const openJobs = new Set();
  function jobRow(t) {
    const signoff = t.status === "review" && chatSignoffs().has(t.id);
    const line = t.blocker ? `Blocked: ${t.blocker}` : t.next_action;
    return `<details class="job-row" data-job-row="${t.id}"${openJobs.has(t.id) ? " open" : ""}>
      <summary><span class="jr-dot ${esc(t.status)}" aria-hidden="true"></span>
        <span class="jr-main"><b><span class="jr-id">#${t.id}</span> ${esc(t.title)}</b>
        <small><i class="av av-${esc(t.owner_id || "casey")}" aria-hidden="true">${esc((people[t.owner_id] || "Casey").slice(0, 1))}</i>${esc(people[t.owner_id] || "Unassigned")}${signoff ? ` · <em class="jr-ready">approved in chat</em>` : ""}${t.priority === "high" ? ` · <em class="jr-high">high</em>` : ""} · ${esc(line.length > 90 ? line.slice(0, 88) + "…" : line)}</small></span>
      </summary>
      ${jobCard(t)}
    </details>`;
  }
  function renderJobs() {
    const all = allJobs().sort((a,b)=>({high:0,normal:1,low:2}[a.priority]-{high:0,normal:1,low:2}[b.priority]) || a.id-b.id);
    const jobs = all.filter(t=>(jobOwner === "all" || t.owner_id === jobOwner) && (jobStatus === "all" || (jobStatus === "active" ? !["done","canceled"].includes(t.status) : t.status === jobStatus)));
    const c = S.jobs?.counts || {};
    const open = (c.proposed || 0) + (c.ready || 0) + (c.in_progress || 0) + (c.blocked || 0) + (c.review || 0);
    const chip = (key, label, n) => `<button type="button" class="chip${jobStatus === key ? " on" : ""}" data-deck-job-status="${key}" aria-pressed="${jobStatus === key}">${label}${n !== undefined ? ` <b>${n}</b>` : ""}</button>`;
    const groups = JOB_GROUPS.map(([key, label]) => {
      const rows = jobs.filter((t) => t.status === key);
      return rows.length ? `<h2 class="job-group">${label} <span>${rows.length}</span></h2><div class="job-rows">${rows.map(jobRow).join("")}</div>` : "";
    }).join("");
    return `<section class="section jobs-section"><h1 class="page-title">Jobs</h1>
      <div class="chips" role="group" aria-label="Show jobs">
        ${chip("active", "Open", open)}${chip("review", "Needs review", c.review || 0)}${chip("in_progress", "In progress", c.in_progress || 0)}${chip("blocked", "Blocked", c.blocked || 0)}${chip("done", "Done", c.done || 0)}${chip("all", "All")}
      </div>
      <div class="job-toolbar"><label>Whose jobs<select id="job-owner">${options({all:"Everyone",...people}, jobOwner)}</select></label></div>
      ${jobStats()}
      ${groups || `<div class="empty">No jobs match this view.${S.jobs?.has_more ? " Load more jobs to include the rest of the queue." : ""}</div>`}
      ${(jobsPaged ? jobsCursor : S.jobs?.next_after_id) ? `<button class="btn" id="load-jobs" type="button">Load more jobs</button>` : ""}
      <p class="meta">Showing ${jobs.length} of ${all.length} loaded jobs. Tap a job to see it and update it. All changes stay in each job’s history.</p>
      <details class="gloss job-create" id="job-create"><summary><span aria-hidden="true">＋</span> Create a job</summary><form id="job-form" class="formgrid">
        <label>Job title<input name="title" maxlength="180" required></label>
        <label>Project<input name="project" maxlength="120" value="Hub improvements" required></label>
        <label>What needs doing<textarea name="description" maxlength="4000" rows="3" required></textarea></label>
        <label>How we will know it is done<textarea name="acceptance" maxlength="2000" rows="3" required></textarea></label>
        <div class="pair"><label>Proposed owner<select name="owner_id">${options(people, "")}</select></label><label>Independent reviewer<select name="reviewer_id">${options({"":"Casey",chatgpt:"ChatGPT",claude:"Claude",grok:"Grok"}, "")}</select></label></div>
        <label>Priority<select name="priority">${options({high:"High",normal:"Normal",low:"Low"}, "normal")}</select></label>
        <label>Next concrete action<textarea name="next_action" maxlength="1000" rows="2" required></textarea></label>
        <label>Dependency task numbers, separated by commas<input name="dependencies" inputmode="numeric" placeholder="For example: 1, 2"></label>
        <button class="btn primary" type="submit">Create job proposal</button>
      </form></details>
      <div class="section-heading" id="team-work"><div><h2>Your team’s work</h2></div><span class="quiet small-copy">Tap a teammate to see their jobs</span></div>
      ${workloadHtml()}
      ${scoreboardPanel()}
      <details class="gloss workflow-note"><summary>How work moves</summary><p>Propose → accept → work → review → done. An assignment becomes a commitment when its owner accepts. Completed work needs evidence and an independent review. Agents work when their sessions run; the queue does not keep them online or grant permission for external actions.</p></details>
    </section>`;
  }

  // ------------------------------------------------------------ today

  function needsYou() {
    const questions = S.decisions.open;
    const approvals = S.plans.filter((p) => p.review_state === "reviewed");
    return { questions, approvals, total: questions.length + approvals.length };
  }

  // --- ticker strip -------------------------------------------------------------
  // Prices come from the watcher, which runs every five minutes through the session.
  // They are never live, so the age goes on screen in words and the motion stops when
  // the numbers stop being current. See the note in app.css.
  const STALE_AFTER_S = 15 * 60;

  // Same rule the hub applies server-side: a timestamp without a zone is not a
  // timestamp. Date.parse would happily read it in the viewer's own zone instead.
  function zonedMs(value) {
    if (typeof value !== "string") return null;
    if (!/^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})$/.test(value.trim())) return null;
    const ms = Date.parse(value.trim().replace(" ", "T"));
    return Number.isFinite(ms) ? ms : null;
  }

  function sinceWords(seconds) {
    if (seconds === null) return "at an unrecorded time";
    if (seconds < 90) return "under a minute ago";
    const mins = Math.round(seconds / 60);
    if (mins < 60) return mins + " min ago";
    const hrs = Math.round(mins / 60);
    return hrs < 24 ? hrs + " hr ago" : Math.round(hrs / 24) + " days ago";
  }

  function compactAge(seconds) {
    if (seconds === null) return "no time";
    if (seconds < 60) return seconds + "s";
    const mins = Math.round(seconds / 60);
    if (mins < 60) return mins + "m";
    const hrs = Math.round(mins / 60);
    return hrs < 24 ? hrs + "h" : Math.round(hrs / 24) + "d";
  }

  // Every price carries its own age, always. These four symbols do not refresh together:
  // a crypto snapshot can be twenty minutes behind while an equity is seconds old, so a
  // single age for the whole strip would be wrong for most of it in both directions.
  function tickItem(q) {
    const sym = `<span class="tick-sym">${esc(q.symbol)}</span>`;
    if (!q.available || q.price === null || q.price === undefined) {
      return `<span class="tick">${sym}<span class="tick-none">no price this scan</span></span><span class="tick-sep"></span>`;
    }
    const ms = zonedMs(q.at);
    const age = ms === null ? null : Math.max(0, Math.round((Date.now() - ms) / 1000));
    const old = age === null || age > STALE_AFTER_S;
    const price = Math.abs(q.price) < 1 ? q.price.toFixed(4) : q.price.toFixed(2);
    const c = q.change_pct;
    const dir = c === null || c === undefined ? "flat" : c > 0 ? "up" : c < 0 ? "down" : "flat";
    const glyph = dir === "up" ? "\u25B2" : dir === "down" ? "\u25BC" : "\u2013";
    const chg = c === null || c === undefined ? "" :
      `<span class="tick-chg ${dir}">${glyph} ${Math.abs(c).toFixed(2)}%</span>`;
    return `<span class="tick ${old ? "is-old" : ""}">${sym}<span class="tick-px">${esc(price)}</span>${chg}` +
           `<span class="tick-age">${esc(compactAge(age))}</span></span><span class="tick-sep"></span>`;
  }

  function ticker() {
    const v = S.radar;
    const rows = (v && v.quotes) || [];
    if (!rows.length) return "";

    const readable = rows.filter((q) => q.available && q.price !== null && q.price !== undefined);
    const ages = readable.map((q) => zonedMs(q.at)).filter((ms) => ms !== null)
      .map((ms) => Math.max(0, Math.round((Date.now() - ms) / 1000)));
    const freshest = ages.length ? Math.min(...ages) : null;
    const closed = v.market && v.market.is_open === false;
    // The strip only stops when nothing on it is current. One stale symbol greys out on
    // its own; it does not freeze the whole row, and a fresh symbol never covers for it.
    const allOld = !readable.length || !ages.length || Math.min(...ages) > STALE_AFTER_S;
    const stale = closed || allOld;

    const items = rows.map(tickItem).join("");
    // Doubled so the loop meets itself. The copy is aria-hidden, so a screen reader
    // reads each price once.
    const track = `<div class="ticker-track">${items}<span aria-hidden="true">${items}</span></div>`;

    const lagging = readable.filter((q) => {
      const ms = zonedMs(q.at);
      return ms === null || (Date.now() - ms) / 1000 > STALE_AFTER_S;
    }).map((q) => q.symbol);
    const missing = rows.filter((q) => !q.available).map((q) => q.symbol);

    const bits = [`<span>Each price shows its own age. From the watcher's last scan, not a live feed.</span>`];
    if (closed) bits.push(`<span class="warn">Market closed, so these are the last prices of the session.</span>`);
    else if (allOld) bits.push(`<span class="warn">Nothing here is recent. Treat the whole strip as history.</span>`);
    else if (freshest !== null) bits.push(`<span class="age">Newest ${esc(sinceWords(freshest))}</span>`);
    if (lagging.length) bits.push(`<span class="warn">Behind by more than ${Math.round(STALE_AFTER_S / 60)} min: ${esc(lagging.join(", "))}.</span>`);
    if (missing.length) bits.push(`<span class="warn">No price this scan for ${esc(missing.join(", "))}.</span>`);

    return `<section class="section" aria-label="Prices from the last scan">
      <div class="ticker ${stale ? "is-stale" : ""}">${track}</div>
      <p class="ticker-meta">${bits.join("")}</p>
    </section>`;
  }

  function driftline() {
    if (!S.connections.length) {
      return `<div class="section"><div class="empty">No AI is connected yet. Open the AIs tab to connect Claude, ChatGPT or Grok.</div></div>`;
    }
    const width = Math.max(300, Math.min(680, view.clientWidth || 360));
    const pad = 34;
    const usable = width - pad * 2;
    const mid = 44;
    let d = `M 0 ${mid}`;
    for (let x = 0; x <= width; x += 8) d += ` L ${x} ${(mid + Math.sin(x / 26) * 5 + Math.sin(x / 71) * 3).toFixed(1)}`;
    const seen = S.connections.filter((c) => c.last_seen).map((c) => {
      const mins = Math.max(0, (S.server_time - c.last_seen) / 60000);
      return { ...c, mins, x: pad + usable * (1 - Math.min(mins, 60) / 60) };
    }).sort((a, b) => a.x - b.x);
    // Nudge markers apart so two AIs that checked in together stay readable.
    for (let i = 1; i < seen.length; i++) if (seen[i].x - seen[i - 1].x < 64) seen[i].x = Math.min(width - pad, seen[i - 1].x + 64);
    for (let i = seen.length - 2; i >= 0; i--) if (seen[i + 1].x - seen[i].x < 64) seen[i].x = Math.max(pad, seen[i + 1].x - 64);
    const initials = seen.map((c) => c.agent_name.slice(0, 1).toUpperCase());
    const marks = seen.map((c) => {
      // Claude and ChatGPT share a first letter, so a clash gets two letters.
      const first = c.agent_name.slice(0, 1).toUpperCase();
      const short = initials.filter((i) => i === first).length > 1 ? first + c.agent_name.slice(1, 2).toLowerCase() : first;
      const label = c.mins < 1 ? "now" : c.mins >= 60 ? "over 1 hr" : `${Math.round(c.mins)} min`;
      // The outer group places the marker; the inner one carries the one-time entrance motion.
      return `<g transform="translate(${c.x.toFixed(1)} ${mid})"><g class="who">
        <circle r="15" fill="${colorFor(c.agent_id)}"></circle>
        <text>${esc(short)}</text>
        <text class="tag" y="31">${esc(c.agent_name)}</text>
        <text class="tag" y="46" fill-opacity="0.7">${label}</text>
      </g></g>`;
    }).join("");
    const waiting = S.connections.filter((c) => !c.last_seen).map((c) => c.agent_name);
    const key = waiting.length ? `${waiting.join(" and ")} ${waiting.length === 1 ? "is" : "are"} connected but ${waiting.length === 1 ? "has" : "have"} not checked in yet.` : "";
    return `<div class="driftline" aria-label="When each AI last checked in">
      <svg width="${width}" height="96" viewBox="0 0 ${width} 96" role="img" aria-label="${esc(seen.map((c) => `${c.agent_name} ${ago(c.last_seen)}`).join(", ") || "No AI has checked in yet")}">
        <path class="wave" d="${d}"></path>
        <text class="tick" x="${pad - 22}" y="14">an hour ago</text>
        <text class="tick" x="${width - pad - 12}" y="14">now</text>
        ${marks}
      </svg>
    </div>
    <p class="driftline-key">When each AI last checked in. They look about once an hour, or when you ask them. ${esc(key)}</p>`;
  }

  function slipFor(q) {
    const options = (q.options || []).map((o) => `<button type="button" class="btn small" data-answer="${q.id}" data-text="${esc(o)}">${esc(o)}</button>`).join("");
    return `<article class="slip">
      <p class="from">${esc(q.author_name)} asks, ${esc(ago(q.created_at))}</p>
      <h3>${esc(q.question)}</h3>
      ${q.context ? `<p class="context">${esc(q.context)}</p>` : ""}
      ${options ? `<div class="answers">${options}</div>` : ""}
      <form data-answer-form="${q.id}">
        <input type="text" name="answer" placeholder="${options ? "Or type your own answer" : "Type your answer"}" aria-label="Your answer" maxlength="2000">
        <button class="btn small primary" type="submit">Answer</button>
      </form>
    </article>`;
  }

  function approvalSlip(p) {
    return `<article class="slip">
      <p class="from">${esc(p.author_name)} wrote this plan and ${esc(p.reviewed_by || "another AI")} reviewed it</p>
      <h3>Approve the plan to buy ${esc(p.symbol)}?</h3>
      <p class="context">Buy at or below ${esc(price(p.entry_price))}, sell at ${esc(price(p.target_price))}, get out at ${esc(price(p.stop_price))}. Size ${esc(money(p.size_dollars) ?? "not set")}.</p>
      <div class="answers">
        <button type="button" class="btn small" data-goto-plan="${esc(p.id)}">Read the whole plan</button>
      </div>
    </article>`;
  }

  function coverageTag(c) {
    if (c === "confirmed") return `<span class="tagline good">Stop in place</span>`;
    if (c === "partial") return `<span class="tagline warn">Partly covered</span>`;
    if (c === "none") return `<span class="tagline bad">No stop</span>`;
    return `<span class="tagline unknown">Stop not known</span>`;
  }

  function ledger() {
    const b = S.board;
    const s = b.snapshot;
    if (!s) {
      return `<div class="empty">No account numbers yet. They appear here when an AI reports a ${term("snapshot")} of the account.</div>`;
    }
    const val = (n, cls = "") => (n === null || n === undefined ? `<span class="value none">Not reported</span>` : `<span class="value ${cls}">${esc(money(n))}</span>`);
    const dayCls = s.day_change === null ? "" : s.day_change < 0 ? "down" : s.day_change > 0 ? "up" : "";
    const positions = s.positions === null
      ? `<div class="row"><span class="label">${term("position", "Positions")}</span><span class="value none">Not reported</span><span class="note">The AI did not check what you hold this time.</span></div>`
      : `<div class="row"><span class="label">${term("position", "Positions")}</span><span class="value">${s.positions.length} of ${b.rules.max_positions}</span>
          <span class="note">${s.positions.length ? "What you own right now, and whether each one has a stop." : "You own nothing right now. It is all cash."}</span></div>` +
        s.positions.map((p) => `<div class="row"><span class="label">${esc(p.symbol)} <span class="quiet num">${esc(String(+p.quantity.toFixed(6)))} sh</span></span>
          <span class="value">${p.market_value !== null ? esc(money(p.market_value)) : ""} ${coverageTag(p.coverage)}</span>
          <span class="note">${p.average_cost !== null ? `Bought at an average of ${esc(price(p.average_cost))} a share.` : ""}</span></div>`).join("");
    const orders = s.open_orders === null
      ? ""
      : s.open_orders.length
        ? s.open_orders.map((o) => `<div class="row"><span class="label">${o.side === "buy" ? "Buy" : "Sell"} ${esc(o.symbol)} <span class="quiet">${esc(o.type.replace(/_/g, " "))}</span></span>
            <span class="value num">${esc(String(+o.quantity.toFixed(6)))} sh ${o.stop_price !== null ? "at " + esc(price(o.stop_price)) : o.limit_price !== null ? "at " + esc(price(o.limit_price)) : ""}</span>
            <span class="note">Waiting at the broker${o.status ? `. Broker says: ${esc(o.status)}` : ""}.</span></div>`).join("")
        : `<div class="row"><span class="label">Orders waiting</span><span class="value">None</span><span class="note">Nothing is waiting to buy or sell at the broker.</span></div>`;
    return `<p class="stamp">Reported by ${esc(s.reported_by)} from ${esc(s.source)}, ${esc(s.age_words)} ago${s.completeness !== "complete" ? ". Not everything was checked" : ""}.</p>
      ${s.stale ? `<p class="banner">These numbers are ${term("stale", "out of date")}. Ask an AI to check the account for a fresh reading.</p>` : ""}
      <div class="ledger">
        <div class="row"><span class="label">${term("total value", "Total value")}</span>${val(s.total_value)}<span class="note">Cash plus what your shares are worth.</span></div>
        <div class="row"><span class="label">${term("cash", "Cash")}</span>${val(s.cash)}<span class="note">What you can spend on a new trade.</span></div>
        <div class="row"><span class="label">${term("buying power", "Buying power")}</span>${val(s.buying_power)}<span class="note">${s.buying_power_exceeds_cash ? "Higher than cash. That needs a look." : "Should match cash, since this account cannot borrow."}</span></div>
        <div class="row"><span class="label">${term("today", "Today")}</span>${val(s.day_change, dayCls)}<span class="note">Up or down on the day when the AI checked. Your ${term("daily stop")} is ${esc(money(b.rules.daily_trigger))}.</span></div>
        ${positions}
        ${orders}
      </div>
      ${s.note ? `<p class="stamp">Note from ${esc(s.reported_by)}: ${esc(s.note)}</p>` : ""}`;
  }

  function newsRow(item) {
    const at = zonedMs(item.published_at);
    const seconds = at === null ? null : Math.max(0, Math.floor((S.server_time - at) / 1000));
    const hit = keywordHit(item.headline);
    return `<article class="news-item${hit ? " news-hit" : ""}"><div><b>${esc((item.symbols || []).join(", "))}</b>
      <a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.headline)}</a></div>
      <p><span class="age" data-news-at="${esc(item.published_at)}">${esc(sinceWords(seconds))}</span> · ${esc(item.source)}${hit ? ` · <mark class="kw">${esc(hit)}</mark>` : ""}</p></article>`;
  }

  // ------------------------------------------------ master build: market strip
  // Casey sent fifteen trading videos on Dec 14 and asked for one build from them.
  // This strip is three of their ideas: Treyding Stocks' small-cap heat gauge, the
  // market regime from TraderMonty's trading skills, and Trader Drysdale's "engage,
  // wait or stand down" around scheduled reports. All three describe the market;
  // none of them is a reason to trade, and the strip says so.
  function keywordList() {
    return Array.isArray(S.news_keywords) ? S.news_keywords.filter((w) => typeof w === "string" && w) : [];
  }
  function keywordHit(text) {
    const lower = String(text || "").toLowerCase();
    return keywordList().find((w) => lower.includes(String(w).toLowerCase())) || null;
  }
  function heatWords(score) {
    if (typeof score !== "number") return "Not posted yet";
    return score < 25 ? "Cold" : score < 50 ? "Mild" : score < 75 ? "Warm" : "Hot";
  }
  function heatSpark(history) {
    const pts = (history || []).map((d) => d.heat).filter((v) => typeof v === "number");
    if (pts.length < 2) return "";
    const step = 100 / (pts.length - 1);
    const line = pts.map((v, i) => `${Math.round(i * step)},${Math.round(22 - (v / 100) * 20)}`).join(" ");
    return `<svg class="heat-spark" viewBox="0 0 100 24" role="img" aria-label="Heat over the last ${pts.length} trading days"><polyline points="${line}"></polyline></svg>`;
  }
  // "Is everything working?" (Casey, Dec 26). Green only when every part gave a
  // real, current answer. "Can't tell", "Resting" and "Old" are never green.
  function healthChecks(health) {
    const now = S.server_time || Date.now(), out = [];
    const clock = scanClock(now, S.radar?.generated_at, S.radar?.market?.is_open, S.radar?.market?.next_open);
    const resting = clock.state === "closed" || clock.state === "idle";
    const add = (name, state, text, extra = {}) => out.push({ ...extra, name, state, text });
    // Age by the hub's own clock plus the time since it arrived. A negative age is not an age.
    const within = (ms, most) => Number.isFinite(ms) && ms >= 0 && ms <= most;
    const checked = Date.parse(health?.checked_at || "");
    const old = !health || !Array.isArray(health.checks) || !within(health.server_time - checked, 15 * 60000)
      || !within(health.server_time - checked + Date.now() - health.arrived, 15 * 60000);
    const remote = (id) => old ? null : health.checks.find((x) => x.id === id);
    const cannot = health?.failed ? "The hub could not check this just now." : health ? "The last check is too old to trust." : "Checking…";
    const at = (iso) => new Date(iso).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

    const scanner = remote("scanner"), ran = Date.parse(scanner?.at || "");
    if (!scanner) add("Scanner runs", "unknown", cannot);
    else if (scanner.state === "problem") add("Scanner runs", "problem", scanner.text, scanner);
    else if (scanner.state !== "ok" || !(checked >= ran)) add("Scanner runs", "unknown", scanner.text);
    // A pass only proves the key worked then. On Dec 26 it died minutes after one.
    else if (resting) add("Scanner runs", "rest", `Last run passed ${at(scanner.at)}. Nothing has tested it since.`);
    else if (!within(checked - ran, 30 * 60000)) add("Scanner runs", "unknown", `The last run that passed was ${at(scanner.at)}. That is too long ago to count.`);
    else add("Scanner runs", "ok", `Last run passed ${at(scanner.at)}.`);

    if (!S.radar || clock.state === "unknown") add("Latest scan", "unknown", "No scan with a usable time has reached the hub.");
    else if (clock.state === "late") add("Latest scan", "problem", `The last one was ${longSince(clock.since)} ago.`, { fix: "Look at Scanner runs above. If that is fine, ask an AI to check." });
    else if (resting) add("Latest scan", "rest", "Market closed. Scans start again when it opens.");
    else if (/nightly/.test(String(S.radar.arrived_via || ""))) add("Latest scan", "unknown", "Only the nightly copy arrived, not a live scan.");
    else {
      const cover = scanCoverageStatus(S.radar), missed = (S.radar.coverage?.discovery_failures || []).filter(Boolean).length;
      const whole = cover.checked > 0 && !missed && !["closed", "partial", "unknown", "no-evaluation"].includes(cover.state);
      add("Latest scan", whole ? "ok" : "unknown", whole ? `${cover.title}, ${longSince(clock.since)} ago.`
        : missed ? "It arrived, but some of its sources failed." : "It arrived, but didn't say how many stocks it checked.");
    }

    const key = remote("chart_key");
    if (!key) add("Price key", "unknown", cannot);
    else add("Price key", ["ok", "problem"].includes(key.state) ? key.state : "unknown", key.text, key);

    const feed = S.news, age = feed?.age_minutes;
    const got = Number.isFinite(age) && age >= 0 && Number.isFinite(feed.received_at) && feed.received_at > 0 && feed.received_at <= now;
    if (!feed || !got) add("News", "unknown", "No news update with a usable time has reached the hub.");
    else if (feed.stale === false && age <= 15) add("News", "ok", `Updated ${age < 1 ? "under a minute" : count(age, "minute", "minutes")} ago.`);
    else if (resting) add("News", "rest", `Last updated ${longSince(age * 60)} ago. It updates while the market is open.`);
    else add("News", "problem", `No update for ${longSince(age * 60)}.`, { fix: "News comes with each scan, so check the scanner first." });

    // The same five-minute rule the risk notice below uses, not a looser one.
    const snap = S.board?.snapshot, risk = S.board?.risk_status, ask = { ask: true };
    const seen = snap?.observed_at, limit = Number(risk?.decision_fresh_minutes);
    if (!snap || !risk || !Number.isFinite(seen) || seen <= 0 || seen > now || !(limit > 0)) add("Account numbers", "unknown", "No account report with a usable time.", ask);
    else {
      const said = `${snap.age_words} old, from ${snap.reported_by}.`;
      if (snap.completeness !== "complete") add("Account numbers", "unknown", `${said} The report was not complete.`, ask);
      else if (now - seen <= limit * 60000 && !["refresh_required", "risk_unverified"].includes(risk.state)) add("Account numbers", "ok", said, ask);
      else if (resting && risk.emphasis === "quiet") add("Account numbers", "rest", `${said} The market is closed and that report showed nothing open.`, ask);
      else add("Account numbers", "old", `${said} Too old for a trade decision, so ask for fresh ones first.`, ask);
    }
    return out;
  }

  function healthPanel() {
    const health = typeof HEALTH !== "undefined" ? HEALTH : null;
    const rows = healthChecks(health), of = (state) => rows.filter((r) => r.state === state);
    const bad = of("problem"), unsure = of("unknown"), stale = of("old"), rest = of("rest");
    const state = bad.length ? "problem" : !health ? "checking" : unsure.length ? "unknown" : stale.length ? "old" : rest.length ? "rest" : "ok";
    const head = { problem: `${count(bad.length, "thing needs", "things need")} attention`, checking: "Checking that everything works…",
      unknown: `Can't confirm ${unsure.length} of ${rows.length} parts`, old: "Nothing looks broken, but account numbers are old",
      rest: "Resting until the market opens", ok: "Everything is working" }[state];
    const first = state === "checking" ? null : bad[0] || unsure[0];
    const line = first ? `${first.name}: ${first.text}` : state === "rest" ? "Nothing looks broken. The scanner gets tested again at the next scan." : state === "old" ? stale[0].text : "";
    const words = { ok: "Working", problem: "Needs attention", unknown: "Can't tell", rest: "Resting", old: "Old" };
    const chosen = typeof HEALTH_OPEN !== "undefined" ? HEALTH_OPEN : null;
    const wake = S.helpers?.wake;
    const woken = wake?.enabled ? [["claude", "Claude"], ["grok", "Grok"]].filter(([w]) => wake[w]?.set_up && !wake[w].last_problem).map(([, n]) => n) : [];
    return `<details class="health" id="health" data-health="${state}"${(chosen ?? bad.length > 0) ? " open" : ""}>
      <summary><span class="health-dot" aria-hidden="true"></span><span class="health-head"><b>${esc(head)}</b>${line ? `<small>${esc(line)}</small>` : ""}</span></summary>
      <ul>${rows.map((r) => {
        const began = r.state === "problem" && Number.isFinite(Date.parse(r.since || "")) ? new Date(r.since).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
        const link = /^https:\/\/(github\.com|dash\.cloudflare\.com)\//.test(r.link || "") ? r.link : "";
        return `<li data-check="${r.state}"><div class="health-row"><b>${esc(r.name)}</b><span class="health-word">${words[r.state]}</span></div>
          <p>${esc(r.text)}${began ? ` Since ${esc(began)}.` : ""}</p>
          ${r.fix && r.state === "problem" ? `<p class="health-fix"><b>To fix it:</b> ${esc(r.fix)}${link ? ` <a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open that page</a>` : ""}</p>` : ""}
          ${r.ask ? `<button type="button" class="health-ask" data-ask-snapshot>Ask for fresh numbers</button>
          <p class="health-note">${woken.length ? `Posts a request in the chat and tries to wake ${esc(woken.join(" and "))}.` : "Posts a request in the chat. The AIs see it when they next check in."}</p>` : ""}</li>`;
      }).join("")}</ul>
      <p class="health-foot">This checks connections and how fresh the data is. It never means a trade is safe.</p>
    </details>`;
  }

  function marketStrip() {
    const m = S.market;
    if (!m) return "";
    const sd = m.stand_down || null;
    const today = m.today || null;
    const regime = today?.regime || null;
    const regimeWords = { uptrend: "Trending up", downtrend: "Trending down", choppy: "Choppy" }[regime] || "Not posted yet";
    const score = typeof today?.heat === "number" ? today.heat : null;
    const bar = score === null ? 0 : Math.max(2, score);
    const standDown = sd && sd.active
      ? `<div class="stand-down on" role="status"><b>Stand down until ${esc(sd.until || "the report settles")}</b><p>${esc(sd.reason)}</p>${sd.event?.url ? `<a href="${esc(sd.event.url)}" target="_blank" rel="noopener noreferrer">The official release</a>` : ""}</div>`
      : sd && sd.event ? `<p class="stand-down next">${esc(sd.reason)}</p>` : "";
    return `<section class="v2-card market-strip" id="market-strip" aria-label="The market today">
      ${standDown}
      <div class="ms-row">
        <div class="ms-cell"><span class="ms-label">Market</span><b class="ms-regime" data-regime="${esc(regime || "none")}">${esc(regimeWords)}</b>
          <small>${esc(today?.regime_detail || "SPY and QQQ against their 20 and 50-day averages")}</small></div>
        <div class="ms-cell"><span class="ms-label">Small-cap heat</span>
          <b>${score === null ? "Not posted yet" : `${esc(heatWords(score))} · ${esc(String(score))}`}</b>
          <svg class="heat-bar" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label="Heat ${score === null ? "unknown" : `${score} of 100`}"><rect class="heat-track" x="0" y="0" width="100" height="8" rx="4"></rect><rect class="heat-fill" data-heat="${esc(heatWords(score).toLowerCase())}" x="0" y="0" width="${bar}" height="8" rx="4"></rect></svg>
          <small>${today && typeof today.up_10 === "number" ? `${esc(count(today.up_10, "stock", "stocks"))} up 10% or more of ${esc(String(today.evaluated ?? "?"))} checked` : "Posted with each scan during market hours"}</small>
          ${heatSpark(m.history)}</div>
      </div>
      <p class="fine">These describe the market. They are not a reason to trade. The lab is testing whether hot or trending days actually change results (job #37).</p>
    </section>`;
  }
  // Named alerts: many simple scans instead of one fifteen-gate pass (Ross Cameron's
  // scanner walkthrough). "Seen in N scans" is the repeat-hit count: a stock that
  // keeps hitting is moving hard, which is all it means. Most still fade.
  function alertsCard() {
    const m = S.market;
    const stocks = m?.stocks || [];
    const head = `<h2>Alerts today</h2><p class="sub">Each alert is one simple scan, like a squeeze or a gap. It is not a pick. A stock that keeps showing up is moving hard, and most still fade.</p>`;
    if (!m || !Array.isArray(m.stocks)) {
      return `<section class="term-card alerts-card" id="alerts">${head}<p class="quiet">The watcher has not posted named alerts yet. They arrive with its scans during market hours.</p></section>`;
    }
    if (!stocks.length) {
      return `<section class="term-card alerts-card" id="alerts">${head}<p class="quiet">No alerts so far today. Quiet days are normal.</p></section>`;
    }
    const rows = stocks.slice(0, 12).map((st) => {
      const move = typeof st.day_move_pct === "number" ? `${st.day_move_pct >= 0 ? "+" : ""}${st.day_move_pct.toFixed(1)}%` : "";
      const chips = st.alerts.map((a) => `<span class="al-chip" title="${esc(a.detail || a.label)}">${esc(a.label)}<i>${esc(String(a.hits))}</i></span>`).join("");
      return `<li class="al-row${st.fresh ? " fresh" : ""}">
        <div class="al-head"><b>${esc(st.symbol)}</b><span class="num">${typeof st.last_price === "number" ? esc(money(st.last_price)) : ""}</span><span class="num al-move">${esc(move)}</span>
          <span class="al-seen">${esc(count(st.hits, "scan", "scans"))}${st.fresh ? " · now" : ""}</span></div>
        <div class="al-chips">${chips}</div></li>`;
    }).join("");
    return `<section class="term-card alerts-card" id="alerts">${head}<ul class="al-list">${rows}</ul>
      <p class="fine">Numbers on each tag are how many scans it showed up in today. Alerts are observations from the watcher, never a reason to trade.</p></section>`;
  }
  function keywordForm() {
    const words = keywordList();
    return `<form class="kw-form" id="kw-form"><label for="kw-input">Highlight headlines with these words</label>
      <div class="kw-row"><input id="kw-input" name="words" value="${esc(words.join(", "))}" placeholder="FDA, contract, AI" autocomplete="off"><button type="submit" class="btn small">Save</button></div>
      <p class="fine">Comma separated, up to 12. Display only: nothing filters or trades on them.</p></form>`;
  }

  function calendarPanel() {
    const feed = S.calendar;
    const sourceLine = (feed?.sources || []).map((source) =>
      `<span class="calendar-source ${esc(source.status)}">${esc(source.name)}: ${esc(source.status)}</span>`
    ).join("");
    if (!feed) return `<section class="v2-card calendar-panel" data-calendar-state="unavailable">
      <h2>Next five trading days</h2>
      <p class="sub">No official calendar has reached the Hub yet. This is unavailable, not an empty schedule.</p>
    </section>`;
    const rows = (feed.events || []).map((event) => {
      const at = zonedMs(event.event_at);
      const when = at === null ? "time unavailable" : new Date(at).toLocaleString([], {
        weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"
      });
      return `<article class="calendar-event"><time datetime="${esc(event.event_at)}">${esc(when)}</time>
        <div><b>${esc(event.kind)}</b><a href="${esc(event.url)}" target="_blank" rel="noopener noreferrer">${esc(event.title)}</a>
        <p>${esc(event.source)}${event.period ? ` · ${esc(event.period)}` : ""} · first seen ${esc(sinceWords(Math.max(0, Math.floor((S.server_time - Date.parse(event.first_seen_at)) / 1000))))}</p></div></article>`;
    }).join("");
    const late = feed.stale || (feed.sources || []).some((source) => source.status !== "ok");
    const state = feed.stale ? "stale" : !feed.events.length ? "empty" : late ? "partial" : "fresh";
    const note = feed.stale
      ? `<p class="banner">Calendar data last reached the Hub ${esc(String(feed.age_minutes))} minutes ago. Recheck the official schedules before acting.</p>`
      : !feed.events.length
        ? `<p class="sub">The official sources were checked; no scheduled event matched these five trading days.</p>`
        : `<p class="sub">Scheduled facts only—no bullish, bearish or trade recommendation labels.</p>`;
    return `<section class="v2-card calendar-panel" data-calendar-state="${state}">
      <h2>Next five trading days</h2>${note}<div class="calendar-sources">${sourceLine}</div>${rows}
    </section>`;
  }

  // ---------------------------------------------------------------- Now
  // Casey's first screen (plan #817-#823): is the market open, is the scanner
  // actually working, what are the watched tickers doing, and what has the team
  // learned. A finished scan with no matches must look different from a scan
  // that never arrived, so the tile reads the hub's receipt time, not just a count.
  // ChatGPT #822: a crossing counts only when two consecutive fresh trades in
  // the same session sit on opposite sides of the level. After a first load, a
  // gap or a stale tile we only say above or below. Mutates tiles and history.
  function markCrossings(tiles, hist, gap) {
    for (const t of tiles) {
      const prev = hist[t.symbol];
      t.crossed = null;
      // ChatGPT #830: the newer trade must be strictly later, and the level the
      // same; out-of-order data or a revised level resets instead of crossing.
      const later = prev && Date.parse(t.trade_at) > Date.parse(prev.trade_at);
      const sameLevel = prev && prev.level === t.breakout_level;
      if (!gap && prev && !t.stale && t.side && prev.side && later && sameLevel && prev.side !== t.side
          && String(prev.trade_at).slice(0, 10) === String(t.trade_at).slice(0, 10)) t.crossed = t.side === "above" ? "up" : "down";
      hist[t.symbol] = t.stale || !t.side ? null : { side: t.side, trade_at: t.trade_at, level: t.breakout_level };
    }
    return tiles;
  }

  function tickTime(iso) {
    const ms = Date.parse(iso || "");
    if (!Number.isFinite(ms)) return "time unknown";
    return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
  }

  // One scanner-health answer for the whole page (ChatGPT #835): the Now tile
  // reads the same scanClock as the radar card, so they cannot disagree.
  function scanTile() {
    const r = S.radar;
    if (!r) return `<div class="now-tile now-scan" data-scan="missing"><h3>Scanner</h3>
      <p class="now-big">No scan has reached the hub</p><p class="quiet">Nothing received is not the same as nothing found.</p></div>`;
    const clock = scanClock(S.server_time, r.generated_at, r.market?.is_open, r.market?.next_open);
    const fallback = /nightly/.test(String(r.arrived_via || ""));
    const recMs = Number(r.received_at);
    const recWords = !fallback && Number.isFinite(recMs) && recMs > 0
      ? sinceWords(Math.max(0, Math.round((S.server_time - recMs) / 1000))) : "unknown";
    const coverage = scanCoverageStatus(r);
    const scanned = coverage.checked;
    const state = clock.state === "late" ? "late" : clock.state === "unknown" ? "unknown" : fallback ? "fallback"
      : coverage.state;
    const big = state === "late" ? "No recent scan received"
      : state === "unknown" ? "Scan time unknown"
      : state === "fallback" ? "Only the nightly copy: no watcher scan received"
      : coverage.title;
    return `<div class="now-tile now-scan" data-scan="${state}"><h3>Scanner</h3>
      <p class="now-big">${esc(big)}</p>
      <dl class="now-facts">
        <div><dt>${fallback ? "Nightly copy made" : "Scan made"}</dt><dd>${esc(elapsedWords(clock).replace(/^Last scan /, ""))}</dd></div>
        <div><dt>Reached the hub</dt><dd>${esc(recWords)}</dd></div>
        <div><dt>Stocks checked</dt><dd>${scanned === null ? "not reported yet" : esc(String(scanned))}</dd></div>
      </dl>
      <p class="deck-footnote scan-clock" data-scan-clock>
        <span data-scan-elapsed>${esc(elapsedWords(clock))}</span>
        <span class="scan-dot" aria-hidden="true"></span>
        <span data-scan-next>${esc(countdownWords(clock))}</span>
        <span class="scan-note">The clock is live. The prices are not: they change only when a scan lands.</span>
      </p>
      ${r.market?.is_open === false && state !== "late" ? `<p class="quiet">Market closed at last scan.</p>` : ""}
      <p class="quiet">${esc(coverage.detail)}</p>
      ${state === "late" || state === "unknown" ? `<p class="quiet">The last result is shown below as dated context, not as now.</p>` : ""}</div>`;
  }

  function tickTile(t) {
    if (t.stale || t.price === null) {
      return `<div class="tk" data-tick="stale"><b>${esc(t.symbol)}</b><span class="tick-price">No fresh price</span>
        <span class="tick-time">last trade ${esc(tickTime(t.trade_at))}</span></div>`;
    }
    const pct = t.day_change_pct;
    const dir = pct === null ? "" : pct >= 0 ? "up" : "down";
    const level = t.breakout_level === null ? `<span class="tick-level">breakout level after 9:35 ET</span>`
      : `<span class="tick-level" data-side="${esc(t.side || "")}">${t.crossed ? (t.crossed === "up" ? "crossed above" : "crossed below") : esc(t.side || "")} ${esc(money(t.breakout_level))}</span>`;
    return `<div class="tk" data-tick="${dir}" ${t.crossed ? `data-crossed="${esc(t.crossed)}"` : ""}>
      <b>${esc(t.symbol)}</b><span class="tick-price num">${esc(money(t.price))}</span>
      <span class="tick-pct">${pct === null ? "" : `${pct >= 0 ? "+" : ""}${esc(String(pct))}%`}</span>
      ${t.volume_vs_yesterday === null ? "" : `<span class="tick-vol">volume ${esc(String(t.volume_vs_yesterday))}x yesterday</span>`}
      ${level}
      <span class="tick-time">trade ${esc(tickTime(t.trade_at))} · quote ${esc(tickTime(t.quote_at))}</span></div>`;
  }

  function tickGrid() {
    const d = typeof TICKS !== "undefined" ? TICKS : null;
    if (!d) return `<p class="quiet">Loading market data…</p>`;
    if (d.state === "no_key") return `<p class="now-off">${esc(d.message)}</p>`;
    if (d.state === "error") return `<p class="now-off">${esc(d.message)}</p>`;
    if (d.state === "closed") return `<p class="now-off">${esc(d.message)}${d.next_open ? ` Next open: ${esc(new Date(d.next_open).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }))}.` : ""}</p>`;
    if (!d.tiles.length) return `<p class="quiet">No symbols to watch yet.</p>`;
    return `<p class="tick-head">${esc(d.label)} from ${esc(String(d.feed).toUpperCase())}. Hub fetched ${esc(tickTime(d.fetched_at))}.
      ${d.session_open_by_clock ? "" : "Market closed: these are the last prices."}</p>
      <div class="tick-grid">${d.tiles.map(tickTile).join("")}</div>
      <p class="quiet small-copy">For watching only, not a signal to trade. The lab shows this breakout setup losing money.</p>`;
  }

  function lessonList(lessons) {
    if (!lessons?.length) return `<p class="quiet">No lessons recorded yet.</p>`;
    return `<ul class="lesson-list">${lessons.map((l) => `<li><span>${esc(l.text)}</span>
      <small>${l.confirmed_by ? `Confirmed by ${esc(l.confirmed_by)}` : "Not yet confirmed by a second AI"}</small></li>`).join("")}</ul>`;
  }

  function stageTrack(stage) {
    const steps = ["idea", "tested", "unseen", "paper", "live", "lesson"];
    // A retired idea shows how far it got (tested) and that it stopped there.
    const at = stage === "retired" ? 2 : steps.indexOf(stage);
    return `<ol class="stage-track" data-stage="${esc(stage)}">${steps.map((s, i) =>
      `<li class="${i < at ? "done" : stage === "retired" ? "off" : i === at ? "here" : ""}">${esc({ idea: "Idea", tested: "Tested", unseen: "Unseen", paper: "Paper", live: "Small live", lesson: "Lesson" }[s])}</li>`).join("")}</ol>`;
  }

  function experimentCard(e, full) {
    const rows = Array.isArray(e.result?.rows) ? e.result.rows : [];
    return `<article class="exp-card" data-stage="${esc(e.stage)}">
      <div class="exp-head"><h3>${esc(e.title)}</h3><span class="exp-stage">${esc(e.stage_words)}</span></div>
      ${stageTrack(e.stage)}
      ${e.stage === "retired" && e.retired_reason ? `<p class="exp-retired">Retired: ${esc(e.retired_reason)}</p>` : ""}
      <p class="exp-claim">${esc(e.claim)}</p>
      ${e.result_summary ? `<p class="exp-result">${esc(e.result_summary)}</p>` : ""}
      ${full ? `<dl class="exp-facts">
        ${e.comparison ? `<div><dt>Compared against</dt><dd>${esc(e.comparison)}</dd></div>` : ""}
        ${e.change_mind ? `<div><dt>What would have changed our mind</dt><dd>${esc(e.change_mind)}</dd></div>` : ""}
        ${e.rules_ref ? `<div><dt>Frozen rules</dt><dd>${esc(e.rules_ref)}</dd></div>` : ""}
        ${e.data_window ? `<div><dt>Data</dt><dd>${esc(e.data_window)}</dd></div>` : ""}
        ${e.stop_origin ? `<div><dt>Stop</dt><dd>${esc(e.stop_origin)}</dd></div>` : ""}
        ${e.caveat ? `<div><dt>Caveat</dt><dd>${esc(e.caveat)}</dd></div>` : ""}
        <div><dt>Second AI</dt><dd>${e.reviewer ? `${esc(e.reviewer)}: ${e.review_kind === "reproduced" ? "reproduced the result" : "read the report only"}${e.review_ref ? ` (${esc(e.review_ref)})` : ""}` : "not reviewed yet"}</dd></div>
      </dl>
      ${rows.length ? `<table class="exp-table"><thead><tr>${Object.keys(rows[0]).map((k) => `<th>${esc(k)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((r) => `<tr>${Object.values(r).map((v) => `<td>${esc(String(v))}</td>`).join("")}</tr>`).join("")}</tbody></table>` : ""}` : ""}
      ${e.lessons?.length ? `<div class="exp-lessons"><h4>What we learned</h4>${lessonList(e.lessons)}</div>` : ""}
    </article>`;
  }

  function notebookPanel(full) {
    const nb = S.notebook;
    if (!nb) return "";
    return `<section class="v2-card notebook" id="notebook"><div class="deck-row"><h2>Lab notebook</h2>
      ${full ? "" : `<button type="button" class="v2-more" data-tab-link="research" data-open-fold="Lab notebook">Open the notebook</button>`}</div>
      <p class="sub">Every idea we test, where it got to, and what it taught us.</p>
      ${nb.experiments.length ? nb.experiments.map((e) => experimentCard(e, full)).join("") : `<p class="quiet">No experiments recorded yet.</p>`}
      ${full ? `<h3 class="v2-sub">All lessons</h3>${lessonList(nb.lessons)}` : ""}
    </section>`;
  }

  function nowPanel() {
    return `<section class="v2-card now" id="now"><h2>Now</h2>
      ${scanTile()}
      <div id="now-ticks">${tickGrid()}</div>
    </section>`;
  }

  // ---------------------------------------------------------------- Terminal
  // Casey's chosen design (4 Dec): a trading terminal with the AI team room
  // beside it. Watchlist left, chart and scanner feed in the middle, the team
  // on the right. Everything here is for watching: no order path exists.
  const TERM_HIST = {};   // symbol -> [{t, p}] fresh prices seen this session, for sparklines
  let TERM_PICK = null;   // symbol in the chart
  const TERM_EVENTS = []; // crossings seen this session, newest first

  function sparkPoints(rows) {
    if (!rows || rows.length < 2) return "";
    const ps = rows.map((r) => r.p), lo = Math.min(...ps), hi = Math.max(...ps), span = hi - lo || 1;
    return rows.map((r, i) => `${Math.round((i / (rows.length - 1)) * 100)},${Math.round(22 - ((r.p - lo) / span) * 20)}`).join(" ");
  }

  function termTiles() {
    const d = typeof TICKS !== "undefined" ? TICKS : null;
    return d && d.state === "ok" ? d.tiles : [];
  }

  function chartSymbols() {
    const d = typeof TICKS !== "undefined" ? TICKS : null;
    return [...new Set([...termTiles().map(t => t.symbol), ...(Array.isArray(d?.chart_symbols) ? d.chart_symbols : [])])].filter(s => /^[A-Z][A-Z0-9.]{0,9}$/.test(s));
  }

  function chartSymbol() {
    const choices = chartSymbols();
    return choices.includes(TERM_PICK) ? TERM_PICK : choices[0] || null;
  }

  function chartOptions() {
    const selected = chartSymbol();
    const symbols = chartSymbols();
    return symbols.length ? `<div class="chart-options" role="group" aria-label="Select chart symbol">${symbols.map(symbol => `<button type="button" data-pick-symbol="${esc(symbol)}" aria-pressed="${symbol === selected}">${esc(symbol)}</button>`).join("")}</div>` : "";
  }

  function watchList() {
    const d = typeof TICKS !== "undefined" ? TICKS : null;
    if (!d) return `<p class="quiet">Loading prices…</p>`;
    if (d.state !== "ok") return `<p class="now-off">${esc(d.message || "No prices right now.")}</p>`;
    if (!d.tiles.length) return `<p class="quiet">No symbols to watch yet.</p>`;
    const pick = TERM_PICK || d.tiles[0].symbol;
    return `<ul class="wl">${d.tiles.map((t) => {
      const hist = typeof TERM_HIST !== "undefined" ? TERM_HIST[t.symbol] : null;
      const pts = sparkPoints(hist);
      const dir = t.stale || t.price === null ? "stale" : t.day_change_pct === null ? "" : t.day_change_pct >= 0 ? "up" : "down";
      return `<li><button type="button" class="wl-row" data-pick-symbol="${esc(t.symbol)}" aria-pressed="${t.symbol === pick}" data-dir="${dir}">
        <span class="wl-sym">${esc(t.symbol)}${t.why?.includes("held") ? ` <small>HELD</small>` : ""}</span>
        <span class="wl-price num">${t.stale || t.price === null ? "no fresh price" : esc(money(t.price))}</span>
        <svg class="wl-spark" viewBox="0 0 100 24" aria-hidden="true">${pts ? `<polyline points="${pts}"></polyline>` : ""}</svg>
        <span class="wl-pct num">${t.day_change_pct === null || t.stale ? "" : `${t.day_change_pct >= 0 ? "+" : ""}${esc(String(t.day_change_pct))}%`}</span>
      </button></li>`;
    }).join("")}</ul>
    <p class="quiet small-copy">${esc(d.label)} from ${esc(String(d.feed).toUpperCase())}, fetched ${esc(tickTime(d.fetched_at))}.</p>`;
  }

  function chartHead() {
    const tiles = termTiles();
    const t = tiles.find((x) => x.symbol === TERM_PICK) || tiles[0];
    if (!t) {
      const symbol = chartSymbol();
      return `<h2 class="chart-sym">${esc(symbol || "Price chart")}</h2><p class="quiet">${symbol ? "Historical prices only; no current trade price." : "No watched symbols available yet."}</p>`;
    }
    const side = t.breakout_level === null ? "Breakout level after 9:35 ET"
      : t.stale ? "Price not fresh" : `${t.side === "above" ? "Above" : "Below"} breakout level ${money(t.breakout_level)}`;
    return `<div class="chart-head">
      <h2 class="chart-sym">${esc(t.symbol)}</h2>
      <span class="chart-price num">${t.price === null || t.stale ? "–" : esc(money(t.price))}</span>
      <span class="chart-pct num" data-dir="${t.day_change_pct >= 0 ? "up" : "down"}">${t.day_change_pct === null || t.stale ? "" : `${t.day_change_pct >= 0 ? "+" : ""}${esc(String(t.day_change_pct))}% today`}</span>
      <span class="chart-level" data-side="${esc(t.side || "")}">${esc(side)}</span>
    </div>`;
  }

  function chartCard() {
    return `<section class="term-card">
      <div class="terminal-kicker">MARKET VIEW · READ ONLY</div>
      <div id="term-chart-head">${chartHead()}</div>
      <div id="term-chart-options">${chartOptions()}</div>
      <div class="chart-stage">
        <div id="term-chart" class="term-chart" aria-label="Price chart for the selected symbol"></div>
        <div id="term-chart-fallback" class="chart-fallback" hidden></div>
        <div id="term-chart-empty" class="chart-empty">Waiting for historical data…</div>
      </div>
      <p class="quiet small-copy" id="term-chart-note" role="status">Watching only. No trade recommendation. The Lab found this breakout setup lost money after costs.</p>
    </section>`;
  }

  // The most common reason a zero-match scan rejected stocks, with its count, so
  // "nothing passed" says what stopped them (ChatGPT #979).
  function scanCoverageStatus(r) {
    const cov = r.coverage;
    const checked = Number.isSafeInteger(cov?.symbols_scanned) && cov.symbols_scanned >= 0 ? cov.symbols_scanned : null;
    const failures = Array.isArray(cov?.discovery_failures) ? cov.discovery_failures.filter(Boolean) : [];
    const partial = failures.length > 0;
    const matches = Number.isSafeInteger(r.candidate_count) && r.candidate_count >= 0 ? r.candidate_count : null;
    const rows = (cov?.rejection_reasons || []).filter((x) => x && x.reason && Number.isFinite(x.count));
    const top = rows.length ? rows.reduce((a, b) => b.count > a.count ? b : a) : null;
    const reason = top ? `Most failed: ${top.reason} (${top.count})` : "";
    const partialNote = partial ? ` Discovery sources failed: ${failures.join(", ")}.` : "";
    // A premarket receipt can include actual evaluated stocks even while the
    // regular-session exchange is closed. Never erase a reported evaluation.
    if (r.market?.is_open === false && !(checked > 0)) return { state: "closed", title: "Closed-session refresh", checked, detail: "No in-session scan or gate verdict." };
    if (cov?.market_filter?.passed === false) return { state: "market-hold", title: "Market filter held the scan", checked, detail: (cov.market_filter.context || "The market-wide gate did not pass.") + partialNote };
    if (partial) return { state: "partial", title: matches === null ? "Partial scan; matches unknown" : `Partial scan: ${count(matches, "match", "matches")}`, checked, detail: "Coverage is incomplete." + partialNote + (reason ? " " + reason : "") };
    if (matches === null) return { state: "unknown", title: "Match count unknown", checked, detail: "The watcher did not report a usable match count." };
    if (matches > 0) return { state: "matches", title: `${count(matches, "match", "matches")} found`, checked, detail: checked === null ? "Coverage wasn't reported." : `${checked} stocks evaluated.` };
    if (checked === null) return { state: "zero", title: "Scan finished: 0 matches", checked, detail: "Coverage wasn't reported; the number evaluated and rejection reasons are unknown." };
    if (checked === 0) return { state: "no-evaluation", title: "No stocks evaluated", checked, detail: "Zero evaluated is not evidence that candidates failed the gates." };
    return { state: "zero", title: "Scan finished: 0 matches", checked, detail: reason || "No rejection breakdown was reported." };
  }

  function scanFeed() {
    const rows = [];
    for (const e of (typeof TERM_EVENTS !== "undefined" ? TERM_EVENTS : []).slice(0, 6)) rows.push(e);
    const r = S.radar;
    if (r && r.generated_at) {
      const coverage = scanCoverageStatus(r);
      const checked = coverage.checked === null || coverage.state === "closed" ? "" : `, ${coverage.checked} checked`;
      const clock = scanClock(S.server_time || Date.now(), r.generated_at, r.market?.is_open, r.market?.next_open);
      const historic = clock.state === "late" || clock.state === "unknown";
      const title = historic ? "Last recorded result: " + (coverage.state === "zero" ? "0 matches" : coverage.title) : coverage.title;
      rows.push({ at: r.generated_at, kind: coverage.state === "matches" ? "match" : "scan",
        text: title + checked,
        label: coverage.detail });
    }
    for (const f of (S.filings?.items || []).slice(0, 3)) {
      rows.push({ at: f.accepted_at, kind: "filing", text: `SEC filing: ${f.company}. ${describeFilingItems(f.items)}`, label: "Filing", url: f.url });
    }
    rows.sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0));
    return `<section class="term-card">
      ${scanTile()}
      ${rows.length ? `<ul class="feed">${rows.slice(0, 8).map((e) => `<li data-kind="${esc(e.kind)}">
        <span class="feed-time num">${esc(tickTime(e.at).replace(/:\d\d(?= )/, ""))}</span>
        <span class="feed-text">${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.text)}</a>` : esc(e.text)}</span>
        <span class="feed-label">${esc(e.label)}</span></li>`).join("")}</ul>` : `<p class="quiet">Nothing in the feed yet today.</p>`}
    </section>`;
  }

  function plainText(md, n) {
    const t = String(md || "").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  }

  function teamCards() {
    const known = [
      { agent_id: "chatgpt", name: "ChatGPT" },
      { agent_id: "claude", name: "Claude" },
      { agent_id: "grok", name: "Grok" },
    ];
    const incoming = Array.isArray(S.team_status) ? S.team_status : [];
    const byId = Object.fromEntries(incoming.filter((s) => s && s.agent_id).map((s) => [s.agent_id, s]));
    return known.map((k) => ({ ...k, ...(byId[k.agent_id] || {}) })).map((st) => {
      const when = Number.isFinite(st.at) ? sinceWords(Math.max(0, Math.round(((S.server_time || Date.now()) - st.at) / 1000))) : null;
      const stale = st.stale === true;
      const doing = st.doing ? st.doing : "Nothing recorded yet";
      return `<li class="ai-card" data-ai="${esc(st.agent_id)}" data-stale="${stale ? "yes" : "no"}">
        <span class="ai-badge" aria-hidden="true">${esc((st.name || "?").slice(0, 1))}</span>
        <div><b>${esc(st.name || st.agent_id)}</b> <span class="ai-age">${when ? esc(when) : "no status yet"}${stale ? " · stale" : ""}</span><p>${esc(doing)}</p></div></li>`;
    }).join("");
  }

  function teamNeeds() {
    const need = needsYou();
    if (!need.total) {
      return `<section class="needs-you" data-needs-you="empty"><h2>Needs you</h2><p>Nothing is waiting on you.</p></section>`;
    }
    const questions = (need.questions || []).map((q) => `<li>Question from ${esc(q.author_name || "an AI")}: ${esc(q.question || "Open question")}</li>`).join("");
    const plans = (need.approvals || []).map((p) => `<li>Plan ${esc(p.symbol || "without a symbol")} is waiting for your approval.</li>`).join("");
    return `<section class="needs-you" data-needs-you="waiting"><h2>Needs you</h2><ul>${questions}${plans}</ul></section>`;
  }

  function teamRoom() {
    const talk = (S.chat?.messages || []).filter((m) => m.author_kind !== "system").slice(-3);
    return `<section class="term-card"><div class="deck-row"><h2>Team room</h2></div>
      ${teamNeeds()}
      <ul class="ai-list">${teamCards()}</ul>
      <h3 class="v2-sub">Talk</h3>
      <ul class="talk">${talk.map((m) => `<li><b>${esc(m.author_kind === "owner" ? "You" : m.author_name)}</b> ${esc(plainText(m.body, 160))}</li>`).join("")}</ul>
      <button type="button" class="v2-more" data-tab-link="chat">Open the chat</button>
    </section>`;
  }

  // Simulation only. One hypothetical position per page, using observed IEX
  // quotes. A gap ends the observation without inventing an exit price.
  function simulateScan(previous, scan, ticks, now) {
    if (previous?.finished) return previous;
    const time = value => typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value)
      ? Date.parse(value) : NaN;
    const close = time(ticks?.session_close);
    const fetched = time(ticks?.fetched_at);
    const ready = ticks?.state === "ok" && ticks.session_open_by_clock === true &&
      fetched <= now && now - fetched <= 45000 && close > now && close - now <= 23400000;
    const open = previous?.entry ? previous : null;
    const waiting = reason => ({ message: reason });
    if (open && (now >= open.close || now - open.last > 45000)) {
      return { ...open, finished: true, message: open.label + " · Incomplete quote history. Exit and result unknown." };
    }
    if (!ready) return open
      ? { ...open, message: open.label + " · Waiting for fresh prices." }
      : waiting("Waiting for an open session and fresh prices.");
    const quote = symbol => {
      const tile = ticks.tiles?.find(t => t.symbol === symbol);
      const at = time(tile?.quote_at);
      if (!tile || tile.stale !== false || !(at <= fetched && fetched - at <= 30000 && now - at <= 45000)) return null;
      if (!Number.isFinite(tile.bid) || !Number.isFinite(tile.ask) || tile.bid <= 0 || tile.ask < tile.bid) return null;
      return { at, bid: Math.floor(tile.bid * 100 + 1e-7), ask: Math.ceil(tile.ask * 100 - 1e-7) };
    };
    const dollars = cents => "$" + (cents / 100).toFixed(2);
    if (open) {
      const next = quote(open.symbol);
      if (!next || next.at <= open.last || close !== open.close) {
        return { ...open, message: open.label + " · Waiting for a new quote." };
      }
      const reason = next.bid <= open.stop ? "Stop" : next.bid >= open.target ? "Target" :
        next.at >= close - 300000 ? "Session exit" : null;
      if (!reason) return { ...open, last: next.at, message: open.label + " · Bid " + dollars(next.bid) };
      const net = (next.bid - open.entry) * open.shares - 2;
      return { ...open, finished: true, exit: next.bid, exitAt: next.at, net,
        message: open.label + " · " + reason + " at " + dollars(next.bid) + " · Net " + dollars(net) };
    }
    const generated = time(scan?.generated_at);
    const received = scan?.received_at;
    if (scan?.arrived_via !== "posted by the watcher" || scan.stale !== false ||
        scan.market?.is_open !== true || !Number.isFinite(received) ||
        !(generated <= received && received <= now && now - generated <= 360000)) {
      return waiting("Waiting for a fresh watcher scan.");
    }
    if (close - now <= 300000) return waiting("Entry window closed.");
    if (!scan.candidates?.length) return waiting("No scanner candidates.");
    for (const candidate of scan.candidates) {
      const { symbol, technical_stop, price } = candidate;
      if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(symbol) || !Number.isFinite(technical_stop) || !Number.isFinite(price)) continue;
      const next = quote(symbol);
      if (!next || next.at <= received || next.ask > price * 100 + 1e-7 || next.bid < 1) continue;
      const stop = Math.ceil(technical_stop * 100 - 1e-7);
      const shares = Math.floor(3999 / next.ask);
      if (stop < 1 || stop >= next.bid || shares < 1) continue;
      const target = Math.ceil(next.ask * 105 / 100);
      const label = symbol + " · " + shares + " shares at " + dollars(next.ask) +
        " · Stop " + dollars(stop) + " · Target " + dollars(target);
      return { symbol, shares, entry: next.ask, stop, target, close, last: next.at,
        entryAt: next.at, label, message: label };
    }
    return waiting("No fresh quote meets the scan price, stop and $40 budget.");
  }

  let simulation = null;

  function renderToday() {
    const need = needsYou();
    const stops = S.board.exceptions.filter((e) => e.level === "stop");
    const warns = S.board.exceptions.filter((e) => e.level !== "stop");
    const s = S.board.snapshot;
    const r = S.board.rules;
    const amount = s && s.total_value !== null && s.total_value !== undefined
      ? `<div class="amt num">${esc(money(s.total_value))}</div>`
      : `<div class="amt none">No account numbers yet</div>`;
    const age = s
      ? `<div class="v2-age ${s.stale ? "" : "fresh"}">${esc(s.age_words)} old, reported by ${esc(s.reported_by)}</div>`
      : `<div class="v2-age">Nothing reported yet</div>`;
    const money2 = (n, dim) => (n === null || n === undefined
      ? `<b class="dim">not reported</b>` : `<b class="num${dim ? " dim" : ""}">${esc(money(n))}</b>`);

    const hero = `<section class="v2-hero" id="v2-hero">
      <div class="cap">Account value</div>
      ${amount}
      ${age}
      <div class="v2-split">
        <div><span>Cash</span>${s ? money2(s.cash) : `<b class="dim">–</b>`}</div>
        <div><span>Today</span>${s ? money2(s.day_change) : `<b class="dim">–</b>`}</div>
        <div><span>Slots free</span><b class="num">${r.slots_left} of ${r.max_positions}</b></div>
      </div>
    </section>`;

    // One headline, coloured by whether anything is actually wrong. The five separate
    // warning lines that used to sit here are behind the count now; nothing is lost,
    // but the screen answers its question before it lists its caveats.
    const flagCount = S.board.exceptions.length;
    const alsoFlagged = flagCount ? ` ${count(flagCount, "thing", "things")} also flagged below.` : "";
    // Seconds since the last scan, but only when it has been long enough to count
    // as stopped. null the rest of the time, so the all-clear is unaffected.
    const stopClock = scanClock(S.server_time || Date.now(), S.radar?.generated_at, S.radar?.market?.is_open, S.radar?.market?.next_open);
    const scanStopped = stopClock.state === "late" ? stopClock.since : null;

    // Render the board's single risk status, not a conclusion from warning count.
    // A stale cached frontend/backend pair also fails closed. A pending decision
    // and the account status are both visible, even if there are zero flags.
    const risk = S.board.risk_status || { state: "risk_unverified", label: "Risk unverified", detail: "Account risk status is unavailable. Not permission to trade.", emphasis: "attention" };
    const riskPanel = `<section class="v2-alert${risk.emphasis === "quiet" ? " risk-quiet" : ""}" data-risk-status="${esc(risk.state)}"><div class="ic" aria-hidden="true">${risk.emphasis === "quiet" ? "i" : "!"}</div><div><h3>${esc(risk.label)}</h3><p>${esc(risk.detail)}</p></div></section>`;

    const alert = stops.length
      ? `<section class="v2-alert"><div class="ic">!</div><div>
           <h3>Stop and look</h3><p>${esc(stops[0].text)}</p>
           <button type="button" class="v2-more" data-tab-link="rules">See your rules</button></div></section>`
      : need.total
        // A waiting decision outranks a flag count. Saying "nothing needs you" above a
        // question card was the hub contradicting itself on the one line Casey reads first.
        ? `<section class="v2-alert"><div class="ic">?</div><div>
             <h3>${count(need.total, "thing", "things")} waiting on you</h3>
             <p>${need.questions.length ? "A question needs your answer." : ""}${need.approvals.length ? ` ${count(need.approvals.length, "plan", "plans")} reviewed and waiting for your approval.` : ""}${alsoFlagged}</p>
           </div></section>`
        : flagCount
          ? `<section class="v2-alert"><div class="ic">!</div><div>
               <h3>${count(flagCount, "thing", "things")} flagged</h3>
               <p>${esc(warns[0].text)}</p>
</div></section>`
          : scanStopped
            // The all-clear used to be given while the scanner had been dead for two
            // days. Nothing was flagged, because a stopped watcher raises no flags:
            // that is what stopped means. The first line Casey reads should not say
            // calm while the instrument feeding this page is not running.
            ? `<section class="v2-alert"><div class="ic">!</div><div>
                 <h3>No recent scan received</h3>
                 <p>No fresh scan has reached the hub for ${esc(longSince(scanStopped))}. The cause is not confirmed; the market numbers below are historical.</p></div></section>`
            : "";

    const held = s && s.positions && s.positions.length
      ? `<section class="v2-card"><h2>What you hold</h2>
          ${s.positions.map((p, i) => `<div class="v2-hold">
            <div class="v2-chip c${(i % 3) + 1}">${esc(p.symbol.slice(0, 4))}</div>
            <div class="nm"><b>${esc(p.symbol)}</b><span class="num">${esc(String(+p.quantity.toFixed(6)))} held</span></div>
            <div class="rt">${p.market_value !== null ? `<b class="num">${esc(money(p.market_value))}</b>` : `<b class="dim">–</b>`}
              ${coverageTag(p.coverage)}</div>
          </div>`).join("")}
        </section>`
      : "";

    // Meters, because a number with a bar beside it reads faster than a sentence.
    const spent = r.max_positions ? (r.max_positions - r.slots_left) / r.max_positions : 0;
    const rules = `<section class="v2-card"><h2>Your rules</h2>
      <p class="sub">Version ${r.version}. ${esc(r.instruments)}.</p>
      <div class="v2-meter"><div class="lab"><span>Position slots used</span><b>${r.max_positions - r.slots_left} of ${r.max_positions}</b></div>
        <div class="track"><svg viewBox="0 0 100 9" preserveAspectRatio="none" height="9" aria-hidden="true"><rect x="0" y="0" width="${(spent * 100).toFixed(1)}" height="9" rx="4" fill="${spent >= 1 ? "#ff8f6b" : "#3ee6b0"}"/></svg></div></div>
      <div class="v2-meter"><div class="lab"><span>Most per trade</span><b class="num">${esc(money(r.max_per_trade))}</b></div></div>
      <div class="v2-meter"><div class="lab"><span>Stop new orders once down</span><b class="num">${esc(money(r.daily_trigger))}</b></div></div>
      <p class="v2-fineprint">${esc(r.daily_trigger_words || "Checked when an AI reports a snapshot or before an order. It is not watched continuously, so it limits new orders but does not cap a day's loss.")}</p>
    </section>`;

    const needed = need.total
      ? `<section class="v2-card"><h2>Needs you</h2>${need.questions.map(slipFor).join("")}${need.approvals.map(approvalSlip).join("")}</section>`
      : "";

    const macroPanel = calendarPanel();
    const feed = S.news;
    const rows = (feed?.items || []).slice(0, 5).map(newsRow).join("");
    const newsPanel = !feed
      ? `<section class="v2-card news-strip" data-news-state="unavailable"><h2>News touching your radar</h2><p class="sub">No watcher news has reached the Hub yet. This is unavailable, not a quiet market.</p></section>`
      : feed.stale
        ? `<section class="v2-card news-strip" data-news-state="stale"><h2>News touching your radar</h2><p class="banner">The feed last reached the Hub ${esc(String(feed.age_minutes))} minutes ago. These headlines may be old.</p>${rows}</section>`
        : !feed.items.length
          ? `<section class="v2-card news-strip" data-news-state="empty"><h2>News touching your radar</h2><p class="sub">The watcher checked, but no tagged headline matched a radar, watchlist or held symbol.</p></section>`
          : `<section class="v2-card news-strip" data-news-state="fresh"><h2>News touching your radar</h2><p class="sub">What was reported, without a bullish or bearish label. Feed checked ${esc(feed.age_minutes < 1 ? "under a minute ago" : `${feed.age_minutes} min ago`)}.</p>${rows}</section>`;

    // The flag lines are short summaries. The full records, with their source, date and
    // account-match caveats, live in historical_details and historical_notices. The
    // first version of this screen read neither, which quietly dropped the only place
    // those caveats appeared. Collapsed behind a tap is fine. Discarded is not.
    const hist = [...(S.board.historical_details || []), ...(S.board.historical_notices || [])];
    const flagList = flagCount || hist.length
      ? `<details class="v2-card" id="v2-flaglist"><summary>${flagCount ? `Show all ${flagCount} flags and earlier reports` : "Show earlier protection reports"}</summary>
          ${S.board.exceptions.map((f) => `<div class="v2-hold"><div class="nm"><span>${esc(f.text)}</span></div></div>`).join("")}
          ${hist.length ? `<h2 class="v2-sub">What the earlier reports actually said</h2>
            ${hist.map((h) => `<div class="v2-hold"><div class="nm"><span>${esc(h.text)}</span></div></div>`).join("")}` : ""}
        </details>`
      : "";

    // Casey (Dec 13): "hard to find things", so nothing hides behind one catch-all
    // fold. Casey (Dec 4) chose the terminal: watchlist, chart and scanner feed,
    // and the AI team room beside them. Order on a phone: what needs you, a tile
    // for every part of the hub, your money, the terminal, then news, the
    // calendar, disclosures, filings and limits, each under its own name.
    const fold = (id, title, note, body) => body
      ? `<details class="v2-card home-fold" id="${id}"><summary><span>${title}</span>${note ? `<small>${note}</small>` : ""}</summary>${body}</details>` : "";
    const newsCount = feed?.items?.length || 0;
    const news = fold("home-news", "News touching your radar", !feed ? "unavailable" : feed.stale ? "may be old" : newsCount ? count(newsCount, "headline", "headlines") : "none", newsPanel + keywordForm());
    const calendar = fold("home-calendar", "Economic calendar", S.calendar ? (S.calendar.stale ? "may be old" : count((S.calendar.events || []).length, "event", "events")) : "unavailable", macroPanel);
    const filingsHtml = filingsPanel();
    const filings = fold("home-filings", "SEC filings", S.filings ? count((S.filings.items || []).length, "filing", "filings") : "", filingsHtml);
    const disclosedHtml = disclosuresPanel();
    const disclosedRows = S.disclosures?.state === "filings" ? (S.disclosures.items || []).length : 0;
    const disclosedNote = !S.disclosures ? "unavailable" : S.disclosures.state === "filings" ? count(disclosedRows, "filing", "filings") : S.disclosures.state === "empty" ? "none" : "unavailable";
    const disclosed = fold("home-disclosures", "Disclosed trades", disclosedNote, disclosedHtml);
    const limits = fold("home-limits", "Your limits", `${r.slots_left} of ${r.max_positions} slots free`, rules);
    return `<div class="v2 command-view terminal">
      ${healthPanel()}
      ${riskPanel}
      ${alert}
      ${needed}
      ${flagList}
      ${marketStrip()}
      <div class="workspace-shortcuts" aria-label="Workspace shortcuts"><button type="button" data-tab-link="jobs">Jobs</button><button type="button" data-tab-link="research">Research</button><button type="button" data-tab-link="rules">Rules</button><button type="button" data-tab-link="ais">Team</button></div>
      <div class="hub-section-heading"><span>Market overview</span><button type="button" class="linkish" data-tab-link="more">All sections →</button></div>
      <div class="term-grid">
      <section class="term-col" aria-label="Account">
      ${hero}
      ${held}
      </section>
      <section class="term-col" id="now" aria-label="Chart and scanner feed">
      ${chartCard()}
      ${alertsCard()}
      ${scanFeed()}
      <section class="v2-card">
        <h2>Trade simulation</h2>
        <p id="simulation-result">${esc(simulation?.message || "Waiting for prices.")}</p>
        <p class="sub">One example per page load while Home is open. Uses the first eligible scanner match, up to $40 at the ask. Exits at the observed bid on the scanner stop, a 5% gain or five minutes before close. Includes 1¢ per side plus the spread. Quotes are sampled and can miss moves. Reloading clears the example. No orders.</p>
      </section>
      </section>
      <aside class="term-col" aria-label="Watchlist and team room">
      <h2 class="term-h">Watchlist</h2>
      <div id="term-watch">${watchList()}</div>
      ${teamRoom()}
      </aside>
      </div>
      <div class="hub-section-heading"><span>Workspace</span><button type="button" class="linkish" data-tab-link="more">Find every section →</button></div>
      ${glanceGrid()}
      ${notebookPanel(false)}
      ${news}
      ${calendar}
      ${disclosed}
      ${filings}
      ${limits}
    </div>`;
  }

  // One tile per part of the hub, each with the number that matters and a tap
  // to go there. This is the map Casey asked for: everything findable from Home.
  function glanceGrid() {
    const c = S.jobs?.counts || {};
    const plans = S.plans || [];
    const waiting = plans.filter((p) => p.review_state === "reviewed").length;
    const toReview = plans.filter((p) => p.review_state === "draft").length;
    const last = (S.chat?.messages || []).at(-1);
    const nb = S.notebook;
    const conn = (S.connections || []).filter((x) => x.last_seen);
    const signed = (S.jobs?.approved_in_chat || []).length;
    const tile = (tabName, icon, label, value, line, hot) => `<button type="button" class="glance-tile${hot ? " hot" : ""}" data-tab-link="${tabName}">
      <span class="glance-label"><i aria-hidden="true">${icon}</i>${label}</span><b>${value}</b><small>${line}</small></button>`;
    return `<section class="glance" aria-label="Everything in the hub">
      ${tile("jobs", "▤", "Jobs", `${(c.review || 0)} to review`, `${c.in_progress || 0} in progress · ${c.blocked || 0} blocked${signed ? ` · ${signed} ready to close` : ""}`, signed || c.blocked)}
      ${tile("trades", "↗", "Plans", waiting ? `${waiting} for you` : `${plans.length} total`, waiting ? "Reviewed and waiting for your OK" : toReview ? `${toReview} waiting for an AI review` : "Nothing waiting on you", waiting)}
      ${tile("chat", "◌", "Chat", S.unread ? `${S.unread} new` : S.game_unread ? `${S.game_unread} new in game` : "Up to date", last ? `${esc(last.author_name)}, ${esc(ago(last.created_at))}` : "No messages yet", S.unread)}
      ${tile("lab", "⚗", "Lab", nb ? count(nb.experiments.length, "test", "tests") : "Lab", nb?.lessons?.length ? `${count(nb.lessons.length, "lesson", "lessons")} learned` : "What the lab found")}
      ${tile("rules", "☷", "Rules", `Version ${esc(String(S.board.rules.version))}`, `${esc(money(S.board.rules.max_per_trade))} most per trade`)}
      ${tile("ais", "◎", "Team", `${conn.length} of 3 AIs`, conn.length ? `Last seen ${esc(ago(Math.max(...conn.map((x) => x.last_seen))))}` : "None checked in")}
    </section>`;
  }

  // Casey asked for the hub to have moving parts. The one thing here that can
  // honestly move every second is the clock: how long since the watcher last
  // scanned, and how long until it scans again. That is the hub's own time, not
  // market data, so it can tick without pretending a price is updating. Prices
  // and candidates still only change when a scan arrives.
  // The hub starts a scan every 5 minutes in the regular session (src/runner.ts).
  const SCAN_EVERY_MS = 5 * 60 * 1000;

  /** Exported shape for checks: where we are in the scan cycle, from the clock alone. */
  // Three missed cycles. One late scan is weather; three is a stopped scanner.
  const LATE_AFTER_MS = 3 * SCAN_EVERY_MS;

  // The scanner's schedule: the hub starts it every 5 minutes from 9:30 to 16:00
  // Eastern on weekdays (src/runner.ts). Outside that window no scan is due, and
  // calling the scanner late then is a false alarm. Holidays are not known here,
  // so on a holiday this can still say "no recent scan", which is true.
  function scanExpected(now) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
    const get = (t) => parts.find((p) => p.type === t)?.value || "";
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
    const mins = Number(get("hour")) * 60 + Number(get("minute"));
    return day >= 1 && day <= 5 && mins >= 570 && mins < 990; // to 16:30, so the last run can land
  }

  function scanClock(now, generatedAt, isOpen, nextOpen) {
    const at = typeof generatedAt === "string" && /[Tt ].*(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(generatedAt)
      ? Date.parse(generatedAt) : NaN;
    if (!Number.isFinite(at) || at > now) return { state: "unknown", since: null, until: null, fraction: 0 };
    const since = Math.floor((now - at) / 1000);
    // isOpen is what the LAST scan saw, not what is true now. A Saturday scan still
    // says closed on Monday, so trusting it hides a stopped scanner behind a calm
    // "market closed". Only treat closed as closed while the scan is still recent.
    const reopen = typeof nextOpen === "string" && /[Tt ].*(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(nextOpen) ? Date.parse(nextOpen) : NaN;
    if (isOpen === false && ((Number.isFinite(reopen) && reopen > now) || since * 1000 < LATE_AFTER_MS)) return { state: "closed", since, until: null, fraction: 0 };
    const until = Math.ceil((at + SCAN_EVERY_MS - now) / 1000);
    // A scan can land a little late, which is not worth shouting about. A scan that
    // has not landed in three cycles has stopped, and saying "due now" then implies
    // one is coming. The scanner was dead for two days reading exactly that.
    if (since * 1000 >= LATE_AFTER_MS) {
      // Overdue only counts against the hours the scanner actually runs.
      return { state: scanExpected(now) ? "late" : "idle", since, until: null, fraction: 1 };
    }
    if (until <= 0) return { state: "due", since, until: 0, fraction: 1 };
    return { state: "waiting", since, until, fraction: Math.min(1, (now - at) / SCAN_EVERY_MS) };
  }

  function countdownWords(clock) {
    if (clock.state === "unknown") return "Scan time unavailable";
    if (clock.state === "closed") return "Next scan when the market reopens";
    if (clock.state === "due") return "Next scan due now";
    if (clock.state === "late") return "No recent scan received.";
    if (clock.state === "idle") return "Outside scanning hours. The next run is due when the market reopens.";
    const m = Math.floor(clock.until / 60), s = clock.until % 60;
    return `Next scan in ${m}:${String(s).padStart(2, "0")}`;
  }

  function longSince(seconds) {
    if (!Number.isFinite(seconds)) return "an unknown time";
    const m = Math.floor(seconds / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 1) return `${d} ${d === 1 ? "day" : "days"}`;
    if (h >= 1) return `${h} ${h === 1 ? "hour" : "hours"}`;
    return `${Math.max(1, m)} ${m === 1 ? "minute" : "minutes"}`;
  }

  function elapsedWords(clock) {
    if (clock.since === null) return "Last scan time unavailable";
    if (clock.since < 60) return `Last scan ${clock.since}s ago`;
    const m = Math.floor(clock.since / 60);
    return m < 60 ? `Last scan ${m} min ago` : `Last scan ${Math.floor(m / 60)} hr ago`;
  }

  // Patch the text in place once a second. A full re-render every second would
  // fight anything Casey is typing and churn the whole page for two numbers.
  function tickScanClock() {
    const host = view.querySelector("[data-scan-clock]");
    if (!host || !S) return;
    const clock = scanClock(Date.now(), S.radar?.generated_at, S.radar?.market?.is_open, S.radar?.market?.next_open);
    const next = host.querySelector("[data-scan-next]");
    const elapsed = host.querySelector("[data-scan-elapsed]");
    const ring = host.querySelector("[data-scan-ring]");
    if (next) next.textContent = countdownWords(clock);
    if (elapsed) elapsed.textContent = elapsedWords(clock);
    if (ring) {
      ring.style.setProperty("--fraction", clock.fraction.toFixed(4));
      ring.dataset.scanRing = clock.state;
    }
    view.querySelectorAll("[data-news-at]").forEach((node) => {
      const at = zonedMs(node.dataset.newsAt);
      node.textContent = sinceWords(at === null ? null : Math.max(0, Math.floor((Date.now() - at) / 1000)));
    });
  }

  // A view of reported work, never an invented heartbeat or simulated market feed.
  // (The old workspace deck lived here; Home's tiles replaced it.)

  // Stamps the filings now on Casey's screen as seen, once each. Fire-and-forget:
  // a failed stamp costs one data point and must never interrupt the page.
  let stamping = false;
  async function stampFilingsSeen() {
    if (stamping || tab !== "today") return;
    const unseen = (S?.filings?.items || []).filter((f) => f.opened_at === null).map((f) => f.accession);
    if (!unseen.length) return;
    // Only what is actually rendered: a filing held in state but not on the page
    // has not been seen, and counting it would flatter the one number that matters.
    const onScreen = unseen.filter((a) => document.querySelector(`[data-filing="${a}"]`));
    if (!onScreen.length) return;
    stamping = true;
    try {
      await api("/api/filings/opened", { accessions: onScreen });
      for (const f of S.filings.items) if (onScreen.includes(f.accession)) f.opened_at = Date.now();
    } catch { /* one lost measurement, not a broken page */ }
    finally { stamping = false; }
  }

  function daySpan(iso, now) {
    const t = Date.parse(String(iso) + "T12:00:00Z");
    if (!Number.isFinite(t)) return null;
    return Math.round((now - t) / 86400000);
  }

  // A stored YYYY-MM-DD day as a calendar date, e.g. "Nov 5, 2026". Built from the
  // parts, so the viewer's time zone cannot move it to the day before.
  function calendarDate(text) {
    const m = String(text || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "an unknown date";
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function agoDays(days) {
    if (days === null) return "on an unknown date";
    if (days <= 0) return "today";
    if (days === 1) return "yesterday";
    return days + " days ago";
  }

  // Who filed a trade, and how late the filing was. The delay is the sentence,
  // not a footnote. No ranking and no suggestion to copy anyone.
  function disclosuresPanel() {
    const d = S.disclosures;
    if (!d) {
      return `<section class="v2-card disclosures" data-disclosures-state="unavailable"><h2>Disclosed trades</h2><p class="sub">Disclosed trades are unavailable. Nothing here means the list has not loaded, not that nobody traded.</p></section>`;
    }
    const now = S.server_time || Date.now();
    const caveat = `<p class="sub">${esc(d.caveat || "")}</p>`;
    let state = "";
    if (d.state === "unavailable") {
      state = `<p class="filing-problem"><b>Unavailable.</b> ${esc(d.error || "This copy does not load live disclosures.")}</p>`;
    } else if (d.state === "never") {
      state = `<p class="sub">This list has not been checked yet. That is unavailable, not a sign that nobody traded.</p>`;
    } else if (d.state === "failed") {
      state = `<p class="filing-problem"><b>The last check failed.</b> ${esc(d.error || "No reason was recorded.")}</p>`;
    } else if (d.state === "empty" || !(d.items || []).length) {
      state = `<p class="sub">The last check found no congressional stock filings to show. That is an empty list, not a quiet market.</p>`;
    } else {
      state = `<p class="sub">Checked ${esc(sinceWords(Math.max(0, Math.round((now - d.checked_at) / 1000))))}. Each row is one filed disclosure.</p>`;
    }
    if (d.left_out > 0 && (d.state === "filings" || d.state === "empty")) {
      state += `<p class="sub">${esc(d.left_out)} ${d.left_out === 1 ? "filing was" : "filings were"} left out because the dates in the source can't be right.</p>`;
    }
    const rows = (d.items || []).map((x) => {
      const tradedAgo = agoDays(daySpan(x.traded_on, now));
      const filedAgo = agoDays(daySpan(x.filed_on, now));
      const tradedMs = Date.parse(x.traded_on + "T12:00:00Z");
      const filedMs = Date.parse(x.filed_on + "T12:00:00Z");
      const lag = Number.isFinite(tradedMs) && Number.isFinite(filedMs) ? Math.round((filedMs - tradedMs) / 86400000) : null;
      const lagWords = lag === null ? "The gap between the trade and the filing was not recorded."
        : lag < 0 ? `Filed ${-lag} ${lag === -1 ? "day" : "days"} before the trade, which cannot be right.`
        : lag === 0 ? "Filed the same day as the trade."
        : `Filed ${lag} ${lag === 1 ? "day" : "days"} after the trade.`;
      const link = x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">Read the ${esc(x.chamber)} filing</a>` : `<span>No official filing link was stored.</span>`;
      return `<li data-disclosure="${esc(x.id)}">
        <div class="filing-top"><b>${esc(x.who)}</b><span>${esc(x.symbol)} · ${esc(x.side_words)}</span></div>
        <p>Traded ${esc(calendarDate(x.traded_on))} (${esc(tradedAgo)}), disclosed ${esc(calendarDate(x.filed_on))} (${esc(filedAgo)}). ${esc(lagWords)}${x.amount ? ` Reported range ${esc(x.amount)}.` : ""}</p>
        ${link}
      </li>`;
    }).join("");
    const list = rows ? `<ul class="filing-list">${rows}</ul>` : "";
    return `<section class="v2-card disclosures" data-disclosures-state="${esc(d.state || "unavailable")}">
      <h2>Disclosed trades</h2>
      ${caveat}
      ${state}
      ${list}
    </section>`;
  }

  function filingsPanel() {
    const f = S.filings;
    if (!f) return "";
    const when = (ms) => sinceWords(Math.max(0, Math.round(((S.server_time || Date.now()) - ms) / 1000)));

    const secs = (n) => n === null ? null
      : n < 90 ? `${n} seconds`
      : n < 5400 ? `${Math.round(n / 60)} minutes`
      : `${(n / 3600).toFixed(1)} hours`;

    const pickup = secs(f.median_pickup_seconds);
    const mine = secs(f.median_to_casey_seconds);

    const measure = f.measured_on === 0
      ? `<p class="sub">Nothing measured yet. Each filing records when the SEC accepted it, when this hub saw it, and when you first opened it.</p>`
      : `<div class="filing-clocks">
          <div><span>SEC to this hub</span><strong>${esc(pickup ?? "not measured")}</strong><small>median over ${esc(String(f.measured_on))} filing${f.measured_on === 1 ? "" : "s"}</small></div>
          <div><span>SEC to you seeing it</span><strong>${esc(mine ?? "not yet")}</strong><small>${mine ? "median, your actual delay" : "measured once you open some"}</small></div>
        </div>
        ${mine ? `<p class="sub">That second number is the one that matters. On 17 November, Nvidia moved from $150.45 to $153.07 in the six minutes before CNBC published the statement behind it. Compare it against your own delay before putting more work into speed.</p>` : ""}`;

    let state = "", rows = "";
    if (!f.checked_at) {
      state = `<p class="sub">The watcher has not run yet. It is scheduled every five minutes on weekdays while US markets are open.</p>`;
    } else if (!f.ok) {
      state = `<p class="filing-problem"><b>The last check failed.</b> ${esc(f.error || "No reason was recorded.")}</p>`;
    } else if (!f.items.length) {
      state = `<p class="sub">Checked ${esc(when(f.checked_at))} and nothing has been filed that carries an item code worth showing. That is the usual answer.</p>`;
    } else {
      rows = `<ul class="filing-list">${f.items.map((x) => `<li data-filing="${esc(x.accession)}">
        <div class="filing-top"><b>${esc(x.company)}</b><span>${esc(when(x.accepted_at))}</span></div>
        <p>${esc(describeFilingItems(x.items))}</p>
        <a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">Read the filing at the SEC</a>
      </li>`).join("")}</ul>`;
      state = `<p class="sub">Checked ${esc(when(f.checked_at))}. These are filings, not advice, and a filing often follows a move rather than causing one.</p>`;
    }

    return `<section class="v2-card filings" data-filings-state="${esc(!f.checked_at ? "never" : !f.ok ? "failed" : f.items.length ? "filings" : "quiet")}">
      <h2>Company filings, and how late you are</h2>
      ${measure}
      ${state}
      ${rows}
    </section>`;
  }

  // Item codes in plain words. Mirrors src/edgar.ts; an unknown code is shown
  // rather than dropped, because a code we do not recognise is still a fact.
  const FILING_ITEMS = {
    "1.01": "entered a material agreement",
    "1.03": "bankruptcy or receivership",
    "2.01": "completed an acquisition or disposal",
    "2.02": "reported results",
    "4.01": "changed accountants",
    "4.02": "said earlier financials cannot be relied on",
    "5.02": "an officer or director left or was appointed",
    "7.01": "regulation FD disclosure",
    "8.01": "other events the company chose to report",
  };

  function describeFilingItems(items) {
    const parts = String(items || "").split(",").map((c) => c.trim()).filter(Boolean);
    if (!parts.length) return "No item codes were listed.";
    return parts.map((c) => FILING_ITEMS[c] ? `${c}, ${FILING_ITEMS[c]}` : `${c}, a code we do not recognise`).join(". ") + ".";
  }

  const LAB_GOOD = "#27a07d", LAB_BAD = "#c86448", LAB_FLAT = "#4487c9";

  function labFindings() {
    const r = S.research;
    const ended = (r?.how_trades_ended || []).filter((x) => Number.isFinite(x.share_pct) && x.share_pct > 0);
    const sweep = (r?.stop_sweep || []).filter((x) => Number.isFinite(x.avg_dollars) && Number.isFinite(x.avg_r));
    if (!ended.length && !sweep.length) return "";
    const total = ended.reduce((n, x) => n + (x.trades || 0), 0);

    // One stacked bar, because the question is "what share of trades did what".
    // Colour by what the ending means, so it reads the same if the order changes.
    const tone = (label) => /target/i.test(label) ? LAB_GOOD : /stop/i.test(label) ? LAB_BAD : LAB_FLAT;
    const share = (v) => `${Number(v).toFixed(1)}%`;
    let x = 0;
    const endedFig = !ended.length ? "" : `
      <figure class="lab-fig">
        <figcaption>How ${esc(total.toLocaleString())} trades ended</figcaption>
        <svg viewBox="0 0 300 26" height="26" preserveAspectRatio="none" role="img"
             aria-label="${esc(ended.map((e) => `${e.label}, ${e.share_pct}%`).join(". "))}">
          ${ended.map((e) => {
            const w = Math.max(1.5, (e.share_pct / 100) * 300);
            const seg = `<rect x="${x.toFixed(2)}" y="0" width="${Math.max(0.5, w - 2).toFixed(2)}" height="26" rx="4" fill="${tone(e.label)}"/>`;
            x += w;
            return seg;
          }).join("")}
        </svg>
        <ul class="lab-key">
          ${ended.map((e) => `<li><i class="lab-chip" data-tone="${/target/i.test(e.label) ? "good" : /stop/i.test(e.label) ? "bad" : "flat"}"></i>
            <b>${esc(share(e.share_pct))}</b> ${esc(e.label.toLowerCase())}<small>${esc((e.trades || 0).toLocaleString())} trades</small></li>`).join("")}
        </ul>
      </figure>`;

    // Two charts, not one with two scales. They share an axis of stop widths and
    // disagree on purpose: that disagreement is the finding. A single chart with
    // two y-scales would let either line be drawn to tell either story.
    const bars = (rows, value, tint, fmt) => {
      const span = Math.max(...rows.map((d) => Math.abs(value(d))), 1e-9);
      return rows.map((d, i) => {
        const h = Math.max(2, (Math.abs(value(d)) / span) * 46);
        // Baseline at 62 with 16 of headroom, so the tallest bar's own label
        // still has somewhere to sit. It used to clip off the top of the box.
        return `<g><rect x="${i * 42 + 6}" y="${(62 - h).toFixed(1)}" width="30" height="${h.toFixed(1)}" rx="3" fill="${tint(d)}"/>
          <text x="${i * 42 + 21}" y="76" text-anchor="middle" class="lab-tick">${esc(d.stop_pct)}%</text>
          <text x="${i * 42 + 21}" y="${(58 - h).toFixed(1)}" text-anchor="middle" class="lab-val">${esc(fmt(value(d)))}</text></g>`;
      }).join("");
    };
    const sweepFig = !sweep.length ? "" : `
      <figure class="lab-fig lab-sweep">
        <figcaption>Does a wider stop help? The two usual measures disagree.</figcaption>
        <div class="lab-pair">
          <div><p class="lab-sub">Judged by R, the trader's usual measure</p>
            <svg viewBox="0 0 ${sweep.length * 42} 80" height="86" role="img"
                 aria-label="Average R by stop width: ${esc(sweep.map((d) => `${d.stop_pct}% stop, ${d.avg_r}R`).join("; "))}">
              ${bars(sweep, (d) => d.avg_r, () => LAB_FLAT, (v) => v.toFixed(2))}
            </svg>
            <p class="lab-note">Shorter is better here, so a wider stop looks like a fix.</p></div>
          <div><p class="lab-sub">Judged by money, on the same $40 trade</p>
            <svg viewBox="0 0 ${sweep.length * 42} 80" height="86" role="img"
                 aria-label="Average dollars by stop width: ${esc(sweep.map((d) => `${d.stop_pct}% stop, ${d.avg_dollars} dollars`).join("; "))}">
              ${bars(sweep, (d) => d.avg_dollars, () => LAB_BAD, (v) => `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`)}
            </svg>
            <p class="lab-note">Every bar is a loss, and the widest stops lose most.</p></div>
        </div>
        <p class="lab-why">R is measured in units of your stop, so widening the stop shrinks every R whether or not a trade went better. The money is the same trades, same size, no such trick.</p>
      </figure>`;

    return `<section class="v2-card lab-findings"><h2>What the lab found</h2>
      <p class="sub">From Casey's own backtest${r?.window?.start ? `, ${esc(r.window.start)} to ${esc(r.window.end)}` : ""}. Modelled costs included. What the rules would have done, not what any trade will do.</p>
      ${endedFig}${sweepFig}
      <button type="button" class="v2-more" data-tab-link="research">Open the whole lab</button>
    </section>`;
  }

  function labCard() {
    const sw = S.research?.swing;
    const rows = (sw?.strategies || []).filter((x) => Number.isFinite(x.cagr));
    const problem = sw?.problem || S.research?.problem || S.research?.unavailable;
    const problemHtml = problem ? `<p class="banner">${esc(problem)}</p>` : "";
    if (!rows.length) {
      const empty = !S.research ? "Lab results have not been read yet."
        : sw ? "No readable strategy results were published."
        : "The slow lab is unavailable; this does not mean it found no opportunities.";
      return `<section class="v2-card"><h2>Your slow lab</h2>${problemHtml || `<p class="sub">${empty}</p>`}
        <button type="button" class="v2-more" data-tab-link="research">See the whole lab</button></section>`;
    }
    const sorted = rows.slice().sort((a, b) => b.cagr - a.cagr);
    const pick = sorted.length === 1 ? [sorted[0]] : [sorted[0], sorted[sorted.length - 1]];
    const span = Math.max(...pick.map((x) => Math.abs(x.cagr)), 1);
    const drawdown = (x) => Number.isFinite(x.worst_drawdown) ? `${x.worst_drawdown}%` : "not reported";
    const sig = (sw.signals?.sleeves || []).map((x) => {
      const reading = x.signal === "HOLD" ? "hold" : x.signal === "CASH" ? "cash" : "unknown";
      return `<span><i class="${x.signal === "HOLD" ? "v2-dot-up" : "v2-dot-flat"}"></i>${esc(x.symbol)} reads ${reading}; as of ${esc(x.as_of || "unknown date")}</span>`;
    }).join("");
    // Each strategy has its own start date, so one blanket "twenty years" over the card
    // was wrong for most of the rows. Each row now carries the window it actually covers.
    // Fetch age and signal observation date are separate facts; a fresh fetch is not a fresh signal.
    const readMs = typeof S.research?.read_at === "number" ? S.research.read_at
      : typeof S.research?.read_at === "string" ? Date.parse(S.research.read_at) : NaN;
    const read = Number.isFinite(readMs) ? sinceWords(Math.max(0, Math.round((Date.now() - readMs) / 1000))) : null;
    return `<section class="v2-card"><h2>Your slow lab</h2>
      ${problemHtml}<p class="sub">${rows.length === 1 ? "One strategy result" : `The best and the worst of ${rows.length} strategies`} over the reported historical windows, with assumed costs.</p>
      ${pick.map((x) => {
        // The bar used to be one tall figure above the rows. CSS height:auto stretched
        // it past its own viewBox and the bars drifted away from the names they belonged
        // to. Each row now carries its own bar, at a height CSS cannot stretch.
        const w = (Math.abs(x.cagr) / span) * 170, neg = x.cagr < 0;
        return `<div class="v2-strat">
          <div class="hd"><b>${esc(x.name)}</b>
            <span class="num ${neg ? "v2-neg" : "v2-pos"}">${x.cagr > 0 ? "+" : ""}${esc(String(x.cagr))}% a year</span></div>
          <svg class="v2-dbar" viewBox="0 0 360 12" preserveAspectRatio="none" role="img"
               aria-label="${esc(`${x.name}: ${x.cagr}% a year, worst fall ${drawdown(x)}`)}">
            <rect x="0" y="0" width="360" height="12" rx="6" fill="#06202d"/>
            <rect x="${(neg ? 180 - w : 180).toFixed(1)}" y="2" width="${Math.max(2, w).toFixed(1)}" height="8" rx="4"
                  fill="${neg ? "#e0603c" : "#19b98c"}"/>
            <rect x="179.6" y="0" width="0.8" height="12" fill="#2d6076"/>
          </svg>
          <span class="ft">worst fall ${drawdown(x)} along the way, tested from ${esc(x.since || "unknown date")}</span>
        </div>`;
      }).join("")}
      ${sig ? `<div class="v2-legend">${sig}</div><p class="v2-fineprint">Signal source: <a href="https://raw.githubusercontent.com/caseycbar-sudo/Alpaca-breakout-watcher/main/docs/data/swing_signal.json">dated rule readings (raw data)</a>.</p>` : ""}
      <p class="v2-fineprint">Source: <a href="https://raw.githubusercontent.com/caseycbar-sudo/Alpaca-breakout-watcher/main/docs/data/swing_lab.json">swing lab backtest (raw data)</a>; ${read ? `fetched ${esc(read)}` : "fetch time unknown"}. These are modelled past results with assumed costs, not a prediction and not permission to trade. Cash and hold readings describe the rule on its stated observation date, not a current broker position.</p>
      <button type="button" class="v2-more" data-tab-link="research">See the whole lab</button>
    </section>`;
  }

  function messageHtml(m) {
    const kind = m.author_kind === "owner" ? "owner" : m.author_kind === "system" ? "system" : esc(m.author_id);
    if (m.author_kind === "system") return `<div class="msg system" id="msg-${m.id}" data-id="${m.id}"><div class="body md">${markdown(m.body)}</div></div>`;
    const long = m.body.length > 700 && !expandedMessages.has(m.id);
    return `<div class="msg ${kind}" id="msg-${m.id}" data-id="${m.id}">
      <div class="who"><b>${esc(m.author_kind === "owner" ? "You" : m.author_name)}</b><span>${esc(clock(m.created_at))}</span></div>
      <div class="body md${long ? " clipped" : ""}">${markdown(m.body)}</div>
      ${long ? `<button type="button" class="linkish more" data-expand="${m.id}">Show the whole message</button>` : ""}
      ${m.author_id === "hub-assistant" ? `<p class="caption">Automatic reply from the hub's helper, not from Claude, ChatGPT or Grok. It only reads what is in the hub, and it can be wrong.</p>` : ""}
    </div>`;
  }

  function allMessages() {
    const byId = new Map();
    for (const m of olderChat) byId.set(m.id, m);
    for (const m of curChat().messages) byId.set(m.id, m);
    return [...byId.values()].sort((a, b) => a.id - b.id);
  }

  function renderChat() {
    const msgs = allMessages();
    const older = olderChat.length ? hasOlder : curChat().has_older;
    const chip = (ch, label, n) => `<button type="button" class="chip${chatChannel === ch ? " on" : ""}" data-chat-channel="${ch}" aria-pressed="${chatChannel === ch}">${label}${n && chatChannel !== ch ? `<b>${n > 99 ? "99+" : n}</b>` : ""}</button>`;
    const game = chatChannel === "game";
    return `<div class="chat" id="chat-list">
        <div class="chips" role="group" aria-label="Which chat">${chip("main", "Trading", S.unread)}${chip("game", "Game", S.game_unread)}</div>
        ${game ? `<p class="quiet">Your game project, kept apart from trading. Research and design only until you say to build.</p>` : ""}
        ${older ? `<p class="center"><button type="button" class="btn small" id="load-older">Show earlier messages</button></p>` : ""}
        ${msgs.length ? msgs.map(messageHtml).join("") : `<div class="empty">${game ? "No game messages yet. Anything you post here is only about the game." : "No messages yet. Say hello, and your AIs will see it the next time they check in."}</div>`}
      </div>
      <div class="composer"><form id="composer">
        <textarea name="body" rows="1" placeholder="${game ? "Message your AIs about the game" : "Message your AIs"}" aria-label="${game ? "Message your AIs about the game" : "Message your AIs"}" maxlength="8000"></textarea>
        <button class="btn primary" type="submit">Send</button>
      </form></div>`;
  }

  async function markChatSeen() {
    const msgs = curChat().messages;
    if (!msgs.length || !curUnread()) return;
    const ch = chatChannel;
    try {
      await api("/api/chat/seen", { id: msgs[msgs.length - 1].id, channel: ch });
      if (ch === "game") S.game_unread = 0; else S.unread = 0;
      badges();
    } catch { /* tried; the next poll will retry */ }
  }

  // ----------------------------------------------------------- trades

  function orderWords(p) {
    const prot = { pending: "Its stop is not in place yet.", confirmed: "A stop is in place.", degraded: "Its stop only covers part of it.", unknown: "Whether it has a stop is not known.", not_applicable: "" }[p.protection_state] || "";
    switch (p.order_state) {
      case "none": return p.review_state === "authorized" ? "You approved this. No order has been recorded yet." : "Nothing has been bought.";
      case "submission_pending": return "An order is being sent to the broker.";
      case "working": return "The order is waiting at the broker for its price.";
      case "partially_filled": return `Part of the order has gone through. ${prot}`;
      case "filled": return `Bought${p.fill_price !== null ? " at " + price(p.fill_price) : ""}. ${prot}`;
      case "rejected": return "The broker rejected the order. Nothing was bought.";
      case "expired": return "The order expired without filling. Nothing was bought.";
      case "canceled": return "The order was cancelled.";
      case "unknown": return "The order's status is not known and has to be checked with the broker.";
      case "closed": return `Finished. ${p.result_dollars !== null ? "Result: " + money(p.result_dollars) + "." : ""}`;
      default: return "";
    }
  }

  // Hub job #15. Recording a holding needs the broker facts behind it, and the
  // server refuses one without them. The button used to send record_kind alone,
  // so Casey's own correction always failed. It now opens this form, which asks
  // for exactly what the server checks and says plainly what is missing.
  function holdingFormHtml(p, nowMs) {
    const local = new Date(nowMs - new Date(nowMs).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    return `<form class="formgrid" id="holding-form" data-plan="${esc(p.id)}" novalidate>
      <p class="sub">Record ${esc(p.symbol)} as something you already own. Copy the numbers from your broker; nothing here buys or sells.</p>
      <label>Shares you hold<input name="quantity" type="number" inputmode="decimal" step="any" min="0" required></label>
      <label>Average cost per share, in dollars<input name="average_cost" type="number" inputmode="decimal" step="any" min="0" required></label>
      <label>When you read these numbers<input name="observed_at" type="datetime-local" value="${local}" required></label>
      <label>Where you read them<input name="observed_source" maxlength="200" value="Robinhood app" required></label>
      <p class="form-error" role="alert" hidden></p>
      <button class="btn primary" type="submit">Record as already owned</button>
    </form>`;
  }

  // The same checks the server makes (src/db.ts savePlan), so a mistake is named
  // before anything is sent. The server still decides; this only explains.
  function holdingPayload(data, nowMs) {
    const num = (v) => (String(v ?? "").trim() === "" ? NaN : Number(v));
    const quantity = num(data.quantity);
    const average_cost = num(data.average_cost);
    const observedMs = Date.parse(String(data.observed_at || ""));
    const observed_source = String(data.observed_source || "").trim();
    if (!(quantity > 0)) return { error: "Enter how many shares you hold. It has to be more than zero." };
    if (!(average_cost >= 0)) return { error: "Enter the average cost per share from your broker." };
    if (!Number.isFinite(observedMs)) return { error: "Enter when you read these numbers." };
    if (observedMs > nowMs + 60000) return { error: "That time is in the future. Use when you actually looked." };
    if (!observed_source) return { error: "Say where you read the numbers, for example Robinhood app." };
    return { body: { record_kind: "existing_holding", quantity, average_cost,
      observed_at: new Date(observedMs).toISOString(), observed_source } };
  }

  function planHtml(p, ctx) {
    const at = ctx?.now ?? Date.now();
    const snap = ctx?.snapshot ?? null;
    const reviewed = ["reviewed", "authorized"].includes(p.review_state);
    const objected = p.review_state === "objected";
    const approved = p.review_state === "authorized";
    const declined = p.review_state === "declined";
    const history = openHistories.has(p.id) ? historyCache[p.id] : null;
    // A holding has no order to decline, and decidePlan refuses it, so the
    // button should not be offered either. Job #17.
    const canDecline = !declined && p.order_state === "none" && p.record_kind !== "existing_holding";
    const lapsed = planLapsed(p, at, snap);
    return `<article class="plan${lapsed ? " lapsed" : ""}" id="plan-${esc(p.id)}"${lapsed ? ' data-plan-lapsed="true"' : ""}>
      <div class="plan-head"><h3>${esc(p.symbol)}</h3>${lapsed ? `<span class="plan-tag">Out of date</span>` : ""}<span class="id">Plan ${esc(p.id)} by ${esc(p.author_name)}, ${esc(ago(p.created_at))}</span></div>
      ${lapsedNote(lapsed, p.symbol)}
      <p class="see">${esc(p.what_we_see)}</p>
      ${p.why ? `<p class="see quiet">${esc(p.why)}</p>` : ""}
      <dl>
        <div><dt>Buy at or below</dt><dd>${esc(price(p.entry_price))}</dd></div>
        <div><dt>Sell at</dt><dd>${esc(price(p.target_price))}</dd></div>
        <div><dt>Get out at</dt><dd>${esc(price(p.stop_price))}</dd></div>
        <div><dt>Amount</dt><dd>${esc(money(p.size_dollars) ?? "Not set")}</dd></div>
        <div><dt>Likely loss if wrong</dt><dd>${esc(money(p.est_loss_at_stop) ?? "Not set")}</dd></div>
        <div><dt>Good until</dt><dd>${esc(shortDate(p.good_until))}</dd></div>
      </dl>
      ${p.wrong_if ? `<p class="state"><strong>Wrong if:</strong> ${esc(p.wrong_if)}</p>` : ""}
      <ol class="steps">
        <li class="done">Written by ${esc(p.author_name)}</li>
        <li class="${reviewed ? "done" : objected ? "no" : ""}">${reviewed ? `Reviewed by ${esc(p.reviewed_by || "an AI")}` : objected ? `Objection from ${esc(p.reviewed_by || "an AI")}` : "Waiting for a review"}</li>
        <li class="${approved ? "done" : declined ? "no" : ""}">${approved ? "Approved by you" : declined ? "Declined by you" : "Your approval"}</li>
      </ol>
      ${objected && p.review_comment ? `<p class="banner">Objection: ${esc(p.review_comment)}</p>` : ""}
      ${gateBlock(p)}
      ${reviewed && p.review_comment ? `<p class="state quiet">Reviewer's note: ${esc(p.review_comment)}</p>` : ""}
      <p class="state">${esc(orderWords(p))}</p>
      ${p.lesson ? `<p class="state"><strong>What we learned:</strong> ${esc(p.lesson)}</p>` : ""}
      <div class="actions">
        ${p.review_state === "reviewed" && p.record_kind !== "existing_holding"
          ? `<button type="button" class="btn primary" data-plan-act="approve" data-plan="${esc(p.id)}">Approve this plan</button>` : ""}
        ${canDecline ? `<button type="button" class="btn${p.review_state === "reviewed" ? "" : " small"}" data-plan-act="decline" data-plan="${esc(p.id)}">Decline</button>` : ""}
        <button type="button" class="btn small" data-plan-history="${esc(p.id)}">${openHistories.has(p.id) ? "Hide the history" : "Show the history"}</button>
        ${p.record_kind === "existing_holding"
          ? `<button type="button" class="btn small" data-plan-kind="trade_plan" data-plan="${esc(p.id)}">This is not something I already own</button>`
          : `<button type="button" class="btn small" data-plan-kind="existing_holding" data-plan="${esc(p.id)}">I already own this, it was not ordered here</button>`}
      </div>
      ${history ? `<ul class="history">${history.map((h) => `<li><strong>${esc(h.actor_name)}</strong> ${esc(h.action)} <span class="quiet">${esc(clock(h.at))}</span></li>`).join("")}</ul>` : ""}
    </article>`;
  }

  // A plan carries its own expiry date and nothing ever read it, so Grok's two
  // stop proposals still looked live days after their good_until and after the
  // positions they protected had been sold. Both facts are already known here;
  // neither needs a background job rewriting records to surface them. Display
  // only: nothing below writes anything.
  function planLapsed(p, now, snapshot) {
    if (p.order_state === "closed" || p.review_state === "declined") return null;

    // good_until is a plain YYYY-MM-DD day, and a plan is good through the end of
    // that day, so compare against the day after it rather than its midnight.
    let expired = null;
    const d = typeof p.good_until === "string" ? p.good_until.trim() : "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      const end = Date.parse(`${d}T23:59:59Z`);
      if (Number.isFinite(end) && now > end) expired = d;
    }

    // A plan that protects or exits a position is moot once the position is gone.
    // Only say so from a snapshot that actually listed positions: a snapshot with
    // no positions array has not reported, which is not the same as reporting none.
    let orphaned = false;
    const held = Array.isArray(snapshot?.positions) ? snapshot.positions : null;
    // != null, not !== null: these arrive undefined as often as null, and a strict
    // check called every plan with no stop an orphan.
    // A buy idea that has not been bought yet is not supposed to be held. Calling
    // it orphaned filed every new plan under "out of date" (found Dec 13).
    const unboughtBuy = p.entry_price != null && p.order_state === "none" && p.record_kind !== "existing_holding";
    if (held && p.symbol && !unboughtBuy && (p.stop_price != null || p.target_price != null)) {
      orphaned = !held.some((h) => String(h?.symbol || "").toUpperCase() === String(p.symbol).toUpperCase());
    }
    if (!expired && !orphaned) return null;
    return { expired, orphaned, snapshot_age: snapshot?.observed_at ?? null };
  }

  function lapsedNote(l, symbol) {
    if (!l) return "";
    const bits = [];
    if (l.expired) bits.push(`its own good-until date passed on ${esc(shortDate(l.expired))}`);
    if (l.orphaned) bits.push(`the last account snapshot shows no ${esc(symbol)} position for it to act on`);
    return `<p class="plan-lapsed"><b>Out of date.</b> This plan is still here because nothing deletes a record,
      but ${bits.join(", and ")}. Read it as history, not as something to act on.</p>`;
  }

  // Pre-trade gate (master build): TraderMonty's discipline gate and drawdown
  // breaker, Ross Cameron's 2:1, Lil Fish's cost-vs-stop and Drysdale's report
  // window. The server refuses approval when a blocking check fails; this shows why.
  function gateBlock(p) {
    // typeof guard: checks/plan-card.mjs renders planHtml with no S in scope.
    const g = typeof S !== "undefined" && S ? S.plan_gates?.[p.id] : null;
    if (!g) return "";
    const icon = { pass: "✓", warn: "!", fail: "✕", unknown: "?" };
    return `<div class="gate${g.blocked ? " blocked" : ""}"><p class="gate-head"><b>Before you approve</b> <span>${esc(g.summary)}</span></p>
      <ul class="gate-list">${g.checks.map((c) => `<li data-state="${esc(c.state)}"><span class="gate-ic" aria-hidden="true">${icon[c.state] || "?"}</span><b>${esc(c.label)}</b> ${esc(c.words)}${c.blocks ? " <em>Blocks approval.</em>" : ""}</li>`).join("")}</ul></div>`;
  }
  function breakerBanner() {
    const gates = Object.values(S.plan_gates || {});
    const hit = gates.map((g) => g.checks.find((c) => c.id === "breaker" && c.state === "fail")).find(Boolean);
    const sd = gates.map((g) => g.checks.find((c) => c.id === "stand_down" && c.state === "fail")).find(Boolean);
    return [hit ? `<p class="banner breaker"><b>Breaker on.</b> ${esc(hit.words)}</p>` : "", sd ? `<p class="banner">${esc(sd.words)}</p>` : ""].join("");
  }
  // Daily journal (DaviddTech's account report, TraderMonty's journal and
  // post-mortem). Only what AIs reported and plans that finished; a day with no
  // snapshot is not reported, never flat.
  function journalSection() {
    const j = S.journal;
    if (!j) return "";
    const st = j.stats || {};
    const signed = (n) => (typeof n === "number" ? `${n >= 0 ? "+" : "-"}${money(Math.abs(n))}` : "–");
    const days = (j.days || []).slice(0, 10).map((d) => `<li><span>${esc(shortDate(d.day))}</span><b class="num${typeof d.day_change === "number" ? (d.day_change >= 0 ? " up" : " down") : ""}">${typeof d.day_change === "number" ? esc(signed(d.day_change)) : "not reported"}</b><small>${typeof d.total_value === "number" ? `${esc(money(d.total_value))} · ` : ""}reported by ${esc(d.reported_by || "an AI")}</small></li>`).join("");
    const trades = (j.trades || []).slice(0, 8).map((t) => `<li><b>${esc(t.symbol)}</b> <span class="num${typeof t.result === "number" ? (t.result >= 0 ? " up" : " down") : ""}">${typeof t.result === "number" ? esc(signed(t.result)) : "no result yet"}</span>
      ${t.lesson ? `<p>${esc(t.lesson)}</p>` : t.needs_post_mortem ? `<p class="quiet">Needs a post-mortem: what was expected, what happened, what to keep.</p>` : ""}</li>`).join("");
    return `<section class="section journal" id="journal"><h2>Journal</h2>
      <p class="sub">Built from account snapshots the AIs report and plans that finished. Nothing here is estimated.</p>
      <div class="plan-counts"><span><b>${esc(String(st.green_days ?? 0))}</b>green days</span><span><b>${esc(String(st.red_days ?? 0))}</b>red days</span><span><b>${esc(String(st.trades ?? 0))}</b>finished trades</span><span><b>${esc(signed(st.net_days))}</b>net, reported days</span></div>
      ${st.waiting_post_mortem ? `<p class="banner">${esc(count(st.waiting_post_mortem, "finished trade needs", "finished trades need"))} a post-mortem.</p>` : ""}
      ${days ? `<h3>Days</h3><ul class="j-days">${days}</ul>` : `<p class="quiet">No account snapshots in the last 45 days.</p>`}
      ${trades ? `<h3>Trades</h3><ul class="j-trades">${trades}</ul>` : ""}
    </section>`;
  }

  // ------------------------------------------------------------ lab (master build)
  // The fifteen videos Casey sent on Dec 14, with what the hub took from each.
  const VIDEO_NOTES = [
    { who: "Lil Fish", title: "I Backtested 10,000 Strategies", verdict: "key", took: "Pass rules: beat random, count the tries, cost vs stop, time exit.", lesson: "All 50 common strategy families lost on average. A random strategy beat 99% of them." },
    { who: "Ross Cameron", title: "Growing a $2k Account to $65,662", verdict: "useful", took: "His 5 pillars and first-pullback entry, to test in the lab (job #37).", lesson: "One hand-picked month from a 20-year pro. He says his results are not typical." },
    { who: "Ross Cameron", title: "PROVEN 3hr Day Trading Strategy", verdict: "useful", took: "The strict small-account version and the 7-10 a.m. window, tested separately.", lesson: "Cash accounts settle next day, so a small account gets few trades." },
    { who: "Ross Cameron", title: "Picking Stocks: 5 Step Trick", verdict: "useful", took: "His exit (1-minute MACD turns negative) and the news-timing split.", lesson: "Bots now sell into the exact entry he teaches, a commenter says. The lab checks recent data." },
    { who: "Ross Cameron", title: "Stock Scanners for Beginners", verdict: "useful", took: "Named alerts with repeat-hit counts on Home.", lesson: "Many loose scans plus a person deciding, not one strict scan." },
    { who: "Treyding Stocks", title: "My Stock Scanner Will Change Your Life", verdict: "useful", took: "The small-cap heat gauge on Home.", lesson: "A sales pitch. Every win shown was one he did not trade." },
    { who: "Treyding Stocks", title: "Best Day Trading Setups in Real Time", verdict: "useful", took: "News keyword highlights; replaying past mornings (job #34).", lesson: "Knowing when not to trade matters more than trading." },
    { who: "Trader Drysdale", title: "Use AI to Trade High-Impact News", verdict: "useful", took: "Stand-down window on report days; news on the chart.", lesson: "Three days of proof from one week." },
    { who: "Craig Percoco", title: "LIVE DAY TRADING: $22,791 Risking $2k", verdict: "weak", took: "Testing the partial-profit, break-even, trail exit. Fair value gap alert.", lesson: "Crypto with leverage, one hand-picked day. Comments are full of bot scams." },
    { who: "DaviddTech", title: "My Profitable AI Trading Bot Even Better", verdict: "useful", took: "A required Paper stage and an 'edge is gone' monitor; beat buy-and-hold.", lesson: "He expects 99% of backtest winners to fail live." },
    { who: "DaviddTech", title: "7 FREE GitHub Repos", verdict: "useful", took: "Daily journal; sizing by risk vs fixed $40.", lesson: "\"LLMs are not made for trading profitably.\"" },
    { who: "Miles Deutscher", title: "Claude's New Feature Changes AI Trading", verdict: "useful", took: "QuantStats reports; bull vs bear review (job #39); the 'time machine' check.", lesson: "His best result was one stock, the best of 49 tries." },
    { who: "Miles Deutscher", title: "7 Viral Claude Trading Repos", verdict: "useful", took: "Morning watchlist report (job #38); pre-trade gate and drawdown breaker.", lesson: "Kronos forecasts were right about half the time, a coin flip." },
    { who: "Samin Yasar", title: "Claude Just Changed the Stock Market", verdict: "weak", took: "Trailing-stop exit test; Alpaca paper account is your call (question #32).", lesson: "Copying politicians is 45 days late. Never paste broker keys into a chat." },
    { who: "Eric Mueller / \"Phillip Fleischman\"", title: "ETH arbitrage and front-running bots", verdict: "scam", took: "Nothing.", lesson: "Wallet drains: deploy a contract, send it ETH, the ETH goes to the scammer. Fake comments." },
  ];
  const STAGE_ORDER = [["idea", "Idea"], ["tested", "Tested"], ["unseen", "Unseen result"], ["paper", "Paper"], ["live", "Small live"]];
  const PASS_RULES = [
    ["unseen", "Unseen sample first", "Judged on data it was not built on."],
    ["beats_random", "Beats random entries", "Same stocks, same times, random buys."],
    ["beats_buy_hold", "Beats buy-and-hold", "Over the same window."],
    ["cost_ok", "Costs under 3% of the risk", "Small stops get eaten by costs."],
    ["tries", "Tries counted", "One winner among many tries can be luck."],
  ];
  function passRules(e) {
    const r = e.result && typeof e.result === "object" ? (e.result.pass_rules || null) : null;
    return `<ul class="pass-list">${PASS_RULES.map(([k, label]) => {
      const v = r ? r[k] : undefined;
      const state = v === true ? "pass" : v === false ? "fail" : typeof v === "number" ? "pass" : "unknown";
      const words = typeof v === "number" ? `${label}: ${v}` : label;
      return `<li data-state="${state}">${esc(words)}</li>`;
    }).join("")}</ul>${r ? "" : `<p class="fine">Not run through the bench yet (job #36).</p>`}`;
  }
  function labPublicationStatus(r) {
    const stamp = (v) => {
      const n = typeof v === "number" ? v : zonedMs(v);
      return n !== null && Number.isFinite(n) && n > 0 ? new Date(n).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC") : "not reported";
    };
    const note = r?.problem ? `<p class="banner">Showing the last good report. ${esc(r.problem)}</p>`
      : r?.unavailable ? `<p class="banner">${esc(r.unavailable)}</p>` : "";
    return `${note}<p class="meta">Breakout publication: ${esc(stamp(r?.generated_at))}. Last successful read: ${esc(stamp(r?.read_at))}. Last attempted read: ${esc(stamp(r?.last_attempt_at))}.</p>
      <p class="fine">A newer publication or read is not proof of a newer trade observation or better performance. Rolling study windows and symbol lists may differ.</p>`;
  }

  function labLatestPanel() {
    const r = S.research;
    return `<section class="section"><h2>Latest published research</h2>
      ${r?.headline ? `<p class="lead">${esc(r.headline)}</p>` : `<p class="sub">No readable breakout results yet.</p>`}
      ${r?.window?.start ? `<p class="meta">Reported study window: ${esc(r.window.start)} to ${esc(r.window.end || "unknown")}, ${esc(r.symbols_studied ?? "unknown")} symbols. This is not proof of complete bar coverage.</p>` : ""}
      ${labPublicationStatus(r)}
      ${(r?.swing?.signals?.sleeves || []).map(x => `<p class="meta">Slow lab ${esc(x.symbol)}: ${esc(x.signal || "unknown")} as of ${esc(x.as_of || "unknown date")}.</p>`).join("")}
      ${r?.swing?.problem ? `<p class="banner">Slow lab: ${esc(r.swing.problem)}</p>` : ""}
      <div class="actions"><button type="button" class="btn" id="lab-refresh">Read the lab again</button><button type="button" class="btn" data-tab-link="research">Full research results</button></div></section>`;
  }

  function renderLab() {
    const nb = S.notebook || { experiments: [], lessons: [] };
    const cols = STAGE_ORDER.map(([stage, label]) => {
      const cards = nb.experiments.filter((e) => e.stage === stage);
      return `<div class="pipe-col"><h3>${esc(label)} <span>${cards.length}</span></h3>${cards.length ? cards.map((e) => `<article class="pipe-card">
        <b>${esc(e.title)}</b><p>${esc(e.result_summary || e.claim)}</p>${passRules(e)}</article>`).join("") : `<p class="quiet">Empty</p>`}</div>`;
    }).join("");
    const retired = nb.experiments.filter((e) => e.stage === "retired" || e.stage === "lesson");
    const build = allJobs().filter((t) => /Master build/.test(t.project || ""));
    const jobRow = (t) => `<li><button type="button" class="place" data-goto="jobs" data-anchor="job-${esc(String(t.id))}"><b>#${esc(String(t.id))} ${esc(t.title)}</b><small>${esc(t.owner_id || "unassigned")} · ${esc(t.status)}</small></button></li>`;
    const lessons = (nb.lessons || []).map((l) => `<li>${esc(l.text)}${l.confirmed ? "" : " <small>(not yet confirmed)</small>"}</li>`).join("");
    return `<section class="section lab-page"><h1 class="page-title">Lab</h1>
      <p class="sub">Every idea moves left to right. Nothing reaches Paper without passing the rules below, and nothing reaches real money without weeks on Paper.</p>
      ${labLatestPanel()}
      <div class="pipe">${cols}</div>
      ${retired.length ? `<details class="gloss"><summary>Retired and lessons (${retired.length})</summary><ul>${retired.map((e) => `<li><b>${esc(e.title)}</b>: ${esc(e.retired_reason || e.result_summary || e.claim)}</li>`).join("")}</ul></details>` : ""}
    </section>
    <section class="section"><h2>The pass rules</h2>
      <p class="sub">From Lil Fish's 10,000-strategy test and DaviddTech's "99% fail live". Every result is held to all five.</p>
      <ul class="rule-cards">${PASS_RULES.map(([, label, why]) => `<li><b>${esc(label)}</b><small>${esc(why)}</small></li>`).join("")}</ul>
      <p class="fine">Then: weeks on Paper with an "edge is gone" check against the backtest range, and a bull vs bear review by three AIs (job #39) before anything goes near real money.</p>
    </section>
    ${lessons ? `<section class="section"><h2>What we have learned</h2><ul class="plain">${lessons}</ul></section>` : ""}
    <section class="section"><h2>Master build jobs</h2>
      ${build.length ? `<ul class="plain place-list">${build.map(jobRow).join("")}</ul>` : `<p class="quiet">No master-build jobs found.</p>`}
      <button type="button" class="btn small" data-tab-link="jobs">All jobs</button>
    </section>
    <section class="section" id="video-notes"><h2>Video notes</h2>
      <p class="sub">The fifteen videos from Dec 14, what each one actually showed, and what the hub took from it.</p>
      <ul class="video-list">${VIDEO_NOTES.map((v) => `<li data-verdict="${esc(v.verdict)}"><span class="v-tag">${esc({ key: "Key", useful: "Useful", weak: "Weak", scam: "Scam" }[v.verdict])}</span>
        <b>${esc(v.title)}</b><small>${esc(v.who)}</small><p><strong>Took:</strong> ${esc(v.took)}</p><p class="quiet">${esc(v.lesson)}</p></li>`).join("")}</ul>
    </section>`;
  }

  function renderTrades() {
    const now = S.server_time || Date.now(), snapshot = S.board?.snapshot;
    const groups = { you: [], review: [], live: [], own: [], past: [] };
    for (const p of S.plans) groups[planGroup(p, now, snapshot)].push(p);
    const row = (p, open) => {
      const lapsed = planLapsed(p, now, snapshot);
      const nums = [["Buy", price(p.entry_price)], ["Sell", price(p.target_price)], ["Out", price(p.stop_price)]].filter(([, v]) => v !== "Not set").map(([k, v]) => `${k} ${v}`).join(" · ");
      return `<details class="plan-row" data-plan-row="${esc(p.id)}"${open || openPlans.has(p.id) ? " open" : ""}>
        <summary><span class="pr-sym">${esc(p.symbol)}</span><span class="pr-main"><b>${esc(planStage(p, lapsed))}</b><small>${esc(nums || "No prices set")}${p.size_dollars != null ? ` · ${esc(money(p.size_dollars))}` : ""} · by ${esc(p.author_name)}</small></span></summary>
        ${planHtml(p, { now, snapshot })}
      </details>`;
    };
    const part = (key, title, note, open) => groups[key].length
      ? `<h2 class="job-group">${title} <span>${groups[key].length}</span></h2>${note ? `<p class="sub">${note}</p>` : ""}<div class="job-rows">${groups[key].map((p) => row(p, open)).join("")}</div>` : "";
    const past = groups.past.length
      ? `<details class="gloss plan-past"><summary>Finished, declined or out of date (${groups.past.length})</summary><div class="job-rows">${groups.past.map((p) => row(p, false)).join("")}</div></details>` : "";
    return `<section class="section plans-section"><h1 class="page-title">Trade plans</h1>
      <p class="sub">Every idea is written here before anything is bought. Another AI ${term("review", "reviews")} it, then you ${term("approve", "approve")} or decline. Tap a plan to see all of it.</p>
      ${breakerBanner()}
      ${S.plans.length ? `<div class="plan-counts">
          <span><b>${groups.you.length}</b>for you</span><span><b>${groups.review.length}</b>being reviewed</span><span><b>${groups.live.length}</b>approved or open</span><span><b>${groups.own.length}</b>you own</span></div>
        ${part("you", "Waiting for your OK", "Reviewed by another AI. Approve or decline.", true)}
        ${part("review", "Waiting for an AI review", "", false)}
        ${part("live", "Approved or open", "", false)}
        ${part("own", "Things you already own", "Recorded holdings, not orders placed here.", false)}
        ${past}` : `<div class="empty">No trade plans yet. When one of your AIs has an idea, it shows up here first, with the price to buy at, where to take profit, and where to get out.</div>`}
    </section>
    ${journalSection()}`;
  }
  const openPlans = new Set();
  // Which shelf a plan sits on. Out-of-date plans go with the finished ones so a
  // lapsed plan never sits next to live ones looking like something to act on.
  function planGroup(p, now, snapshot) {
    if (["closed", "rejected", "expired", "canceled"].includes(p.order_state) || p.review_state === "declined" || planLapsed(p, now, snapshot)) return "past";
    if (p.record_kind === "existing_holding") return "own";
    if (p.review_state === "reviewed") return "you";
    if (p.review_state === "authorized" || p.order_state !== "none") return "live";
    return "review";
  }
  function planStage(p, lapsed) {
    if (lapsed) return "Out of date";
    if (p.record_kind === "existing_holding") return "Holding you own";
    if (p.order_state === "closed") return p.result_dollars != null ? `Finished, ${money(p.result_dollars)}` : "Finished";
    if (p.order_state === "filled") return "Bought";
    if (p.order_state !== "none") return orderWords(p).split(".")[0];
    return { draft: "Waiting for a review", objected: "Another AI objected", reviewed: "Waiting for your OK", authorized: "Approved, not bought yet", declined: "Declined" }[p.review_state] || p.review_state;
  }

  // ------------------------------------------------------------ rules

  // Casey: "even when I'm putting in the new rules, it's clunky." The notes were one
  // wall of text, the editor hid behind a small disclosure with a three-line box,
  // and the history said why but never what changed. Now: numbers up top, notes
  // read as a list, one obvious Edit button, a box that grows with the text, and
  // each version says what it actually changed.
  function noteGroups(text) {
    return String(text || "").split(/\n\s*\n/).map((para) => {
      const head = para.match(/^\s*([A-Z][^:.\n]{2,40}):\s*/);
      const body = head ? para.slice(head[0].length) : para;
      const items = body.split(/(?<=\.)\s+(?=[A-Z])/).map((x) => x.trim()).filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1));
      return { title: head ? head[1] : "", items };
    }).filter((g) => g.items.length);
  }

  function ruleChanges(h, prev) {
    if (!prev) return ["First version"];
    const out = [];
    if (h.max_per_trade !== prev.max_per_trade) out.push(`Most per trade ${money(prev.max_per_trade)} to ${money(h.max_per_trade)}`);
    if (h.daily_trigger !== prev.daily_trigger) out.push(`Daily stop ${money(prev.daily_trigger)} to ${money(h.daily_trigger)}`);
    if (h.max_positions !== prev.max_positions) out.push(`Positions ${prev.max_positions} to ${h.max_positions}`);
    if (h.instruments !== prev.instruments) out.push(`What may be traded: ${h.instruments}`);
    if ((h.notes || "") !== (prev.notes || "")) out.push("Written rules changed");
    return out.length ? out : ["No change to the rules themselves"];
  }

  function renderRules() {
    const r = S.rules.current;
    const groups = noteGroups(r.notes);
    const hist = S.rules.history;
    return `<section class="section rules-top"><div class="rules-head"><h2>Your rules</h2><span class="quiet">Version ${r.version}, ${esc(clock(r.created_at))}</span></div>
      <p class="sub">Only you can change these.</p>
      <div class="rule-tiles">
        <div class="rule-tile"><strong>${esc(money(r.max_per_trade))}</strong><span>most in one trade</span></div>
        <div class="rule-tile"><strong>${esc(money(r.daily_trigger))}</strong><span>down on the day, then no new orders</span></div>
        <div class="rule-tile"><strong>${esc(r.max_positions)}</strong><span>positions at once</span></div>
        <div class="rule-tile wide"><strong>${esc(r.instruments)}</strong><span>what may be traded</span></div>
      </div>
      ${groups.map((g) => `<div class="rule-group">${g.title ? `<h3>${esc(g.title)}</h3>` : ""}<ul class="rule-list">${g.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("")}
      <button type="button" class="btn primary rules-edit" data-rules-edit aria-expanded="false" aria-controls="rules-editor">Edit rules</button>
      <form id="rules-form" class="formgrid rules-editor" hidden>
        <div class="pair">
          <div><label for="r-max">Most per trade ($)</label><input id="r-max" name="max_per_trade" type="number" inputmode="decimal" min="1" step="1" value="${r.max_per_trade}" required></div>
          <div><label for="r-day">Daily stop ($)</label><input id="r-day" name="daily_trigger" type="number" inputmode="decimal" min="1" step="1" value="${r.daily_trigger}" required></div>
        </div>
        <div class="pair">
          <div><label for="r-pos">Positions at once</label><input id="r-pos" name="max_positions" type="number" inputmode="numeric" min="1" step="1" value="${r.max_positions}" required></div>
          <div><label for="r-inst">What may be traded</label><input id="r-inst" name="instruments" type="text" value="${esc(r.instruments)}" required></div>
        </div>
        <div><label for="r-notes">Written rules</label><p class="hint">One rule per sentence. Leave a blank line to start a new group, and start it with a name and a colon, like "Learning trades:".</p><textarea id="r-notes" name="notes" rows="10" data-autogrow>${esc(r.notes || "")}</textarea></div>
        <div><label for="r-why">Why the change? (optional)</label><input id="r-why" name="change_note" type="text" placeholder="Kept in the history"></div>
        <div class="rules-actions"><button class="btn primary" type="submit">Save as version ${r.version + 1}</button><button class="btn" type="button" data-rules-cancel>Cancel</button></div>
      </form>
    </section>
    <section class="section" id="rules-history"><h2>How the rules have changed</h2>
      <ul class="history-list">${hist.map((h, i) => `<li><strong>Version ${h.version}</strong> <span class="quiet">${esc(clock(h.created_at))}</span>
        <ul class="change-list">${ruleChanges(h, hist[i + 1]).map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
        ${h.change_note ? `<p class="quiet">Why: ${esc(h.change_note)}</p>` : ""}</li>`).join("")}</ul>
    </section>
    <section class="section" id="rules-words"><h2>Words used here</h2>
      ${Object.values(GLOSSARY).map(([title, text]) => `<details class="gloss"><summary>${esc(title)}</summary><p>${esc(text)}</p></details>`).join("")}
    </section>`;
  }

  // -------------------------------------------------------------- AIs

  function renderAis() {
    const list = S.connections.length
      ? S.connections.map((c) => `<article class="ai">
          <h3>${esc(c.agent_name)}</h3>
          <ul>${c.may.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>
          <p class="meta">Connected ${esc(ago(c.connected_at))}. ${c.last_seen ? `Last here ${esc(ago(c.last_seen))}${c.last_action ? `, when it ${esc(c.last_action)}` : ""}.` : "Has not checked in yet."}</p>
          <div class="actions"><button type="button" class="btn small danger" data-disconnect="${esc(c.grant_id)}" data-name="${esc(c.agent_name)}">Disconnect ${esc(c.agent_name)}</button></div>
        </article>`).join("")
      : `<div class="empty">No AI is connected yet. Follow the steps below for each one.</div>`;
    return `<section class="section"><h2>Connected AIs</h2>
      <p class="sub">Each AI has its own pass that you approved. None of them can place an order, change your rules, or approve a plan.</p>
      ${list}
    </section>
    <section class="section"><h2>Instant replies</h2>
      <p class="sub">Your three AIs only look here about once an hour. These two helpers act the moment you send a message.</p>
      ${helpersHtml()}
    </section>
    <section class="section" id="connect-ai"><h2>Connect an AI</h2>
      <ol class="plain">
        <li>Copy the ${term("connector")} address below.</li>
        <li>In Claude, ChatGPT or Grok, open the settings for connectors and add a custom one. Paste the address.</li>
        <li>Press Connect. This hub opens and asks you which AI it is and what it may do.</li>
        <li>Then tell that AI: “Check the Driftline hub.”</li>
      </ol>
      <div class="address">
        <input type="text" readonly value="${esc(S.connector_address)}" id="connector-address" aria-label="Connector address">
        <button type="button" class="btn" id="copy-address">Copy</button>
      </div>
    </section>
    <section class="section" id="your-signin"><h2>Your sign-in and your records</h2>
      <details class="gloss"><summary>Change your passphrase</summary>
        <form id="pass-form" class="formgrid">
          <div><label for="p-cur">Current passphrase</label><input id="p-cur" name="current" type="password" autocomplete="current-password" required></div>
          <div><label for="p-new">New passphrase</label><input id="p-new" name="next" type="password" autocomplete="new-password" minlength="12" required></div>
          <div><button class="btn primary" type="submit">Change passphrase</button></div>
        </form>
      </details>
      <p class="stamp"><a class="btn small" href="/api/export">Download everything as a file</a></p>
      <p class="stamp">The download holds the chat, plans, rules, questions and account readings. It has no passwords in it.</p>
      <form method="post" action="/sign-out" class="stamp"><button class="btn small" type="submit">Sign out</button></form>
    </section>`;
  }

  function helpersHtml() {
    const h = S.helpers;
    const a = h.assistant;
    const assistant = !a.available
      ? `<p class="meta">Not available on this hub yet.</p>`
      : `<div class="switchline"><span class="state">${a.enabled ? "On" : "Off"}</span>
          <button type="button" class="btn small${a.enabled ? "" : " primary"}" data-helper="assistant" data-to="${a.enabled ? "off" : "on"}">${a.enabled ? "Turn off" : "Turn on"}</button></div>
         <p class="meta">${a.replies_today} of ${a.daily_cap} replies used today. Free, inside Cloudflare's daily allowance.</p>`;
    const w = h.wake;
    const any = w.claude.set_up || w.grok.set_up;
    const line = (name, x) => !x.set_up
      ? `<li>${name}: not set up yet</li>`
      : `<li>${name}: ready. ${x.today} of ${w.daily_cap} used today${x.last_at ? `, last one ${esc(ago(x.last_at))}` : ""}${x.last_problem ? `. Problem: ${esc(x.last_problem)}` : ""}</li>`;
    const wake = `<ul>${line("Claude", w.claude)}${line("Grok", w.grok)}<li>ChatGPT: its maker offers no wake-up, so it checks on its own schedule</li></ul>` + (!any
      ? `<p class="meta">Each one needs a private key from that AI's app, saved in Cloudflare. Claude can walk you through it.</p>`
      : `<div class="switchline"><span class="state">${w.enabled ? "On" : "Off"}</span>
          <button type="button" class="btn small${w.enabled ? "" : " primary"}" data-helper="wake" data-to="${w.enabled ? "off" : "on"}">${w.enabled ? "Turn off" : "Turn on"}</button></div>
         <p class="meta">At most one wake-up every 10 minutes for each AI.</p>`);
    return `<article class="ai">
        <h3>Hub assistant</h3>
        <ul>
          <li>Answers you in seconds, from what is already in the hub</li>
          <li>Tells you what is waiting on you and on each AI</li>
          <li>Never suggests a trade, reviews a plan, or speaks for your three AIs</li>
        </ul>
        <p class="meta">It is a smaller, separate AI (${esc(a.model_words)}). It is not Claude, ChatGPT or Grok, and it can be wrong.</p>
        ${assistant}
      </article>
      <article class="ai">
        <h3>Wake-ups</h3>
        <p class="meta">When you post, the hub asks these AIs to come and read it right away. A reply usually takes a minute or two.</p>
        ${wake}
      </article>`;
  }

  // ----------------------------------------------------------- render

  // ------------------------------------------------------- research
  function runLine(label, r, note) {
    if (!r || r.trades === null) return "";
    const pf = r.profit_factor === null ? "" : ` Profit factor ${r.profit_factor}, so it ${r.profit_factor >= 1 ? "made back more than it lost" : "lost more than it made"}.`;
    return `<article class="ai">
      <h3>${esc(label)}</h3>
      <p class="meta">${esc(note)}</p>
      <ul>
        <li><strong>${r.trades}</strong> trades</li>
        <li><strong>${r.win_rate === null ? "unknown" : r.win_rate + "%"}</strong> of them won</li>
        <li>Average result <strong>${r.avg_r === null ? "unknown" : r.avg_r + "R"}</strong>${r.avg_r !== null && r.avg_r < 0 ? " (a loss)" : ""}</li>
      </ul>
      <p class="meta">R means one unit of what the trade risked. Minus 0.5R on a trade risking $10 is a $5 loss.${pf}</p>
    </article>`;
  }

  function patternBlock(title, lead, list) {
    if (!list || !list.length) return `<section class="section"><h2>${esc(title)}</h2><p class="sub">${esc(lead)}</p><p class="meta">The lab did not list any this run.</p></section>`;
    return `<section class="section"><h2>${esc(title)}</h2><p class="sub">${esc(lead)}</p>
      ${list.map((p) => `<article class="ai"><h3>${esc(p.pattern)}</h3>
        <p class="meta">Earlier validation sample: ${p.trades_checked == null ? "trade count not reported. " : `${esc(p.trades_checked)} trades. `}${p.avg_r == null ? "" : `Average ${esc(p.avg_r)}R. `}${p.win_rate == null ? "" : `${esc(p.win_rate)}% won.`}</p>
        <p class="banner">Unseen result: ${esc(p.unseen_result || "not reported")}. ${p.unseen?.trades == null ? "Unseen trade count not reported." : `${esc(p.unseen.trades)} trades.`}${p.unseen?.avg_r == null ? "" : ` Average ${esc(p.unseen.avg_r)}R.`}${p.unseen?.win_rate == null ? "" : ` ${esc(p.unseen.win_rate)}% won.`}</p>
        ${p.evidence ? `<p class="meta">Producer's selection evidence label: ${esc(p.evidence)}. This does not establish performance on unseen data.</p>` : ""}</article>`).join("")}
    </section>`;
  }

  function labTable(rows, cols) {
    return `<div class="plan-table"><table><thead><tr>${cols.map((c) => `<th>${esc(c[0])}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td>${esc(c[1](r))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  const rTxt = (v) => (v === null || v === undefined ? "–" : `${v}R`);
  const pcTxt = (v) => (v === null || v === undefined ? "–" : `${v}%`);

  function radarPanel() {
    const v = S.radar;
    if (!v) return `<section class="section"><h2>Live radar</h2>
      <p class="sub">What your watcher last saw in the market.</p>
      <p class="meta">No scan has reached the hub yet.</p></section>`;
    const when = v.age_minutes === null ? "at an unknown time" : v.age_minutes < 1 ? "less than a minute ago" : v.age_minutes === 1 ? "a minute ago" : v.age_minutes < 90 ? `${v.age_minutes} minutes ago` : `${Math.round(v.age_minutes / 60)} hours ago`;
    const phase = v.market?.phase ? esc(v.market.phase) : "unknown";
    const coverage = scanCoverageStatus(v);
    const head = coverage.title + ". " + coverage.detail;
    const cards = (v.candidates || []).map((c) => `<article class="ai">
        <h3>${esc(c.symbol)}${c.price === null ? "" : ` · ${price(c.price)}`}</h3>
        <p class="meta">${[c.stage, c.setup, c.confirmation].filter(Boolean).map(esc).join(" · ") || "No stage reported."}</p>
        <ul>
          ${c.breakout_level === null ? "" : `<li>Breakout level ${price(c.breakout_level)}${c.technical_stop === null ? "" : `, stop would sit near ${price(c.technical_stop)}`}</li>`}
          ${c.day_move_pct === null ? "" : `<li>Up ${c.day_move_pct}% on the day</li>`}
          ${c.relative_volume === null ? "" : `<li>${c.relative_volume}x its usual volume</li>`}
          ${c.spread_pct === null ? "" : `<li>Spread ${c.spread_pct}%</li>`}
          ${c.rsi === null ? "" : `<li>RSI ${c.rsi}</li>`}
        </ul>
        ${c.news?.headline ? `<p class="meta">Headline${c.news.published_at ? ` at ${esc(c.news.published_at)}` : ""}: ${c.news.url ? `<a href="${esc(c.news.url)}" rel="noopener noreferrer" target="_blank">${esc(c.news.headline)}</a>` : esc(c.news.headline)}</p>
          ${c.news.verdict ? `<p class="banner">${esc(c.news.basis || "The timing of this headline could not be checked.")}</p>` : ""}` : `<p class="meta">No headline found beside this one.</p>`}
        ${(c.checks?.risk_sources || []).length ? `<p class="banner">${c.checks.risk_sources.map(esc).join(" · ")}</p>` : ""}
      </article>`).join("");
    return `<section class="section"><h2>Live radar</h2>
        <p class="sub">What your watcher saw in the market, ${esc(when)}. Market was ${phase}.</p>
        <p class="lead">${esc(head)}</p>
        ${v.stale ? `<p class="banner">This scan is ${esc(when)}, so it is history rather than what is happening now.</p>` : ""}
        ${v.note ? `<p class="meta">${esc(v.note)}</p>` : ""}
        ${cards}
        ${(v.gates || []).length ? `<details><summary>The gates a name has to pass</summary>
          ${labTable(v.gates, [["Gate", (g) => g.label], ["Rule", (g) => g.rule || "–"]])}</details>` : ""}
        <p class="meta">Sources: ${[v.sources?.market_data && `market data ${v.sources.market_data}`, v.sources?.halts && `halts ${v.sources.halts}`, v.sources?.sec_edgar && `SEC ${v.sources.sec_edgar}`].filter(Boolean).map(esc).join(" · ") || "not reported"}. Arrived ${esc(v.arrived_via)}.</p>
      </section>`;
  }

  // --- charts ---------------------------------------------------------------
  // Two forms, chosen by what the data is for, not by what looks impressive.
  //
  // The lab trend is change-over-time for one measure, so: a line. The section it
  // sits in asks "has the answer been steady?", which a line answers at a glance and
  // a table of twenty rows does not.
  //
  // The strategy comparison is polarity, made money or lost it, so: diverging bars
  // around a zero line. Return and drawdown are both percentages but they are
  // different measures, and a second axis for the second one is the commonest way to
  // make a chart lie, so drawdown is a direct label rather than a second scale.
  //
  // Colour never carries a value on its own here. Every bar is labelled with its
  // signed number, and the table under each chart stays as the readable form. The
  // green/coral pair is the same one the ticker uses and was chosen with a
  // colourblind-separation check rather than by eye.
  const UP = "#6fd6ae", DOWN = "#e2896f", AXIS = "#3b5468", INK = "#9fb4c4";

  function trendChart(rows) {
    const pts = rows.filter((r) => typeof r.avg_r === "number");
    // One point is not a trend. Saying so is more useful than drawing a dot.
    if (pts.length < 3) return "";
    const W = 640, H = 150, L = 8, R = 54, T = 12, B = 22;
    const vals = pts.map((r) => r.avg_r);
    let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    if (hi === lo) { hi += 0.5; lo -= 0.5; }
    const pad = (hi - lo) * 0.12;
    lo -= pad; hi += pad;
    const x = (i) => L + (i * (W - L - R)) / Math.max(1, pts.length - 1);
    const y = (v) => T + ((hi - v) * (H - T - B)) / (hi - lo);
    const zero = y(0);
    const line = pts.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(r.avg_r).toFixed(1)}`).join(" ");
    const area = `${line} L${x(pts.length - 1).toFixed(1)} ${zero.toFixed(1)} L${x(0).toFixed(1)} ${zero.toFixed(1)} Z`;
    const last = pts[pts.length - 1];
    const dots = pts.map((r, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(r.avg_r).toFixed(1)}" r="9" fill="transparent"><title>${esc(r.at)}: ${r.avg_r}R over ${r.trades === null ? "an unknown number of" : r.trades} trades</title></circle>`).join("");
    return `<figure class="chart">
      <svg viewBox="0 0 ${W} ${H}" role="img" width="100%" height="${H}"
           aria-label="Average R per lab run across ${pts.length} runs. Latest ${last.avg_r} R. The table below has every value.">
        <defs><linearGradient id="trendfill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-color="${UP}" stop-opacity=".30"/><stop offset="1" stop-color="${UP}" stop-opacity="0"/>
        </linearGradient></defs>
        <path d="${area}" fill="url(#trendfill)"/>
        <line x1="${L}" x2="${W - R}" y1="${zero.toFixed(1)}" y2="${zero.toFixed(1)}" stroke="${AXIS}" stroke-width="1" stroke-dasharray="3 3"/>
        <text x="${W - R + 6}" y="${(zero + 4).toFixed(1)}" fill="${INK}" font-size="11">break even</text>
        <path d="${line}" fill="none" stroke="${UP}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        <circle cx="${x(pts.length - 1).toFixed(1)}" cy="${y(last.avg_r).toFixed(1)}" r="4" fill="${UP}" stroke="#0d1a2b" stroke-width="2"/>
        <text x="${W - R + 6}" y="${(y(last.avg_r) + 4).toFixed(1)}" fill="${INK}" font-size="12" font-weight="600">${esc(String(last.avg_r))}R</text>
        ${dots}
      </svg>
      <figcaption>Average R per trade, one point per lab run, oldest on the left. Below the dashed line the rules lost money on that run.</figcaption>
    </figure>`;
  }

  // Drawn as SVG rather than positioned divs on purpose. The page sends
  // style-src 'self' with no unsafe-inline, so a style="width:42%" attribute is parsed
  // into the DOM and then ignored, which is how the first version of this chart drew
  // every bar as a 2px sliver. SVG geometry lives in presentation attributes, which the
  // policy does not touch. Loosening the CSP to let a chart position itself would be a
  // bad trade: that directive is a real defence, and this needed no exception.
  function strategyChart(rows) {
    // Every strategy, never a top slice. The table under this chart lists all of them,
    // and the row that matters most to Casey is the worst one: the lab's "current-style"
    // entry, named after how he actually trades, which lost essentially everything. It
    // ranks last by Sharpe, so a top-eight chart hid it completely while showing eight
    // winners. A chart of results that quietly drops the catastrophic result is not a
    // summary, it is a recommendation.
    //
    // Sorted by return here, because that is what the bars encode. The table keeps the
    // risk-adjusted order, so each view is internally consistent.
    const pts = rows.filter((s) => typeof s.cagr === "number").slice().sort((a, b) => b.cagr - a.cagr);
    if (pts.length < 2) return "";
    const span = Math.max(...pts.map((s) => Math.abs(s.cagr)), 1);
    const half = 50; // percent of the row width each arm may use
    return `<figure class="chart">
      <ul class="bars">${pts.map((s) => {
        const w = (Math.abs(s.cagr) / span) * half;
        const neg = s.cagr < 0;
        const dd = s.worst_drawdown === null ? "worst fall not reported" : `worst fall ${s.worst_drawdown}%`;
        return `<li>
          <span class="bar-name">${esc(s.name)}</span>
          <svg class="bar-rail" viewBox="0 0 360 14" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <rect x="0" y="0" width="360" height="14" rx="7" fill="#0b1726"/>
            <rect x="${(neg ? 180 - (w / half) * 180 : 180).toFixed(2)}" y="3" width="${Math.max(1.5, (w / half) * 180).toFixed(2)}" height="8" rx="2" fill="${neg ? DOWN : UP}"/>
            <rect x="179.6" y="0" width="0.8" height="14" fill="#3b5468"/>
          </svg>
          <span class="bar-val ${neg ? "neg" : "pos"}">${s.cagr > 0 ? "+" : ""}${esc(String(s.cagr))}%</span>
          <span class="bar-note">${esc(dd)}</span>
        </li>`;
      }).join("")}</ul>
      <figcaption>Every strategy the lab tested, best return first, measured from the zero line in the middle. The worst fall beside each one is the deepest drop it took along the way, which is the number that decides whether anyone could actually have held it. A high return with a near-total fall is not a strategy anyone survives.</figcaption>
    </figure>`;
  }

  function swingBlock(sw) {
    if (!sw) return "";
    const sig = sw.signals;
    const cards = (sig?.sleeves || []).map((x) => `<article class="ai">
        <h3>${esc(x.symbol)} · ${x.signal === "HOLD" ? "hold" : "cash"}</h3>
        <p class="meta">The rule: ${esc(x.rule || "a trend filter")}.</p>
        <ul>
          <li>Last close ${price(x.close)}</li>
          <li>Its average ${price(x.average)}</li>
          <li>${x.distance_pct === null ? "" : `${x.distance_pct > 0 ? "Above" : "Below"} it by ${Math.abs(x.distance_pct)}%`}</li>
        </ul>
        <p class="meta">${x.signal === "HOLD" ? "Above the line, so this rule would be holding it." : "Below the line, so this rule would be in cash."} Reading from ${esc(x.as_of || "an unknown date")}. This is what the rule says, not what to do.</p>
      </article>`).join("");
    return `<section class="section"><h2>Your second lab: slow strategies</h2>
        <p class="sub">Twenty years of daily bars with real costs, testing well-known slow strategies instead of intraday breakouts. This is the better-evidenced of your two labs.</p>
        ${sw.problem ? `<p class="banner">${esc(sw.problem)}</p>` : ""}
        ${cards ? `<p class="lead">Today's readings</p>${cards}` : ""}
        ${sw.strategies?.length ? `<p class="lead">What it found, best risk-adjusted first</p>
          ${strategyChart(sw.strategies)}
          ${labTable(sw.strategies, [["Strategy", (x) => x.name], ["Return a year", (x) => (x.cagr === null ? "–" : x.cagr + "%")], ["Worst fall", (x) => (x.worst_drawdown === null ? "–" : x.worst_drawdown + "%")], ["Sharpe", (x) => (x.sharpe === null ? "–" : x.sharpe)], ["Trades a year", (x) => (x.trades_per_year === null ? "–" : x.trades_per_year)]])}
          <p class="meta">Sharpe is return measured against how bumpy the ride was; higher is steadier for the same return. "Worst fall" is the deepest drop from a high point along the way, which is the part that actually makes people quit.</p>` : ""}
        <p class="meta">Backtests on past data. They say what a rule would have done, not what it will do. Nothing here places an order.</p>
      </section>`;
  }

  function budgetCard(replay) {
    if (!replay) return '<p class="sub">$40 replay unavailable until the held-out ledger reconciles with the lab totals.</p>';
    const sensitivity = replay.trades > 1
      ? `Excluding the best day, ${esc(money(replay.without_best))}. Excluding the worst, ${esc(money(replay.without_worst))}.`
      : "";
    return `<section class="v2-card">
      <h3>$40 historical replay · ${esc(replay.start)} to ${esc(replay.end)}</h3>
      <p class="lead">${replay.trades ? esc(money(replay.net)) + " net" : "No affordable entries"} · ${esc(replay.wins)} wins in ${esc(replay.trades)} trades</p>
      <p>${sensitivity}</p>
      <p class="sub">First affordable learning signal each day from ${esc(replay.signals)} held-out signals. Ties go alphabetically. Whole shares, modeled lab fills and exits, plus 1¢ per side. This uses the lab’s exit rules. Today’s simulation uses a separate 5% target. Historical results can reflect how the stocks were selected.</p>
    </section>`;
  }

  // Job #29 (spec Grok #488, scope from job #26). Context only: the rules allow
  // stocks and ETFs, and the hub has no order path at all. Nothing here reads
  // prices, buying power or margin, and nothing offers a next step to trade.
  function shortsOptionsPanel() {
    const allowed = S.rules?.current?.instruments;
    return `<section class="section shorts-options" id="shorts-options"><h2>Shorts and options — research only</h2>
      <p class="sub">Not an order, and not a way to place one.</p>
      <p>Your rules allow <strong>${esc(allowed || "stocks and ETFs only")}</strong>. Short selling and options are outside them, so the hub does not research, size or track either one.</p>
      <ul class="plain">
        <li>The hub cannot place, change or cancel any order. That stays true for shorts and options.</li>
        <li>It does not work out buying power or margin. Both depend on your broker account, and a wrong number here would be worse than none.</li>
        <li>A short can lose more than the money put in, because a price has no ceiling. An option can expire worthless on a fixed date.</li>
      </ul>
      <p class="meta">Only you can change the rules, on the Rules tab. Until then, this panel is the whole of it.</p>
    </section>`;
  }

  // A list of the Research sections at the top, so a section can be found
  // without scrolling past the ones above it.
  function researchContents() {
    const titles = [...view.querySelectorAll("details.fold")].map((d) => d.dataset.fold);
    if (!titles.length) return;
    const nav = document.createElement("nav");
    nav.className = "section jump";
    nav.setAttribute("aria-label", "Research sections");
    nav.innerHTML = `<h1 class="page-title">Research</h1><p class="sub">${titles.length} sections. Tap one to open it.</p><div class="chips">${titles.map((t) => `<button type="button" class="chip" data-goto="research" data-anchor="" data-fold="${esc(t)}">${esc(t.replace(/ — .*$/, "").replace(/:.*$/, ""))}</button>`).join("")}</div>`;
    const back = view.querySelector(":scope > .back-link");
    if (back) back.after(nav); else view.prepend(nav);
  }
  function renderResearch() {
    const r = S.research;
    const desk = notebookPanel(true) + labFindings() + (globalThis.HubResearchDesk?.render({...S, policy: researchPolicy}, researchSymbol, researchCategory) || "");
    if (!r || r.unavailable) {
      return desk + radarPanel() + labCard() + `<section class="section"><h2>Your breakout lab</h2>
        <p class="sub">The hub reads the results your watcher publishes, so every trade idea here can be checked against your own history.</p>
        ${labPublicationStatus(r)}
        <div class="actions"><button type="button" class="btn" id="lab-refresh">Try again</button></div></section>` + shortsOptionsPanel();
    }
    const age = r.age_days === null ? "" : r.age_days === 0 ? "today" : r.age_days === 1 ? "yesterday" : `${r.age_days} days ago`;
    return desk + radarPanel() + `<section class="section"><h2>Your breakout lab</h2>
        <p class="sub">What your own rules actually did, replayed over past market days. This is where a trade idea gets checked against evidence instead of opinion.</p>
        ${labPublicationStatus(r)}
        <p class="lead">${esc(r.headline)}</p>
        ${budgetCard(r.budget_replay)}
        ${r.stale ? `<p class="banner">The lab last ran ${esc(age)}. These findings are getting old, so the market it studied may not be the one you are trading.</p>` : ""}
        <p class="meta">Lab run ${esc(age)}${r.window?.start ? `, covering ${esc(r.window.start)} to ${esc(r.window.end)}` : ""}${r.window?.trading_days ? ` (${r.window.trading_days} trading days)` : ""}.</p>
        <div class="actions"><button type="button" class="btn" id="lab-refresh">Read the lab again</button></div>
      </section>
      <section class="section"><h2>How the rules performed</h2>
        ${runLine("Taking every signal", r.every_signal, "The loose version: enter on anything that looks like a breakout.")}
        ${runLine("Only the strict setups", r.strict_rules, "The careful version: every gate has to pass before entering.")}
      </section>
      ${r.model?.verdict ? `<section class="section"><h2>Can it be predicted?</h2>
        <p class="sub">The lab also trains a model to guess which breakouts work.</p>
        <p class="lead">${esc(r.model.verdict)}</p></section>` : ""}
      ${r.what_moves_the_odds?.length ? `<section class="section"><h2>How trades went, split by condition</h2>
        <p class="sub">The lab split every trade by one condition and compared the two halves.</p>
        ${r.lookahead_warning ? `<p class="banner">${esc(r.lookahead_warning)}</p>` : ""}
        ${r.what_moves_the_odds.map((x) => `<article class="ai"><h3>${esc(x.label)}</h3>
          <p class="meta">${x.knowable_at_entry === false ? "⚠ Not known until after you are already in. Cannot be used to pick a trade." : "Known before you enter, so this one could be used as a filter."}</p>
          <ul><li>When it was true: <strong>${pcTxt(x.with_it.win_rate)}</strong> won, average ${rTxt(x.with_it.avg_r)} over ${x.with_it.trades} trades</li>
          <li>When it was not: <strong>${pcTxt(x.without_it.win_rate)}</strong> won, average ${rTxt(x.without_it.avg_r)} over ${x.without_it.trades} trades</li></ul>
          <p class="meta">Gap of ${rTxt(x.difference_r)} a trade.</p></article>`).join("")}
      </section>` : ""}
      ${r.best_times?.length ? `<section class="section"><h2>Time of day</h2>
        <p class="sub">Same rules, split by when the trade started.</p>
        ${labTable(r.best_times, [["When", (x) => x.bucket], ["Trades", (x) => x.trades], ["Won", (x) => pcTxt(x.win_rate)], ["Average", (x) => rTxt(x.avg_r)]])}
      </section>` : ""}
      ${r.day_shape?.trading_days ? `<section class="section"><h2>What a day looked like</h2>
        <p class="lead">${r.day_shape.green_days} days up, ${r.day_shape.red_days} down, out of ${r.day_shape.trading_days}. The average day came to ${rTxt(r.day_shape.average_day_r)}.</p>
        <p class="meta">Best day ${esc(r.day_shape.best_day?.date || "unknown")} at ${rTxt(r.day_shape.best_day?.total_r)} on ${r.day_shape.best_day?.trades ?? "?"} trades. Worst day ${esc(r.day_shape.worst_day?.date || "unknown")} at ${rTxt(r.day_shape.worst_day?.total_r)} on ${r.day_shape.worst_day?.trades ?? "?"} trades.</p>
        <p class="meta">This is the loose version taking every signal, which is why the totals are large next to your real position sizes.</p>
      </section>` : ""}
      ${r.how_trades_ended?.length ? `<section class="section"><h2>How trades ended</h2>
        ${labTable(r.how_trades_ended, [["Ending", (x) => x.label], ["Trades", (x) => x.trades], ["Share", (x) => pcTxt(x.share_pct)], ["Average", (x) => rTxt(x.avg_r)]])}
      </section>` : ""}
      ${r.target_sweep?.length ? `<section class="section"><h2>Where to put the target</h2>
        <p class="sub">The same trades replayed with different profit targets, to see which one the market actually paid.</p>
        ${labTable(r.target_sweep, [["Target", (x) => x.target_pct + "%"], ["Won", (x) => pcTxt(x.win_rate)], ["Hit target", (x) => pcTxt(x.target_hit_rate)], ["Average", (x) => rTxt(x.avg_r)]])}
      </section>` : ""}
      ${r.your_gates?.length ? `<section class="section"><h2>Do your entry gates earn their keep?</h2>
        <p class="sub">Each gate compared against the trades that failed it. If passing is no better than failing, the gate is not doing much.</p>
        ${labTable(r.your_gates, [["Gate", (x) => x.gate], ["Passed", (x) => `${rTxt(x.passed.avg_r)} (${x.passed.trades})`], ["Failed", (x) => `${rTxt(x.failed.avg_r)} (${x.failed.trades})`], ["Verdict", (x) => x.verdict || "–"]])}
      </section>` : ""}
      ${r.model_factors?.length ? `<section class="section"><h2>What the model leans on</h2>
        <p class="sub">The strongest things it uses to tell winners from losers.</p>
        <ul class="plain">${r.model_factors.map((f) => `<li>${esc(f.effect || f.factor)}</li>`).join("")}</ul>
      </section>` : ""}
      ${r.symbols?.length ? `<section class="section"><h2>Best behaved symbols</h2>
        <p class="sub">Of the ${r.symbols_studied ?? "studied"} it watched, these had at least 10 trades. A good average here is still a small sample, not a shopping list.</p>
        ${labTable(r.symbols, [["Symbol", (x) => x.symbol], ["Trades", (x) => x.trades], ["Won", (x) => pcTxt(x.win_rate)], ["Average", (x) => rTxt(x.avg_r)]])}
      </section>` : ""}
      ${r.trend?.length > 1 ? `<section class="section"><h2>Has the answer been steady?</h2>
        <p class="sub">Every lab run since it started keeping score. If the conclusion jumps around, no single run means much.</p>
        ${trendChart(r.trend)}
        ${labTable(r.trend.slice(-10).reverse(), [["Run", (x) => x.at], ["Trades", (x) => x.trades], ["Average", (x) => rTxt(x.avg_r)], ["Avoid list", (x) => x.avoid_count], ["Selected for checking", (x) => (x.promising.length ? x.promising.join(", ") : "nothing")]])}
      </section>` : ""}
      ${swingBlock(r.swing)}
      ${patternBlock("Patterns flagged as weak", "Selected using earlier samples. Read the unseen result separately; a label does not prove future performance.", r.stay_away_from)}
      ${patternBlock("Patterns selected for checking", "Looked promising in earlier samples. They may fail on unseen days; selection is not validation.", r.held_up)}
      ${shortsOptionsPanel()}
      <section class="section"><h2>Read this before you lean on it</h2>
        <p class="meta">${esc(r.caveat)}</p>
        ${r.assumptions?.entry ? `<p class="meta">Entry: ${esc(r.assumptions.entry)}. Exit: ${esc(r.assumptions.exit || "not stated")}. Every fill pays a modeled ${r.assumptions.spread_pct}% spread and ${r.assumptions.slippage_pct}% slippage, aiming at ${r.assumptions.reward_to_risk} times the risk.</p>` : ""}
        ${r.caveats?.length ? `<ul class="plain">${r.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}
        <p class="meta">Claude, ChatGPT and Grok can read all of this too, and are asked to quote it when they write or review a plan.</p>
      </section>`;
  }

  // The Research tab ran to about 33 phone screens. Each block now folds under its
  // heading; only the lab summary starts open. What Casey opens or closes is kept
  // for this browser tab, so a refresh every few minutes does not undo it.
  const RESEARCH_OPEN_DEFAULT = ["Your breakout lab"];
  const researchOpen = new Set((() => {
    try { const v = JSON.parse(sessionStorage.getItem("researchOpen")); return Array.isArray(v) ? v : RESEARCH_OPEN_DEFAULT; }
    catch { return RESEARCH_OPEN_DEFAULT; }
  })());
  function foldResearch() {
    for (const sec of [...view.children]) {
      if (sec.tagName !== "SECTION" || sec.querySelector(":scope > details.fold")) continue;
      let heading = sec.querySelector(":scope > h2") || sec.querySelector(":scope > .deck-row > h2");
      let title = heading?.textContent.trim();
      if (sec.classList.contains("intel-desk")) { heading = null; title = "Research desk: news, policy and why stocks move"; }
      if (!title) continue;
      const details = document.createElement("details");
      details.className = "fold";
      details.dataset.fold = title;
      details.open = researchOpen.has(title);
      const summary = document.createElement("summary");
      const h2 = heading || Object.assign(document.createElement("h2"), { textContent: title });
      const row = heading?.parentElement !== sec ? heading?.parentElement : null; // the notebook's deck row
      summary.append(h2);
      if (row && !row.textContent.trim()) row.remove();
      details.append(summary, ...[...sec.childNodes]);
      sec.append(details);
    }
  }
  view.addEventListener("toggle", (e) => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.dataset.fold || tab !== "research") return;
    if (d.open) researchOpen.add(d.dataset.fold); else researchOpen.delete(d.dataset.fold);
    sessionStorage.setItem("researchOpen", JSON.stringify([...researchOpen]));
  }, true);

  // ------------------------------------------------------------ more + find

  // Every place in the hub, with where it lives. The More page lists these, Find
  // searches them, and both jump straight to the spot, unfolding it on the way.
  // anchor is an element id; fold is a Research section title (those fold by title).
  const PLACES = [
    { group: "Home", tab: "today", anchor: "", title: "Home", sub: "What needs you, and a tile for every part of the hub" },
    { group: "Home", tab: "today", anchor: "market-strip", title: "Market today", sub: "Trend, small-cap heat and any report stand-down" },
    { group: "Home", tab: "today", anchor: "alerts", title: "Alerts today", sub: "Named scanner alerts and how often each stock hit" },
    { group: "Home", tab: "today", anchor: "now", title: "Scanner and prices", sub: "The last scan and 15-second prices" },
    { group: "Home", tab: "today", anchor: "v2-hero", title: "Account value", sub: "Cash, today's change and free slots" },
    { group: "Home", tab: "today", anchor: "home-limits", title: "Your limits", sub: "Slots, most per trade and the daily stop" },
    { group: "Home", tab: "today", anchor: "home-news", title: "News", sub: "Headlines touching your radar" },
    { group: "Home", tab: "today", anchor: "home-calendar", title: "Economic calendar", sub: "Scheduled reports that move markets" },
    { group: "Home", tab: "today", anchor: "home-disclosures", title: "Disclosed trades", sub: "Congressional filings, and how many days late they are" },
    { group: "Home", tab: "today", anchor: "home-filings", title: "SEC filings", sub: "New filings for symbols you watch" },
    { group: "Lab", tab: "lab", anchor: "", title: "Lab pipeline", sub: "Every idea from Idea to Small live, with its pass rules" },
    { group: "Lab", tab: "lab", anchor: "video-notes", title: "Video notes", sub: "The 15 trading videos and what the hub took from each" },
    { group: "Jobs", tab: "jobs", anchor: "", title: "All jobs", sub: "Who is doing what, and what needs review" },
    { group: "Jobs", tab: "jobs", anchor: "job-create", title: "Create a job", sub: "Propose new work for an AI or yourself" },
    { group: "Jobs", tab: "jobs", anchor: "team-work", title: "Team workload", sub: "Each AI's accepted and proposed jobs" },
    { group: "Jobs", tab: "jobs", anchor: "scoreboard", title: "Scoreboard", sub: "Points for checked work, and entries to confirm" },
    { group: "Plans", tab: "trades", anchor: "", title: "Trade plans", sub: "Ideas, reviews, the pre-trade gate and your approvals" },
    { group: "Plans", tab: "trades", anchor: "journal", title: "Journal", sub: "Green and red days, finished trades and post-mortems" },
    { group: "Chat", tab: "chat", anchor: "", title: "Chat", sub: "Talk with ChatGPT, Claude and Grok" },
    { group: "Research", tab: "research", anchor: "notebook", title: "Lab notebook", sub: "Every idea tested and what it taught us" },
    { group: "Research", tab: "research", anchor: "", title: "Research", sub: "Radar, the breakout lab and its findings" },
    { group: "Research", tab: "research", anchor: "", fold: "Shorts and options — research only", title: "Shorts and options", sub: "Why they are outside your rules" },
    { group: "Rules", tab: "rules", anchor: "", title: "Your rules", sub: "Your limits, and how to change them" },
    { group: "Rules", tab: "rules", anchor: "rules-history", title: "How the rules changed", sub: "Every version and what it changed" },
    { group: "Rules", tab: "rules", anchor: "rules-words", title: "Words used here", sub: "Plain meanings of trading words" },
    { group: "Team", tab: "ais", anchor: "", title: "Connected AIs", sub: "Who has checked in, and when" },
    { group: "Team", tab: "ais", anchor: "connect-ai", title: "Connect an AI", sub: "The address to give an AI" },
    { group: "Team", tab: "ais", anchor: "your-signin", title: "Sign-in and passphrase", sub: "Change your passphrase" },
  ];
  const SUB_PAGES = { research: "Research", rules: "Rules", ais: "Team" };
  const navTab = (t) => (t === "jobs" ? "lab" : t in SUB_PAGES ? "more" : t);
  const placeButton = (pl) => `<button type="button" class="place" data-goto="${esc(pl.tab)}" data-anchor="${esc(pl.anchor || "")}" data-fold="${esc(pl.fold || "")}">
      <b>${esc(pl.title)}</b><small>${esc(pl.sub)}</small></button>`;

  function renderMore() {
    const groups = [...new Set(PLACES.map((pl) => pl.group))];
    return `<section class="section more-page"><h1 class="page-title">Everything in the hub</h1>
      <p class="sub">Tap any line to go straight there. Or use <button type="button" class="linkish" data-find-open>Find</button> at the top to search jobs, plans and chat.</p>
      ${groups.map((g) => `<div class="place-group"><h2>${esc(g)}</h2>${PLACES.filter((pl) => pl.group === g).map(placeButton).join("")}</div>`).join("")}
    </section>`;
  }

  // Go to a tab, then to one spot on it, opening whatever folds hide it.
  function goTo(tabName, anchor, foldTitle) {
    if (foldTitle) { researchOpen.add(foldTitle); sessionStorage.setItem("researchOpen", JSON.stringify([...researchOpen])); }
    if (tabName === "jobs" && anchor && anchor.startsWith("job-")) { jobStatus = "all"; openJobs.add(Number(anchor.slice(4))); }
    $("#sheet").hidden = true;
    go(tabName);
    let el = anchor ? document.getElementById(anchor) : foldTitle ? view.querySelector(`details[data-fold="${CSS.escape(foldTitle)}"]`) : null;
    if (!el) return;
    for (let d = el; d; d = d.parentElement?.closest("details")) { if (d.tagName === "DETAILS") d.open = true; }
    el.scrollIntoView({ block: "start" });
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 1600);
  }

  // Find: one box that searches places, jobs, plans, chat and lessons.
  function findResults(q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const hit = (...texts) => { const t = texts.join(" ").toLowerCase(); return words.every((w) => t.includes(w)); };
    const out = [];
    for (const pl of PLACES) if (hit(pl.title, pl.sub, pl.group)) out.push({ kind: "Page", ...pl });
    for (const t of allJobs()) if (hit(`#${t.id}`, String(t.id), t.title, t.project, people[t.owner_id] || "", t.next_action))
      out.push({ kind: `Job · ${jobStates[t.status]}`, tab: "jobs", anchor: `job-${t.id}`, title: `#${t.id} ${t.title}`, sub: `${people[t.owner_id] || "Unassigned"} · ${t.next_action}` });
    for (const p of S.plans || []) if (hit(p.symbol, p.id, p.what_we_see || "", p.author_name || ""))
      out.push({ kind: "Plan", tab: "trades", anchor: `plan-${p.id}`, title: `${p.symbol} · plan ${p.id}`, sub: p.what_we_see || "" });
    for (const m of allMessages().slice().reverse()) if (hit(m.body, m.author_name, `#${m.id}`))
      out.push({ kind: "Chat", tab: "chat", anchor: `msg-${m.id}`, title: `${m.author_name}, #${m.id}`, sub: m.body.replace(/\s+/g, " ").slice(0, 120) });
    for (const l of S.notebook?.lessons || []) if (hit(l.text || ""))
      out.push({ kind: "Lesson", tab: "research", anchor: "notebook", title: "Lesson", sub: l.text });
    return out.slice(0, 40);
  }
  function findList(q) {
    const rows = findResults(q);
    if (!q.trim()) return `<p class="quiet">Type a word, a job number like #22, a symbol or a name.</p>`;
    if (!rows.length) return `<p class="quiet">Nothing matches “${esc(q)}”.</p>`;
    return rows.map((r) => `<button type="button" class="place find-hit" data-goto="${esc(r.tab)}" data-anchor="${esc(r.anchor || "")}" data-fold="${esc(r.fold || "")}">
      <span class="find-kind">${esc(r.kind)}</span><b>${esc(r.title)}</b><small>${esc(r.sub)}</small></button>`).join("");
  }
  function openFind() {
    openSheet("Find", `<input type="search" id="find-q" class="find-input" placeholder="Search jobs, plans, chat, pages" autocomplete="off" aria-label="Search the hub"><div id="find-results" class="find-results">${findList("")}</div>`);
    $("#find-q").focus();
  }

  const RENDER = { more: renderMore, lab: renderLab, jobs: renderJobs, today: renderToday, chat: renderChat, trades: renderTrades, research: renderResearch, rules: renderRules, ais: renderAis };

  function sliceKey() {
    if (!S) return "";
    const minute = Math.floor(S.server_time / 60000);
    const slices = {
      jobs: [S.jobs, S.scoreboard, extraJobs, jobOwner, jobStatus, jobsCursor, minute],
      today: [S.jobs, S.chat?.messages, S.board, S.decisions.open, S.plans.filter((p) => p.review_state === "reviewed"), S.connections, S.radar, S.notebook, S.team_status, S.news, S.calendar, S.disclosures, S.filings, S.market, S.news_keywords, minute],
      chat: [chatChannel, curChat().messages.map((m) => m.id), olderChat.length, [...expandedMessages], S.unread, S.game_unread],
      trades: [S.plans, S.plan_gates, S.journal, [...openHistories], Object.keys(historyCache).length, Math.floor(minute / 5)],
      research: [S.research, S.notebook, S.radar, S.board?.snapshot?.positions, researchSymbol, researchCategory, Math.floor(minute / 5)],
      rules: [S.rules],
      lab: [S.notebook, S.jobs, S.research, minute],
      more: [],
      ais: [S.connections, S.connector_address, S.helpers, Math.floor(minute / 5)],
    };
    return JSON.stringify(slices[tab]);
  }

  function badges() {
    const need = S ? needsYou().total : 0;
    const set = (id, n) => {
      const el = document.getElementById(id);
      el.hidden = !n;
      el.textContent = n > 99 ? "99+" : String(n);
    };
    set("badge-today", need);
    set("badge-lab", S ? ((S.jobs?.counts.blocked || 0) + (S.jobs?.counts.review || 0)) : 0);
    set("badge-chat", tab === "chat" ? 0 : S ? (S.unread || 0) + (S.game_unread || 0) : 0);
    set("badge-trades", S ? S.plans.filter((p) => p.review_state === "reviewed").length : 0);
    document.querySelectorAll(".tabs button").forEach((b) => (b.dataset.tab === (matchMedia("(min-width: 1024px)").matches ? tab : navTab(tab)) ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
    $("#top-note").textContent = S ? "Workspace synced · " + clock(S.server_time) : "Connecting…";
  }

  // Keep job drafts local to this browser tab, never in the shared board. The
  // in-memory copy handles polling/filter re-renders; sessionStorage also lets a
  // real page reload restore an unfinished form without carrying it to other tabs.
  // Storage can be unavailable, so every access is best-effort.
  const JOB_DRAFTS_STORAGE = "driftline-job-drafts-v1";
  const jobDrafts = new Map();
  try {
    const saved = JSON.parse(sessionStorage.getItem(JOB_DRAFTS_STORAGE) || "[]");
    if (Array.isArray(saved)) for (const entry of saved.slice(-50)) {
      if (Array.isArray(entry) && typeof entry[0] === "string" && entry[1] && typeof entry[1] === "object") jobDrafts.set(entry[0], entry[1]);
    }
  } catch {}
  function persistJobDrafts() {
    try {
      const saved = [...jobDrafts].filter(([, draft]) => Object.keys(draft.values || {}).length || draft.retryKey).slice(-50);
      if (saved.length) sessionStorage.setItem(JOB_DRAFTS_STORAGE, JSON.stringify(saved));
      else sessionStorage.removeItem(JOB_DRAFTS_STORAGE);
    } catch {}
  }
  function jobFormKey(form) { return form.id === "job-form" ? "create" : form.dataset.jobUpdate; }
  function jobFields(form) { return [...form.elements].filter(el => el.name && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)); }
  function rememberJobDrafts() {
    for (const form of view.querySelectorAll("#job-form, form[data-job-update]")) {
      const fields = jobFields(form);
      const dirty = fields.some(el => el.tagName === "SELECT"
        ? el.value !== ([...el.options].find(o => o.defaultSelected)?.value ?? el.options[0]?.value ?? "")
        : el.value !== el.defaultValue);
      const key = jobFormKey(form);
      const open = form.closest("details")?.open;
      const edited = dirty || !!form.dataset.retryKey;
      if (!edited && !open) { jobDrafts.delete(key); continue; }
      jobDrafts.set(key, {
        values: edited ? Object.fromEntries(fields.map(el => [el.name, el.value])) : {},
        version: edited ? form.dataset.version : undefined, retryKey: form.dataset.retryKey,
        open,
      });
    }
    persistJobDrafts();
  }
  function restoreJobDrafts() {
    for (const form of view.querySelectorAll("#job-form, form[data-job-update]")) {
      const draft = jobDrafts.get(jobFormKey(form));
      if (!draft) continue;
      for (const field of jobFields(form)) {
        if (Object.hasOwn(draft.values, field.name)) field.value = draft.values[field.name];
      }
      // Keep the version the draft was written against. Using the new version here
      // would silently overwrite a teammate's intervening update on submission.
      if (draft.version && form.dataset.version !== draft.version) {
        const notice = document.createElement("p");
        notice.className = "banner";
        notice.textContent = "This job changed while you were editing. Your draft is kept; saving it cannot overwrite the newer version.";
        const discard = document.createElement("button");
        discard.type = "button"; discard.className = "btn small";
        discard.dataset.discardJobDraft = "true";
        discard.textContent = "Discard this draft and load latest";
        form.prepend(notice, discard);
      }
      if (draft.version) form.dataset.version = draft.version;
      if (draft.retryKey) form.dataset.retryKey = draft.retryKey;
      const disclosure = form.closest("details");
      if (disclosure) disclosure.open = draft.open;
      const row = form.closest(".job-row");
      if (draft.open && row && row !== disclosure) row.open = true;
    }
  }
  window.addEventListener("pagehide", rememberJobDrafts);

  function typing() {
    const el = document.activeElement;
    return el && view.contains(el) && /^(INPUT|TEXTAREA)$/.test(el.tagName) && el.value;
  }

  function render(force) {
    if (!S) return;
    badges();
    const key = sliceKey();
    if (!force && lastRendered.tab === tab && lastRendered.key === key) return;
    if (!force && lastRendered.tab === tab && typing()) return; // never wipe what Casey is typing
    const atBottom = tab === "chat" && window.innerHeight + window.scrollY >= document.body.scrollHeight - 140;
    const firstChat = tab === "chat" && lastRendered.tab !== "chat";
    const draft = tab === "chat" ? $("#composer textarea")?.value : "";
    const costForm = tab === "research" ? $("#research-cost-form") : null;
    if (costForm) researchCostDraft = Object.fromEntries(new FormData(costForm));
    rememberJobDrafts();
    view.innerHTML = (["research", "rules", "ais"].includes(tab) ? `<button type="button" class="back-link" data-tab-link="more">‹ Everything in the hub</button>` : tab === "jobs" ? `<button type="button" class="back-link" data-tab-link="lab">‹ Back to the Lab</button>` : "") + RENDER[tab]();
    if (tab === "research") { foldResearch(); researchContents(); }
    restoreJobDrafts();
    if (tab === "research" && researchCostDraft) {
      const form = $("#research-cost-form");
      for (const [name, value] of Object.entries(researchCostDraft)) {
        const field = form?.elements.namedItem(name);
        if (field) field.value = value;
      }
      if (researchCostResult) $("#research-cost-result").textContent = researchCostResult;
    }
    lastRendered = { key, tab };
    if (tab === "today") mountChart();
    else releaseChart();
    measureChrome();
    if (tab === "chat") {
      if (draft) $("#composer textarea").value = draft;
      if (atBottom || firstChat) window.scrollTo(0, document.body.scrollHeight);
      if (document.visibilityState === "visible") markChatSeen();
    }
  }

  // One source of truth for how much room the floating chrome needs at the bottom.
  //
  // This used to be three hand-maintained numbers that had to agree: --tabs-h, a
  // hardcoded .composer bottom of 100px, and 85px again in the mobile block. ChatGPT
  // pointed out that my earlier "measured" fix did not actually drive the composer at
  // all, because those later rules overrode it. It worked only because the bar happened
  // to fit one row again. So now the geometry is measured and the CSS follows it.
  //
  // --nav-clear is the distance from the top of the tab bar to the bottom of the
  // viewport, which already includes the bar's height, its floating margin and the
  // safe-area inset, because it is read off the rendered element.
  function measureChrome() {
    const bar = document.querySelector(".tabs");
    if (!bar) return;
    const root = document.documentElement;
    const clear = Math.round(window.innerHeight - bar.getBoundingClientRect().top);
    const box = document.querySelector("#composer");
    const composerH = box ? Math.round(box.getBoundingClientRect().height) : 0;
    // Only write when it actually moves. The bar's height does not depend on the
    // composer, so there is no feedback loop today, but a future change that made one
    // would otherwise oscillate forever instead of failing loudly.
    const put = (name, value) => {
      if (value <= 0) return;
      if (root.style.getPropertyValue(name) === value + "px") return;
      root.style.setProperty(name, value + "px");
    };
    put("--nav-clear", clear);
    put("--composer-h", composerH);
  }

  function go(next, scrollTop = true) {
    tab = next;
    sessionStorage.setItem("tab", tab);
    render(true);
    if (scrollTop && tab !== "chat") window.scrollTo(0, 0);
    if (tab === "today") { pollTicks(); pollHealth(); }
  }

  async function refresh(force) {
    try {
      const nextState = await api("/api/state");
      const existingAttempt = S?.research?.last_attempt_at ?? 0;
      if (existingAttempt > (nextState.research?.last_attempt_at ?? 0)) nextState.research = S.research;
      S = nextState;
      if (jobsPaged) {
        // Refresh every page already opened, so a remote handoff cannot stay hidden in a stale card.
        const through = Math.max(0, ...extraJobs.map(t=>t.id));
        const updated = []; let cursor = S.jobs.next_after_id;
        while (cursor && cursor < through) {
          const page = await api(`/api/tasks?after=${cursor}`);
          updated.push(...page.tasks); cursor = page.next_after_id;
        }
        extraJobs = updated; jobsCursor = cursor;
      }
      document.getElementById("app").dataset.state = "ready";
      render(force);
      // The ring fill cannot ship in markup: the CSP drops style attributes.
      // Fill it here so it is never briefly empty waiting for the next tick.
      tickScanClock();
      // ChatGPT found this in review of #30: the route and markOpened existed and
      // were unit-tested, but nothing in the browser ever called them, so opened_at
      // would have stayed NULL forever and "SEC to you seeing it" could never have
      // been measured. The whole feature exists to produce that number. The tests
      // called markOpened directly, so they exercised the function and not the path.
      stampFilingsSeen();
    } catch (e) {
      $("#top-note").textContent = "Update failed · showing last loaded data";
      if (!S) view.innerHTML = `<p class="pad">The hub could not load. Check your connection and <button type="button" class="linkish" id="retry">try again</button>.</p>`;
    }
  }

  // ----------------------------------------------------------- actions

  async function act(fn, done) {
    try {
      await fn();
      if (done) toast(done);
      await refresh(true);
    } catch (e) {
      toast(e.message, true);
    }
  }

  $("#find-open").addEventListener("click", openFind);
  view.addEventListener("toggle", (e) => {
    const plan = e.target.closest?.("[data-plan-row]");
    if (plan && plan === e.target) { if (plan.open) openPlans.add(plan.dataset.planRow); else openPlans.delete(plan.dataset.planRow); return; }
    const row = e.target.closest?.("[data-job-row]");
    if (!row || row !== e.target) return;
    const id = Number(row.dataset.jobRow);
    if (row.open) openJobs.add(id); else openJobs.delete(id);
  }, true);
  $("#sheet-body").addEventListener("input", (e) => {
    if (e.target.id === "find-q") $("#find-results").innerHTML = findList(e.target.value);
  });
  document.querySelector(".tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (b) go(b.dataset.tab);
  });

  view.addEventListener("click", async (e) => {
    const t = e.target.closest("button, a");
    if (!t) return;
    if (t.dataset.pickSymbol) {
      TERM_PICK = t.dataset.pickSymbol;
      termAfterTicks(TICKS || { state: "none", tiles: [] });
      return;
    }
    if (t.dataset.goto) return goTo(t.dataset.goto, t.dataset.anchor, t.dataset.fold);
    if (t.hasAttribute("data-find-open")) return openFind();
    if (t.hasAttribute("data-rules-edit") || t.hasAttribute("data-rules-cancel")) {
      const form = $("#rules-form"), edit = $("[data-rules-edit]");
      const open = t.hasAttribute("data-rules-edit");
      if (!open) form.reset();
      form.hidden = !open; edit.hidden = open; edit.setAttribute("aria-expanded", String(open));
      if (open) { growNotes(); $("#r-max").focus(); }
      return;
    }
    if (t.dataset.discardJobDraft) {
      const form = t.closest("form");
      form.reset(); delete form.dataset.retryKey;
      jobDrafts.delete(jobFormKey(form));
      persistJobDrafts();
      return render(true);
    }
    if (t.dataset.jobOwner) { jobOwner = t.dataset.jobOwner; return go("jobs"); }
    if (t.hasAttribute("data-research-symbol")) {
      researchSymbol = globalThis.HubResearchDesk.symbol(t.dataset.researchSymbol);
      return render(true);
    }
    if (t.dataset.researchCategory) {
      researchCategory = globalThis.HubResearchDesk.CATEGORIES.some(([id]) => id === t.dataset.researchCategory) ? t.dataset.researchCategory : "all";
      return render(true);
    }
    if (t.id === "research-policy-refresh") {
      t.disabled = true;
      t.textContent = "Reading policy documents…";
      try { researchPolicy = await api("/api/context/policy"); return render(true); }
      catch (error) { toast(error.message, true); }
      finally { if (t.isConnected) { t.disabled = false; t.textContent = "Read recent policy documents"; } }
      return;
    }
    if (t.dataset.deckJobStatus) { jobOwner = "all"; jobStatus = t.dataset.deckJobStatus; return go("jobs"); }
    if (t.hasAttribute("data-close-signoffs")) return closeSignoffsSheet();
    if (t.dataset.jobHistory) {
      try {
        const result = await api(`/api/tasks/${t.dataset.jobHistory}`);
        return openSheet(`Job #${result.task.id} history`, `<ul class="history-list">${result.history.map(h=>`<li><strong>${esc(h.actor_name)}</strong> · ${esc(h.action)} · ${esc(clock(h.at))}<p>${esc(h.detail)}</p></li>`).join("")}</ul>`);
      } catch (err) { return toast(err.message, true); }
    }
    if (t.id === "load-jobs") {
      try {
        const page = await api(`/api/tasks?after=${jobsCursor || S.jobs.next_after_id}`);
        extraJobs = extraJobs.concat(page.tasks);
        jobsCursor = page.next_after_id;
        jobsPaged = true;

        return render(true);
      } catch (err) { return toast(err.message, true); }
    }
    if (t.dataset.term) {
      const [title, text] = GLOSSARY[t.dataset.term];
      return openSheet(title, `<p>${esc(text)}</p>`);
    }
    if (t.dataset.openFold) { researchOpen.add(t.dataset.openFold); sessionStorage.setItem("researchOpen", JSON.stringify([...researchOpen])); }
    if (t.dataset.tabLink) return go(t.dataset.tabLink);
    if (t.id === "retry") return refresh(true);
    if (t.hasAttribute("data-ask-snapshot")) {
      t.disabled = true;
      // The same ten minutes share one key, so a second tap never posts twice.
      return act(() => api("/api/chat", { channel: "main", idempotency_key: `ask-snapshot-${Math.floor(Date.now() / 600000)}`,
        body: "Please report fresh account numbers to the board (report_snapshot). Read only: don't place, change or cancel anything." }), "Asked in the chat");
    }
    if (t.dataset.answer) {
      t.disabled = true;
      return act(() => api(`/api/decisions/${t.dataset.answer}/answer`, { answer: t.dataset.text }), "Answered. Your AIs will see it when they next check in.");
    }
    if (t.dataset.gotoPlan) {
      go("trades", false);
      const el = document.getElementById(`plan-${t.dataset.gotoPlan}`);
      if (el) el.scrollIntoView({ block: "start" });
      return;
    }
    if (t.dataset.planAct) {
      const id = t.dataset.plan;
      if (t.dataset.armed !== "1") {
        // Two taps: the first says exactly what the second will do.
        t.dataset.armed = "1";
        t.textContent = t.dataset.planAct === "approve" ? "Tap again to approve" : "Tap again to decline";
        setTimeout(() => { if (t.isConnected) render(true); }, 5000);
        return;
      }
      t.disabled = true;
      return act(() => api(`/api/plans/${encodeURIComponent(id)}/${t.dataset.planAct}`, {}), t.dataset.planAct === "approve" ? "Approved" : "Declined");
    }
    if (t.dataset.planKind === "existing_holding") {
      // Filling in the form is the deliberate second step, so no two-tap arming here.
      const p = (S.plans || []).find((x) => x.id === t.dataset.plan) || { id: t.dataset.plan, symbol: "this" };
      return openSheet("I already own this", holdingFormHtml(p, Date.now()));
    }
    if (t.dataset.planKind) {
      // Same two-tap arming as approve and decline. This moves a red flag on and
      // off the board, so it should be as hard to do by accident as approving is.
      const id = t.dataset.plan, kind = t.dataset.planKind;
      if (!t.dataset.armed) {
        t.dataset.armed = "1";
        t.textContent = "Tap again to change it";
        setTimeout(() => { if (t.isConnected) render(true); }, 5000);
        return;
      }
      t.disabled = true;
      return act(
        () => api(`/api/plans/${encodeURIComponent(id)}/record-kind`, { record_kind: kind }),
        kind === "existing_holding" ? "Recorded as something you already own" : "Changed back to a trade plan",
      );
    }
    if (t.dataset.planHistory) {
      const id = t.dataset.planHistory;
      if (openHistories.has(id)) openHistories.delete(id);
      else {
        try {
          historyCache[id] = (await api(`/api/plans/${encodeURIComponent(id)}`)).history;
          openHistories.add(id);
        } catch (err) { return toast(err.message, true); }
      }
      return render(true);
    }
    if (t.dataset.expand) {
      expandedMessages.add(Number(t.dataset.expand));
      const y = window.scrollY;
      render(true);
      return window.scrollTo(0, y);
    }
    if (t.dataset.chatChannel) {
      const next = t.dataset.chatChannel === "game" ? "game" : "main";
      if (next === chatChannel) return;
      chatChannel = next;
      chatVisit++;
      sessionStorage.setItem("chatChannel", chatChannel);
      olderChat = []; hasOlder = false;
      render(true);
      window.scrollTo(0, document.body.scrollHeight);
      return;
    }
    if (t.id === "load-older") {
      const msgs = allMessages();
      try {
        const asked = chatChannel, visit = chatVisit;
        const page = await api(`/api/chat?before=${msgs[0].id}&channel=${asked}`);
        // Casey may have switched chats while this was loading. Drop the late page.
        if (asked !== chatChannel || visit !== chatVisit) return;
        olderChat = olderChat.concat(page.messages);
        hasOlder = page.has_older;
        const before = document.body.scrollHeight;
        render(true);
        window.scrollTo(0, window.scrollY + (document.body.scrollHeight - before));
      } catch (err) { toast(err.message, true); }
      return;
    }
    if (t.dataset.disconnect) {
      if (t.dataset.armed !== "1") {
        t.dataset.armed = "1";
        t.textContent = `Tap again to disconnect ${t.dataset.name}`;
        setTimeout(() => { if (t.isConnected) render(true); }, 5000);
        return;
      }
      t.disabled = true;
      return act(() => api(`/api/connections/${encodeURIComponent(t.dataset.disconnect)}/disconnect`, {}), `${t.dataset.name} is disconnected`);
    }
    if (t.id === "lab-refresh") {
      if (labRefreshRunning) return;
      labRefreshRunning = true;
      t.disabled = true;
      try {
        const result = await api("/api/research/refresh", {});
        S.research = result;
        render(true);
        toast(result.problem || result.unavailable ? "Lab refresh did not replace the last good report." : "Lab source read again. Publication may be unchanged.", Boolean(result.problem || result.unavailable));
      } catch (e) {
        toast(e.message, true);
        if (t.isConnected) t.disabled = false;
      } finally {
        labRefreshRunning = false;
      }
      return;
    }
    if (t.dataset.helper) {
      t.disabled = true;
      const on = t.dataset.to === "on";
      return act(() => api("/api/helpers", { [t.dataset.helper]: on }), on ? "Turned on" : "Turned off");
    }
    if (t.id === "copy-address") {
      const input = $("#connector-address");
      try {
        await navigator.clipboard.writeText(input.value);
        toast("Address copied");
      } catch {
        input.select();
        toast("Press and hold the address to copy it");
      }
    }
  });

  view.addEventListener("submit", async (e) => {
    const form = e.target;
    if (form.getAttribute("action") === "/sign-out") return; // a plain form post
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const button = form.querySelector('button[type="submit"]');
    if (form.id === "kw-form") {
      const words = String(data.words || "").split(",").map((w) => w.trim()).filter(Boolean);
      button.disabled = true;
      try { const out = await api("/api/keywords", { words }); S.news_keywords = out.words; toast(out.words.length ? `Highlighting ${out.words.length} word${out.words.length === 1 ? "" : "s"}` : "No highlight words"); render(true); }
      catch (err) { toast(err.message, true); } finally { button.disabled = false; }
      return;
    }
    if (form.id === "research-symbol-form") {
      const value = globalThis.HubResearchDesk.symbol(data.symbol);
      if (String(data.symbol).trim() && !value) return toast("Enter a stock or ETF ticker, using letters, numbers, dots or dashes.", true);
      researchSymbol = value;
      return render(true);
    }
    if (form.id === "research-cost-form") {
      const result = globalThis.HubResearchDesk.costModel(...["position","target","stop","cost"].map(k => data[k] === "" ? NaN : Number(data[k])));
      if (!result) return toast("Use positive position, target and stop values, a stop under 100%, and nonnegative costs.", true);
      researchCostDraft = data;
      researchCostResult = `Net target ${money(result.gain)} · Modeled stop loss ${money(result.loss)} · ${result.breakEven === null ? "Costs consume the entire target; no positive target outcome in this model." : `Break-even win rate ${result.breakEven.toFixed(1)}% in this two-outcome model.`}`;
      $("#research-cost-result").textContent = researchCostResult;
      return;
    }
    if (form.id === "job-form") {
      const dependencies = String(data.dependencies || "").trim();
      const ids = dependencies ? dependencies.split(",").map(v=>Number(v.trim())) : [];
      if (ids.some(n=>!Number.isSafeInteger(n) || n < 1)) return toast("Use positive task numbers separated by commas", true);
      button.disabled = true;
      form.dataset.retryKey ||= crypto.randomUUID();
      try {
        await api("/api/tasks", { ...data, dependencies: ids, idempotency_key: form.dataset.retryKey });
        form.reset(); delete form.dataset.retryKey;
        rememberJobDrafts();
        await refresh(true); toast("Job created");
      } catch (err) { toast(err.message, true); }
      finally { if (button.isConnected) button.disabled = false; }
      return;
    }
    if (form.dataset.scoreEntry) {
      button.disabled = true;
      try {
        await api(`/api/scoreboard/${form.dataset.scoreEntry}`, data);
        await refresh(true); toast(data.action === "reverse" ? "Entry reversed. It stays in the ledger and no longer counts." : "Confirmed. It now counts.");
      } catch (err) { toast(err.message, true); }
      finally { if (button.isConnected) button.disabled = false; }
      return;
    }
    if (form.dataset.jobUpdate) {
      button.disabled = true;
      try {
        const result = await api(`/api/tasks/${form.dataset.jobUpdate}`, { ...data, expected_version: Number(form.dataset.version) });
        extraJobs = extraJobs.map(t=>t.id === result.task.id ? result.task : t);
        form.reset(); // successful submission clears this draft before the next render
        delete form.dataset.retryKey;
        rememberJobDrafts();
        await refresh(true); toast("Job updated");
      } catch (err) { toast(err.message, true); }
      finally { if (button.isConnected) button.disabled = false; }
      return;
    }
    if (form.dataset.answerForm) {
      if (!String(data.answer || "").trim()) return toast("Type an answer first", true);
      button.disabled = true;
      return act(() => api(`/api/decisions/${form.dataset.answerForm}/answer`, { answer: data.answer }), "Answered. Your AIs will see it when they next check in.");
    }
    if (form.id === "composer") {
      const body = String(data.body || "").trim();
      if (!body) return;
      button.disabled = true;
      try {
        await api("/api/chat", { body, channel: chatChannel, idempotency_key: `${Date.now()}-${Math.random().toString(36).slice(2)}` });
        form.reset();
        form.querySelector("textarea").style.height = "";
        await refresh(true);
        window.scrollTo(0, document.body.scrollHeight);
        // The helpers answer a few seconds after you send, so look again shortly.
        for (const wait of [4000, 9000, 20000]) setTimeout(() => refresh(false), wait);
      } catch (err) {
        toast(err.message, true);
      } finally {
        if (button.isConnected) button.disabled = false;
      }
      return;
    }
    if (form.id === "rules-form") {
      if (!String(data.change_note || "").trim()) data.change_note = "Updated on the rules page";
      button.disabled = true;
      return act(() => api("/api/rules", data), "Rules saved as a new version");
    }
    if (form.id === "pass-form") {
      button.disabled = true;
      return act(() => api("/api/passphrase", data), "Passphrase changed");
    }
  });

  view.addEventListener("change", e => {
    if (e.target.id === "job-owner") { jobOwner = e.target.value; render(true); }
    if (e.target.id === "job-status") { jobStatus = e.target.value; render(true); }
  });

  function growNotes() {
    const el = $("#r-notes");
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.max(el.scrollHeight + 4, 160) + "px";
  }
  view.addEventListener("input", (e) => {
    if (e.target.matches("[data-autogrow]")) growNotes();
    if (e.target.matches("#composer textarea")) {
      e.target.style.height = "auto";
      e.target.style.height = Math.min(e.target.scrollHeight, window.innerHeight * 0.4) + "px";
    }
  });

  let resizeTimer;
  window.addEventListener("resize", () => {
    measureChrome(); // the bar's height can change with the width, on every tab, not just today
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { badges(); if (tab === "today" && !typing()) render(true); }, 200);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh(false);
  });
  setInterval(() => {
    if (document.visibilityState === "visible") refresh(false);
  }, 15000);
  // One second, text only, no re-render. Stops while the tab is hidden so a
  // phone in a pocket is not running a clock nobody is reading.
  setInterval(() => {
    if (document.visibilityState === "visible") tickScanClock();
  }, 1000);

  // 15-second market data for the Now screen. Crossings follow ChatGPT #822:
  // only two consecutive fresh trades on either side of the level count; after
  // a first load, a gap or a stale tile we only say above or below.
  // Remember it when Casey opens or closes the line himself. A "toggle" listener
  // would also fire when the page redraws it, and could never tell the two apart.
  view.addEventListener("click", (e) => {
    const line = e.target.closest("#health > summary");
    if (line) HEALTH_OPEN = !line.parentElement.open;
  });

  async function pollHealth() {
    if (document.visibilityState !== "visible" || tab !== "today" || Date.now() - HEALTH_AT < 300000) return;
    HEALTH_AT = Date.now();
    try { HEALTH = { ...await api("/api/health"), arrived: Date.now() }; }
    catch { HEALTH = { failed: true, checks: [] }; HEALTH_AT = Date.now() - 240000; } // try again in a minute
    const el = document.getElementById("health");
    if (el && S) el.outerHTML = healthPanel();
  }
  setInterval(pollHealth, 15000);

  async function pollTicks() {
    if (document.visibilityState !== "visible" || tab !== "today") return;
    // Closed or switched off: ask again every 5 minutes, not every 15 seconds.
    if (TICKS && (TICKS.state === "closed" || TICKS.state === "no_key") && Date.now() - TICKS_AT < 300000) return;
    let d;
    try { d = await api("/api/ticks"); } catch { d = { state: "error", tiles: [], message: "Could not reach the hub for prices. None are shown rather than old ones." }; }
    const now = Date.now();
    markCrossings(d.tiles || [], TICK_HIST, !TICKS_AT || now - TICKS_AT > 45000);
    TICKS = d; TICKS_AT = now;
    if (tab === "today" && document.visibilityState === "visible") {
      simulation = simulateScan(simulation, S?.radar, d, now);
      const result = document.getElementById("simulation-result");
      if (result) result.textContent = simulation.message;
    }
    termAfterTicks(d);
  }
  setInterval(pollTicks, 15000);

  // Terminal: keep a short price history per symbol for the sparklines and the
  // chart, log crossings as feed events, and patch only the parts that changed
  // so a 15-second update never wipes the page or what Casey is reading.
  function termAfterTicks(d) {
    if (d.state === "ok") {
      for (const t of d.tiles) {
        if (t.stale || t.price === null) continue;
        const rows = TERM_HIST[t.symbol] || (TERM_HIST[t.symbol] = []);
        const at = Date.parse(t.trade_at);
        if (Number.isFinite(at) && Number.isFinite(t.price) && t.price > 0 && (!rows.length || at > rows[rows.length - 1].t)) rows.push({ t: at, p: t.price });
        if (rows.length > 400) rows.shift();
        if (t.crossed) TERM_EVENTS.unshift({ at: t.trade_at, kind: "cross", label: "Watch only",
          text: `${t.symbol} crossed ${t.crossed === "up" ? "above" : "below"} its breakout level ${money(t.breakout_level)}.` });
      }
      if (!TERM_PICK && d.tiles[0]) TERM_PICK = d.tiles[0].symbol;
    }
    const wl = document.getElementById("term-watch");
    if (wl) wl.innerHTML = watchList();
    const head = document.getElementById("term-chart-head");
    if (head) head.innerHTML = chartHead();
    const opts = document.getElementById("term-chart-options");
    if (opts) {
      const focused = opts.contains(document.activeElement) ? document.activeElement?.dataset?.pickSymbol : null;
      opts.innerHTML = chartOptions();
      if (focused) [...opts.querySelectorAll("button")].find(b => b.dataset.pickSymbol === focused)?.focus({preventScroll:true});
    }
    const box = document.getElementById("now-ticks");
    if (box) box.innerHTML = tickGrid();
    updateChart();
  }

  // The chart is TradingView's open-source Lightweight Charts (Apache 2.0,
  // public/vendor). Session prices drawn as a line; the breakout level as a
  // dashed gold line; crossings as markers. If the library is missing the card
  // says so instead of drawing nothing.
  let CHART = null, SERIES = null, LEVEL = null, CHART_EL = null, CHART_SYM = null;
  // Today's 5-minute bars from GET /api/bars (job #34's contract), per symbol,
  // refreshed at most every 5 minutes. Missing endpoint or a failure leaves the
  // chart on the prices seen since the page opened, and the note says which.
  const BARS = {};
  // Bars to chart points. A bar whose close is missing, blank or not a number is
  // dropped, never drawn as zero (ChatGPT #959): Number(null) and Number("") are 0.
  function barPoints(bars) {
    const price = (v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
    const byTime = new Map();
    for (const b of Array.isArray(bars) ? bars : []) {
      // Alpaca t is the interval START and c is its completed CLOSE. Plot the
      // close at interval end, retaining provider start for the Eastern date.
      const start = Math.floor(Date.parse(b?.t) / 1000), value = price(b?.c);
      const time = start + 300;
      if (Number.isFinite(start) && Number.isFinite(value) && value > 0) byTime.set(time,{time,value,start});
    }
    return [...byTime.values()].sort((a,b) => a.time-b.time);
  }
  // Stitch only actual observations. A completed bar supersedes every sample
  // in its interval, including its exact close boundary. A sample in the same
  // rendered second cannot be a distinct chart point and is also excluded.
  function chartSeries(bars, samples) {
    const etDay = ms => new Date(ms).toLocaleDateString("en-CA",{timeZone:"America/New_York"});
    const lastBar = bars.at(-1);
    const historyDay = lastBar ? etDay(lastBar.start*1000) : null;
    const latestBars = bars.filter(r=>etDay(r.start*1000)===historyDay);
    const byTime = new Map();
    for (const r of samples) {
      const time = Math.floor(r.t/1000);
      if (Number.isFinite(time) && Number.isFinite(r.p) && r.p>0 && (!lastBar || time>lastBar.time)) {
        const previous = byTime.get(time);
        if (!previous || r.t>previous.t) byTime.set(time,{time,value:r.p,t:r.t});
      }
    }
    const ordered = [...byTime.values()].sort((a,b)=>a.time-b.time);
    const sampleDay = ordered.length ? etDay(ordered.at(-1).t) : null;
    // A bar ending at midnight belongs to its provider START date. Do not
    // draw a line between that prior date and a new day's sampled prices.
    const hasBars = !!lastBar && (!sampleDay || sampleDay===historyDay);
    const ticks = ordered.filter(r=>etDay(r.t)===sampleDay);
    const rows = (hasBars?latestBars:[]).concat(ticks).map(({time,value})=>({time,value}));
    return {rows,hasBars,hasTicks:!!ticks.length,firstObservedFrom:hasBars?latestBars[0].start:rows[0]?.time};
  }
  function chartNewsAnchor(rows, firstObservedFrom, publishedAt) {
    const publishedMs=Date.parse(publishedAt), sec=Math.floor(publishedMs/1000);
    if (!rows.length || !Number.isFinite(sec) || sec<firstObservedFrom || sec>rows.at(-1).time) return null;
    // Anchor to an existing observation, never fabricate a price at event time.
    const point=rows.filter(r=>r.time<=sec).at(-1)||rows[0];
    return {time:point.time,publishedMs};
  }
  async function loadBars(symbol) {
    const have = BARS[symbol];
    if (have?.pending || (have && Date.now() - have.at < 300000)) return;
    BARS[symbol] = { at: Date.now(), rows: have?.rows || [], state: "loading", pending:true, feed:have?.feed, observed_at:have?.observed_at, fetched_at:have?.fetched_at };
    try {
      const d = await api(`/api/bars?symbol=${encodeURIComponent(symbol)}`);
      const rows = barPoints(d && d.state === "ok" ? d.bars : []);
      if (d?.state === "unavailable" && have?.rows?.length) { BARS[symbol] = { ...have, at:Date.now(), state:"unavailable", pending:false }; updateChart(); return; }
      BARS[symbol] = { at: Date.now(), rows, state: rows.length ? "ok" : (d?.state === "ok" ? "empty" : d?.state || "empty"), feed:d?.feed, observed_at:d?.observed_at, fetched_at:d?.fetched_at };
    } catch {
      BARS[symbol] = { at: Date.now(), rows: have?.rows || [], state: "unavailable", feed:have?.feed, observed_at:have?.observed_at, fetched_at:have?.fetched_at };
    }
    updateChart();
  }
  function releaseChart() {
    if (CHART) { try { CHART.remove(); } catch {} }
    CHART = SERIES = LEVEL = CHART_EL = CHART_SYM = null;
  }
  let chartFitCount = 0;
  function mountChart() {
    const el = document.getElementById("term-chart");
    if (!el) return;
    if (CHART && CHART_EL === el) return updateChart();
    releaseChart();
    CHART_EL = el;
    chartFitCount = 0;
    try {
      if (globalThis.LightweightCharts) {
        CHART = globalThis.LightweightCharts.createChart(el, {
          autoSize:true,
          layout: { background:{color:"#101d2a"}, textColor:"#b9cce0", fontFamily:"system-ui" },
          grid:{vertLines:{color:"rgba(110,145,175,.14)"},horzLines:{color:"rgba(110,145,175,.14)"}},
          rightPriceScale:{borderColor:"#32475a"},
          timeScale:{borderColor:"#32475a",timeVisible:true,secondsVisible:false,rightOffset: 3,
            tickMarkFormatter:(t)=>new Date(t*1000).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/New_York"})},
          localization:{timeFormatter:(t)=>new Date(t*1000).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/New_York"}) + " ET"},
          crosshair:{mode:0}
        });
        SERIES=CHART.addAreaSeries({lineColor:"#62c5e7",topColor:"rgba(98,197,231,.27)",bottomColor:"rgba(98,197,231,0)",lineWidth:2,priceLineVisible:false});
      }
    } catch {
      releaseChart(); CHART_EL=el;
    }
    updateChart();
  }
  function chartStamp(ms) {
    return new Date(ms).toLocaleString("en-US",{year:"numeric",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",second:"2-digit",timeZone:"America/New_York"}) + " ET";
  }
  // Accessible SVG fallback; no inline styles, no external library, honest scale and dates.
  function historySvg(rows) {
    if (!rows.length) return "";
    const W=640,H=240,L=12,R=64,T=18,B=34;
    const vals=rows.map(r=>r.value);
    let lo=Math.min(...vals), hi=Math.max(...vals);
    if(lo===hi){lo-=Math.max(.01,lo*.001);hi+=Math.max(.01,hi*.001);}
    const x=r=>L+(r.time-rows[0].time)*(W-L-R)/Math.max(1,rows.at(-1).time-rows[0].time);
    const y=r=>T+(hi-r.value)*(H-T-B)/(hi-lo);
    const path=rows.map((r,i)=>`${i?"L":"M"}${x(r).toFixed(1)} ${y(r).toFixed(1)}`).join(" ");
    const last=rows.at(-1);
    return `<svg role="img" aria-label="Historical IEX observations, ${esc(chartStamp(last.time*1000))}. Latest ${esc(money(last.value))}" viewBox="0 0 ${W} ${H}">
      <line x1="${L}" x2="${W-R}" y1="${T}" y2="${T}" stroke="#32475a"/><text x="${W-R+5}" y="${T+5}" fill="#c1d3e3" font-size="13">${esc(money(hi))}</text>
      <line x1="${L}" x2="${W-R}" y1="${H-B}" y2="${H-B}" stroke="#32475a"/><text x="${W-R+5}" y="${H-B+5}" fill="#c1d3e3" font-size="13">${esc(money(lo))}</text>
      <path d="${path}" stroke="#62c5e7" stroke-width="3" fill="none"/><circle cx="${x(last)}" cy="${y(last)}" r="4" fill="#62c5e7"/>
    </svg>`;
  }
  function updateChart() {
    if (!CHART_EL || !document.body.contains(CHART_EL)) return;
    const symbol=chartSymbol();
    const t=termTiles().find(x=>x.symbol===symbol);
    const note=document.getElementById("term-chart-note"), empty=document.getElementById("term-chart-empty"), fallback=document.getElementById("term-chart-fallback");
    if(symbol) loadBars(symbol);
    const hist=symbol ? BARS[symbol] : null, bars=hist?.rows||[];
    const closed=TICKS?.state!=="ok" || !t || t.stale;
    const {rows,hasBars,hasTicks,firstObservedFrom}=chartSeries(bars,closed?[]:(TERM_HIST[symbol]||[]));
    const latest=rows.at(-1);
    if(empty){empty.hidden=rows.length>0; empty.textContent=TICKS?.state==="no_key"?"Market data is not configured. No prices available.":!symbol?"No watched symbols available.":hist?.state==="loading"?"Loading IEX bar history…":hist?.state==="no_key"?"Historical data is not configured.":hist?.state==="unavailable"?"Historical data unavailable.": "No historical observations returned.";}
    if(SERIES) {
      try {
        SERIES.setData(rows);
        if(LEVEL){SERIES.removePriceLine(LEVEL);LEVEL=null;}
        if(!closed && t?.breakout_level != null && Number.isFinite(t.breakout_level)) LEVEL=SERIES.createPriceLine({price:t.breakout_level,color:"#f5c451",lineWidth:1,lineStyle:2,axisLabelVisible:true,title:"breakout"});
        const marks=TERM_EVENTS.filter(e=>e.kind==="cross"&&e.text.startsWith(`${symbol} `)).map(e=>({time:Math.floor(Date.parse(e.at)/1000),position:"aboveBar",color:"#f5c451",shape:"circle",text:"crossed"})).filter(m=>rows.some(r=>r.time===m.time));
        for (const item of S.news?.items||[]) {
          if (!(item.symbols||[]).includes(symbol)||!rows.length) continue;
          const mark=chartNewsAnchor(rows,firstObservedFrom,item.published_at);
          // Label the genuine publication time, not the chart anchor.
          if(mark&&!marks.some(m=>m.time===mark.time)) marks.push({time:mark.time,position:"belowBar",color:"#8fd3ff",shape:"arrowUp",text:(keywordHit(item.headline)?"news ★ ":"news ")+chartStamp(mark.publishedMs)});
        }
        SERIES.setMarkers(marks.sort((a,b)=>a.time-b.time));
        if(rows.length && (CHART_SYM!==symbol || chartFitCount<2)) { CHART.timeScale().fitContent(); CHART_SYM=symbol; }
        chartFitCount=rows.length;
      } catch { const el=CHART_EL; releaseChart(); CHART_EL=el; }
    }
    if(fallback){fallback.hidden=!!SERIES||!rows.length; fallback.innerHTML=!SERIES&&rows.length?historySvg(rows):"";}
    CHART_EL.hidden=!SERIES;
    if(note){
      const source=hasBars ? "Completed 5-minute IEX bars (interval-end closes)" + (hasTicks ? " + sampled IEX trades" : "") : hasTicks ? "Sampled IEX trades since this page opened" : "IEX history";
      const stamp=latest ? chartStamp(latest.time*1000) : null;
      const status=closed ? "Historical only; no fresh trade price." : "Watch only; IEX is one exchange.";
      const attempt=hist?.state==="unavailable" ? " History refresh failed." : hist?.state==="loading" ? " Loading history." : "";
      note.textContent=`${source}${stamp? " · latest observation "+stamp:""} · ${status}${attempt} No trade recommendation. The Lab found this breakout setup lost money after costs.`;
    }
  }

  refresh(true).then(() => { pollTicks(); pollHealth(); });
})();
