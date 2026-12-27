-- 若初服务状态与延迟看板 (status.ruochu.wiki) 数据库结构
CREATE TABLE IF NOT EXISTS monitors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'always',
  accepted_codes TEXT NOT NULL DEFAULT '200',
  timeout_ms INTEGER NOT NULL DEFAULT 8000,
  slow_ms INTEGER NOT NULL DEFAULT 1500,
  fail_threshold INTEGER NOT NULL DEFAULT 3,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 100,
  status TEXT NOT NULL DEFAULT 'unknown',
  consec_fails INTEGER NOT NULL DEFAULT 0,
  last_code INTEGER,
  last_latency_ms INTEGER,
  tls_days_left INTEGER,
  last_checked_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS heartbeats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  monitor_id INTEGER NOT NULL,
  checked_at INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  state TEXT NOT NULL,
  status_code INTEGER,
  latency_ms INTEGER,
  tls_days_left INTEGER,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_heartbeats_monitor_time
  ON heartbeats (monitor_id, checked_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS daily_stats (
  monitor_id INTEGER NOT NULL,
  day_key TEXT NOT NULL,
  total_checks INTEGER NOT NULL DEFAULT 0,
  ok_checks INTEGER NOT NULL DEFAULT 0,
  latency_sum_ms INTEGER NOT NULL DEFAULT 0,
  latency_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (monitor_id, day_key)
);

CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  monitor_id INTEGER NOT NULL,
  monitor_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  started_at INTEGER NOT NULL,
  resolved_at INTEGER,
  duration_sec INTEGER,
  summary TEXT NOT NULL,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_incidents_started
  ON incidents (started_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip_key TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
