import type { RegistrationCardData } from '../queries';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import type { TaxIdKind } from '@/utils/markets';
import type { VehicleKind } from '@/utils/vehicles';
import { useLocale, useTranslations } from 'next-intl';
import { BrandLogo } from '@/components/BrandLogo';
import { PrintButton } from '@/components/PrintButton';
import { daysBetween } from '@/utils/BusinessDate';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';
import { countryName } from './types';

/** A labelled line of the card; blank lines are for the guest to fill in by hand. */
function Line(props: { label: string; children?: React.ReactNode; wide?: boolean }) {
  return (
    <div className={props.wide ? 'col-span-2' : undefined}>
      <dt className="text-xs text-muted-foreground">{props.label}</dt>
      <dd className="min-h-7 border-b border-foreground/40 py-1 text-sm">{props.children}</dd>
    </div>
  );
}

/**
 * The registration card (FR-8.2), printed on A4 for the guest to check and sign, with every date in AD and,
 * on the Nepal calendar, BS. Hotels keep the signed card for the police register. Passport, visa and ID
 * numbers are PII the app doesn't print: the guest writes them in.
 */
export function RegistrationCard(props: {
  card: RegistrationCardData;
  calendar: FiscalCalendar;
  /** What the hotel's tax ID is called in its market (Unit 8.1). */
  taxIdKind: TaxIdKind;
  /** The group's logo and colour (Unit 7.4): on paper only, never in the staff UI around it. */
  branding?: { logoUrl: string | null; primaryColor: string | null };
}) {
  const t = useTranslations('RegistrationCard');
  const tVehicle = useTranslations('Vehicles');
  const kindLabel = (kind: VehicleKind) => tVehicle(`kind_${kind}` as const);
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const c = props.card;
  const brand = props.branding?.primaryColor && /^#[0-9a-f]{6}$/i.test(props.branding.primaryColor) ? props.branding.primaryColor : null;
  const g = c.guest;
  const dual = (ad: string) => (
    <>
      <time dateTime={ad} className="num">{formatAd(ad, locale)}</time>
      {props.calendar === 'nepal' && isAdInBsRange(ad) && (
        <span className="ml-2 text-muted-foreground">
          {t('bs', { date: formatBs(adToBs(ad), { locale }) })}
        </span>
      )}
    </>
  );
  const hotelAddress = [c.hotel.address.line1, c.hotel.address.line2, c.hotel.address.city, c.hotel.address.district].filter(Boolean).join(', ');
  const guestAddress = [g.address.line, g.address.city, g.address.country].filter(Boolean).join(', ');
  const idTypes: Record<string, string> = {
    citizenship: t('id_citizenship'),
    passport: t('id_passport'),
    driving_licence: t('id_driving_licence'),
    national_id: t('id_national_id'),
    voter_id: t('id_voter_id'),
    other: t('id_other'),
  };

  return (
    // Always ink on white, in dark mode too: it is signed on paper (`.paper`, DESIGN.md)
    <article className="
      mx-auto max-w-3xl space-y-6 rounded-md border paper bg-card p-8
      print:max-w-none print:rounded-none print:border-0 print:p-0
    "
    >
      <header
        className="flex items-start justify-between gap-6 border-b pb-4"
        style={brand ? { borderBottomColor: brand } : undefined}
      >
        <div>
          {props.branding?.logoUrl && (
            <BrandLogo
              src={props.branding.logoUrl}
              className="mb-2 block max-h-14 max-w-48 object-contain"
            />
          )}
          <h1 className="text-lg font-semibold" style={brand ? { color: brand } : undefined}>{c.hotel.name}</h1>
          {hotelAddress && <p className="text-sm text-muted-foreground">{hotelAddress}</p>}
          {c.hotel.taxId && <p className="num text-xs text-muted-foreground">{t('pan', { pan: c.hotel.taxId, kind: props.taxIdKind })}</p>}
        </div>
        <div className="text-right">
          <p className="text-sm font-medium">{t('title')}</p>
          <p className="num text-sm">{c.confirmationNo}</p>
          <PrintButton label={t('print')} />
        </div>
      </header>

      <section aria-labelledby="card-stay">
        <h2 id="card-stay" className="mb-2 text-sm font-medium">{t('stay')}</h2>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-3">
          <Line label={t('arrival')}>{dual(c.arrival)}</Line>
          <Line label={t('departure')}>{dual(c.departure)}</Line>
          <Line label={t('room')}>
            <span className="num font-medium">{c.rooms.join(', ')}</span>
            <span className="ml-2 text-muted-foreground">{c.roomType}</span>
          </Line>
          <Line label={t('nights_guests')}>
            <span className="num">{t('nights_guests_value', { nights: daysBetween(c.arrival, c.departure), adults: c.adults, children: c.children })}</span>
          </Line>
        </dl>
      </section>

      <section aria-labelledby="card-guest">
        <h2 id="card-guest" className="mb-2 text-sm font-medium">{t('guest')}</h2>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-3">
          <Line label={t('name')}>{`${g.firstName} ${g.lastName}`.trim()}</Line>
          <Line label={t('nationality')}>{g.nationality && countryName(g.nationality, locale)}</Line>
          <Line label={t('dob')}>{g.dob && dual(g.dob)}</Line>
          <Line label={t('phone')}><span className="num">{g.phone}</span></Line>
          <Line label={t('email')}>{g.email}</Line>
          <Line label={t('company')}>{g.company}</Line>
          <Line label={t('address')} wide>{guestAddress}</Line>
          <Line label={t('id_type')}>{g.idDocType && idTypes[g.idDocType]}</Line>
          <Line label={t('id_number')} />
          <Line label={t('passport')} />
          <Line label={t('visa')} />
        </dl>
      </section>

      <section aria-labelledby="card-travel">
        <h2 id="card-travel" className="mb-2 text-sm font-medium">{t('travel')}</h2>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-3">
          <Line label={t('purpose')} wide>{c.declared?.purposeOfVisit}</Line>
          <Line label={t('arrived_from')}>{c.declared?.arrivedFrom}</Line>
          <Line label={t('next_destination')}>{c.declared?.nextDestination}</Line>
          {/* Blank when none is on file: a guest who came by car writes the plate in */}
          <Line label={t('vehicles')} wide>
            {c.vehicles.map((v, i) => (
              <span key={v.plate}>
                {i > 0 && ', '}
                <span className="num">{v.plate}</span>
                {` (${kindLabel(v.kind)})`}
              </span>
            ))}
          </Line>
        </dl>
      </section>

      <footer className="grid grid-cols-2 gap-8 pt-6">
        <div>
          <div className="h-12 border-b border-foreground/60" />
          <p className="pt-1 text-xs text-muted-foreground">{t('guest_signature')}</p>
        </div>
        <div>
          <div className="h-12 border-b border-foreground/60" />
          <p className="pt-1 text-xs text-muted-foreground">{t('staff_signature')}</p>
        </div>
        <p className="col-span-2 text-xs text-muted-foreground">{t('declaration')}</p>
      </footer>
    </article>
  );
}
