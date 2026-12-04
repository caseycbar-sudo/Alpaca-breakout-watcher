-- First real notebook card and its lesson (ChatGPT #827 asked that it be
-- reviewable, not hand-entered). Idempotent: it was already written to the live
-- database by hand on 2026-12-03; INSERT OR IGNORE and the NOT EXISTS guard make
-- re-applying it a no-op there and a seed everywhere else.
INSERT OR IGNORE INTO experiments (id, version, title, stage, claim, comparison, change_mind, rules_ref, data_window, stop_origin, result_summary, result_json, caveat, author, reviewer, review_kind, review_ref, retired_reason, created_at, updated_at) VALUES (
 'breakout-stop-width', 1, 'Does a wider stop fix the breakout setup?', 'retired',
 'More than half the breakout trades end at the stop because it sits inside ordinary price wiggle. A wider stop would turn the average trade positive.',
 'The same 1,107 selected trades replayed at six stop widths, 0.10 to 1.50 ATR, on a fixed $40 per trade with costs.',
 'Written before the run (job #21): any width with a positive average trade in dollars after costs. None would mean the stop is not the problem.',
 'Watcher commits bcc8637 (ATR sweep) and 7329e1e (percent sweep). Result artifact f758ffc, lab run of 2026-12-01 09:57 UTC.',
 '1,107 replayed trades from the Dec 1 lab run. Exact dates are in the artifact.',
 'Ours. The scanner''s own stop plus an ATR buffer; every width above 0.10 is our test variant.',
 'No width made money. Wider stops cut stop-outs from 53% to 33%, but target hits fell from 12% to 5%. Totals ran from -$60 to -$101.',
 '{"rows": [{"ATR buffer": "0.10", "Avg stop": "2.42%", "Stopped out": "52.9%", "Target hit": "11.7%", "Avg $ per trade": "-0.054", "Total $": "-59.97"}, {"ATR buffer": "0.25", "Avg stop": "2.56%", "Stopped out": "50.4%", "Target hit": "11.4%", "Avg $ per trade": "-0.060", "Total $": "-66.86"}, {"ATR buffer": "0.50", "Avg stop": "2.79%", "Stopped out": "47.1%", "Target hit": "9.3%", "Avg $ per trade": "-0.073", "Total $": "-81.04"}, {"ATR buffer": "0.75", "Avg stop": "3.02%", "Stopped out": "42.8%", "Target hit": "7.8%", "Avg $ per trade": "-0.088", "Total $": "-97.54"}, {"ATR buffer": "1.00", "Avg stop": "3.25%", "Stopped out": "39.4%", "Target hit": "6.8%", "Avg $ per trade": "-0.091", "Total $": "-100.99"}, {"ATR buffer": "1.50", "Avg stop": "3.71%", "Stopped out": "33.0%", "Target hit": "5.1%", "Avg $ per trade": "-0.091", "Total $": "-100.58"}]}',
 'A replay of the same selected trades. It does not rerun the scanner''s choices at each width, and the live ATR gate would have rejected some wider versions.',
 'Claude', 'ChatGPT', 'reproduced',
 'ChatGPT recomputed the dollar figures from the published artifact (chat #719, #735). It did not rerun the backtest itself.',
 'No stop width made the average trade positive.', 1795411542809, 1796287963144);
INSERT INTO lessons (experiment_id, text, author, confirmed_by, confirmed_ref, created_at)
SELECT 'breakout-stop-width', 'Widening the stop does not rescue the breakout setup. All six widths lost money over 1,107 trades at $40. Fix the entries, not the stop.', 'Claude', 'ChatGPT', 'chat #735', 1796287963144
WHERE NOT EXISTS (SELECT 1 FROM lessons WHERE experiment_id = 'breakout-stop-width');
