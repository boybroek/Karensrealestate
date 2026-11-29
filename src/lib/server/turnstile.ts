/**
 * Cloudflare Turnstile (bot check) – server-side verification.
 *
 * Active as soon as TURNSTILE_SECRET_KEY is set (and the site is built with the matching
 * TURNSTILE_SITE_KEY, see src/content/site.ts). Without the secret, forms work as before.
 * Docs: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 *
 * Fails CLOSED when Cloudflare says the token is invalid, expired or reused. Fails OPEN only
 * when the verification service itself cannot be reached, so a Cloudflare outage never blocks
 * real visitors (the other defences – signed time token, honeypot, rate limits – still apply).
 */
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileResult = 'ok' | 'failed' | 'unavailable';

export async function verifyTurnstile(secret: string, token: unknown, ip: string, action: string): Promise<{ result: TurnstileResult; codes?: string }> {
  if (typeof token !== 'string' || !token || token.length > 2048) return { result: 'failed', codes: 'missing-input-response' };
  const body = new URLSearchParams({ secret, response: token, idempotency_key: crypto.randomUUID() });
  if (ip && ip !== 'unknown') body.set('remoteip', ip);
  let res: Response;
  try {
    res = await fetch(SITEVERIFY, { method: 'POST', body, signal: AbortSignal.timeout(8000) });
  } catch {
    return { result: 'unavailable' };
  }
  if (!res.ok) return { result: res.status >= 500 ? 'unavailable' : 'failed', codes: `http-${res.status}` };
  const out = await res.json().catch(() => null) as { success?: boolean; action?: string; 'error-codes'?: string[] } | null;
  if (!out) return { result: 'unavailable' };
  if (!out.success) return { result: 'failed', codes: (out['error-codes'] ?? []).join(',').slice(0, 100) };
  // The widget is rendered with the form id as action; a token from another form is not accepted.
  if (out.action && out.action !== action) return { result: 'failed', codes: 'action-mismatch' };
  return { result: 'ok' };
}
