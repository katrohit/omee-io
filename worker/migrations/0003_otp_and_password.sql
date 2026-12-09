-- Viewer sign-in by emailed code (otp) and by a shared site password (password).
-- One live code per (slug, email): requesting a new one replaces it. The code is stored as an HMAC, never in clear.
CREATE TABLE otp_codes (
  slug TEXT NOT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,   -- wrong guesses so far; the code dies at 5
  expires_at INTEGER NOT NULL,           -- 10 minutes
  PRIMARY KEY (slug, email)
);
-- PBKDF2-SHA256 of the site's shared password; null when the password method is off.
ALTER TABLE sites ADD COLUMN password_hash TEXT;
ALTER TABLE sites ADD COLUMN password_salt TEXT;
