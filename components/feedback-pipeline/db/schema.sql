-- Minimal Cloudflare feedback schema. Store request text verbatim; metadata is
-- stamped server-side from authenticated key identity.
-- summary: one-line changelog summary per row, set when addressed (template standard #changelog).
--
-- {{TABLE_PREFIX}} is rendered by scripts/bootstrap.sh: the clone's FULL slug
-- with '-' -> '_' plus a trailing underscore, e.g. ice_cream_boys_. In the
-- per-app-database world (template's own DB until its migration) it renders
-- as empty. NEVER render acronyms (no icb_) — the owner's call 2026-08-15.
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
  status TEXT CHECK (status IS NULL OR status IN ('', 'batching', 'seen', 'needs_permission', 'blocked', 'completed', 'rejected')),
  last_updated INTEGER,
  who TEXT,
  blocked_reason TEXT,
  summary TEXT,
  progress TEXT
);

-- LAUNCHER-ONLY-START
-- New-app launcher: requests to spin up a fresh app from this starter template.
CREATE TABLE IF NOT EXISTS {{TABLE_PREFIX}}new_app_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  app_title TEXT,
  created_at INTEGER NOT NULL,
  status TEXT CHECK (status IS NULL OR status IN ('', 'batching', 'seen', 'needs_permission', 'blocked', 'completed', 'rejected')),
  last_updated INTEGER,
  who TEXT,
  blocked_reason TEXT,
  progress TEXT
);
-- LAUNCHER-ONLY-END

-- Safe equivalent for shared tables that predate inline CHECK constraints.
CREATE TRIGGER IF NOT EXISTS {{TABLE_PREFIX}}feedback_status_insert
BEFORE INSERT ON {{TABLE_PREFIX}}feedback
WHEN NEW.status IS NOT NULL AND NEW.status NOT IN ('', 'batching', 'seen', 'needs_permission', 'blocked', 'completed', 'rejected')
BEGIN SELECT RAISE(ABORT, 'invalid feedback status'); END;
CREATE TRIGGER IF NOT EXISTS {{TABLE_PREFIX}}feedback_status_update
BEFORE UPDATE OF status ON {{TABLE_PREFIX}}feedback
WHEN NEW.status IS NOT NULL AND NEW.status NOT IN ('', 'batching', 'seen', 'needs_permission', 'blocked', 'completed', 'rejected')
BEGIN SELECT RAISE(ABORT, 'invalid feedback status'); END;
-- LAUNCHER-ONLY-START
CREATE TRIGGER IF NOT EXISTS {{TABLE_PREFIX}}new_app_status_insert
BEFORE INSERT ON {{TABLE_PREFIX}}new_app_requests
WHEN NEW.status IS NOT NULL AND NEW.status NOT IN ('', 'batching', 'seen', 'needs_permission', 'blocked', 'completed', 'rejected')
BEGIN SELECT RAISE(ABORT, 'invalid new-app status'); END;
CREATE TRIGGER IF NOT EXISTS {{TABLE_PREFIX}}new_app_status_update
BEFORE UPDATE OF status ON {{TABLE_PREFIX}}new_app_requests
WHEN NEW.status IS NOT NULL AND NEW.status NOT IN ('', 'batching', 'seen', 'needs_permission', 'blocked', 'completed', 'rejected')
BEGIN SELECT RAISE(ABORT, 'invalid new-app status'); END;
-- LAUNCHER-ONLY-END
