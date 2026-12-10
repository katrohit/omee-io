-- Durable log of anonymous site creations, kept after the site is swept or claimed, for the admin panel.
-- The IP is stored as sent by Cloudflare (cf-connecting-ip). Joins to sites on (slug, created_at).
CREATE TABLE anon_creations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  slug TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX anon_creations_ip ON anon_creations(ip, created_at);
CREATE INDEX anon_creations_slug ON anon_creations(slug);
