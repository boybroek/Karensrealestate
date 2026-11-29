import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyTurnstile } from '../../src/lib/server/turnstile.ts';

function mockFetch(handler: (body: URLSearchParams) => Response | Promise<Response>) {
  const orig = globalThis.fetch;
  const calls: URLSearchParams[] = [];
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = new URLSearchParams(String(init?.body ?? ''));
    calls.push(body);
    return handler(body);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = orig; } };
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

test('turnstile: missing or oversized token fails without calling Cloudflare', async () => {
  const m = mockFetch(() => json({ success: true }));
  try {
    assert.equal((await verifyTurnstile('s', '', '1.2.3.4', 'contact')).result, 'failed');
    assert.equal((await verifyTurnstile('s', undefined, '1.2.3.4', 'contact')).result, 'failed');
    assert.equal((await verifyTurnstile('s', 'x'.repeat(3000), '1.2.3.4', 'contact')).result, 'failed');
    assert.equal(m.calls.length, 0);
  } finally { m.restore(); }
});

test('turnstile: success, failure, wrong form, outage', async () => {
  let m = mockFetch(() => json({ success: true, action: 'woning' }));
  try {
    assert.equal((await verifyTurnstile('secret', 'tok', '1.2.3.4', 'woning')).result, 'ok');
    assert.equal(m.calls[0].get('secret'), 'secret');
    assert.equal(m.calls[0].get('response'), 'tok');
    assert.equal(m.calls[0].get('remoteip'), '1.2.3.4');
    assert.equal((await verifyTurnstile('secret', 'tok', '1.2.3.4', 'contact')).result, 'failed', 'token from another form');
  } finally { m.restore(); }

  m = mockFetch(() => json({ success: false, 'error-codes': ['timeout-or-duplicate'] }));
  try {
    const r = await verifyTurnstile('secret', 'tok', '1.2.3.4', 'woning');
    assert.equal(r.result, 'failed');
    assert.equal(r.codes, 'timeout-or-duplicate');
  } finally { m.restore(); }

  m = mockFetch(() => json({}, 503));
  try { assert.equal((await verifyTurnstile('secret', 'tok', '1.2.3.4', 'woning')).result, 'unavailable'); } finally { m.restore(); }

  m = mockFetch(() => { throw new Error('network down'); });
  try { assert.equal((await verifyTurnstile('secret', 'tok', '1.2.3.4', 'woning')).result, 'unavailable'); } finally { m.restore(); }
});
