// Cloudflare Worker for Karens Real Estate.
// Serves the static Astro build (dist/, built with `npm run build:cf`) and handles the
// form API. It replaces server.mjs on Cloudflare: same security headers, legacy
// redirects, canonical-host redirect and /api/* endpoints.
// Local: `npm run cf:dev`   Deploy: `npm run cf:deploy`   (see README §4, option C)
import { json } from '../src/lib/server/http.ts';
import { log } from '../src/lib/server/log.ts';
import { handleFormPost, handleTokenGet } from '../src/lib/server/submit.ts';
import { MAX_AGE_MS } from '../src/lib/server/token.ts';
import { makeDeliver, outboxSize, retryOutbox } from './deliver.ts';
import type { Ctx, Env } from './types.ts';
import { leftoverMarkers, renderListingPage, toListing, type RenderInput } from '../src/lib/listing-page.ts';
import { idFromSlug, LISTING_BASE, listingPath, TEMPLATE_SLUG } from '../src/lib/listing-view.ts';
import { pageStrings } from '../src/lib/listing-strings.ts';

const env = (k: string) => (process.env[k] ?? '').trim();
const production = () => env('NODE_ENV') === 'production';

// ---- Security headers (kept identical to server.mjs) ----
// Listing photos come from the Pararius Office CDN; live listings from the listings API worker.
const PHOTO_ORIGIN = 'https://pararius-office-prod.global.ssl.fastly.net';
const apiOrigin = () => { try { return new URL(env('LISTINGS_API_URL')).origin; } catch { return ''; } };

// Cloudflare Turnstile (bot check on forms) is only allowed when it is configured.
const turnstile = () => (env('TURNSTILE_SECRET_KEY') ? ' https://challenges.cloudflare.com' : '');

