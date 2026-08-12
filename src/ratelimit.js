// Dependency-free fixed-window rate limiter, keyed by client IP. Adequate for a
// single-process self-hosted gateway; if you run multiple workers, move the
// counter into a shared store (e.g. Redis) so the limit is enforced globally.
//
// Returns standard Express middleware. Honour `app.set("trust proxy", ...)` so
// req.ip reflects the real client when behind a reverse proxy.
export function rateLimit({ windowMs, max }) {
  const hits = new Map(); // ip -> { count, resetAt }

  // Drop expired buckets so the Map can't grow without bound under churn.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of hits) if (now > entry.resetAt) hits.delete(ip);
  }, windowMs);
  sweep.unref?.(); // don't keep the process alive for the limiter alone

  return (req, res, next) => {
    const now = Date.now();
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    let entry = hits.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(ip, entry);
    }
    entry.count++;
    if (entry.count > max) {
      res.set("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ error: "Too many requests, slow down." });
    }
    next();
  };
}
