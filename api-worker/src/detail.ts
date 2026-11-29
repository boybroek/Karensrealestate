/**
 * Detail page data (GET /v1/listings/:id) and rent-lead checking (POST /v1/leads).
 * Same principle as pararius.ts: strict whitelists, typed and length-limited.
 */
import { int, isoDate, mapResponse, obj, PHOTO_HOSTS, str, type MapOptions, type PublicListing } from './pararius.ts';

export interface PublicDetail {
  description: { nl: string; en: string };
  photos: string[];
  floorPlans: string[];
  /** YouTube video id, if any. */
  video: string | null;
  facts: {
    bathrooms: number | null;
    toilets: number | null;
    floors: number | null;
    floorNumber: number | null;
    constructionYear: number | null;
    energyLabel: string | null;
    balcony: boolean;
    roofTerrace: boolean;
    garden: boolean;
    storage: boolean;
    elevator: boolean;
    parking: 'private' | 'street' | null;
    deposit: number | null;
    serviceCosts: number | null;
    utilityCosts: number | null;
    included: string[];
    pets: 'allowed' | 'consult' | 'no' | null;
    smoking: boolean | null;
    sharing: boolean | null;
    registration: boolean | null;
    temporary: boolean | null;
    minMonths: number | null;
    maxMonths: number | null;
  };
}

/** Multi-line text: control characters removed (newlines kept), angle brackets dropped, length capped. */
export const longText = (v: unknown, max = 8000): string =>
  typeof v === 'string'
    ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f<>]/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max)
    : '';

function mediaUrls(group: unknown, max: number): string[] {
  return Object.values(obj(obj(group).medias)).map(obj)
    .sort((a, b) => (int(a.position) ?? 1e9) - (int(b.position) ?? 1e9))
    .map((m) => {
      try {
        const u = new URL(str(obj(m.file).url, 500));
        return u.protocol === 'https:' && PHOTO_HOSTS.has(u.hostname) ? `${u.origin}${u.pathname}` : '';
      } catch { return ''; }
    })
    .filter(Boolean)
    .slice(0, max);
}

