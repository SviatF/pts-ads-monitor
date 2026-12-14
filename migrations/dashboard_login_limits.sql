CREATE TABLE IF NOT EXISTS dashboard_login_limits (client_key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, attempts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS dashboard_login_limits_window ON dashboard_login_limits(window_start);
