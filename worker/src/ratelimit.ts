/**
 * Sliding-window counter in D1 `rate_events`. Every call records an event, whether or
 * not the action is allowed, so abusers cannot probe the limit for free.
 * Returns true when the action is within the limit.
 */
export async function hit(db: D1Database, key: string, limit: number, windowSec: number): Promise<boolean> {
  const now = Date.now();
  const row = await db
    .prepare("SELECT COUNT(*) AS c FROM rate_events WHERE key = ? AND at > ?")
    .bind(key, now - windowSec * 1000)
    .first<{ c: number }>();
  await db.prepare("INSERT INTO rate_events (key, at) VALUES (?, ?)").bind(key, now).run();
  if (Math.random() < 0.02) {
    await db
      .prepare("DELETE FROM rate_events WHERE at < ?")
      .bind(now - 24 * 3600 * 1000)
      .run();
  }
  return (row?.c ?? 0) < limit;
}

export function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip") || "local";
}
