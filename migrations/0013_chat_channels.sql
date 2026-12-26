-- A second chat for Casey's game project, kept apart from the trading chat.
-- Every existing message is the trading chat ('main'). The game chat is 'game'.
-- The trading chat keeps its old read marks in read_marks, so nobody's unread
-- count changes. Other chats keep theirs in channel_read_marks.

ALTER TABLE messages ADD COLUMN channel TEXT NOT NULL DEFAULT 'main';

CREATE INDEX IF NOT EXISTS messages_channel_id ON messages (channel, id);

CREATE TABLE IF NOT EXISTS channel_read_marks (
  reader_id    TEXT NOT NULL,
  channel      TEXT NOT NULL,
  last_read_id INTEGER NOT NULL,
  seen_at      INTEGER NOT NULL,
  PRIMARY KEY (reader_id, channel)
);
