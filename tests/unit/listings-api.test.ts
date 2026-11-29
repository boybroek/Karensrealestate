import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapResponse, toPublic } from '../../api-worker/src/pararius.ts';

const NOW = new Date('2026-11-23T12:00:00Z');
const OPTS = { exactAddress: false, types: new Set(['apartment', 'house', 'room']), now: NOW };
const CDN = 'https://pararius-office-prod.global.ssl.fastly.net/1/files/photos/a.jpg';

function item(over: { listing?: Record<string, unknown>; rent?: Record<string, unknown>; address?: Record<string, unknown>; type?: string } = {}) {
  return {
    id: '0e03c29f-2acc-5c93-8277-f4611899f2df',
    property_type: over.type ?? 'apartment',
    property: {
      address: {
        street: 'Teststraat', city: 'Den Haag', postal_code: '2582XZ', house_number: { number: 12, character: 'a', addition: '2' },
        components: { district: 'Geuzen- en Statenkwartier', neighbourhood: 'Geuzenkwartier' },
        coordinates: { latitude: 52.0920794, longitude: 4.2781234 }, code: 'BAG-SECRET',
        ...over.address,
      },
      measurements: { surface_area_livable: 78 },
      bedrooms: [{}, {}],
      property_valuation: { amount: 999999 },
      parcels: [{ cadastral_information: 'SECRET' }],
    },
    listing: {
      label: '', published_at: '2026-10-01 10:00:00',
      rent: {
        available: true, price: '182500', period: 'monthly', price_on_request: false, interior: { type: 'upholstered' },
        contract: { availability: { type: 'immediately', status: 'to rent', reservation: { price: 123 } } },
        tenant_requirements: { monthly_income: 6000 },
        ...over.rent,
      },
      media: { photos: { main_media_id: 'm1', medias: { m1: { position: 1, file: { url: `${CDN}?x=1` } } } } },
      ...over.listing,
    },
  };
}

test('maps only whitelisted fields; prices from cents; address without house number', () => {
  const l = toPublic(item(), OPTS)!;
  assert.deepEqual(Object.keys(l).sort(), ['address', 'area', 'available', 'bedrooms', 'city', 'id', 'interior', 'lat', 'lon', 'neighbourhood', 'photo', 'postalCode', 'publishedAt', 'rent', 'status', 'type'].sort());
  assert.equal(l.rent, 1825);
  assert.equal(l.address, 'Teststraat');
  assert.equal(l.postalCode, '2582');
  assert.equal(l.lat, 52.092);
  assert.equal(l.lon, 4.278);
  assert.equal(l.neighbourhood, 'Geuzen- en Statenkwartier');
  assert.equal(l.bedrooms, 2);
  assert.equal(l.status, 'avail');
  assert.equal(l.available, 'now');
  assert.equal(l.photo, CDN, 'query string stripped');
  const json = JSON.stringify(l);
  for (const secret of ['SECRET', '999999', '6000', 'BAG']) assert.ok(!json.includes(secret), `${secret} must not leak`);
});

test('EXACT_ADDRESS shows house number, full postcode and precise pin', () => {
  const l = toPublic(item(), { ...OPTS, exactAddress: true })!;
  assert.equal(l.address, 'Teststraat 12a-2');
  assert.equal(l.postalCode, '2582XZ');
  assert.equal(l.lat, 52.09208);
});

test('statuses and availability', () => {
  assert.equal(toPublic(item({ listing: { label: 'rented' } }), OPTS)!.status, 'rented');
  assert.equal(toPublic(item({ rent: { available: false } }), OPTS)!.status, 'rented');
  assert.equal(toPublic(item({ rent: { contract: { availability: { status: 'under option' } } } }), OPTS)!.status, 'option');
  assert.equal(toPublic(item({ listing: { label: 'new' } }), OPTS)!.status, 'new');
  assert.equal(toPublic(item({ listing: { published_at: '2026-11-20 09:00:00' } }), OPTS)!.status, 'new');
  assert.equal(toPublic(item({ rent: { contract: { availability: { type: 'per date', available_from: '2027-02-01' } } } }), OPTS)!.available, '2027-02-01');
  assert.equal(toPublic(item({ rent: { contract: { availability: { type: 'per date', available_from: '2026-01-01' } } } }), OPTS)!.available, 'now');
  assert.equal(toPublic(item({ rent: { contract: { availability: { type: 'in consultation' } } } }), OPTS)!.available, 'consult');
  assert.equal(toPublic(item({ rent: { price_on_request: true } }), OPTS)!.rent, null);
  assert.equal(toPublic(item({ rent: { price: '1200000', period: 'yearly' } }), OPTS)!.rent, 1000);
});

