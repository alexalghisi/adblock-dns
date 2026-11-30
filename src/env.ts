export interface Env {
  /** Settings, blocklists and their metadata. */
  STORE: KVNamespace;
  /** Optional: query analytics. The resolver works without it. */
  DB?: D1Database;
  /** Dashboard password (wrangler secret). */
  ADMIN_PASSWORD?: string;
  /** Where the prebuilt, sorted blocklists are published. */
  LISTS_BASE_URL: string;
}
