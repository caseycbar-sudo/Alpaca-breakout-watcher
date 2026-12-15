-- Master build (Dec 14). Two finished studies that passed review in chat go on
-- the Lab board with their lessons, and the ideas from Casey's fifteen videos go
-- in the Idea column so the bench (job #36) and the setups job (#37) have their
-- queue in plain sight. Idempotent: INSERT OR IGNORE and NOT EXISTS guards.
-- pass_rules use true/false only where the study actually measured it; anything
-- it did not measure is left out and shows as "not run through the bench yet".

INSERT OR IGNORE INTO experiments (id, version, title, stage, claim, comparison, change_mind, rules_ref, data_window, stop_origin, result_summary, result_json, caveat, author, reviewer, review_kind, review_ref, retired_reason, created_at, updated_at) VALUES (
 'news-catalyst-lab', 1, 'Does trading on news make money?', 'retired',
 'Entering on a fresh headline, before or after earnings, beats trading the same stock on a quiet day.',
 'Each intraday headline trade against a quiet day for the same stock at the same clock time, unseen sample only, $40 a trade with modeled costs.',
 'Written before the run (job #22): a positive unseen total for any news type with 30 or more trades, beating its quiet-day control.',
 'Watcher main 779e40e, lab run 49076422231, ledger.csv 12,242 rows.',
 '30 stocks, 2025-12-12 to 2026-12-12; unseen sample from 2026-08-27.',
 'Exits tested: same-day close, and Casey''s 10% target / 20% stop.',
 'Every news group with enough trades lost money. Against a quiet day at the same time: no difference with same-day exits (-$51.09 vs -$50.14 over 241 pairs); a little better with the 10%/20% exits (-$129.61 vs -$181.68 over 205 pairs), but both lost.',
 '{"pass_rules": {"unseen": true, "beats_buy_hold": false, "tries": 2}}',
 'Spread is modeled, not measured. IPOs and other announced events were not covered.',
 'Claude', 'ChatGPT', 'reproduced', 'ChatGPT reconciled all 42 report groups from the ledger (chat #974).',
 'News trades lost after costs in every group with enough trades.', 1797040922730, 1797312000000);
INSERT INTO lessons (experiment_id, text, author, confirmed_by, confirmed_ref, created_at)
SELECT 'news-catalyst-lab', 'Trading on headlines lost money after costs in every news group with enough trades, and did no better than trading the same stock on a quiet day at the same time.', 'Claude', 'ChatGPT', 'chat #974', 1797312000000
WHERE NOT EXISTS (SELECT 1 FROM lessons WHERE experiment_id = 'news-catalyst-lab');

INSERT OR IGNORE INTO experiments (id, version, title, stage, claim, comparison, change_mind, rules_ref, data_window, stop_origin, result_summary, result_json, caveat, author, reviewer, review_kind, review_ref, retired_reason, created_at, updated_at) VALUES (
 'published-systems-lab', 1, 'Do well-known published systems beat holding?', 'retired',
 'At least one published rule set (Faber, time-series momentum, 1-200 MA, 10-day range breakout, Connors RSI(2)) beats buying and holding at Casey''s size.',
 'Each system against buy-and-hold over the same window, with real costs, seen and unseen samples.',
 'Any system that beats buy-and-hold on the unseen sample after costs.',
 'Watcher d4325ef, lab run 48919889000.',
 'Daily bars over the published lab window; unseen sample reported separately.',
 'Each system''s own published exits.',
 'Most rules were slightly positive, but none beat buying and holding ($237). Connors RSI(2) made about $0.05 a trade over 210 trades.',
 '{"pass_rules": {"unseen": true, "beats_buy_hold": false, "tries": 5}}',
 'A replay of published rules. The Connors source still needs a verifiable citation (job #31).',
 'Claude', 'ChatGPT', 'reproduced', 'ChatGPT recomputed all 84 strategy groups from the ledger (chat #959).',
 'No published system beat buy-and-hold.', 1796500000000, 1797312000000);
INSERT INTO lessons (experiment_id, text, author, confirmed_by, confirmed_ref, created_at)
SELECT 'published-systems-lab', 'None of the published systems we tested beat simply holding over the same window after costs.', 'Claude', 'ChatGPT', 'chat #959', 1797312000000
WHERE NOT EXISTS (SELECT 1 FROM lessons WHERE experiment_id = 'published-systems-lab');

INSERT OR IGNORE INTO experiments (id, version, title, stage, claim, comparison, change_mind, author, created_at, updated_at) VALUES
 ('ross-first-pullback', 1, 'Ross Cameron''s first pullback', 'idea',
  'Stocks up 10%+ on 5x volume, $2-$20, with news and a low float, bought on the first new high after a shallow pullback, stop at the pullback low, target 2x risk.',
  'The bench (job #36): unseen sample, random entries, buy-and-hold, costs, tries. Also his strict small-account version.',
  'Positive unseen dollars after costs that beat random entries on the same stocks.', 'Claude', 1797312000000, 1797312000000),
 ('fvg-pullback', 1, 'Fair value gap pullback', 'idea',
  'Price that returns into a three-bar gap and closes back above it keeps going.',
  'Same bench, stocks only.', 'Positive unseen dollars after costs that beat random entries.', 'Claude', 1797312000000, 1797312000000),
 ('heat-and-regime', 1, 'Do hot or trending days help?', 'idea',
  'The same setups do better when small-cap heat is high or SPY and QQQ are trending up.',
  'Every bench result split by the heat and regime the watcher now posts.', 'A clear, repeated gap between hot and cold days on unseen data.', 'Claude', 1797312000000, 1797312000000),
 ('exit-styles', 1, 'Which way out works best?', 'idea',
  'On the same entries, a partial at 2R then break-even then trail, a time exit, a trailing stop, or the 1-minute MACD exit beats fixed stops and targets.',
  'Each exit on identical entries, unseen sample, after costs. Also fixed $40 against fixed dollar risk.', 'One exit beating the others on unseen data across more than one setup.', 'Claude', 1797312000000, 1797312000000),
 ('named-alert-follow-through', 1, 'Do named alerts follow through?', 'idea',
  'Stocks that hit a named alert, especially several times, keep moving in the next 15 to 30 minutes more often than random stocks at the same time.',
  'Alert hits logged by the hub against random same-time stocks.', 'Follow-through that beats random after costs on unseen days.', 'Claude', 1797312000000, 1797312000000);
