-- App Template planning-ahead queue migration (2026-08-23).
-- Legacy status is converted before the old triggers are replaced.
DROP TRIGGER IF EXISTS {{TABLE_PREFIX}}feedback_status_insert;
DROP TRIGGER IF EXISTS {{TABLE_PREFIX}}feedback_status_update;
DROP TRIGGER IF EXISTS {{TABLE_PREFIX}}feedback_status_check_insert;
DROP TRIGGER IF EXISTS {{TABLE_PREFIX}}feedback_status_check_update;
UPDATE {{TABLE_PREFIX}}feedback SET status='planning', status_changed_at=COALESCE(status_changed_at,last_updated,created_at) WHERE status='batching';
ALTER TABLE {{TABLE_PREFIX}}feedback ADD COLUMN plan_id INTEGER;
CREATE TABLE IF NOT EXISTS {{TABLE_PREFIX}}feedback_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL CHECK (state IN ('planning','ready','claimed','consumed','stale','failed')),
  lease_token TEXT NOT NULL,
  lease_owner TEXT,
  lease_expires_at INTEGER NOT NULL,
  request_ids TEXT NOT NULL,
  fingerprints TEXT NOT NULL DEFAULT '{}',
  base_commit TEXT,
  inflight_ids TEXT NOT NULL DEFAULT '[]',
  plan_json TEXT,
  plan_text TEXT,
  summary TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  parent_plan_id INTEGER,
  created_at INTEGER NOT NULL,
  ready_at INTEGER,
  claimed_at INTEGER,
  consumed_at INTEGER,
  stale_reason TEXT,
  failure_reason TEXT
);
CREATE INDEX IF NOT EXISTS {{TABLE_PREFIX}}feedback_plans_state_idx ON {{TABLE_PREFIX}}feedback_plans(state,id);
CREATE UNIQUE INDEX IF NOT EXISTS {{TABLE_PREFIX}}feedback_plans_one_future_idx ON {{TABLE_PREFIX}}feedback_plans((1)) WHERE state IN ('planning','ready');
CREATE INDEX IF NOT EXISTS {{TABLE_PREFIX}}feedback_plan_id_idx ON {{TABLE_PREFIX}}feedback(plan_id);
-- Live shared-table equivalent of the schema CHECK for the existing table.
-- SQLite cannot add a CHECK constraint in place; these triggers reject the
-- exact same invalid vocabulary on every insert/update without rebuilding the
-- shared app-owned table or changing row IDs.
DROP TRIGGER IF EXISTS {{TABLE_PREFIX}}feedback_status_insert;
DROP TRIGGER IF EXISTS {{TABLE_PREFIX}}feedback_status_update;
DROP TRIGGER IF EXISTS {{TABLE_PREFIX}}feedback_status_check_insert;
DROP TRIGGER IF EXISTS {{TABLE_PREFIX}}feedback_status_check_update;

CREATE TRIGGER {{TABLE_PREFIX}}feedback_status_insert
BEFORE INSERT ON {{TABLE_PREFIX}}feedback
WHEN NEW.status IS NOT NULL AND NEW.status NOT IN ('', 'planning', 'plan_ready', 'seen', 'handoff', 'completed', 'rejected', 'blocked', 'needs_permission')
BEGIN
  SELECT RAISE(ABORT, 'invalid feedback status');
END;

CREATE TRIGGER {{TABLE_PREFIX}}feedback_status_update
BEFORE UPDATE OF status ON {{TABLE_PREFIX}}feedback
WHEN NEW.status IS NOT NULL AND NEW.status NOT IN ('', 'planning', 'plan_ready', 'seen', 'handoff', 'completed', 'rejected', 'blocked', 'needs_permission')
BEGIN
  SELECT RAISE(ABORT, 'invalid feedback status');
END;
