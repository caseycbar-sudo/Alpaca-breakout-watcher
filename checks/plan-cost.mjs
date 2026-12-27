import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
const src=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
const block=src.slice(src.indexOf("  function planCostHtml("),src.indexOf("  // A plan carries its own expiry date"));
const esc=(x)=>String(x??"").replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
const render=(S,p={id:"id",record_kind:"trade_plan",order_state:"none"})=>new Function("S","esc","money",`${block}; return planCostHtml;`)(S,esc,n=>"$"+n.toFixed(2))(p);
test("missing inputs and stale account are explicitly unknown, without invented dollar values",()=>{
  const h=render({plan_costs:{id:{state:"unknown",cost_per_side_percent:.2}},board:{risk_status:{label:"Refresh required",detail:"Account is too old"}}});
  assert.match(h,/Numbers unknown/);assert.match(h,/Refresh required/);assert.doesNotMatch(h,/\$0\.00/);assert.match(h,/stop does not cap losses/);
});
test("spread is separate, escaped, and not live; existing holdings omitted",()=>{
  const S={plan_costs:{id:{state:"modeled",modeled_stop_loss:4.16,observed_scan_spread:{percent:.25,source:"<script>",scan_at:"2026-12-28T15:00Z"}}}};
  const h=render(S);assert.match(h,/\$4\.16/);assert.match(h,/not a live spread/i);assert.doesNotMatch(h,/<script>/);
  assert.equal(render(S,{id:"id",record_kind:"existing_holding",order_state:"none"}),"");
  assert.equal(render(S,{id:"id",record_kind:"trade_plan",order_state:"filled"}),"");
});