test('hostile or unexpected input is dropped or neutralised', () => {
  assert.equal(toPublic(item({ type: 'parking facility' }), OPTS), null, 'type not included');
  assert.equal(toPublic(item({ address: { street: '' } }), OPTS), null, 'no street');
  assert.equal(toPublic({ ...item(), id: '<script>' }, OPTS), null, 'bad id');
  const evil = toPublic(item({ address: { street: '<img src=x onerror=alert(1)>Straat' } }), OPTS)!;
  assert.ok(!/[<>]/.test(evil.address));
  const offCdn = toPublic(item({ listing: { media: { photos: { main_media_id: 'm', medias: { m: { file: { url: 'https://evil.example/x.jpg' } } } } } } }), OPTS)!;
  assert.equal(offCdn.photo, null);
  const js = toPublic(item({ listing: { media: { photos: { main_media_id: 'm', medias: { m: { file: { url: 'javascript:alert(1)' } } } } } } }), OPTS)!;
  assert.equal(js.photo, null);
  assert.throws(() => mapResponse({ error: 'x' }, OPTS));
});

test('list is sorted: available first, rented last', () => {
  const r = mapResponse({ result: { properties: [
    { ...item({ listing: { label: 'rented' } }), id: 'aaaaaaaa-1' },
    { ...item(), id: 'bbbbbbbb-2' },
  ] } }, OPTS);
  assert.deepEqual(r.map((l) => l.status), ['avail', 'rented']);
});

// ---------- the worker itself ----------
class MemKV {
  m = new Map<string, string>();
  async get(k: string) { return this.m.get(k) ?? null; }
  async put(k: string, v: string) { this.m.set(k, v); }
}
const cacheStore = new Map<string, Response>();
(globalThis as Record<string, unknown>).caches = {
  default: {
    async match(r: Request) { return cacheStore.get(r.url)?.clone(); },
    async put(r: Request, res: Response) { cacheStore.set(r.url, res); },
  },
};
const { default: worker } = await import('../../api-worker/src/index.ts');
const ctx = { waitUntil: (p: Promise<unknown>) => { void p; } };
const TOKEN = 'test-token-should-never-leak';
const env = () => ({ LISTINGS_KV: new MemKV(), PARARIUS_OFFICE_TOKEN: TOKEN, ALLOWED_ORIGINS: 'https://www.karensrealestate.nl' });

