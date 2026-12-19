-- Migration: count-upload-link-requests-in-last-minute
-- Transactions are managed by the migration runner.

-- The upload link limit counted requests in fixed windows that started again from zero, so a user could send
-- almost twice the limit around the moment a window ended. Each row now keeps the times of the user's recent
-- requests, and a request is allowed when fewer than the limit fall in the last 60 seconds.
-- Still one row per user. Only allowed requests are saved and old times are removed when a new one is added,
-- so the list never holds more times than the limit and the table needs no cleanup job.
-- Existing counts are dropped: the worst case is that a user gets a fresh minute once.
ALTER TABLE upload_link_limits
  DROP COLUMN window_started_at,
  DROP COLUMN request_count,
  ADD COLUMN request_times TIMESTAMPTZ[] NOT NULL DEFAULT '{}';
