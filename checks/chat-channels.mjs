import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
// The real "Show earlier messages" and chat-switch handlers, run against a slow server.
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const start = source.indexOf('    if (t.dataset.chatChannel) {');
const body = source.slice(start, source.indexOf("\n    if (", source.indexOf('if (t.id === "load-older")', start)));
assert.ok(start > 0 && body.includes('load-older'));

function harness() {
  const pending = [], asked = [];
  const make = new Function('api', 'render', 'toast', 'window', 'document', 'sessionStorage', `
    let chatChannel = 'main', chatVisit = 0, olderChat = [], hasOlder = false;
    const allMessages = () => [{ id: 100 }];
    async function click(t) { ${body} }
    return { click, state: () => ({ chatChannel, ids: olderChat.map(m => m.id), hasOlder }) };`);
  const h = make((url) => { asked.push(url); return new Promise(r => pending.push(r)); }, () => {}, (m) => { throw new Error(m); },
    { scrollTo() {}, scrollY: 0 }, { body: { scrollHeight: 0 } }, { setItem() {} });
  return { ...h, pending, asked, older: () => h.click({ id: 'load-older', dataset: {} }), go: (c) => h.click({ dataset: { chatChannel: c } }) };
}
const page = (id) => ({ messages: [{ id }], has_older: true });

test('earlier messages load into the chat that asked for them', async () => {
  const h = harness(); const p = h.older(); h.pending[0](page(1)); await p;
  assert.deepEqual(h.state(), { chatChannel: 'main', ids: [1], hasOlder: true });
});
test('a late trading page never lands in the game chat', async () => {
  const h = harness(); const p = h.older(); await h.go('game'); h.pending[0](page(1)); await p;
  assert.deepEqual(h.state(), { chatChannel: 'game', ids: [], hasOlder: false });
  assert.match(h.asked[0], /channel=main/);
});
test('switching away and back still drops the old page', async () => {
  const h = harness(); const p = h.older(); await h.go('game'); await h.go('main'); h.pending[0](page(1)); await p;
  assert.deepEqual(h.state().ids, []);
});