const ENERGY: Record<string, string> = { appppp: 'A++++', apppp: 'A+++', appp: 'A+++', app: 'A++', ap: 'A+', a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', f: 'F', g: 'G' };
const nonEmpty = (v: unknown) => Array.isArray(v) && v.length > 0;
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
/** Amount in cents (number or numeric string) → whole euros. */
const euros = (v: unknown): number | null => { const n = int(v, 1, 100_000_000); return n === null ? null : Math.round(n / 100); };

export function toDetail(item: unknown): PublicDetail {
  const it = obj(item);
  const p = obj(it.property);
  const l = obj(it.listing);
  const rent = obj(l.rent);
  const contract = obj(rent.contract);
  const costs = obj(rent.additional_costs);
  const util = obj(costs.utility_costs);
  const service = obj(costs.service_costs);
  const media = obj(l.media);
  const video = obj(media.video);
  const videoId = str(video.source, 20) === 'youtube' ? str(video.reference, 200).replace(/^.*(?:v=|youtu\.be\/|embed\/)/, '').slice(0, 20) : '';
  const parkings = Array.isArray(p.parkings) ? p.parkings.map((x) => str(x, 30)) : [];
  const facilities = Array.isArray(p.facilities) ? p.facilities.map((x) => str(x, 40)) : [];
  const pets = str(contract.pets_allowed, 20);
  const included = [
    ...(['gas', 'water', 'electricity'] as const).filter((k) => util[k] === true),
    ...(['internet', 'tv'] as const).filter((k) => service[k] === true),
  ];
  return {
    description: { nl: longText(obj(l.description).nl), en: longText(obj(l.description).en) },
    photos: mediaUrls(media.photos, 60),
    floorPlans: mediaUrls(media.floor_plans, 20),
    video: /^[A-Za-z0-9_-]{6,20}$/.test(videoId) ? videoId : null,
    facts: {
      bathrooms: Array.isArray(p.bathrooms) ? Math.min(p.bathrooms.length, 20) : null,
      toilets: Array.isArray(p.toilets) ? Math.min(p.toilets.length, 20) : null,
      floors: int(obj(p.layout).floors, 1, 50),
      floorNumber: int(p.floor_number, -5, 200),
      constructionYear: int(p.construction_year, 1200, 2100),
      energyLabel: ENERGY[str(obj(obj(p.energy).label).class, 10)] ?? null,
      balcony: nonEmpty(p.balconies) || facilities.includes('french balcony'),
      roofTerrace: nonEmpty(p.roof_terraces),
      garden: nonEmpty(p.gardens),
      storage: nonEmpty(p.storages) || facilities.includes('storage room'),
      elevator: facilities.includes('elevator'),
      parking: parkings.some((x) => ['garage', 'private terrain', 'enclosed terrain'].includes(x)) ? 'private'
        : parkings.some((x) => ['public', 'paid', 'permit'].includes(x)) ? 'street' : null,
      deposit: euros(rent.deposit),
      serviceCosts: euros(service.costs_per_month),
      utilityCosts: euros(util.costs_per_month),
      included,
      pets: pets === 'allowed' ? 'allowed' : pets === 'in consultation' ? 'consult' : pets === 'not allowed' ? 'no' : null,
      smoking: bool(contract.smoking_allowed),
      sharing: bool(contract.sharing_possible),
      registration: bool(p.municipal_registration_allowed),
      temporary: bool(contract.temporary),
      minMonths: int(contract.minimum_duration, 1, 600),
      maxMonths: int(contract.maximum_duration, 1, 600),
    },
  };
}

/** Whole API response → the public list plus the detail of every listed property. */
export function mapAll(body: unknown, o: MapOptions): { listings: PublicListing[]; details: Record<string, PublicDetail> } {
  const listings = mapResponse(body, o);
  const raw = obj(obj(body).result).properties as unknown[];
  const byId = new Map(raw.map((p) => [str(obj(p).id, 64), p]));
  const details: Record<string, PublicDetail> = {};
  for (const l of listings) details[l.id] = toDetail(byId.get(l.id));
  return { listings, details };
}

// ---------------------------------------------------------------------------
// Rent leads (Pararius POST /api/rent-leads). The site builds the body; this
// re-checks it against the Pararius contract so nothing unexpected is forwarded
// (Pararius rejects unknown fields with a 400).
// ---------------------------------------------------------------------------

const CONTACT_FIELDS: Record<string, number> = { first_name: 100, last_name: 100, email: 254, phone: 30, mobile: 30 };
const INTERIORS = ['shell', 'upholstered', 'furnished', 'upholstered_or_furnished'];

/** Clean rent-lead body, or null when the input does not fit the contract. */
export function cleanLead(input: unknown): Record<string, unknown> | null {
  const i = obj(input);
  const c = obj(i.contact);
  const contact: Record<string, string> = {};
  for (const [k, max] of Object.entries(CONTACT_FIELDS)) {
    const v = str(c[k], max);
    if (v) contact[k] = v;
  }
  if (!contact.first_name && !contact.last_name) return null;
  if (contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) return null;
  if (contact.phone && !/^\+?[0-9 ()-]{6,30}$/.test(contact.phone)) delete contact.phone;
  if (contact.mobile && !/^\+?[0-9 ()-]{6,30}$/.test(contact.mobile)) delete contact.mobile;
  const out: Record<string, unknown> = { contact };

  const s = obj(i.search_criteria);
  const sc: Record<string, unknown> = {};
  const list = (v: unknown) => str(v, 2100).split(',').map((x) => x.trim().slice(0, 100)).filter(Boolean).slice(0, 20).join(', ');
  if (list(s.city)) sc.city = list(s.city);
  if (list(s.district)) sc.district = list(s.district);
  for (const k of ['min_price', 'max_price', 'bedrooms'] as const) {
    const n = int(s[k], 0, k === 'bedrooms' ? 50 : 1_000_000);
    if (n !== null) sc[k] = n;
  }
  if (typeof sc.min_price === 'number' && typeof sc.max_price === 'number' && sc.min_price > sc.max_price) delete sc.min_price;
  const interior = str(s.interior, 40);
  if (INTERIORS.includes(interior)) sc.interior = interior;
  const from = isoDate(s.available_from);
  if (from) sc.available_from = from;
  if (Object.keys(sc).length) out.search_criteria = sc;

  const notes = longText(i.notes, 5000);
  if (notes) out.notes = notes;
  if (i.language === 'nl' || i.language === 'en') out.language = i.language;
  return out;
}
