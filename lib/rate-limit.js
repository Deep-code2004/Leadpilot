const db = require('./db');
const U = require('./util');

async function limited(key, max, windowMs) {
  if (!db.isPostgres) return U.limited(key, max, windowMs);
  const now = new Date();
  const windowStartedAt = U.toDb(now);
  const cutoff = U.toDb(new Date(now.getTime() - windowMs));
  const result = await db.prepare(`INSERT INTO rate_limits(key,window_started_at,hits) VALUES(?,?,1)
    ON CONFLICT(key) DO UPDATE SET
    hits=CASE WHEN rate_limits.window_started_at<=? THEN 1 ELSE rate_limits.hits+1 END,
    window_started_at=CASE WHEN rate_limits.window_started_at<=? THEN excluded.window_started_at ELSE rate_limits.window_started_at END
    RETURNING hits`).get(U.sha256(key), windowStartedAt, cutoff, cutoff);
  return Number(result.hits) > max;
}

module.exports = { limited };