function securityHeaders(): Record<string, string> {
  const csp = [
    "default-src 'self'",
    `script-src 'self'${turnstile()}`,
    "style-src 'self'",
    `img-src 'self' data: ${PHOTO_ORIGIN}`,
    "font-src 'self'",
    `connect-src 'self'${apiOrigin() ? ` ${apiOrigin()}` : ''}`,
    `frame-src https://www.openstreetmap.org${turnstile()}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "manifest-src 'self'",
    ...(production() ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
  return {
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    ...(production() ? { 'Strict-Transport-Security': 'max-age=63072000; includeSubDomains' } : {}),
  };
}

// ---- Permanent redirects for short/legacy URLs (301), same list as server.mjs ----
const REDIRECTS = new Map(Object.entries({
  '/home': '/', '/index.html': '/',
  '/aanhuur': '/aanhuurmakelaar-den-haag/', '/woning-zoeken': '/aanhuurmakelaar-den-haag/', '/huren': '/aanhuurmakelaar-den-haag/',
  '/verhuren': '/verhuurmakelaar-den-haag/', '/verhuur': '/verhuurmakelaar-den-haag/',
  '/beheer': '/vastgoedbeheer-den-haag/', '/vastgoedbeheer': '/vastgoedbeheer-den-haag/',
  '/aanbod': '/woningaanbod/', '/over': '/over-ons/', '/over-diana': '/over-ons/', '/privacy': '/privacyverklaring/', '/cookies': '/cookiebeleid/',
  '/en/find-a-home': '/en/rental-agent-the-hague/', '/en/let-your-home': '/en/letting-agent-the-hague/', '/en/listings': '/en/rental-listings/',
  // URLs of the previous website (eazlee), so old links and Google results keep working.
  '/privacy-verklaring': '/privacyverklaring/', '/cookies-policy': '/cookiebeleid/',
  '/woning-huren': '/aanhuurmakelaar-den-haag/', '/woning-verhuren': '/verhuurmakelaar-den-haag/',
  '/woning-kopen': '/', '/woning-verkopen': '/',
  '/en/about': '/en/about-us/', '/en/expats': '/en/expat-housing-the-hague/', '/en/privacy': '/en/privacy-statement/', '/en/cookies': '/en/cookie-policy/',
}));

const redirect = (location: string, cache = true) =>
  new Response(null, { status: 301, headers: { Location: location, ...(cache ? { 'Cache-Control': 'public, max-age=86400' } : {}) } });

/**
 * Fixed-window counter in KV, shared by all isolates (the in-memory limiter only sees its own
 * isolate). Keys are hashed IPs, expire with the window. KV is eventually consistent between
 * locations, so this is approximate across the world but reliable for one visitor.
 */
async function kvHit(kv: NonNullable<Env['KRE_KV']>, key: string, max: number, windowSec: number): Promise<number> {
  const now = Math.floor(Date.now() / 1000);
  const win = Math.floor(now / windowSec);
  const k = `rl:${key}:${win}`;
  const n = Number((await kv.get(k)) ?? 0) + 1;
  await kv.put(k, String(n), { expirationTtl: Math.max(60, windowSec + 60) });
  return n > max ? (win + 1) * windowSec - now : 0;
}

async function api(path: string, request: Request, e: Env): Promise<Response> {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const p = path.replace(/\/?$/, '/');

  if (p === '/api/health/') {
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET' });
    return json({ ok: true, outbox: await outboxSize(e.KRE_KV) });
  }
  if (p === '/api/forms/token/') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET' });
    return handleTokenGet(request, ip);
  }
  const m = /^\/api\/forms\/([^/]+)\/$/.exec(p);
  if (m) {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    const kv = e.KRE_KV;
    return handleFormPost(m[1], request, ip, {
      deliver: makeDeliver(kv, e.LISTINGS_API),
      nonceStore: kv && {
        used: async (n) => (await kv.get(`nonce:${n}`)) !== null,
        consume: (n) => kv.put(`nonce:${n}`, '1', { expirationTtl: Math.ceil(MAX_AGE_MS / 1000) }),
      },
      rateStore: kv && { hit: (key, max, windowSec) => kvHit(kv, key, max, windowSec) },
    });
  }
  return json({ error: 'not_found' }, 404);
}

const siteOrigin = () => { try { return new URL(env('SITE_URL')).origin; } catch { return 'https://www.karensrealestate.nl'; } };

/** The site's own 404 page with status 404. */
async function notFound(request: Request, e: Env): Promise<Response> {
  const r = await e.ASSETS.fetch(new Request(new URL('/__niet-gevonden__/', request.url), { method: 'GET' }));
  return new Response(request.method === 'HEAD' ? null : r.body, { status: 404, headers: r.headers });
}

/**
 * Detail page of one listing, built from the template page and the listings API (service
 * binding), so a listing added in Pararius Office has its own page within minutes.
 */
async function listingPage(request: Request, url: URL, lang: 'nl' | 'en', slug: string, e: Env): Promise<Response> {
  if (slug === TEMPLATE_SLUG[lang]) return notFound(request, e);
  const id = idFromSlug(slug);
  if (!id || !e.LISTINGS_API) return notFound(request, e);
  let res: Response;
  try { res = await e.LISTINGS_API.fetch(`https://listings-api/v1/listings/${id}`); }
  catch { res = new Response(null, { status: 503 }); }
  if (res.status === 404) return notFound(request, e);
  if (!res.ok) {
    log('warn', 'listings API unavailable for detail page', { status: res.status });
    return new Response(null, { status: 302, headers: { Location: LISTING_BASE[lang], 'Cache-Control': 'no-store' } });
  }
  const data = await res.json() as RenderInput;
  // One URL per listing: old or mistyped slugs redirect to the current one.
  const canonicalPath = listingPath(toListing(data.listing), lang);
  if (canonicalPath !== url.pathname) return redirect(canonicalPath + url.search, false);

  const tpl = await e.ASSETS.fetch(new Request(new URL(`${LISTING_BASE[lang]}${TEMPLATE_SLUG[lang]}/`, url), { method: 'GET' }));
  if (!tpl.ok) return notFound(request, e);
  const html = renderListingPage(await tpl.text(), data, pageStrings(lang), siteOrigin());
  const left = leftoverMarkers(html);
  if (left.length) log('error', 'listing page has unfilled placeholders', { id, left: left.slice(0, 5).join(',') });
  return new Response(request.method === 'HEAD' ? null : html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' },
  });
}

