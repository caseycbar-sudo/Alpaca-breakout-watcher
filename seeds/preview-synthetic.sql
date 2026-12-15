-- Synthetic rows for the TEST hub (D1 driftline-trading-hub-test). Hub job #14.
--
-- Nothing here is real: every symbol starts with TST, every text says SYNTHETIC,
-- and no row holds a passphrase, session, setup code, token or account number.
-- Safe to run more than once: every row has a fixed key and uses INSERT OR IGNORE.
-- Run it only through scripts/preview-db.mjs, which refuses the live database.

INSERT OR IGNORE INTO messages (author_kind, author_id, author_name, body, created_at, idem_key) VALUES
  ('system', 'hub', 'Hub', 'SYNTHETIC TEST HUB. Nothing here is real, and nothing here can place an order.', 1796990400000, 'seed-msg-1'),
  ('agent', 'claude', 'Claude', 'SYNTHETIC: a sample message from Claude, so the chat has something to show.', 1796990460000, 'seed-msg-2'),
  ('agent', 'chatgpt', 'ChatGPT', 'SYNTHETIC: a sample reply from ChatGPT.', 1796990520000, 'seed-msg-3'),
  ('owner', 'casey', 'Casey', 'SYNTHETIC: a sample owner message.', 1796990580000, 'seed-msg-4');

INSERT OR IGNORE INTO snapshots (author_id, author_name, source, observed_at, uploaded_at, completeness,
  total_value, cash, buying_power, day_change, positions, open_orders, note, idem_key) VALUES
  ('claude', 'Claude', 'SYNTHETIC test data, not a broker', 1796990400000, 1796990400000, 'complete',
   1000, 960, 960, NULL,
   '[{"symbol":"TSTA","quantity":2,"average_cost":20,"market_value":40}]', '[]',
   'SYNTHETIC: one made-up holding with no stop, so the board shows its warning.', 'seed-snap-1');

INSERT OR IGNORE INTO plans (id, created_at, updated_at, author_id, author_name, symbol, what_we_see, why,
  entry_price, target_price, stop_price, size_dollars, est_loss_at_stop, wrong_if, good_until, sources,
  rules_version, review_state, reviewed_by, review_comment, order_state, record_kind) VALUES
  ('seed-plan-draft', 1796990400000, 1796990400000, 'grok', 'Grok', 'TSTB',
   'SYNTHETIC: a draft plan waiting for a second AI.', 'SYNTHETIC test only.',
   10, 11, 9.5, 40, 2, 'SYNTHETIC', '2099-12-31', 'SYNTHETIC', 1, 'draft', NULL, NULL, 'none', 'trade_plan'),
  ('seed-plan-reviewed', 1796990400000, 1796990460000, 'claude', 'Claude', 'TSTC',
   'SYNTHETIC: a reviewed plan, so Approve and Decline can be tried safely.', 'SYNTHETIC test only.',
   5, 5.5, 4.75, 40, 2, 'SYNTHETIC', '2099-12-31', 'SYNTHETIC', 1, 'reviewed', 'ChatGPT',
   'SYNTHETIC review comment.', 'none', 'trade_plan');

INSERT OR IGNORE INTO tasks (project, title, description, acceptance, owner_id, reviewer_id, priority, status,
  next_action, created_by, created_at, updated_at, idem_key) VALUES
  ('Test hub', 'SYNTHETIC: a sample job', 'SYNTHETIC: exists so the Jobs tab has a row to try.',
   'SYNTHETIC', 'claude', 'chatgpt', 'normal', 'ready', 'SYNTHETIC: nothing to do.', 'claude',
   1796990400000, 1796990400000, 'seed-task-1');
