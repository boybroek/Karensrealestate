// Minimal Cloudflare Workers types used by this Worker (avoids a dependency on @cloudflare/workers-types).

export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts?: { prefix?: string; limit?: number; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

/** Service binding to another Worker. */
export interface Fetcher { fetch(input: string | Request, init?: RequestInit): Promise<Response> }

export interface Env {
  /** The static Astro build (dist/), see "assets" in wrangler.jsonc. */
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Outbox for undeliverable submissions + used form tokens. */
  KRE_KV?: KV;
  /** Service binding to the listings API worker (api-worker/): listing detail pages and rent leads. */
  LISTINGS_API?: Fetcher;
}

export interface Ctx { waitUntil(p: Promise<unknown>): void }