/** The static sitemap plus every available listing (both languages, with hreflang). */
async function sitemap(request: Request, e: Env): Promise<Response> {
  const res = await e.ASSETS.fetch(request);
  if (!res.ok || !e.LISTINGS_API) return res;
  let xml = await res.text();
  if (xml.includes('<url>')) {
    try {
      const api = await e.LISTINGS_API.fetch('https://listings-api/v1/listings');
      if (api.ok) {
        const { listings } = await api.json() as { listings: RenderInput['listing'][] };
        const o = siteOrigin();
        const entries = listings.filter((l) => l.status !== 'rented').flatMap((a) => {
          const l = toListing(a);
          const p = { nl: o + listingPath(l, 'nl'), en: o + listingPath(l, 'en') };
          return (['nl', 'en'] as const).map((lang) => `  <url>
    <loc>${p[lang]}</loc>
    <xhtml:link rel="alternate" hreflang="nl-NL" href="${p.nl}"/>
    <xhtml:link rel="alternate" hreflang="en" href="${p.en}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${p.nl}"/>
    <priority>0.6</priority>
  </url>`);
        });
        xml = xml.replace('</urlset>', `${entries.join('\n')}\n</urlset>`);
      }
    } catch (err) { log('warn', 'sitemap without listings', { error: String(err).slice(0, 120) }); }
  }
  return new Response(request.method === 'HEAD' ? null : xml, { status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
}

async function route(request: Request, e: Env): Promise<Response> {
  const url = new URL(request.url);
  const read = request.method === 'GET' || request.method === 'HEAD';

  const canonical = env('CANONICAL_HOST').toLowerCase();
  if (canonical && read && url.hostname !== canonical && !url.hostname.endsWith('.workers.dev') && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    return redirect(`https://${canonical}${url.pathname}${url.search}`, false);
  }

  if (url.pathname.startsWith('/api/')) return api(url.pathname, request, e);

  if (read) {
    const target = REDIRECTS.get(url.pathname.replace(/\/$/, '') || '/');
    if (target && target !== url.pathname) return redirect(target + url.search);
    // trailingSlash: 'always' — /contact → /contact/ (files such as /favicon.ico are left alone).
    const last = url.pathname.split('/').pop() ?? '';
    if (last && !last.includes('.')) return redirect(`${url.pathname}/${url.search}`);
  }

  if (read) {
    if (url.pathname === '/sitemap.xml') return sitemap(request, e);
    // Detail page per listing: /woningaanbod/<slug>/ and /en/rental-listings/<slug>/
    const m = /^(\/woningaanbod\/|\/en\/rental-listings\/)([a-z0-9-]+)\/$/.exec(url.pathname);
    if (m) return listingPage(request, url, m[1] === LISTING_BASE.nl ? 'nl' : 'en', m[2], e);
  }

  const res = await e.ASSETS.fetch(request);
  const out = new Response(res.body, res);
  if (url.pathname.startsWith('/_astro/')) out.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  else if (/\.(png|ico|svg|webmanifest|jpg|woff2)$/.test(url.pathname)) out.headers.set('Cache-Control', 'public, max-age=86400');
  return out;
}

export default {
  async fetch(request: Request, e: Env, _ctx: Ctx): Promise<Response> {
    let res: Response;
    try { res = await route(request, e); }
    catch (err) {
      log('error', 'unhandled error', { error: String(err).slice(0, 200) });
      res = json({ error: 'server_error' }, 500);
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(securityHeaders())) out.headers.set(k, v);
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) out.headers.set('Cache-Control', 'no-store');
    // SEO: only the real domain may be indexed. Previews (*.workers.dev, localhost …) get noindex,
    // so Google never sees them as duplicate content of www.karensrealestate.nl.
    const canonical = env('CANONICAL_HOST').toLowerCase();
    if (!canonical || url.hostname !== canonical) out.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return out;
  },

  /** Cron trigger (every 5 minutes): retry submissions waiting in the outbox. */
  async scheduled(_controller: unknown, e: Env, ctx: Ctx): Promise<void> {
    ctx.waitUntil(retryOutbox(e.KRE_KV, e.LISTINGS_API).then((r) => { if (r.sent || r.left) log('info', 'outbox retry', r); }));
  },
};
