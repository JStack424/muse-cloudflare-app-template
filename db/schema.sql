-- Minimal Cloudflare feedback schema. Store request text verbatim; metadata is
-- stamped server-side from authenticated key identity.
-- summary: one-line changelog summary per row, set when addressed (template standard #changelog).
--
-- {{TABLE_PREFIX}} is rendered by scripts/bootstrap.sh: the clone's FULL slug
-- with '-' -> '_' plus a trailing underscore, e.g. my_app_. NEVER render
-- acronyms (no ma_) — the owner's call 2026-08-15.
CREATE TABLE IF NOT EXISTS {{TABLE_PREFIX}}feedback_rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS {{TABLE_PREFIX}}idx_feedback_rate_limits_expiry ON {{TABLE_PREFIX}}feedback_rate_limits(expires_at);

CREATE TABLE IF NOT EXISTS {{TABLE_PREFIX}}feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT CHECK (status IS NULL OR status IN ('', 'planning', 'plan_ready', 'seen', 'handoff', 'needs_permission', 'blocked', 'completed', 'rejected')),
  last_updated INTEGER,
  status_changed_at INTEGER,
  who TEXT,
  blocked_reason TEXT,
  summary TEXT,
  progress TEXT,
  plan_id INTEGER
);
CREATE INDEX IF NOT EXISTS {{TABLE_PREFIX}}feedback_queue_idx ON {{TABLE_PREFIX}}feedback(status, id);
CREATE INDEX IF NOT EXISTS {{TABLE_PREFIX}}feedback_canceled_idx ON {{TABLE_PREFIX}}feedback(id) WHERE summary='__feedback_canceled__';

-- Durable, app-isolated implementation plans. Planning leases expire after ten
-- minutes, while published ready plans remain until consumed or invalidated.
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

-- Safe equivalent for shared tables that predate inline CHECK constraints.
CREATE TRIGGER IF NOT EXISTS {{TABLE_PREFIX}}feedback_status_insert
BEFORE INSERT ON {{TABLE_PREFIX}}feedback
WHEN NEW.status IS NOT NULL AND NEW.status NOT IN ('', 'planning', 'plan_ready', 'seen', 'handoff', 'needs_permission', 'blocked', 'completed', 'rejected')
BEGIN SELECT RAISE(ABORT, 'invalid feedback status'); END;
CREATE TRIGGER IF NOT EXISTS {{TABLE_PREFIX}}feedback_status_update
BEFORE UPDATE OF status ON {{TABLE_PREFIX}}feedback
WHEN NEW.status IS NOT NULL AND NEW.status NOT IN ('', 'planning', 'plan_ready', 'seen', 'handoff', 'needs_permission', 'blocked', 'completed', 'rejected')
BEGIN SELECT RAISE(ABORT, 'invalid feedback status'); END;
CREATE TRIGGER IF NOT EXISTS {{TABLE_PREFIX}}feedback_status_changed_insert
AFTER INSERT ON {{TABLE_PREFIX}}feedback
WHEN NEW.status_changed_at IS NULL
BEGIN UPDATE {{TABLE_PREFIX}}feedback SET status_changed_at = COALESCE(NEW.created_at, NEW.last_updated, CAST(unixepoch('subsec') * 1000 AS INTEGER)) WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS {{TABLE_PREFIX}}feedback_status_changed_update
AFTER UPDATE OF status ON {{TABLE_PREFIX}}feedback
WHEN COALESCE(OLD.status, '') != COALESCE(NEW.status, '')
BEGIN UPDATE {{TABLE_PREFIX}}feedback SET status_changed_at = COALESCE(NEW.last_updated, CAST(unixepoch('subsec') * 1000 AS INTEGER)) WHERE id = NEW.id; END;
