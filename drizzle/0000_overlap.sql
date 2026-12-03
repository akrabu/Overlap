CREATE TABLE IF NOT EXISTS polls (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  secret_hash TEXT NOT NULL,
  config TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  cutoff INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  target INTEGER,
  responses INTEGER NOT NULL DEFAULT 0,
  closed INTEGER NOT NULL DEFAULT 0,
  winner TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS polls_expiry ON polls(expires);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ballots (
  poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  voter TEXT NOT NULL,
  name TEXT NOT NULL,
  choices TEXT NOT NULL,
  reviewed TEXT NOT NULL,
  PRIMARY KEY (poll_id, voter)
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS count_ballot AFTER INSERT ON ballots BEGIN
  UPDATE polls SET responses = responses + 1,
    closed = CASE WHEN target IS NOT NULL AND responses + 1 >= target THEN 1 ELSE closed END
  WHERE id = NEW.poll_id;
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS request_limits (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  reset INTEGER NOT NULL
);
