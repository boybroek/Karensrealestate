/**
 * Detail page per listing, filled in at request time by the Cloudflare Worker.
 *
 * Astro builds one template page per language (src/pages/woningaanbod/woning-sjabloon.astro,
 * src/pages/en/rental-listings/listing-template.astro) with the full site layout and
 * placeholders. For /woningaanbod/<slug>/ the worker fetches the listing from the listings API
 * and calls renderListingPage(): placeholders are replaced with escaped text, and the blocks
 * (gallery, facts, description …) are generated here. So every listing that appears in
 * Pararius Office immediately has its own complete, indexable page – no rebuild needed.
 *
 * Every value from the API is escaped for its context (HTML text, attribute or JSON-LD).
 * Pure string work: runs in the Worker and in Node.
 */
import type { Listing } from '../content/listings.ts';
import { cardView, googleMapsUrl, listingPath, osmEmbed, photoSrc, photoSrcset, TEMPLATE_SLUG, LISTING_BASE, type CardStrings } from './listing-view.ts';

export interface ListingDetail {
  description: { nl: string; en: string };
  photos: string[];
  floorPlans: string[];
  video: string | null;
  facts: {
    bathrooms: number | null; toilets: number | null; floors: number | null; floorNumber: number | null;
    constructionYear: number | null; energyLabel: string | null;
    balcony: boolean; roofTerrace: boolean; garden: boolean; storage: boolean; elevator: boolean;
    parking: 'private' | 'street' | null;
    deposit: number | null; serviceCosts: number | null; utilityCosts: number | null; included: string[];
    pets: 'allowed' | 'consult' | 'no' | null; smoking: boolean | null; sharing: boolean | null; registration: boolean | null;
    temporary: boolean | null; minMonths: number | null; maxMonths: number | null;
  };
}

/** The listing as the API sends it (PublicListing in api-worker/src/pararius.ts). */
export interface ApiListing {
  id: string; type: string; address: string; postalCode: string; city: string; neighbourhood: string;
  lat: number | null; lon: number | null; rent: number | null; area: number | null; bedrooms: number;
  interior: 'furnished' | 'upholstered' | 'shell' | null; status: Listing['status']; available: string; photo: string | null;
}

/** Strings for the page: the `listing` dictionary block plus card strings and a few site values. */
export interface PageStrings {
  lang: 'nl' | 'en';
  card: CardStrings;
  t: {
    allPhotos: string; morePhotos: string; photoOf: string; close: string; prev: string; next: string;
    readMore: string; readLess: string; descT: string; featT: string; plansT: string; mapT: string; videoT: string;
    groupHome: string; groupCosts: string; groupTerms: string; noDesc: string; onlyNl: string;
    f: Record<string, string>;
    v: Record<string, string> & { interior: Record<string, string>; type: Record<string, string> };
    side: string; sideP: string; cta: string; orCall: string;
    rentedT: string; rentedP: string; rentedCta: string; pageTitle: string; metaDesc: string;
  };
  onMaps: string; mapLoad: string; newWindow: string;
  phone: { display: string; e164: string };
}

// ---------- escaping ----------
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** For a value inside a JSON string in a <script> block. */
const jsonInner = (s: string) => JSON.stringify(s).slice(1, -1).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

export const toListing = (a: ApiListing): Listing => ({
  id: a.id, address: a.address, postalCode: a.postalCode || undefined, city: a.city, neighbourhood: a.neighbourhood,
  lat: a.lat ?? undefined, lon: a.lon ?? undefined, rent: a.rent, area: a.area, bedrooms: a.bedrooms,
  status: a.status, available: a.available, photoUrl: a.photo ?? undefined,
});

