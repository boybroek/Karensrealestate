import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanLead, toDetail } from '../../api-worker/src/detail.ts';
import { leftoverMarkers, renderListingPage, type ApiListing, type ListingDetail } from '../../src/lib/listing-page.ts';
import { pageStrings } from '../../src/lib/listing-strings.ts';
import { idFromSlug, listingPath, listingSlug } from '../../src/lib/listing-view.ts';
import { toRentLead } from '../../src/lib/server/lead.ts';
import type { Submission } from '../../src/lib/server/submission.ts';

const CDN = 'https://pararius-office-prod.global.ssl.fastly.net/1/files/photos/';

test('detail: whitelisted facts, cents to euros, CDN-only media, sanitised description', () => {
  const d = toDetail({
    property: {
      bathrooms: [{}, {}], toilets: [{}], layout: { floors: 3 }, floor_number: 0, construction_year: 1925,
      energy: { label: { class: 'app' } }, balconies: [{}], gardens: [], facilities: ['elevator'], parkings: ['permit'],
      parcels: [{ cadastral_information: 'SECRET' }], property_valuation: { amount: 999999 },
    },
    listing: {
      description: { nl: 'Mooi\r\n\r\n\r\nhuis <script>alert(1)</script>', en: '' },
      rent: { deposit: '300000', contract: { pets_allowed: 'in consultation', smoking_allowed: false, temporary: true, minimum_duration: 12 }, additional_costs: { service_costs: { costs_per_month: '5000', internet: true }, utility_costs: { gas: true } } },
      media: {
        photos: { medias: { b: { position: 2, file: { url: `${CDN}b.jpg?x=1` } }, a: { position: 1, file: { url: `${CDN}a.jpg` } }, e: { position: 3, file: { url: 'https://evil.example/x.jpg' } } } },
        floor_plans: { medias: { p: { position: 1, file: { url: `${CDN}plan.png` } } } },
        video: { source: 'youtube', reference: 'https://www.youtube.com/watch?v=abcDEF12345' },
      },
    },
  });
  assert.deepEqual(d.photos, [`${CDN}a.jpg`, `${CDN}b.jpg`]);
  assert.deepEqual(d.floorPlans, [`${CDN}plan.png`]);
  assert.equal(d.video, 'abcDEF12345');
  assert.equal(d.facts.deposit, 3000);
  assert.equal(d.facts.serviceCosts, 50);
  assert.equal(d.facts.energyLabel, 'A++');
  assert.equal(d.facts.floorNumber, 0);
  assert.equal(d.facts.elevator, true);
  assert.equal(d.facts.parking, 'street');
  assert.equal(d.facts.pets, 'consult');
  assert.deepEqual(d.facts.included, ['gas', 'internet']);
  assert.equal(d.description.nl, 'Mooi\n\nhuis scriptalert(1)/script');
  assert.ok(!JSON.stringify(d).includes('SECRET') && !JSON.stringify(d).includes('999999'));
});

test('lead: only contract fields pass, bad input rejected', () => {
  assert.equal(cleanLead({ contact: { email: 'a@b.nl' } }), null, 'needs a name');
  assert.equal(cleanLead({ contact: { first_name: 'A', email: 'nope' } }), null, 'bad e-mail');
  const l = cleanLead({
    contact: { first_name: 'Anna', last_name: 'de Vries', email: 'anna@example.nl', mobile: '+31612345678', password: 'x' },
    search_criteria: { city: 'Den Haag', max_price: 2000, min_price: 3000, bedrooms: '2', interior: 'gold', available_from: '2027-01-01', evil: 1 },
    notes: 'Hallo <b>daar</b>', language: 'xx', extra: true,
  })!;
  assert.deepEqual(l, {
    contact: { first_name: 'Anna', last_name: 'de Vries', email: 'anna@example.nl', mobile: '+31612345678' },
    search_criteria: { city: 'Den Haag', max_price: 2000, bedrooms: 2, available_from: '2027-01-01' },
    notes: 'Hallo bdaar/b',
  });
});

