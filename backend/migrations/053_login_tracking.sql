-- 053 — Login tracking and Microsoft identity matching.
-- last_login_* on users for the admin list; user_login_events keeps history.
-- One local account per Entra object id.

ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_method TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_ms_object_id ON users (ms_object_id) WHERE ms_object_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_login_events (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('password', 'microsoft')),
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_login_events_user ON user_login_events (user_id, created_at DESC);
