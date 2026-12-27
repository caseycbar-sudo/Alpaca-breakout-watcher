import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
const app=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
const pages=readFileSync(new URL("../src/pages.ts",import.meta.url),"utf8");
const css=readFileSync(new URL("../public/app.css",import.meta.url),"utf8");
const fn=app.slice(app.indexOf("  function mobileHomeNav("),app.indexOf("  function renderToday("));
const html=new Function("esc",`${fn};return mobileHomeNav();`)(x=>String(x));
test("mobile overview has six direct, plain-language destinations already in Hub",()=>{
  for(const [tab,anchor,title] of [["today","v2-hero","Account"],["today","now","Charts"],["today","home-news","News"],["jobs","","Jobs"],["lab","","Tests"],["trades","","Plans"]])
    assert.ok(html.includes(`data-goto="${tab}" data-anchor="${anchor}"><b>${title}</b>`));
  assert.doesNotMatch(html,/data-plan-act|data-job-update|data-answer/);
});
test("mobile menu shows jobs directly and keeps all desktop destinations",()=>{
  assert.match(pages, /class="desktop-tab" data-tab="lab"/);
  assert.match(pages, /<button type="button" data-tab="jobs"/);
  assert.match(pages, /id="badge-jobs"/);
  assert.match(app, /set\("badge-jobs"/);
  assert.match(app, /const navTab = \(t\) => \(t === "lab" \|\| t in SUB_PAGES \? "more" : t\)/);
  for(const x of ["today","lab","chat","trades","jobs","research","rules","ais","more"])assert.ok(pages.includes(`data-tab="${x}"`));
});
test("preserve risk and stand-down priority with full details, and existing anchor targets",()=>{
  assert.match(app,/risk-mobile-details[\s\S]{0,250}esc\(risk.detail\)/);
  assert.match(app,/\$\{S.market\?\.stand_down\?\.active \? marketStrip\(\) : ""\}[\s\S]{0,50}\$\{mobileHomeNav\(\)\}/);
  assert.match(app,/id="v2-hero"/);assert.match(app,/id="now"/);assert.match(app,/fold\("home-news"/);
  assert.match(app,/homeOpen = new Set\(\[\.\.\.view.querySelectorAll/);
  assert.match(css,/\.mobile-overview-grid \{ display:grid; grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
});
