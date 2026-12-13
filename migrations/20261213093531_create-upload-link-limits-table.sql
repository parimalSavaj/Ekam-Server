-- Migration: create-upload-link-limits-table
-- Transactions are managed by the migration runner.

-- How many times each user asked for storage upload links in the current time window. One row per user,
-- so the table needs no cleanup. It lives in the database so a restart does not reset the count and
-- every server instance shares it.
-- user_id is the primary key: there is never more than one counter per user, and it indexes the foreign key.
CREATE TABLE IF NOT EXISTS upload_link_limits (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  window_started_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL CONSTRAINT upload_link_limits_request_count_check CHECK (request_count > 0)
);
