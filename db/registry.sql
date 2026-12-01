-- Fleet control plane for the shared `app-requests` database.
-- One row per app; written by scripts/bootstrap.sh at spin-up, read by the
-- (future) global watcher to route requests to the right repo + chat.
CREATE TABLE IF NOT EXISTS watch_registry (
  slug TEXT PRIMARY KEY,          -- ice-cream-boys, berto-box, ...
  display_name TEXT,
  table_prefix TEXT NOT NULL,     -- FULL slug with '-'->'_' + trailing '_' (ice_cream_boys_)
  feedback_table TEXT NOT NULL,   -- ice_cream_boys_feedback
  chat_id TEXT,                   -- Hatch side chat for that app's builds (set when wired)
  repo_path TEXT,                 -- ~/workspace/<slug>
  prompt_sha TEXT,                -- watcher prompt version fingerprint
  enabled INTEGER NOT NULL DEFAULT 1
);
