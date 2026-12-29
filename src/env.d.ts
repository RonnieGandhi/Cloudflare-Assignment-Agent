// Optional secrets are not part of wrangler.jsonc, so `wrangler types` cannot see them.
interface Env {
  ACCESS_KEY?: string;
  WEBHOOK_SECRET?: string;
}
