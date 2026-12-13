// The Research tab ran to about 33 phone screens, so each block folds under its
// heading (foldResearch in public/app.js). These checks keep the folding wired in
// and make sure every link that opens a fold names a heading that exists.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');

test('the research tab is folded every time it renders', () => {
  assert.match(source, /view\.innerHTML = [^\n]*RENDER\[tab\]\(\);\s*\n\s*if \(tab === "research"\) \{ foldResearch\(\);/);
  assert.match(css, /details\.fold > summary/);
});

test('the lab summary starts open and every fold link names a real heading', () => {
  const defaults = JSON.parse(source.match(/RESEARCH_OPEN_DEFAULT = (\[[^\]]*\])/)[1]);
  const links = [...source.matchAll(/data-open-fold="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(links.length > 0);
  for (const title of [...defaults, ...links]) {
    assert.ok(source.includes(`<h2>${title}</h2>`), `no section is headed "${title}"`);
  }
});