// ---------- blocks ----------
function gallery(photos: string[], alt: string, s: PageStrings): string {
  if (!photos.length) return '<div class="ld-gallery ld-gallery--empty" aria-hidden="true"></div>';
  const full = (u: string) => `${u}?fit=bounds&height=1400&width=2000`;
  const img = (u: string, i: number, sizes: string, eager: boolean) =>
    `<img src="${esc(photoSrc(u, 960))}" srcset="${esc(photoSrcset(u))}, ${esc(photoSrc(u, 1440))} 1440w" sizes="${sizes}" alt="${esc(fill(s.t.photoOf, { n: i + 1, total: photos.length }) + ' – ' + alt)}" width="960" height="720"${eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async" />`;
  const side = photos.slice(1, 5);
  const rest = photos.length - 5;
  return `<div class="ld-gallery${side.length < 2 ? ' ld-gallery--single' : ''}" data-gallery data-photos="${esc(JSON.stringify(photos.map(full)))}">
  <a class="ld-gallery__main" href="${esc(full(photos[0]))}" data-index="0">${img(photos[0], 0, '(min-width: 900px) 60vw, 100vw', true)}</a>
  ${side.length >= 2 ? `<div class="ld-gallery__side">${side.map((u, i) => `<a href="${esc(full(u))}" data-index="${i + 1}">${img(u, i + 1, '(min-width: 900px) 20vw, 50vw', false)}${i === side.length - 1 && rest > 0 ? `<span class="ld-gallery__more" aria-hidden="true">${esc(fill(s.t.morePhotos, { n: rest }))}</span>` : ''}</a>`).join('')}</div>` : ''}
  ${photos.length > 1 ? `<button type="button" class="ld-gallery__all" data-open="0">${esc(fill(s.t.allPhotos, { n: photos.length }))}</button>` : ''}
</div>
<dialog class="ld-lightbox" data-lightbox aria-label="${esc(alt)}">
  <button type="button" class="ld-lightbox__close" data-close aria-label="${esc(s.t.close)}">×</button>
  <button type="button" class="ld-lightbox__nav ld-lightbox__nav--prev" data-prev aria-label="${esc(s.t.prev)}">‹</button>
  <figure class="ld-lightbox__fig"><img data-lb-img alt="" /><figcaption data-lb-cap data-template="${esc(s.t.photoOf)}"></figcaption></figure>
  <button type="button" class="ld-lightbox__nav ld-lightbox__nav--next" data-next aria-label="${esc(s.t.next)}">›</button>
</dialog>`;
}

const dl = (rows: [string, string][]) =>
  rows.length ? `<dl class="ld-facts">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '';

function keyFacts(l: Listing, a: ApiListing, s: PageStrings): string {
  const v = cardView(l, s.card);
  const rows: [string, string][] = [[s.t.f.rent, `${v.price}${v.perMonth ? ` ${v.perMonth}` : ''}`]];
  if (l.area) rows.push([s.t.f.area, `${l.area} m²`]);
  rows.push([s.t.f.bedrooms, l.bedrooms > 0 ? String(l.bedrooms) : s.card.studio]);
  if (a.interior) rows.push([s.t.f.interior, s.t.v.interior[a.interior] ?? '']);
  if (v.avail) rows.push([s.t.f.available, v.avail]);
  return `<div class="ld-key">${dl(rows)}</div>`;
}

/**
 * The descriptions in Pararius Office are written in a small Markdown dialect (**bold**,
 * *italic*, \* escapes, "- " lists). This renders exactly that subset. The text is
 * HTML-escaped FIRST; only <strong>, <em>, <br>, <ul>/<li> and <p> are ever produced, so
 * no markup from the source can reach the page.
 */
export function markdownLite(text: string): string {
  const inline = (line: string) => {
    const escaped: string[] = [];
    let s = esc(line).replace(/\\([\\*_#\-+.!()[\]`>])/g, (_m, c: string) => `\u0000${escaped.push(c) - 1}\u0000`);
    s = s
      .replace(/\*\*\*(?=[^*\s])(.+?)(?<=[^*\s])\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(?=[^*\s])(.+?)(?<=[^*\s])\*\*/g, '<strong>$1</strong>')
      .replace(/\*(?=[^*\s])(.+?)(?<=[^*\s])\*/g, '<em>$1</em>')
      .replace(/\*+/g, ''); // unmatched emphasis markers
    return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => escaped[Number(i)] ?? '');
  };
  return text.split(/\n{2,}/).map((block) => {
    const lines = block.split('\n').filter((l) => l.trim());
    if (!lines.length) return '';
    if (lines.every((l) => /^\s*([-*•+]|\d+[.)])\s+/.test(l))) {
      return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*([-*•+]|\d+[.)])\s+/, ''))}</li>`).join('')}</ul>`;
    }
    return `<p>${lines.map((l) => inline(l.replace(/^#{1,6}\s+(.*)$/, '**$1**'))).join('<br />')}</p>`;
  }).join('');
}

