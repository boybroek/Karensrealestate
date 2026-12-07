/**
 * Central business information. Every page, the footer, structured data and
 * e-mails read from here, so the NAP (name/address/phone) is always consistent.
 *
 * Only facts supplied by the client are filled in. Empty values are omitted
 * from the site automatically; `npm run launch-check` lists what is missing.
 */
export const site = {
  name: 'Karens Real Estate',
  owner: 'Diana Karens',
  phone: {
    display: '06 - 24 50 61 05',
    e164: '+31624506105',
  },
  email: 'info@karensrealestate.nl',
  address: {
    street: 'Lange Houtstraat 13C',
    postalCode: '2511 CV',
    city: 'Den Haag',
    cityEn: 'The Hague',
    region: 'Zuid-Holland',
    country: 'NL',
  },
  /**
   * Postal address, from the privacy statement on the previous website. Only shown in the
   * privacy statement (contact for data requests). Empty string = not shown.
   */
  postAddress: 'Jacob Gillesstraat 26, 2582 XZ Den Haag',
  /** Used for the OpenStreetMap embed on the contact page. */
  // Exact position of Lange Houtstraat 13C (PDOK/BAG). Also used as geo in the structured data.
  map: { lat: 52.081299, lon: 4.315879 },
  /** Chamber of Commerce number. REQUIRED before launch (legal requirement). */
  kvk: '34242388',
  /** VAT number, optional. */
  vat: '',
  /** Google Search Console → "HTML-tag" verification: paste only the content="…" code here. Optional. */
  googleSiteVerification: '',
  /**
   * Cloudflare Turnstile site key (public). Set together with the secret TURNSTILE_SECRET_KEY on the
   * site worker; with only one of the two, leave both empty. Override per build: TURNSTILE_SITE_KEY.
   */
  turnstileSiteKey: (process.env.TURNSTILE_SITE_KEY ?? '').trim() || '',
  /** Profiles that unambiguously belong to the business (Google Business Profile, LinkedIn …). */
  sameAs: [] as string[],
  /** Listing portals shown in the footer. */
  partners: [
    { name: 'Pararius', href: 'https://www.pararius.nl/makelaars/den-haag/karens-real-estate' },
    { name: 'Funda', href: 'https://www.funda.nl/' },
    { name: 'Huurwoningen.nl', href: 'https://www.huurwoningen.nl/' },
  ],
  /** Office profile on Pararius, linked when there are no listings on the site. */
  parariusProfile: 'https://www.pararius.nl/makelaars/den-haag/karens-real-estate',
  areaServed: ['Den Haag', 'Scheveningen', 'Voorburg', 'Rijswijk'],
  neighbourhoods: [
    'Statenkwartier', 'Centrum', 'Scheveningen', 'Duinoord', 'Regentessekwartier', 'Archipelbuurt',
    'Zeeheldenkwartier', 'Benoordenhout', 'Bezuidenhout', 'Voorburg', 'Rijswijk',
  ],
} as const;

export const mapsDirections = (query: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;

export const osmEmbed = (lat: number, lon: number, dx = 0.006, dy = 0.0035) =>
  `https://www.openstreetmap.org/export/embed.html?bbox=${lon - dx}%2C${lat - dy}%2C${lon + dx}%2C${lat + dy}&layer=mapnik&marker=${lat}%2C${lon}`;

export const osmLink = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;

export const fullAddress = `${site.address.street}, ${site.address.postalCode} ${site.address.city}`;
