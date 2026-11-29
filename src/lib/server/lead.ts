/**
 * Form submission → Pararius Office rent lead.
 *
 * Search requests (zoekopdracht) and responses to a listing (woning) are also registered as a
 * lead in Pararius Office, so they land in the office's own system next to the e-mail. The site
 * never holds the Pararius key: it posts to the listings API worker (POST /v1/leads), which
 * checks the body again and forwards it. On Cloudflare that goes through a service binding,
 * on Node over HTTPS. Both need LEADS_SECRET (shared with the API worker).
 *
 * Pure apart from the injected fetch; no Node or DOM APIs.
 */
import { buildEmail } from './email.ts';
import type { Submission } from './submission.ts';

export const LEAD_FORMS = new Set(['zoekopdracht', 'woning']);

const INTERIOR: Record<string, string> = { unfurnished: 'shell', upholstered: 'upholstered', furnished: 'furnished' };

/** The Pararius rent-lead body for a submission, or null when this form is not a lead. */
export function toRentLead(s: Submission): Record<string, unknown> | null {
  if (!LEAD_FORMS.has(s.form)) return null;
  const v = s.values;
  const str = (k: string) => (typeof v[k] === 'string' ? (v[k] as string).trim() : '');

  const [first, ...rest] = str('name').split(/\s+/);
  const phone = str('phone');
  const contact: Record<string, string> = { first_name: first ?? '' };
  if (rest.length) contact.last_name = rest.join(' ');
  if (str('email')) contact.email = str('email');
  if (phone) contact[/^\+316\d{8}$/.test(phone) ? 'mobile' : 'phone'] = phone;

  const criteria: Record<string, unknown> = {};
  if (s.form === 'zoekopdracht') {
    criteria.city = 'Den Haag';
    if (str('neighbourhoods')) criteria.district = str('neighbourhoods');
    if (typeof v.maxRent === 'number') criteria.max_price = v.maxRent;
    if (str('bedrooms')) criteria.bedrooms = str('bedrooms') === '4plus' ? 4 : Number(str('bedrooms'));
    if (INTERIOR[str('interior')]) criteria.interior = INTERIOR[str('interior')];
  }
  if (str('startDate')) criteria.available_from = str('startDate');

  // Everything else as readable Dutch text (same content as the e-mail to the office).
  const mail = buildEmail(s.form, v, { id: s.id, receivedAt: new Date(s.receivedAt), suspicious: s.suspicious });
  const header = s.form === 'woning'
    ? `Reactie op woning: ${str('listingLabel') || '(onbekend)'} (Pararius-ID ${str('listing')})`
    : 'Zoekopdracht via de website';
  const notes = `${header}\n\n${mail.text.split('\n').slice(2, -1).join('\n').trim()}`;

  return {
    contact,
    ...(Object.keys(criteria).length ? { search_criteria: criteria } : {}),
    notes: notes.slice(0, 5000),
    language: v.lang === 'en' ? 'en' : 'nl',
  };
}

/**
 * Sends the lead. Resolves when done (or when there is nothing to send); throws only when a
 * retry makes sense, so the outbox tries again later. Rejections by Pararius (contract) and
 * "unknown outcome" (502, a retry could duplicate) are logged by the caller and not retried.
 */
export async function sendRentLead(
  s: Submission,
  post: (body: string, secret: string) => Promise<Response>,
  secret: string,
  log: (level: 'warn' | 'error', msg: string, data: Record<string, string | number | boolean | undefined>) => void,
): Promise<void> {
  const lead = toRentLead(s);
  if (!lead || !secret) return;
  const res = await post(JSON.stringify(lead), secret);
  if (res.status === 201) return;
  const body = await res.json().catch(() => ({})) as { retry?: boolean; status?: number; detail?: string };
  if (res.status === 503 || body.retry) throw new Error(`lead API ${res.status}`);
  log(res.status === 502 ? 'warn' : 'error', 'lead not registered in Pararius Office', { ref: s.id, status: res.status, pararius: body.status, detail: body.detail });
}