function description(d: ListingDetail, s: PageStrings): string {
  const own = d.description[s.lang];
  const text = own || d.description.nl || d.description.en;
  if (!text) return `<p class="ld-desc__empty">${esc(s.t.noDesc)}</p>`;
  const note = !own && s.lang === 'en' && s.t.onlyNl ? `<p class="ld-desc__note">${esc(s.t.onlyNl)}</p>` : '';
  const paras = markdownLite(text);
  return `${note}<div class="ld-desc" data-clamp data-more="${esc(s.t.readMore)}" data-less="${esc(s.t.readLess)}" lang="${!own && s.lang === 'en' ? 'nl' : s.lang}">${paras}</div>`;
}

function features(l: Listing, a: ApiListing, d: ListingDetail, s: PageStrings): string {
  const { f, v } = s.t;
  const fx = d.facts;
  const nf = new Intl.NumberFormat(s.card.locale);
  const eur = (n: number) => `€ ${nf.format(n)}`;
  const yn = (b: boolean | null) => (b === null ? null : b ? v.yes : v.no);
  const push = (rows: [string, string][], k: string, val: string | null | undefined) => { if (val) rows.push([k, val]); };

  const home: [string, string][] = [];
  push(home, f.type, s.t.v.type[a.type] ?? null);
  push(home, f.area, l.area ? `${l.area} m²` : null);
  push(home, f.bedrooms, l.bedrooms > 0 ? String(l.bedrooms) : s.card.studio);
  push(home, f.bathrooms, fx.bathrooms ? String(fx.bathrooms) : null);
  push(home, f.toilets, fx.toilets ? String(fx.toilets) : null);
  push(home, f.floors, fx.floors && fx.floors > 1 ? String(fx.floors) : null);
  push(home, f.floorNumber, fx.floorNumber === null ? null : fx.floorNumber === 0 ? v.ground : fill(v.floorN, { n: fx.floorNumber }));
  push(home, f.year, fx.constructionYear ? String(fx.constructionYear) : null);
  push(home, f.energy, fx.energyLabel);
  push(home, f.interior, a.interior ? v.interior[a.interior] : null);
  const outdoor = [fx.balcony && v.balcony, fx.roofTerrace && v.roofTerrace, fx.garden && v.garden].filter(Boolean).join(', ');
  push(home, f.outdoor, outdoor || null);
  push(home, f.storage, fx.storage ? v.yes : null);
  push(home, f.elevator, fx.elevator ? v.yes : null);
  push(home, f.parking, fx.parking ? v[fx.parking] : null);

  const costs: [string, string][] = [];
  const card = cardView(l, s.card);
  push(costs, f.rent, `${card.price}${card.perMonth ? ` ${card.perMonth}` : ''}`);
  push(costs, f.service, fx.serviceCosts ? `${eur(fx.serviceCosts)} ${s.card.pm}` : null);
  push(costs, f.utilities, fx.utilityCosts ? `${eur(fx.utilityCosts)} ${s.card.pm}` : null);
  push(costs, f.included, fx.included.length ? fx.included.map((k) => v[k] ?? k).join(', ') : null);
  push(costs, f.deposit, fx.deposit ? eur(fx.deposit) : null);

  const terms: [string, string][] = [];
  push(terms, f.available, card.avail);
  push(terms, f.contract, fx.temporary === null ? null : fx.temporary ? v.temporary : v.indefinite);
  push(terms, f.minDur, fx.minMonths ? fill(v.months, { n: fx.minMonths }) : null);
  push(terms, f.maxDur, fx.maxMonths ? fill(v.months, { n: fx.maxMonths }) : null);
  push(terms, f.pets, fx.pets ? (fx.pets === 'allowed' ? v.yes : fx.pets === 'consult' ? v.consult : v.no) : null);
  push(terms, f.smoking, yn(fx.smoking));
  push(terms, f.sharing, yn(fx.sharing));
  push(terms, f.registration, yn(fx.registration));

  const group = (title: string, rows: [string, string][]) => (rows.length ? `<section class="ld-group"><h3>${esc(title)}</h3>${dl(rows)}</section>` : '');
  return `<div class="ld-groups">${group(s.t.groupHome, home)}${group(s.t.groupCosts, costs)}${group(s.t.groupTerms, terms)}</div>`;
}