function mockUpstream(status = 200) {
  const calls: Request[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(new Request(input, init));
    return new Response(JSON.stringify({ result: { properties: [item()] } }), { status });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

test('worker: routing, methods, CORS and no token leak', async () => {
  cacheStore.clear();
  const up = mockUpstream();
  try {
    const e = env();
    const get = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://api.test${path}`, init), e, ctx);

    const ok = await get('/v1/listings?x=<script>', { headers: { Origin: 'https://www.karensrealestate.nl' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://www.karensrealestate.nl');
    assert.equal(ok.headers.get('X-Content-Type-Options'), 'nosniff');
    const text = await ok.text();
    assert.ok(!text.includes(TOKEN) && !text.includes('<script>'));
    assert.equal(JSON.parse(text).listings.length, 1);
    assert.equal(up.calls[0].headers.get('Authorization'), `Bearer ${TOKEN}`);

    assert.equal((await get('/v1/listings', { headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await get('/v1/listings', { method: 'POST' })).status, 405);
    assert.equal((await get('/v1/listings', { method: 'DELETE' })).status, 405);
    assert.equal((await get('/api/properties')).status, 404);
    assert.equal((await get('/')).status, 404);

    // Many requests → still exactly one upstream call (served from cache/KV).
    for (let i = 0; i < 20; i++) assert.equal((await get('/v1/listings')).status, 200);
    cacheStore.clear();
    for (let i = 0; i < 5; i++) assert.equal((await get('/v1/listings')).status, 200);
    assert.equal(up.calls.length, 1);

    const etag = (await get('/v1/listings')).headers.get('ETag')!;
    assert.equal((await get('/v1/listings', { headers: { 'If-None-Match': etag } })).status, 304);

    const h = await (await get('/v1/health')).json() as Record<string, unknown>;
    assert.equal(h.ok, true);
    assert.ok(!JSON.stringify(h).includes(TOKEN));
  } finally { up.restore(); }
});

test('worker: cold start is locked, upstream errors keep the old data', async () => {
  cacheStore.clear();
  const up = mockUpstream(500);
  try {
    const e = env();
    const get = () => worker.fetch(new Request('https://api.test/v1/listings'), e, ctx);
    assert.equal((await get()).status, 503);
    assert.equal((await get()).status, 503);
    assert.equal(up.calls.length, 1, 'second cold request within 60 s does not call Pararius again');
  } finally { up.restore(); }

  const good = mockUpstream(200);
  const e = env();
  try { await worker.scheduled({}, e, { waitUntil: async (p) => { await p; } }); await new Promise((r) => setTimeout(r, 10)); } finally { good.restore(); }
  const before = await e.LISTINGS_KV.get('listings:v1');
  assert.ok(before);
  const bad = mockUpstream(429);
  try { await worker.scheduled({}, e, { waitUntil: async (p) => { await p; } }); await new Promise((r) => setTimeout(r, 10)); } finally { bad.restore(); }
  assert.equal(await e.LISTINGS_KV.get('listings:v1'), before);
});

test('worker: listing detail by id prefix; strict ids', async () => {
  cacheStore.clear();
  const up = mockUpstream();
  try {
    const e = env();
    const get = (path: string) => worker.fetch(new Request(`https://api.test${path}`), e, ctx);
    const r = await get('/v1/listings/0e03c29f');
    assert.equal(r.status, 200);
    const body = await r.json() as { listing: { id: string }; detail: { photos: string[]; facts: object } };
    assert.equal(body.listing.id, '0e03c29f-2acc-5c93-8277-f4611899f2df');
    assert.deepEqual(body.detail.photos, [CDN]);
    assert.ok(!JSON.stringify(body).includes('SECRET'));
    assert.equal((await get('/v1/listings/0e03c29f-2acc-5c93-8277-f4611899f2df')).status, 200);
    assert.equal((await get('/v1/listings/deadbeef')).status, 404);
    assert.equal((await get('/v1/listings/%3Cscript%3E')).status, 404);
    assert.equal((await get('/v1/listings/../health')).status, 200, 'normalised by URL parsing, still a fixed route');
  } finally { up.restore(); }
});

test('worker: leads endpoint is invisible without the secret and forwards only clean data', async () => {
  const SECRET = 'x'.repeat(40);
  const e = { ...env(), LEADS_SECRET: SECRET };
  const post = (headers: Record<string, string>, body: unknown) => worker.fetch(new Request('https://api.test/v1/leads', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  }), e, ctx);
  const lead = { contact: { first_name: 'Anna', email: 'anna@example.nl', is_admin: true }, notes: 'hoi', language: 'nl' };

  const up = mockUpstream(201);
  try {
    assert.equal((await post({}, lead)).status, 404);
    assert.equal((await post({ 'X-KRE-Lead-Key': 'wrong' }, lead)).status, 404);
    assert.equal((await post({ 'X-KRE-Lead-Key': SECRET.slice(0, -1) + 'y' }, lead)).status, 404);
    assert.equal((await worker.fetch(new Request('https://api.test/v1/leads', { headers: { 'X-KRE-Lead-Key': SECRET } }), e, ctx)).status, 405);
    assert.equal((await post({ 'X-KRE-Lead-Key': SECRET }, { contact: {} })).status, 422);
    assert.equal(up.calls.length, 0, 'nothing reached Pararius so far');

    const ok = await post({ 'X-KRE-Lead-Key': SECRET }, lead);
    assert.equal(ok.status, 201);
    assert.equal(up.calls.length, 1);
    assert.equal(up.calls[0].url, 'https://crm.parariusoffice.nl/api/rent-leads');
    assert.equal(up.calls[0].headers.get('Authorization'), `Bearer ${TOKEN}`);
    assert.deepEqual(await up.calls[0].json(), { contact: { first_name: 'Anna', email: 'anna@example.nl' }, notes: 'hoi', language: 'nl' });
  } finally { up.restore(); }

  for (const [status, expect] of [[400, 422], [502, 502], [500, 503]] as const) {
    const u = mockUpstream(status);
    try { assert.equal((await post({ 'X-KRE-Lead-Key': SECRET }, lead)).status, expect); } finally { u.restore(); }
  }
  // Without a configured secret the endpoint never exists.
  const noSecret = await worker.fetch(new Request('https://api.test/v1/leads', { method: 'POST', headers: { 'X-KRE-Lead-Key': '' } }), env(), ctx);
  assert.equal(noSecret.status, 404);
});

test('worker: lead cap per hour protects the CRM; oversized bodies are refused unread', async () => {
  const SECRET = 'y'.repeat(40);
  const e = { ...env(), LEADS_SECRET: SECRET, LEADS_PER_HOUR: '2' };
  const lead = { contact: { first_name: 'Anna', email: 'anna@example.nl' } };
  const post = (body: string, extra: Record<string, string> = {}) => worker.fetch(new Request('https://api.test/v1/leads', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-KRE-Lead-Key': SECRET, ...extra }, body,
  }), e, ctx);
  const up = mockUpstream(201);
  try {
    assert.equal((await post(JSON.stringify(lead))).status, 201);
    assert.equal((await post(JSON.stringify(lead))).status, 201);
    const third = await post(JSON.stringify(lead));
    assert.equal(third.status, 429);
    assert.equal((await third.json() as { retry: boolean }).retry, false);
    assert.equal(up.calls.length, 2, 'the third lead never reached Pararius');
    assert.equal((await post('{}', { 'Content-Length': '999999' })).status, 413);
  } finally { up.restore(); }
});