test('site: form submission → Pararius rent lead', () => {
  const sub = (form: Submission['form'], values: Submission['values']): Submission => ({ id: 'ref12345', form, receivedAt: '2026-11-29T10:00:00Z', values, suspicious: false });
  const z = toRentLead(sub('zoekopdracht', { lang: 'en', name: 'Anna de Vries', email: 'anna@example.nl', phone: '+31612345678', profile: 'working', maxRent: 2000, bedrooms: '4plus', interior: 'furnished', neighbourhoods: 'Statenkwartier, Centrum', startDate: '2027-01-01', consent: true }))!;
  assert.deepEqual(z.contact, { first_name: 'Anna', last_name: 'de Vries', email: 'anna@example.nl', mobile: '+31612345678' });
  assert.deepEqual(z.search_criteria, { city: 'Den Haag', district: 'Statenkwartier, Centrum', max_price: 2000, bedrooms: 4, interior: 'furnished', available_from: '2027-01-01' });
  assert.equal(z.language, 'en');
  assert.match(String(z.notes), /Zoekopdracht via de website/);
  assert.ok(cleanLead(z), 'site output passes the API check');

  const w = toRentLead(sub('woning', { lang: 'nl', listing: 'c3b5384b-d9f9-5518-81ab-fe49d0de6ec7', listingLabel: 'Nieuwe Schoolstraat, 2514 Den Haag', name: 'Bob', email: 'bob@example.nl', phone: '+31701234567', message: 'Graag een bezichtiging', consent: true }))!;
  assert.deepEqual(w.contact, { first_name: 'Bob', email: 'bob@example.nl', phone: '+31701234567' });
  assert.match(String(w.notes), /Reactie op woning: Nieuwe Schoolstraat, 2514 Den Haag \(Pararius-ID c3b5384b/);
  assert.match(String(w.notes), /Graag een bezichtiging/);
  assert.ok(cleanLead(w));

  assert.equal(toRentLead(sub('contact', { name: 'X', email: 'x@y.nl', topic: 'other', message: 'hoi' })), null);
});

test('slugs and paths', () => {
  const l = { id: 'c3b5384b-d9f9-5518-81ab-fe49d0de6ec7', address: "Van St. Aldegondeplein", city: "Den Haag" };
  assert.equal(listingSlug(l), 'van-st-aldegondeplein-den-haag-c3b5384b');
  assert.equal(listingPath(l, 'en'), '/en/rental-listings/van-st-aldegondeplein-den-haag-c3b5384b/');
  assert.equal(idFromSlug('van-st-aldegondeplein-den-haag-c3b5384b'), 'c3b5384b');
  assert.equal(idFromSlug('woning-sjabloon'), null);
});

// A miniature of the built template, with every kind of placeholder.
const TEMPLATE = `<!doctype html><html><head><title>__KRE_PAGETITLE__</title>
<meta name="description" content="__KRE_DESC__" /><meta name="robots" content="index, follow, max-image-preview:large" />
<link rel="canonical" href="https://www.karensrealestate.nl/woningaanbod/woning-sjabloon/" />
<link rel="alternate" hreflang="en" href="https://www.karensrealestate.nl/en/rental-listings/listing-template/" />
<meta property="og:image" content="https://www.karensrealestate.nl/og/og-default.jpg" />
<script type="application/ld+json">{"@graph":[{"@type":"WebPage","name":"__KRE_PAGETITLE__","description":"__KRE_DESC__"},{"@type":"__KRE_SCHEMA__"}]}</script>
</head><body><p>__KRE_LOC__</p><h1>__KRE_TITLE__</h1><kre-block data-k="GALLERY"></kre-block><kre-block data-k="KEYFACTS"></kre-block>
<kre-block data-k="DESCRIPTION"></kre-block><kre-block data-k="FEATURES"></kre-block><kre-block data-k="FLOORPLANS"></kre-block><kre-block data-k="LOCATION"></kre-block><kre-block data-k="SIDE"></kre-block>
<kre-form-start></kre-form-start><form><input name="listing" value="__KRE_ID__" /><input name="listingLabel" value="__KRE_LABEL__" /></form><kre-form-end></kre-form-end></body></html>`;

const evil = '"><script>alert(1)</script>';
const listing: ApiListing = {
  id: 'c3b5384b-d9f9-5518-81ab-fe49d0de6ec7', type: 'apartment', address: `Nieuwe Schoolstraat ${evil}`, postalCode: '2514', city: 'Den Haag',
  neighbourhood: 'Centrum', lat: 52.084, lon: 4.312, rent: 4500, area: 208, bedrooms: 3, interior: 'upholstered', status: 'avail', available: 'now', photo: `${CDN}a.jpg`,
};
const detail: ListingDetail = {
  description: { nl: `Eerste alinea ${evil}\n\nTweede </script> alinea`, en: '' },
  photos: [`${CDN}a.jpg`, `${CDN}b.jpg`, `${CDN}c.jpg`], floorPlans: [], video: null,
  facts: { bathrooms: 2, toilets: 1, floors: 3, floorNumber: 1, constructionYear: 1925, energyLabel: 'A', balcony: true, roofTerrace: false, garden: false, storage: false, elevator: false, parking: 'street', deposit: 9000, serviceCosts: null, utilityCosts: null, included: [], pets: 'no', smoking: false, sharing: false, registration: true, temporary: false, minMonths: null, maxMonths: null },
};

test('detail page: every placeholder filled, all data escaped, JSON-LD stays valid', () => {
  const html = renderListingPage(TEMPLATE, { listing, detail }, pageStrings('nl'), 'https://www.karensrealestate.nl');
  assert.deepEqual(leftoverMarkers(html), []);
  assert.ok(!html.includes('<script>alert(1)</script>'), 'no injected script');
  assert.ok(!/<\/script>[^<]*alinea/.test(html), 'no script break-out from the description');
  const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1];
  const graph = JSON.parse(ld)['@graph'];
  assert.equal(graph[1]['@type'], 'Apartment');
  assert.equal(graph[1].offers.price, 4500);
  assert.equal(graph[0].name.includes('<script>'), true, 'text kept as data inside JSON');
  assert.ok(!ld.includes('<script>'), 'but escaped in the HTML source');
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.karensrealestate\.nl\/woningaanbod\/nieuwe-schoolstraat-[a-z0-9-]*-den-haag-c3b5384b\/"/);
  assert.match(html, /hreflang="en" href="https:\/\/www\.karensrealestate\.nl\/en\/rental-listings\/nieuwe-schoolstraat/);
  assert.match(html, /content="index, follow/);
  assert.match(html, /name="listing" value="c3b5384b-d9f9-5518-81ab-fe49d0de6ec7"/);
  assert.match(html, /€ 4\.500/);
  assert.match(html, /Energielabel/);
  assert.match(html, /og:image" content="https:\/\/pararius-office-prod/);
});

test('detail page: rented homes are noindex and have no response form', () => {
  const html = renderListingPage(TEMPLATE, { listing: { ...listing, status: 'rented' }, detail }, pageStrings('en'), 'https://www.karensrealestate.nl');
  assert.match(html, /<meta name="robots" content="noindex, follow" \/>/);
  assert.ok(!html.includes('name="listing"'));
  assert.match(html, /This home has been let/);
  assert.match(html, /This description is only available in Dutch/);
  assert.ok(!('offers' in JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1])['@graph'][1]));
});

test('description markdown: Pararius subset only, never raw HTML', async () => {
  const { markdownLite } = await import('../../src/lib/listing-page.ts');
  assert.equal(markdownLite('**Indeling**\nEntree <b>hal</b>'), '<p><strong>Indeling</strong><br />Entree &lt;b&gt;hal&lt;/b&gt;</p>');
  assert.equal(markdownLite('***Let op:*** *alleen expats*'), '<p><strong><em>Let op:</em></strong> <em>alleen expats</em></p>');
  assert.equal(markdownLite('\\*\\*\\* Modern \\*\\*\\*'), '<p>*** Modern ***</p>');
  assert.equal(markdownLite('\\****\\* Modern'), '<p>** Modern</p>', 'the real Pararius header style');
  assert.equal(markdownLite('- een\n- twee <script>'), '<ul><li>een</li><li>twee &lt;script&gt;</li></ul>');
  assert.equal(markdownLite('**[klik](javascript:alert(1))**'), '<p><strong>[klik](javascript:alert(1))</strong></p>');
  assert.equal(markdownLite('los * sterretje'), '<p>los  sterretje</p>');
});
