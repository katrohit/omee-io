CREATE TABLE users (
  email TEXT PRIMARY KEY,           -- lowercased
  created_at INTEGER NOT NULL
);
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES users(email),
  key_hash TEXT NOT NULL UNIQUE,    -- sha256 of key; key shown once, prefix "omee_"
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE TABLE sites (
  slug TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL REFERENCES users(email),
  mode TEXT NOT NULL DEFAULT 'public',        -- 'public' | 'restricted'
  allowed_emails TEXT NOT NULL DEFAULT '[]',  -- JSON array, lowercased
  allowed_domains TEXT NOT NULL DEFAULT '[]', -- JSON array
  policy_version INTEGER NOT NULL DEFAULT 1,  -- bump on any access change
  current_version TEXT,                       -- versions.id
  rules_json TEXT NOT NULL DEFAULT '{}',      -- parsed .omee/app.json
  extra_hosts TEXT NOT NULL DEFAULT '[]',     -- reserved for custom domains; unused in v1
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE versions (
  id TEXT PRIMARY KEY,              -- ulid
  slug TEXT NOT NULL REFERENCES sites(slug),
  manifest TEXT NOT NULL,           -- JSON: [{path, size, sha256, contentType}]
  created_at INTEGER NOT NULL,
  finalized_at INTEGER
);
CREATE TABLE magic_links (
  token_hash TEXT PRIMARY KEY,      -- sha256 of token
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,            -- 'site' | 'cli'
  slug TEXT,                        -- for purpose 'site'
  return_url TEXT,                  -- already sanitized by resolveReturn
  expires_at INTEGER NOT NULL,      -- 15 minutes
  used_at INTEGER
);
CREATE TABLE handoff_used (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE TABLE rate_events (
  key TEXT NOT NULL,                -- e.g. "ml:email:a@b.com", "ml:ip:1.2.3.4"
  at INTEGER NOT NULL
);
CREATE INDEX rate_events_key_at ON rate_events(key, at);
