import type { AppDB } from "./app-do";

export interface Env {
  DB: D1Database;
  SITES: R2Bucket;
  APPDB: DurableObjectNamespace<AppDB>;
  ROOT_DOMAIN: string;
  AUTH_HOST?: string;
  API_HOST?: string;
  SESSION_SECRET: string;
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
  /** Where new-signup notifications go. Unset = no notification. Set from the GitHub Production environment. */
  ADMIN_EMAIL?: string;
  /** Comma-separated sign-in emails allowed into /admin. Unset = falls back to ADMIN_EMAIL. */
  ADMIN_LOGINS?: string;
  /** Comma-separated subdomain labels served by their DNS origin instead of the Worker (e.g. "app"). */
  ORIGIN_PASSTHROUGH?: string;
  /** Google OAuth web client. If either is unset there is no Google button and /oauth/google/* is 404. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Optional Google Tag Manager container id (GTM-XXXXXXX), a plain config variable. Unset or invalid = no tag code anywhere. Home page only. */
  GTM_CONTAINER_ID?: string;
  /** "1" enables the mock identity provider, only honoured when ROOT_DOMAIN is a localhost host. */
  GOOGLE_MOCK?: string;
  MAX_SITES_PER_USER?: string;
  MAX_KEYS_PER_USER?: string;
  /** Max bytes of live files one email may keep across all its sites. Default 5 MiB. */
  ACCOUNT_QUOTA_BYTES?: string;
  /** Max bytes one anonymous (unclaimed) site may hold. Default 2 MiB. */
  ANON_QUOTA_BYTES?: string;
  /** Anonymous sites one IP may create per hour. Default 5. */
  ANON_CREATES_PER_HOUR?: string;
  /** Ceiling on unclaimed anonymous sites alive at once, across everyone. Default 2000. */
  ANON_MAX_LIVE?: string;
}