function floorPlans(d: ListingDetail, alt: string, s: PageStrings): string {
  if (!d.floorPlans.length) return '';
  return `<section class="ld-section" aria-labelledby="ld-plans"><h2 class="h2 h2--sm" id="ld-plans">${esc(s.t.plansT)}</h2><div class="ld-plans">${d.floorPlans
    .map((u, i) => `<a href="${esc(`${u}?fit=bounds&height=1600&width=1600`)}" target="_blank" rel="noopener"><img src="${esc(`${u}?fit=bounds&height=600&width=800`)}" alt="${esc(`${s.t.plansT} ${i + 1} – ${alt}`)}" loading="lazy" decoding="async" width="800" height="600" /><span class="visually-hidden"> ${esc(s.newWindow)}</span></a>`)
    .join('')}</div></section>`;
}

function location(l: Listing, d: ListingDetail, s: PageStrings): string {
  const map = l.lat && l.lon
    ? `<div class="ld-map" data-map-src="${esc(osmEmbed(l.lat, l.lon, 0.012, 0.007))}" data-map-title="${esc(`${s.card.mapOf} ${l.address}`)}"><button type="button" class="ld-map__btn"><span>${esc(s.mapLoad)}</span></button></div>`
    : '';
  const video = d.video ? `<p class="ld-video"><a class="link-underline" href="https://www.youtube.com/watch?v=${esc(d.video)}" target="_blank" rel="noopener">${esc(s.t.videoT)}<span class="visually-hidden"> ${esc(s.newWindow)}</span></a></p>` : '';
  return `<section class="ld-section" aria-labelledby="ld-map-t"><h2 class="h2 h2--sm" id="ld-map-t">${esc(s.t.mapT)}</h2>${map}<p class="ld-maplink"><a class="link-underline" href="${esc(googleMapsUrl(l))}" target="_blank" rel="noopener">${esc(s.onMaps)}<span class="visually-hidden"> ${esc(s.newWindow)}</span></a></p>${video}</section>`;
}

function sideCard(l: Listing, s: PageStrings): string {
  const v = cardView(l, s.card);
  if (l.status === 'rented') {
    return `<div class="ld-side__card"><p class="ld-side__status">${esc(v.status)}</p><p class="ld-side__t">${esc(s.t.rentedT)}</p><p class="ld-side__p">${esc(s.t.rentedP)}</p><a class="btn btn--primary btn--lg" href="${LISTING_BASE[s.lang]}">${esc(s.t.rentedCta)}</a></div>`;
  }
  return `<div class="ld-side__card"><p class="ld-side__status">${esc(v.status)}</p><p class="ld-side__price">${esc(v.price)} ${v.perMonth ? `<span>${esc(v.perMonth)}</span>` : ''}</p>${v.avail ? `<p class="ld-side__avail">${esc(v.avail)}</p>` : ''}<p class="ld-side__t">${esc(s.t.side)}</p><p class="ld-side__p">${esc(s.t.sideP)}</p><a class="btn btn--primary btn--lg" href="#reageer">${esc(s.t.cta)}</a><p class="ld-side__call">${esc(s.t.orCall)} <a href="tel:${esc(s.phone.e164)}">${esc(s.phone.display)}</a></p></div>`;
}

function schemaNode(l: Listing, a: ApiListing, d: ListingDetail, url: string, title: string, desc: string): Record<string, unknown> {
  const type = a.type === 'house' ? 'House' : a.type === 'room' ? 'Room' : 'Apartment';
  return {
    '@type': type,
    '@id': `${url}#woning`,
    name: title,
    description: desc,
    url,
    ...(d.photos.length ? { image: d.photos.slice(0, 6).map((u) => photoSrc(u, 1440)) } : {}),
    address: { '@type': 'PostalAddress', streetAddress: l.address, ...(l.postalCode ? { postalCode: l.postalCode } : {}), addressLocality: l.city, addressCountry: 'NL' },
    ...(l.lat && l.lon ? { geo: { '@type': 'GeoCoordinates', latitude: l.lat, longitude: l.lon } } : {}),
    ...(l.area ? { floorSize: { '@type': 'QuantitativeValue', value: l.area, unitCode: 'MTK' } } : {}),
    numberOfBedrooms: l.bedrooms,
    ...(d.facts.bathrooms ? { numberOfBathroomsTotal: d.facts.bathrooms } : {}),
    ...(d.facts.constructionYear ? { yearBuilt: d.facts.constructionYear } : {}),
    ...(l.rent && l.status !== 'rented' ? { offers: { '@type': 'Offer', price: l.rent, priceCurrency: 'EUR', availability: 'https://schema.org/InStock', businessFunction: 'http://purl.org/goodrelations/v1#LeaseOut', priceSpecification: { '@type': 'UnitPriceSpecification', price: l.rent, priceCurrency: 'EUR', unitCode: 'MON' } } } : {}),
    containedInPlace: { '@type': 'Place', name: `${l.neighbourhood}, ${l.city}` },
  };
}

