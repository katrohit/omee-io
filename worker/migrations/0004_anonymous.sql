-- Anonymous sites: published with no account, deleted at expires_at unless claimed.
-- Unclaimed sites are owned by a placeholder user (see ANON_EMAIL in config.ts).
ALTER TABLE sites ADD COLUMN expires_at INTEGER;   -- unix seconds; null = permanent
ALTER TABLE sites ADD COLUMN claim_hash TEXT;      -- sha256 of the claim token; null once claimed
CREATE INDEX sites_expires_at ON sites(expires_at);
