// Generate a static, synthetic review copy; no Hub or broker requests can leave it.
// Usage: node scripts/preview-workspace.mjs /absolute/output/directory
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
const destination = process.argv[2];
if (!destination) throw new Error('Pass an output directory outside the source checkout.');
const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const shell = read('src/pages.ts').match(/`(<div id="app"[\s\S]*?)`/)[1];
const state = JSON.parse(read('checks/fixtures/workspace-state.json'));
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>TEST · Driftline workspace facelift</title><link rel="stylesheet" href="app.css"></head><body><p style="padding:10px;text-align:center;background:#643c16;color:white">SYNTHETIC DESIGN PREVIEW · no account connection</p>${shell}<script>const fixture=${JSON.stringify(state)};const ticks={state:"ok",feed:"iex",label:"15-second market data",fetched_at:new Date().toISOString(),session_open_by_clock:true,tiles:[{symbol:"SPY",price:736.48,trade_at:new Date(Date.now()-9000).toISOString(),quote_at:new Date(Date.now()-4000).toISOString(),day_change_pct:0.49,volume_vs_yesterday:0.82,breakout_level:734.1,side:"above",stale:false},{symbol:"QQQ",price:662.59,trade_at:new Date(Date.now()-6000).toISOString(),quote_at:new Date(Date.now()-3000).toISOString(),day_change_pct:-0.31,volume_vs_yesterday:1.4,breakout_level:665.2,side:"below",stale:false},{symbol:"IWM",price:null,trade_at:new Date(Date.now()-900000).toISOString(),quote_at:null,stale:true}]};window.fetch=async(path,opts)=>{if(opts?.method==="POST")throw new Error("This synthetic preview cannot save changes");if(path==="/api/ticks")return {ok:true,status:200,json:async()=>ticks};if(String(path).startsWith("/api/bars")){const sym=new URL(path,"https://x").searchParams.get("symbol");const base=sym==="QQQ"?660:733.2;const start=Date.now()-60*60*1000;const bars=Array.from({length:12},(_,i)=>{const c=base+Math.sin(i/2)*0.8+i*0.25;return {t:new Date(start+i*300000).toISOString(),o:c-.2,h:c+.3,l:c-.4,c,v:1000+i*50};});return {ok:true,status:200,json:async()=>({state:"ok",feed:"iex",synthetic:true,bars})};}if(path!=="/api/state")throw new Error("This synthetic preview cannot save changes");return {ok:true,status:200,json:async()=>fixture};};sessionStorage.setItem("tab","today");</script><script src="app.js"></script></body></html>`;
const out = resolve(destination);
mkdirSync(join(out,"vendor"), {recursive:true});
writeFileSync(join(out,"vendor/lightweight-charts.js"),read("public/vendor/lightweight-charts.js"));
writeFileSync(join(out,'index.html'), html.replace('<script src="app.js">', '<script src="vendor/lightweight-charts.js"></script><script src="research-desk.js"></script><script src="app.js">'));
writeFileSync(join(out,'research-desk.js'), read('public/research-desk.js'));
writeFileSync(join(out,'app.js'), read('public/app.js'));
writeFileSync(join(out,'app.css'), read('public/app.css'));
writeFileSync(join(out,'mobile.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Phone preview · Driftline</title></head><body style="margin:0;background:#080f1b;display:grid;place-items:center"><iframe title="390px phone preview" src="./index.html" style="width:390px;height:844px;border:1px solid #4e6577"></iframe></body></html>');
console.log(`Synthetic preview generated in ${out}`);
