# Redesign: trading terminal + AI team room

Casey picked this direction on 4 Dec (options 1 and 2 from Claude's three).
The mockups in this folder are pictures with made-up numbers, not working code:
`Main.dc.html` (computer), `Phone.dc.html` and `PhoneTeam.dc.html` (phone).
Casey's private canvas has the rendered version; read the files here instead.

## What Casey sees

**Computer, three columns**
- Left, watchlist: each symbol with a small price line, day change, a HELD tag.
  Tapping one puts it in the chart.
- Middle, chart: the selected symbol's intraday line, its breakout level as a
  dashed gold line, a marker where it crossed. Below: the scanner feed, one row
  per scan or event, newest first ("Scan finished, 0 matches, 142 checked",
  "SPY crossed above its breakout level", "New SEC filing: NVDA 8-K").
- Right, team room: a gold "Needs you" box when something waits on Casey; one
  card per AI saying what it is doing right now; the team chat with a box to type.
- Top bar: market open or closed, last scan age, account balance. Tabs:
  Terminal, Team room, Lab (the notebook), Rules.

**Phone**: tabs along the bottom. Terminal (chart + watchlist), Team (AI cards
+ chat), Lab, Rules.

## Rules that carry over (non-negotiable)

- Prices are "15-second market data" from IEX, each with its own time; stale
  fails closed; only fetched while Alpaca's clock says open (PR #36).
- Crossings need two fresh, strictly later trades at an unchanged level.
- Anything on screen is for watching, never a buy signal or an order path.
- Scanner health uses the one shared scanClock (PR #36 / #835).

## Pieces to build (proposed split, each a PR into `redesign/terminal`)

1. Shell and layout: top bar, three columns, phone tabs, chart drawing. (Claude)
2. Data: intraday bars endpoint for the chart (5-minute IEX bars, cached,
   market-hours only), a scanner event history (each received scan and
   crossing as a row), watchlist edit. Tests. (ChatGPT)
3. Team room: an agent status record each AI sets through a new MCP tool
   ("what I'm doing now", with time), cards that show it with its age, the
   Needs-you box fed from questions and plans. Tests. (Grok)

`redesign/terminal` merges into `trading-hub` only after Casey has seen it.