// ---------- page ----------
export interface RenderInput { listing: ApiListing; detail: ListingDetail }

export function renderListingPage(template: string, input: RenderInput, s: PageStrings, siteOrigin: string): string {
  const a = input.listing, d = input.detail;
  const l = toListing(a);
  const card = cardView(l, s.card);
  const typeName = s.t.v.type[a.type] ?? s.t.v.type.apartment;
  const pageTitle = fill(s.t.pageTitle, { type: typeName, address: l.address, city: card.city });
  const facts = [card.price + (card.perMonth ? ` ${card.perMonth}` : ''), l.area ? `${l.area} m²` : '', l.bedrooms > 0 ? `${l.bedrooms} ${s.card.bed}` : s.card.studio].filter(Boolean).join(', ');
  const metaDesc = fill(s.t.metaDesc, { type: typeName, address: l.address, wijk: l.neighbourhood, city: card.city, facts }).slice(0, 300);
  const paths = { nl: listingPath(l, 'nl'), en: listingPath(l, 'en') };
  const url = `${siteOrigin}${paths[s.lang]}`;
  const alt = `${l.address}, ${l.neighbourhood}`;

  const text: Record<string, string> = {
    __KRE_PAGETITLE__: pageTitle,
    __KRE_DESC__: metaDesc,
    __KRE_TITLE__: l.address,
    __KRE_LOC__: card.loc,
    __KRE_STATUS__: card.status,
    __KRE_ID__: l.id,
    __KRE_LABEL__: `${l.address}, ${l.postalCode ? `${l.postalCode} ` : ''}${l.city}`.slice(0, 160),
  };
  const blocks: Record<string, string> = {
    GALLERY: gallery(d.photos, alt, s),
    KEYFACTS: keyFacts(l, a, s),
    DESCRIPTION: description(d, s),
    FEATURES: features(l, a, d, s),
    FLOORPLANS: floorPlans(d, alt, s),
    LOCATION: location(l, d, s),
    SIDE: sideCard(l, s),
  };

  let html = template;
  // 1. Template URLs → this listing's URLs (canonical, hreflang, language switch, breadcrumbs, form).
  html = html.replaceAll(`${LISTING_BASE.nl}${TEMPLATE_SLUG.nl}/`, paths.nl).replaceAll(`${LISTING_BASE.en}${TEMPLATE_SLUG.en}/`, paths.en);
  // 2. JSON-LD: JSON-escaped values, plus the listing node in place of the placeholder node.
  const node = JSON.stringify(schemaNode(l, a, d, url, l.address, metaDesc)).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  html = html.replace(/(<script type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script>)/g, (_m, open: string, json: string, close: string) => {
    let j = json.replace('{"@type":"__KRE_SCHEMA__"}', node);
    for (const [k, v] of Object.entries(text)) j = j.replaceAll(k, jsonInner(v));
    return open + j + close;
  });
  // 3. Blocks, then text (HTML-escaped; also safe inside attributes).
  html = html.replace(/<kre-block data-k="([A-Z]+)"[^>]*><\/kre-block>/g, (_m, k: string) => blocks[k] ?? '');
  for (const [k, v] of Object.entries(text)) html = html.replaceAll(k, esc(v));
  // 4. Rented homes stay reachable but are not indexed, and get no response form.
  if (l.status === 'rented') {
    html = html.replace(/<meta name="robots" content="[^"]*"\s*\/?>/, '<meta name="robots" content="noindex, follow" />');
    html = html.replace(/<kre-form-start><\/kre-form-start>[\s\S]*?<kre-form-end><\/kre-form-end>/, '');
  }
  // 5. Share image: the main photo.
  if (d.photos[0]) html = html.replace(/https?:\/\/[^"]*\/og\/og-default\.jpg/g, esc(`${d.photos[0]}?fit=crop&height=630&width=1200`));
  return html;
}

/** Everything the template still contains after rendering that must never reach a visitor. */
export const leftoverMarkers = (html: string) => html.match(/__KRE_[A-Z]+__|<kre-block|woning-sjabloon|listing-template/g) ?? [];
