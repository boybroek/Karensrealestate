import { type Lang, t } from '../i18n/index.ts';
import type { CardStrings } from './listing-view.ts';
import type { PageStrings } from './listing-page.ts';
import { site } from '../content/site.ts';

/** The card strings for one language (also embedded in the page for the live script). */
export function cardStrings(lang: Lang): CardStrings {
  const d = t(lang).aanbod;
  return {
    locale: lang === 'nl' ? 'nl-NL' : 'en-GB',
    cityEn: lang === 'en',
    status: d.status,
    available: d.available,
    pm: d.pm,
    bed: d.bed,
    studio: d.studio,
    onRequest: d.onRequest,
    mapOf: d.mapOf,
  };
}

/** All strings the detail page renderer (listing-page.ts) needs, for one language. */
export function pageStrings(lang: Lang): PageStrings {
  const d = t(lang);
  return {
    lang,
    card: cardStrings(lang),
    t: d.listing as unknown as PageStrings['t'],
    onMaps: d.aanbod.onMaps,
    mapLoad: d.area.mapLoad,
    newWindow: d.common.newWindow,
    phone: { display: site.phone.display, e164: site.phone.e164 },
  };
}
