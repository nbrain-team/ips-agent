-- 052 — Per-user data-source permissions, managed by admins in User management.
--
-- No row for a user = every data source (the behavior before this migration),
-- so existing accounts keep working until an admin restricts them.
-- A row = ONLY the listed source keys (see agentic/services/dataAccess.js).
-- Admins (users.role = 'admin') always see every source regardless of this table.

CREATE TABLE IF NOT EXISTS user_data_access (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sources TEXT[] NOT NULL DEFAULT '{}',
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_admin_audit (
  id SERIAL PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  target_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_admin_audit_target ON user_admin_audit (target_user_id, created_at DESC);
