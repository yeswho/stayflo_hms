import type { BookingEmail } from '@/features/booking';
import type messagesEn from '@/locales/en.json';
import { formatMoney, toMinor } from '@/utils/money';

// The emails' words and layout (Unit 10.3, ADR-032). Pure: the job passes the locale's namespace in, as the
// invoice PDF does, so the copy lives in en.json and ne.json with the rest. One plain, single-column layout
// that reads the same in every mail client, with a text part for those that show only text.

type BookingMessages = (typeof messagesEn)['BookingEmail'];
type AlertMessages = (typeof messagesEn)['StaffAlertEmail'];
type Rendered = { subject: string; html: string; text: string };

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** Fills `{name}` placeholders; values are plain text. */
export function fill(template: string, values: Record<string, string | number> = {}) {
  return template.replaceAll(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
}

const dateFormat = (language: 'en' | 'ne') => new Intl.DateTimeFormat(language === 'ne' ? 'ne-NP' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** A hotel date (`2027-01-05`) for the guest, in their language. */
const day = (date: string, language: 'en' | 'ne') => dateFormat(language).format(new Date(`${date}T00:00:00Z`));

/** An instant (the free-cancellation deadline) at the hotel's dates, without the time zone's noise. */
const instant = (iso: string, language: 'en' | 'ne') => new Intl.DateTimeFormat(language === 'ne' ? 'ne-NP' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kathmandu' }).format(new Date(iso));

function layout(title: string, paragraphs: string[], rows: [string, string][], action: { href: string; label: string } | null, footer: string) {
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#fafafa;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e4e7;font-family:-apple-system,'Segoe UI',Roboto,'Noto Sans Devanagari',sans-serif;color:#18181b;">
<tr><td style="padding:28px 28px 8px;font-size:20px;line-height:28px;font-weight:600;">${escape(title)}</td></tr>
${paragraphs.map(p => `<tr><td style="padding:8px 28px;font-size:15px;line-height:24px;">${escape(p)}</td></tr>`).join('\n')}
${rows.length > 0
  ? `<tr><td style="padding:16px 28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e4e4e7;">
${rows.map(([label, value]) => `<tr><td style="padding:10px 0;border-bottom:1px solid #e4e4e7;font-size:14px;line-height:20px;color:#52525b;">${escape(label)}</td><td align="right" style="padding:10px 0;border-bottom:1px solid #e4e4e7;font-size:14px;line-height:20px;font-variant-numeric:tabular-nums;">${escape(value)}</td></tr>`).join('\n')}
</table></td></tr>`
  : ''}
${action ? `<tr><td style="padding:8px 28px 24px;"><a href="${escape(action.href)}" style="display:inline-block;background:#18181b;color:#ffffff;text-decoration:none;font-size:15px;line-height:20px;padding:12px 20px;">${escape(action.label)}</a></td></tr>` : ''}
<tr><td style="padding:16px 28px 28px;font-size:13px;line-height:20px;color:#71717a;border-top:1px solid #e4e4e7;">${escape(footer)}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    title,
    '',
    ...paragraphs.flatMap(p => [p, '']),
    ...rows.map(([label, value]) => `${label}: ${value}`),
    ...(action ? ['', `${action.label}: ${action.href}`] : []),
    '',
    '--',
    footer,
  ].join('\n');
  return { html, text };
}

/** A guest's email about their website booking: confirmed, changed or cancelled. */
export function renderBookingEmail(kind: 'booking_confirmed' | 'booking_modified' | 'booking_cancelled', data: BookingEmail, t: BookingMessages): Rendered {
  const { booking: b, hotel } = data;
  const lang = b.language;
  const money = (minor: string) => formatMoney(BigInt(minor), b.currency, lang);
  const values = { hotel: hotel.name, code: b.confirmationNo, name: b.guestName };
  const suffix = kind === 'booking_confirmed' ? 'confirmed' : kind === 'booking_modified' ? 'modified' : 'cancelled';
  const subject = fill(t[`subject_${suffix}`], values);

  const paragraphs = [fill(t.greeting, values), t[`lead_${suffix}`]];
  const rows: [string, string][] = [
    [t.row_confirmation, b.confirmationNo],
    [t.row_arrival, `${day(b.arrival, lang)} · ${fill(t.checkin_from, { time: b.checkinTime })}`],
    [t.row_departure, `${day(b.departure, lang)} · ${fill(t.checkout_by, { time: b.checkoutTime })}`],
    [t.row_nights, String(b.nights)],
    [t.row_guests, fill(t.guests, { adults: b.adults, children: b.children })],
    [t.row_room, `${b.roomName} · ${b.planName} · ${t[`meal_${b.mealPlan}`]}`],
    [t.row_total, `${money(b.totalMinor)} · ${b.taxInclusive ? t.taxes_included : t.taxes_added}`],
  ];
  if (BigInt(b.paidMinor) > 0n) {
    rows.push([t.row_paid, money(b.paidMinor)]);
  }
  if (kind === 'booking_cancelled') {
    rows.push([t.row_fee, money(b.feeMinor ?? '0')]);
    if (BigInt(b.paidMinor) > BigInt(b.feeMinor ?? '0')) {
      paragraphs.push(t.refund_note);
    }
  } else {
    if (BigInt(b.paidMinor) === 0n) {
      paragraphs.push(t.pay_at_hotel);
    }
    if (b.cancel?.freeUntil) {
      paragraphs.push(fill(t.free_until, { date: instant(b.cancel.freeUntil, lang) }));
    } else if (b.cancel && BigInt(b.cancel.feeMinor) > 0n) {
      paragraphs.push(fill(t.cancel_fee_now, { amount: money(b.cancel.feeMinor) }));
    }
  }
  if (b.requests) {
    rows.push([t.row_requests, b.requests]);
  }
  paragraphs.push(hotel.phone ? fill(t.contact_phone, { phone: hotel.phone }) : t.contact);
  const action = data.link && kind !== 'booking_cancelled' ? { href: data.link, label: t.manage } : null;
  return { subject, ...layout(subject, paragraphs, rows, action, fill(t.footer, values)) };
}

/** A staff alert to a general manager (Unit 9.5 kinds, the website payments of Unit 10.3, partner bookings of 12.2), in English. */
export function renderStaffAlert(
  kind: 'channel_failing' | 'channel_booking_waiting' | 'booking_payment_unmatched' | 'booking_refund_due' | 'partner_booking' | 'partner_cancellation',
  input: { hotel: string; since: string; detail?: Record<string, string | null> },
  t: AlertMessages,
): Rendered {
  const values = {
    hotel: input.hotel,
    since: instant(input.since, 'en'),
    code: input.detail?.confirmationNo ?? '',
    account: input.detail?.account ?? '',
    amount: input.detail?.amount && input.detail.currency ? formatMoney(toMinor(input.detail.amount, input.detail.currency), input.detail.currency) : '',
  };
  const subject = fill(t[`subject_${kind}`], values);
  return { subject, ...layout(subject, [fill(t[`body_${kind}`], values), t.open], [], null, fill(t.footer, values)) };
}

/** A partner's invitation to a hotel's partner portal (Unit 12.2), in English. */
export function renderPartnerInvite(input: { hotel: string; account: string; name: string; email: string; portalUrl: string }, t: (typeof messagesEn)['PartnerInviteEmail']): Rendered {
  const subject = fill(t.subject, input);
  return { subject, ...layout(subject, [fill(t.greeting, input), fill(t.body, input)], [], { href: input.portalUrl, label: t.open }, fill(t.footer, input)) };
}
