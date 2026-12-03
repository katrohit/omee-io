-- Phase 2 (SPEC-2.md §6): Google sign-in, owner accounts, device login, key management.
ALTER TABLE sites ADD COLUMN auth_methods TEXT NOT NULL DEFAULT '["magic","google"]';

CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,       -- sha256(state)
  binding_hash TEXT NOT NULL,        -- sha256(browser binding cookie value)
  code_verifier TEXT NOT NULL,       -- PKCE
  nonce TEXT NOT NULL,
  purpose TEXT NOT NULL,             -- 'site' | 'account' | 'cli'
  slug TEXT,                         -- purpose 'site'
  return_url TEXT,                   -- purpose 'site', already sanitized by resolveReturn
  next_path TEXT,                    -- purpose 'account', already sanitized by resolveAccountReturn
  device_code_hash TEXT,             -- purpose 'cli'
  expires_at INTEGER NOT NULL,       -- 10 minutes
  used_at INTEGER
);
CREATE TABLE google_keys (           -- cache of Google's signing keys
  kid TEXT PRIMARY KEY,
  jwk TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
CREATE TABLE cli_devices (
  device_code_hash TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,    -- 8 chars, unambiguous alphabet, shown as ABCD-EFGH
  email TEXT,                        -- set when sign-in completes
  expires_at INTEGER NOT NULL,       -- 10 minutes
  last_poll_at INTEGER,              -- milliseconds
  consumed_at INTEGER
);
CREATE TABLE account_sessions (
  sid TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES users(email),
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  csrf_secret TEXT NOT NULL          -- random per session; form tokens derive from it
);
CREATE INDEX account_sessions_email ON account_sessions(email);

ALTER TABLE api_keys ADD COLUMN label TEXT NOT NULL DEFAULT '';
ALTER TABLE api_keys ADD COLUMN prefix TEXT NOT NULL DEFAULT '';   -- first 8 chars after "omee_", for display
ALTER TABLE api_keys ADD COLUMN revoked_at INTEGER;
UPDATE api_keys SET label = 'cli' WHERE label = '';
ALTER TABLE magic_links ADD COLUMN next_path TEXT;                 -- purpose 'account'
