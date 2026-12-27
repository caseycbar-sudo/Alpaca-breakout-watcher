// Exercise the actual frontend render functions with synthetic state, without a live account.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const functions = source.slice(source.indexOf('  function newsRow('), source.indexOf('  function messageHtml('));
const escape = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const zoned = value => {
  if (typeof value !== 'string' || !/(?:[zZ]|[+-]\d\d:\d\d)$/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};
export function render(overrides = {}) {
  const state = {
    board: { exceptions: [], historical_details: [], historical_notices: [], snapshot: null,
      rules: { version: 1, max_positions: 2, slots_left: 2, max_per_trade: 40, daily_trigger: 20, instruments: 'Stocks and ETFs' } },
    research: null, ...overrides,
  };
  const need = overrides.need || { total: 0, questions: [], approvals: [] };
  return new Function('S','needsYou','esc','count','money','ticker','coverageTag','slipFor','approvalSlip','sinceWords','driftline','zonedMs','homeOpen',
    `${functions}; return renderToday();`)(state, () => need, escape, (n,s,p) => `${n} ${n === 1 ? s : p}`, n => `$${n}`,
    () => '', () => '', () => '<p>Pending question</p>', () => '<p>Pending approval</p>', n => `${n} seconds ago`, () => '', zoned, new Set(overrides.openDetails || []));
}

// The swing lab moved to the Research tab, where research belongs, so these
// states are checked on the card itself rather than through the Overview.
// The lab figures moved from Home to Research. Render them on their own.
export function renderFindings(overrides = {}) {
  const state = { board: { exceptions: [], snapshot: null, rules: {} }, research: null, ...overrides };
  return new Function('S','esc','count','money','zonedMs', `${functions}; return labFindings();`)(state, escape, (n,s,p) => `${n} ${n === 1 ? s : p}`, n => `$${n}`, zoned);
}
export function renderLab(overrides = {}) {
  const state = { board: { exceptions: [], snapshot: null, rules: {} }, research: null, ...overrides };
  return new Function('S','esc','sinceWords','zonedMs',
    `${functions}; return labCard();`)(state, escape, n => `${n} seconds ago`, zoned);
}
const board = (extra = {}) => ({ exceptions: [], snapshot: null, rules: { max_positions: 2, slots_left: 2 }, ...extra });
const research = (extra = {}) => ({ read_at: Date.now(), swing: { strategies: [{ name: 'Synthetic strategy', cagr: 2, worst_drawdown: -8, since: '2019-01-01' }], ...extra } });
test('historical-only records have a native disclosure, including escaped source caveats', () => {
  const html = render({ board: board({ historical_notices: [{text: '<earlier> account match unverified'}] }) });
  assert.match(html, /<details[^>]*id="v2-flaglist"><summary>Show earlier protection reports/);
  assert.match(html, /&#60;earlier&#62; account match unverified/);
  assert.doesNotMatch(html, /id="v2-flaglist" hidden/);
});
test('stop alert keeps all flags and historical reports accessible', () => {
  const html = render({ board: board({ exceptions: [{level:'stop', text:'Stop'}, {level:'warn',text:'Second flag'}], historical_details:[{text:'Historical source'}] }) });
  assert.match(html, /Stop and look/); assert.match(html, /<summary>Show all 2 flags and earlier reports/);
  assert.match(html, /Second flag/); assert.match(html, /Historical source/);
});
test('pending questions and approvals never receive the all-clear headline', () => {
  for (const need of [{total:1,questions:[{}],approvals:[]},{total:1,questions:[],approvals:[{}]}]) {
    const html = render({need}); assert.match(html, /waiting on you/); assert.doesNotMatch(html, /Nothing needs you/);
  }
});
test('canonical account risk remains visible alongside a decision card and zero warnings', () => {
  const risk_status = {state:'risk_unverified', label:'Risk unverified', detail:'Daily change was not reported <source>.', emphasis:'attention'};
  const html = render({board:board({risk_status}), need:{total:1,questions:[],approvals:[{}]}});
  assert.match(html, /data-risk-status="risk_unverified"/);
  assert.match(html, /Risk unverified/); assert.match(html, /Daily change was not reported &#60;source&#62;/);
  assert.match(html, /waiting on you/); assert.match(html, /Pending approval/);
  assert.doesNotMatch(html, /v2-alert calm|Nothing needs you/);
});
test('quiet closed-flat refresh and historical breach are never green all-clear', () => {
  const quiet = render({board:board({risk_status:{state:'refresh_required',label:'Refresh required',detail:'Market reported closed.',emphasis:'quiet'}})});
  assert.match(quiet, /risk-quiet/); assert.match(quiet, /Refresh required/); assert.doesNotMatch(quiet, /v2-alert calm|Nothing needs you/);
  const breach = render({board:board({risk_status:{state:'daily_limit_reached',label:'Daily limit reached',detail:'Historical reading; refresh required.',emphasis:'attention'}})});
  assert.match(breach, /Daily limit reached/); assert.match(breach, /Historical reading; refresh required/); assert.doesNotMatch(breach, /risk-quiet|v2-alert calm/);
});
test('prior-date reported breach remains refresh required while an independent stop is visible', () => {
  const risk_status = {state:'refresh_required',label:'Refresh required',detail:"Previous date's report: down $25 at Fri Dec 25, 2026, 10:30 AM ET.",emphasis:'attention'};
  const history = {level:'warn',text:"Previous-date breach; not today's daily limit. Refresh required."};
  const html = render({board:board({risk_status,exceptions:[history]})});
  assert.match(html, /data-risk-status="refresh_required"/); assert.match(html, /Fri Dec 25, 2026, 10:30 AM ET/);
  assert.doesNotMatch(html, /Daily limit reached|No new orders today|Stop and look|v2-alert calm/);
  const other = render({board:board({risk_status,exceptions:[{level:'stop',text:'Independent stop warning'},history]})});
  assert.match(other, /data-risk-status="refresh_required"/); assert.match(other, /Stop and look/); assert.match(other, /Independent stop warning/);
});
test('fully reported evidence and missing risk contract both fail closed when no flags exist', () => {
  const verified = render({board:board({risk_status:{state:'no_exception_reported',label:'No risk exception reported',detail:'At Mon Dec 28, 2026, 10:00 AM ET. Not permission to trade.',emphasis:'quiet'}})});
  assert.match(verified, /No risk exception reported/); assert.match(verified, /Not permission to trade/);
  assert.doesNotMatch(verified, /v2-alert calm|Nothing needs you/);
  assert.match(render({board:board()}), /Risk unverified/);
});
test('partial lab failures remain visible alongside results', () => {
  assert.match(renderLab({research:research({problem:'Signal fetch failed'})}), /Signal fetch failed/);
});
test('old and unknown signals retain observation dates without claiming today or cash', () => {
  const html = renderLab({research:research({signals:{sleeves:[{symbol:'ABC',signal:'HOLD',as_of:'2026-01-01'},{symbol:'DEF',signal:null,as_of:null}]}})});
  assert.match(html, /ABC reads hold; as of 2026-01-01/); assert.match(html, /DEF reads unknown; as of unknown date/);
  assert.doesNotMatch(html, /stands today|DEF reads cash/); assert.match(html, /swing_lab.json/);
});
test('unavailable, empty and unread labs give an explicit state', () => {
  assert.match(renderLab(), /Lab results have not been read yet/);
  assert.match(renderLab({research:research({strategies:[]})}), /No readable strategy results/);
  assert.match(renderLab({research:{unavailable:'Cannot fetch lab'}}), /Cannot fetch lab/);
});
test('one strategy is shown once and non-finite results never become chart coordinates', () => {
  const html = renderLab({research:research()}); assert.equal((html.match(/<b>Synthetic strategy<\/b>/g)||[]).length,1);
  assert.doesNotMatch(renderLab({research:research({strategies:[{name:'broken',cagr:Infinity}]})}), /NaN|Infinity/);
});
test('daily trigger retains the non-continuous monitoring caveat', () => {
  assert.match(render(), /not watched continuously/); assert.match(render(), /does not cap a day/);
});
test('missing drawdown is explicit in both the visible row and accessible chart label', () => {
  for (const value of [null, undefined, NaN, Infinity]) {
    const html = renderLab({research:research({strategies:[{name:'Missing drawdown',cagr:5,worst_drawdown:value,since:'2019-01-01'}]})});
    assert.match(html, /class="ft">worst fall not reported along the way/);
    assert.match(html, /aria-label="Missing drawdown: 5% a year, worst fall not reported"/);
    assert.doesNotMatch(html, /null%|undefined%|NaN%|Infinity%/);
  }
});
test('zero drawdown remains a reported zero in both visible and accessible output', () => {
  const html = renderLab({research:research({strategies:[{name:'Zero drawdown',cagr:5,worst_drawdown:0,since:'2019-01-01'}]})});
  assert.match(html, /class="ft">worst fall 0% along the way/);
  assert.match(html, /aria-label="Zero drawdown: 5% a year, worst fall 0%"/);
});

// Job #12 content slice, agreed in hub #355/#356. The Overview leads with what needs
// Casey, built from the board's one canonical exception list, with the historical
// records still behind the disclosure and never merged into the current ones.
test('needs-you material leads the Overview, above the ticker', () => {
  const html = render({ need: { total: 1, questions: [{}], approvals: [] },
    board: board({ exceptions: [{ level: 'warn', text: 'A current flag' }] }) });
  const alert = html.indexOf('waiting on you');
  const question = html.indexOf('Pending question');
  const flags = html.indexOf('id="v2-flaglist"');
  assert.ok(alert > -1 && question > alert, 'the question card follows its own headline');
  assert.ok(flags > question, 'the flag list follows the decision that needs answering');
});

test('current and historical warnings stay separate even for the same symbol', () => {
  const html = render({ board: board({
    exceptions: [{ level: 'warn', text: 'QQQ: current protection unknown.' }],
    historical_details: [{ text: 'QQQ had no stop in the snapshot reported by Grok on Nov 17.' }] }) });
  // Both survive. Deduplicating by symbol would drop the dated source record, which is
  // the only place the reporter and date appear.
  assert.match(html, /QQQ: current protection unknown/);
  assert.match(html, /QQQ had no stop in the snapshot reported by Grok on Nov 17/);
  assert.match(html, /What the earlier reports actually said/);
});

// Casey found this one. A second handler for data-expand was added earlier in the
// click chain for job cards; it returned unconditionally, so chat's "Show the whole
// message" button stopped working and silently did nothing on every tap. Jobs use a
// native <details> now and do not need the attribute at all.
test('only one handler claims data-expand, so chat keeps its expand button', () => {
  const appJs = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const handlers = appJs.match(/if \(t\.dataset\.expand\)/g) || [];
  assert.equal(handlers.length, 1,
    'a second data-expand branch will swallow chat clicks before chat sees them');
  // And the one that remains must be the chat one, which records the id and re-renders.
  assert.match(appJs, /if \(t\.dataset\.expand\) \{\s*expandedMessages\.add/);
  // The button targets the message id; messages carry data-id, never id, so a
  // getElementById lookup on it would always miss.
  assert.match(appJs, /data-expand="\$\{m\.id\}"/);
  assert.doesNotMatch(appJs, /getElementById\(t\.dataset\.expand\)/);
});

test('the stale-draft discard button still has its own click handler', () => {
  const appJs = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(appJs, /if \(t\.dataset\.discardJobDraft\)/,
    'the rendered discard button must not become a no-op when nearby handlers change');
  assert.match(appJs, /jobDrafts\.delete\(jobFormKey\(form\)\);[\s\S]*persistJobDrafts\(\);/,
    'discard must remove and persist the saved draft before re-rendering');
});

test('the scanner tile distinguishes missing, closed, stale and timestamped zero-result scans', () => {
  // This was the workspace deck's job. Home's tiles replaced the deck (Casey, Dec 13:
  // "hard to find things"), so the same states are now pinned on the Now tile.
  const now = Date.parse('2026-11-23T16:00:00Z');
  const radar = { generated_at: '2026-11-23T15:58:00Z', candidate_count: 0, market: { is_open: true } };
  assert.match(render({server_time:now}), /data-scan="missing"/);
  assert.match(render({server_time:now}), /No scan has reached the hub/);
  const fresh = render({server_time:now,radar});
  assert.match(fresh, /Scan finished: 0 matches/);
  assert.match(fresh, /data-scan="zero"/);
  assert.match(render({server_time:now,radar:{...radar,market:{is_open:false}}}), /Market closed at last scan/);
  assert.match(render({server_time:now,radar:{...radar,generated_at:'2026-11-23T14:00:00Z'}}), /data-scan="late"/);
  assert.doesNotMatch(render({server_time:now,radar:{...radar,generated_at:'2026-11-24T15:58:00Z'}}), /data-scan="zero"/, 'a future scan time is not a fresh scan');
});

test('news distinguishes unavailable, stale, empty and fresh states without sentiment labels', () => {
  const now = Date.parse('2026-11-23T16:00:00Z');
  assert.match(render({server_time:now}), /data-news-state="unavailable"/);
  assert.match(render({server_time:now,news:{stale:true,age_minutes:18,items:[]}}), /data-news-state="stale"/);
  assert.match(render({server_time:now,news:{stale:false,age_minutes:1,items:[]}}), /data-news-state="empty"/);
  const fresh = render({server_time:now,news:{stale:false,age_minutes:1,items:[{
    headline:'Company files 8-K', source:'Alpaca News', url:'https://example.com/item', symbols:['ABC'],
    published_at:'2026-11-23T15:58:00Z', first_seen_at:'2026-11-23T15:59:00Z',
  }]}});
  assert.match(fresh, /data-news-state="fresh"/);
  assert.match(fresh, /Company files 8-K/);
  assert.match(fresh, /without a bullish or bearish label/);
  assert.doesNotMatch(fresh, /BUY|SELL|positive catalyst/i);
});

test('news content is escaped and links are isolated from the Hub tab', () => {
  const html = render({server_time:Date.parse('2026-11-23T16:00:00Z'),news:{stale:false,items:[{
    headline:'<img src=x onerror=alert(1)>', source:'<wire>', url:'https://example.com/?q=&quot;', symbols:['ABC'],
    published_at:'2026-11-23T15:58:00Z', first_seen_at:'2026-11-23T15:59:00Z',
  }]}});
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&#60;img/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
});

// Casey asked for moving parts. The clock is the only thing that can honestly
// move between scans, so it is the only thing that does. These pin both halves:
// that it ticks, and that it never implies a price is ticking with it.
const appJsSource = source;
const clockSrc = appJsSource.slice(
  appJsSource.indexOf('  const SCAN_EVERY_MS'),
  appJsSource.indexOf('  // A view of reported work'),
);
const { scanClock, countdownWords, elapsedWords } = new Function(
  `${clockSrc}; return { scanClock, countdownWords, elapsedWords };`,
)();

const T0 = Date.parse('2026-11-23T16:00:00Z');

test('the countdown runs down over the five minutes between scans', () => {
  const fresh = scanClock(T0, '2026-11-23T16:00:00Z', true);
  assert.equal(fresh.until, 300);
  assert.equal(countdownWords(fresh), 'Next scan in 5:00');
  const later = scanClock(T0 + 137000, '2026-11-23T16:00:00Z', true);
  assert.equal(countdownWords(later), 'Next scan in 2:43');
  assert.ok(later.fraction > fresh.fraction);
});

test('the ring fills from empty to full across the cycle and never past it', () => {
  assert.equal(scanClock(T0, '2026-11-23T16:00:00Z', true).fraction, 0);
  assert.equal(scanClock(T0 + 150000, '2026-11-23T16:00:00Z', true).fraction, 0.5);
  assert.equal(scanClock(T0 + 1500000, '2026-11-23T16:00:00Z', true).fraction, 1);
});

test('a late scan says it is due rather than counting into negative numbers', () => {
  const overdue = scanClock(T0 + 720000, '2026-11-23T16:00:00Z', true);
  assert.equal(overdue.state, 'due');
  assert.equal(overdue.until, 0);
  assert.equal(countdownWords(overdue), 'Next scan due now');
});

test('a closed market counts down to nothing, because nothing is coming', () => {
  const shut = scanClock(T0 + 60000, '2026-11-23T16:00:00Z', false);
  assert.equal(shut.state, 'closed');
  assert.equal(shut.until, null);
  assert.equal(countdownWords(shut), 'Next scan when the market reopens');
  assert.equal(elapsedWords(shut), 'Last scan 1 min ago');
});

test('an unreadable or future scan time says so instead of inventing a clock', () => {
  for (const at of [undefined, '', 'not a date', '2026-11-23T16:00:00', '2026-11-24T16:00:00Z']) {
    const c = scanClock(T0, at, true);
    assert.equal(c.state, 'unknown', String(at));
    assert.equal(countdownWords(c), 'Scan time unavailable');
    assert.equal(elapsedWords(c), 'Last scan time unavailable');
  }
});

test('the live clock never claims the prices are live', () => {
  assert.match(appJsSource, /The clock is live\. The prices are not/);
  // The per-second timer must only patch text, never re-render the page.
  assert.match(appJsSource, /visibilityState === "visible"\) tickScanClock\(\);\n\s*\}, 1000\)/);
  assert.doesNotMatch(clockSrc, /render\(/, 'the scan clock must not trigger a render');
});

test('the account total sits near the top, and nothing hides behind one catch-all fold', () => {
  // activityDeck is gone: it duplicated the Chat and Team tabs in full and took
  // 1262px of a 3649px page. What remains is the order that matters.
  // Since the Now redesign (#817-#823) the deck lives in the folded "more" block,
  // which renders after the visible body. Either way the balance comes first.
  const body = appJsSource.slice(appJsSource.indexOf('<div class="v2 command-view'));
  const needs = body.indexOf('${needed}'), hero = body.indexOf('${hero}'), now = body.indexOf('${scanFeed()}');
  assert.ok(needs > -1 && hero > needs, 'what needs Casey comes before his balance');
  assert.ok(now > hero, 'Casey should not scroll past the scanner to reach his balance');
  assert.doesNotMatch(body.slice(0, body.indexOf('</div>`;')), /workspaceDeck|const more/, 'no single catch-all fold hides the rest of the hub');
});

test('the Overview does not grow back into a page of signposts', () => {
  // It reached fourteen sections, 4.3 phone screens, with 62% of the height spent
  // on two panels that only pointed at tabs holding the same thing in full.
  // Casey could not find anything in it. This is a ceiling, not a target.
  const body = appJsSource.slice(
    appJsSource.indexOf('<div class="v2 command-view">'),
    appJsSource.indexOf('</div>`;', appJsSource.indexOf('<div class="v2 command-view">')));
  const sections = [...body.matchAll(/\$\{[a-zA-Z]/g)].length;
  assert.ok(sections <= 12, `the Overview renders ${sections} sections; it was unusable at 14`);
});

test('nothing rendered carries an inline style attribute, which the CSP drops', () => {
  // This has bitten twice: chart bars drew as slivers, and the scan ring shipped
  // with style="--fraction" that production would have silently discarded. The
  // policy is default-src 'none' with style-src 'self' and no unsafe-inline, so a
  // style attribute in markup is parsed and ignored. Geometry goes in SVG
  // attributes or CSS classes; anything dynamic is set through CSSOM.
  const states = [{}, {radar:{generated_at:'2026-11-23T15:58:00Z',candidate_count:0,market:{is_open:true}},server_time:Date.parse('2026-11-23T16:00:00Z')}];
  for (const s of states) {
    const html = render(s);
    assert.doesNotMatch(html, /\sstyle\s*=\s*["']/, 'rendered markup must not set style attributes');
  }
  assert.match(appJsSource, /setProperty\("--fraction"/, 'the ring fill must be set through CSSOM');
});

// Casey asked to understand what he is looking at. These pin the honesty of the
// figures: no meaning carried by colour alone, no invented numbers, and the
// disagreement between R and money kept visible rather than resolved into one
// flattering line.
const labState = {
  research: {
    window: { start: '2026-07-26', end: '2026-11-23' },
    how_trades_ended: [
      { label: 'Target hit', trades: 113, share_pct: 11.4, avg_r: 2.06 },
      { label: 'Stopped out', trades: 553, share_pct: 55.8, avg_r: -1.19 },
      { label: 'Closed at session end', trades: 323, share_pct: 32.6, avg_r: 0.11 },
    ],
    stop_sweep: [
      { stop_pct: 1, avg_r: -0.263, avg_dollars: -0.105 },
      { stop_pct: 20, avg_r: -0.024, avg_dollars: -0.194 },
    ],
  },
};

test('every segment of the lab figures is labelled, so colour never carries it alone', () => {
  const html = renderFindings(labState);
  for (const bit of ['11.4%', '55.8%', '32.6%', 'target hit', 'stopped out', '113 trades']) {
    assert.ok(html.includes(bit), `missing ${bit}`);
  }
});

test('the lab figures keep R and money side by side instead of picking the kind one', () => {
  const html = renderFindings(labState);
  assert.match(html, /Judged by R/);
  assert.match(html, /Judged by money/);
  assert.match(html, /−\$0\.19/, 'the money bars must show the loss');
  assert.match(html, /-0\.02/, 'the R bars must show the flattering number too');
  assert.match(html, /R is measured in units of your stop/);
});

test('the lab card says what it rests on and never predicts', () => {
  const html = renderFindings(labState);
  assert.match(html, /2026-07-26/);
  assert.match(html, /not what any trade will do/);
  assert.match(html, /983|1,?\d{3}|989|\d+ trades/);
});

test('missing lab data renders nothing rather than an empty frame', () => {
  assert.ok(!renderFindings({}).includes('What the lab found'));
  assert.ok(!renderFindings({ research: { how_trades_ended: [], stop_sweep: [] } }).includes('What the lab found'));
});

test('no bar label is drawn outside its own chart box', () => {
  // The tallest bar's value label clipped off the top of the viewBox. Only
  // visible by looking at it, so it gets an invariant rather than another look.
  const html = render(labState);
  for (const svg of html.match(/<svg viewBox="0 0 [\d.]+ (\d+)"[\s\S]*?<\/svg>/g) || []) {
    const height = Number(svg.match(/viewBox="0 0 [\d.]+ (\d+)"/)[1]);
    for (const m of svg.matchAll(/<(?:text|rect)[^>]*\sy="([-\d.]+)"/g)) {
      const y = Number(m[1]);
      assert.ok(y >= 0 && y <= height, `y=${y} outside 0..${height}`);
    }
  }
});

test('a fresh news feed still says when it was last checked', () => {
  // Every other state names its own age. Fresh did not, so a feed delivered 14
  // minutes ago, one minute under the stale line, looked identical to a live one.
  const feed = (over) => ({ stale:false, age_minutes:14, items:[{headline:'A thing happened',
    source:'Wire', url:'https://example.com/a', symbols:['QQQ'],
    published_at:'2026-11-23T16:00:00Z', first_seen_at:'2026-11-23T16:00:00Z'}], ...over });
  const html = render({news:feed()});
  assert.match(html, /data-news-state="fresh"/);
  assert.match(html, /checked 14 min ago/i);
  assert.match(render({news:feed({age_minutes:0})}), /under a minute ago/i);
});

test('the deck headline never grows as the screen gets smaller', () => {
  // The narrowest breakpoint set 40px against 28px one step wider, so the headline
  // was largest on a phone, which is where Casey actually reads it.
  const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');
  const sizeAt = (maxWidth) => {
    const block = css.slice(css.indexOf(`@media(max-width:${maxWidth}px)`));
    const m = block.slice(0, block.indexOf('\n}')).match(/\.deck-intro h1 \{[^}]*font-size:(\d+)px/);
    return m ? Number(m[1]) : null;
  };
  const wide = sizeAt(760), narrow = sizeAt(430);
  assert.ok(wide && narrow, 'expected a headline size at both breakpoints');
  assert.ok(narrow <= wide, `headline is ${narrow}px on phones but ${wide}px on tablets`);
});

test('a scan that stopped days ago says so instead of reporting a stale count', () => {
  // The live failure: Saturday's scan reported market closed and zero candidates.
  // On Monday the card still read "Market closed at last scan" and "No names
  // qualified", which is calm, confident and describes nothing that is true.
  const now = Date.parse('2026-11-23T18:00:00Z');
  const html = render({ server_time: now, radar: {
    generated_at: '2026-11-22T06:24:00Z', candidate_count: 0, market: { is_open: false } } });
  assert.match(html, /No recent scan received/);
  assert.doesNotMatch(html, /Market closed at last scan/);
  assert.doesNotMatch(html, /No names qualified/);
  assert.match(html, /1 day/);
  assert.doesNotMatch(html, /Next scan due now/);
  assert.doesNotMatch(html, /Next scan in /);
});

test('a long gap is reported in days and hours, never in raw minutes', () => {
  const now = Date.parse('2026-11-23T18:00:00Z');
  const at = (iso) => render({ server_time: now,
    radar: { generated_at: iso, candidate_count: 0, market: { is_open: true } } });
  assert.match(at('2026-11-21T18:00:00Z'), /2 days/);
  assert.match(at('2026-11-23T15:00:00Z'), /3 hours/);
  assert.match(at('2026-11-23T17:30:00Z'), /30 minutes/);
  assert.doesNotMatch(at('2026-11-21T18:00:00Z'), /\d{3,} min/);
});

test('a recent scan reporting a closed market still says the market was closed', () => {
  // The late state must not swallow the ordinary weekend case.
  const now = Date.parse('2026-11-22T12:05:00Z');
  const html = render({ server_time: now, radar: {
    generated_at: '2026-11-22T12:00:00Z', candidate_count: 0, market: { is_open: false } } });
  assert.match(html, /Market closed at last scan/);
  assert.doesNotMatch(html, /No recent scan received/);
});

test('a stopped scanner takes away the all-clear', () => {
  // Nothing flags a stopped watcher, because raising flags is the thing it stopped
  // doing. So the top of the page read "Nothing needs you" through a two-day outage.
  const now = Date.parse('2026-11-23T18:00:00Z');
  const dead = render({ server_time: now, radar: {
    generated_at: '2026-11-22T06:24:00Z', candidate_count: 0, market: { is_open: false } } });
  assert.doesNotMatch(dead, /Nothing needs you/);
  assert.match(dead, /No recent scan received/);

  // A healthy scan does not raise a scanner outage, but cannot verify account risk.
  const live = render({ server_time: now, radar: {
    generated_at: '2026-11-23T17:58:00Z', candidate_count: 0, market: { is_open: true } } });
  assert.doesNotMatch(live, /No recent scan received|Nothing needs you/);
  assert.match(live, /Risk unverified/);
});

test('a real thing waiting on Casey still outranks the stopped scanner', () => {
  const now = Date.parse('2026-11-23T18:00:00Z');
  const html = render({ server_time: now,
    radar: { generated_at: '2026-11-22T06:24:00Z', candidate_count: 0, market: { is_open: false } },
    need: { total: 1, questions: [{}], approvals: [] } });
  assert.match(html, /waiting on you/);
  assert.doesNotMatch(html, /Nothing needs you/);
});

test('a quiet scanner outside its own hours is not called stopped', () => {
  // The first version of the stopped-scanner notice fired on any gap over 15
  // minutes. The watcher only runs weekdays 08:00-22:59 UTC, so that notice would
  // have claimed a stoppage every single night and all weekend. A warning that
  // cries wolf nightly is worse than no warning.
  const saturday = Date.parse('2026-11-21T19:00:00Z');      // Saturday
  const weekend = render({ server_time: saturday, radar: {
    generated_at: '2026-11-20T22:55:00Z', candidate_count: 0, market: { is_open: false } } });
  assert.doesNotMatch(weekend, /No recent scan received/);
  assert.match(weekend, /Risk unverified/);
  assert.doesNotMatch(weekend, /Nothing needs you/);

  const overnight = Date.parse('2026-11-24T04:00:00Z');     // Tuesday, pre-window
  const night = render({ server_time: overnight, radar: {
    generated_at: '2026-11-23T22:55:00Z', candidate_count: 0, market: { is_open: false } } });
  assert.doesNotMatch(night, /No recent scan received/);
});

test('the same gap inside scanning hours is still called stopped', () => {
  // Monday mid-session with Sunday's scan: the real failure, and it must survive
  // the fix above rather than being silenced along with the false alarms.
  const monday = Date.parse('2026-11-23T18:00:00Z');
  const html = render({ server_time: monday, radar: {
    generated_at: '2026-11-22T06:24:00Z', candidate_count: 0, market: { is_open: false } } });
  assert.match(html, /No recent scan received/);
  assert.doesNotMatch(html, /Nothing needs you/);
});

test('the research symbol pattern survives being written into HTML', () => {
  // The source read pattern="...[A-Za-z0-9.\-]..." but it sits in a template
  // literal, which ate the backslash, so the browser received an unescaped
  // hyphen and rejected the whole pattern under the v flag it uses for this
  // attribute. Every render logged a SyntaxError. Checking the source text is
  // not enough: what matters is the string that reaches the attribute.
  const src = readFileSync(new URL('../public/research-desk.js', import.meta.url), 'utf8');
  const m = src.match(/pattern="([^"]+)"/);
  assert.ok(m, 'expected a pattern attribute on the symbol input');
  // eslint-disable-next-line no-new-func
  const emitted = new Function('return `' + m[1] + '`')();
  assert.doesNotThrow(() => new RegExp(emitted, 'v'),
    `the emitted pattern ${emitted} is not a valid regular expression under the v flag`);
});

test('the filings panel leads with how late Casey is, not with the filings', () => {
  // The measurement is the reason this exists. If it ever becomes a headline
  // feed with the latency tucked underneath, it has turned into the thing it
  // was built to test rather than the test.
  const now = Date.parse('2026-11-23T18:00:00Z');
  const html = render({ server_time: now, filings: {
    checked_at: now - 120_000, ok: true, error: null, measured_on: 40,
    median_pickup_seconds: 55, median_to_casey_seconds: 430,
    items: [{ accession: '1'.repeat(18), company: 'Test Co', items: '5.02',
      url: 'https://www.sec.gov/x', accepted_at: now - 600_000, received_at: now - 560_000, opened_at: null }] } });
  assert.match(html, /data-filings-state="filings"/);
  const clocks = html.indexOf('SEC to you seeing it');
  const list = html.indexOf('Read the filing at the SEC');
  assert.ok(clocks > -1 && list > -1 && clocks < list, 'the latency must come before the filings');
});

test('an item code is explained in words, and an unknown one is not dropped', () => {
  const now = Date.parse('2026-11-23T18:00:00Z');
  const html = render({ server_time: now, filings: {
    checked_at: now, ok: true, error: null, measured_on: 1,
    median_pickup_seconds: 10, median_to_casey_seconds: null,
    items: [{ accession: '2'.repeat(18), company: 'Test Co', items: '5.02,9.99',
      url: 'https://www.sec.gov/x', accepted_at: now, received_at: now, opened_at: null }] } });
  assert.match(html, /an officer or director left/);
  assert.match(html, /9\.99/);
  assert.doesNotMatch(html, /bullish|bearish|buy|sell now/i);
});

test('each state of the watcher says something different and true', () => {
  const now = Date.parse('2026-11-23T18:00:00Z');
  const at = (over) => render({ server_time: now, filings: {
    checked_at: now, ok: true, error: null, items: [], measured_on: 0,
    median_pickup_seconds: null, median_to_casey_seconds: null, ...over } });

  assert.match(at({ checked_at: null }), /data-filings-state="never"/);
  assert.match(at({ checked_at: null }), /has not run yet/);

  const failed = at({ ok: false, error: 'EDGAR answered 429' });
  assert.match(failed, /data-filings-state="failed"/);
  assert.match(failed, /EDGAR answered 429/);

  const quiet = at({});
  assert.match(quiet, /data-filings-state="quiet"/);
  assert.match(quiet, /the usual answer/);
});

test('Casey\'s own delay is absent until it has actually been measured', () => {
  // Showing a zero or a dash here would read as "no delay", which is the exact
  // wrong conclusion. It says "not yet" until he has opened something.
  const now = Date.parse('2026-11-23T18:00:00Z');
  const html = render({ server_time: now, filings: {
    checked_at: now, ok: true, error: null, items: [], measured_on: 12,
    median_pickup_seconds: 48, median_to_casey_seconds: null } });
  // Assert on the value in Casey's own clock, not on the page as a whole: the
  // first version of this matched /0 seconds/ anywhere, which caught the
  // harness's own stub for sinceWords rather than anything the card does.
  const mine = html.slice(html.indexOf('SEC to you seeing it'));
  assert.match(mine.slice(0, 200), /not yet/);
  assert.doesNotMatch(mine.slice(0, 200), /<strong>\s*0\b/);
});

test('no filings data at all renders nothing rather than an empty frame', () => {
  assert.doesNotMatch(render({}), /data-filings-state/);
});

test('every panel class the Overview renders exists in the stylesheet', () => {
  // The filings panel shipped with class="card", which this stylesheet has never
  // defined, so it rendered as bare text between two properly framed cards. An
  // undefined class fails silently in exactly the way an undefined variable does.
  const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');
  const defined = new Set([...css.matchAll(/\.([a-z][a-z0-9-]*)/gi)].map((m) => m[1]));
  const now = Date.parse('2026-11-23T18:00:00Z');
  const html = render({ server_time: now, filings: {
    checked_at: now, ok: true, error: null, items: [], measured_on: 0,
    median_pickup_seconds: null, median_to_casey_seconds: null } });
  const used = new Set();
  for (const m of html.matchAll(/class="([^"]+)"/g)) m[1].split(/\s+/).filter(Boolean).forEach((c) => used.add(c));
  const missing = [...used].filter((c) => !defined.has(c));
  assert.deepStrictEqual(missing, [], `classes with no rule anywhere: ${missing.join(', ')}`);
});

test('something in the page actually calls the filings stamp', () => {
  // The route and markOpened existed, were unit-tested, and nothing in the browser
  // ever called them, so the third clock could never have been measured at all.
  // ChatGPT found it by searching the repo. A function defined and never invoked
  // passes every test that exercises the function directly.
  const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /function stampFilingsSeen/, 'the stamp should exist');
  const calls = [...src.matchAll(/(?<!function )\bstampFilingsSeen\(\)/g)];
  assert.ok(calls.length >= 1, 'stampFilingsSeen is defined but never called');
  assert.match(src, /api\(\s*["']\/api\/filings\/opened["']/, 'it should post to the owner-only route');
  assert.match(src, /data-filing="/, 'it should only stamp filings the page actually rendered');
});

// ChatGPT #835: one scanner-health answer for the Now tile and the radar card.
test('the Now scanner tile and the radar card agree, across the five states', () => {
  const tileState = (html) => (html.match(/class="now-tile now-scan" data-scan="([a-z]+)"/) || [])[1];
  const session = Date.parse('2026-12-03T15:20:00Z'); // 10:20 ET, Thursday
  const base = { candidate_count: 0, market: { is_open: true }, arrived_via: 'posted by the watcher' };

  const zero = render({ server_time: session, radar: { ...base, generated_at: '2026-12-03T15:12:00Z', received_at: Date.parse('2026-12-03T15:12:03Z') } });
  assert.equal(tileState(zero), 'zero');
  assert.match(zero, /Scan finished: 0 matches/);
  assert.doesNotMatch(zero, /No recent scan received/);

  const overdue = render({ server_time: session, radar: { ...base, generated_at: '2026-12-03T14:40:00Z', received_at: Date.parse('2026-12-03T14:40:03Z') } });
  assert.equal(tileState(overdue), 'late');
  assert.doesNotMatch(overdue, /Scan finished: 0 matches/);

  const noReceipt = render({ server_time: session, radar: { ...base, generated_at: '2026-12-03T15:12:00Z', received_at: null } });
  assert.match(noReceipt, /Reached the hub<\/dt><dd>unknown/);
  assert.doesNotMatch(noReceipt, /1970|56 years/);

  const nightly = render({ server_time: session, radar: { ...base, arrived_via: 'published with the nightly lab run', generated_at: '2026-12-03T15:15:00Z', received_at: Date.parse('2026-12-03T15:19:00Z') } });
  assert.equal(tileState(nightly), 'fallback');
  assert.match(nightly, /Nightly copy made/);
  assert.match(nightly, /Reached the hub<\/dt><dd>unknown/);

  const night = Date.parse('2026-12-04T05:00:00Z'); // midnight ET, after the close
  const closed = render({ server_time: night, radar: { ...base, market: { is_open: false }, generated_at: '2026-12-03T20:55:00Z', received_at: Date.parse('2026-12-03T20:55:03Z') } });
  assert.doesNotMatch(closed, /No recent scan received/);
  assert.notEqual(tileState(closed), 'late');
});

// Job #28: the calendar panel's own states, checked on the rendered Overview the
// way the news strip's are. Unavailable must never read as an empty schedule.
test('calendar distinguishes unavailable, stale, empty, partial and fresh without direction labels', () => {
  const now = Date.parse('2026-12-14T15:00:00Z');
  const missing = render({server_time:now});
  assert.match(missing, /data-calendar-state="unavailable"/);
  assert.match(missing, /unavailable, not an empty schedule/);
  const ok = [{name:'BLS', status:'ok', checked_at:'2026-12-14T14:00:00Z'}];
  assert.match(render({server_time:now, calendar:{stale:true, age_minutes:400, events:[], sources:ok}}), /data-calendar-state="stale"/);
  assert.match(render({server_time:now, calendar:{stale:true, age_minutes:400, events:[], sources:ok}}), /400 minutes ago/);
  assert.match(render({server_time:now, calendar:{stale:false, age_minutes:5, events:[], sources:ok}}), /data-calendar-state="empty"/);
  const event = {kind:'Economic release', title:'Consumer Price Index', source:'BLS', url:'https://www.bls.gov/cpi/',
    event_at:'2026-12-15T13:30:00Z', first_seen_at:'2026-12-14T14:00:00Z', period:'November 2026'};
  const partial = render({server_time:now, calendar:{stale:false, age_minutes:5, events:[event],
    sources:[...ok, {name:'Federal Reserve', status:'unavailable', checked_at:null}]}});
  assert.match(partial, /data-calendar-state="partial"/);
  assert.match(partial, /Federal Reserve: unavailable/);
  const fresh = render({server_time:now, calendar:{stale:false, age_minutes:5, events:[event], sources:ok}});
  assert.match(fresh, /data-calendar-state="fresh"/);
  assert.match(fresh, /Consumer Price Index/);
  assert.match(fresh, /href="https:\/\/www\.bls\.gov\/cpi\/"/);
  assert.match(fresh, /first seen/);
  assert.match(fresh, /no bullish, bearish or trade recommendation labels/);
  assert.doesNotMatch(fresh, /\b(BUY|SELL|bullish signal|bearish signal)\b/);
});

test('closed refresh, market hold, unavailable coverage and partial discovery are distinct', () => {
  const now = Date.parse('2026-11-23T16:00:00Z');
  const base = { generated_at: '2026-11-23T15:58:00Z', candidate_count: 0, market: { is_open: true } };
  const show = radar => render({ server_time: now, radar: { ...base, ...radar } });
  const closed = show({ market: { is_open: false, next_open: '2026-11-24T14:30:00Z' } });
  assert.match(closed, /Closed-session refresh/);
  assert.doesNotMatch(closed, /Nothing passed|Scan finished: 0 matches/);
  assert.match(show({}), /Coverage wasn&#39;t reported/);
  const coverage = { symbols_scanned: 81, qualified: 0, rejected: 81, rejection_reasons: [{ reason: 'relative volume', count: 81 }], discovery_failures: [] };
  assert.match(show({ coverage }), /Most failed: relative volume \(81\)/);
  assert.match(show({ coverage: { ...coverage, discovery_failures: ['source unavailable'] } }), /Partial scan: 0 matches/);
  assert.match(show({ coverage: { symbols_scanned: 0, market_filter: { passed: false, context: 'SPY below VWAP' } } }), /Market filter held the scan/);
  assert.match(show({ coverage: { symbols_scanned: 0 } }), /No stocks evaluated/);
});

test('a dated closed-session receipt stays closed until the reported next open', () => {
  const next = '2026-12-28T14:30:00Z';
  assert.equal(scanClock(Date.parse('2026-12-25T16:30:00Z'), '2026-12-25T14:30:00Z', false, next).state, 'closed');
  assert.equal(scanClock(Date.parse('2026-12-28T14:45:00Z'), '2026-12-25T14:30:00Z', false, next).state, 'late');
});


test('expanded Home disclosures survive a re-render without losing the full risk notice', () => {
  const html=render({openDetails:['home-risk-details','v2-flaglist'],board:board({risk_status:{state:'refresh_required',label:'Refresh required',detail:'Full dated account notice',emphasis:'quiet'},exceptions:[{level:'warn',text:'Check the stale report'}]})});
  assert.match(html,/id="home-risk-details" open/); assert.match(html,/id="v2-flaglist" open/);
  assert.match(html,/Full dated account notice/); assert.match(html,/Check the stale report/);
});
