-- Refresh token rotation (SRS 8.3). Each refresh replaces the session's token with a new session.
-- A replaced token that comes back later than a parallel refresh could explain means it was copied,
-- and every session of the account ends. Tokens revoked by signing out are only refused, so a stale
-- tab can't end the sessions someone opened afterwards.

ALTER TABLE "user_sessions" ADD COLUMN "replaced_at" timestamptz;
ALTER TABLE "staff_sessions" ADD COLUMN "replaced_at" timestamptz;
ALTER TABLE "admin_sessions" ADD COLUMN "replaced_at" timestamptz;

COMMENT ON COLUMN "user_sessions"."replaced_at" IS 'When a refresh replaced this session (refresh token reuse detection).';
COMMENT ON COLUMN "staff_sessions"."replaced_at" IS 'When a refresh replaced this session (refresh token reuse detection).';
COMMENT ON COLUMN "admin_sessions"."replaced_at" IS 'When a refresh replaced this session (refresh token reuse detection).';
